import fs from 'fs';
import path from 'path';
import { executeKw } from './odoo.ts';
import { getGoogleAccessToken } from './googleCredentials.ts';

const MASTER_SPREADSHEET_ID =
  process.env.NEW_SPREADSHEET_ID || '1Qh14NXamdskjHWPQj2VaijhwBGPSvSaPl2d76fEvElE';
const CATALOG_SHEET_TAB = 'Catalogo_Odoo_Maestro';
const AUDIT_SHEET_TAB = 'Bitacora_Sync_Odoo';
const CATALOG_STORE_FILE = path.join(process.cwd(), 'odoo_master_catalog.json');

export const WH_WAREHOUSE_ID = 1; // Lacteos Trujillos (WH)
export const WH_STOCK_LOCATION_ID = 8; // WH/Stock
export const WH_RECEIPTS_PICKING_TYPE_ID = 1; // Lacteos Trujillos: Receipts

export interface OdooCatalogItem {
  odooProductId: number;
  productTmplId?: number;
  defaultCode: string;
  name: string;
  categoryId?: number;
  categoryName: string;
  uomId: number;
  uomName: string;
  uomPoId: number;
  uomPoName: string;
  standardPrice: number;
  listPrice: number;
  purchaseOk: boolean;
  saleOk: boolean;
  isStorable: boolean;
  stockWH: number;
  writeDate: string;
  // Columnas puente editables en Sheets / App para migración de recetas y conversión de empaque compra -> unidad base
  factorConversion: number; // ej. 50 si en Odoo compras por Saco 50kg y costeas en kg (default 1)
  unidadBasePlanta: string; // ej. 'kg', 'lt', 'pz'
  aliasRecetaAnterior: string; // ej. 'Cloruro de Calcio, Cloruro' (separados por coma)
  tipoPlanta: 'ingrediente' | 'empaque' | 'etiqueta' | 'producto_terminado' | 'otro';
}

export interface OdooSupplierItem {
  odooPartnerId: number;
  name: string;
  phone?: string;
  email?: string;
  vat?: string;
  supplierRank: number;
}

export interface OdooSupplierPriceInfo {
  id: number;
  partnerId: number;
  partnerName: string;
  productTmplId?: number;
  productId?: number;
  price: number;
  minQty: number;
  delay: number;
}

export interface OdooMasterCatalogStore {
  updatedAt: string | null;
  warehouseId: number;
  warehouseName: string;
  stockLocationId: number;
  products: OdooCatalogItem[];
  suppliers: OdooSupplierItem[];
  supplierPrices: OdooSupplierPriceInfo[];
}

