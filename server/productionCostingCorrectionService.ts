import fs from 'fs';
import {
  getProductionConfig,
  saveProductionConfig,
  loadLocalProduction,
  saveLocalProduction,
  loadLocalPackaging,
  saveLocalPackaging,
  ProductionBatch,
  PackagingBatch,
  PackagingItem
} from './productionService.ts';
import {
  loadPipelineLots,
  savePipelineLots,
  PipelineLot,
  PipelineInsumoRecord
} from './productionPipelineService.ts';
import { loadPipelineLotsFromGoogleSheet } from './productionPipelineSheetService.ts';
import { getGoogleAccessToken } from './googleCredentials.ts';
import { executeKw } from './odoo.ts';

const AUDIT_LOG_FILE = 'production_costing_corrections_log.json';
const NEW_SPREADSHEET_ID = process.env.NEW_SPREADSHEET_ID || '1Qh14NXamdskjHWPQj2VaijhwBGPSvSaPl2d76fEvElE';

export type CostingRecordSource = 'pipeline' | 'legacy_production' | 'legacy_packaging';

export interface CostingAlert {
  severity: 'error' | 'warning' | 'info';
  code: string;
  message: string;
}

export interface CostingCorrectionAuditEntry {
  id: string;
  fechaCorreccion: string;
  usuario: string;
  source: CostingRecordSource;
  lotId: string;
  lote: string;
  fase: string;
  motivo: string;
  cantidadAnterior: number;
  cantidadNueva: number;
  costoTotalAnterior: number;
  costoTotalNuevo: number;
  costoUnitarioAnterior: number;
  costoUnitarioNuevo: number;
  hijosRecalculados: { lotId: string; lote: string; fase: string; costoUnitarioAnterior: number; costoUnitarioNuevo: number }[];
  odooCostosActualizados?: { producto: string; costoAnterior: number; costoNuevo: number; status: string }[];
  reabierto?: boolean;
  sheetsUpdated?: boolean;
}

export interface CostingRecordSummary {
  id: string;
  lote: string;
  source: CostingRecordSource;
  fase: string;
  estatus?: string;
  familiaNombre: string;
  subtipoNombre?: string;
  saborVariante?: string;
  categoria: string;
  fecha: string;
  rancho?: string;
  operador?: string;
  unidad: 'kg' | 'lt';
  cantidadInicial: number;
  saldoDisponible?: number;
  kgAntesDesuerado?: number;
  kgPostDesuerado?: number;
  merma?: number;
  fechaDesuerado?: string;
  lecheEnteraLitros?: number;
  lecheDescremadaLitros?: number;
  cremaNaturalKg?: number;
  costoTotal: number;
  costoUnitario: number;
  ajusteCrema: number;
  parentLotId?: string;
  parentLote?: string;
  parentCostoUnitario?: number;
  registrosInsumos: PipelineInsumoRecord[];
  itemsEmpaque?: PackagingItem[];
  adicionalesKg?: Record<string, number>;
  odooSynced?: boolean;
  childrenCount: number;
  childrenPreview: { id: string; lote: string; fase: string; costoUnitario: number; odooSynced?: boolean }[];
  alerts: CostingAlert[];
  correctionsCount: number;
  lastCorrection?: CostingCorrectionAuditEntry;
}

export interface ApplyCostingCorrectionPayload {
  source: CostingRecordSource;
  lotId: string;
  motivo: string;
  usuario?: string;
  cantidadInicial?: number;
  kgAntesDesuerado?: number;
  mermaDesuerado?: number;
  saldoDisponible?: number;
  reopenLot?: boolean;
  lecheDescremadaLitros?: number;
  cremaNaturalKg?: number;
  ajusteCrema?: number;
  registrosInsumos?: {
    nombre: string;
    cantidad: number;
    costoUnitario: number;
    costoTotal?: number;
    loteOrigen?: string;
    origen?: string;
    excluirDeCosto?: boolean;
  }[];
  itemsEmpaque?: {
    producto: string;
    display?: string;
    peso: number;
    piezas: number;
    costoBase?: number;
    costoAdicional?: number;
    costoEmpaque?: number;
    costoEtiqueta?: number;
  }[];
  cascadeChildren?: boolean;
  updateOdooCost?: boolean;
}

function normStr(s: string): string {
  return (s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function parseCurrencyNum(v: any): number {
  if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
  const cleaned = String(v || '').replace(/[$,\s]/g, '');
  const n = parseFloat(cleaned);
  return Number.isFinite(n) ? n : 0;
}

function getIngredientCostMap(): Record<string, number> {
  const config = getProductionConfig();
  const map: Record<string, number> = {};
  (config.ingredients || []).forEach((ing: any) => {
    map[ing.name] = Number(ing.unitCost) || 0;
  });
  return map;
}

/**
 * Búsqueda inteligente en el Catálogo Maestro de Costos:
 * - Coincidencia exacta / normalizada sin acentos
 * - Sin sufijo entre paréntesis: "Leche entera (Termo)" -> "Leche entera", "Crema natural (Descremado)" -> "Crema natural"
 * - Alias de leche cruda: "Leche cruda recibida" / "Leche entera" -> "Leche entera" o "Leche pipa"
 */
export function lookupCostSmart(mapaCostos: Record<string, number>, nombre: string): number {
  if (!nombre) return 0;
  if (mapaCostos[nombre] !== undefined && mapaCostos[nombre] > 0) return mapaCostos[nombre];

  const entries = Object.entries(mapaCostos).map(([k, v]) => ({
    raw: k,
    norm: normStr(k),
    val: Number(v) || 0
  }));

  const target = normStr(nombre);
  const exact = entries.find((e) => e.norm === target && e.val > 0);
  if (exact) return exact.val;

  // Quitar sufijo "(Termo)", "(Descremado)", "(Compra)", etc.
  const stripped = normStr(nombre.replace(/\([^)]*\)/g, ''));
  if (stripped && stripped !== target) {
    const byStripped = entries.find((e) => e.norm === stripped && e.val > 0);
    if (byStripped) return byStripped.val;
  }

  // Alias específicos para leche cruda / leche entera
  if (
    target === 'leche cruda recibida' ||
    target.startsWith('leche entera') ||
    target === 'leche cruda' ||
    target === 'leche pipa'
  ) {
    const milk =
      entries.find((e) => e.norm === 'leche entera' && e.val > 0) ||
      entries.find((e) => e.norm === 'leche pipa' && e.val > 0) ||
      entries.find((e) => e.norm === 'leche' && e.val > 0);
    if (milk) return milk.val;
  }

  // Alias para crema natural
  if (target.startsWith('crema natural')) {
    const crema =
      entries.find((e) => e.norm === 'crema natural' && e.val > 0) ||
      entries.find((e) => e.norm === 'crema natural compra' && e.val > 0);
    if (crema) return crema.val;
  }

  return 0;
}

function isPrimaryDairyInput(nombre: string): boolean {
  const low = normStr(nombre);
  return (
    low.includes('leche') ||
    low.includes('crema') ||
    low.includes('suero') ||
    low.includes('pasta') ||
    low.includes('base') ||
    low.includes('grasa') ||
    low.includes('sabino') ||
    low.includes('azucar') ||
    low.includes('mermelada')
  );
}

export function loadCostingAuditLog(): CostingCorrectionAuditEntry[] {
  if (fs.existsSync(AUDIT_LOG_FILE)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(AUDIT_LOG_FILE, 'utf8'));
      if (Array.isArray(parsed)) return parsed;
    } catch {}
  }
  return [];
}

function saveCostingAuditLog(entries: CostingCorrectionAuditEntry[]): void {
  try {
    fs.writeFileSync(AUDIT_LOG_FILE, JSON.stringify(entries.slice(0, 500), null, 2), 'utf8');
  } catch (err) {
    console.error('[costingCorrection] Error guardando bitácora:', err);
  }
}

/**
 * Sincroniza costos frescos desde Google Sheets (pestaña Costos!A2:E) hacia productionConfig.json
 * y rescata/fusiona lotes desde Google Sheets (pestaña Trazabilidad_Lotes).
 */
