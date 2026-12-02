import fs from 'fs';
import {
  getProductionConfig,
  loadLocalProduction,
  saveLocalProduction,
  loadLocalPackaging,
  saveLocalPackaging,
  ProductionBatch,
  PackagingBatch,
  PackagingItem
} from './productionService.ts';
import {
  savePipelineLotsToGoogleSheet,
  loadPipelineLotsFromGoogleSheet
} from './productionPipelineSheetService.ts';
import {
  syncPackagingToOdooWH,
  OdooBatchSyncResult
} from './odooInventorySyncService.ts';
import { getGoogleAccessToken } from './googleCredentials.ts';

const PIPELINE_STORE_FILE = 'production_pipeline_store.json';
const NEW_SPREADSHEET_ID = process.env.NEW_SPREADSHEET_ID || '1Qh14NXamdskjHWPQj2VaijhwBGPSvSaPl2d76fEvElE';

export type PipelinePhase = 'descremado' | 'base' | 'especializacion' | 'empaque';
export type PipelineFamilyId =
  | 'descremado'
  | 'frios'
  | 'calientes'
  | 'yogurt'
  | 'jocoque'
  | 'mantequilla';

export interface SubtypeDefinition {
  id: string;
  nombre: string;
  configCategories: string[];
  skuKeywords: string[];
  desueradoDiasSugerido?: number;
  permiteSabores?: boolean;
}

export interface FamilyDefinition {
  id: PipelineFamilyId;
  nombre: string;
  fases: number;
  descripcion: string;
  unidadBase: 'kg' | 'lt';
  subtipos: SubtypeDefinition[];
  requiereDescremadoOpcional?: boolean;
}

/**
 * Catálogo oficial de las 6 familias de planta según el diagrama operativo:
 * - Descremado -> Mozzarella (pasa por Calientes: 4 fases) y Crema
 * - Fríos -> Fresco, Ranchero, Adobera, Panela, Pizzero (3 fases)
 * - Calientes -> Cheddar, Asadero, Chihuahua, Manchego, Oaxaca, Pizzero, Mozzarella (3 fases; 4 si viene de Descremado)
 * - Yogurt -> Base en reposo/acidez -> Separación por sabor + mermeladas -> Empaque (1L, 500mL, 300mL)
 * - Jocoque -> Base fermentada -> Separación por tipo/sabor -> Empaque
 * - Mantequilla -> Base -> Diferenciación -> Empaque
 */
export const PIPELINE_FAMILIES: FamilyDefinition[] = [
  {
    id: 'descremado',
    nombre: 'Descremado',
    fases: 4,
    descripcion: 'Leche entera a descremado: genera Leche Descremada (para Mozzarella/Calientes) y Crema Natural (para Crema).',
    unidadBase: 'lt',
    subtipos: [
      {
        id: 'crema_natural',
        nombre: 'Crema Natural',
        configCategories: ['All / Crema', 'Crema Natural'],
        skuKeywords: ['crema natural']
      },
      {
        id: 'crema_bolsa',
        nombre: 'Crema Bolsa / Especial',
        configCategories: ['All / Crema', 'Crema bolsa'],
        skuKeywords: ['crema bolsa', 'crema especial']
      },
      {
        id: 'mozzarella',
        nombre: 'Mozzarella (vía Calientes)',
        configCategories: ['All / Quesos / Mozzarella'],
        skuKeywords: ['mozzarella'],
        desueradoDiasSugerido: 1
      }
    ]
  },
  {
    id: 'frios',
    nombre: 'Fríos',
    fases: 3,
    descripcion: 'Base fría de quesos frescos y semimaduros con opción de desuerado de hasta 3 días.',
    unidadBase: 'kg',
    subtipos: [
      {
        id: 'fresco',
        nombre: 'Fresco',
        configCategories: ['All / Quesos / Fresco'],
        skuKeywords: ['fresco'],
        desueradoDiasSugerido: 1
      },
      {
        id: 'ranchero',
        nombre: 'Ranchero',
        configCategories: ['All / Quesos / Ranchero'],
        skuKeywords: ['ranchero'],
        desueradoDiasSugerido: 1
      },
      {
        id: 'adobera',
        nombre: 'Adobera',
        configCategories: ['All / Quesos / Adobera', 'All / Adobera'],
        skuKeywords: ['adobera'],
        desueradoDiasSugerido: 3,
        permiteSabores: true
      },
      {
        id: 'panela',
        nombre: 'Panela',
        configCategories: ['All / Quesos / Panela'],
        skuKeywords: ['panela'],
        desueradoDiasSugerido: 1
      },
      {
        id: 'pizzero_frio',
        nombre: 'Pizzero',
        configCategories: ['All/Pizzero', 'Pizzero'],
        skuKeywords: ['pizzero'],
        desueradoDiasSugerido: 2
      }
    ]
  },
  {
    id: 'calientes',
    nombre: 'Calientes',
    fases: 3,
    descripcion: 'Pastas calientes / fundidas. Mozzarella puede iniciar desde un lote de Descremado (4 fases).',
    unidadBase: 'kg',
    requiereDescremadoOpcional: true,
    subtipos: [
      {
        id: 'cheddar',
        nombre: 'Cheddar',
        configCategories: ['All / Quesos / Cheddar'],
        skuKeywords: ['cheddar'],
        desueradoDiasSugerido: 2,
        permiteSabores: true
      },
      {
        id: 'asadero',
        nombre: 'Asadero',
        configCategories: ['All / Quesos / Asadero'],
        skuKeywords: ['asadero'],
        desueradoDiasSugerido: 1,
        permiteSabores: true
      },
      {
        id: 'chihuahua',
        nombre: 'Chihuahua',
        configCategories: ['All / Quesos / Chihuahua'],
        skuKeywords: ['chihuahua'],
        desueradoDiasSugerido: 2
      },
      {
        id: 'manchego',
        nombre: 'Manchego',
        configCategories: ['All / Quesos / Manchego'],
        skuKeywords: ['manchego'],
        desueradoDiasSugerido: 2
      },
      {
        id: 'oaxaca',
        nombre: 'Oaxaca',
        configCategories: ['All / Quesos / Oaxaca'],
        skuKeywords: ['oaxaca'],
        desueradoDiasSugerido: 1
      },
      {
        id: 'pizzero_caliente',
        nombre: 'Pizzero',
        configCategories: ['All/Pizzero', 'Pizzero'],
        skuKeywords: ['pizzero'],
        desueradoDiasSugerido: 2
      },
      {
        id: 'mozzarella',
        nombre: 'Mozzarella',
        configCategories: ['All / Quesos / Mozzarella'],
        skuKeywords: ['mozzarella'],
        desueradoDiasSugerido: 1
      }
    ]
  },
  {
    id: 'yogurt',
    nombre: 'Yogurt',
    fases: 3,
    descripcion: 'Base láctea en reposo hasta punto de acidez → separación por sabor con mermeladas → empaque (1 L, 500 mL, 300 mL).',
    unidadBase: 'lt',
    subtipos: [
      {
        id: 'yogurt_natural',
        nombre: 'Yogurt Natural',
        configCategories: ['All / Yogurt / Yogurt Litro', 'All / Yogurt / Yogurt medio', 'All / Yogurt / Yogurt trescientos'],
        skuKeywords: ['yogurt', 'natural'],
        permiteSabores: true
      },
      {
        id: 'yogurt_fresa',
        nombre: 'Yogurt Fresa',
        configCategories: ['All / Yogurt / Yogurt Litro', 'All / Yogurt / Yogurt medio', 'All / Yogurt / Yogurt trescientos'],
        skuKeywords: ['yogurt', 'fresa'],
        permiteSabores: true
      },
      {
        id: 'yogurt_durazno',
        nombre: 'Yogurt Durazno',
        configCategories: ['All / Yogurt / Yogurt Litro', 'All / Yogurt / Yogurt medio', 'All / Yogurt / Yogurt trescientos'],
        skuKeywords: ['yogurt', 'durazno'],
        permiteSabores: true
      },
      {
        id: 'yogurt_pina_coco',
        nombre: 'Yogurt Piña-Coco',
        configCategories: ['All / Yogurt / Yogurt Litro', 'All / Yogurt / Yogurt medio', 'All / Yogurt / Yogurt trescientos'],
        skuKeywords: ['yogurt', 'pina', 'piña', 'coco'],
        permiteSabores: true
      },
      {
        id: 'yogurt_zarzamora',
        nombre: 'Yogurt Zarzamora',
        configCategories: ['All / Yogurt / Yogurt Litro', 'All / Yogurt / Yogurt medio', 'All / Yogurt / Yogurt trescientos'],
        skuKeywords: ['yogurt', 'zarzamora'],
        permiteSabores: true
      },
      {
        id: 'yogurt_mango',
        nombre: 'Yogurt Mango',
        configCategories: ['All / Yogurt / Yogurt Litro', 'All / Yogurt / Yogurt medio', 'All / Yogurt / Yogurt trescientos'],
        skuKeywords: ['yogurt', 'mango'],
        permiteSabores: true
      },
      {
        id: 'yogurt_otro_sabor',
        nombre: 'Yogurt Otro Sabor',
        configCategories: ['All / Yogurt / Yogurt Litro', 'All / Yogurt / Yogurt medio', 'All / Yogurt / Yogurt trescientos'],
        skuKeywords: ['yogurt'],
        permiteSabores: true
      }
    ]
  },
  {
    id: 'jocoque',
    nombre: 'Jocoque',
    fases: 3,
    descripcion: 'Base fermentada → separación por tipo (Líquido / Seco) y sabores (Natural, Cebolla, Chipotle) → empaque.',
    unidadBase: 'kg',
    subtipos: [
      {
        id: 'jocoque_liquido',
        nombre: 'Jocoque Líquido',
        configCategories: ['Jocoque', 'All / Jocoque / Jocoque litro', 'All / Jocoque / Jocoque medio'],
        skuKeywords: ['jocoque', 'liquido', 'líquido'],
        permiteSabores: true
      },
      {
        id: 'jocoque_seco_natural',
        nombre: 'Jocoque Seco Natural',
        configCategories: ['Jocoque', 'All / Jocoque / Jocoque medio', 'All / Jocoque / Jocoque cuarto'],
        skuKeywords: ['jocoque', 'seco'],
        desueradoDiasSugerido: 2,
        permiteSabores: true
      },
      {
        id: 'jocoque_seco_sabor',
        nombre: 'Jocoque Seco Saborizado (Chipotle / Cebolla / Otro)',
        configCategories: ['Jocoque', 'All / Jocoque / Jocoque medio', 'All / Jocoque / Jocoque cuarto'],
        skuKeywords: ['jocoque'],
        desueradoDiasSugerido: 2,
        permiteSabores: true
      }
    ]
  },
  {
    id: 'mantequilla',
    nombre: 'Mantequilla',
    fases: 3,
    descripcion: 'Base de crema/batido → diferenciación (Con sal / Sin sal) → empaque.',
    unidadBase: 'kg',
    subtipos: [
      {
        id: 'mantequilla_con_sal',
        nombre: 'Mantequilla Con Sal',
        configCategories: ['Mantequilla'],
        skuKeywords: ['mantequilla']
      },
      {
        id: 'mantequilla_sin_sal',
        nombre: 'Mantequilla Sin Sal',
        configCategories: ['Mantequilla'],
        skuKeywords: ['mantequilla']
      }
    ]
  }
];