export function normSyncText(s: string): string {
  return String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function canonProductName(s: string): string {
  return normSyncText(s)
    .replace(/\b1\/2\s*kg\b/g, '500 g')
    .replace(/\b1\/4\s*kg\b/g, '250 g')
    .replace(/\bgr\b/g, 'g')
    .replace(/\blts?\b/g, 'l')
    .replace(/\bpzs?\b/g, 'pz')
    .replace(/\s+/g, ' ')
    .trim();
}

function inferTipoPlanta(catName: string, name: string, saleOk: boolean, purchaseOk: boolean): OdooCatalogItem['tipoPlanta'] {
  const c = normSyncText(catName);
  const n = normSyncText(name);
  if (c.includes('etiqueta') || n.includes('etiqueta')) return 'etiqueta';
  if (
    c.includes('empaque') ||
    c.includes('desechable') ||
    n.includes('bolsa') ||
    n.includes('cubeta') ||
    n.includes('bote') ||
    n.includes('tapa') ||
    n.includes('charola') ||
    n.includes('envase') ||
    n.includes('playo') ||
    n.includes('caja ')
  ) {
    return 'empaque';
  }
  if (
    c.includes('queso') ||
    c.includes('crema') ||
    c.includes('jocoque') ||
    c.includes('yogurt') ||
    c.includes('mantequilla') ||
    c.includes('pizzero') ||
    c.includes('adobera')
  ) {
    return saleOk ? 'producto_terminado' : 'ingrediente';
  }
  if (c.includes('leche') || c.includes('insumo') || c.includes('materia prima') || (purchaseOk && !saleOk)) {
    return 'ingrediente';
  }
  return purchaseOk ? 'ingrediente' : 'otro';
}

function inferBaseUnit(uomName: string): string {
  const u = normSyncText(uomName);
  if (u.includes('kg') || u.includes('kilo')) return 'kg';
  if (u.includes('g') && !u.includes('gal')) return 'g';
  if (u.includes('l') || u.includes('litro')) return 'lt';
  if (u.includes('unit') || u.includes('unidad') || u.includes('pz') || u.includes('pieza')) return 'pz';
  return uomName || 'pz';
}

let _catalogCache: OdooMasterCatalogStore | null = null;

export function loadLocalOdooCatalog(): OdooMasterCatalogStore {
  if (_catalogCache) return _catalogCache;
  try {
    if (fs.existsSync(CATALOG_STORE_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(CATALOG_STORE_FILE, 'utf8'));
      if (parsed && Array.isArray(parsed.products)) {
        _catalogCache = parsed;
        return _catalogCache!;
      }
    }
  } catch (e: any) {
    console.warn('[odooCatalogSyncService] Error leyendo catálogo local:', e?.message);
  }
  _catalogCache = {
    updatedAt: null,
    warehouseId: WH_WAREHOUSE_ID,
    warehouseName: 'Lacteos Trujillos (WH/Stock)',
    stockLocationId: WH_STOCK_LOCATION_ID,
    products: [],
    suppliers: [],
    supplierPrices: []
  };
  return _catalogCache;
}

export function saveLocalOdooCatalog(store: OdooMasterCatalogStore) {
  _catalogCache = store;
  try {
    const tmp = `${CATALOG_STORE_FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(store, null, 2), 'utf8');
    fs.renameSync(tmp, CATALOG_STORE_FILE);
  } catch (e: any) {
    console.error('[odooCatalogSyncService] Error guardando catálogo local:', e?.message);
  }
}

export async function ensureSheetTabWithHeaders(
  token: string,
  tabName: string,
  headers: string[],
  colLetterEnd: string
): Promise<boolean> {
  try {
    const metaRes = await fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${MASTER_SPREADSHEET_ID}?fields=sheets.properties.title`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    if (!metaRes.ok) return false;
    const meta: any = await metaRes.json();
    const exists = (meta.sheets || []).some((s: any) => s?.properties?.title === tabName);
    if (!exists) {
      const addRes = await fetch(
        `https://sheets.googleapis.com/v4/spreadsheets/${MASTER_SPREADSHEET_ID}:batchUpdate`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            requests: [{ addSheet: { properties: { title: tabName } } }]
          })
        }
      );
      if (!addRes.ok) return false;
      await fetch(
        `https://sheets.googleapis.com/v4/spreadsheets/${MASTER_SPREADSHEET_ID}/values/'${encodeURIComponent(tabName)}'!A1:${colLetterEnd}1?valueInputOption=USER_ENTERED`,
        {
          method: 'PUT',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ values: [headers] })
        }
      );
    }
    return true;
  } catch {
    return false;
  }
}

export async function appendOdooSyncAuditRow(entry: {
  direccion: 'ODOO->APP' | 'APP->ODOO' | 'BIDIRECCIONAL';
  entidad: string;
  referencia: string;
  accion: string;
  resultado: 'OK' | 'PARCIAL' | 'ERROR';
  detalle: string;
}): Promise<void> {
  try {
    const token = await getGoogleAccessToken();
    if (!token) return;
    await ensureSheetTabWithHeaders(
      token,
      AUDIT_SHEET_TAB,
      ['Fecha/Hora', 'Dirección', 'Entidad', 'Referencia', 'Acción', 'Resultado', 'Detalle'],
      'G'
    );
    await fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${MASTER_SPREADSHEET_ID}/values/'${encodeURIComponent(AUDIT_SHEET_TAB)}'!A:G:append?valueInputOption=USER_ENTERED`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          values: [[
            new Date().toISOString(),
            entry.direccion,
            entry.entidad,
            entry.referencia,
            entry.accion,
            entry.resultado,
            entry.detalle.slice(0, 500)
          ]]
        })
      }
    );
  } catch {
    // No bloquear por auditoría externa
  }
}

/**
 * Lee los overrides auxiliares (factor_conversion, unidad_base_planta, alias_receta_anterior, tipo_planta)
 * desde Google Sheets Catalogo_Odoo_Maestro si ya existen, para no sobrescribir configuraciones del usuario.
 */
async function readAuxiliaryMappingsFromSheet(
  token: string
): Promise<Map<number, { factorConversion?: number; unidadBasePlanta?: string; aliasRecetaAnterior?: string; tipoPlanta?: OdooCatalogItem['tipoPlanta'] }>> {
  const map = new Map<number, any>();
  try {
    const res = await fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${MASTER_SPREADSHEET_ID}/values/'${encodeURIComponent(CATALOG_SHEET_TAB)}'!A2:P`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    if (!res.ok) return map;
    const data: any = await res.json();
    const rows: any[][] = data.values || [];
    for (const row of rows) {
      const id = parseInt(String(row[0] || ''), 10);
      if (!id) continue;
      const factor = parseFloat(String(row[11] || ''));
      const baseUnit = String(row[12] || '').trim();
      const alias = String(row[13] || '').trim();
      const tipo = String(row[14] || '').trim() as any;
      map.set(id, {
        factorConversion: Number.isFinite(factor) && factor > 0 ? factor : undefined,
        unidadBasePlanta: baseUnit || undefined,
        aliasRecetaAnterior: alias || undefined,
        tipoPlanta: ['ingrediente', 'empaque', 'etiqueta', 'producto_terminado', 'otro'].includes(tipo)
          ? tipo
          : undefined
      });
    }
  } catch {
    // Primera corrida o pestaña aún no creada
  }
  return map;
}

