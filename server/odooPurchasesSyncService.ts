import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { executeKw } from './odoo.ts';
import { getGoogleAccessToken } from './googleCredentials.ts';
import {
  getProductionConfig,
  saveProductionConfig,
  loadLocalPurchases,
  saveLocalPurchases,
  updateProductionCosts,
  isLecheLaEstrellaPurchase,
  generateLecheLaEstrellaLot,
  PurchaseRecord
} from './productionService.ts';
import {
  loadLocalOdooCatalog,
  syncOdooMasterCatalog,
  resolveOdooProductForAppItem,
  resolveOdooSupplier,
  ensureSheetTabWithHeaders,
  appendOdooSyncAuditRow,
  normSyncText,
  WH_RECEIPTS_PICKING_TYPE_ID,
  WH_STOCK_LOCATION_ID
} from './odooCatalogSyncService.ts';

const MASTER_SPREADSHEET_ID =
  process.env.NEW_SPREADSHEET_ID || '1Qh14NXamdskjHWPQj2VaijhwBGPSvSaPl2d76fEvElE';
const QUOTATIONS_SHEET_TAB = 'Cotizaciones_Compras';
const PURCHASES_SHEET_TAB = 'Compras';

const QUOTATIONS_STORE_FILE = path.join(process.cwd(), 'odoo_quotations_store.json');
const SYNC_META_FILE = path.join(process.cwd(), 'odoo_sync_meta.json');

export type QuotationStatus = 'BORRADOR' | 'ENVIADA' | 'APROBADA' | 'CONVERTIDA' | 'CANCELADA';

export interface QuotationLine {
  id: string;
  odooLineId?: number;
  odooProductId?: number;
  itemNombre: string;
  cantidadCompra: number;
  unidadCompra: string;
  factorConversion: number;
  unidadBase: string;
  cantidadBase: number;
  precioUnitarioCompra: number;
  costoUnitarioBase: number;
  subtotal: number;
  notas?: string;
}

export interface PurchaseQuotation {
  id: string;
  syncUuid: string;
  odooPoId?: number;
  folioOdoo?: string;
  folioApp: string;
  fecha: string;
  proveedor: string;
  odooPartnerId?: number;
  estado: QuotationStatus;
  odooState?: string;
  origen: 'APP' | 'ODOO';
  moneda: string;
  amountUntaxed: number;
  amountTax: number;
  amountTotal: number;
  notas?: string;
  creadoPor?: string;
  aprobadoPor?: string;
  lines: QuotationLine[];
  contentHash: string;
  writeDateOdoo?: string;
  updatedAt: string;
}

export interface OdooSyncMeta {
  lastCursorWriteDate: string | null;
  lastSyncAt: string | null;
  lastSyncSummary: string | null;
  totalSyncedQuotations: number;
  totalSyncedPurchases: number;
  recentEvents: {
    timestamp: string;
    direccion: 'ODOO->APP' | 'APP->ODOO' | 'BIDIRECCIONAL';
    entidad: string;
    referencia: string;
    accion: string;
    resultado: 'OK' | 'PARCIAL' | 'ERROR';
    detalle: string;
  }[];
}

let _quotationsCache: PurchaseQuotation[] | null = null;
let _syncMetaCache: OdooSyncMeta | null = null;
let _syncInFlight: Promise<any> | null = null;

export function loadLocalQuotations(): PurchaseQuotation[] {
  if (_quotationsCache) return _quotationsCache;
  try {
    if (fs.existsSync(QUOTATIONS_STORE_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(QUOTATIONS_STORE_FILE, 'utf8'));
      if (Array.isArray(parsed)) {
        _quotationsCache = parsed;
        return _quotationsCache;
      }
    }
  } catch (e: any) {
    console.warn('[odooPurchasesSyncService] Error leyendo cotizaciones locales:', e?.message);
  }
  _quotationsCache = [];
  return _quotationsCache;
}

export function saveLocalQuotations(list: PurchaseQuotation[]) {
  _quotationsCache = list;
  try {
    const tmp = `${QUOTATIONS_STORE_FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(list, null, 2), 'utf8');
    fs.renameSync(tmp, QUOTATIONS_STORE_FILE);
  } catch (e: any) {
    console.error('[odooPurchasesSyncService] Error guardando cotizaciones:', e?.message);
  }
}

export function loadSyncMeta(): OdooSyncMeta {
  if (_syncMetaCache) return _syncMetaCache;
  try {
    if (fs.existsSync(SYNC_META_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(SYNC_META_FILE, 'utf8'));
      if (parsed && typeof parsed === 'object') {
        _syncMetaCache = parsed;
        return _syncMetaCache!;
      }
    }
  } catch {}
  _syncMetaCache = {
    lastCursorWriteDate: null,
    lastSyncAt: null,
    lastSyncSummary: null,
    totalSyncedQuotations: 0,
    totalSyncedPurchases: 0,
    recentEvents: []
  };
  return _syncMetaCache;
}

function saveSyncMeta(meta: OdooSyncMeta) {
  if (meta.recentEvents.length > 60) {
    meta.recentEvents = meta.recentEvents.slice(0, 60);
  }
  _syncMetaCache = meta;
  try {
    fs.writeFileSync(SYNC_META_FILE, JSON.stringify(meta, null, 2), 'utf8');
  } catch {}
}

function recordSyncEvent(entry: {
  direccion: 'ODOO->APP' | 'APP->ODOO' | 'BIDIRECCIONAL';
  entidad: string;
  referencia: string;
  accion: string;
  resultado: 'OK' | 'PARCIAL' | 'ERROR';
  detalle: string;
}) {
  const meta = loadSyncMeta();
  meta.recentEvents.unshift({
    timestamp: new Date().toISOString(),
    ...entry
  });
  saveSyncMeta(meta);
  appendOdooSyncAuditRow(entry).catch(() => {});
}

function computeOrderContentHash(payload: {
  state: string;
  partnerId?: number;
  amountTotal: number;
  lines: { odooProductId?: number; qty: number; price: number }[];
}): string {
  const canonical = JSON.stringify({
    s: payload.state,
    p: payload.partnerId || 0,
    t: Number((payload.amountTotal || 0).toFixed(2)),
    l: payload.lines.map((x) => [x.odooProductId || 0, Number(x.qty.toFixed(4)), Number(x.price.toFixed(4))])
  });
  return crypto.createHash('sha256').update(canonical).digest('hex').slice(0, 16);
}

function extractSyncUuidFromOrigin(origin?: string | false): string | null {
  if (!origin) return null;
  const m = String(origin).match(/APP-UUID:([a-zA-Z0-9_-]+)/);
  return m ? m[1] : null;
}

function mapOdooStateToQuotationStatus(odooState: string): QuotationStatus {
  if (odooState === 'sent') return 'ENVIADA';
  if (odooState === 'to approve') return 'APROBADA';
  if (odooState === 'purchase' || odooState === 'done') return 'CONVERTIDA';
  if (odooState === 'cancel') return 'CANCELADA';
  return 'BORRADOR';
}

/**
 * Valida la recepción de inventario (`stock.picking`) de una Orden de Compra en Odoo hacia `WH/Stock` (ID 8).
 * Idempotente: si el picking ya está `done`, lo reporta sin duplicar movimientos.
 */
async function validateIncomingPickingsForPO(
  odooPoId: number,
  loteNote?: string
): Promise<{ pickingIds: number[]; validatedCount: number; message: string }> {
  try {
    const pickings = await executeKw(
      'stock.picking',
      'search_read',
      [[['purchase_id', '=', odooPoId], ['state', 'not in', ['cancel']]]],
      { fields: ['id', 'name', 'state', 'location_dest_id', 'move_ids_without_package'] }
    );
    const list = Array.isArray(pickings) ? pickings : [];
    const pickingIds: number[] = [];
    let validatedCount = 0;

    for (const pk of list) {
      pickingIds.push(pk.id);
      if (pk.state === 'done') {
        validatedCount++;
        continue;
      }

      // Asegurar cantidades recibidas en cada stock.move (compatible Odoo 17/18)
      const moveIds: number[] = Array.isArray(pk.move_ids_without_package) ? pk.move_ids_without_package : [];
      if (moveIds.length > 0) {
        const moves = await executeKw('stock.move', 'read', [moveIds], {
          fields: ['id', 'product_uom_qty', 'quantity']
        });
        for (const mv of Array.isArray(moves) ? moves : []) {
          const demand = Number(mv.product_uom_qty) || 0;
          if (demand > 0) {
            await executeKw('stock.move', 'write', [[mv.id], { quantity: demand, picked: true }]).catch(() => {});
          }
        }
      }

      if (loteNote) {
        await executeKw('stock.picking', 'write', [[pk.id], { note: loteNote.slice(0, 500) }]).catch(() => {});
      }

      // Intentar validar recepción directamente
      try {
        await executeKw('stock.picking', 'button_validate', [[pk.id]]);
        validatedCount++;
      } catch (valErr: any) {
        // Algunos wizard de Odoo devuelven un dict de acción (ej. immediate transfer); verificar si quedó done
        const check = await executeKw('stock.picking', 'read', [[pk.id]], { fields: ['state'] }).catch(() => []);
        if (Array.isArray(check) && check[0]?.state === 'done') {
          validatedCount++;
        } else {
          console.warn(`[odooPurchasesSyncService] Picking #${pk.id} quedó pendiente de validación manual:`, valErr?.message);
        }
      }
    }

    return {
      pickingIds,
      validatedCount,
      message:
        validatedCount > 0
          ? `Recepción validada en WH/Stock (${validatedCount}/${list.length} albarán)`
          : list.length > 0
          ? `Orden confirmada; albarán(es) #${pickingIds.join(',')} en espera de validación en WH/Stock`
          : 'Orden confirmada (sin albarán almacenable requerido)'
    };
  } catch (err: any) {
    return {
      pickingIds: [],
      validatedCount: 0,
      message: `Aviso validando recepción WH/Stock: ${err?.message || String(err)}`
    };
  }
}

