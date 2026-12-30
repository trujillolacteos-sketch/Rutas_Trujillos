import fs from 'fs';
import {
  getProductionConfig,
  loadLocalProduction,
  saveLocalProduction,
  loadLocalPackaging,
  saveLocalPackaging,
  isLecheLaEstrellaPurchase,
  generateLecheLaEstrellaLot,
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
  syncProductionConsumptionToOdooWH,
  OdooBatchSyncResult
} from './odooInventorySyncService.ts';
import { getGoogleAccessToken } from './googleCredentials.ts';

const PIPELINE_STORE_FILE = 'production_pipeline_store.json';
const NEW_SPREADSHEET_ID = process.env.NEW_SPREADSHEET_ID || '1Qh14NXamdskjHWPQj2VaijhwBGPSvSaPl2d76fEvElE';

export type PipelinePhase = 'recepcion_leche' | 'descremado' | 'base' | 'especializacion' | 'empaque';
export type PipelineFamilyId =
  | 'recepcion_leche'
  | 'descremado'
  | 'calientes'
  | 'frios'
  | 'fundidos'
  | 'jocoque'
  | 'crema'
  | 'mantequilla'
  | 'yogurt';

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
  formatoCodigo?: string;
  fases: number;
  descripcion: string;
  unidadBase: 'kg' | 'lt';
  subtipos: SubtypeDefinition[];
  requiereDescremadoOpcional?: boolean;
  insumosSugeridos?: { nombre: string; origenDefault?: string }[];
}

/**
 * Catálogo oficial alineado 100% con los formatos físicos LT-PRO-01..08 y LT-EMP-01..03:
 * - Fase 0: Recepción de Leche Cruda / Termo (LT-REC-03) — sin duplicar gastos al usar leche del Termo al día siguiente
 * - Fase 1: Descremado y Pasteurizado (LT-PRO-01) -> Leche Descremada (para Fundidos/Mozzarella) + Crema Natural (para Crema/Mantequilla)
 * - 7 Líneas de Producción:
 *   1. Calientes (LT-PRO-03 / LT-EMP-01): Cheddar, Manchego, Chihuahua
 *   2. Fríos (LT-PRO-05 / LT-EMP-02): Panela, Fresco, Ranchero, Adobera
 *   3. Fundidos (LT-PRO-06 / LT-EMP-03): Oaxaca, Mozzarella, Asadero, Pizzero
 *   4. Jocoques (LT-PRO-07): Líquido, Seco Natural, Seco Saborizado
 *   5. Crema (LT-PRO-02): Crema Natural, Crema Bolsa
 *   6. Mantequilla (LT-PRO-08): Con Sal, Sin Sal
 *   7. Yogurt (LT-PRO-04): 19 sabores + Natural
 */