/**
 * Sincroniza el Catálogo Maestro desde Odoo (Dueño Único del Catálogo) hacia Local + Google Sheets (`Catalogo_Odoo_Maestro`).
 * Trae productos activos, existencias reales en WH/Stock (ID 8), proveedores y tarifas `product.supplierinfo`.
 */
export async function syncOdooMasterCatalog(options?: { syncToSheet?: boolean }): Promise<{
  success: boolean;
  message: string;
  catalog: OdooMasterCatalogStore;
}> {
  const prevStore = loadLocalOdooCatalog();
  const prevById = new Map<number, OdooCatalogItem>();
  prevStore.products.forEach((p) => prevById.set(p.odooProductId, p));

  const [odooProducts, whQuants, rankedSuppliers, poPartnersRaw, supplierInfos] = await Promise.all([
    executeKw(
      'product.product',
      'search_read',
      [[['active', '=', true]]],
      {
        fields: [
          'id',
          'product_tmpl_id',
          'default_code',
          'name',
          'categ_id',
          'uom_id',
          'uom_po_id',
          'standard_price',
          'list_price',
          'purchase_ok',
          'sale_ok',
          'type',
          'is_storable',
          'write_date'
        ],
        limit: 2000
      }
    ),
    executeKw(
      'stock.quant',
      'search_read',
      [[['location_id', '=', WH_STOCK_LOCATION_ID]]],
      { fields: ['product_id', 'quantity'], limit: 5000 }
    ).catch(() => []),
    executeKw(
      'res.partner',
      'search_read',
      [[['active', '=', true], ['supplier_rank', '>', 0]]],
      { fields: ['id', 'name', 'phone', 'email', 'vat', 'supplier_rank'], limit: 500 }
    ).catch(() => []),
    executeKw(
      'purchase.order',
      'search_read',
      [[]],
      { fields: ['partner_id'], limit: 500, order: 'id desc' }
    ).catch(() => []),
    executeKw(
      'product.supplierinfo',
      'search_read',
      [[]],
      { fields: ['id', 'partner_id', 'product_tmpl_id', 'product_id', 'price', 'min_qty', 'delay'], limit: 1500 }
    ).catch(() => [])
  ]);

  // Stock real en WH/Stock (ID 8)
  const stockByProductId = new Map<number, number>();
  for (const q of Array.isArray(whQuants) ? whQuants : []) {
    const pid = Array.isArray(q.product_id) ? Number(q.product_id[0]) : 0;
    if (!pid) continue;
    stockByProductId.set(pid, Number(((stockByProductId.get(pid) || 0) + (Number(q.quantity) || 0)).toFixed(4)));
  }

  // Combinar proveedores formales (supplier_rank > 0) + todos los partners usados en purchase.order
  const supplierById = new Map<number, OdooSupplierItem>();
  for (const s of Array.isArray(rankedSuppliers) ? rankedSuppliers : []) {
    supplierById.set(s.id, {
      odooPartnerId: s.id,
      name: String(s.name || '').trim(),
      phone: s.phone || undefined,
      email: s.email || undefined,
      vat: s.vat || undefined,
      supplierRank: Number(s.supplier_rank) || 1
    });
  }
  const extraPartnerIds = new Set<number>();
  for (const po of Array.isArray(poPartnersRaw) ? poPartnersRaw : []) {
    if (Array.isArray(po.partner_id) && po.partner_id[0] && !supplierById.has(po.partner_id[0])) {
      extraPartnerIds.add(Number(po.partner_id[0]));
    }
  }
  if (extraPartnerIds.size > 0) {
    const extraPartners = await executeKw(
      'res.partner',
      'read',
      [Array.from(extraPartnerIds)],
      { fields: ['id', 'name', 'phone', 'email', 'vat', 'supplier_rank'] }
    ).catch(() => []);
    for (const p of Array.isArray(extraPartners) ? extraPartners : []) {
      supplierById.set(p.id, {
        odooPartnerId: p.id,
        name: String(p.name || '').trim(),
        phone: p.phone || undefined,
        email: p.email || undefined,
        vat: p.vat || undefined,
        supplierRank: Number(p.supplier_rank) || 0
      });
    }
  }

  const token = options?.syncToSheet !== false ? await getGoogleAccessToken().catch(() => null) : null;
  const sheetAuxMap = token ? await readAuxiliaryMappingsFromSheet(token) : new Map();

  const products: OdooCatalogItem[] = (Array.isArray(odooProducts) ? odooProducts : []).map((p: any) => {
    const prev = prevById.get(p.id);
    const aux = sheetAuxMap.get(p.id);
    const categoryId = Array.isArray(p.categ_id) ? Number(p.categ_id[0]) : undefined;
    const categoryName = Array.isArray(p.categ_id) ? String(p.categ_id[1] || '') : '';
    const uomId = Array.isArray(p.uom_id) ? Number(p.uom_id[0]) : 1;
    const uomName = Array.isArray(p.uom_id) ? String(p.uom_id[1] || 'Unidades') : 'Unidades';
    const uomPoId = Array.isArray(p.uom_po_id) ? Number(p.uom_po_id[0]) : uomId;
    const uomPoName = Array.isArray(p.uom_po_id) ? String(p.uom_po_id[1] || uomName) : uomName;
    const purchaseOk = Boolean(p.purchase_ok);
    const saleOk = Boolean(p.sale_ok);
    const isStorable = p.is_storable === true || p.type === 'product' || p.type === 'consu';

    const tipoPlanta =
      aux?.tipoPlanta ||
      prev?.tipoPlanta ||
      inferTipoPlanta(categoryName, p.name || '', saleOk, purchaseOk);

    const factorConversion =
      aux?.factorConversion ?? prev?.factorConversion ?? 1;

    const unidadBasePlanta =
      aux?.unidadBasePlanta || prev?.unidadBasePlanta || inferBaseUnit(uomName);

    const aliasRecetaAnterior =
      aux?.aliasRecetaAnterior !== undefined
        ? aux.aliasRecetaAnterior
        : prev?.aliasRecetaAnterior || '';

    return {
      odooProductId: p.id,
      productTmplId: Array.isArray(p.product_tmpl_id) ? Number(p.product_tmpl_id[0]) : undefined,
      defaultCode: p.default_code ? String(p.default_code) : '',
      name: String(p.name || '').trim(),
      categoryId,
      categoryName,
      uomId,
      uomName,
      uomPoId,
      uomPoName,
      standardPrice: Number(p.standard_price) || 0,
      listPrice: Number(p.list_price) || 0,
      purchaseOk,
      saleOk,
      isStorable,
      stockWH: stockByProductId.get(p.id) || 0,
      writeDate: String(p.write_date || ''),
      factorConversion,
      unidadBasePlanta,
      aliasRecetaAnterior,
      tipoPlanta
    };
  });

  products.sort((a, b) => a.name.localeCompare(b.name));

  const suppliers = Array.from(supplierById.values()).sort((a, b) => a.name.localeCompare(b.name));

  const supplierPrices: OdooSupplierPriceInfo[] = (Array.isArray(supplierInfos) ? supplierInfos : [])
    .filter((si: any) => Array.isArray(si.partner_id) && si.partner_id[0])
    .map((si: any) => ({
      id: si.id,
      partnerId: Number(si.partner_id[0]),
      partnerName: String(si.partner_id[1] || ''),
      productTmplId: Array.isArray(si.product_tmpl_id) ? Number(si.product_tmpl_id[0]) : undefined,
      productId: Array.isArray(si.product_id) ? Number(si.product_id[0]) : undefined,
      price: Number(si.price) || 0,
      minQty: Number(si.min_qty) || 0,
      delay: Number(si.delay) || 0
    }));

  const store: OdooMasterCatalogStore = {
    updatedAt: new Date().toISOString(),
    warehouseId: WH_WAREHOUSE_ID,
    warehouseName: 'Lacteos Trujillos (WH/Stock)',
    stockLocationId: WH_STOCK_LOCATION_ID,
    products,
    suppliers,
    supplierPrices
  };

  saveLocalOdooCatalog(store);

  // Espejo en Google Sheets: pestaña Catalogo_Odoo_Maestro
  if (token && options?.syncToSheet !== false) {
    try {
      const headers = [
        'ID Odoo',
        'Código / SKU',
        'Nombre Oficial (Odoo)',
        'Categoría Odoo',
        'Unidad Stock (Odoo)',
        'Unidad Compra (Odoo)',
        'Costo Estándar ($)',
        'Precio Venta ($)',
        'Stock WH/Stock',
        'Comprable',
        'Vendible',
        'Factor Conversión (Editable)',
        'Unidad Base Planta (Editable)',
        'Alias Receta Anterior (Editable)',
        'Tipo Planta (Editable)',
        'Última Sincronización'
      ];
      await ensureSheetTabWithHeaders(token, CATALOG_SHEET_TAB, headers, 'P');

      await fetch(
        `https://sheets.googleapis.com/v4/spreadsheets/${MASTER_SPREADSHEET_ID}/values/'${encodeURIComponent(CATALOG_SHEET_TAB)}'!A2:P:clear`,
        { method: 'POST', headers: { Authorization: `Bearer ${token}` } }
      );

      const rows = products.map((p) => [
        p.odooProductId,
        p.defaultCode,
        p.name,
        p.categoryName,
        p.uomName,
        p.uomPoName,
        Number(p.standardPrice.toFixed(4)),
        Number(p.listPrice.toFixed(2)),
        Number(p.stockWH.toFixed(3)),
        p.purchaseOk ? 'SI' : 'NO',
        p.saleOk ? 'SI' : 'NO',
        p.factorConversion,
        p.unidadBasePlanta,
        p.aliasRecetaAnterior,
        p.tipoPlanta,
        store.updatedAt
      ]);

      if (rows.length > 0) {
        await fetch(
          `https://sheets.googleapis.com/v4/spreadsheets/${MASTER_SPREADSHEET_ID}/values/'${encodeURIComponent(CATALOG_SHEET_TAB)}'!A2:P${rows.length + 1}?valueInputOption=USER_ENTERED`,
          {
            method: 'PUT',
            headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ values: rows })
          }
        );
      }

      await appendOdooSyncAuditRow({
        direccion: 'ODOO->APP',
        entidad: 'Catalogo_Odoo_Maestro',
        referencia: `${products.length} productos · ${suppliers.length} proveedores`,
        accion: 'SYNC_CATALOGO',
        resultado: 'OK',
        detalle: `Catálogo maestro sincronizado desde Odoo con existencias WH/Stock (ID 8).`
      });
    } catch (sheetErr: any) {
      console.warn('[odooCatalogSyncService] Aviso actualizando Catalogo_Odoo_Maestro en Sheets:', sheetErr?.message);
    }
  }

  return {
    success: true,
    message: `✅ Catálogo Maestro actualizado desde Odoo: ${products.length} productos/insumos (WH/Stock), ${suppliers.length} proveedores y ${supplierPrices.length} tarifas.`,
    catalog: store
  };
}