export interface PipelineInsumoRecord {
  nombre: string;
  cantidad: number;
  costoUnitario: number;
  costoTotal: number;
}

export interface PipelineLot {
  id: string;
  lote: string;
  fase: PipelinePhase;
  familia: PipelineFamilyId;
  familiaNombre: string;
  subtipo?: string;
  subtipoNombre?: string;
  saborVariante?: string;
  categoria: string; // Categoría compatible con productionConfig.json y reportes actuales
  applicableCategories: string[];

  // Trazabilidad Padre -> Hijo -> Raíz
  parentLotId?: string;
  parentLote?: string;
  rootLotId: string;
  rootLote: string;
  ramaDescremado?: 'crema' | 'leche_descremada';

  // Fechas y origen (SIN PIPA: Rancho La Estrella pasa por tubería, u otro rancho por nombre)
  fecha: string;
  fechaCaptura: string;
  operador: string;
  rancho: string;
  horaInicio?: string;
  horaFin?: string;

  // Cantidades y saldos vivos
  unidad: 'kg' | 'lt';
  cantidadInicial: number;
  saldoDisponible: number;

  // Campos exclusivos de Fase Descremado (2 saldos independientes)
  lecheEnteraLitros?: number;
  lecheDescremadaLitros?: number;
  saldoLecheDescremadaLts?: number;
  cremaNaturalKg?: number;
  saldoCremaNaturalKg?: number;
  termoInicial?: number;
  termoCierre?: number;

  // Rendimientos, reposo y desuerado (1–3 días)
  sueroObtenido?: number;
  merma?: number;
  kgAntesDesuerado?: number;
  kgPostDesuerado?: number;
  fechaDesuerado?: string;
  acidezNota?: string;

  // Costos (preservando exactamente las fórmulas actuales)
  costoTotal: number;
  costoUnitario: number; // $/kg o $/lt
  ajusteCrema: number;
  loteCremaAsociado?: string;
  registrosInsumos: PipelineInsumoRecord[];

  // Empaque (Fase Final)
  itemsEmpaque?: PackagingItem[];
  adicionalesKg?: Record<string, number>;
  aprovechamientoTotal?: number;
  piezasTotales?: number;

  // Carga automática a Odoo (WH/Stock + costo promedio ponderado)
  odooSynced?: boolean;
  odooMoveIds?: number[];
  odooSyncResult?: OdooBatchSyncResult;
  odooSyncError?: string;

  estatus: 'abierto' | 'en_reposo' | 'agotado' | 'empacado';
  notas?: string;
}

export function loadPipelineLots(): PipelineLot[] {
  if (fs.existsSync(PIPELINE_STORE_FILE)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(PIPELINE_STORE_FILE, 'utf8'));
      if (Array.isArray(parsed)) return parsed;
    } catch {}
  }
  return [];
}