/**
 * Espejo completo de `Cotizaciones_Compras` en Google Sheets.
 */
export async function syncQuotationsToGoogleSheet(quotations?: PurchaseQuotation[]): Promise<void> {
  try {
    const token = await getGoogleAccessToken();
    if (!token) return;
    const list = quotations || loadLocalQuotations();
    const headers = [
      'Sync UUID',
      'ID Odoo PO',
      'Folio Odoo',
      'Folio App',
      'Fecha',
      'Proveedor',
      'Estado',
      'Origen',
      'Insumo / Producto',
      'ID Producto Odoo',
      'Cant. Compra',
      'Unidad Compra',
      'Factor Conv.',
      'Cant. Base',
      'Unidad Base',
      'Precio Unit. Compra ($)',
      'Costo Unit. Base ($)',
      'Subtotal ($)',
      'Total Orden ($)',
      'Notas / Actualizado'
    ];
    await ensureSheetTabWithHeaders(token, QUOTATIONS_SHEET_TAB, headers, 'T');

    await fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${MASTER_SPREADSHEET_ID}/values/'${encodeURIComponent(QUOTATIONS_SHEET_TAB)}'!A2:T:clear`,
      { method: 'POST', headers: { Authorization: `Bearer ${token}` } }
    );

    const rows: any[][] = [];
    for (const q of list.slice(0, 300)) {
      const qLines = q.lines.length > 0 ? q.lines : [{
        id: 'empty',
        itemNombre: '(Sin líneas)',
        cantidadCompra: 0,
        unidadCompra: '',
        factorConversion: 1,
        unidadBase: '',
        cantidadBase: 0,
        precioUnitarioCompra: 0,
        costoUnitarioBase: 0,
        subtotal: 0
      }];
      for (const l of qLines) {
        rows.push([
          q.syncUuid,
          q.odooPoId || '',
          q.folioOdoo || '',
          q.folioApp || '',
          q.fecha,
          q.proveedor,
          q.estado,
          q.origen,
          l.itemNombre,
          l.odooProductId || '',
          l.cantidadCompra,
          l.unidadCompra,
          l.factorConversion,
          l.cantidadBase,
          l.unidadBase,
          Number((l.precioUnitarioCompra || 0).toFixed(4)),
          Number((l.costoUnitarioBase || 0).toFixed(4)),
          Number((l.subtotal || 0).toFixed(2)),
          Number((q.amountTotal || 0).toFixed(2)),
          `${q.notas || ''} (${q.updatedAt.slice(0, 16)})`.trim()
        ]);
      }
    }

    if (rows.length > 0) {
      await fetch(
        `https://sheets.googleapis.com/v4/spreadsheets/${MASTER_SPREADSHEET_ID}/values/'${encodeURIComponent(QUOTATIONS_SHEET_TAB)}'!A2:T${rows.length + 1}?valueInputOption=USER_ENTERED`,
        {
          method: 'PUT',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ values: rows })
        }
      );
    }
  } catch (err: any) {
    console.warn('[odooPurchasesSyncService] Aviso actualizando Cotizaciones_Compras en Sheets:', err?.message);
  }
}

/**
 * Espejo de Compras recientes (Odoo + App) en pestaña `Compras` de Google Sheets.
 */