/**
 * Permite actualizar únicamente las columnas puente locales/Sheets de un producto de Odoo
 * (factorConversion, unidadBasePlanta, aliasRecetaAnterior, tipoPlanta) SIN modificar nada en Odoo.
 */
export async function updateCatalogBridgeMapping(params: {
  odooProductId: number;
  factorConversion?: number;
  unidadBasePlanta?: string;
  aliasRecetaAnterior?: string;
  tipoPlanta?: OdooCatalogItem['tipoPlanta'];
}): Promise<{ success: boolean; item?: OdooCatalogItem; message: string }> {
  const store = loadLocalOdooCatalog();
  const item = store.products.find((p) => p.odooProductId === Number(params.odooProductId));
  if (!item) {
    return { success: false, message: 'Producto no encontrado en el Catálogo Maestro de Odoo.' };
  }

  if (params.factorConversion !== undefined && Number(params.factorConversion) > 0) {
    item.factorConversion = Number(params.factorConversion);
  }
  if (params.unidadBasePlanta !== undefined) {
    item.unidadBasePlanta = String(params.unidadBasePlanta || '').trim() || item.unidadBasePlanta;
  }
  if (params.aliasRecetaAnterior !== undefined) {
    item.aliasRecetaAnterior = String(params.aliasRecetaAnterior || '').trim();
  }
  if (params.tipoPlanta !== undefined) {
    item.tipoPlanta = params.tipoPlanta;
  }

  saveLocalOdooCatalog(store);
  // Reflejar en Sheets en segundo plano sin volver a consultar Odoo
  getGoogleAccessToken()
    .then(async (token) => {
      if (!token) return;
      const idx = store.products.findIndex((p) => p.odooProductId === item.odooProductId);
      if (idx < 0) return;
      const rowNum = idx + 2;
      await fetch(
        `https://sheets.googleapis.com/v4/spreadsheets/${MASTER_SPREADSHEET_ID}/values/'${encodeURIComponent(CATALOG_SHEET_TAB)}'!L${rowNum}:O${rowNum}?valueInputOption=USER_ENTERED`,
        {
          method: 'PUT',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            values: [[item.factorConversion, item.unidadBasePlanta, item.aliasRecetaAnterior, item.tipoPlanta]]
          })
        }
      );
    })
    .catch(() => {});

  return {
    success: true,
    item,
    message: `Mapeo puente guardado para "${item.name}" (Factor: ${item.factorConversion} ${item.unidadBasePlanta}).`
  };
}