export function savePipelineLots(lots: PipelineLot[]): void {
  try {
    fs.writeFileSync(PIPELINE_STORE_FILE, JSON.stringify(lots, null, 2), 'utf8');
  } catch (e) {
    console.error('[productionPipeline] Error guardando store local:', e);
  }
  // Respaldo asíncrono en Google Sheets (sin SQL)
  savePipelineLotsToGoogleSheet(lots).catch(() => {});
}

export async function initPipelineOnStartup(): Promise<void> {
  try {
    const sheetLots = await loadPipelineLotsFromGoogleSheet();
    if (sheetLots && sheetLots.length > 0) {
      const local = loadPipelineLots();
      const map = new Map<string, PipelineLot>();
      local.forEach((l) => map.set(l.id, l));
      sheetLots.forEach((l) => {
        if (!map.has(l.id)) map.set(l.id, l);
      });
      const merged = Array.from(map.values()).sort((a, b) =>
        (b.fechaCaptura || b.fecha || '').localeCompare(a.fechaCaptura || a.fecha || '')
      );
      fs.writeFileSync(PIPELINE_STORE_FILE, JSON.stringify(merged, null, 2), 'utf8');
      console.log(`[productionPipeline] ✅ ${merged.length} lotes de trazabilidad restaurados desde Google Sheets.`);
    }
  } catch (err: any) {
    console.warn('[productionPipeline] Startup sync notice:', err.message);
  }
}

function getIngredientCostMap(): Record<string, number> {
  const config = getProductionConfig();
  const map: Record<string, number> = {};
  (config.ingredients || []).forEach((ing: any) => {
    map[ing.name] = Number(ing.unitCost) || 0;
  });
  return map;
}

function lookupCost(mapaCostos: Record<string, number>, nombre: string): number {
  if (mapaCostos[nombre] !== undefined) return mapaCostos[nombre];
  const low = (nombre || '').trim().toLowerCase();
  const key = Object.keys(mapaCostos).find((k) => k.trim().toLowerCase() === low);
  return key ? mapaCostos[key] : 0;
}

function generatePipelineLotCode(prefix: string, fechaStr: string, existingLots: PipelineLot[]): string {
  const cleanPrefix = prefix.replace(/[^a-zA-Z0-9]/g, '').toUpperCase().slice(0, 8);
  const parts = (fechaStr || new Date().toISOString().slice(0, 10)).split('-');
  const d = parts[2] || '01';
  const m = parts[1] || '01';
  const y = (parts[0] || '2026').slice(-2);
  const base = `${cleanPrefix}-${d}${m}${y}`;

  let maxSeq = 0;
  for (const lot of existingLots) {
    if (lot.lote && lot.lote.startsWith(base)) {
      const match = lot.lote.match(/-(\d+)$/);
      if (match) {
        const seq = parseInt(match[1], 10);
        if (seq > maxSeq) maxSeq = seq;
      }
    }
  }
  return `${base}-${String(maxSeq + 1).padStart(2, '0')}`;
}

async function appendSheetRow(sheetName: string, rows: any[][]): Promise<void> {
  try {
    const token = await getGoogleAccessToken();
    const url = `https://sheets.googleapis.com/v4/spreadsheets/${NEW_SPREADSHEET_ID}/values/${encodeURIComponent(sheetName)}!A1:append?valueInputOption=USER_ENTERED`;
    await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + token,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ values: rows })
    });
  } catch {}
}

function computeDaysSince(fechaStr: string): number {
  if (!fechaStr) return 0;
  const parts = fechaStr.split('-');
  if (parts.length !== 3) return 0;
  const d = new Date(parseInt(parts[0], 10), parseInt(parts[1], 10) - 1, parseInt(parts[2], 10));
  return Math.max(0, Math.floor((Date.now() - d.getTime()) / (1000 * 60 * 60 * 24)));
}