async function appendSyncedPurchasesToSheet(records: PurchaseRecord[]): Promise<void> {
  if (!records || records.length === 0) return;
  try {
    const token = await getGoogleAccessToken();
    if (!token) return;
    await ensureSheetTabWithHeaders(
      token,
      PURCHASES_SHEET_TAB,
      [
        'Fecha Compra',
        'Folio / PO Odoo',
        'Proveedor',
        'Insumo / Producto',
        'Lote Origen',
        'Fecha Caducidad',
        'Presentación',
        'Total Unidades Base',
        'Unidad Base',
        'Costo Total ($)',
        'Costo Unitario Base ($)',
        'Notas',
        'Origen Sync',
        'ID Odoo PO',
        'Estado Lote',
        'Sync UUID'
      ],
      'P'
    );

    const rows = records.map((p) => [
      p.fechaCompra,
      p.folioOdoo || p.folio || '',
      p.proveedor,
      p.itemNombre,
      p.loteOrigen || '',
      p.fechaCaducidad || '',
      `${p.empaquesCantidad} ${p.empaqueTipo} x ${p.contenidoPorEmpaque} ${p.unidadBase}`,
      p.totalUnidadesBase,
      p.unidadBase,
      Number((p.costoTotal || 0).toFixed(2)),
      Number((p.costoUnitarioBase || 0).toFixed(4)),
      p.notas || '',
      p.origen || 'APP',
      p.odooPoId || '',
      p.estadoLote || (p.loteOrigen ? 'COMPLETO' : 'PENDIENTE_LOTE'),
      p.syncUuid || ''
    ]);

    await fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${MASTER_SPREADSHEET_ID}/values/'${encodeURIComponent(PURCHASES_SHEET_TAB)}'!A:P:append?valueInputOption=USER_ENTERED`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ values: rows })
      }
    );
  } catch (err: any) {
    console.warn('[odooPurchasesSyncService] Aviso agregando compras a Sheets:', err?.message);
  }
}

/**
 * Actualiza automáticamente `productionConfig.json` (y luego pestaña `Costos`) con los nuevos costos
 * unitarios base de compras recibidas — SOLO para futuras producciones (NUNCA modifica lotes ya costeados).
 */
async function updateMasterCostsForFutureProductions(
  updates: { itemNombre: string; costoUnitarioBase: number; proveedor: string; unidadBase: string; isIngredient: boolean; presentation?: string; empaqueCost?: number }[]
): Promise<number> {
  if (!updates || updates.length === 0) return 0;
  const config = getProductionConfig();
  if (!config.ingredients) config.ingredients = [];
  let changed = 0;

  for (const u of updates) {
    if (!u.itemNombre || !(u.costoUnitarioBase > 0)) continue;
    const normTarget = normSyncText(u.itemNombre);

    // Buscar coincidencia directa o por alias de receta anterior (puente de migración)
    const catMatch = resolveOdooProductForAppItem(u.itemNombre);
    const aliasList = catMatch?.aliasRecetaAnterior
      ? catMatch.aliasRecetaAnterior.split(/[,;|]/).map((a) => normSyncText(a)).filter(Boolean)
      : [];

    const existing = config.ingredients.find((i: any) => {
      const n = normSyncText(i.name);
      return n === normTarget || aliasList.includes(n);
    });

    if (existing) {
      const newCost = Number(u.costoUnitarioBase.toFixed(4));
      if (Math.abs((Number(existing.unitCost) || 0) - newCost) > 0.0001) {
        existing.unitCost = newCost;
        changed++;
      }
      if (u.proveedor) existing.provider = u.proveedor;
      if (u.unidadBase) existing.baseUnit = u.unidadBase;
      if (u.presentation) existing.empaquePresentation = u.presentation;
      if (u.empaqueCost) existing.empaqueCost = Number(u.empaqueCost.toFixed(2));
    } else {
      config.ingredients.unshift({
        name: u.itemNombre.trim(),
        unitCost: Number(u.costoUnitarioBase.toFixed(4)),
        isIngredient: u.isIngredient,
        applicableCategories: [],
        provider: u.proveedor || 'Odoo',
        empaquePresentation: u.presentation || `1 ${u.unidadBase || 'pz'}`,
        empaqueCost: u.empaqueCost ? Number(u.empaqueCost.toFixed(2)) : Number(u.costoUnitarioBase.toFixed(2)),
        baseUnit: u.unidadBase || 'pz'
      });
      changed++;
    }
  }

  if (changed > 0) {
    saveProductionConfig(config);
    await updateProductionCosts(config.ingredients).catch(() => {});
  }
  return changed;
}

// =========================================================================
// FASE 2: CREAR, APROBAR Y CANCELAR COTIZACIONES DE COMPRA (APP -> ODOO + SHEETS)
// =========================================================================

export async function createPurchaseQuotation(params: {
  fecha?: string;
  proveedor: string;
  odooPartnerId?: number;
  folioApp?: string;
  notas?: string;
  creadoPor?: string;
  lines: {
    odooProductId?: number;
    itemNombre: string;
    cantidadCompra: number;
    precioUnitarioCompra: number;
    unidadCompra?: string;
    factorConversion?: number;
    unidadBase?: string;
    notas?: string;
  }[];
}): Promise<{ success: boolean; message: string; quotation?: PurchaseQuotation }> {
  if (!params.lines || params.lines.length === 0) {
    return { success: false, message: 'Agrega al menos un insumo o producto a la cotización.' };
  }

  // Asegurar catálogo cargado
  let catalog = loadLocalOdooCatalog();
  if (catalog.products.length === 0) {
    const syncRes = await syncOdooMasterCatalog({ syncToSheet: false }).catch(() => null);
    if (syncRes?.catalog) catalog = syncRes.catalog;
  }

  const supplier = resolveOdooSupplier(params.proveedor, params.odooPartnerId);
  if (!supplier) {
    return {
      success: false,
      message: `Proveedor "${params.proveedor}" no encontrado en Odoo. Da de alta el proveedor en Odoo y presiona "Sincronizar Catálogo de Odoo".`
    };
  }

  const resolvedLines: QuotationLine[] = [];
  const odooOrderLines: any[] = [];

  for (let idx = 0; idx < params.lines.length; idx++) {
    const ln = params.lines[idx];
    const qty = Number(ln.cantidadCompra) || 0;
    const price = Number(ln.precioUnitarioCompra) || 0;
    if (qty <= 0) {
      return { success: false, message: `Cantidad inválida en línea #${idx + 1} (${ln.itemNombre}).` };
    }

    const odooProd = resolveOdooProductForAppItem(ln.itemNombre, ln.odooProductId);
    if (!odooProd) {
      return {
        success: false,
        message: `Regla de catálogo maestro: "${ln.itemNombre}" aún no existe en Odoo. Créalo primero en Odoo y sincroniza el catálogo.`
      };
    }

    const factor = Number(ln.factorConversion) > 0 ? Number(ln.factorConversion) : odooProd.factorConversion || 1;
    const unidadBase = ln.unidadBase || odooProd.unidadBasePlanta || 'pz';
    const cantidadBase = Number((qty * factor).toFixed(4));
    const subtotal = Number((qty * price).toFixed(2));
    const costoUnitarioBase = cantidadBase > 0 ? Number((subtotal / cantidadBase).toFixed(4)) : 0;

    resolvedLines.push({
      id: `ql_${Date.now()}_${idx}`,
      odooProductId: odooProd.odooProductId,
      itemNombre: odooProd.name,
      cantidadCompra: qty,
      unidadCompra: ln.unidadCompra || odooProd.uomPoName || odooProd.uomName,
      factorConversion: factor,
      unidadBase,
      cantidadBase,
      precioUnitarioCompra: price,
      costoUnitarioBase,
      subtotal,
      notas: ln.notas
    });

    odooOrderLines.push([
      0,
      0,
      {
        product_id: odooProd.odooProductId,
        name: ln.notas ? `${odooProd.name} — ${ln.notas}` : odooProd.name,
        product_qty: qty,
        product_uom: odooProd.uomPoId || odooProd.uomId || 1,
        price_unit: price
      }
    ]);
  }

  const fecha = params.fecha || new Date().toISOString().slice(0, 10);
  const syncUuid = `cot_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const folioApp = (params.folioApp || `COT-${fecha.replace(/-/g, '')}-${String(Date.now()).slice(-3)}`).trim();

  // Crear RfQ (purchase.order en estado draft) en Odoo
  const odooPoId: number = await executeKw('purchase.order', 'create', [{
    partner_id: supplier.odooPartnerId,
    picking_type_id: WH_RECEIPTS_PICKING_TYPE_ID,
    origin: `APP-UUID:${syncUuid}`,
    partner_ref: folioApp,
    notes: params.notas || `Cotización creada desde App por ${params.creadoPor || 'Compras'}`,
    order_line: odooOrderLines
  }]);

  const createdPoArr = await executeKw('purchase.order', 'read', [[odooPoId]], {
    fields: ['id', 'name', 'state', 'amount_untaxed', 'amount_tax', 'amount_total', 'write_date', 'order_line']
  });
  const createdPo = Array.isArray(createdPoArr) && createdPoArr[0] ? createdPoArr[0] : null;

  if (createdPo && Array.isArray(createdPo.order_line)) {
    createdPo.order_line.forEach((lineId: number, idx: number) => {
      if (resolvedLines[idx]) resolvedLines[idx].odooLineId = lineId;
    });
  }

  const amountUntaxed = Number(createdPo?.amount_untaxed) || resolvedLines.reduce((s, l) => s + l.subtotal, 0);
  const amountTax = Number(createdPo?.amount_tax) || 0;
  const amountTotal = Number(createdPo?.amount_total) || amountUntaxed + amountTax;

  const quotation: PurchaseQuotation = {
    id: `QUOT-${odooPoId}`,
    syncUuid,
    odooPoId,
    folioOdoo: createdPo?.name || `PO-${odooPoId}`,
    folioApp,
    fecha,
    proveedor: supplier.name,
    odooPartnerId: supplier.odooPartnerId,
    estado: mapOdooStateToQuotationStatus(createdPo?.state || 'draft'),
    odooState: createdPo?.state || 'draft',
    origen: 'APP',
    moneda: 'MXN',
    amountUntaxed,
    amountTax,
    amountTotal,
    notas: params.notas,
    creadoPor: params.creadoPor || 'Compras',
    lines: resolvedLines,
    contentHash: computeOrderContentHash({
      state: createdPo?.state || 'draft',
      partnerId: supplier.odooPartnerId,
      amountTotal,
      lines: resolvedLines.map((l) => ({ odooProductId: l.odooProductId, qty: l.cantidadCompra, price: l.precioUnitarioCompra }))
    }),
    writeDateOdoo: createdPo?.write_date || new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };

  const quotations = loadLocalQuotations();
  quotations.unshift(quotation);
  saveLocalQuotations(quotations);

  syncQuotationsToGoogleSheet(quotations).catch(() => {});
  recordSyncEvent({
    direccion: 'APP->ODOO',
    entidad: 'Cotizacion_Compra',
    referencia: quotation.folioOdoo || quotation.folioApp,
    accion: 'CREATE_RFQ',
    resultado: 'OK',
    detalle: `Cotización creada en Odoo (${quotation.folioOdoo}) para ${supplier.name} · ${resolvedLines.length} línea(s) · Total $${amountTotal.toFixed(2)}.`
  });

  return {
    success: true,
    message: `✅ Cotización ${quotation.folioOdoo} creada en Odoo y sincronizada en Google Sheets (${resolvedLines.length} línea(s)).`,
    quotation
  };
}

/**
 * Aprueba una cotización de compra en la App -> la confirma en Odoo (`button_confirm`),
 * valida recepción en WH/Stock (ID 8), registra la compra en la App/Sheets y actualiza Costos automáticamente
 * sin modificar lotes ya costeados.
 */
export async function approveQuotationToPurchase(params: {
  quotationId: string;
  aprobadoPor?: string;
  receiveInWHStock?: boolean;
  lotesPorLinea?: Record<string, { loteOrigen: string; fechaCaducidad?: string }>;
  loteOrigenGeneral?: string;
  fechaCaducidadGeneral?: string;
  notas?: string;
}): Promise<{
  success: boolean;
  message: string;
  quotation?: PurchaseQuotation;
  purchases?: PurchaseRecord[];
  pickingSummary?: string;
}> {
  const quotations = loadLocalQuotations();
  const q = quotations.find(
    (item) =>
      item.id === params.quotationId ||
      item.syncUuid === params.quotationId ||
      (item.odooPoId && String(item.odooPoId) === String(params.quotationId))
  );
  if (!q) return { success: false, message: 'Cotización no encontrada.' };
  if (q.estado === 'CONVERTIDA') {
    return { success: false, message: `La cotización ${q.folioOdoo || q.folioApp} ya fue confirmada como compra.` };
  }
  if (q.estado === 'CANCELADA') {
    return { success: false, message: 'No se puede aprobar una cotización cancelada.' };
  }
  if (!q.odooPoId) {
    return { success: false, message: 'Esta cotización no tiene ID de Odoo vinculado.' };
  }

  // Confirmar orden en Odoo (draft/sent -> purchase)
  await executeKw('purchase.order', 'button_confirm', [[q.odooPoId]]);

  const localPurchases = loadLocalPurchases();
  const fechaCompra = new Date(Date.now() - 6 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const usedLotsApprove: string[] = localPurchases.map((p) => p.loteOrigen || '').filter(Boolean);
  const resolvedLineLots = new Map<string, string>();
  for (const ln of q.lines) {
    const lInfo = params.lotesPorLinea?.[ln.id] || params.lotesPorLinea?.[String(ln.odooLineId || '')];
    let lote = (lInfo?.loteOrigen || params.loteOrigenGeneral || '').trim();
    if (!lote && isLecheLaEstrellaPurchase(ln.itemNombre, q.proveedor)) {
      lote = generateLecheLaEstrellaLot(fechaCompra, usedLotsApprove);
      usedLotsApprove.push(lote);
    }
    resolvedLineLots.set(ln.id, lote);
  }

  const loteSummary = q.lines
    .map((ln) => {
      const lote = resolvedLineLots.get(ln.id) || '';
      return lote ? `${ln.itemNombre}: Lote ${lote}` : null;
    })
    .filter(Boolean)
    .join(' | ');

  // Validar recepción en WH/Stock (ID 8) si aplica
  let pickingInfo = { pickingIds: [] as number[], validatedCount: 0, message: 'Sin validación de almacén solicitada' };
  if (params.receiveInWHStock !== false) {
    pickingInfo = await validateIncomingPickingsForPO(
      q.odooPoId,
      loteSummary ? `Trazabilidad App: ${loteSummary}` : undefined
    );
  }

  const freshArr = await executeKw('purchase.order', 'read', [[q.odooPoId]], {
    fields: ['id', 'name', 'state', 'amount_untaxed', 'amount_tax', 'amount_total', 'write_date']
  });
  const freshPo = Array.isArray(freshArr) && freshArr[0] ? freshArr[0] : null;

  q.estado = 'CONVERTIDA';
  q.odooState = freshPo?.state || 'purchase';
  q.aprobadoPor = params.aprobadoPor || 'Gerencia';
  q.amountTotal = Number(freshPo?.amount_total) || q.amountTotal;
  q.writeDateOdoo = freshPo?.write_date || q.writeDateOdoo;
  q.updatedAt = new Date().toISOString();
  q.contentHash = computeOrderContentHash({
    state: q.odooState,
    partnerId: q.odooPartnerId,
    amountTotal: q.amountTotal,
    lines: q.lines.map((l) => ({ odooProductId: l.odooProductId, qty: l.cantidadCompra, price: l.precioUnitarioCompra }))
  });
  saveLocalQuotations(quotations);

  // Registrar en purchases_store.json (idempotente) + actualizar Costos vigentes (sin tocar lotes ya costeados)
  const createdPurchases: PurchaseRecord[] = [];
  const costUpdates: any[] = [];

  for (let idx = 0; idx < q.lines.length; idx++) {
    const ln = q.lines[idx];
    const dup = localPurchases.find(
      (p) =>
        p.odooPoId === q.odooPoId &&
        ((ln.odooLineId && p.odooLineId === ln.odooLineId) || normSyncText(p.itemNombre) === normSyncText(ln.itemNombre))
    );
    if (dup) continue;

    const lInfo = params.lotesPorLinea?.[ln.id] || params.lotesPorLinea?.[String(ln.odooLineId || '')];
    const loteOrigen = resolvedLineLots.get(ln.id) || (lInfo?.loteOrigen || params.loteOrigenGeneral || '').trim();
    const fechaCaducidad = (lInfo?.fechaCaducidad || params.fechaCaducidadGeneral || '').trim();
    const catItem = resolveOdooProductForAppItem(ln.itemNombre, ln.odooProductId);
    const isIng = catItem ? catItem.tipoPlanta === 'ingrediente' : true;

    const rec: PurchaseRecord = {
      id: `PUR-ODOO-${q.odooPoId}-${ln.odooLineId || idx}`,
      fechaCompra,
      fechaCaptura: new Date().toISOString(),
      folio: q.folioOdoo || q.folioApp,
      itemNombre: ln.itemNombre,
      isIngredient: isIng,
      proveedor: q.proveedor,
      loteOrigen,
      origenProveedor: q.proveedor,
      fechaCaducidad,
      empaqueTipo: ln.unidadCompra || 'Unidad',
      empaquesCantidad: ln.cantidadCompra,
      contenidoPorEmpaque: ln.factorConversion || 1,
      unidadBase: ln.unidadBase || 'pz',
      totalUnidadesBase: ln.cantidadBase,
      costoTotal: ln.subtotal,
      subtotal: ln.subtotal,
      impuestoTipo: q.amountTax > 0 ? 'mas_iva' : 'sin_iva',
      montoIva: 0,
      costoPorEmpaque: ln.precioUnitarioCompra,
      costoUnitarioBase: ln.costoUnitarioBase,
      notas: [params.notas || q.notas, `Aprobada desde cotización ${q.folioOdoo}`].filter(Boolean).join(' · '),
      syncUuid: q.syncUuid,
      odooPoId: q.odooPoId,
      odooLineId: ln.odooLineId,
      odooProductId: ln.odooProductId,
      folioOdoo: q.folioOdoo,
      odooState: q.odooState,
      odooPickingIds: pickingInfo.pickingIds,
      odooSynced: true,
      origen: q.origen,
      estadoLote: loteOrigen ? 'COMPLETO' : 'PENDIENTE_LOTE'
    };

    localPurchases.unshift(rec);
    createdPurchases.push(rec);
    costUpdates.push({
      itemNombre: rec.itemNombre,
      costoUnitarioBase: rec.costoUnitarioBase,
      proveedor: rec.proveedor,
      unidadBase: rec.unidadBase,
      isIngredient: rec.isIngredient,
      presentation: `${rec.contenidoPorEmpaque} ${rec.unidadBase} (${rec.empaqueTipo})`,
      empaqueCost: rec.costoPorEmpaque
    });
  }

  if (createdPurchases.length > 0) {
    saveLocalPurchases(localPurchases);
    await updateMasterCostsForFutureProductions(costUpdates);
    appendSyncedPurchasesToSheet(createdPurchases).catch(() => {});
  }

  syncQuotationsToGoogleSheet(quotations).catch(() => {});
  // Refrescar stock WH/Stock en segundo plano
  syncOdooMasterCatalog({ syncToSheet: false }).catch(() => {});

  recordSyncEvent({
    direccion: 'APP->ODOO',
    entidad: 'Compra_Confirmada',
    referencia: q.folioOdoo || q.folioApp,
    accion: 'APPROVE_AND_RECEIVE_WH',
    resultado: 'OK',
    detalle: `${q.folioOdoo} confirmada en Odoo (${pickingInfo.message}) · ${createdPurchases.length} línea(s) sumadas a Inventario y Costos.`
  });

  return {
    success: true,
    message: `✅ Cotización ${q.folioOdoo} confirmada como Compra en Odoo. ${pickingInfo.message}. Costos vigentes actualizados (sin tocar lotes ya costeados).`,
    quotation: q,
    purchases: createdPurchases,
    pickingSummary: pickingInfo.message
  };
}

export async function cancelPurchaseQuotation(params: {
  quotationId: string;
  usuario?: string;
}): Promise<{ success: boolean; message: string; quotation?: PurchaseQuotation }> {
  const quotations = loadLocalQuotations();
  const q = quotations.find(
    (item) =>
      item.id === params.quotationId ||
      item.syncUuid === params.quotationId ||
      (item.odooPoId && String(item.odooPoId) === String(params.quotationId))
  );
  if (!q) return { success: false, message: 'Cotización no encontrada.' };
  if (q.estado === 'CONVERTIDA') {
    return { success: false, message: 'Esta cotización ya fue convertida en compra; cancélala directo en Odoo si procede.' };
  }

  if (q.odooPoId) {
    await executeKw('purchase.order', 'button_cancel', [[q.odooPoId]]);
  }

  q.estado = 'CANCELADA';
  q.odooState = 'cancel';
  q.updatedAt = new Date().toISOString();
  saveLocalQuotations(quotations);

  syncQuotationsToGoogleSheet(quotations).catch(() => {});
  recordSyncEvent({
    direccion: 'APP->ODOO',
    entidad: 'Cotizacion_Compra',
    referencia: q.folioOdoo || q.folioApp,
    accion: 'CANCEL_RFQ',
    resultado: 'OK',
    detalle: `Cancelada por ${params.usuario || 'Gerencia'}.`
  });

  return { success: true, message: `Cotización ${q.folioOdoo || q.folioApp} cancelada en Odoo y la App.`, quotation: q };
}

// =========================================================================
// FASE 3A: ENVIAR COMPRA DIRECTA DE LA APP A ODOO (PO + RECEPCIÓN WH/STOCK)
// =========================================================================

export async function pushAppPurchasesToOdoo(params: {
  purchases: PurchaseRecord[];
  proveedor: string;
  odooPartnerId?: number;
  folio?: string;
  notas?: string;
  receiveInWHStock?: boolean;
}): Promise<{
  synced: boolean;
  odooPoId?: number;
  folioOdoo?: string;
  pickingIds?: number[];
  matchedCount: number;
  unmatchedItems: string[];
  message: string;
}> {
  if (!params.purchases || params.purchases.length === 0) {
    return { synced: false, matchedCount: 0, unmatchedItems: [], message: 'Sin líneas para sincronizar con Odoo.' };
  }

  let catalog = loadLocalOdooCatalog();
  if (catalog.products.length === 0) {
    const res = await syncOdooMasterCatalog({ syncToSheet: false }).catch(() => null);
    if (res?.catalog) catalog = res.catalog;
  }

  const supplier = resolveOdooSupplier(params.proveedor, params.odooPartnerId);
  if (!supplier) {
    return {
      synced: false,
      matchedCount: 0,
      unmatchedItems: params.purchases.map((p) => p.itemNombre),
      message: `Compra guardada en App/Sheets. Proveedor "${params.proveedor}" aún no existe en Odoo (créalo en Odoo para sincronizar).`
    };
  }

  const matchedPairs: { purchase: PurchaseRecord; odooProdId: number; uomPoId: number; qtyOdoo: number; priceOdoo: number }[] = [];
  const unmatchedItems: string[] = [];

  for (const p of params.purchases) {
    const catProd = resolveOdooProductForAppItem(p.itemNombre, p.odooProductId);
    if (!catProd) {
      unmatchedItems.push(p.itemNombre);
      continue;
    }
    const factor = catProd.factorConversion > 0 ? catProd.factorConversion : 1;
    // Si el producto en Odoo se compra en unidades base (factor=1), mandar totalUnidadesBase; si tiene factor > 1, convertir a unidad de compra de Odoo
    const qtyOdoo = factor > 1 ? Number((p.totalUnidadesBase / factor).toFixed(4)) : Number(p.totalUnidadesBase);
    const priceOdoo = qtyOdoo > 0 ? Number(((p.subtotal || p.costoTotal) / qtyOdoo).toFixed(4)) : Number(p.costoUnitarioBase);

    matchedPairs.push({
      purchase: p,
      odooProdId: catProd.odooProductId,
      uomPoId: catProd.uomPoId || catProd.uomId || 1,
      qtyOdoo,
      priceOdoo
    });
  }

  if (matchedPairs.length === 0) {
    return {
      synced: false,
      matchedCount: 0,
      unmatchedItems,
      message: `Compra guardada en App/Sheets. Ningún insumo de esta factura tiene vínculo aún en el catálogo de Odoo (${unmatchedItems.join(', ')}).`
    };
  }

  const syncUuid = `pur_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const lotesNote = matchedPairs
    .map((mp) => `${mp.purchase.itemNombre}: Lote ${mp.purchase.loteOrigen || 'N/A'}${mp.purchase.fechaCaducidad ? ` (Cad: ${mp.purchase.fechaCaducidad})` : ''}`)
    .join(' | ');

  const odooPoId: number = await executeKw('purchase.order', 'create', [{
    partner_id: supplier.odooPartnerId,
    picking_type_id: WH_RECEIPTS_PICKING_TYPE_ID,
    origin: `APP-UUID:${syncUuid}`,
    partner_ref: params.folio || matchedPairs[0].purchase.folio || '',
    notes: [params.notas, `Trazabilidad App: ${lotesNote}`].filter(Boolean).join(' | '),
    order_line: matchedPairs.map((mp) => [
      0,
      0,
      {
        product_id: mp.odooProdId,
        name: `${mp.purchase.itemNombre} [Lote: ${mp.purchase.loteOrigen}]`,
        product_qty: mp.qtyOdoo,
        product_uom: mp.uomPoId,
        price_unit: mp.priceOdoo
      }
    ])
  }]);

  await executeKw('purchase.order', 'button_confirm', [[odooPoId]]);

  const pickingInfo =
    params.receiveInWHStock !== false
      ? await validateIncomingPickingsForPO(odooPoId, lotesNote)
      : { pickingIds: [], validatedCount: 0, message: 'Recepción pendiente en Odoo' };

  const poRead = await executeKw('purchase.order', 'read', [[odooPoId]], {
    fields: ['id', 'name', 'state', 'order_line']
  });
  const poObj = Array.isArray(poRead) && poRead[0] ? poRead[0] : null;
  const folioOdoo = poObj?.name || `PO-${odooPoId}`;
  const lineIds: number[] = Array.isArray(poObj?.order_line) ? poObj.order_line : [];

  // Actualizar los PurchaseRecord en purchases_store.json con su vínculo Odoo
  const allLocal = loadLocalPurchases();
  matchedPairs.forEach((mp, idx) => {
    const target = allLocal.find((x) => x.id === mp.purchase.id);
    if (target) {
      target.syncUuid = syncUuid;
      target.odooPoId = odooPoId;
      target.odooLineId = lineIds[idx];
      target.odooProductId = mp.odooProdId;
      target.folioOdoo = folioOdoo;
      target.odooState = poObj?.state || 'purchase';
      target.odooPickingIds = pickingInfo.pickingIds;
      target.odooSynced = true;
      target.origen = 'APP';
      target.estadoLote = target.loteOrigen ? 'COMPLETO' : 'PENDIENTE_LOTE';
    }
    mp.purchase.syncUuid = syncUuid;
    mp.purchase.odooPoId = odooPoId;
    mp.purchase.folioOdoo = folioOdoo;
    mp.purchase.odooSynced = true;
    mp.purchase.origen = 'APP';
  });
  saveLocalPurchases(allLocal);

  // Refrescar stock WH/Stock en segundo plano
  syncOdooMasterCatalog({ syncToSheet: false }).catch(() => {});

  recordSyncEvent({
    direccion: 'APP->ODOO',
    entidad: 'Compra_Directa',
    referencia: folioOdoo,
    accion: 'CREATE_CONFIRM_RECEIVE',
    resultado: unmatchedItems.length > 0 ? 'PARCIAL' : 'OK',
    detalle: `${matchedPairs.length} línea(s) enviadas a Odoo (${folioOdoo}) · ${pickingInfo.message}${
      unmatchedItems.length > 0 ? ` · Sin vínculo en Odoo: ${unmatchedItems.join(', ')}` : ''
    }`
  });

  return {
    synced: true,
    odooPoId,
    folioOdoo,
    pickingIds: pickingInfo.pickingIds,
    matchedCount: matchedPairs.length,
    unmatchedItems,
    message: `Orden ${folioOdoo} creada y confirmada en Odoo (${pickingInfo.message})${
      unmatchedItems.length > 0 ? ` · ${unmatchedItems.length} ítem(s) sin alta aún en Odoo` : ''
    }.`
  };
}