export const PIPELINE_FAMILIES: FamilyDefinition[] = [
  {
    id: 'calientes',
    nombre: 'Quesos Calientes',
    formatoCodigo: 'LT-PRO-03',
    fases: 3,
    descripcion: 'Pastas calientes: Cheddar, Manchego y Chihuahua (formato LT-PRO-03 / empaque LT-EMP-01).',
    unidadBase: 'kg',
    insumosSugeridos: [
      { nombre: 'Cloruro de Calcio', origenDefault: 'TASSA' },
      { nombre: 'Cuajo', origenDefault: 'TASSA' },
      { nombre: 'CULTIVO MOT096FE', origenDefault: 'RAFF' },
      { nombre: 'CULTIVO MOTCO92EE', origenDefault: 'RAFF' },
      { nombre: 'CULTIVO MS064CP', origenDefault: 'RAFF' },
      { nombre: 'CULTIVO BGP93', origenDefault: 'RAFF' },
      { nombre: 'Sal Refinada', origenDefault: 'TASSA' },
      { nombre: 'Natamicina', origenDefault: 'TASSA' }
    ],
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
        id: 'manchego',
        nombre: 'Manchego',
        configCategories: ['All / Quesos / Manchego'],
        skuKeywords: ['manchego'],
        desueradoDiasSugerido: 2
      },
      {
        id: 'chihuahua',
        nombre: 'Chihuahua',
        configCategories: ['All / Quesos / Chihuahua'],
        skuKeywords: ['chihuahua'],
        desueradoDiasSugerido: 2
      }
    ]
  },
  {
    id: 'frios',
    nombre: 'Quesos Fríos',
    formatoCodigo: 'LT-PRO-05',
    fases: 3,
    descripcion: 'Quesos frescos y prensados en frío: Panela, Fresco, Ranchero y Adoberas (LT-PRO-05 / LT-EMP-02).',
    unidadBase: 'kg',
    insumosSugeridos: [
      { nombre: 'Cloruro de Calcio', origenDefault: 'TASSA' },
      { nombre: 'Cuajo', origenDefault: 'TASSA' },
      { nombre: 'Sal Refinada', origenDefault: 'TASSA' },
      { nombre: 'Dióxido', origenDefault: 'TASSA' },
      { nombre: 'Natamicina', origenDefault: 'TASSA' },
      { nombre: 'Benzoato', origenDefault: 'TASSA' },
      { nombre: 'Sorbato', origenDefault: 'TASSA' },
      { nombre: 'Nitrato', origenDefault: 'TASSA' }
    ],
    subtipos: [
      {
        id: 'panela',
        nombre: 'Panela',
        configCategories: ['All / Quesos / Panela'],
        skuKeywords: ['panela'],
        desueradoDiasSugerido: 1
      },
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
      }
    ]
  },
  {
    id: 'fundidos',
    nombre: 'Quesos Fundidos',
    formatoCodigo: 'LT-PRO-06',
    fases: 3,
    descripcion: 'Pasta hilada y fundidos: Oaxaca, Mozzarella, Asadero y Pizzero. Puede iniciar desde Descremado (LT-PRO-06 / LT-EMP-03).',
    unidadBase: 'kg',
    requiereDescremadoOpcional: true,
    insumosSugeridos: [
      { nombre: 'Leche en Polvo', origenDefault: 'SEJUMA / TAASA' },
      { nombre: 'Sabino', origenDefault: 'Proveedor grasa' },
      { nombre: 'Cloruro de Calcio', origenDefault: 'TASSA' },
      { nombre: 'Cuajo', origenDefault: 'TASSA' },
      { nombre: 'Ácido Cítrico', origenDefault: 'TASSA' },
      { nombre: 'Citrato', origenDefault: 'TASSA' },
      { nombre: 'Sal Refinada', origenDefault: 'TASSA' },
      { nombre: 'Dióxido', origenDefault: 'TASSA' },
      { nombre: 'Sorbato', origenDefault: 'TASSA' },
      { nombre: 'Benzoato', origenDefault: 'TASSA' },
      { nombre: 'Natamicina', origenDefault: 'TASSA' }
    ],
    subtipos: [
      {
        id: 'oaxaca',
        nombre: 'Oaxaca',
        configCategories: ['All / Quesos / Oaxaca'],
        skuKeywords: ['oaxaca'],
        desueradoDiasSugerido: 1
      },
      {
        id: 'mozzarella',
        nombre: 'Mozzarella',
        configCategories: ['All / Quesos / Mozzarella'],
        skuKeywords: ['mozzarella'],
        desueradoDiasSugerido: 1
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
        id: 'pizzero',
        nombre: 'Pizzero',
        configCategories: ['All/Pizzero', 'Pizzero'],
        skuKeywords: ['pizzero'],
        desueradoDiasSugerido: 2
      }
    ]
  },
  {
    id: 'jocoque',
    nombre: 'Jocoques',
    formatoCodigo: 'LT-PRO-07',
    fases: 3,
    descripcion: 'Base fermentada → Jocoque Líquido, Seco Natural y Seco Saborizado (LT-PRO-07).',
    unidadBase: 'kg',
    insumosSugeridos: [
      { nombre: 'Leche en Polvo', origenDefault: 'SEJUMA / TAASA' },
      { nombre: 'CULTIVO LRB DE 5D', origenDefault: 'RAFF' },
      { nombre: 'CULTIVO MOS062E', origenDefault: 'RAFF' },
      { nombre: 'CULTIVO MWO32N', origenDefault: 'RAFF' },
      { nombre: 'Sal Refinada', origenDefault: 'TASSA' },
      { nombre: 'Antiespumante MAL C 5003', origenDefault: 'RAFF' },
      { nombre: 'Sorbato', origenDefault: 'TASSA' },
      { nombre: 'Natamicina', origenDefault: 'TASSA' }
    ],
    subtipos: [
      {
        id: 'jocoque_liquido',
        nombre: 'Jocoque Líquido Natural',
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
        nombre: 'Jocoque Seco Saborizado (Chipotle / Habanero / Cebollín / Hierbas)',
        configCategories: ['Jocoque', 'All / Jocoque / Jocoque medio', 'All / Jocoque / Jocoque cuarto'],
        skuKeywords: ['jocoque'],
        desueradoDiasSugerido: 2,
        permiteSabores: true
      }
    ]
  },
  {
    id: 'crema',
    nombre: 'Crema',
    formatoCodigo: 'LT-PRO-02',
    fases: 3,
    descripcion: 'Crema Bolsa (40/60), Crema Natural (80/20) y Crema Especial a partir de botes/baches (~80 kg) del Lote Crema Natural (Padre) de Descremado (LT-PRO-01). Sin sorbato; agua purificada opcional.',
    unidadBase: 'kg',
    requiereDescremadoOpcional: true,
    insumosSugeridos: [
      { nombre: 'Sabino', origenDefault: 'Proveedor grasa' },
      { nombre: 'Dióxido', origenDefault: 'TASSA' },
      { nombre: 'Agua purificada', origenDefault: 'Planta / Filtro (opc.)' }
    ],
    subtipos: [
      {
        id: 'crema_bolsa',
        nombre: 'Crema Bolsa (40/60)',
        configCategories: ['All / Crema', 'Crema bolsa'],
        skuKeywords: ['crema bolsa']
      },
      {
        id: 'crema_natural',
        nombre: 'Crema Natural (80/20)',
        configCategories: ['All / Crema', 'Crema Natural'],
        skuKeywords: ['crema natural']
      },
      {
        id: 'crema_especial',
        nombre: 'Crema Especial (Pedido)',
        configCategories: ['All / Crema', 'Crema Natural', 'Crema bolsa'],
        skuKeywords: ['crema especial', 'crema pedido']
      }
    ]
  },
  {
    id: 'mantequilla',
    nombre: 'Mantequilla',
    formatoCodigo: 'LT-PRO-08',
    fases: 3,
    descripcion: 'Batido de crema natural (LT-PRO-01) → Mantequilla Con Sal y Sin Sal (LT-PRO-08).',
    unidadBase: 'kg',
    requiereDescremadoOpcional: true,
    insumosSugeridos: [
      { nombre: 'Color', origenDefault: 'General' },
      { nombre: 'Sal Refinada', origenDefault: 'TASSA' },
      { nombre: 'Sorbato', origenDefault: 'TASSA' }
    ],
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
  },
  {
    id: 'yogurt',
    nombre: 'Yogurt',
    formatoCodigo: 'LT-PRO-04',
    fases: 3,
    descripcion: '5 momentos (LT-PRO-04): Producción (60/73/78/44 °C · Homog. 73 °C a 1,800 RPM · Mix yogurt, Cultivo, Natamicina) → Fermentado (24 h c/2 h) → Refrigerar (4 °C) → Especializar (1ª merma) → Empacar (300 g, 500 g, 1 kg).',
    unidadBase: 'kg',
    insumosSugeridos: [
      { nombre: 'Leche en Polvo', origenDefault: 'SEJUMA / TAASA' },
      { nombre: 'Mix yogurt', origenDefault: 'Proveedor Mix' },
      { nombre: 'CULTIVO Y450B', origenDefault: 'RAFF' },
      { nombre: 'Natamicina', origenDefault: 'TASSA' }
    ],
    subtipos: [
      { id: 'yogurt_natural', nombre: 'Yogurt Natural', configCategories: ['All / Yogurt / Yogurt Litro', 'All / Yogurt / Yogurt medio', 'All / Yogurt / Yogurt trescientos'], skuKeywords: ['yogurt', 'natural'], permiteSabores: true },
      { id: 'yogurt_cereales', nombre: 'Yogurt Cereales', configCategories: ['All / Yogurt / Yogurt Litro', 'All / Yogurt / Yogurt medio', 'All / Yogurt / Yogurt trescientos'], skuKeywords: ['yogurt', 'cereales'], permiteSabores: true },
      { id: 'yogurt_durazno', nombre: 'Yogurt Durazno', configCategories: ['All / Yogurt / Yogurt Litro', 'All / Yogurt / Yogurt medio', 'All / Yogurt / Yogurt trescientos'], skuKeywords: ['yogurt', 'durazno'], permiteSabores: true },
      { id: 'yogurt_fresa', nombre: 'Yogurt Fresa', configCategories: ['All / Yogurt / Yogurt Litro', 'All / Yogurt / Yogurt medio', 'All / Yogurt / Yogurt trescientos'], skuKeywords: ['yogurt', 'fresa'], permiteSabores: true },
      { id: 'yogurt_frutos_rojos', nombre: 'Yogurt Frutos Rojos', configCategories: ['All / Yogurt / Yogurt Litro', 'All / Yogurt / Yogurt medio', 'All / Yogurt / Yogurt trescientos'], skuKeywords: ['yogurt', 'frutos rojos'], permiteSabores: true },
      { id: 'yogurt_mango', nombre: 'Yogurt Mango', configCategories: ['All / Yogurt / Yogurt Litro', 'All / Yogurt / Yogurt medio', 'All / Yogurt / Yogurt trescientos'], skuKeywords: ['yogurt', 'mango'], permiteSabores: true },
      { id: 'yogurt_mora_azul', nombre: 'Yogurt Mora Azul', configCategories: ['All / Yogurt / Yogurt Litro', 'All / Yogurt / Yogurt medio', 'All / Yogurt / Yogurt trescientos'], skuKeywords: ['yogurt', 'mora azul'], permiteSabores: true },
      { id: 'yogurt_nuez', nombre: 'Yogurt Nuez', configCategories: ['All / Yogurt / Yogurt Litro', 'All / Yogurt / Yogurt medio', 'All / Yogurt / Yogurt trescientos'], skuKeywords: ['yogurt', 'nuez'], permiteSabores: true },
      { id: 'yogurt_pina_coco', nombre: 'Yogurt Piña Coco', configCategories: ['All / Yogurt / Yogurt Litro', 'All / Yogurt / Yogurt medio', 'All / Yogurt / Yogurt trescientos'], skuKeywords: ['yogurt', 'pina', 'piña', 'coco'], permiteSabores: true },
      { id: 'yogurt_zarzamora', nombre: 'Yogurt Zarzamora', configCategories: ['All / Yogurt / Yogurt Litro', 'All / Yogurt / Yogurt medio', 'All / Yogurt / Yogurt trescientos'], skuKeywords: ['yogurt', 'zarzamora'], permiteSabores: true },
      { id: 'yogurt_otro_sabor', nombre: 'Yogurt Otro Sabor (Especial)', configCategories: ['All / Yogurt / Yogurt Litro', 'All / Yogurt / Yogurt medio', 'All / Yogurt / Yogurt trescientos'], skuKeywords: ['yogurt'], permiteSabores: true }
    ]
  },
  {
    id: 'descremado',
    nombre: 'Descremado y Pasteurizado',
    formatoCodigo: 'LT-PRO-01',
    fases: 4,
    descripcion: 'Leche entera (Recepción o Termo) → Leche Descremada (para Fundidos/Mozzarella) + Crema Natural (para Crema/Mantequilla).',
    unidadBase: 'lt',
    subtipos: [
      { id: 'crema_natural', nombre: 'Crema Natural', configCategories: ['All / Crema', 'Crema Natural'], skuKeywords: ['crema natural'] },
      { id: 'crema_bolsa', nombre: 'Crema Bolsa / Especial', configCategories: ['All / Crema', 'Crema bolsa'], skuKeywords: ['crema bolsa', 'crema especial'] },
      { id: 'mozzarella', nombre: 'Mozzarella (vía Fundidos)', configCategories: ['All / Quesos / Mozzarella'], skuKeywords: ['mozzarella'], desueradoDiasSugerido: 1 }
    ]
  }
];

export interface PipelineInsumoRecord {
  nombre: string;
  cantidad: number;
  costoUnitario: number;
  costoTotal: number;
  loteOrigen?: string;
  origen?: string;
}

export interface MilkPlatformTests {
  tempC?: number;
  alcohol72?: 'Negativo' | 'Positivo' | string;
  acidezD?: number;
  densidad?: number;
  grasaPct?: number;
  antibioticos?: 'Negativo' | 'Positivo' | string;
  dictamen?: 'Aceptado' | 'Rechazado' | string;
}

export interface YogurtFermentationReading {
  lapso: string; // '0 h', '2 h', ... '24 h'
  hora: string;
  tempC?: number;
  ph?: number;
  observacion?: string;
}