// =========================================================================
// FASE 1 (Solo rama Descremado): Leche Entera -> Leche Descremada + Crema Natural
// =========================================================================
export async function createPipelineDescremado(data: {
  fecha: string;
  rancho?: string;
  operador?: string;
  horaInicio?: string;
  horaFin?: string;
  lecheEnteraLitros: number;
  lecheDescremadaLitros: number;
  cremaNaturalKg: number;
  termoInicial?: number;
  termoCierre?: number;
  insumos?: { nombre: string; cantidad: number }[];
  notas?: string;
}): Promise<{ success: boolean; message: string; lot?: PipelineLot }> {
  const lecheEnteraLitros = Number(data.lecheEnteraLitros) || 0;
  const lecheDescremadaLitros = Number(data.lecheDescremadaLitros) || 0;
  const cremaNaturalKg = Number(data.cremaNaturalKg) || 0;

  if (lecheEnteraLitros <= 0) {
    return { success: false, message: 'Captura los litros de leche entera a descremar.' };
  }

  const lots = loadPipelineLots();
  const mapaCostos = getIngredientCostMap();
  const costoLecheEntera = lookupCost(mapaCostos, 'Leche entera') || lookupCost(mapaCostos, 'Leche pipa') || 0;
  const costoCremaNatural = lookupCost(mapaCostos, 'Crema natural') || lookupCost(mapaCostos, 'Crema natural compra') || 55;

  const registrosInsumos: PipelineInsumoRecord[] = [
    {
      nombre: 'Leche entera',
      cantidad: lecheEnteraLitros,
      costoUnitario: costoLecheEntera,
      costoTotal: lecheEnteraLitros * costoLecheEntera
    }
  ];

  let costoTotal = lecheEnteraLitros * costoLecheEntera;
  for (const ins of (data.insumos || [])) {
    const cant = Number(ins.cantidad) || 0;
    if (cant <= 0) continue;
    const cu = lookupCost(mapaCostos, ins.nombre);
    const ct = cant * cu;
    costoTotal += ct;
    registrosInsumos.push({ nombre: ins.nombre.trim(), cantidad: cant, costoUnitario: cu, costoTotal: ct });
  }

  // Ajuste de crema idéntico a la fórmula vigente de planta
  const ajusteCrema = cremaNaturalKg * costoCremaNatural;
  // El costo neto de la leche descremada descuenta el valor de la crema natural recuperada
  const costoNetoDescremada = Math.max(0, costoTotal - ajusteCrema);
  const costoPorLitroDescremada = lecheDescremadaLitros > 0 ? costoNetoDescremada / lecheDescremadaLitros : 0;

  const lote = generatePipelineLotCode('DESC', data.fecha, lots);
  const id = `pipe_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
  const rancho = (data.rancho || 'Rancho La Estrella').trim() || 'Rancho La Estrella';

  const newLot: PipelineLot = {
    id,
    lote,
    fase: 'descremado',
    familia: 'descremado',
    familiaNombre: 'Descremado',
    subtipo: 'descremado_base',
    subtipoNombre: 'Leche Descremada + Crema Natural',
    categoria: 'Descremado',
    applicableCategories: ['All / Crema', 'Crema Natural', 'Crema bolsa', 'All / Quesos / Mozzarella'],
    rootLotId: id,
    rootLote: lote,
    fecha: data.fecha,
    fechaCaptura: new Date().toISOString(),
    operador: data.operador || 'Operador Planta',
    rancho,
    horaInicio: data.horaInicio,
    horaFin: data.horaFin,
    unidad: 'lt',
    cantidadInicial: lecheEnteraLitros,
    saldoDisponible: lecheDescremadaLitros + cremaNaturalKg,
    lecheEnteraLitros,
    lecheDescremadaLitros,
    saldoLecheDescremadaLts: lecheDescremadaLitros,
    cremaNaturalKg,
    saldoCremaNaturalKg: cremaNaturalKg,
    termoInicial: data.termoInicial,
    termoCierre: data.termoCierre,
    costoTotal,
    costoUnitario: costoPorLitroDescremada,
    ajusteCrema,
    registrosInsumos,
    estatus: 'abierto',
    notas: data.notas || ''
  };

  lots.unshift(newLot);
  savePipelineLots(lots);

  // Registrar en production_store.json para visibilidad de insumos y KPIs
  const prods = loadLocalProduction();
  prods.unshift({
    id: newLot.id,
    fechaProduccion: newLot.fecha,
    fechaCaptura: newLot.fechaCaptura.slice(0, 10),
    categoria: 'Descremado',
    applicableCategories: newLot.applicableCategories,
    lote: newLot.lote,
    kgTotal: cremaNaturalKg,
    costoTotal: newLot.costoTotal,
    costoPorKg: costoPorLitroDescremada,
    ajusteCrema,
    registrosInsumos,
    rancho,
    lecheLitros: lecheEnteraLitros,
    cremaNatural: cremaNaturalKg
  });
  saveLocalProduction(prods);

  return {
    success: true,
    message: `✅ Lote de Descremado ${lote} registrado (${lecheDescremadaLitros} L descremada + ${cremaNaturalKg} kg crema natural).`,
    lot: newLot
  };
}

// =========================================================================
// FASE BASE (Fase 1 para Fríos/Calientes/Yogurt/Jocoque/Mantequilla; Fase 2 para Crema/Mozzarella desde Descremado)
// =========================================================================
export async function createPipelineBase(data: {
  fecha: string;
  familia: PipelineFamilyId;
  rancho?: string;
  operador?: string;
  horaInicio?: string;
  horaFin?: string;
  parentLotId?: string;
  ramaDescremado?: 'crema' | 'leche_descremada';
  cantidadConsumidaPadre?: number; // Litros descremada o Kg crema tomados del lote DESC
  lecheEnteraLitros?: number;
  cantidadObtenida: number; // Kg pasta o Litros base Yogurt
  sueroObtenido?: number;
  merma?: number;
  acidezNota?: string;
  insumos: { nombre: string; cantidad: number }[];
  notas?: string;
}): Promise<{ success: boolean; message: string; lot?: PipelineLot }> {
  const familyDef = PIPELINE_FAMILIES.find((f) => f.id === data.familia);
  if (!familyDef) {
    return { success: false, message: `Familia de producción no válida: ${data.familia}` };
  }

  const cantidadObtenida = Number(data.cantidadObtenida) || 0;
  if (cantidadObtenida <= 0) {
    return { success: false, message: 'Captura la cantidad obtenida (kg o litros) de la fase base.' };
  }

  const lots = loadPipelineLots();
  const mapaCostos = getIngredientCostMap();

  let parentLot: PipelineLot | undefined;
  let rancho = (data.rancho || 'Rancho La Estrella').trim() || 'Rancho La Estrella';
  let rootLotId = '';
  let rootLote = '';
  let costoTotal = 0;
  let ajusteCrema = 0;
  let loteCremaAsociado: string | undefined;
  const registrosInsumos: PipelineInsumoRecord[] = [];

  // 1. Si proviene de un lote de Descremado (Fase 1)
  if (data.parentLotId) {
    parentLot = lots.find((l) => l.id === data.parentLotId || l.lote === data.parentLotId);
    if (!parentLot) {
      return { success: false, message: 'No se encontró el lote de Descremado seleccionado.' };
    }
    rancho = parentLot.rancho || rancho;
    rootLotId = parentLot.rootLotId;
    rootLote = parentLot.rootLote;
    loteCremaAsociado = parentLot.lote;

    const cantPadre = Number(data.cantidadConsumidaPadre) || 0;
    const rama = data.ramaDescremado || (data.familia === 'descremado' ? 'crema' : 'leche_descremada');

    if (rama === 'crema') {
      // Rama Crema: hereda exactamente el ajusteCrema proporcional de la crema natural recuperada
      const dispCrema = Number(parentLot.saldoCremaNaturalKg) || 0;
      const usarKg = cantPadre > 0 ? Math.min(cantPadre, dispCrema || cantPadre) : dispCrema;
      const ratio = (parentLot.cremaNaturalKg || 0) > 0 ? usarKg / parentLot.cremaNaturalKg! : 1;
      const costoCremaBase = parentLot.ajusteCrema > 0
        ? parentLot.ajusteCrema * ratio
        : usarKg * (lookupCost(mapaCostos, 'Crema natural') || 55);

      ajusteCrema = costoCremaBase;
      costoTotal += costoCremaBase;
      parentLot.saldoCremaNaturalKg = Math.max(0, Number((dispCrema - usarKg).toFixed(2)));
    } else {
      // Rama Leche Descremada (ej. Mozzarella en Calientes): hereda el costo neto ya con ajusteCrema descontado!
      const dispLts = Number(parentLot.saldoLecheDescremadaLts) || 0;
      const usarLts = cantPadre > 0 ? Math.min(cantPadre, dispLts || cantPadre) : dispLts;
      const costoLecheNeto = usarLts * (parentLot.costoUnitario || 0);
      costoTotal += costoLecheNeto;
      parentLot.saldoLecheDescremadaLts = Math.max(0, Number((dispLts - usarLts).toFixed(2)));
    }

    parentLot.saldoDisponible = Number(((parentLot.saldoLecheDescremadaLts || 0) + (parentLot.saldoCremaNaturalKg || 0)).toFixed(2));
    if (parentLot.saldoDisponible <= 0.5) {
      parentLot.estatus = 'agotado';
    }
  }

  // 2. Leche entera directa (para Fríos, Calientes directos, Yogurt, Jocoque, Mantequilla)
  const lecheEnteraLitros = Number(data.lecheEnteraLitros) || 0;
  if (lecheEnteraLitros > 0) {
    const cuLeche = lookupCost(mapaCostos, 'Leche entera') || lookupCost(mapaCostos, 'Leche pipa') || 0;
    const ctLeche = lecheEnteraLitros * cuLeche;
    costoTotal += ctLeche;
    registrosInsumos.push({
      nombre: 'Leche entera',
      cantidad: lecheEnteraLitros,
      costoUnitario: cuLeche,
      costoTotal: ctLeche
    });
  }

  // 3. Insumos de formulación de la Fase Base (preservando exactamente las reglas de All / Crema)
  const isCremaBranch = data.ramaDescremado === 'crema' || data.familia === 'descremado';
  for (const ins of (data.insumos || [])) {
    const nombre = (ins.nombre || '').trim();
    const cant = Number(ins.cantidad) || 0;
    if (!nombre || cant <= 0) continue;
    const low = nombre.toLowerCase();
    const cu = lookupCost(mapaCostos, nombre);
    const ct = cant * cu;

    // En la rama Crema, no volver a sumar costo de leche o crema natural porque ya viene en ajusteCrema
    const esLacteoBase = ['leche entera', 'leche pipa', 'leche descremada', 'leche en polvo', 'crema natural'].includes(low);
    if (isCremaBranch && esLacteoBase) {
      registrosInsumos.push({ nombre, cantidad: cant, costoUnitario: cu, costoTotal: 0 });
    } else {
      costoTotal += ct;
      registrosInsumos.push({ nombre, cantidad: cant, costoUnitario: cu, costoTotal: ct });
    }
  }

  const costoUnitario = cantidadObtenida > 0 ? costoTotal / cantidadObtenida : 0;

  const prefixMap: Record<PipelineFamilyId, string> = {
    descremado: 'BCREM',
    frios: 'BFRIO',
    calientes: 'BCALI',
    yogurt: 'BYOGU',
    jocoque: 'BJOCO',
    mantequilla: 'BMANT'
  };

  const lote = generatePipelineLotCode(prefixMap[data.familia] || 'BASE', data.fecha, lots);
  const id = `pipe_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
  if (!rootLotId) {
    rootLotId = id;
    rootLote = lote;
  }

  const categoria = isCremaBranch ? 'All / Crema' : familyDef.nombre;
  const applicableCategories = Array.from(
    new Set(familyDef.subtipos.flatMap((s) => s.configCategories))
  );

  const newLot: PipelineLot = {
    id,
    lote,
    fase: 'base',
    familia: data.familia,
    familiaNombre: isCremaBranch ? 'Crema (desde Descremado)' : familyDef.nombre,
    categoria,
    applicableCategories,
    parentLotId: parentLot?.id,
    parentLote: parentLot?.lote,
    rootLotId,
    rootLote,
    ramaDescremado: data.ramaDescremado,
    fecha: data.fecha,
    fechaCaptura: new Date().toISOString(),
    operador: data.operador || 'Operador Planta',
    rancho,
    horaInicio: data.horaInicio,
    horaFin: data.horaFin,
    unidad: isCremaBranch ? 'kg' : familyDef.unidadBase,
    cantidadInicial: cantidadObtenida,
    saldoDisponible: cantidadObtenida,
    lecheEnteraLitros: lecheEnteraLitros || undefined,
    sueroObtenido: Number(data.sueroObtenido) || 0,
    merma: Number(data.merma) || 0,
    acidezNota: data.acidezNota || '',
    costoTotal,
    costoUnitario,
    ajusteCrema,
    loteCremaAsociado,
    registrosInsumos,
    estatus: 'en_reposo',
    notas: data.notas || ''
  };

  lots.unshift(newLot);
  savePipelineLots(lots);

  // Reflejar en production_store.json para KPIs, Pronóstico e Inventario de Insumos (sin duplicar)
  const prods = loadLocalProduction();
  const prodBatch: ProductionBatch = {
    id: newLot.id,
    fechaProduccion: newLot.fecha,
    fechaCaptura: newLot.fechaCaptura.slice(0, 10),
    categoria: newLot.categoria,
    applicableCategories: newLot.applicableCategories,
    lote: newLot.lote,
    kgTotal: cantidadObtenida,
    costoTotal,
    costoPorKg: costoUnitario,
    ajusteCrema,
    loteCremaAsociado,
    registrosInsumos,
    rancho,
    lecheLitros: lecheEnteraLitros || Number(data.cantidadConsumidaPadre) || 0,
    sueroObtenido: newLot.sueroObtenido
  };
  prods.unshift(prodBatch);
  saveLocalProduction(prods);

  appendSheetRow('Producción', [[
    newLot.fecha,
    newLot.fechaCaptura.slice(0, 10),
    newLot.categoria,
    newLot.lote,
    cantidadObtenida,
    Number(costoTotal.toFixed(2)),
    Number(costoUnitario.toFixed(4)),
    ajusteCrema > 0 ? Number(ajusteCrema.toFixed(2)) : '',
    `Base ${newLot.familiaNombre} | Rancho: ${rancho}${parentLot ? ` | Padre: ${parentLot.lote}` : ''}`
  ]]).catch(() => {});

  return {
    success: true,
    message: `✅ Lote Base ${lote} registrado (${cantidadObtenida} ${newLot.unidad} · $${costoUnitario.toFixed(2)}/${newLot.unidad}). Listo para Especialización.`,
    lot: newLot
  };
}