// =========================================================================
// FASE 3B: SINCRONIZACIÓN DELTA ODOO -> SHEETS -> APP (COTIZACIONES + COMPRAS)
// =========================================================================

export async function syncPurchasesAndQuotationsFromOdoo(options?: {
  incremental?: boolean;
  daysBack?: number;
  syncToSheet?: boolean;
}): Promise<{
  success: boolean;
  message: string;
  quotationsUpserted: number;
  purchasesUpserted: number;
  costsUpdated: number;
  skippedUnchanged: number;
}> {
  if (_syncInFlight) return _syncInFlight;

  const runner = async () => {
    const meta = loadSyncMeta();
    const incremental = options?.incremental !== false && Boolean(meta.lastCursorWriteDate);
    const daysBack = options?.daysBack || 90;

    // Asegurar catálogo de Odoo disponible para nombres y conversiones
    let catalog = loadLocalOdooCatalog();
    if (catalog.products.length === 0) {
      const catRes = await syncOdooMasterCatalog({ syncToSheet: false }).catch(() => null);
      if (catRes?.catalog) catalog = catRes.catalog;
    }

    const domain: any[] = [];
    if (incremental && meta.lastCursorWriteDate) {
      domain.push(['write_date', '>=', meta.lastCursorWriteDate]);
    } else {
      const sinceDate = new Date(Date.now() - daysBack * 24 * 60 * 60 * 1000)
        .toISOString()
        .slice(0, 19)
        .replace('T', ' ');
      domain.push(['date_order', '>=', sinceDate]);
    }

    const odooOrders = await executeKw('purchase.order', 'search_read', [domain], {
      fields: [
        'id',
        'name',
        'partner_id',
        'partner_ref',
        'origin',
        'state',
        'date_order',
        'amount_untaxed',
        'amount_tax',
        'amount_total',
        'notes',
        'write_date',
        'order_line'
      ],
      limit: 250,
      order: 'write_date desc'
    });

    const ordersList: any[] = Array.isArray(odooOrders) ? odooOrders : [];
    if (ordersList.length === 0) {
      meta.lastSyncAt = new Date().toISOString();
      meta.lastSyncSummary = 'Sin cambios nuevos en Odoo.';
      saveSyncMeta(meta);
      return {
        success: true,
        message: 'Sincronización al día: no hay cotizaciones ni compras nuevas en Odoo.',
        quotationsUpserted: 0,
        purchasesUpserted: 0,
        costsUpdated: 0,
        skippedUnchanged: 0
      };
    }

    // Leer TODAS las líneas en un solo RPC batch (evita N+1 y rate limit 429)
    const allLineIds: number[] = [];
    for (const o of ordersList) {
      if (Array.isArray(o.order_line)) {
        for (const lid of o.order_line) allLineIds.push(Number(lid));
      }
    }

    const linesByOrderId = new Map<number, any[]>();
    if (allLineIds.length > 0) {
      const rawLines = await executeKw('purchase.order.line', 'read', [allLineIds], {
        fields: [
          'id',
          'order_id',
          'product_id',
          'name',
          'product_qty',
          'qty_received',
          'product_uom',
          'price_unit',
          'price_subtotal',
          'price_total'
        ]
      });
      for (const ln of Array.isArray(rawLines) ? rawLines : []) {
        const oid = Array.isArray(ln.order_id) ? Number(ln.order_id[0]) : 0;
        if (!oid) continue;
        const arr = linesByOrderId.get(oid) || [];
        arr.push(ln);
        linesByOrderId.set(oid, arr);
      }
    }

    const quotations = loadLocalQuotations();
    const localPurchases = loadLocalPurchases();

    let quotationsUpserted = 0;
    let purchasesUpserted = 0;
    let skippedUnchanged = 0;
    let maxWriteDate = meta.lastCursorWriteDate || '';
    const newPurchasesForSheet: PurchaseRecord[] = [];
    const costUpdatesForFuture: any[] = [];
    let quotationsDirty = false;
    let purchasesDirty = false;

    for (const po of ordersList) {
      const poId = Number(po.id);
      const poName = String(po.name || `PO-${poId}`);
      const poState = String(po.state || 'draft');
      const partnerId = Array.isArray(po.partner_id) ? Number(po.partner_id[0]) : undefined;
      const partnerName = Array.isArray(po.partner_id) ? String(po.partner_id[1] || 'Proveedor Odoo') : 'Proveedor Odoo';
      const dateStr = String(po.date_order || new Date().toISOString()).slice(0, 10);
      const writeDate = String(po.write_date || '');
      if (writeDate > maxWriteDate) maxWriteDate = writeDate;

      const poLines = linesByOrderId.get(poId) || [];
      const extractedUuid = extractSyncUuidFromOrigin(po.origin);
      const syncUuid = extractedUuid || `odoo_po_${poId}`;

      const normalizedLines: QuotationLine[] = poLines.map((ln: any) => {
        const pid = Array.isArray(ln.product_id) ? Number(ln.product_id[0]) : undefined;
        const rawProdName = Array.isArray(ln.product_id) ? String(ln.product_id[1] || ln.name || '') : String(ln.name || '');
        // Quitar prefijo [SKU] que Odoo agrega al display_name
        const cleanName = rawProdName.replace(/^\[[^\]]+\]\s*/, '').trim() || rawProdName;
        const catItem = resolveOdooProductForAppItem(cleanName, pid);
        const factor = catItem && catItem.factorConversion > 0 ? catItem.factorConversion : 1;
        const unidadCompra = Array.isArray(ln.product_uom) ? String(ln.product_uom[1] || 'Unidad') : 'Unidad';
        const unidadBase = catItem?.unidadBasePlanta || unidadCompra;
        const qtyCompra = Number(ln.product_qty) || 0;
        const qtyBase = Number((qtyCompra * factor).toFixed(4));
        const priceUnit = Number(ln.price_unit) || 0;
        const subtotal = Number(ln.price_total) || Number(ln.price_subtotal) || Number((qtyCompra * priceUnit).toFixed(2));
        const costoUnitBase = qtyBase > 0 ? Number((subtotal / qtyBase).toFixed(4)) : 0;

        return {
          id: `ol_${ln.id}`,
          odooLineId: Number(ln.id),
          odooProductId: pid,
          itemNombre: catItem?.name || cleanName,
          cantidadCompra: qtyCompra,
          unidadCompra,
          factorConversion: factor,
          unidadBase,
          cantidadBase: qtyBase,
          precioUnitarioCompra: priceUnit,
          costoUnitarioBase: costoUnitBase,
          subtotal,
          notas: ln.name && normSyncText(ln.name) !== normSyncText(cleanName) ? String(ln.name).slice(0, 160) : undefined
        };
      });

      const contentHash = computeOrderContentHash({
        state: poState,
        partnerId,
        amountTotal: Number(po.amount_total) || 0,
        lines: normalizedLines.map((l) => ({ odooProductId: l.odooProductId, qty: l.cantidadCompra, price: l.precioUnitarioCompra }))
      });

      const existingQIdx = quotations.findIndex(
        (q) => q.odooPoId === poId || (extractedUuid && q.syncUuid === extractedUuid)
      );

      // 1) COTIZACIONES (draft / sent / to approve) o actualización de estado de una cotización existente
      if (['draft', 'sent', 'to approve'].includes(poState) || existingQIdx >= 0) {
        if (existingQIdx >= 0 && quotations[existingQIdx].contentHash === contentHash) {
          skippedUnchanged++;
        } else {
          const prevQ = existingQIdx >= 0 ? quotations[existingQIdx] : null;
          const upsertedQ: PurchaseQuotation = {
            id: prevQ?.id || `QUOT-${poId}`,
            syncUuid: prevQ?.syncUuid || syncUuid,
            odooPoId: poId,
            folioOdoo: poName,
            folioApp: prevQ?.folioApp || (po.partner_ref ? String(po.partner_ref) : poName),
            fecha: dateStr,
            proveedor: partnerName,
            odooPartnerId: partnerId,
            estado: mapOdooStateToQuotationStatus(poState),
            odooState: poState,
            origen: prevQ?.origen || (extractedUuid ? 'APP' : 'ODOO'),
            moneda: 'MXN',
            amountUntaxed: Number(po.amount_untaxed) || 0,
            amountTax: Number(po.amount_tax) || 0,
            amountTotal: Number(po.amount_total) || 0,
            notas: po.notes ? String(po.notes).replace(/<[^>]+>/g, '').trim().slice(0, 300) : prevQ?.notas,
            creadoPor: prevQ?.creadoPor || 'Odoo',
            aprobadoPor: prevQ?.aprobadoPor,
            lines: normalizedLines,
            contentHash,
            writeDateOdoo: writeDate,
            updatedAt: new Date().toISOString()
          };

          if (existingQIdx >= 0) quotations[existingQIdx] = upsertedQ;
          else quotations.unshift(upsertedQ);
          quotationsUpserted++;
          quotationsDirty = true;
        }
      }

      // 2) COMPRAS CONFIRMADAS / RECIBIDAS (purchase / done) -> purchases_store.json + Inventario + Costos
      if (poState === 'purchase' || poState === 'done') {
        for (const ln of normalizedLines) {
          if (ln.cantidadCompra <= 0) continue;
          const existingPIdx = localPurchases.findIndex(
            (p) =>
              p.odooPoId === poId &&
              ((ln.odooLineId && p.odooLineId === ln.odooLineId) || normSyncText(p.itemNombre) === normSyncText(ln.itemNombre))
          );

          const catItem = resolveOdooProductForAppItem(ln.itemNombre, ln.odooProductId);
          const isIng = catItem ? catItem.tipoPlanta === 'ingrediente' : true;

          if (existingPIdx >= 0) {
            const prevP = localPurchases[existingPIdx];
            // Conservar loteOrigen y fechaCaducidad capturados en la App; actualizar importes si cambiaron en Odoo
            const changed =
              Math.abs((Number(prevP.costoTotal) || 0) - ln.subtotal) > 0.01 ||
              Math.abs((Number(prevP.totalUnidadesBase) || 0) - ln.cantidadBase) > 0.001 ||
              prevP.odooState !== poState;
            if (changed) {
              prevP.empaquesCantidad = ln.cantidadCompra;
              prevP.contenidoPorEmpaque = ln.factorConversion;
              prevP.totalUnidadesBase = ln.cantidadBase;
              prevP.costoTotal = ln.subtotal;
              prevP.costoPorEmpaque = ln.precioUnitarioCompra;
              prevP.costoUnitarioBase = ln.costoUnitarioBase;
              prevP.odooState = poState;
              prevP.folioOdoo = poName;
              purchasesUpserted++;
              purchasesDirty = true;
              if (ln.costoUnitarioBase > 0) {
                costUpdatesForFuture.push({
                  itemNombre: prevP.itemNombre,
                  costoUnitarioBase: ln.costoUnitarioBase,
                  proveedor: partnerName,
                  unidadBase: ln.unidadBase,
                  isIngredient: isIng,
                  presentation: `${ln.factorConversion} ${ln.unidadBase} (${ln.unidadCompra})`,
                  empaqueCost: ln.precioUnitarioCompra
                });
              }
            }
          } else {
            // Extraer lote si venía anotado en la descripción de línea `[Lote: XXX]`
            const loteMatch = String(ln.notas || '').match(/\[Lote:\s*([^\]]+)\]/i);
            let extractedLote = loteMatch ? loteMatch[1].trim() : '';
            if (!extractedLote && isLecheLaEstrellaPurchase(ln.itemNombre, partnerName)) {
              extractedLote = generateLecheLaEstrellaLot(
                dateStr,
                localPurchases.map((p) => p.loteOrigen || '').filter(Boolean)
              );
            }

            const newRec: PurchaseRecord = {
              id: `PUR-ODOO-${poId}-${ln.odooLineId || Math.random().toString(36).slice(2, 6)}`,
              fechaCompra: dateStr,
              fechaCaptura: new Date().toISOString(),
              folio: po.partner_ref ? String(po.partner_ref) : poName,
              itemNombre: ln.itemNombre,
              isIngredient: isIng,
              proveedor: partnerName,
              loteOrigen: extractedLote,
              origenProveedor: partnerName,
              fechaCaducidad: '',
              empaqueTipo: ln.unidadCompra,
              empaquesCantidad: ln.cantidadCompra,
              contenidoPorEmpaque: ln.factorConversion,
              unidadBase: ln.unidadBase,
              totalUnidadesBase: ln.cantidadBase,
              costoTotal: ln.subtotal,
              subtotal: ln.subtotal,
              impuestoTipo: Number(po.amount_tax) > 0 ? 'mas_iva' : 'sin_iva',
              montoIva: 0,
              costoPorEmpaque: ln.precioUnitarioCompra,
              costoUnitarioBase: ln.costoUnitarioBase,
              notas: ln.notas || `Importada de Odoo ${poName}`,
              syncUuid,
              odooPoId: poId,
              odooLineId: ln.odooLineId,
              odooProductId: ln.odooProductId,
              folioOdoo: poName,
              odooState: poState,
              odooSynced: true,
              origen: extractedUuid ? 'APP' : 'ODOO',
              estadoLote: extractedLote ? 'COMPLETO' : 'PENDIENTE_LOTE'
            };

            localPurchases.unshift(newRec);
            newPurchasesForSheet.push(newRec);
            purchasesUpserted++;
            purchasesDirty = true;

            if (ln.costoUnitarioBase > 0) {
              costUpdatesForFuture.push({
                itemNombre: newRec.itemNombre,
                costoUnitarioBase: newRec.costoUnitarioBase,
                proveedor: partnerName,
                unidadBase: newRec.unidadBase,
                isIngredient: isIng,
                presentation: `${ln.factorConversion} ${ln.unidadBase} (${ln.unidadCompra})`,
                empaqueCost: ln.precioUnitarioCompra
              });
            }
          }
        }
      }
    }

    if (quotationsDirty) {
      quotations.sort((a, b) => (b.fecha || '').localeCompare(a.fecha || '') || (b.odooPoId || 0) - (a.odooPoId || 0));
      saveLocalQuotations(quotations);
    }
    if (purchasesDirty) {
      localPurchases.sort((a, b) => (b.fechaCompra || '').localeCompare(a.fechaCompra || ''));
      saveLocalPurchases(localPurchases);
    }

    // Actualizar automáticamente Costos vigentes para futuras producciones (NUNCA toca lotes ya costeados)
    const costsUpdated = await updateMasterCostsForFutureProductions(costUpdatesForFuture);

    if (options?.syncToSheet !== false) {
      if (quotationsDirty) syncQuotationsToGoogleSheet(quotations).catch(() => {});
      if (newPurchasesForSheet.length > 0) appendSyncedPurchasesToSheet(newPurchasesForSheet).catch(() => {});
    }

    meta.lastCursorWriteDate = maxWriteDate || meta.lastCursorWriteDate;
    meta.lastSyncAt = new Date().toISOString();
    meta.totalSyncedQuotations = quotations.length;
    meta.totalSyncedPurchases = localPurchases.filter((p) => p.odooSynced).length;
    meta.lastSyncSummary = `${quotationsUpserted} cotización(es), ${purchasesUpserted} línea(s) de compra, ${costsUpdated} costo(s) actualizado(s).`;
    saveSyncMeta(meta);

    if (quotationsUpserted > 0 || purchasesUpserted > 0) {
      recordSyncEvent({
        direccion: 'ODOO->APP',
        entidad: 'Cotizaciones_y_Compras',
        referencia: `${ordersList.length} órdenes revisadas`,
        accion: incremental ? 'DELTA_SYNC' : 'FULL_SYNC',
        resultado: 'OK',
        detalle: meta.lastSyncSummary
      });
    }

    return {
      success: true,
      message: `✅ Sync Odoo completada: ${quotationsUpserted} cotización(es) y ${purchasesUpserted} línea(s) de compra sincronizadas (${costsUpdated} costo(s) vigentes actualizados sin tocar lotes ya costeados).`,
      quotationsUpserted,
      purchasesUpserted,
      costsUpdated,
      skippedUnchanged
    };
  };

  _syncInFlight = runner().finally(() => {
    _syncInFlight = null;
  });
  return _syncInFlight;
}