export interface YogurtProcessControl {
  // Momento 1: Producción
  horaRecepcion?: string;
  acidezD?: number;
  tempLlegadaC?: number;
  hora60C?: string;
  hora70C?: string; // llegada a 73 °C (post-mezcla / inicio homog.)
  tempHomogeneizacionC?: number; // objetivo 73 °C
  rpmHomogeneizacion?: number; // objetivo 1,800 RPM
  horaPasteurizacionInicio?: string; // 78 °C x 5 min
  horaPasteurizacionFin?: string;
  tempPasteurizacionC?: number;
  horaEnfriamiento44C?: string;
  tempInoculacionC?: number; // objetivo 44 °C
  // Momento 2: Fermentado (hasta 24 h, c/2 h)
  lecturasFermentado?: YogurtFermentationReading[];
  fechaHoraCortePh?: string;
  phCorteFinal?: number;
  // Momento 3: Refrigerar (≤ 4 °C)
  fechaHoraEntradaFrio?: string;
  fechaHora4C?: string;
  tempRefrigeracionC?: number;
}

export interface CheeseTempReading {
  toma: number; // 1..6
  fecha?: string; // YYYY-MM-DD
  hora?: string; // HH:mm
  tempC?: number;
  etapa?: string;
}

export interface HotCheeseProcessControl {
  acidezInicialD?: number;
  tempInicialC?: number;
  phInicial?: number;
  // Etapa 1: Producción
  produccionInicio?: string; // YYYY-MM-DDTHH:mm
  produccionFin?: string;
  phFinalTina?: number;
  // Etapa 2: Prensa
  prensaInicio?: string;
  prensaFin?: string;
  pesoSalidaPrensaKg?: number;
  // Etapa 3: Reposo
  reposoInicio?: string;
  reposoFin?: string;
  tempCamaraC?: number;
  pesoPostReposoKg?: number;
  // Monitoreo de 6 tomas de temperatura con fecha y hora
  tomasTemperatura?: CheeseTempReading[];
  // Etapa 4: Especialización / Maduración
  especializacionInicio?: string;
  especializacionFin?: string;
  procesoDiferenciador?: string;
}

export interface MeltedCheeseProcessControl {
  acidezInicialD?: number;
  phPuntoHilado?: number; // objetivo 5.1–5.3
  tempFundidoC?: number;
  // Registro constante de temperaturas durante el proceso (cuajado, cocción, hilado, enfriado)
  tomasTemperatura?: CheeseTempReading[];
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

  // Campos exclusivos de Fase 0 Recepción de Leche Cruda / Termo (LT-REC-03)
  destinoLeche?: 'termo' | 'pasteurizado' | 'directo_tina';
  termoNumero?: string;
  pruebasPlataforma?: MilkPlatformTests;

  // Campos exclusivos de Fase Descremado (2 saldos independientes)
  lecheEnteraLitros?: number;
  lecheDescremadaLitros?: number;
  saldoLecheDescremadaLts?: number;
  cremaNaturalKg?: number;
  saldoCremaNaturalKg?: number;
  termoInicial?: number;
  termoCierre?: number;
  termoLotId?: string;
  termoLote?: string;