// =========================================================================
// FASE ESPECIALIZACIÓN (Diferenciación por Tipo de Queso / Sabor + Desuerado 0–3 días)
// =========================================================================
export async function createPipelineEspecializacion(data: {
  parentLotId: string;
  fecha: string;
  subtipoId: string;
  saborVariante?: string; // ej. "Jalapeño y Habanero", "Fresa", "Natural", "Chipotle"
  operador?: string;
  cantidadAsignada: number; // Kg o Litros tomados del lote Base
  kgObtenidosInicial?: number; // Si difiere de cantidadAsignada (ej. al agregar mermelada o desuerado inicial)
  insumosAdicionales?: { nombre: string; cantidad: number }[];
  notas?: string;
}): Promise<{ success: boolean; message: string; lot?: PipelineLot }> {
  const lots = loadPipelineLots();
  const parentLot = lots.find((l) => l.id === data.parentLotId || l.lote === data.parentLotId);
  if (!parentLot) {
    return { success: false, message: 'No se encontró el lote Base seleccionado.' };
  }

  const familyDef = PIPELINE_FAMILIES.find((f) => f.id === parentLot.familia);
  const subtipoDef = familyDef?.subtipos.find((s) => s.id === data.subtipoId) ||
    PIPELINE_FAMILIES.flatMap((f) => f.subtipos).find((s) => s.id === data.subtipoId);

  if (!subtipoDef) {
    return { success: false, message: `Tipo / especialidad no reconocida: ${data.subtipoId}` };
  }

  const cantidadAsignada = Number(data.cantidadAsignada) || 0;
  if (cantidadAsignada <= 0) {
    return { success: false, message: 'Indica la cantidad a asignar desde el lote Base.' };
  }

  // Costo heredado proporcional del lote Base
  const costoBaseHeredado = cantidadAsignada * (parentLot.costoUnitario || 0);
  const mapaCostos = getIngredientCostMap();
  const registrosInsumos: PipelineInsumoRecord[] = [];
  let costoAdicionales = 0;

  for (const ins of (data.insumosAdicionales || [])) {
    const nombre = (ins.nombre || '').trim();
    const cant = Number(ins.cantidad) || 0;
    if (!nombre || cant <= 0) continue;
    const cu = lookupCost(mapaCostos, nombre);
    const ct = cant * cu;
    costoAdicionales += ct;
    registrosInsumos.push({ nombre, cantidad: cant, costoUnitario: cu, costoTotal: ct });
  }

  const costoTotal = costoBaseHeredado + costoAdicionales;
  const cantidadFinal = Number(data.kgObtenidosInicial) > 0 ? Number(data.kgObtenidosInicial) : cantidadAsignada;
  const costoUnitario = cantidadFinal > 0 ? costoTotal / cantidadFinal : 0;

  // Descontar saldo del lote Base padre
  parentLot.saldoDisponible = Math.max(0, Number((parentLot.saldoDisponible - cantidadAsignada).toFixed(2)));
  if (parentLot.saldoDisponible <= 0.5) {
    parentLot.estatus = 'agotado';
  }

  const prefix = subtipoDef.nombre.replace(/[^a-zA-Z0-9]/g, '').slice(0, 4).toUpperCase();
  const lote = generatePipelineLotCode(`E${prefix}`, data.fecha, lots);
  const id = `pipe_${Date.now()}_${Math.floor(Math.random() * 1000)}`;

  const primaryCategory = subtipoDef.configCategories[0] || parentLot.categoria;

  const newLot: PipelineLot = {
    id,
    lote,
    fase: 'especializacion',
    familia: parentLot.familia,
    familiaNombre: parentLot.familiaNombre,
    subtipo: subtipoDef.id,
    subtipoNombre: subtipoDef.nombre,
    saborVariante: (data.saborVariante || '').trim(),
    categoria: primaryCategory,
    applicableCategories: subtipoDef.configCategories,
    parentLotId: parentLot.id,
    parentLote: parentLot.lote,
    rootLotId: parentLot.rootLotId,
    rootLote: parentLot.rootLote,
    fecha: data.fecha,
    fechaCaptura: new Date().toISOString(),
    operador: data.operador || 'Operador Planta',
    rancho: parentLot.rancho,
    unidad: parentLot.unidad,
    cantidadInicial: cantidadFinal,
    saldoDisponible: cantidadFinal,
    kgAntesDesuerado: cantidadFinal,
    costoTotal,
    costoUnitario,
    ajusteCrema: 0,
    loteCremaAsociado: parentLot.loteCremaAsociado,
    registrosInsumos,
    estatus: 'en_reposo',
    notas: data.notas || ''
  };

  lots.unshift(newLot);
  savePipelineLots(lots);

  // Si agregó insumos específicos en Especialización (ej. mermeladas, chile, jalapeño), registrar en production_store para descuento automático en Inventario de Insumos
  if (registrosInsumos.length > 0) {
    const prods = loadLocalProduction();
    prods.unshift({
      id: newLot.id,
      fechaProduccion: newLot.fecha,
      fechaCaptura: newLot.fechaCaptura.slice(0, 10),
      categoria: newLot.categoria,
      applicableCategories: newLot.applicableCategories,
      lote: newLot.lote,
      kgTotal: cantidadFinal,
      costoTotal,
      costoPorKg: costoUnitario,
      ajusteCrema: 0,
      registrosInsumos,
      rancho: newLot.rancho
    });
    saveLocalProduction(prods);
  }

  return {
    success: true,
    message: `✅ Sub-lote ${lote} (${subtipoDef.nombre}${newLot.saborVariante ? ' · ' + newLot.saborVariante : ''}) creado con ${cantidadFinal} ${newLot.unidad}. Listo para reposo/desuerado o Empaque.`,
    lot: newLot
  };
}