/**
 * Completa el Lote de Origen y Fecha de Caducidad en una compra importada desde Odoo (`PENDIENTE_LOTE`).
 */
export async function completePurchaseLotReception(params: {
  purchaseId: string;
  loteOrigen: string;
  fechaCaducidad?: string;
  usuario?: string;
}): Promise<{ success: boolean; message: string; purchase?: PurchaseRecord }> {
  const lote = String(params.loteOrigen || '').trim();
  if (!lote) {
    return { success: false, message: 'Captura el Lote de Origen del proveedor.' };
  }

  const purchases = loadLocalPurchases();
  const target = purchases.find((p) => p.id === params.purchaseId);
  if (!target) {
    return { success: false, message: 'Registro de compra no encontrado.' };
  }

  target.loteOrigen = lote;
  if (params.fechaCaducidad !== undefined) {
    target.fechaCaducidad = String(params.fechaCaducidad || '').trim();
  }
  target.estadoLote = 'COMPLETO';
  saveLocalPurchases(purchases);

  // Guardar nota de trazabilidad en la PO de Odoo si está vinculada
  if (target.odooPoId) {
    const tag = `Lote recepción ${target.itemNombre}: ${lote}${target.fechaCaducidad ? ` (Cad: ${target.fechaCaducidad})` : ''} [${params.usuario || 'Planta'}]`;
    executeKw('purchase.order', 'read', [[target.odooPoId]], { fields: ['notes'] })
      .then((res: any) => {
        const prev = Array.isArray(res) && res[0]?.notes ? String(res[0].notes) : '';
        const nextNote = prev ? `${prev}\n${tag}` : tag;
        return executeKw('purchase.order', 'write', [[target.odooPoId], { notes: nextNote }]);
      })
      .catch(() => {});
  }

  recordSyncEvent({
    direccion: 'APP->ODOO',
    entidad: 'Lote_Recepcion',
    referencia: target.folioOdoo || target.folio || target.id,
    accion: 'COMPLETE_LOT',
    resultado: 'OK',
    detalle: `${target.itemNombre}: Lote ${lote} capturado por ${params.usuario || 'Planta'}.`
  });

  return {
    success: true,
    message: `✅ Lote de origen "${lote}" guardado para ${target.itemNombre}.`,
    purchase: target
  };
}