/**
 * Resuelve un nombre de insumo/producto de la App hacia su registro oficial en Odoo (Dueño del Catálogo).
 * Soporta ID explícito, nombre exacto, SKU, alias de receta anterior y normalización flexible.
 */
export function resolveOdooProductForAppItem(
  itemName: string,
  explicitOdooProductId?: number
): OdooCatalogItem | null {
  const store = loadLocalOdooCatalog();
  if (!store.products || store.products.length === 0) return null;

  if (explicitOdooProductId) {
    const byId = store.products.find((p) => p.odooProductId === Number(explicitOdooProductId));
    if (byId) return byId;
  }

  const targetNorm = normSyncText(itemName);
  if (!targetNorm) return null;

  // 1. Coincidencia exacta normalizada por nombre o SKU
  const exact = store.products.find(
    (p) => normSyncText(p.name) === targetNorm || (p.defaultCode && normSyncText(p.defaultCode) === targetNorm)
  );
  if (exact) return exact;

  // 2. Coincidencia por alias de receta anterior (puente durante migración manual de recetas)
  const byAlias = store.products.find((p) => {
    if (!p.aliasRecetaAnterior) return false;
    const aliases = p.aliasRecetaAnterior
      .split(/[,;|]/)
      .map((a) => normSyncText(a))
      .filter(Boolean);
    return aliases.includes(targetNorm);
  });
  if (byAlias) return byAlias;

  // 3. Coincidencia flexible (ignorando g/gr, lt/l, 1/2 kg vs 500 g)
  const targetCanon = canonProductName(itemName);
  const byCanon = store.products.find((p) => canonProductName(p.name) === targetCanon);
  if (byCanon) return byCanon;

  return null;
}

/**
 * Resuelve un nombre de proveedor hacia su `res.partner` en Odoo.
 */
export function resolveOdooSupplier(
  supplierName: string,
  explicitPartnerId?: number
): OdooSupplierItem | null {
  const store = loadLocalOdooCatalog();
  if (explicitPartnerId) {
    const byId = store.suppliers.find((s) => s.odooPartnerId === Number(explicitPartnerId));
    if (byId) return byId;
  }
  const target = normSyncText(supplierName);
  if (!target) return null;
  const exact = store.suppliers.find((s) => normSyncText(s.name) === target);
  if (exact) return exact;
  return store.suppliers.find((s) => normSyncText(s.name).includes(target) || target.includes(normSyncText(s.name))) || null;
}