// =========================================================================
// ACTUALIZAR PESO POST-DESUERADO (tras 1–3 días de reposo antes de empacar)
// =========================================================================
export function updatePipelineDesuerado(data: {
  lotId: string;
  kgPostDesuerado: number;
  notas?: string;
}): { success: boolean; message: string; lot?: PipelineLot } {
  const lots = loadPipelineLots();
  const lot = lots.find((l) => l.id === data.lotId || l.lote === data.lotId);
  if (!lot) return { success: false, message: 'Lote no encontrado.' };

  const newKg = Number(data.kgPostDesuerado) || 0;
  if (newKg <= 0) return { success: false, message: 'El peso post-desuerado debe ser mayor a 0.' };

  const yaEmpacado = Math.max(0, lot.cantidadInicial - lot.saldoDisponible);
  lot.kgAntesDesuerado = lot.kgAntesDesuerado || lot.cantidadInicial;
  lot.kgPostDesuerado = newKg;
  lot.fechaDesuerado = new Date().toISOString().slice(0, 10);
  lot.cantidadInicial = newKg;
  lot.saldoDisponible = Math.max(0, Number((newKg - yaEmpacado).toFixed(2)));
  lot.merma = Number(Math.max(0, (lot.kgAntesDesuerado || newKg) - newKg).toFixed(2));
  lot.costoUnitario = newKg > 0 ? lot.costoTotal / newKg : lot.costoUnitario;
  if (data.notas) lot.notas = [lot.notas, `Desuerado: ${data.notas}`].filter(Boolean).join(' | ');

  savePipelineLots(lots);
  return {
    success: true,
    message: `✅ Peso post-desuerado actualizado en ${lot.lote}: ${newKg} ${lot.unidad} (Costo real ajustado: $${lot.costoUnitario.toFixed(2)}/${lot.unidad}).`,
    lot
  };
}