export async function syncCostsAndLotsFromGoogleSheets(): Promise<{
  success: boolean;
  costsUpdated: number;
  lotsRescued: number;
  message: string;
}> {
  let costsUpdated = 0;
  let lotsRescued = 0;
  const warnings: string[] = [];

  try {
    const token = await getGoogleAccessToken();

    // 1. Jalar precios vigentes desde pestaña 'Costos'
    if (token) {
      const res = await fetch(
        `https://sheets.googleapis.com/v4/spreadsheets/${NEW_SPREADSHEET_ID}/values/Costos!A2:E1000`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      if (res.ok) {
        const json: any = await res.json();
        const rows: any[][] = json.values || [];
        if (rows.length > 0) {
          const config = getProductionConfig();
          const existing: any[] = Array.isArray(config.ingredients) ? config.ingredients : [];
          const byNorm = new Map<string, number>();
          existing.forEach((ing, idx) => byNorm.set(normStr(ing.name), idx));

          for (const row of rows) {
            const name = String(row[0] || '').trim();
            if (!name) continue;
            const unitCost = parseCurrencyNum(row[3]);
            const empaqueCost = parseCurrencyNum(row[2]);
            const presentation = String(row[1] || '').trim();
            const provider = String(row[4] || '').trim();
            const idx = byNorm.get(normStr(name));
            if (idx !== undefined) {
              const prev = Number(existing[idx].unitCost) || 0;
              if (unitCost > 0 && Math.abs(prev - unitCost) > 0.0001) {
                existing[idx].unitCost = unitCost;
                costsUpdated++;
              }
              if (empaqueCost > 0) existing[idx].empaqueCost = empaqueCost;
              if (presentation) existing[idx].empaquePresentation = presentation;
              if (provider) existing[idx].provider = provider;
            } else if (unitCost > 0) {
              existing.push({
                name,
                unitCost,
                empaqueCost: empaqueCost || unitCost,
                empaquePresentation: presentation || '1',
                provider,
                isIngredient: true,
                applicableCategories: []
              });
              byNorm.set(normStr(name), existing.length - 1);
              costsUpdated++;
            }
          }
          config.ingredients = existing;
          saveProductionConfig(config);
        }
      } else {
        warnings.push('No se pudo leer la pestaña Costos de Google Sheets');
      }
    }
  } catch (err: any) {
    warnings.push(`Costos Sheets: ${err?.message || String(err)}`);
  }

  // 2. Rescatar / fusionar lotes desde pestaña 'Trazabilidad_Lotes'
  try {
    const sheetLots = await loadPipelineLotsFromGoogleSheet();
    if (sheetLots && sheetLots.length > 0) {
      const local = loadPipelineLots();
      const map = new Map<string, PipelineLot>();
      local.forEach((l) => map.set(l.id, l));
      for (const sLot of sheetLots) {
        if (!map.has(sLot.id)) {
          map.set(sLot.id, sLot);
          lotsRescued++;
        }
      }
      if (lotsRescued > 0) {
        const merged = Array.from(map.values()).sort((a, b) =>
          (b.fechaCaptura || b.fecha || '').localeCompare(a.fechaCaptura || a.fecha || '')
        );
        fs.writeFileSync('production_pipeline_store.json', JSON.stringify(merged, null, 2), 'utf8');
      }
    }
  } catch (err: any) {
    warnings.push(`Lotes Sheets: ${err?.message || String(err)}`);
  }

  const msg =
    warnings.length > 0 && costsUpdated === 0 && lotsRescued === 0
      ? `Aviso al sincronizar Google Sheets: ${warnings.join(' | ')}`
      : `✅ Sincronizado desde Google Sheets: ${costsUpdated} costo(s) actualizado(s), ${lotsRescued} lote(s) rescatado(s).`;

  return {
    success: true,
    costsUpdated,
    lotsRescued,
    message: msg
  };
}

/**
 * Actualiza en Google Sheets los renglones correspondientes de las pestañas 'Producción' y 'Empaque'
 * cuando se corrige un lote (best-effort, no interrumpe el guardado local si no hay conexión).
 */
async function syncCorrectedBatchToProductionAndEmpaqueSheets(params: {
  lote: string;
  fase: string;
  cantidadInicial: number;
  costoTotal: number;
  costoUnitario: number;
  ajusteCrema: number;
  itemsEmpaque?: PackagingItem[];
  parentCostoUnitario?: number;
}): Promise<boolean> {
  try {
    const token = await getGoogleAccessToken();
    if (!token) return false;
    let updatedAny = false;

    if (params.fase !== 'empaque' && params.fase !== 'empaque_directo') {
      const res = await fetch(
        `https://sheets.googleapis.com/v4/spreadsheets/${NEW_SPREADSHEET_ID}/values/${encodeURIComponent('Producción')}!A2:I3000`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      if (res.ok) {
        const data: any = await res.json();
        const rows: any[][] = data.values || [];
        const targetNorm = normStr(params.lote);
        for (let i = 0; i < rows.length; i++) {
          if (normStr(String(rows[i][3] || '')) === targetNorm) {
            const rowNum = i + 2;
            const range = `${encodeURIComponent('Producción')}!E${rowNum}:H${rowNum}`;
            await fetch(
              `https://sheets.googleapis.com/v4/spreadsheets/${NEW_SPREADSHEET_ID}/values/${range}?valueInputOption=USER_ENTERED`,
              {
                method: 'PUT',
                headers: {
                  Authorization: `Bearer ${token}`,
                  'Content-Type': 'application/json'
                },
                body: JSON.stringify({
                  values: [[
                    params.cantidadInicial,
                    Number(params.costoTotal.toFixed(2)),
                    Number(params.costoUnitario.toFixed(4)),
                    params.ajusteCrema > 0 ? Number(params.ajusteCrema.toFixed(2)) : ''
                  ]]
                })
              }
            );
            updatedAny = true;
          }
        }
      }
    } else if (params.itemsEmpaque && params.itemsEmpaque.length > 0) {
      const res = await fetch(
        `https://sheets.googleapis.com/v4/spreadsheets/${NEW_SPREADSHEET_ID}/values/${encodeURIComponent('Empaque')}!A2:P4000`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      if (res.ok) {
        const data: any = await res.json();
        const rows: any[][] = data.values || [];
        const targetNorm = normStr(params.lote);
        for (let i = 0; i < rows.length; i++) {
          if (normStr(String(rows[i][4] || '')) === targetNorm) {
            const prodNorm = normStr(String(rows[i][5] || ''));
            const matchItem = params.itemsEmpaque.find((it) => normStr(it.producto) === prodNorm);
            if (!matchItem) continue;
            const rowNum = i + 2;
            const range = `${encodeURIComponent('Empaque')}!G${rowNum}:P${rowNum}`;
            const baseUnit = params.parentCostoUnitario ?? (matchItem.kg > 0 ? matchItem.costoBase / matchItem.kg : 0);
            await fetch(
              `https://sheets.googleapis.com/v4/spreadsheets/${NEW_SPREADSHEET_ID}/values/${range}?valueInputOption=USER_ENTERED`,
              {
                method: 'PUT',
                headers: {
                  Authorization: `Bearer ${token}`,
                  'Content-Type': 'application/json'
                },
                body: JSON.stringify({
                  values: [[
                    matchItem.peso,
                    matchItem.piezas,
                    matchItem.kg,
                    Number(baseUnit.toFixed(4)),
                    Number(matchItem.costoBase.toFixed(2)),
                    Number(matchItem.costoAdicional.toFixed(2)),
                    Number(matchItem.costoEmpaque.toFixed(2)),
                    Number(matchItem.costoEtiqueta.toFixed(2)),
                    Number(matchItem.costoTotal.toFixed(2)),
                    Number(matchItem.costoPieza.toFixed(2))
                  ]]
                })
              }
            );
            updatedAny = true;
          }
        }
      }
    }

    return updatedAny;
  } catch {
    return false;
  }
}

function detectCostingAlerts(params: {
  fase: string;
  cantidadInicial: number;
  costoTotal: number;
  costoUnitario: number;
  registrosInsumos: PipelineInsumoRecord[];
  itemsEmpaque?: PackagingItem[];
  mapaCostos: Record<string, number>;
}): CostingAlert[] {
  const alerts: CostingAlert[] = [];
  const { fase, cantidadInicial, costoTotal, costoUnitario, registrosInsumos, itemsEmpaque, mapaCostos } = params;

  if (cantidadInicial <= 0) {
    alerts.push({
      severity: 'error',
      code: 'ZERO_QTY',
      message: 'Cantidad obtenida es 0 o inválida.'
    });
  }

  if (fase !== 'recepcion_leche' && costoUnitario <= 0) {
    alerts.push({
      severity: 'error',
      code: 'ZERO_UNIT_COST',
      message: 'Costo unitario en $0.00.'
    });
  } else if (fase !== 'recepcion_leche' && fase !== 'descremado') {
    if (costoUnitario < 10) {
      alerts.push({
        severity: 'error',
        code: 'ABNORMALLY_LOW_COST',
        message: `Costo unitario sospechosamente bajo ($${costoUnitario.toFixed(2)}). Revisa si faltó costo de leche o insumo.`
      });
    } else if (costoUnitario > 300) {
      alerts.push({
        severity: 'error',
        code: 'ABNORMALLY_HIGH_COST',
        message: `Costo unitario sospechosamente alto ($${costoUnitario.toFixed(2)}). Revisa posible error de gramaje (g vs kg) o kg obtenidos.`
      });
    }
  }

  for (const ins of registrosInsumos || []) {
    const qty = Number(ins.cantidad) || 0;
    const cu = Number(ins.costoUnitario) || 0;
    const ct = Number(ins.costoTotal) || 0;
    if (qty <= 0) continue;

    const catCost = lookupCostSmart(mapaCostos, ins.nombre);
    if (cu <= 0) {
      alerts.push({
        severity: 'error',
        code: 'INGREDIENT_ZERO_COST',
        message:
          catCost > 0
            ? `"${ins.nombre}" quedó en $0.00 (catálogo actual: $${catCost.toFixed(2)}).`
            : `"${ins.nombre}" tiene costo unitario $0.00.`
      });
    } else if (catCost > 0 && Math.abs(catCost - cu) / catCost > 0.05) {
      alerts.push({
        severity: 'warning',
        code: 'COST_DRIFT',
        message: `"${ins.nombre}" se costeó a $${cu.toFixed(2)} vs catálogo actual $${catCost.toFixed(2)}.`
      });
    }

    if (!isPrimaryDairyInput(ins.nombre) && qty >= 25 && (ct > costoTotal * 0.45 || qty >= 100)) {
      alerts.push({
        severity: 'warning',
        code: 'POSSIBLE_GRAMS_ERROR',
        message: `Posible error de gramaje en "${ins.nombre}": cantidad ${qty} (¿se capturó en gramos en vez de kg?).`
      });
    }
  }

  if (fase === 'empaque' && itemsEmpaque && itemsEmpaque.length > 0) {
    const zeroPiece = itemsEmpaque.find((it) => (Number(it.piezas) || 0) > 0 && (Number(it.costoPieza) || 0) <= 0);
    if (zeroPiece) {
      alerts.push({
        severity: 'error',
        code: 'PACK_ZERO_COST',
        message: `Presentación "${zeroPiece.producto}" tiene costo/pieza $0.00.`
      });
    }
    const zeroBase = itemsEmpaque.find((it) => (Number(it.piezas) || 0) > 0 && (Number(it.costoBase) || 0) <= 0);
    if (zeroBase) {
      alerts.push({
        severity: 'error',
        code: 'PACK_ZERO_BASE',
        message: `Presentación "${zeroBase.producto}" tiene costo base $0.00.`
      });
    }
  }

  return alerts;
}

function collectPipelineDescendants(rootId: string, allLots: PipelineLot[]): PipelineLot[] {
  const result: PipelineLot[] = [];
  const rootLot = allLots.find((l) => l.id === rootId);
  const visited = new Set<string>([rootId]);
  const queue: PipelineLot[] = rootLot ? [rootLot] : [];
  while (queue.length > 0) {
    const curr = queue.shift()!;
    for (const l of allLots) {
      if (visited.has(l.id)) continue;
      const matchesParent =
        l.parentLotId === curr.id ||
        l.termoLotId === curr.id ||
        Boolean(curr.lote && l.parentLote && normStr(l.parentLote) === normStr(curr.lote));
      if (matchesParent) {
        visited.add(l.id);
        result.push(l);
        queue.push(l);
      }
    }
  }
  return result;
}

export function listCostingRecords(): {
  records: CostingRecordSummary[];
  masterIngredients: { name: string; unitCost: number; provider?: string }[];
  auditSummary: { totalCorrections: number; lastCorrectionAt: string | null };
} {
  const config = getProductionConfig();
  const mapaCostos = getIngredientCostMap();
  const pipelineLots = loadPipelineLots();
  const prodBatches = loadLocalProduction();
  const packBatches = loadLocalPackaging();
  const auditLog = loadCostingAuditLog();

  const auditByLot = new Map<string, CostingCorrectionAuditEntry[]>();
  for (const entry of auditLog) {
    const arr = auditByLot.get(entry.lotId) || [];
    arr.push(entry);
    auditByLot.set(entry.lotId, arr);
  }

  const pipelineIds = new Set(pipelineLots.map((l) => l.id));
  const pipelineById = new Map(pipelineLots.map((l) => [l.id, l]));
  const records: CostingRecordSummary[] = [];

  for (const lot of pipelineLots) {
    const descendants = collectPipelineDescendants(lot.id, pipelineLots);
    const parent = lot.parentLotId ? pipelineById.get(lot.parentLotId) : undefined;
    const lotAudits = auditByLot.get(lot.id) || [];

    const alerts = detectCostingAlerts({
      fase: lot.fase,
      cantidadInicial: Number(lot.cantidadInicial) || 0,
      costoTotal: Number(lot.costoTotal) || 0,
      costoUnitario: Number(lot.costoUnitario) || 0,
      registrosInsumos: lot.registrosInsumos || [],
      itemsEmpaque: lot.itemsEmpaque,
      mapaCostos
    });

    records.push({
      id: lot.id,
      lote: lot.lote,
      source: 'pipeline',
      fase: lot.fase,
      estatus: lot.estatus,
      familiaNombre: lot.familiaNombre || lot.familia,
      subtipoNombre: lot.subtipoNombre,
      saborVariante: lot.saborVariante,
      categoria: lot.categoria,
      fecha: lot.fecha,
      rancho: lot.rancho,
      operador: lot.operador,
      unidad: lot.unidad || 'kg',
      cantidadInicial: Number(lot.cantidadInicial) || 0,
      saldoDisponible: Number(lot.saldoDisponible) || 0,
      kgAntesDesuerado: lot.kgAntesDesuerado !== undefined ? Number(lot.kgAntesDesuerado) : undefined,
      kgPostDesuerado: lot.kgPostDesuerado !== undefined ? Number(lot.kgPostDesuerado) : undefined,
      merma: lot.merma !== undefined ? Number(lot.merma) : undefined,
      fechaDesuerado: lot.fechaDesuerado,
      lecheEnteraLitros: lot.lecheEnteraLitros,
      lecheDescremadaLitros: lot.lecheDescremadaLitros,
      cremaNaturalKg: lot.cremaNaturalKg,
      costoTotal: Number(lot.costoTotal) || 0,
      costoUnitario: Number(lot.costoUnitario) || 0,
      ajusteCrema: Number(lot.ajusteCrema) || 0,
      parentLotId: lot.parentLotId,
      parentLote: lot.parentLote,
      parentCostoUnitario: parent ? Number(parent.costoUnitario) || 0 : undefined,
      registrosInsumos: (lot.registrosInsumos || []).map((r) => ({ ...r })),
      itemsEmpaque: lot.itemsEmpaque ? lot.itemsEmpaque.map((it) => ({ ...it })) : undefined,
      adicionalesKg: lot.adicionalesKg ? { ...lot.adicionalesKg } : undefined,
      odooSynced: lot.odooSynced,
      childrenCount: descendants.length,
      childrenPreview: descendants.map((d) => ({
        id: d.id,
        lote: d.lote,
        fase: d.fase,
        costoUnitario: Number(d.costoUnitario) || 0,
        odooSynced: d.odooSynced
      })),
      alerts,
      correctionsCount: lotAudits.length,
      lastCorrection: lotAudits[0]
    });
  }

  for (const prod of prodBatches) {
    if (pipelineIds.has(prod.id)) continue;
    const relatedPacks = packBatches.filter(
      (p) => !pipelineIds.has(p.id) && normStr(p.lote) === normStr(prod.lote)
    );
    const lotAudits = auditByLot.get(prod.id) || [];
    const registros: PipelineInsumoRecord[] = (prod.registrosInsumos || []).map((r: any) => ({
      nombre: r.nombre,
      cantidad: Number(r.cantidad) || 0,
      costoUnitario: Number(r.costoUnitario) || 0,
      costoTotal: Number(r.costoTotal) || 0,
      loteOrigen: r.loteOrigen,
      origen: r.origen
    }));

    const alerts = detectCostingAlerts({
      fase: 'base',
      cantidadInicial: Number(prod.kgTotal) || 0,
      costoTotal: Number(prod.costoTotal) || 0,
      costoUnitario: Number(prod.costoPorKg) || 0,
      registrosInsumos: registros,
      mapaCostos
    });

    records.push({
      id: prod.id,
      lote: prod.lote,
      source: 'legacy_production',
      fase: 'produccion_directa',
      estatus: relatedPacks.length > 0 ? 'empacado' : 'abierto',
      familiaNombre: prod.lineNombre || prod.categoria || 'Producción Directa',
      categoria: prod.categoria,
      fecha: prod.fechaProduccion || prod.fechaCaptura || '',
      rancho: prod.rancho,
      unidad: 'kg',
      cantidadInicial: Number(prod.kgTotal) || 0,
      lecheEnteraLitros: prod.lecheLitros,
      cremaNaturalKg: prod.cremaNatural,
      costoTotal: Number(prod.costoTotal) || 0,
      costoUnitario: Number(prod.costoPorKg) || 0,
      ajusteCrema: Number(prod.ajusteCrema) || 0,
      registrosInsumos: registros,
      childrenCount: relatedPacks.length,
      childrenPreview: relatedPacks.map((pk) => {
        const pkTotal = (pk.items || []).reduce((s, it) => s + (Number(it.costoTotal) || 0), 0);
        const pkKg = Number(pk.kgCapturados) || 0;
        return {
          id: pk.id,
          lote: pk.lote,
          fase: 'empaque_directo',
          costoUnitario: pkKg > 0 ? pkTotal / pkKg : 0
        };
      }),
      alerts,
      correctionsCount: lotAudits.length,
      lastCorrection: lotAudits[0]
    });
  }

  for (const pack of packBatches) {
    if (pipelineIds.has(pack.id)) continue;
    const lotAudits = auditByLot.get(pack.id) || [];
    const totalCost = (pack.items || []).reduce((s, it) => s + (Number(it.costoTotal) || 0), 0);
    const kgCap = Number(pack.kgCapturados) || 0;
    const unitCost = kgCap > 0 ? totalCost / kgCap : 0;

    const matchingProd = prodBatches.find((pr) => normStr(pr.lote) === normStr(pack.lote));

    const alerts = detectCostingAlerts({
      fase: 'empaque',
      cantidadInicial: kgCap,
      costoTotal: totalCost,
      costoUnitario: unitCost,
      registrosInsumos: [],
      itemsEmpaque: pack.items || [],
      mapaCostos
    });

    records.push({
      id: pack.id,
      lote: pack.lote,
      source: 'legacy_packaging',
      fase: 'empaque_directo',
      estatus: 'empacado',
      familiaNombre: pack.categoria || 'Empaque Directo',
      categoria: pack.categoria,
      fecha: pack.fechaEmpaque || pack.fechaProduccion || '',
      rancho: pack.rancho,
      unidad: 'kg',
      cantidadInicial: kgCap,
      costoTotal: totalCost,
      costoUnitario: unitCost,
      ajusteCrema: 0,
      parentLotId: matchingProd?.id,
      parentLote: matchingProd?.lote,
      parentCostoUnitario: matchingProd ? Number(matchingProd.costoPorKg) || 0 : undefined,
      registrosInsumos: [],
      itemsEmpaque: (pack.items || []).map((it) => ({ ...it })),
      adicionalesKg: pack.adicionalesKg ? { ...pack.adicionalesKg } : undefined,
      childrenCount: 0,
      childrenPreview: [],
      alerts,
      correctionsCount: lotAudits.length,
      lastCorrection: lotAudits[0]
    });
  }

  records.sort((a, b) => (b.fecha || '').localeCompare(a.fecha || ''));

  return {
    records,
    masterIngredients: (config.ingredients || []).map((ing: any) => ({
      name: ing.name,
      unitCost: Number(ing.unitCost) || 0,
      provider: ing.provider || ''
    })),
    auditSummary: {
      totalCorrections: auditLog.length,
      lastCorrectionAt: auditLog[0]?.fechaCorreccion || null
    }
  };
}

async function updateOdooStandardPricesOnly(
  items: PackagingItem[]
): Promise<{ producto: string; costoAnterior: number; costoNuevo: number; status: string }[]> {
  const results: { producto: string; costoAnterior: number; costoNuevo: number; status: string }[] = [];
  try {
    const prods = await executeKw(
      'product.product',
      'search_read',
      [[['active', '=', true]]],
      { fields: ['id', 'name', 'standard_price'], limit: 1000 }
    );
    const list = Array.isArray(prods) ? prods : [];

    for (const item of items) {
      const nuevo = Number((Number(item.costoPieza) || 0).toFixed(4));
      if (nuevo <= 0) continue;
      const match = list.find((p: any) => normStr(p.name) === normStr(item.producto));
      if (!match) {
        results.push({ producto: item.producto, costoAnterior: 0, costoNuevo: nuevo, status: 'no_encontrado_en_odoo' });
        continue;
      }
      const anterior = Number(match.standard_price) || 0;
      await executeKw('product.product', 'write', [[match.id], { standard_price: nuevo }]);
      results.push({ producto: item.producto, costoAnterior: anterior, costoNuevo: nuevo, status: 'actualizado' });
    }
  } catch (err: any) {
    results.push({
      producto: 'Odoo',
      costoAnterior: 0,
      costoNuevo: 0,
      status: `error: ${err?.message || String(err)}`
    });
  }
  return results;
}

function recalculatePipelineChildren(
  parentLot: PipelineLot,
  allLots: PipelineLot[],
  prods: ProductionBatch[],
  packs: PackagingBatch[]
): { lotId: string; lote: string; fase: string; costoUnitarioAnterior: number; costoUnitarioNuevo: number }[] {
  const recalculated: { lotId: string; lote: string; fase: string; costoUnitarioAnterior: number; costoUnitarioNuevo: number }[] = [];
  const queue: PipelineLot[] = [parentLot];
  const visited = new Set<string>([parentLot.id]);

  while (queue.length > 0) {
    const currParent = queue.shift()!;
    const directChildren = allLots.filter(
      (l) =>
        !visited.has(l.id) &&
        (l.parentLotId === currParent.id ||
          l.termoLotId === currParent.id ||
          Boolean(currParent.lote && l.parentLote && normStr(l.parentLote) === normStr(currParent.lote)))
    );

    for (const child of directChildren) {
      visited.add(child.id);
      const prevUnit = Number(child.costoUnitario) || 0;

      if (child.fase === 'descremado' && currParent.fase === 'recepcion_leche') {
        let newTotal = 0;
        child.registrosInsumos = (child.registrosInsumos || []).map((ins) => {
          const isFromTermo =
            (ins.loteOrigen || '') === currParent.lote || normStr(ins.nombre).includes('leche entera');
          if (isFromTermo) {
            const cu = currParent.costoUnitario || 0;
            const ct = (Number(ins.cantidad) || 0) * cu;
            newTotal += ct;
            return { ...ins, costoUnitario: cu, costoTotal: ct };
          }
          newTotal += Number(ins.costoTotal) || 0;
          return ins;
        });
        child.costoTotal = newTotal;
        const costoNetoDescremada = Math.max(0, newTotal - (Number(child.ajusteCrema) || 0));
        const descLts = Number(child.lecheDescremadaLitros) || 0;
        child.costoUnitario = descLts > 0 ? costoNetoDescremada / descLts : 0;
      } else if (child.fase === 'base') {
        let newTotal = 0;
        child.registrosInsumos = (child.registrosInsumos || []).map((ins) => {
          const low = normStr(ins.nombre);
          const matchesParent = (ins.loteOrigen || '') === currParent.lote;
          if (currParent.fase === 'descremado' && matchesParent) {
            if (child.ramaDescremado === 'crema' || low.includes('crema natural')) {
              const qty = Number(ins.cantidad) || 0;
              const ratio = (currParent.cremaNaturalKg || 0) > 0 ? qty / currParent.cremaNaturalKg! : 1;
              const ct = (Number(currParent.ajusteCrema) || 0) * ratio;
              const cu = qty > 0 ? ct / qty : 0;
              child.ajusteCrema = ct;
              newTotal += ct;
              return { ...ins, costoUnitario: cu, costoTotal: ct };
            } else {
              const qty = Number(ins.cantidad) || 0;
              const cu = Number(currParent.costoUnitario) || 0;
              const ct = qty * cu;
              newTotal += ct;
              return { ...ins, costoUnitario: cu, costoTotal: ct };
            }
          }
          if (currParent.fase === 'recepcion_leche' && (matchesParent || low.includes('termo'))) {
            const qty = Number(ins.cantidad) || 0;
            const cu = Number(currParent.costoUnitario) || 0;
            const ct = qty * cu;
            newTotal += ct;
            return { ...ins, costoUnitario: cu, costoTotal: ct };
          }
          newTotal += Number(ins.costoTotal) || 0;
          return ins;
        });
        child.costoTotal = newTotal;
        child.costoUnitario = child.cantidadInicial > 0 ? newTotal / child.cantidadInicial : 0;
      } else if (child.fase === 'especializacion') {
        const cantBaseAsignada = Number(child.kgAntesDesuerado) || Number(child.cantidadInicial) || 0;
        const costoBaseHeredado = cantBaseAsignada * (Number(currParent.costoUnitario) || 0);
        const costoAdicionales = (child.registrosInsumos || []).reduce((s, r) => s + (Number(r.costoTotal) || 0), 0);
        child.costoTotal = costoBaseHeredado + costoAdicionales;
        child.costoUnitario = child.cantidadInicial > 0 ? child.costoTotal / child.cantidadInicial : 0;
      } else if (child.fase === 'empaque' && child.itemsEmpaque && child.itemsEmpaque.length > 0) {
        const parentKg = Number(currParent.cantidadInicial) || 0;
        child.itemsEmpaque = child.itemsEmpaque.map((it) => {
          const kg = Number(it.kg) || (Number(it.peso) || 0) * (Number(it.piezas) || 0);
          const piezas = Number(it.piezas) || 0;
          const costoBase = kg * (Number(currParent.costoUnitario) || 0);
          const costoTotal =
            costoBase +
            (Number(it.costoAdicional) || 0) +
            (Number(it.costoEmpaque) || 0) +
            (Number(it.costoEtiqueta) || 0);
          const costoPieza = piezas > 0 ? costoTotal / piezas : 0;
          const aprovechamientoLinea = parentKg > 0 ? (kg / parentKg) * 100 : it.aprovechamientoLinea;
          return {
            ...it,
            kg,
            costoBase,
            costoTotal,
            costoPieza,
            aprovechamientoLinea
          };
        });
        const totEmp = child.itemsEmpaque.reduce((s, it) => s + (Number(it.costoTotal) || 0), 0);
        const kgTot = child.itemsEmpaque.reduce((s, it) => s + (Number(it.kg) || 0), 0);
        child.costoTotal = totEmp;
        child.costoUnitario = kgTot > 0 ? totEmp / kgTot : 0;
        child.aprovechamientoTotal = parentKg > 0 ? (kgTot / parentKg) * 100 : child.aprovechamientoTotal;
      }

      const prodMatch = prods.find((p) => p.id === child.id || p.lote === child.lote);
      if (prodMatch && child.fase !== 'empaque') {
        prodMatch.costoTotal = child.costoTotal;
        prodMatch.costoPorKg = child.costoUnitario;
        prodMatch.ajusteCrema = child.ajusteCrema;
        prodMatch.registrosInsumos = child.registrosInsumos;
      }
      const packMatch = packs.find((p) => p.id === child.id || p.lote === child.lote);
      if (packMatch && child.fase === 'empaque' && child.itemsEmpaque) {
        packMatch.items = child.itemsEmpaque;
        if (Number(currParent.cantidadInicial) > 0) {
          packMatch.loteKgTotal = Number(currParent.cantidadInicial);
        }
        if (child.aprovechamientoTotal !== undefined) {
          packMatch.aprovechamientoTotal = child.aprovechamientoTotal;
        }
      }

      // Actualizar en Google Sheets en segundo plano
      syncCorrectedBatchToProductionAndEmpaqueSheets({
        lote: child.lote,
        fase: child.fase,
        cantidadInicial: child.cantidadInicial,
        costoTotal: child.costoTotal,
        costoUnitario: child.costoUnitario,
        ajusteCrema: child.ajusteCrema,
        itemsEmpaque: child.itemsEmpaque,
        parentCostoUnitario: Number(currParent.costoUnitario) || 0
      }).catch(() => {});

      recalculated.push({
        lotId: child.id,
        lote: child.lote,
        fase: child.fase,
        costoUnitarioAnterior: prevUnit,
        costoUnitarioNuevo: Number(child.costoUnitario) || 0
      });

      queue.push(child);
    }
  }

  // También recalcular empaques directos en packaging_store.json vinculados al lote padre si no estaban en pipeline_lots
  const visitedLotCodes = new Set(
    [parentLot, ...allLots.filter((l) => visited.has(l.id))].map((l) => normStr(l.lote))
  );
  const alreadyRecalcIds = new Set(recalculated.map((r) => r.lotId));
  for (const pk of packs) {
    if (alreadyRecalcIds.has(pk.id)) continue;
    if (!visitedLotCodes.has(normStr(pk.lote))) continue;
    const refLot =
      allLots.find((l) => l.fase !== 'empaque' && normStr(l.lote) === normStr(pk.lote)) || parentLot;
    const prevTot = (pk.items || []).reduce((s, it) => s + (Number(it.costoTotal) || 0), 0);
    const prevKg = Number(pk.kgCapturados) || 0;
    const prevUnit = prevKg > 0 ? prevTot / prevKg : 0;
    const parentKg = Number(refLot.cantidadInicial) || 0;
    const parentUnit = Number(refLot.costoUnitario) || 0;

    pk.loteKgTotal = parentKg || pk.loteKgTotal;
    pk.items = (pk.items || []).map((it) => {
      const kg = Number(it.kg) || (Number(it.peso) || 0) * (Number(it.piezas) || 0);
      const piezas = Number(it.piezas) || 0;
      const costoBase = kg * parentUnit;
      const costoTotal =
        costoBase +
        (Number(it.costoAdicional) || 0) +
        (Number(it.costoEmpaque) || 0) +
        (Number(it.costoEtiqueta) || 0);
      return {
        ...it,
        kg,
        costoBase,
        costoTotal,
        costoPieza: piezas > 0 ? costoTotal / piezas : 0,
        aprovechamientoLinea: parentKg > 0 ? (kg / parentKg) * 100 : it.aprovechamientoLinea
      };
    });
    pk.aprovechamientoTotal = parentKg > 0 ? (prevKg / parentKg) * 100 : pk.aprovechamientoTotal;
    const newTot = pk.items.reduce((s, it) => s + (Number(it.costoTotal) || 0), 0);
    const newUnit = prevKg > 0 ? newTot / prevKg : 0;

    syncCorrectedBatchToProductionAndEmpaqueSheets({
      lote: pk.lote,
      fase: 'empaque_directo',
      cantidadInicial: prevKg,
      costoTotal: newTot,
      costoUnitario: newUnit,
      ajusteCrema: 0,
      itemsEmpaque: pk.items,
      parentCostoUnitario: parentUnit
    }).catch(() => {});

    recalculated.push({
      lotId: pk.id,
      lote: pk.lote,
      fase: 'empaque_directo',
      costoUnitarioAnterior: prevUnit,
      costoUnitarioNuevo: newUnit
    });
  }

  return recalculated;
}

/**
 * Rescata un lote (incluso si está agotado/empacado o en Google Sheets) y lo recalcula
 * automáticamente con los costos vigentes del Catálogo Maestro (incluyendo el precio
 * actualizado de la leche), recalculando también todos los lotes hijos en cascada.
 */
export async function rescueAndRecalculateLot(params: {
  lotQuery: string; // ID o código de lote
  source?: CostingRecordSource;
  usuario?: string;
  motivo?: string;
  syncFromSheetsFirst?: boolean;
  reopenLot?: boolean;
  cascadeChildren?: boolean;
  updateOdooCost?: boolean;
}): Promise<{
  success: boolean;
  message: string;
  auditEntry?: CostingCorrectionAuditEntry;
}> {
  const query = (params.lotQuery || '').trim();
  if (!query) {
    return { success: false, message: 'Indica el lote a rescatar y recalcular.' };
  }

  if (params.syncFromSheetsFirst !== false) {
    await syncCostsAndLotsFromGoogleSheets().catch(() => {});
  }

  const mapaCostos = getIngredientCostMap();
  const listRes = listCostingRecords();
  const qNorm = normStr(query);

  const found =
    listRes.records.find(
      (r) =>
        (params.source ? r.source === params.source : true) &&
        (r.id === query || normStr(r.lote) === qNorm)
    ) ||
    listRes.records.find((r) => normStr(r.lote).includes(qNorm));

  if (!found) {
    return {
      success: false,
      message: `No se encontró ningún lote coincidente con "${query}" (ni en local ni en Google Sheets).`
    };
  }

  const motivo =
    (params.motivo || '').trim() ||
    'Rescate y recálculo automático con Catálogo Maestro de Costos vigente';

  if (found.fase === 'empaque' || found.fase === 'empaque_directo') {
    const parentUnit = found.parentCostoUnitario || 0;
    const updatedItems = (found.itemsEmpaque || []).map((it) => {
      const kg = Number(it.kg) || (Number(it.peso) || 0) * (Number(it.piezas) || 0);
      return {
        producto: it.producto,
        display: it.display || it.producto,
        peso: Number(it.peso) || 0,
        piezas: Number(it.piezas) || 0,
        costoBase: parentUnit > 0 ? kg * parentUnit : Number(it.costoBase) || 0,
        costoAdicional: Number(it.costoAdicional) || 0,
        costoEmpaque: Number(it.costoEmpaque) || 0,
        costoEtiqueta: Number(it.costoEtiqueta) || 0
      };
    });

    return applyCostingCorrection({
      source: found.source,
      lotId: found.id,
      motivo,
      usuario: params.usuario,
      itemsEmpaque: updatedItems,
      cascadeChildren: params.cascadeChildren !== false,
      updateOdooCost: Boolean(params.updateOdooCost)
    });
  }

  // Actualizar cada insumo con el precio vigente del catálogo (usando matching inteligente para leche/crema)
  const updatedInsumos = (found.registrosInsumos || []).map((ins) => {
    const freshCost = lookupCostSmart(mapaCostos, ins.nombre);
    const cu = freshCost > 0 ? freshCost : Number(ins.costoUnitario) || 0;
    return {
      nombre: ins.nombre,
      cantidad: Number(ins.cantidad) || 0,
      costoUnitario: cu,
      loteOrigen: ins.loteOrigen,
      origen: ins.origen
    };
  });

  // Si es descremado, recalcular también ajusteCrema con el precio vigente de crema natural
  let newAjusteCrema = found.ajusteCrema;
  if (found.fase === 'descremado' && (found.cremaNaturalKg || 0) > 0) {
    const cremaCost = lookupCostSmart(mapaCostos, 'Crema natural') || 55;
    newAjusteCrema = (found.cremaNaturalKg || 0) * cremaCost;
  }

  return applyCostingCorrection({
    source: found.source,
    lotId: found.id,
    motivo,
    usuario: params.usuario,
    cantidadInicial: found.cantidadInicial,
    lecheDescremadaLitros: found.lecheDescremadaLitros,
    cremaNaturalKg: found.cremaNaturalKg,
    ajusteCrema: newAjusteCrema,
    registrosInsumos: updatedInsumos,
    reopenLot: Boolean(params.reopenLot),
    cascadeChildren: params.cascadeChildren !== false,
    updateOdooCost: Boolean(params.updateOdooCost)
  });
}

export async function applyCostingCorrection(payload: ApplyCostingCorrectionPayload): Promise<{
  success: boolean;
  message: string;
  auditEntry?: CostingCorrectionAuditEntry;
}> {
  const motivo = (payload.motivo || '').trim();
  if (!motivo) {
    return { success: false, message: 'Captura el motivo de la corrección para mantener la auditoría.' };
  }

  const usuario = (payload.usuario || 'Gerencia / Admin').trim();
  const cascade = payload.cascadeChildren !== false;
  const auditLog = loadCostingAuditLog();

  // =========================================================
  // CASO 1: LOTE DEL PIPELINE UNIFICADO
  // =========================================================
  if (payload.source === 'pipeline') {
    const lots = loadPipelineLots();
    const target = lots.find((l) => l.id === payload.lotId || l.lote === payload.lotId);
    if (!target) return { success: false, message: 'Lote no encontrado en el pipeline de producción.' };

    const prods = loadLocalProduction();
    const packs = loadLocalPackaging();

    const cantidadAnterior = Number(target.cantidadInicial) || 0;
    const costoTotalAnterior = Number(target.costoTotal) || 0;
    const costoUnitarioAnterior = Number(target.costoUnitario) || 0;

    if (target.fase === 'empaque') {
      const incomingItems = payload.itemsEmpaque || [];
      if (incomingItems.length === 0) {
        return { success: false, message: 'Debe haber al menos una presentación en el lote de empaque.' };
      }

      const parent = target.parentLotId ? lots.find((l) => l.id === target.parentLotId) : undefined;
      const parentKg = parent ? Number(parent.cantidadInicial) || 0 : Number(target.cantidadInicial) || 0;

      let kgTot = 0;
      let pzTot = 0;
      const newItems: PackagingItem[] = incomingItems.map((it) => {
        const peso = Number(it.peso) || 0;
        const piezas = Number(it.piezas) || 0;
        const kg = peso * piezas;
        kgTot += kg;
        pzTot += piezas;

        const costoBase =
          it.costoBase !== undefined
            ? Number(it.costoBase) || 0
            : parent
            ? kg * (Number(parent.costoUnitario) || 0)
            : 0;
        const costoAdicional = Number(it.costoAdicional) || 0;
        const costoEmpaque = Number(it.costoEmpaque) || 0;
        const costoEtiqueta = Number(it.costoEtiqueta) || 0;
        const costoTotal = costoBase + costoAdicional + costoEmpaque + costoEtiqueta;
        const costoPieza = piezas > 0 ? costoTotal / piezas : 0;
        const aprovechamientoLinea = parentKg > 0 ? (kg / parentKg) * 100 : 0;

        return {
          producto: it.producto,
          display: it.display || it.producto,
          peso,
          piezas,
          kg,
          costoBase,
          costoAdicional,
          costoEmpaque,
          costoEtiqueta,
          costoTotal,
          costoPieza,
          aprovechamientoLinea
        };
      });

      target.itemsEmpaque = newItems;
      target.cantidadInicial = kgTot;
      target.piezasTotales = pzTot;
      target.aprovechamientoTotal = parentKg > 0 ? (kgTot / parentKg) * 100 : target.aprovechamientoTotal;
      target.costoTotal = newItems.reduce((s, it) => s + it.costoTotal, 0);
      target.costoUnitario = kgTot > 0 ? target.costoTotal / kgTot : 0;

      const packMatch = packs.find((p) => p.id === target.id || p.lote === target.lote);
      if (packMatch) {
        packMatch.items = newItems;
        packMatch.kgCapturados = kgTot;
        packMatch.aprovechamientoTotal = target.aprovechamientoTotal || packMatch.aprovechamientoTotal;
        saveLocalPackaging(packs);
      }

      let odooUpdated: { producto: string; costoAnterior: number; costoNuevo: number; status: string }[] | undefined;
      if (payload.updateOdooCost) {
        odooUpdated = await updateOdooStandardPricesOnly(newItems);
      }

      const sheetsUpdated = await syncCorrectedBatchToProductionAndEmpaqueSheets({
        lote: target.lote,
        fase: target.fase,
        cantidadInicial: target.cantidadInicial,
        costoTotal: target.costoTotal,
        costoUnitario: target.costoUnitario,
        ajusteCrema: 0,
        itemsEmpaque: newItems,
        parentCostoUnitario: parent ? Number(parent.costoUnitario) || 0 : undefined
      });

      const auditEntry: CostingCorrectionAuditEntry = {
        id: `corr_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
        fechaCorreccion: new Date().toISOString(),
        usuario,
        source: 'pipeline',
        lotId: target.id,
        lote: target.lote,
        fase: target.fase,
        motivo,
        cantidadAnterior,
        cantidadNueva: target.cantidadInicial,
        costoTotalAnterior,
        costoTotalNuevo: target.costoTotal,
        costoUnitarioAnterior,
        costoUnitarioNuevo: target.costoUnitario,
        hijosRecalculados: [],
        odooCostosActualizados: odooUpdated,
        sheetsUpdated
      };

      const prevNotas = target.notas || '';
      const tag = `[Costeo corregido ${auditEntry.fechaCorreccion.slice(0, 10)}: ${motivo}]`;
      target.notas = prevNotas ? `${prevNotas} | ${tag}` : tag;

      savePipelineLots(lots);
      auditLog.unshift(auditEntry);
      saveCostingAuditLog(auditLog);

      return {
        success: true,
        message: `✅ Costeo de empaque ${target.lote} corregido ($${costoUnitarioAnterior.toFixed(2)} → $${target.costoUnitario.toFixed(2)}/${target.unidad}).`,
        auditEntry
      };
    }

    const kgAntesBase =
      payload.kgAntesDesuerado !== undefined && Number(payload.kgAntesDesuerado) > 0
        ? Number(payload.kgAntesDesuerado)
        : Number(target.kgAntesDesuerado) || cantidadAnterior;

    let newQty = payload.cantidadInicial !== undefined ? Number(payload.cantidadInicial) : cantidadAnterior;
    if (
      (target.fase === 'base' || target.fase === 'especializacion') &&
      payload.mermaDesuerado !== undefined &&
      payload.cantidadInicial === undefined
    ) {
      const mVal = Math.max(0, Number(payload.mermaDesuerado) || 0);
      newQty = Number((kgAntesBase - mVal).toFixed(3));
    }
    if (newQty <= 0) {
      return {
        success: false,
        message: 'La cantidad final obtenida debe ser mayor a 0 (verifica que la merma por desuerado no supere el peso original).'
      };
    }

    const prevUsed = Math.max(0, cantidadAnterior - (Number(target.saldoDisponible) || 0));
    target.cantidadInicial = newQty;

    // Registrar trazabilidad limpia de desuerado (peso antes, merma y peso final real)
    if (
      (target.fase === 'base' || target.fase === 'especializacion') &&
      (payload.kgAntesDesuerado !== undefined ||
        payload.mermaDesuerado !== undefined ||
        target.kgAntesDesuerado !== undefined ||
        newQty < kgAntesBase)
    ) {
      const effectiveKgAntes = Math.max(kgAntesBase, newQty);
      target.kgAntesDesuerado = Number(effectiveKgAntes.toFixed(3));
      target.kgPostDesuerado = Number(newQty.toFixed(3));
      target.merma = Number(Math.max(0, effectiveKgAntes - newQty).toFixed(3));
      if (target.merma > 0) {
        target.fechaDesuerado = target.fechaDesuerado || new Date().toISOString().slice(0, 10);
      }
    }

    let reabierto = false;
    if (payload.saldoDisponible !== undefined && Number(payload.saldoDisponible) >= 0) {
      target.saldoDisponible = Number(Number(payload.saldoDisponible).toFixed(2));
      if (target.saldoDisponible > 0.5 && (target.estatus === 'agotado' || target.estatus === 'empacado')) {
        target.estatus = target.fase === 'descremado' || target.fase === 'recepcion_leche' ? 'abierto' : 'en_reposo';
        reabierto = true;
      }
    } else if (payload.reopenLot) {
      if ((Number(target.saldoDisponible) || 0) <= 0.5) {
        target.saldoDisponible = newQty;
      }
      target.estatus = target.fase === 'descremado' || target.fase === 'recepcion_leche' ? 'abierto' : 'en_reposo';
      reabierto = true;
    } else if (target.fase !== 'descremado') {
      target.saldoDisponible = Math.max(0, Number((newQty - prevUsed).toFixed(2)));
    }

    if (payload.registrosInsumos) {
      target.registrosInsumos = payload.registrosInsumos
        .filter((r) => (r.nombre || '').trim().length > 0 && (Number(r.cantidad) || 0) > 0)
        .map((r) => {
          const cant = Number(r.cantidad) || 0;
          const cu = Number(r.costoUnitario) || 0;
          const ct = r.excluirDeCosto ? 0 : cant * cu;
          return {
            nombre: r.nombre.trim(),
            cantidad: cant,
            costoUnitario: cu,
            costoTotal: ct,
            loteOrigen: r.loteOrigen,
            origen: r.origen
          };
        });
    }

    if (payload.ajusteCrema !== undefined) {
      target.ajusteCrema = Math.max(0, Number(payload.ajusteCrema) || 0);
    }

    if (target.fase === 'descremado') {
      if (payload.lecheDescremadaLitros !== undefined) {
        const prevDescUsed = Math.max(
          0,
          (Number(target.lecheDescremadaLitros) || 0) - (Number(target.saldoLecheDescremadaLts) || 0)
        );
        target.lecheDescremadaLitros = Math.max(0, Number(payload.lecheDescremadaLitros) || 0);
        target.saldoLecheDescremadaLts = Math.max(0, Number((target.lecheDescremadaLitros - prevDescUsed).toFixed(2)));
      }
      if (payload.cremaNaturalKg !== undefined) {
        const prevCremaUsed = Math.max(
          0,
          (Number(target.cremaNaturalKg) || 0) - (Number(target.saldoCremaNaturalKg) || 0)
        );
        target.cremaNaturalKg = Math.max(0, Number(payload.cremaNaturalKg) || 0);
        target.saldoCremaNaturalKg = Math.max(0, Number((target.cremaNaturalKg - prevCremaUsed).toFixed(2)));
      }
      if (payload.reopenLot) {
        if ((target.saldoLecheDescremadaLts || 0) <= 0.5) target.saldoLecheDescremadaLts = target.lecheDescremadaLitros || 0;
        if ((target.saldoCremaNaturalKg || 0) <= 0.5) target.saldoCremaNaturalKg = target.cremaNaturalKg || 0;
      }
      target.saldoDisponible = Number(
        ((target.saldoLecheDescremadaLts || 0) + (target.saldoCremaNaturalKg || 0)).toFixed(2)
      );
      target.lecheEnteraLitros = newQty;
      target.costoTotal = (target.registrosInsumos || []).reduce((s, r) => s + (Number(r.costoTotal) || 0), 0);
      const costoNetoDescremada = Math.max(0, target.costoTotal - (Number(target.ajusteCrema) || 0));
      const descLts = Number(target.lecheDescremadaLitros) || 0;
      target.costoUnitario = descLts > 0 ? costoNetoDescremada / descLts : 0;
    } else if (target.fase === 'especializacion') {
      const parent = target.parentLotId ? lots.find((l) => l.id === target.parentLotId) : undefined;
      const cantBaseAsignada = Number(target.kgAntesDesuerado) || newQty;
      const costoBaseHeredado = parent ? cantBaseAsignada * (Number(parent.costoUnitario) || 0) : 0;
      const costoAdicionales = (target.registrosInsumos || []).reduce((s, r) => s + (Number(r.costoTotal) || 0), 0);
      target.costoTotal = costoBaseHeredado + costoAdicionales;
      target.costoUnitario = newQty > 0 ? target.costoTotal / newQty : 0;
    } else {
      target.costoTotal = (target.registrosInsumos || []).reduce((s, r) => s + (Number(r.costoTotal) || 0), 0);
      target.costoUnitario = newQty > 0 ? target.costoTotal / newQty : 0;
      if (target.fase === 'recepcion_leche') {
        target.lecheEnteraLitros = newQty;
      } else {
        const milkSum = (target.registrosInsumos || []).reduce((s, r) => {
          const n = normStr(r.nombre);
          return n.includes('leche') && !n.includes('polvo') ? s + (Number(r.cantidad) || 0) : s;
        }, 0);
        if (milkSum > 0) target.lecheEnteraLitros = milkSum;
      }
    }

    const prodMatch = prods.find((p) => p.id === target.id || p.lote === target.lote);
    if (prodMatch) {
      prodMatch.kgTotal = target.fase === 'descremado' ? Number(target.cremaNaturalKg) || newQty : newQty;
      prodMatch.costoTotal = target.costoTotal;
      prodMatch.costoPorKg = target.costoUnitario;
      prodMatch.ajusteCrema = target.ajusteCrema;
      prodMatch.registrosInsumos = target.registrosInsumos;
      if (target.lecheEnteraLitros) prodMatch.lecheLitros = target.lecheEnteraLitros;
    }

    let hijosRecalculados: { lotId: string; lote: string; fase: string; costoUnitarioAnterior: number; costoUnitarioNuevo: number }[] = [];
    if (cascade) {
      hijosRecalculados = recalculatePipelineChildren(target, lots, prods, packs);
    }

    let odooUpdated: { producto: string; costoAnterior: number; costoNuevo: number; status: string }[] | undefined;
    if (payload.updateOdooCost && cascade) {
      const affectedEmpaques = lots.filter(
        (l) => l.fase === 'empaque' && l.odooSynced && hijosRecalculados.some((h) => h.lotId === l.id)
      );
      const allItems = affectedEmpaques.flatMap((e) => e.itemsEmpaque || []);
      if (allItems.length > 0) {
        odooUpdated = await updateOdooStandardPricesOnly(allItems);
      }
    }

    const sheetsUpdated = await syncCorrectedBatchToProductionAndEmpaqueSheets({
      lote: target.lote,
      fase: target.fase,
      cantidadInicial: target.cantidadInicial,
      costoTotal: target.costoTotal,
      costoUnitario: target.costoUnitario,
      ajusteCrema: target.ajusteCrema
    });

    const auditEntry: CostingCorrectionAuditEntry = {
      id: `corr_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
      fechaCorreccion: new Date().toISOString(),
      usuario,
      source: 'pipeline',
      lotId: target.id,
      lote: target.lote,
      fase: target.fase,
      motivo,
      cantidadAnterior,
      cantidadNueva: target.cantidadInicial,
      costoTotalAnterior,
      costoTotalNuevo: target.costoTotal,
      costoUnitarioAnterior,
      costoUnitarioNuevo: target.costoUnitario,
      hijosRecalculados,
      odooCostosActualizados: odooUpdated,
      reabierto,
      sheetsUpdated
    };

    const prevNotas = target.notas || '';
    const tag = `[Costeo corregido ${auditEntry.fechaCorreccion.slice(0, 10)}: ${motivo}]`;
    target.notas = prevNotas ? `${prevNotas} | ${tag}` : tag;

    savePipelineLots(lots);
    if (prodMatch || hijosRecalculados.length > 0) {
      saveLocalProduction(prods);
      saveLocalPackaging(packs);
    }
    auditLog.unshift(auditEntry);
    saveCostingAuditLog(auditLog);

    return {
      success: true,
      message: `✅ Lote ${target.lote} rescatado y recalculado ($${costoUnitarioAnterior.toFixed(2)} → $${target.costoUnitario.toFixed(2)}/${target.unidad})${
        reabierto ? ' · Lote reabierto en planta' : ''
      }${hijosRecalculados.length > 0 ? ` · ${hijosRecalculados.length} lote(s) hijo(s) recalculado(s) en cascada.` : '.'}`,
      auditEntry
    };
  }

  // =========================================================
  // CASO 2: LOTE LEGACY / DIRECTO EN production_store.json
  // =========================================================
  if (payload.source === 'legacy_production') {
    const prods = loadLocalProduction();
    const target = prods.find((p) => p.id === payload.lotId || p.lote === payload.lotId);
    if (!target) return { success: false, message: 'Lote no encontrado en production_store.json.' };

    const cantidadAnterior = Number(target.kgTotal) || 0;
    const costoTotalAnterior = Number(target.costoTotal) || 0;
    const costoUnitarioAnterior = Number(target.costoPorKg) || 0;

    const newQty = payload.cantidadInicial !== undefined ? Number(payload.cantidadInicial) : cantidadAnterior;
    if (newQty <= 0) return { success: false, message: 'La cantidad obtenida (kg) debe ser mayor a 0.' };

    if (payload.registrosInsumos) {
      target.registrosInsumos = payload.registrosInsumos
        .filter((r) => (r.nombre || '').trim().length > 0 && (Number(r.cantidad) || 0) > 0)
        .map((r) => {
          const cant = Number(r.cantidad) || 0;
          const cu = Number(r.costoUnitario) || 0;
          return {
            nombre: r.nombre.trim(),
            cantidad: cant,
            costoUnitario: cu,
            costoTotal: r.excluirDeCosto ? 0 : cant * cu
          };
        });
    }

    if (payload.ajusteCrema !== undefined) {
      target.ajusteCrema = Math.max(0, Number(payload.ajusteCrema) || 0);
    }

    target.kgTotal = newQty;
    const sumInsumos = (target.registrosInsumos || []).reduce((s, r) => s + (Number(r.costoTotal) || 0), 0);
    target.costoTotal = Math.max(0, sumInsumos - (Number(target.ajusteCrema) || 0));
    target.costoPorKg = newQty > 0 ? target.costoTotal / newQty : 0;

    const totalMilk = (target.registrosInsumos || []).reduce((s, r) => {
      const n = normStr(r.nombre);
      return n.includes('leche') && !n.includes('polvo') ? s + (Number(r.cantidad) || 0) : s;
    }, 0);
    if (totalMilk > 0) target.lecheLitros = totalMilk;

    saveLocalProduction(prods);

    const sheetsUpdated = await syncCorrectedBatchToProductionAndEmpaqueSheets({
      lote: target.lote,
      fase: 'produccion_directa',
      cantidadInicial: target.kgTotal,
      costoTotal: target.costoTotal,
      costoUnitario: target.costoPorKg,
      ajusteCrema: target.ajusteCrema
    });

    const hijosRecalculados: { lotId: string; lote: string; fase: string; costoUnitarioAnterior: number; costoUnitarioNuevo: number }[] = [];
    if (cascade) {
      const packs = loadLocalPackaging();
      let packsChanged = false;
      for (const pk of packs) {
        if (normStr(pk.lote) !== normStr(target.lote)) continue;
        const prevTot = (pk.items || []).reduce((s, it) => s + (Number(it.costoTotal) || 0), 0);
        const prevKg = Number(pk.kgCapturados) || 0;
        const prevUnit = prevKg > 0 ? prevTot / prevKg : 0;

        pk.loteKgTotal = newQty;
        pk.items = (pk.items || []).map((it) => {
          const kg = Number(it.kg) || (Number(it.peso) || 0) * (Number(it.piezas) || 0);
          const piezas = Number(it.piezas) || 0;
          const costoBase = kg * target.costoPorKg;
          const costoTotal =
            costoBase +
            (Number(it.costoAdicional) || 0) +
            (Number(it.costoEmpaque) || 0) +
            (Number(it.costoEtiqueta) || 0);
          return {
            ...it,
            costoBase,
            costoTotal,
            costoPieza: piezas > 0 ? costoTotal / piezas : 0,
            aprovechamientoLinea: newQty > 0 ? (kg / newQty) * 100 : it.aprovechamientoLinea
          };
        });
        pk.aprovechamientoTotal = newQty > 0 ? (prevKg / newQty) * 100 : pk.aprovechamientoTotal;

        const newTot = pk.items.reduce((s, it) => s + (Number(it.costoTotal) || 0), 0);
        const newUnit = prevKg > 0 ? newTot / prevKg : 0;

        syncCorrectedBatchToProductionAndEmpaqueSheets({
          lote: pk.lote,
          fase: 'empaque_directo',
          cantidadInicial: prevKg,
          costoTotal: newTot,
          costoUnitario: newUnit,
          ajusteCrema: 0,
          itemsEmpaque: pk.items,
          parentCostoUnitario: target.costoPorKg
        }).catch(() => {});

        hijosRecalculados.push({
          lotId: pk.id,
          lote: pk.lote,
          fase: 'empaque_directo',
          costoUnitarioAnterior: prevUnit,
          costoUnitarioNuevo: newUnit
        });
        packsChanged = true;
      }
      if (packsChanged) saveLocalPackaging(packs);
    }

    const auditEntry: CostingCorrectionAuditEntry = {
      id: `corr_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
      fechaCorreccion: new Date().toISOString(),
      usuario,
      source: 'legacy_production',
      lotId: target.id,
      lote: target.lote,
      fase: 'produccion_directa',
      motivo,
      cantidadAnterior,
      cantidadNueva: target.kgTotal,
      costoTotalAnterior,
      costoTotalNuevo: target.costoTotal,
      costoUnitarioAnterior,
      costoUnitarioNuevo: target.costoPorKg,
      hijosRecalculados,
      sheetsUpdated
    };

    auditLog.unshift(auditEntry);
    saveCostingAuditLog(auditLog);

    return {
      success: true,
      message: `✅ Costeo de ${target.lote} recalculado ($${costoUnitarioAnterior.toFixed(2)} → $${target.costoPorKg.toFixed(2)}/kg)${
        hijosRecalculados.length > 0 ? ` · ${hijosRecalculados.length} empaque(s) vinculado(s) recalculado(s).` : '.'
      }`,
      auditEntry
    };
  }

  // =========================================================
  // CASO 3: EMPAQUE LEGACY / DIRECTO EN packaging_store.json
  // =========================================================
  if (payload.source === 'legacy_packaging') {
    const packs = loadLocalPackaging();
    const target = packs.find((p) => p.id === payload.lotId);
    if (!target) return { success: false, message: 'Registro de empaque no encontrado.' };

    const incomingItems = payload.itemsEmpaque || [];
    if (incomingItems.length === 0) {
      return { success: false, message: 'Debe haber al menos una presentación en el empaque.' };
    }

    const cantidadAnterior = Number(target.kgCapturados) || 0;
    const costoTotalAnterior = (target.items || []).reduce((s, it) => s + (Number(it.costoTotal) || 0), 0);
    const costoUnitarioAnterior = cantidadAnterior > 0 ? costoTotalAnterior / cantidadAnterior : 0;

    let kgTot = 0;
    const loteKgTotal = Number(target.loteKgTotal) || 0;
    target.items = incomingItems.map((it) => {
      const peso = Number(it.peso) || 0;
      const piezas = Number(it.piezas) || 0;
      const kg = peso * piezas;
      kgTot += kg;
      const costoBase = Number(it.costoBase) || 0;
      const costoAdicional = Number(it.costoAdicional) || 0;
      const costoEmpaque = Number(it.costoEmpaque) || 0;
      const costoEtiqueta = Number(it.costoEtiqueta) || 0;
      const costoTotal = costoBase + costoAdicional + costoEmpaque + costoEtiqueta;
      return {
        producto: it.producto,
        display: it.display || it.producto,
        peso,
        piezas,
        kg,
        costoBase,
        costoAdicional,
        costoEmpaque,
        costoEtiqueta,
        costoTotal,
        costoPieza: piezas > 0 ? costoTotal / piezas : 0,
        aprovechamientoLinea: loteKgTotal > 0 ? (kg / loteKgTotal) * 100 : 0
      };
    });

    target.kgCapturados = kgTot;
    target.aprovechamientoTotal = loteKgTotal > 0 ? (kgTot / loteKgTotal) * 100 : target.aprovechamientoTotal;
    const costoTotalNuevo = target.items.reduce((s, it) => s + it.costoTotal, 0);
    const costoUnitarioNuevo = kgTot > 0 ? costoTotalNuevo / kgTot : 0;

    saveLocalPackaging(packs);

    let odooUpdated: { producto: string; costoAnterior: number; costoNuevo: number; status: string }[] | undefined;
    if (payload.updateOdooCost) {
      odooUpdated = await updateOdooStandardPricesOnly(target.items);
    }

    const sheetsUpdated = await syncCorrectedBatchToProductionAndEmpaqueSheets({
      lote: target.lote,
      fase: 'empaque_directo',
      cantidadInicial: kgTot,
      costoTotal: costoTotalNuevo,
      costoUnitario: costoUnitarioNuevo,
      ajusteCrema: 0,
      itemsEmpaque: target.items
    });

    const auditEntry: CostingCorrectionAuditEntry = {
      id: `corr_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
      fechaCorreccion: new Date().toISOString(),
      usuario,
      source: 'legacy_packaging',
      lotId: target.id,
      lote: target.lote,
      fase: 'empaque_directo',
      motivo,
      cantidadAnterior,
      cantidadNueva: kgTot,
      costoTotalAnterior,
      costoTotalNuevo,
      costoUnitarioAnterior,
      costoUnitarioNuevo,
      hijosRecalculados: [],
      odooCostosActualizados: odooUpdated,
      sheetsUpdated
    };

    auditLog.unshift(auditEntry);
    saveCostingAuditLog(auditLog);

    return {
      success: true,
      message: `✅ Costeo de empaque ${target.lote} corregido ($${costoUnitarioAnterior.toFixed(2)} → $${costoUnitarioNuevo.toFixed(2)}/kg).`,
      auditEntry
    };
  }

  return { success: false, message: 'Tipo de origen no soportado.' };
}
