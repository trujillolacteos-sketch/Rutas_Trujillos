import { executeKw } from './odoo.ts';

export const VIRTUAL_PRODUCTION_LOC_ID = 15; // Virtual Locations/Production
export const WH_STOCK_LOC_ID = 8;            // WH/Stock (Lacteos Trujillos)
export const WH_INTERNAL_PICKING_TYPE_ID = 5; // Internal Transfers (WH) - public validated stock.picking

export interface OdooSyncItemInput {
  producto: string;
  odooId?: number;
  piezas: number;
  kg: number;
  costoPieza: number;
  costoTotal: number;
}

export interface OdooSyncItemResult {
  producto: string;
  odooProductId?: number;
  piezas: number;
  moveId?: number;
  qtyBefore: number;
  qtyAfter: number;
  costBefore: number;
  costBatch: number;
  costAfter: number;
  status: 'synced' | 'skipped' | 'error';
  message: string;
}

export interface OdooBatchSyncResult {
  success: boolean;
  syncedCount: number;
  failedCount: number;
  skippedCount: number;
  moveIds: number[];
  items: OdooSyncItemResult[];
  syncedAt: string;
  summary: string;
}

function normalizeProductName(str: string): string {
  return (str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

let _productLookupCache: { list: any[]; fetchedAt: number } | null = null;

async function getOdooStorableProducts(force = false): Promise<any[]> {
  if (!force && _productLookupCache && Date.now() - _productLookupCache.fetchedAt < 5 * 60 * 1000) {
    return _productLookupCache.list;
  }
  const prods = await executeKw(
    'product.product',
    'search_read',
    [[['active', '=', true]]],
    {
      fields: ['id', 'name', 'default_code', 'uom_id', 'standard_price', 'is_storable', 'type', 'product_tmpl_id'],
      limit: 1000
    }
  );
  _productLookupCache = { list: Array.isArray(prods) ? prods : [], fetchedAt: Date.now() };
  return _productLookupCache.list;
}

async function resolveOdooProduct(item: OdooSyncItemInput): Promise<any | null> {
  const prods = await getOdooStorableProducts(false);

  if (item.odooId) {
    const byId = prods.find((p) => p.id === Number(item.odooId));
    if (byId) return byId;
  }

  const targetNorm = normalizeProductName(item.producto);
  if (!targetNorm) return null;

  // 1. Coincidencia exacta normalizada
  const exact = prods.find((p) => normalizeProductName(p.name) === targetNorm);
  if (exact) return exact;

  // 2. Coincidencia flexible (ignorando diferencias de gr/g o 1/2 kg vs 500 g)
  const canon = (s: string) =>
    normalizeProductName(s)
      .replace(/\b1\/2\s*kg\b/g, '500 g')
      .replace(/\b1\/4\s*kg\b/g, '250 g')
      .replace(/\bgr\b/g, 'g')
      .replace(/\bml\b/g, 'ml')
      .replace(/\blt\b/g, 'l')
      .replace(/\s+/g, ' ')
      .trim();

  const targetCanon = canon(item.producto);
  const byCanon = prods.find((p) => canon(p.name) === targetCanon);
  if (byCanon) return byCanon;

  return null;
}

async function getWHStockQuantity(productId: number): Promise<number> {
  const quants = await executeKw(
    'stock.quant',
    'search_read',
    [[['product_id', '=', productId], ['location_id', '=', WH_STOCK_LOC_ID]]],
    { fields: ['quantity'] }
  );
  if (!Array.isArray(quants) || quants.length === 0) return 0;
  return quants.reduce((acc: number, q: any) => acc + (Number(q.quantity) || 0), 0);
}

/**
 * Calcula el costo promedio ponderado real para Odoo (standard_price)
 * combinando las existencias previas en WH/Stock con las piezas recién producidas.
 */
export function calculateWeightedAverageCost(
  qtyBefore: number,
  costBefore: number,
  newQty: number,
  newUnitCost: number
): number {
  if (newQty <= 0 || newUnitCost <= 0) return Number((costBefore || 0).toFixed(4));
  if (qtyBefore > 0 && costBefore > 0) {
    const weighted = (qtyBefore * costBefore + newQty * newUnitCost) / (qtyBefore + newQty);
    return Number(weighted.toFixed(4));
  }
  return Number(newUnitCost.toFixed(4));
}

/**
 * Carga automáticamente el inventario producido y actualiza el costo promedio real en Odoo (WH/Stock).
 * Crea movimientos de inventario auditables desde Virtual Locations/Production (15) -> WH/Stock (8)
 * con la cadena de trazabilidad completa en `origin`.
 */
export async function syncPackagingToOdooWH(params: {
  loteFinal: string;
  traceOrigin: string;
  items: OdooSyncItemInput[];
  dryRun?: boolean;
}): Promise<OdooBatchSyncResult> {
  const results: OdooSyncItemResult[] = [];
  const moveIds: number[] = [];
  let syncedCount = 0;
  let failedCount = 0;
  let skippedCount = 0;

  for (const item of params.items) {
    const piezas = Number(item.piezas) || 0;
    const costoPieza = Number(item.costoPieza) || 0;

    if (piezas <= 0) {
      skippedCount++;
      results.push({
        producto: item.producto,
        piezas: 0,
        qtyBefore: 0,
        qtyAfter: 0,
        costBefore: 0,
        costBatch: costoPieza,
        costAfter: 0,
        status: 'skipped',
        message: 'Cantidad de piezas es 0.'
      });
      continue;
    }

    try {
      const prod = await resolveOdooProduct(item);
      if (!prod) {
        skippedCount++;
        results.push({
          producto: item.producto,
          piezas,
          qtyBefore: 0,
          qtyAfter: 0,
          costBefore: 0,
          costBatch: costoPieza,
          costAfter: 0,
          status: 'skipped',
          message: `SKU "${item.producto}" no vinculado a un producto activo en Odoo.`
        });
        continue;
      }

      // Leer costo actual y existencia actual fresca en WH/Stock
      const freshProdList = await executeKw(
        'product.product',
        'read',
        [[prod.id]],
        { fields: ['id', 'name', 'uom_id', 'standard_price', 'is_storable'] }
      );
      const freshProd = Array.isArray(freshProdList) && freshProdList[0] ? freshProdList[0] : prod;
      const qtyBefore = await getWHStockQuantity(freshProd.id);
      const costBefore = Number(freshProd.standard_price) || 0;
      const costAfter = calculateWeightedAverageCost(qtyBefore, costBefore, piezas, costoPieza);
      const qtyAfterExpected = Number((qtyBefore + piezas).toFixed(4));

      if (params.dryRun) {
        syncedCount++;
        results.push({
          producto: item.producto,
          odooProductId: freshProd.id,
          piezas,
          qtyBefore,
          qtyAfter: qtyAfterExpected,
          costBefore,
          costBatch: Number(costoPieza.toFixed(4)),
          costAfter,
          status: 'synced',
          message: `[SIMULACIÓN] +${piezas} pz a WH/Stock (${qtyBefore} -> ${qtyAfterExpected}) | Costo: $${costBefore.toFixed(2)} -> $${costAfter.toFixed(2)}`
        });
        continue;
      }

      // 1. Crear y validar transferencia de inventario pública (stock.picking) desde Producción -> WH/Stock
      // Nota: Odoo 18 bloquea llamadas RPC a métodos privados (_action_confirm); stock.picking usa métodos públicos oficiales.
      const uomId = Array.isArray(freshProd.uom_id) ? freshProd.uom_id[0] : 1;
      const pickingId = await executeKw('stock.picking', 'create', [{
        picking_type_id: WH_INTERNAL_PICKING_TYPE_ID,
        location_id: VIRTUAL_PRODUCTION_LOC_ID,
        location_dest_id: WH_STOCK_LOC_ID,
        origin: params.traceOrigin.slice(0, 240),
        move_ids: [[0, 0, {
          name: `PROD ${params.loteFinal} · ${freshProd.name}`,
          product_id: freshProd.id,
          product_uom_qty: piezas,
          quantity: piezas,
          product_uom: uomId,
          location_id: VIRTUAL_PRODUCTION_LOC_ID,
          location_dest_id: WH_STOCK_LOC_ID,
          price_unit: Number(costoPieza.toFixed(4)),
          picked: true
        }]]
      }]);

      await executeKw('stock.picking', 'action_confirm', [[pickingId]]);
      await executeKw('stock.picking', 'button_validate', [[pickingId]]);

      // 2. Actualizar costo promedio ponderado real (standard_price) en Odoo una vez validado el movimiento
      if (costAfter > 0) {
        await executeKw('product.product', 'write', [[freshProd.id], { standard_price: costAfter }]);
      }

      const qtyAfterReal = await getWHStockQuantity(freshProd.id);
      moveIds.push(pickingId);
      syncedCount++;

      results.push({
        producto: item.producto,
        odooProductId: freshProd.id,
        piezas,
        moveId: pickingId,
        qtyBefore,
        qtyAfter: qtyAfterReal,
        costBefore,
        costBatch: Number(costoPieza.toFixed(4)),
        costAfter,
        status: 'synced',
        message: `Cargado +${piezas} pz en WH/Stock (Transfer #${pickingId}: ${qtyBefore} → ${qtyAfterReal}) | Costo prom: $${costAfter.toFixed(2)}`
      });
    } catch (err: any) {
      failedCount++;
      results.push({
        producto: item.producto,
        piezas,
        qtyBefore: 0,
        qtyAfter: 0,
        costBefore: 0,
        costBatch: costoPieza,
        costAfter: 0,
        status: 'error',
        message: `Error Odoo: ${err?.message || String(err)}`
      });
    }
  }

  const syncedAt = new Date().toISOString();
  const success = failedCount === 0 && syncedCount > 0;
  const summary = params.dryRun
    ? `Simulación Odoo: ${syncedCount} SKU(s) listos para WH/Stock, ${skippedCount} sin vínculo.`
    : success
    ? `✅ ${syncedCount} SKU(s) cargados a WH/Stock y costos promedio actualizados en Odoo.`
    : syncedCount > 0
    ? `⚠️ Parcial: ${syncedCount} cargados en WH/Stock, ${failedCount} con error, ${skippedCount} omitidos.`
    : `⚠️ No se cargó inventario a Odoo (${failedCount} errores, ${skippedCount} sin SKU vinculado).`;

  return {
    success,
    syncedCount,
    failedCount,
    skippedCount,
    moveIds,
    items: results,
    syncedAt,
    summary
  };
}