// =========================================================================
// FASE FINAL: EMPAQUE + CARGA AUTOMÁTICA DE INVENTARIO Y COSTO PROMEDIO A ODOO (WH/Stock)
// =========================================================================
export async function createPipelineEmpaque(data: {
  parentLotId: string;
  fechaEmpaque: string;
  operador?: string;
  productos: {
    producto: string;
    odooId?: number;
    display: string;
    peso: number;
    piezas: number;
    adicionales?: string[];
    empaques?: string[];
    etiqueta?: string;
  }[];
  adicionalesKg?: Record<string, number>;
  autoSyncOdoo?: boolean;
  dryRunOdoo?: boolean;
  notas?: string;
}): Promise<{
  success: boolean;
  message: string;
  aprovechamiento: number;
  lot?: PipelineLot;
  odooSync?: OdooBatchSyncResult;
}> {
  const lots = loadPipelineLots();
  const parentLot = lots.find((l) => l.id === data.parentLotId || l.lote === data.parentLotId);
  if (!parentLot) {
    return { success: false, message: 'No se encontró el lote origen para empacar.', aprovechamiento: 0 };
  }

  const validProds = (data.productos || []).filter((p) => Number(p.piezas) > 0);
  if (validProds.length === 0) {
    return { success: false, message: 'Captura al menos un producto con piezas > 0.', aprovechamiento: 0 };
  }

  const mapaCostos = getIngredientCostMap();
  const adicionalesKg = data.adicionalesKg || {};

  // 1. Prorrateo exacto de adicionales (fórmula 100% idéntica a createPackagingBatch)
  const totalKgPorAdicional: Record<string, number> = {};
  validProds.forEach((p) => {
    const pKg = (Number(p.peso) || 0) * (Number(p.piezas) || 0);
    (p.adicionales || []).forEach((adName) => {
      if (!adName) return;
      totalKgPorAdicional[adName] = (totalKgPorAdicional[adName] || 0) + pKg;
    });
  });

  // 2. Costeo exacto por presentación (fórmula 100% idéntica a createPackagingBatch)
  let kgCapturados = 0;
  let piezasTotales = 0;
  const items: PackagingItem[] = validProds.map((p) => {
    const piezas = Number(p.piezas) || 0;
    const peso = Number(p.peso) || 0;
    const kg = piezas * peso;
    kgCapturados += kg;
    piezasTotales += piezas;

    const costoBase = kg * (parentLot.costoUnitario || 0);

    let costoEmpaque = 0;
    (p.empaques || []).forEach((empName) => {
      costoEmpaque += lookupCost(mapaCostos, empName) * piezas;
    });

    const costoEtiqueta = lookupCost(mapaCostos, p.etiqueta || '') * piezas;

    let costoAdicional = 0;
    (p.adicionales || []).forEach((adName) => {
      const kgTotalAd = Number(adicionalesKg[adName]) || 0;
      const costoKgAd = lookupCost(mapaCostos, adName);
      const kgGrupo = totalKgPorAdicional[adName] || 0;
      if (kgGrupo > 0) {
        const proporcion = kg / kgGrupo;
        costoAdicional += kgTotalAd * proporcion * costoKgAd;
      }
    });

    const costoTotal = costoBase + costoEmpaque + costoEtiqueta + costoAdicional;
    const costoPieza = piezas > 0 ? costoTotal / piezas : 0;
    const aprovechamientoLinea = parentLot.cantidadInicial > 0 ? (kg / parentLot.cantidadInicial) * 100 : 0;

    return {
      producto: p.producto,
      display: p.display || p.producto,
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

  const aprovechamientoTotal = parentLot.cantidadInicial > 0 ? (kgCapturados / parentLot.cantidadInicial) * 100 : 0;
  const costoTotalEmpaque = items.reduce((s, it) => s + it.costoTotal, 0);

  // Descontar saldo del lote padre
  parentLot.saldoDisponible = Math.max(0, Number((parentLot.saldoDisponible - kgCapturados).toFixed(2)));
  if (parentLot.saldoDisponible <= 0.5) {
    parentLot.estatus = 'agotado';
  }

  const prefix = (parentLot.subtipoNombre || parentLot.familiaNombre || 'EMP').replace(/[^a-zA-Z0-9]/g, '').slice(0, 4).toUpperCase();
  const loteFinal = generatePipelineLotCode(`EMP${prefix}`, data.fechaEmpaque, lots);
  const id = `pipe_${Date.now()}_${Math.floor(Math.random() * 1000)}`;

  // Cadena completa de trazabilidad para el campo `origin` de Odoo
  const traceParts = [
    `Lote ${loteFinal}`,
    `Esp: ${parentLot.lote}`,
    parentLot.parentLote ? `Base: ${parentLot.parentLote}` : null,
    parentLot.rootLote && parentLot.rootLote !== parentLot.parentLote && parentLot.rootLote !== parentLot.lote
      ? `Origen: ${parentLot.rootLote}`
      : null,
    `Rancho: ${parentLot.rancho}`
  ].filter(Boolean);
  const traceOrigin = traceParts.join(' | ');

  // 3. Carga automática a Odoo (WH/Stock + costo promedio ponderado real)
  let odooSync: OdooBatchSyncResult | undefined;
  let odooSynced = false;
  let odooMoveIds: number[] = [];
  let odooSyncError = '';

  const shouldSyncOdoo = data.autoSyncOdoo !== false;
  if (shouldSyncOdoo) {
    try {
      odooSync = await syncPackagingToOdooWH({
        loteFinal,
        traceOrigin,
        dryRun: Boolean(data.dryRunOdoo),
        items: items.map((it, idx) => ({
          producto: it.producto,
          odooId: validProds[idx]?.odooId,
          piezas: it.piezas,
          kg: it.kg,
          costoPieza: it.costoPieza,
          costoTotal: it.costoTotal
        }))
      });
      odooSynced = !data.dryRunOdoo && odooSync.success;
      odooMoveIds = odooSync.moveIds || [];
      if (!odooSync.success && odooSync.failedCount > 0) {
        odooSyncError = odooSync.summary;
      }
    } catch (syncErr: any) {
      odooSyncError = syncErr?.message || 'Error conectando con Odoo';
    }
  }

  const newEmpLot: PipelineLot = {
    id,
    lote: loteFinal,
    fase: 'empaque',
    familia: parentLot.familia,
    familiaNombre: parentLot.familiaNombre,
    subtipo: parentLot.subtipo,
    subtipoNombre: parentLot.subtipoNombre,
    saborVariante: parentLot.saborVariante,
    categoria: parentLot.categoria,
    applicableCategories: parentLot.applicableCategories,
    parentLotId: parentLot.id,
    parentLote: parentLot.lote,
    rootLotId: parentLot.rootLotId,
    rootLote: parentLot.rootLote,
    fecha: data.fechaEmpaque,
    fechaCaptura: new Date().toISOString(),
    operador: data.operador || 'Operador Planta',
    rancho: parentLot.rancho,
    unidad: parentLot.unidad,
    cantidadInicial: kgCapturados,
    saldoDisponible: 0,
    costoTotal: costoTotalEmpaque,
    costoUnitario: kgCapturados > 0 ? costoTotalEmpaque / kgCapturados : 0,
    ajusteCrema: 0,
    registrosInsumos: [],
    itemsEmpaque: items,
    adicionalesKg,
    aprovechamientoTotal,
    piezasTotales,
    odooSynced,
    odooMoveIds,
    odooSyncResult: odooSync,
    odooSyncError: odooSyncError || undefined,
    estatus: 'empacado',
    notas: data.notas || ''
  };

  lots.unshift(newEmpLot);
  savePipelineLots(lots);

  // 4. Retrocompatibilidad 100%: guardar también en packaging_store.json (para KPIs, Pronóstico e Inventario de Insumos) y hoja Empaque
  const packs = loadLocalPackaging();
  const legacyPack: PackagingBatch = {
    id: newEmpLot.id,
    fechaProduccion: parentLot.fecha,
    fechaEmpaque: data.fechaEmpaque,
    fechaCaptura: newEmpLot.fechaCaptura.slice(0, 10),
    categoria: newEmpLot.categoria,
    lote: loteFinal,
    loteKgTotal: parentLot.cantidadInicial,
    kgCapturados,
    aprovechamientoTotal,
    items,
    adicionalesKg,
    rancho: parentLot.rancho
  };
  packs.unshift(legacyPack);
  saveLocalPackaging(packs);

  const rowsForSheet = items.map((item) => [
    parentLot.fecha,
    data.fechaEmpaque,
    newEmpLot.fechaCaptura.slice(0, 10),
    newEmpLot.categoria,
    loteFinal,
    item.producto,
    item.peso,
    item.piezas,
    item.kg,
    Number((parentLot.costoUnitario || 0).toFixed(4)),
    Number(item.costoBase.toFixed(2)),
    Number(item.costoAdicional.toFixed(2)),
    Number(item.costoEmpaque.toFixed(2)),
    Number(item.costoEtiqueta.toFixed(2)),
    Number(item.costoTotal.toFixed(2)),
    Number(item.costoPieza.toFixed(2)),
    parentLot.cantidadInicial,
    item.kg,
    `${item.aprovechamientoLinea.toFixed(2)}%`,
    `${aprovechamientoTotal.toFixed(2)}%`,
    traceOrigin
  ]);
  appendSheetRow('Empaque', rowsForSheet).catch(() => {});

  const msg = odooSynced
    ? `✅ Empaque ${loteFinal} guardado (${piezasTotales} pz / ${kgCapturados.toFixed(2)} kg) y cargado automáticamente a Odoo WH/Stock con costo promedio actualizado.`
    : `✅ Empaque ${loteFinal} guardado (${piezasTotales} pz / ${kgCapturados.toFixed(2)} kg). ${odooSync?.summary || (odooSyncError ? 'Odoo pendiente: ' + odooSyncError : '')}`;

  return {
    success: true,
    message: msg,
    aprovechamiento: aprovechamientoTotal,
    lot: newEmpLot,
    odooSync
  };
}

// =========================================================================
// REINTENTAR CARGA A ODOO DE UN LOTE EMPACADO (idempotente, anti-duplicado)
// =========================================================================
export async function retryPipelineOdooSync(lotId: string): Promise<{
  success: boolean;
  message: string;
  lot?: PipelineLot;
  odooSync?: OdooBatchSyncResult;
}> {
  const lots = loadPipelineLots();
  const lot = lots.find((l) => l.id === lotId || l.lote === lotId);
  if (!lot || lot.fase !== 'empaque') {
    return { success: false, message: 'Lote de empaque no encontrado.' };
  }
  if (lot.odooSynced && lot.odooMoveIds && lot.odooMoveIds.length > 0) {
    return { success: true, message: `El lote ${lot.lote} ya fue cargado previamente a Odoo WH/Stock (Movimientos: ${lot.odooMoveIds.join(', ')}).`, lot };
  }

  const traceOrigin = `Lote ${lot.lote} | Esp: ${lot.parentLote || '-'} | Origen: ${lot.rootLote} | Rancho: ${lot.rancho}`;
  const odooSync = await syncPackagingToOdooWH({
    loteFinal: lot.lote,
    traceOrigin,
    items: (lot.itemsEmpaque || []).map((it) => ({
      producto: it.producto,
      piezas: it.piezas,
      kg: it.kg,
      costoPieza: it.costoPieza,
      costoTotal: it.costoTotal
    }))
  });

  lot.odooSynced = odooSync.success;
  lot.odooMoveIds = odooSync.moveIds;
  lot.odooSyncResult = odooSync;
  lot.odooSyncError = odooSync.success ? undefined : odooSync.summary;
  savePipelineLots(lots);

  return {
    success: odooSync.success,
    message: odooSync.summary,
    lot,
    odooSync
  };
}

// =========================================================================
// CONSULTA DE TABLERO VIVO + ÁRBOL DE TRAZABILIDAD BIDIRECCIONAL
// =========================================================================
export function getPipelineState() {
  const lots = loadPipelineLots().map((l) => ({
    ...l,
    diasReposo: computeDaysSince(l.fecha)
  }));

  const descremadosAbiertos = lots.filter(
    (l) => l.fase === 'descremado' && ((l.saldoLecheDescremadaLts || 0) > 0.5 || (l.saldoCremaNaturalKg || 0) > 0.5)
  );
  const basesAbiertas = lots.filter((l) => l.fase === 'base' && l.saldoDisponible > 0.5);
  const especializacionesAbiertas = lots.filter((l) => l.fase === 'especializacion' && l.saldoDisponible > 0.5);
  const empaquesRecientes = lots.filter((l) => l.fase === 'empaque').slice(0, 60);

  return {
    families: PIPELINE_FAMILIES,
    counts: {
      descremado: descremadosAbiertos.length,
      base: basesAbiertas.length,
      especializacion: especializacionesAbiertas.length,
      empaque: empaquesRecientes.length,
      pendientesOdoo: empaquesRecientes.filter((e) => !e.odooSynced).length
    },
    descremadosAbiertos,
    basesAbiertas,
    especializacionesAbiertas,
    empaquesRecientes,
    allLots: lots
  };
}

export function getTraceabilityChain(query: string) {
  const lots = loadPipelineLots();
  const q = (query || '').trim().toLowerCase();
  if (!q) return [];

  // Encontrar todos los lotes que coincidan por código, rancho, subtipo, sabor o SKU empacado
  const matched = lots.filter((l) => {
    if (l.lote.toLowerCase().includes(q)) return true;
    if ((l.rancho || '').toLowerCase().includes(q)) return true;
    if ((l.subtipoNombre || '').toLowerCase().includes(q)) return true;
    if ((l.saborVariante || '').toLowerCase().includes(q)) return true;
    if ((l.familiaNombre || '').toLowerCase().includes(q)) return true;
    if ((l.itemsEmpaque || []).some((it) => it.producto.toLowerCase().includes(q))) return true;
    return false;
  });

  // Agrupar por rootLotId para reconstruir árboles completos Padre -> Hijo -> Empaque
  const rootIds = Array.from(new Set(matched.map((m) => m.rootLotId)));
  return rootIds.slice(0, 25).map((rootId) => {
    const familyLots = lots.filter((l) => l.rootLotId === rootId);
    const rootLot = familyLots.find((l) => l.id === rootId) || familyLots[familyLots.length - 1];
    return {
      rootLot,
      descremado: familyLots.filter((l) => l.fase === 'descremado'),
      bases: familyLots.filter((l) => l.fase === 'base'),
      especializaciones: familyLots.filter((l) => l.fase === 'especializacion'),
      empaques: familyLots.filter((l) => l.fase === 'empaque')
    };
  });
}

export function deletePipelineLot(lotId: string): { success: boolean; message: string } {
  const lots = loadPipelineLots();
  const target = lots.find((l) => l.id === lotId);
  if (!target) return { success: false, message: 'Lote no encontrado.' };

  const hasChildren = lots.some((l) => l.parentLotId === lotId);
  if (hasChildren) {
    return { success: false, message: 'No se puede eliminar este lote porque ya tiene sub-lotes o empaques hijos derivados.' };
  }

  // Reintegrar saldo al lote padre si existía
  if (target.parentLotId) {
    const parent = lots.find((l) => l.id === target.parentLotId);
    if (parent) {
      if (parent.fase === 'descremado') {
        if (target.ramaDescremado === 'crema') {
          parent.saldoCremaNaturalKg = Number(((parent.saldoCremaNaturalKg || 0) + target.cantidadInicial).toFixed(2));
        } else {
          parent.saldoLecheDescremadaLts = Number(((parent.saldoLecheDescremadaLts || 0) + target.cantidadInicial).toFixed(2));
        }
        parent.saldoDisponible = Number(((parent.saldoLecheDescremadaLts || 0) + (parent.saldoCremaNaturalKg || 0)).toFixed(2));
      } else {
        parent.saldoDisponible = Number((parent.saldoDisponible + target.cantidadInicial).toFixed(2));
      }
      if (parent.saldoDisponible > 0.5) {
        parent.estatus = parent.fase === 'descremado' ? 'abierto' : 'en_reposo';
      }
    }
  }

  const remaining = lots.filter((l) => l.id !== lotId);
  savePipelineLots(remaining);
  return { success: true, message: `Lote ${target.lote} eliminado y saldo restaurado al lote padre.` };
}