  // Rendimientos, reposo y desuerado (1–3 días) + Control Yogurt 5 Momentos
  sueroObtenido?: number;
  merma?: number;
  mermaEspecializacionKg?: number;
  kgAntesDesuerado?: number;
  kgPostDesuerado?: number;
  fechaDesuerado?: string;
  acidezNota?: string;
  phAntes?: number;
  phDespues?: number;
  yogurtControl?: YogurtProcessControl;
  calientesControl?: HotCheeseProcessControl;
  fundidosControl?: MeltedCheeseProcessControl;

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

function validateInsumosLoteOrigen(
  insumos?: { nombre: string; cantidad: number; loteOrigen?: string; origen?: string }[]
): string | null {
  for (const ins of insumos || []) {
    const cant = Number(ins.cantidad) || 0;
    const nombre = (ins.nombre || '').trim();
    if (!nombre || cant <= 0) continue;
    const isAguaPurificada = nombre.toLowerCase().includes('agua purificada');
    if (!String(ins.loteOrigen || '').trim()) {
      if (isAguaPurificada) {
        ins.loteOrigen = 'FILTRO-PLANTA';
        continue;
      }
      return `Trazabilidad obligatoria: falta el "Lote de Origen" para el insumo "${nombre}".`;
    }
  }
  return null;
}

// =========================================================================
// FASE 0 (LT-REC-03): RECEPCIÓN DE LECHE CRUDA Y ALMACENAMIENTO EN TERMO
// IMPORTANTE: NO registra gasto en production_store.json ni Hoja Producción.
// El gasto de la leche se carga UNA SOLA VEZ al consumirse en Descremado o Base
// (sea el mismo día o al día siguiente desde el Termo), evitando duplicar gastos.
// =========================================================================
export async function createPipelineRecepcionLeche(data: {
  fecha: string;
  hora?: string;
  rancho?: string;
  operador?: string;
  loteOrigen?: string;
  litrosRecibidos: number;
  destino?: 'termo' | 'pasteurizado' | 'directo_tina';
  termoNumero?: string;
  pruebasPlataforma?: MilkPlatformTests;
  notas?: string;
}): Promise<{ success: boolean; message: string; lot?: PipelineLot }> {
  const litrosRecibidos = Number(data.litrosRecibidos) || 0;
  if (litrosRecibidos <= 0) {
    return { success: false, message: 'Captura los litros recibidos de leche cruda (> 0).' };
  }

  const dictamen = data.pruebasPlataforma?.dictamen || 'Aceptado';
  if (dictamen === 'Rechazado') {
    return {
      success: false,
      message: 'Leche rechazada en plataforma (no se ingresa a Termo ni a Producción). Registra la incidencia en LT-REC-03.'
    };
  }

  const lots = loadPipelineLots();
  const mapaCostos = getIngredientCostMap();
  const costoUnitarioLeche = lookupCost(mapaCostos, 'Leche entera') || lookupCost(mapaCostos, 'Leche pipa') || 0;

  const rancho = (data.rancho || 'Rancho La Estrella').trim() || 'Rancho La Estrella';
  const lote =
    (data.loteOrigen || '').trim() ||
    (isLecheLaEstrellaPurchase('Leche entera', rancho)
      ? generateLecheLaEstrellaLot(data.fecha, lots.map((l) => l.lote))
      : generatePipelineLotCode('LEC', data.fecha, lots));
  const id = `pipe_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
  const destino: 'termo' | 'pasteurizado' | 'directo_tina' = data.destino || 'termo';
  const termoNumero = (data.termoNumero || (destino === 'termo' ? 'Termo 1' : '')).trim();

  const newLot: PipelineLot = {
    id,
    lote,
    fase: 'recepcion_leche',
    familia: 'recepcion_leche',
    familiaNombre: 'Recepción Leche / Termo',
    subtipo: destino,
    subtipoNombre:
      destino === 'termo'
        ? `Almacenada en ${termoNumero || 'Termo'} (uso hoy o día sig.)`
        : destino === 'pasteurizado'
        ? 'Directo a Pasteurizado / Descremado'
        : 'Directo a Tina de Producción',
    categoria: 'Recepción Leche',
    applicableCategories: [],
    rootLotId: id,
    rootLote: lote,
    fecha: data.fecha,
    fechaCaptura: new Date().toISOString(),
    operador: data.operador || 'Operador Plataforma',
    rancho,
    horaInicio: data.hora || '',
    unidad: 'lt',
    cantidadInicial: litrosRecibidos,
    saldoDisponible: litrosRecibidos,
    lecheEnteraLitros: litrosRecibidos,
    destinoLeche: destino,
    termoNumero,
    pruebasPlataforma: {
      tempC: data.pruebasPlataforma?.tempC,
      alcohol72: data.pruebasPlataforma?.alcohol72 || 'Negativo',
      acidezD: data.pruebasPlataforma?.acidezD,
      densidad: data.pruebasPlataforma?.densidad,
      grasaPct: data.pruebasPlataforma?.grasaPct,
      antibioticos: data.pruebasPlataforma?.antibioticos || 'Negativo',
      dictamen: 'Aceptado'
    },
    costoTotal: litrosRecibidos * costoUnitarioLeche,
    costoUnitario: costoUnitarioLeche,
    ajusteCrema: 0,
    registrosInsumos: [
      {
        nombre: 'Leche cruda recibida',
        cantidad: litrosRecibidos,
        costoUnitario: costoUnitarioLeche,
        costoTotal: litrosRecibidos * costoUnitarioLeche,
        loteOrigen: lote,
        origen: rancho
      }
    ],
    estatus: 'abierto',
    notas: data.notas || ''
  };

  lots.unshift(newLot);
  savePipelineLots(lots);

  return {
    success: true,
    message: `✅ Recepción de leche ${lote} registrada (${litrosRecibidos} L · ${rancho} → ${destino === 'termo' ? termoNumero || 'Termo' : destino}). Saldo disponible en Termo sin duplicar gasto.`,
    lot: newLot
  };
}

// =========================================================================
// FASE 1 (Solo rama Descremado): Leche Entera (o Termo) -> Leche Descremada + Crema Natural
// =========================================================================
export async function createPipelineDescremado(data: {
  fecha: string;
  rancho?: string;
  operador?: string;
  horaInicio?: string;
  horaFin?: string;
  termoLotId?: string;
  loteOrigenLeche?: string;
  lecheEnteraLitros: number;
  lecheDescremadaLitros: number;
  cremaNaturalKg: number;
  termoInicial?: number;
  termoCierre?: number;
  phAntes?: number;
  phDespues?: number;
  insumos?: { nombre: string; cantidad: number; loteOrigen?: string; origen?: string }[];
  notas?: string;
}): Promise<{ success: boolean; message: string; lot?: PipelineLot }> {
  const lecheEnteraLitros = Number(data.lecheEnteraLitros) || 0;
  const lecheDescremadaLitros = Number(data.lecheDescremadaLitros) || 0;
  const cremaNaturalKg = Number(data.cremaNaturalKg) || 0;

  if (lecheEnteraLitros <= 0) {
    return { success: false, message: 'Captura los litros de leche entera a descremar.' };
  }

  const insErr = validateInsumosLoteOrigen(data.insumos);
  if (insErr) return { success: false, message: insErr };

  const lots = loadPipelineLots();
  let termoLot: PipelineLot | undefined;
  let rancho = (data.rancho || 'Rancho La Estrella').trim() || 'Rancho La Estrella';
  let loteOrigenLeche = String(data.loteOrigenLeche || '').trim();

  if (data.termoLotId) {
    termoLot = lots.find(
      (l) => (l.id === data.termoLotId || l.lote === data.termoLotId) && l.fase === 'recepcion_leche'
    );
    if (!termoLot) {
      return { success: false, message: 'No se encontró el lote de leche en Termo seleccionado.' };
    }
    if (lecheEnteraLitros > (termoLot.saldoDisponible || 0) + 1) {
      return {
        success: false,
        message: `Saldo insuficiente en Termo ${termoLot.lote}: disponible ${termoLot.saldoDisponible} L, solicitado ${lecheEnteraLitros} L.`
      };
    }
    rancho = termoLot.rancho || rancho;
    loteOrigenLeche = termoLot.lote;
  } else if (!loteOrigenLeche) {
    if (isLecheLaEstrellaPurchase('Leche entera', rancho)) {
      loteOrigenLeche = generateLecheLaEstrellaLot(data.fecha, lots.map((l) => l.lote));
    } else {
      return {
        success: false,
        message: 'Trazabilidad obligatoria: selecciona un lote de Leche en Termo (LT-REC-03) o captura el "Lote de Origen de la Leche".'
      };
    }
  }

  const mapaCostos = getIngredientCostMap();
  const costoLecheEntera =
    (termoLot && termoLot.costoUnitario > 0 ? termoLot.costoUnitario : 0) ||
    lookupCost(mapaCostos, 'Leche entera') ||
    lookupCost(mapaCostos, 'Leche pipa') ||
    0;
  const costoCremaNatural = lookupCost(mapaCostos, 'Crema natural') || lookupCost(mapaCostos, 'Crema natural compra') || 55;

  // Descontar saldo del Termo si proviene de Fase 0 (el costo se carga UNA SOLA VEZ aquí)
  if (termoLot) {
    termoLot.saldoDisponible = Math.max(0, Number(((termoLot.saldoDisponible || 0) - lecheEnteraLitros).toFixed(2)));
    if (termoLot.saldoDisponible <= 0.5) {
      termoLot.estatus = 'agotado';
    }
  }

  const registrosInsumos: PipelineInsumoRecord[] = [
    {
      nombre: termoLot ? 'Leche entera (Termo)' : 'Leche entera',
      cantidad: lecheEnteraLitros,
      costoUnitario: costoLecheEntera,
      costoTotal: lecheEnteraLitros * costoLecheEntera,
      loteOrigen: loteOrigenLeche,
      origen: rancho
    }
  ];

  let costoTotal = lecheEnteraLitros * costoLecheEntera;
  for (const ins of (data.insumos || [])) {
    const cant = Number(ins.cantidad) || 0;
    if (cant <= 0) continue;
    const cu = lookupCost(mapaCostos, ins.nombre);
    const ct = cant * cu;
    costoTotal += ct;
    registrosInsumos.push({
      nombre: ins.nombre.trim(),
      cantidad: cant,
      costoUnitario: cu,
      costoTotal: ct,
      loteOrigen: String(ins.loteOrigen || '').trim(),
      origen: (ins.origen || '').trim() || undefined
    });
  }

  // Ajuste de crema idéntico a la fórmula vigente de planta (SIN MODIFICAR FÓRMULAS)
  const ajusteCrema = cremaNaturalKg * costoCremaNatural;
  // El costo neto de la leche descremada descuenta el valor de la crema natural recuperada
  const costoNetoDescremada = Math.max(0, costoTotal - ajusteCrema);
  const costoPorLitroDescremada = lecheDescremadaLitros > 0 ? costoNetoDescremada / lecheDescremadaLitros : 0;

  const lote = generatePipelineLotCode('DESC', data.fecha, lots);
  const id = `pipe_${Date.now()}_${Math.floor(Math.random() * 1000)}`;

  const newLot: PipelineLot = {
    id,
    lote,
    fase: 'descremado',
    familia: 'descremado',
    familiaNombre: 'Descremado y Pasteurizado',
    subtipo: 'descremado_base',
    subtipoNombre: 'Leche Descremada + Crema Natural',
    categoria: 'Descremado',
    applicableCategories: ['All / Crema', 'Crema Natural', 'Crema bolsa', 'All / Quesos / Mozzarella', 'Mantequilla'],
    parentLotId: termoLot?.id,
    parentLote: termoLot?.lote,
    rootLotId: termoLot?.rootLotId || id,
    rootLote: termoLot?.rootLote || lote,
    termoLotId: termoLot?.id,
    termoLote: termoLot?.lote,
    fecha: data.fecha,
    fechaCaptura: new Date().toISOString(),
    operador: data.operador || 'Operador Planta',
    rancho,
    horaInicio: data.horaInicio,
    horaFin: data.horaFin,
    phAntes: data.phAntes !== undefined && data.phAntes !== null ? Number(data.phAntes) : undefined,
    phDespues: data.phDespues !== undefined && data.phDespues !== null ? Number(data.phDespues) : undefined,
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

  // Registrar en production_store.json para visibilidad de insumos y KPIs (costo único, sin duplicar Termo)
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
    message: `✅ Lote de Descremado ${lote} registrado (${lecheDescremadaLitros} L descremada + ${cremaNaturalKg} kg crema natural${termoLot ? ` · desde Termo ${termoLot.lote} sin duplicar gasto` : ''}).`,
    lot: newLot
  };
}

// =========================================================================
// FASE BASE (7 Líneas: Calientes, Fríos, Fundidos, Jocoques, Crema, Mantequilla, Yogurt)
// Soporta leche directa del día, leche almacenada en Termo (día ant. sin duplicar gasto),
// o herencia desde Descremado (LT-PRO-01).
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
  termoLotId?: string;
  litrosConsumidosTermo?: number;
  loteOrigenLeche?: string;
  lecheEnteraLitros?: number;
  cantidadObtenida: number; // Kg pasta o Litros base Yogurt
  sueroObtenido?: number;
  merma?: number;
  acidezNota?: string;
  phAntes?: number;
  phDespues?: number;
  yogurtControl?: YogurtProcessControl;
  calientesControl?: HotCheeseProcessControl;
  fundidosControl?: MeltedCheeseProcessControl;
  insumos: { nombre: string; cantidad: number; loteOrigen?: string; origen?: string }[];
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

  const insErr = validateInsumosLoteOrigen(data.insumos);
  if (insErr) return { success: false, message: insErr };

  const lots = loadPipelineLots();
  const mapaCostos = getIngredientCostMap();

  let parentLot: PipelineLot | undefined;
  let termoLot: PipelineLot | undefined;
  let rancho = (data.rancho || 'Rancho La Estrella').trim() || 'Rancho La Estrella';
  let rootLotId = '';
  let rootLote = '';
  let costoTotal = 0;
  let ajusteCrema = 0;
  let loteCremaAsociado: string | undefined;
  let lecheUsadaTotal = 0;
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
    const rama =
      data.ramaDescremado ||
      (data.familia === 'crema' || data.familia === 'mantequilla' || data.familia === 'descremado'
        ? 'crema'
        : 'leche_descremada');

    if (rama === 'crema') {
      // Rama Crema / Mantequilla: hereda exactamente el ajusteCrema proporcional de la crema natural recuperada
      const dispCrema = Number(parentLot.saldoCremaNaturalKg) || 0;
      const usarKg = cantPadre > 0 ? Math.min(cantPadre, dispCrema || cantPadre) : dispCrema;
      const ratio = (parentLot.cremaNaturalKg || 0) > 0 ? usarKg / parentLot.cremaNaturalKg! : 1;
      const costoCremaBase = parentLot.ajusteCrema > 0
        ? parentLot.ajusteCrema * ratio
        : usarKg * (lookupCost(mapaCostos, 'Crema natural') || 55);

      ajusteCrema = costoCremaBase;
      costoTotal += costoCremaBase;
      parentLot.saldoCremaNaturalKg = Math.max(0, Number((dispCrema - usarKg).toFixed(2)));
      registrosInsumos.push({
        nombre: 'Crema natural (Descremado)',
        cantidad: usarKg,
        costoUnitario: usarKg > 0 ? costoCremaBase / usarKg : 0,
        costoTotal: costoCremaBase,
        loteOrigen: parentLot.lote,
        origen: rancho
      });
    } else {
      // Rama Leche Descremada (ej. Mozzarella / Fundidos): hereda el costo neto ya con ajusteCrema descontado!
      const dispLts = Number(parentLot.saldoLecheDescremadaLts) || 0;
      const usarLts = cantPadre > 0 ? Math.min(cantPadre, dispLts || cantPadre) : dispLts;
      const costoLecheNeto = usarLts * (parentLot.costoUnitario || 0);
      costoTotal += costoLecheNeto;
      lecheUsadaTotal += usarLts;
      parentLot.saldoLecheDescremadaLts = Math.max(0, Number((dispLts - usarLts).toFixed(2)));
      registrosInsumos.push({
        nombre: 'Leche descremada (Descremado)',
        cantidad: usarLts,
        costoUnitario: parentLot.costoUnitario || 0,
        costoTotal: costoLecheNeto,
        loteOrigen: parentLot.lote,
        origen: rancho
      });
    }

    parentLot.saldoDisponible = Number(((parentLot.saldoLecheDescremadaLts || 0) + (parentLot.saldoCremaNaturalKg || 0)).toFixed(2));
    if (parentLot.saldoDisponible <= 0.5) {
      parentLot.estatus = 'agotado';
    }
  }

  // 2A. Si utiliza leche almacenada en Termo (Fase 0 — uso mismo día o día siguiente SIN duplicar gasto)
  const litrosTermo = Number(data.litrosConsumidosTermo) || 0;
  if (data.termoLotId && litrosTermo > 0) {
    termoLot = lots.find(
      (l) => (l.id === data.termoLotId || l.lote === data.termoLotId) && l.fase === 'recepcion_leche'
    );
    if (!termoLot) {
      return { success: false, message: 'No se encontró el lote de leche en Termo seleccionado.' };
    }
    if (litrosTermo > (termoLot.saldoDisponible || 0) + 1) {
      return {
        success: false,
        message: `Saldo insuficiente en Termo ${termoLot.lote}: disponible ${termoLot.saldoDisponible} L, solicitado ${litrosTermo} L.`
      };
    }

    const cuLeche =
      (termoLot.costoUnitario > 0 ? termoLot.costoUnitario : 0) ||
      lookupCost(mapaCostos, 'Leche entera') ||
      lookupCost(mapaCostos, 'Leche pipa') ||
      0;
    const ctLeche = litrosTermo * cuLeche;
    costoTotal += ctLeche;
    lecheUsadaTotal += litrosTermo;
    rancho = termoLot.rancho || rancho;
    if (!rootLotId) {
      rootLotId = termoLot.rootLotId;
      rootLote = termoLot.rootLote;
    }

    termoLot.saldoDisponible = Math.max(0, Number(((termoLot.saldoDisponible || 0) - litrosTermo).toFixed(2)));
    if (termoLot.saldoDisponible <= 0.5) {
      termoLot.estatus = 'agotado';
    }

    registrosInsumos.push({
      nombre: 'Leche entera (Termo)',
      cantidad: litrosTermo,
      costoUnitario: cuLeche,
      costoTotal: ctLeche,
      loteOrigen: termoLot.lote,
      origen: rancho
    });
  } else {
    // 2B. Leche entera directa del día (solo si NO se usó Termo — previene duplicar gasto)
    const lecheEnteraLitros = Number(data.lecheEnteraLitros) || 0;
    if (lecheEnteraLitros > 0) {
      let loteOrigenLeche = String(data.loteOrigenLeche || '').trim();
      if (!loteOrigenLeche) {
        if (isLecheLaEstrellaPurchase('Leche entera', rancho)) {
          loteOrigenLeche = generateLecheLaEstrellaLot(data.fecha, lots.map((l) => l.lote));
        } else {
          return {
            success: false,
            message: 'Trazabilidad obligatoria: selecciona un Termo (LT-REC-03) o captura el "Lote de Origen de la Leche" directa.'
          };
        }
      }
      const cuLeche = lookupCost(mapaCostos, 'Leche entera') || lookupCost(mapaCostos, 'Leche pipa') || 0;
      const ctLeche = lecheEnteraLitros * cuLeche;
      costoTotal += ctLeche;
      lecheUsadaTotal += lecheEnteraLitros;
      registrosInsumos.push({
        nombre: 'Leche entera',
        cantidad: lecheEnteraLitros,
        costoUnitario: cuLeche,
        costoTotal: ctLeche,
        loteOrigen: loteOrigenLeche,
        origen: rancho
      });
    }
  }

  // 3. Insumos de formulación de la Fase Base (preservando exactamente las reglas de All / Crema)
  const isCremaBranch =
    data.ramaDescremado === 'crema' || data.familia === 'crema' || data.familia === 'descremado';
  for (const ins of (data.insumos || [])) {
    const nombre = (ins.nombre || '').trim();
    const cant = Number(ins.cantidad) || 0;
    if (!nombre || cant <= 0) continue;
    const low = nombre.toLowerCase();
    const cu = lookupCost(mapaCostos, nombre);
    const ct = cant * cu;
    const loteOrigen = String(ins.loteOrigen || '').trim();
    const origen = (ins.origen || '').trim() || undefined;

    // En la rama Crema, no volver a sumar costo de leche o crema natural porque ya viene en ajusteCrema
    const esLacteoBase = ['leche entera', 'leche pipa', 'leche descremada', 'leche en polvo', 'crema natural'].includes(low);
    if (isCremaBranch && esLacteoBase && parentLot) {
      registrosInsumos.push({ nombre, cantidad: cant, costoUnitario: cu, costoTotal: 0, loteOrigen, origen });
    } else {
      costoTotal += ct;
      registrosInsumos.push({ nombre, cantidad: cant, costoUnitario: cu, costoTotal: ct, loteOrigen, origen });
    }
  }

  const costoUnitario = cantidadObtenida > 0 ? costoTotal / cantidadObtenida : 0;

  const prefixMap: Record<PipelineFamilyId, string> = {
    recepcion_leche: 'LEC',
    descremado: 'BCREM',
    crema: 'BCREM',
    frios: 'BFRIO',
    calientes: 'BCALI',
    fundidos: 'BFUND',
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

  const effectiveParent = parentLot || termoLot;

  const newLot: PipelineLot = {
    id,
    lote,
    fase: 'base',
    familia: data.familia,
    familiaNombre: isCremaBranch && parentLot ? 'Crema (desde Descremado)' : familyDef.nombre,
    categoria,
    applicableCategories,
    parentLotId: effectiveParent?.id,
    parentLote: effectiveParent?.lote,
    rootLotId,
    rootLote,
    ramaDescremado: data.ramaDescremado,
    termoLotId: termoLot?.id,
    termoLote: termoLot?.lote,
    fecha: data.fecha,
    fechaCaptura: new Date().toISOString(),
    operador: data.operador || 'Operador Planta',
    rancho,
    horaInicio: data.horaInicio,
    horaFin: data.horaFin,
    unidad: isCremaBranch ? 'kg' : familyDef.unidadBase,
    cantidadInicial: cantidadObtenida,
    saldoDisponible: cantidadObtenida,
    lecheEnteraLitros: lecheUsadaTotal || undefined,
    sueroObtenido: Number(data.sueroObtenido) || 0,
    merma: Number(data.merma) || 0,
    acidezNota: data.acidezNota || '',
    phAntes: data.phAntes !== undefined && data.phAntes !== null ? Number(data.phAntes) : undefined,
    phDespues: data.phDespues !== undefined && data.phDespues !== null ? Number(data.phDespues) : undefined,
    yogurtControl: data.yogurtControl,
    calientesControl: data.calientesControl,
    fundidosControl: data.fundidosControl,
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
    lecheLitros: lecheUsadaTotal || Number(data.cantidadConsumidaPadre) || 0,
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
    `Base ${newLot.familiaNombre} | Rancho: ${rancho}${effectiveParent ? ` | Padre: ${effectiveParent.lote}` : ''}`
  ]]).catch(() => {});

  // Descuento automático de insumos consumidos en Odoo WH/Stock (solo insumos vinculados al catálogo de Odoo, no bloqueante)
  if (registrosInsumos.length > 0) {
    syncProductionConsumptionToOdooWH({
      lote: newLot.lote,
      fase: 'base',
      items: registrosInsumos.map((r) => ({ nombre: r.nombre, cantidad: r.cantidad, loteOrigen: r.loteOrigen }))
    })
      .then((cRes) => {
        if (cRes.syncedCount > 0 && cRes.pickingId) {
          const fresh = loadPipelineLots();
          const target = fresh.find((l) => l.id === newLot.id);
          if (target) {
            (target as any).odooConsumptionSynced = true;
            (target as any).odooConsumptionPickingId = cRes.pickingId;
            savePipelineLots(fresh);
          }
        }
      })
      .catch(() => {});
  }

  return {
    success: true,
    message: `✅ Lote Base ${lote} registrado (${cantidadObtenida} ${newLot.unidad} · $${costoUnitario.toFixed(2)}/${newLot.unidad}${termoLot ? ` · Termo ${termoLot.lote}` : ''}). Listo para Especialización.`,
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
  especializacionInicio?: string;
  especializacionFin?: string;
  procesoDiferenciador?: string;
  insumosAdicionales?: { nombre: string; cantidad: number; loteOrigen?: string; origen?: string }[];
  notas?: string;
}): Promise<{ success: boolean; message: string; lot?: PipelineLot }> {
  const insErr = validateInsumosLoteOrigen(data.insumosAdicionales);
  if (insErr) return { success: false, message: insErr };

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
    registrosInsumos.push({
      nombre,
      cantidad: cant,
      costoUnitario: cu,
      costoTotal: ct,
      loteOrigen: String(ins.loteOrigen || '').trim(),
      origen: (ins.origen || '').trim() || undefined
    });
  }

  const costoTotal = costoBaseHeredado + costoAdicionales;
  const totalInsumosAdicKg = registrosInsumos.reduce((s, r) => s + (Number(r.cantidad) || 0), 0);
  const cantidadTeorica = cantidadAsignada + totalInsumosAdicKg;
  const cantidadFinal = Number(data.kgObtenidosInicial) > 0 ? Number(data.kgObtenidosInicial) : cantidadAsignada;
  const mermaEspecializacionKg =
    Number(data.kgObtenidosInicial) > 0
      ? Math.max(0, Number((cantidadTeorica - cantidadFinal).toFixed(3)))
      : 0;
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
    merma: mermaEspecializacionKg,
    mermaEspecializacionKg: mermaEspecializacionKg > 0 ? mermaEspecializacionKg : undefined,
    calientesControl:
      data.especializacionInicio || data.especializacionFin || data.procesoDiferenciador
        ? {
            ...(parentLot.calientesControl || {}),
            especializacionInicio: data.especializacionInicio || undefined,
            especializacionFin: data.especializacionFin || undefined,
            procesoDiferenciador: data.procesoDiferenciador || undefined
          }
        : parentLot.calientesControl,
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

  // Descuento automático de insumos adicionales consumidos en Especialización hacia Odoo WH/Stock
  if (registrosInsumos.length > 0) {
    syncProductionConsumptionToOdooWH({
      lote: newLot.lote,
      fase: 'especializacion',
      items: registrosInsumos.map((r) => ({ nombre: r.nombre, cantidad: r.cantidad, loteOrigen: r.loteOrigen }))
    })
      .then((cRes) => {
        if (cRes.syncedCount > 0 && cRes.pickingId) {
          const fresh = loadPipelineLots();
          const target = fresh.find((l) => l.id === newLot.id);
          if (target) {
            (target as any).odooConsumptionSynced = true;
            (target as any).odooConsumptionPickingId = cRes.pickingId;
            savePipelineLots(fresh);
          }
        }
      })
      .catch(() => {});
  }

  return {
    success: true,
    message: `✅ Sub-lote ${lote} (${subtipoDef.nombre}${newLot.saborVariante ? ' · ' + newLot.saborVariante : ''}) creado con ${cantidadFinal} ${newLot.unidad}. Listo para reposo/desuerado o Empaque.`,
    lot: newLot
  };
}

// =========================================================================
// ACTUALIZAR CONTROL DE QUESOS CALIENTES (6 TOMAS TEMP. + ETAPAS 1-3: PROD., PRENSA, REPOSO)
// Permite ir registrando tomas de temperatura de varios días y horarios de Prensa / Reposo (LT-PRO-03).
// =========================================================================
export function updatePipelineCalientesControl(data: {
  lotId: string;
  calientesControl: HotCheeseProcessControl;
  cantidadObtenida?: number;
  notas?: string;
}): { success: boolean; message: string; lot?: PipelineLot } {
  const lots = loadPipelineLots();
  const lot = lots.find((l) => l.id === data.lotId || l.lote === data.lotId);
  if (!lot) return { success: false, message: 'Lote de Quesos Calientes no encontrado.' };

  lot.calientesControl = {
    ...(lot.calientesControl || {}),
    ...(data.calientesControl || {})
  };

  if (data.cantidadObtenida !== undefined && Number(data.cantidadObtenida) > 0) {
    const newKg = Number(data.cantidadObtenida);
    const yaUsado = Math.max(0, (Number(lot.cantidadInicial) || 0) - (Number(lot.saldoDisponible) || 0));
    lot.cantidadInicial = newKg;
    lot.saldoDisponible = Math.max(0, Number((newKg - yaUsado).toFixed(3)));
    if (lot.costoTotal > 0 && newKg > 0) {
      lot.costoUnitario = Number((lot.costoTotal / newKg).toFixed(4));
    }
  }

  if (data.notas !== undefined && data.notas.trim()) {
    lot.notas = data.notas.trim();
  }

  savePipelineLots(lots);
  return {
    success: true,
    message: `✅ Control de etapas y temperaturas actualizado en lote ${lot.lote}.`,
    lot
  };
}

// =========================================================================
// ACTUALIZAR CONTROL DE QUESOS FUNDIDOS (pH ANTES/HILADO/DESPUÉS + REGISTRO CONSTANTE TEMP.)
// Permite capturar tomas continuas de temperatura y pH antes/después durante el proceso (LT-PRO-06).
// =========================================================================
export function updatePipelineFundidosControl(data: {
  lotId: string;
  phAntes?: number;
  phDespues?: number;
  fundidosControl: MeltedCheeseProcessControl;
  notas?: string;
}): { success: boolean; message: string; lot?: PipelineLot } {
  const lots = loadPipelineLots();
  const lot = lots.find((l) => l.id === data.lotId || l.lote === data.lotId);
  if (!lot) return { success: false, message: 'Lote de Quesos Fundidos no encontrado.' };

  if (data.phAntes !== undefined && data.phAntes !== null && !Number.isNaN(Number(data.phAntes))) {
    lot.phAntes = Number(data.phAntes);
  }
  if (data.phDespues !== undefined && data.phDespues !== null && !Number.isNaN(Number(data.phDespues))) {
    lot.phDespues = Number(data.phDespues);
  }
  lot.fundidosControl = {
    ...(lot.fundidosControl || {}),
    ...(data.fundidosControl || {})
  };
  if (data.notas !== undefined && data.notas.trim()) {
    lot.notas = data.notas.trim();
  }

  savePipelineLots(lots);
  return {
    success: true,
    message: `✅ Control de pH y temperaturas actualizado en lote ${lot.lote}.`,
    lot
  };
}

// =========================================================================
// ACTUALIZAR CONTROL DE FERMENTADO (M2) Y REFRIGERACIÓN 4 °C (M3) EN YOGURT
// Permite registrar lecturas de pH/Temp cada 2 h hasta 24 h y el enfriamiento a 4 °C
// sobre un lote Base de Yogurt abierto (LT-PRO-04).
// =========================================================================
export function updatePipelineYogurtControl(data: {
  lotId: string;
  yogurtControl: YogurtProcessControl;
  cantidadObtenida?: number;
  notas?: string;
}): { success: boolean; message: string; lot?: PipelineLot } {
  const lots = loadPipelineLots();
  const lot = lots.find((l) => l.id === data.lotId || l.lote === data.lotId);
  if (!lot) return { success: false, message: 'Lote de Yogurt no encontrado.' };

  lot.yogurtControl = {
    ...(lot.yogurtControl || {}),
    ...(data.yogurtControl || {})
  };

  if (data.cantidadObtenida !== undefined && Number(data.cantidadObtenida) > 0) {
    const newKg = Number(data.cantidadObtenida);
    const yaUsado = Math.max(0, (Number(lot.cantidadInicial) || 0) - (Number(lot.saldoDisponible) || 0));
    lot.cantidadInicial = newKg;
    lot.saldoDisponible = Math.max(0, Number((newKg - yaUsado).toFixed(3)));
    if (lot.costoTotal > 0 && newKg > 0) {
      lot.costoUnitario = Number((lot.costoTotal / newKg).toFixed(4));
    }
  }

  if (data.notas !== undefined && data.notas.trim()) {
    lot.notas = data.notas.trim();
  }

  savePipelineLots(lots);
  return {
    success: true,
    message: `✅ Control de Yogurt actualizado en lote ${lot.lote}${lot.yogurtControl.tempRefrigeracionC !== undefined ? ` (Frío: ${lot.yogurtControl.tempRefrigeracionC} °C)` : ''}.`,
    lot
  };
}

// =========================================================================
// ACTUALIZAR PESO POST-DESUERADO (tras 1–3 días de reposo antes o después de empacar)
// Soporta capturar peso final real (kgPostDesuerado) o merma perdida (mermaDesuerado)
// y propaga automáticamente el nuevo costo unitario a hijos y empaques vinculados.
// =========================================================================
export function updatePipelineDesuerado(data: {
  lotId: string;
  kgPostDesuerado?: number;
  mermaDesuerado?: number;
  notas?: string;
}): {
  success: boolean;
  message: string;
  lot?: PipelineLot;
  affectedEmpaquesCount?: number;
} {
  const lots = loadPipelineLots();
  const lot = lots.find((l) => l.id === data.lotId || l.lote === data.lotId);
  if (!lot) return { success: false, message: 'Lote no encontrado.' };

  const kgAntes = Number(lot.kgAntesDesuerado) || Number(lot.cantidadInicial) || 0;
  let newKg = Number(data.kgPostDesuerado) || 0;
  if ((!newKg || newKg <= 0) && data.mermaDesuerado !== undefined) {
    const mermaIn = Math.max(0, Number(data.mermaDesuerado) || 0);
    newKg = Number((kgAntes - mermaIn).toFixed(3));
  }
  if (newKg <= 0) {
    return {
      success: false,
      message: 'El peso final post-desuerado debe ser mayor a 0 (la merma no puede igualar o superar el peso original).'
    };
  }

  const prevUnit = Number(lot.costoUnitario) || 0;
  const yaEmpacado = Math.max(0, lot.cantidadInicial - lot.saldoDisponible);
  lot.kgAntesDesuerado = kgAntes;
  lot.kgPostDesuerado = newKg;
  lot.fechaDesuerado = new Date().toISOString().slice(0, 10);
  lot.cantidadInicial = newKg;
  lot.saldoDisponible = Math.max(0, Number((newKg - yaEmpacado).toFixed(2)));
  lot.merma = Number(Math.max(0, kgAntes - newKg).toFixed(3));
  lot.costoUnitario = newKg > 0 ? lot.costoTotal / newKg : lot.costoUnitario;
  if (data.notas) lot.notas = [lot.notas, `Desuerado: ${data.notas}`].filter(Boolean).join(' | ');

  // Reflejar en production_store.json y propagar costo en cascada a hijos y empaques
  const prods = loadLocalProduction();
  const packs = loadLocalPackaging();
  let prodsChanged = false;
  let packsChanged = false;
  let affectedEmpaquesCount = 0;

  const normL = (s?: string) => String(s || '').trim().toLowerCase();

  const selfProd = prods.find((p) => p.id === lot.id || normL(p.lote) === normL(lot.lote));
  if (selfProd) {
    selfProd.kgTotal = newKg;
    selfProd.costoTotal = lot.costoTotal;
    selfProd.costoPorKg = lot.costoUnitario;
    prodsChanged = true;
  }

  const queue: PipelineLot[] = [lot];
  const visited = new Set<string>([lot.id]);
  const updatedPackIds = new Set<string>();

  while (queue.length > 0) {
    const curr = queue.shift()!;
    const children = lots.filter(
      (c) =>
        !visited.has(c.id) &&
        (c.parentLotId === curr.id ||
          c.termoLotId === curr.id ||
          Boolean(curr.lote && c.parentLote && normL(c.parentLote) === normL(curr.lote)))
    );

    for (const child of children) {
      visited.add(child.id);

      if (child.fase === 'especializacion') {
        const cantBase = Number(child.kgAntesDesuerado) || Number(child.cantidadInicial) || 0;
        const costoAdic = (child.registrosInsumos || []).reduce((s, r) => s + (Number(r.costoTotal) || 0), 0);
        child.costoTotal = cantBase * (Number(curr.costoUnitario) || 0) + costoAdic;
        child.costoUnitario = child.cantidadInicial > 0 ? child.costoTotal / child.cantidadInicial : 0;

        const cProd = prods.find((p) => p.id === child.id || normL(p.lote) === normL(child.lote));
        if (cProd) {
          cProd.costoTotal = child.costoTotal;
          cProd.costoPorKg = child.costoUnitario;
          prodsChanged = true;
        }
      } else if (child.fase === 'empaque' && child.itemsEmpaque && child.itemsEmpaque.length > 0) {
        const parentKg = Number(curr.cantidadInicial) || 0;
        child.itemsEmpaque = child.itemsEmpaque.map((it) => {
          const kg = Number(it.kg) || (Number(it.peso) || 0) * (Number(it.piezas) || 0);
          const piezas = Number(it.piezas) || 0;
          const costoBase = kg * (Number(curr.costoUnitario) || 0);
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
        const totEmp = child.itemsEmpaque.reduce((s, it) => s + (Number(it.costoTotal) || 0), 0);
        const kgTot = child.itemsEmpaque.reduce((s, it) => s + (Number(it.kg) || 0), 0);
        child.costoTotal = totEmp;
        child.costoUnitario = kgTot > 0 ? totEmp / kgTot : 0;
        child.aprovechamientoTotal = parentKg > 0 ? (kgTot / parentKg) * 100 : child.aprovechamientoTotal;
        affectedEmpaquesCount++;

        const cPack = packs.find((p) => p.id === child.id || normL(p.lote) === normL(child.lote));
        if (cPack) {
          cPack.items = child.itemsEmpaque;
          cPack.loteKgTotal = parentKg || cPack.loteKgTotal;
          cPack.aprovechamientoTotal = child.aprovechamientoTotal || cPack.aprovechamientoTotal;
          updatedPackIds.add(cPack.id);
          packsChanged = true;
        }
      }

      queue.push(child);
    }
  }

  // También actualizar empaques directos vinculados al mismo código de lote en packaging_store.json
  for (const pk of packs) {
    if (updatedPackIds.has(pk.id)) continue;
    if (normL(pk.lote) !== normL(lot.lote)) continue;
    const prevKg = Number(pk.kgCapturados) || 0;
    pk.loteKgTotal = newKg;
    pk.items = (pk.items || []).map((it) => {
      const kg = Number(it.kg) || (Number(it.peso) || 0) * (Number(it.piezas) || 0);
      const piezas = Number(it.piezas) || 0;
      const costoBase = kg * (Number(lot.costoUnitario) || 0);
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
        aprovechamientoLinea: newKg > 0 ? (kg / newKg) * 100 : it.aprovechamientoLinea
      };
    });
    pk.aprovechamientoTotal = newKg > 0 ? (prevKg / newKg) * 100 : pk.aprovechamientoTotal;
    affectedEmpaquesCount++;
    packsChanged = true;
  }

  savePipelineLots(lots);
  if (prodsChanged) saveLocalProduction(prods);
  if (packsChanged) saveLocalPackaging(packs);

  return {
    success: true,
    affectedEmpaquesCount,
    message: `✅ Desuerado actualizado en ${lot.lote}: ${kgAntes.toFixed(2)} → ${newKg.toFixed(2)} ${lot.unidad} (merma: ${lot.merma.toFixed(2)} ${lot.unidad} · Costo: $${prevUnit.toFixed(2)} → $${lot.costoUnitario.toFixed(2)}/${lot.unidad})${
      affectedEmpaquesCount > 0 ? ` · ${affectedEmpaquesCount} empaque(s) recalculado(s) automáticamente.` : '.'
    }`,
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
  adicionalesLotes?: Record<string, { loteOrigen: string; origen?: string }>;
  insumosEmpaqueLotes?: { nombre: string; loteOrigen: string; origen?: string; cantidad?: number }[];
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
  const adicionalesLotes = data.adicionalesLotes || {};

  // Validar Lote de Origen obligatorio para adicionales con kg > 0
  for (const [adName, kgVal] of Object.entries(adicionalesKg)) {
    if (Number(kgVal) > 0 && !String(adicionalesLotes[adName]?.loteOrigen || '').trim()) {
      return {
        success: false,
        message: `Trazabilidad obligatoria: falta el "Lote de Origen" del adicional "${adName}".`,
        aprovechamiento: 0
      };
    }
  }

  const registrosEmpaqueLotes: PipelineInsumoRecord[] = [];
  for (const [adName, kgVal] of Object.entries(adicionalesKg)) {
    const qty = Number(kgVal) || 0;
    if (qty <= 0) continue;
    const cu = lookupCost(mapaCostos, adName);
    registrosEmpaqueLotes.push({
      nombre: adName,
      cantidad: qty,
      costoUnitario: cu,
      costoTotal: qty * cu,
      loteOrigen: String(adicionalesLotes[adName]?.loteOrigen || '').trim(),
      origen: adicionalesLotes[adName]?.origen || undefined
    });
  }
  for (const emL of data.insumosEmpaqueLotes || []) {
    if (!emL.nombre || !String(emL.loteOrigen || '').trim()) continue;
    const qty = Number(emL.cantidad) || 0;
    const cu = lookupCost(mapaCostos, emL.nombre);
    registrosEmpaqueLotes.push({
      nombre: emL.nombre.trim(),
      cantidad: qty,
      costoUnitario: cu,
      costoTotal: qty * cu,
      loteOrigen: String(emL.loteOrigen).trim(),
      origen: emL.origen?.trim() || undefined
    });
  }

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
    registrosInsumos: registrosEmpaqueLotes,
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

  // Descuento automático de empaques, etiquetas y adicionales consumidos en Odoo WH/Stock (no bloqueante)
  if (!data.dryRunOdoo) {
    const packConsumed: { nombre: string; cantidad: number; loteOrigen?: string }[] = [];
    for (const [adName, kgVal] of Object.entries(adicionalesKg)) {
      if (Number(kgVal) > 0) {
        packConsumed.push({ nombre: adName, cantidad: Number(kgVal), loteOrigen: adicionalesLotes[adName]?.loteOrigen });
      }
    }
    const empTotals = new Map<string, number>();
    validProds.forEach((p) => {
      const pz = Number(p.piezas) || 0;
      if (pz <= 0) return;
      (p.empaques || []).forEach((em) => {
        if (em) empTotals.set(em, (empTotals.get(em) || 0) + pz);
      });
      if (p.etiqueta) {
        empTotals.set(p.etiqueta, (empTotals.get(p.etiqueta) || 0) + pz);
      }
    });
    empTotals.forEach((qty, nombre) => {
      const lotRec = (data.insumosEmpaqueLotes || []).find((x) => x.nombre === nombre);
      packConsumed.push({ nombre, cantidad: qty, loteOrigen: lotRec?.loteOrigen });
    });

    if (packConsumed.length > 0) {
      syncProductionConsumptionToOdooWH({
        lote: loteFinal,
        fase: 'empaque_insumos',
        items: packConsumed
      })
        .then((cRes) => {
          if (cRes.syncedCount > 0 && cRes.pickingId) {
            const fresh = loadPipelineLots();
            const target = fresh.find((l) => l.id === newEmpLot.id);
            if (target) {
              (target as any).odooConsumptionSynced = true;
              (target as any).odooConsumptionPickingId = cRes.pickingId;
              savePipelineLots(fresh);
            }
          }
        })
        .catch(() => {});
    }
  }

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

  const termosAbiertos = lots.filter(
    (l) => l.fase === 'recepcion_leche' && (l.saldoDisponible || 0) > 0.5
  );
  const litrosTermoTotal = Number(
    termosAbiertos.reduce((sum, t) => sum + (Number(t.saldoDisponible) || 0), 0).toFixed(2)
  );
  const descremadosAbiertos = lots.filter(
    (l) => l.fase === 'descremado' && ((l.saldoLecheDescremadaLts || 0) > 0.5 || (l.saldoCremaNaturalKg || 0) > 0.5)
  );
  const basesAbiertas = lots.filter((l) => l.fase === 'base' && l.saldoDisponible > 0.5);
  const especializacionesAbiertas = lots.filter((l) => l.fase === 'especializacion' && l.saldoDisponible > 0.5);
  const empaquesRecientes = lots.filter((l) => l.fase === 'empaque').slice(0, 60);

  return {
    families: PIPELINE_FAMILIES,
    counts: {
      recepcionLeche: termosAbiertos.length,
      litrosTermoTotal,
      descremado: descremadosAbiertos.length,
      base: basesAbiertas.length,
      especializacion: especializacionesAbiertas.length,
      empaque: empaquesRecientes.length,
      pendientesOdoo: empaquesRecientes.filter((e) => !e.odooSynced).length
    },
    termosAbiertos,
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

  // Encontrar todos los lotes que coincidan por código, rancho, subtipo, sabor, SKU empacado O LOTE DE ORIGEN DE INSUMO (Trazabilidad Inversa)
  const matched = lots.filter((l) => {
    if (l.lote.toLowerCase().includes(q)) return true;
    if ((l.rancho || '').toLowerCase().includes(q)) return true;
    if ((l.subtipoNombre || '').toLowerCase().includes(q)) return true;
    if ((l.saborVariante || '').toLowerCase().includes(q)) return true;
    if ((l.familiaNombre || '').toLowerCase().includes(q)) return true;
    if ((l.termoLote || '').toLowerCase().includes(q)) return true;
    if ((l.itemsEmpaque || []).some((it) => it.producto.toLowerCase().includes(q))) return true;
    if (
      (l.registrosInsumos || []).some(
        (ins) =>
          (ins.loteOrigen || '').toLowerCase().includes(q) ||
          (ins.origen || '').toLowerCase().includes(q) ||
          (ins.nombre || '').toLowerCase().includes(q)
      )
    ) {
      return true;
    }
    return false;
  });

  // Agrupar por rootLotId para reconstruir árboles completos Recepción/Termo -> Descremado -> Base -> Especialización -> Empaque
  const rootIds = Array.from(new Set(matched.map((m) => m.rootLotId)));
  return rootIds.slice(0, 25).map((rootId) => {
    const familyLots = lots.filter((l) => l.rootLotId === rootId);
    const rootLot = familyLots.find((l) => l.id === rootId) || familyLots[familyLots.length - 1];
    return {
      rootLot,
      recepcionLeche: familyLots.filter((l) => l.fase === 'recepcion_leche'),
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

  const hasChildren = lots.some((l) => l.parentLotId === lotId || l.termoLotId === lotId);
  if (hasChildren) {
    return { success: false, message: 'No se puede eliminar este lote porque ya tiene sub-lotes o empaques hijos derivados.' };
  }

  // Reintegrar saldo al lote padre (o Termo) si existía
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
      } else if (parent.fase === 'recepcion_leche') {
        const ltsRestore = Number(target.lecheEnteraLitros || target.cantidadInicial || 0);
        parent.saldoDisponible = Number(((parent.saldoDisponible || 0) + ltsRestore).toFixed(2));
      } else {
        parent.saldoDisponible = Number((parent.saldoDisponible + target.cantidadInicial).toFixed(2));
      }
      if (parent.saldoDisponible > 0.5) {
        parent.estatus = parent.fase === 'descremado' || parent.fase === 'recepcion_leche' ? 'abierto' : 'en_reposo';
      }
    }
  }

  const remaining = lots.filter((l) => l.id !== lotId);
  savePipelineLots(remaining);
  return { success: true, message: `Lote ${target.lote} eliminado y saldo restaurado al lote padre.` };
}
