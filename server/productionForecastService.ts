import fs from 'fs';
import { executeKw } from './odoo';
import { getProductionConfig, getSuppliesInventory } from './productionService';
import {
  getMasterProductsCatalog,
  cleanCategoryName,
  inferCategoryFromName,
  parseWeightFromTitle
} from './productsSheetService';

const FORECAST_CACHE_FILE = 'forecast_cache.json';

export const FORECAST_DAYS = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'] as const;
export type ForecastDayName = (typeof FORECAST_DAYS)[number];

const DAY_SHORT: Record<ForecastDayName, string> = {
  Lunes: 'Lun',
  Martes: 'Mar',
  Miércoles: 'Mié',
  Jueves: 'Jue',
  Viernes: 'Vie',
  Sábado: 'Sáb'
};

export interface DailyProductForecast {
  piezasVenta: number;
  piezasProteccion: number;
  piezasProduccion: number;
  kgVenta: number;
  kgProteccion: number;
  kgProduccion: number;
  montoVenta: number;
}

export interface DailyCategoryForecast {
  piezasVenta: number;
  piezasProteccion: number;
  piezasProduccion: number;
  kgVenta: number;
  kgProteccion: number;
  kgProduccion: number;
  litrosLeche: number;
  montoVenta: number;
}

export interface DailyForecastCategorySlice {
  categoria: string;
  cleanCategoria: string;
  piezasVenta: number;
  piezasProteccion: number;
  piezasProduccion: number;
  kgVenta: number;
  kgProteccion: number;
  kgProduccion: number;
  litrosLeche: number;
  montoVenta: number;
  productosActivos: number;
}

export interface DailyForecastSummary {
  dia: ForecastDayName;
  shortDia: string;
  diasMuestreados: number;
  porcentajeSemana: number;
  piezasVenta: number;
  piezasProteccion: number;
  piezasProduccion: number;
  kgVenta: number;
  kgProteccion: number;
  kgProduccion: number;
  litrosLeche: number;
  montoVenta: number;
  categorias: DailyForecastCategorySlice[];
}

export interface ProductDemandItem {
  productId: number;
  productName: string;
  category: string;
  cleanCategory: string;
  pesoUnitarioKg: number;
  piezasSemanalesBase: number;
  piezasVentaSemanal: number;
  piezasProteccionSemanal: number;
  piezasSemanalesProyectadas: number; // Producción objetivo (Venta + Protección Inventario o Override)
  kgVentaSemanal: number;
  kgProteccionSemanal: number;
  kgSemanalesProyectados: number;
  montoVentaBase: number;
  montoVentaProyectada: number;
  empaques: string[];
  etiqueta: string;
  adicionales: string[];
  porcentajeCategoria: number;
  porDia: Record<ForecastDayName, DailyProductForecast>;
}

export interface CategoryProductionForecast {
  categoria: string;
  cleanCategoria: string;
  kgVentaProyectados: number;
  kgProteccion: number;
  kgProyectados: number;
  piezasVentaProyectadas: number;
  piezasProteccion: number;
  piezasProyectadas: number;
  montoVentaProyectada: number;
  porcentajeDelTotal: number;
  litrosLecheRequeridos: number;
  rendimientoLitrosPorKg: number;
  porDia: Record<ForecastDayName, DailyCategoryForecast>;
  productos: ProductDemandItem[];
}

export interface SupplyRequirementItem {
  nombre: string;
  tipo: 'ingrediente' | 'empaque' | 'etiqueta';
  tipoLabel: string;
  unidadBase: string;
  proveedor: string;
  costoUnitario: number;
  stockActual: number;
  consumoSemanal: number;
  consumoDiario: number;
  stockSeguridad: number; // Abasto para 2 a 3 días mientras llega el camión
  abastoMinimoCiclo: number; // Consumo semanal + Stock de seguridad
  diasCobertura: number;
  estatusAbasto: 'critico' | 'riesgo' | 'optimo';
  estatusLabel: string;
  compraSugerida: number;
  presentacionCompra?: string;
  unidadesEmpaqueCompra?: number;
  costoEstimadoCompra: number;
  usadoEnCategorias: string[];
}

export interface ProviderPurchaseSummary {
  proveedor: string;
  totalItems: number;
  itemsRequeridos: number;
  itemsCriticos: number;
  itemsRiesgo: number;
  costoTotalOrden: number;
  items: SupplyRequirementItem[];
}

export type ForecastPeriodType = 'last_2_weeks' | 'last_4_weeks' | 'last_8_weeks' | 'last_12_weeks' | 'since_june' | 'last_week';

export interface ExcludedForecastDay {
  fecha: string;
  dia: ForecastDayName;
  motivo: 'festivo_sin_venta' | 'dia_atipico_bajo' | 'dia_en_curso';
  motivoLabel: string;
  piezasDia: number;
  medianaDia: number;
}

export interface ForecastResponse {
  periodType: ForecastPeriodType;
  periodLabel: string;
  periodStartDate: string;
  leadTimeDays: number;
  safetyDays: number;
  growthFactor: number;
  inventoryBufferPct: number;
  excludedDays: ExcludedForecastDay[];
  validDaysByWeekday: Record<ForecastDayName, number>;
  fechaCalculo: string;
  kpis: {
    totalKgVenta: number;
    totalKgProteccion: number;
    totalKgProduccion: number;
    totalPiezasVenta: number;
    totalPiezasProteccion: number;
    totalPiezasProduccion: number;
    totalMontoVentaProyectada: number;
    totalLitrosLeche: number;
    totalCategorias: number;
    totalProductosActivos: number;
    totalInsumosAlerta: number;
    costoTotalComprasSugeridas: number;
    coberturaPromedioDias: number;
  };
  dailyBreakdown: DailyForecastSummary[];
  productionByCategory: CategoryProductionForecast[];
  suppliesForecast: SupplyRequirementItem[];
  purchasesByProvider: ProviderPurchaseSummary[];
  manualOverrides?: Record<string, number>;
}

// Rendimientos promedio de leche por kg de producto según categoría (Litros leche / Kg queso)
const LECHE_YIELDS_BY_CAT: Record<string, number> = {
  panela: 8.5,
  fresco: 8.5,
  ranchero: 8.5,
  oaxaca: 9.5,
  asadero: 9.5,
  adobera: 9.5,
  mozzarella: 9.0,
  pizzero: 9.0,
  manchego: 10.0,
  chihuahua: 10.0,
  cheddar: 10.0,
  crema: 3.5,
  jocoque: 3.5,
  mantequilla: 14.0,
  yogurt: 1.0,
  cotija: 10.0,
  requeson: 4.0
};

// Dosis estándar de ingredientes por kg de queso
const INGREDIENTS_DOSAGE_PER_KG: Record<string, number> = {
  'sal refinada': 0.022,
  'sal de grano': 0.022,
  'ácido cítrico': 0.0018,
  'citrato': 0.002,
  'benzoato': 0.0005,
  'cloruro de calcio': 0.0025,
  'cuajo': 0.0003,
  'azucar': 0.05
};

const JS_DOW_TO_FORECAST_DAY: Record<number, ForecastDayName | null> = {
  0: null, // Domingo: sin reparto regular
  1: 'Lunes',
  2: 'Martes',
  3: 'Miércoles',
  4: 'Jueves',
  5: 'Viernes',
  6: 'Sábado'
};

/**
 * Reparte un entero `total` entre los 6 días (Lunes–Sábado) proporcionalmente a `weights`
 * mediante el método de resto mayor (Hamilton) para que la suma diaria sea SIEMPRE exacta.
 */
function apportionIntegersByDay(
  total: number,
  weights: Record<ForecastDayName, number>
): Record<ForecastDayName, number> {
  const result: Record<ForecastDayName, number> = {
    Lunes: 0,
    Martes: 0,
    Miércoles: 0,
    Jueves: 0,
    Viernes: 0,
    Sábado: 0
  };
  const target = Math.max(0, Math.round(total));
  if (target <= 0) return result;

  const weightSum = FORECAST_DAYS.reduce((s, d) => s + Math.max(0, Number(weights[d]) || 0), 0);
  const rawShares = FORECAST_DAYS.map((d) => {
    const share = weightSum > 0 ? (Math.max(0, Number(weights[d]) || 0) / weightSum) * target : target / FORECAST_DAYS.length;
    const fl = Math.floor(share);
    return { day: d, floor: fl, rem: share - fl };
  });

  let assigned = 0;
  for (const item of rawShares) {
    result[item.day] = item.floor;
    assigned += item.floor;
  }

  let remaining = target - assigned;
  rawShares.sort((a, b) => b.rem - a.rem);
  for (let i = 0; i < remaining && i < rawShares.length; i++) {
    result[rawShares[i].day] += 1;
  }

  return result;
}

function emptyDailyCatMap(): Record<ForecastDayName, DailyCategoryForecast> {
  const out = {} as Record<ForecastDayName, DailyCategoryForecast>;
  for (const d of FORECAST_DAYS) {
    out[d] = {
      piezasVenta: 0,
      piezasProteccion: 0,
      piezasProduccion: 0,
      kgVenta: 0,
      kgProteccion: 0,
      kgProduccion: 0,
      litrosLeche: 0,
      montoVenta: 0
    };
  }
  return out;
}

export async function calculateProductionForecast(options: {
  period?: ForecastPeriodType;
  leadTimeDays?: number;
  safetyDays?: number;
  growthFactor?: number;
  inventoryBufferPct?: number;
  manualOverrides?: Record<string, number>;
  forceRefresh?: boolean;
}): Promise<ForecastResponse> {
  const period: ForecastPeriodType = options.period || 'last_12_weeks';
  const leadTimeDays = Math.max(1.0, options.leadTimeDays ?? 2.5);
  const safetyDays = Math.max(1.0, options.safetyDays ?? 2.5);
  // Demanda fijada al 100% (1.0) hasta junio 2027 (año completo de operación Odoo POS al 100%)
  const growthFactor = 1.0;
  const inventoryBufferPct = Math.max(0, Math.min(50, options.inventoryBufferPct ?? 10));
  const bufferMultiplier = 1 + inventoryBufferPct / 100;
  const manualOverrides = options.manualOverrides || {};

  // Check file cache if not forceRefresh and no manual overrides
  if (!options.forceRefresh && Object.keys(manualOverrides).length === 0 && fs.existsSync(FORECAST_CACHE_FILE)) {
    try {
      const cached = JSON.parse(fs.readFileSync(FORECAST_CACHE_FILE, 'utf8'));
      const cacheAgeMs = Date.now() - new Date(cached.fechaCalculo).getTime();
      if (
        cacheAgeMs < 10 * 60 * 1000 &&
        cached.periodType === period &&
        cached.leadTimeDays === leadTimeDays &&
        cached.growthFactor === growthFactor &&
        cached.inventoryBufferPct === inventoryBufferPct &&
        Array.isArray(cached.dailyBreakdown) &&
        cached.dailyBreakdown.length === FORECAST_DAYS.length &&
        Array.isArray(cached.excludedDays)
      ) {
        return cached;
      }
    } catch {
      // ignore cache error
    }
  }

  // 1. Determine date range in Odoo (Mexico City timezone)
  const now = new Date();
  const mxParts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Mexico_City',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(now);
  const mxY = mxParts.find((p) => p.type === 'year')?.value || String(now.getUTCFullYear());
  const mxM = mxParts.find((p) => p.type === 'month')?.value || String(now.getUTCMonth() + 1).padStart(2, '0');
  const mxD = mxParts.find((p) => p.type === 'day')?.value || String(now.getUTCDate()).padStart(2, '0');
  const todayMxStr = `${mxY}-${mxM}-${mxD}`;
  const todayUtcMs = Date.UTC(Number(mxY), Number(mxM) - 1, Number(mxD));

  let startDateStr = '';
  let dividerWeeks = 12.0;
  let periodLabel = 'Últimas 12 Semanas (Trimestre)';

  if (period === 'since_june') {
    startDateStr = '2026-06-01';
    const juneMs = Date.UTC(2026, 5, 1);
    dividerWeeks = Math.max(1, Math.round((todayUtcMs - juneMs) / (7 * 86400000)));
    periodLabel = 'Histórico Odoo 100% (Desde Jun 2026)';
  } else if (period === 'last_8_weeks') {
    startDateStr = new Date(todayUtcMs - 56 * 86400000).toISOString().slice(0, 10);
    dividerWeeks = 8.0;
    periodLabel = 'Últimas 8 Semanas (2 Meses)';
  } else if (period === 'last_4_weeks') {
    startDateStr = new Date(todayUtcMs - 28 * 86400000).toISOString().slice(0, 10);
    dividerWeeks = 4.0;
    periodLabel = 'Últimas 4 Semanas (1 Mes)';
  } else if (period === 'last_2_weeks') {
    startDateStr = new Date(todayUtcMs - 14 * 86400000).toISOString().slice(0, 10);
    dividerWeeks = 2.0;
    periodLabel = 'Últimas 2 Semanas';
  } else if (period === 'last_week') {
    startDateStr = new Date(todayUtcMs - 7 * 86400000).toISOString().slice(0, 10);
    dividerWeeks = 1.0;
    periodLabel = 'Última Semana (7 Días)';
  } else {
    // Default: last_12_weeks (84 días)
    startDateStr = new Date(todayUtcMs - 84 * 86400000).toISOString().slice(0, 10);
    dividerWeeks = 12.0;
    periodLabel = 'Últimas 12 Semanas (Trimestre)';
  }

  // 2. Fetch sales from Odoo pos.order.line grouped by product + calendar day (MX timezone)
  let dailyGroupedRows: any[] = [];
  let fallbackTotalRows: any[] = [];
  try {
    dailyGroupedRows = await executeKw(
      'pos.order.line',
      'read_group',
      [
        [['create_date', '>=', startDateStr]],
        ['qty:sum', 'price_subtotal_incl:sum'],
        ['product_id', 'create_date:day']
      ],
      {
        lazy: false,
        context: { tz: 'America/Mexico_City' }
      }
    );
  } catch (err: any) {
    console.warn('[productionForecastService] Daily read_group fallback to product-only:', err.message);
    try {
      fallbackTotalRows = await executeKw('pos.order.line', 'read_group', [
        [['create_date', '>=', startDateStr]],
        ['qty:sum', 'price_subtotal_incl:sum'],
        ['product_id'],
        0,
        250,
        'qty desc'
      ]);
    } catch (err2: any) {
      console.warn('[productionForecastService] Could not fetch Odoo sales:', err2.message);
    }
  }

  const isPromoOrDiscountLine = (name: string, amount: number): boolean => {
    const low = (name || '').toLowerCase();
    return (
      low.includes('$') ||
      low.includes('% de descuento') ||
      low.includes('por punto') ||
      low.includes('descuento') ||
      amount < 0
    );
  };

  // Pre-pass: detectar y excluir días festivos (0 venta), día en curso incompleto,
  // y días atípicos / medio turno (< 45% de la mediana de ese día de la semana)
  const excludedDateSet = new Set<string>();
  const excludedDays: ExcludedForecastDay[] = [];
  const totalQtyByCalendarDate = new Map<string, number>();

  if (Array.isArray(dailyGroupedRows) && dailyGroupedRows.length > 0) {
    for (const row of dailyGroupedRows) {
      if (!row.product_id) continue;
      const prodName = String(row.product_id[1] || '').trim();
      const qty = Number(row.qty) || 0;
      const amt = Number(row.price_subtotal_incl) || 0;
      if (qty <= 0 || isPromoOrDiscountLine(prodName, amt)) continue;

      const isoFrom = String(row.__range?.['create_date:day']?.from || '').slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(isoFrom)) continue;
      totalQtyByCalendarDate.set(isoFrom, (totalQtyByCalendarDate.get(isoFrom) || 0) + qty);
    }

    // Excluir el día en curso (aún no termina de vender y sesgaría ese día de la semana a la baja)
    if (totalQtyByCalendarDate.has(todayMxStr)) {
      const [y, m, d] = todayMxStr.split('-').map(Number);
      const dow = JS_DOW_TO_FORECAST_DAY[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
      excludedDateSet.add(todayMxStr);
      if (dow) {
        excludedDays.push({
          fecha: todayMxStr,
          dia: dow,
          motivo: 'dia_en_curso',
          motivoLabel: 'Día en curso (cierre pendiente)',
          piezasDia: Math.round(totalQtyByCalendarDate.get(todayMxStr) || 0),
          medianaDia: 0
        });
      }
    }

    // Recorrer todas las fechas calendario (startDateStr .. ayer) para detectar:
    // 1) Festivos cerrados (0 ventas en día laboral Lun–Sáb, ej. 25 dic / 1 ene)
    // 2) Días atípicos / parciales (< 45% de la mediana histórica de ese día de la semana)
    const datesWithSalesByDow: Record<ForecastDayName, { iso: string; qty: number }[]> = {
      Lunes: [],
      Martes: [],
      Miércoles: [],
      Jueves: [],
      Viernes: [],
      Sábado: []
    };
    const allCalendarDatesByDow: Record<ForecastDayName, string[]> = {
      Lunes: [],
      Martes: [],
      Miércoles: [],
      Jueves: [],
      Viernes: [],
      Sábado: []
    };

    const [sy, sm, sd] = startDateStr.split('-').map(Number);
    for (let t = Date.UTC(sy, sm - 1, sd); t < todayUtcMs; t += 86400000) {
      const dt = new Date(t);
      const iso = dt.toISOString().slice(0, 10);
      const dow = JS_DOW_TO_FORECAST_DAY[dt.getUTCDay()];
      if (!dow) continue;
      allCalendarDatesByDow[dow].push(iso);
      const q = totalQtyByCalendarDate.get(iso) || 0;
      if (q > 0) {
        datesWithSalesByDow[dow].push({ iso, qty: q });
      }
    }

    for (const dow of FORECAST_DAYS) {
      const activeArr = [...datesWithSalesByDow[dow]].sort((a, b) => a.qty - b.qty);
      const medianQty = activeArr.length > 0 ? activeArr[Math.floor(activeArr.length / 2)].qty : 0;
      const minNormalThreshold = medianQty * 0.45;

      // Solo aplicamos filtro de outliers si tenemos al menos 3 días de muestra para ese día
      for (const iso of allCalendarDatesByDow[dow]) {
        const q = totalQtyByCalendarDate.get(iso) || 0;
        if (q <= 0) {
          excludedDateSet.add(iso);
          excludedDays.push({
            fecha: iso,
            dia: dow,
            motivo: 'festivo_sin_venta',
            motivoLabel: 'Festivo / Sin operación (0 ventas)',
            piezasDia: 0,
            medianaDia: Math.round(medianQty)
          });
        } else if (activeArr.length >= 3 && medianQty > 0 && q < minNormalThreshold) {
          excludedDateSet.add(iso);
          excludedDays.push({
            fecha: iso,
            dia: dow,
            motivo: 'dia_atipico_bajo',
            motivoLabel: 'Día festivo o parcial (<45% del promedio)',
            piezasDia: Math.round(q),
            medianaDia: Math.round(medianQty)
          });
        }
      }
    }

    // Ordenar días excluidos del más reciente al más antiguo
    excludedDays.sort((a, b) => b.fecha.localeCompare(a.fecha));
  }

  // Track active NORMAL calendar dates sampled per weekday (excluyendo festivos/atípicos/hoy)
  const sampledDatesByDay: Record<ForecastDayName, Set<string>> = {
    Lunes: new Set(),
    Martes: new Set(),
    Miércoles: new Set(),
    Jueves: new Set(),
    Viernes: new Set(),
    Sábado: new Set()
  };

  interface RawProductAgg {
    productId: number;
    productName: string;
    totalQty: number;
    totalAmount: number;
    qtyByDay: Record<ForecastDayName, number>;
    amountByDay: Record<ForecastDayName, number>;
  }

  const rawProductsMap = new Map<number, RawProductAgg>();
  const ensureProductAgg = (prodId: number, prodName: string): RawProductAgg => {
    let agg = rawProductsMap.get(prodId);
    if (!agg) {
      agg = {
        productId: prodId,
        productName: prodName,
        totalQty: 0,
        totalAmount: 0,
        qtyByDay: { Lunes: 0, Martes: 0, Miércoles: 0, Jueves: 0, Viernes: 0, Sábado: 0 },
        amountByDay: { Lunes: 0, Martes: 0, Miércoles: 0, Jueves: 0, Viernes: 0, Sábado: 0 }
      };
      rawProductsMap.set(prodId, agg);
    }
    return agg;
  };

  if (Array.isArray(dailyGroupedRows) && dailyGroupedRows.length > 0) {
    for (const row of dailyGroupedRows) {
      if (!row.product_id) continue;
      const prodId = Number(row.product_id[0]);
      const prodName = String(row.product_id[1] || '').trim();
      const qty = Number(row.qty) || 0;
      const amt = Number(row.price_subtotal_incl) || 0;

      if (qty <= 0 || isPromoOrDiscountLine(prodName, amt)) continue;

      const isoFrom = String(row.__range?.['create_date:day']?.from || '').slice(0, 10);
      if (isoFrom && excludedDateSet.has(isoFrom)) {
        // Omitir ventas de días festivos / atípicos / día en curso para no desplomar el pronóstico
        continue;
      }

      let dayName: ForecastDayName | null = null;
      if (/^\d{4}-\d{2}-\d{2}$/.test(isoFrom)) {
        const [y, m, d] = isoFrom.split('-').map(Number);
        const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
        dayName = JS_DOW_TO_FORECAST_DAY[dow] || null;
        if (dayName) {
          sampledDatesByDay[dayName].add(isoFrom);
        }
      }

      const agg = ensureProductAgg(prodId, prodName);
      agg.totalQty += qty;
      agg.totalAmount += amt;
      if (dayName) {
        agg.qtyByDay[dayName] += qty;
        agg.amountByDay[dayName] += amt;
      } else {
        agg.qtyByDay.Lunes += qty;
        agg.amountByDay.Lunes += amt;
      }
    }
  } else {
    // Fallback if daily read_group was unavailable
    for (const lg of fallbackTotalRows || []) {
      if (!lg.product_id) continue;
      const prodId = Number(lg.product_id[0]);
      const prodName = String(lg.product_id[1] || '').trim();
      const qty = Number(lg.qty) || 0;
      const amt = Number(lg.price_subtotal_incl) || 0;
      if (qty <= 0 || isPromoOrDiscountLine(prodName, amt)) continue;
      const agg = ensureProductAgg(prodId, prodName);
      agg.totalQty += qty;
      agg.totalAmount += amt;
      for (const d of FORECAST_DAYS) {
        agg.qtyByDay[d] += qty / FORECAST_DAYS.length;
        agg.amountByDay[d] += amt / FORECAST_DAYS.length;
      }
    }
  }

  // Active occurrences per weekday (e.g. 4 Tuesdays, 3 Fridays if one was a holiday)
  const occurrencesByDay: Record<ForecastDayName, number> = {
    Lunes: Math.max(1, sampledDatesByDay.Lunes.size || dividerWeeks),
    Martes: Math.max(1, sampledDatesByDay.Martes.size || dividerWeeks),
    Miércoles: Math.max(1, sampledDatesByDay.Miércoles.size || dividerWeeks),
    Jueves: Math.max(1, sampledDatesByDay.Jueves.size || dividerWeeks),
    Viernes: Math.max(1, sampledDatesByDay.Viernes.size || dividerWeeks),
    Sábado: Math.max(1, sampledDatesByDay.Sábado.size || dividerWeeks)
  };

  // Global weekday sales pattern (fallback weight if a SKU has sparse day data)
  const globalDayQtyWeights: Record<ForecastDayName, number> = {
    Lunes: 0,
    Martes: 0,
    Miércoles: 0,
    Jueves: 0,
    Viernes: 0,
    Sábado: 0
  };
  rawProductsMap.forEach((agg) => {
    for (const d of FORECAST_DAYS) {
      globalDayQtyWeights[d] += agg.qtyByDay[d] / occurrencesByDay[d];
    }
  });

  // 3. Load Master Products Catalog (Odoo / Google Sheets) & Production Config SKUs
  const masterCatalogMap = await getMasterProductsCatalog(Boolean(options.forceRefresh));
  const config = getProductionConfig();
  const configuredSkusMap = new Map<string, any>();
  (config.skus || []).forEach((s: any) => {
    configuredSkusMap.set(s.product.trim().toLowerCase(), s);
  });

  // Filter out non-dairy items (Abarrotes, cecina, refrescos, dulces)
  const nonDairyKeywords = [
    'cecina', 'cesina', 'galleta', 'dulce', 'besos', 'chimirica', 'salsa',
    'aderezo', 'refresco', 'agua', 'schweppes', 'bimbo', 'tortilla', 'tostada'
  ];

  // 4. Map & calculate demand per product (Weekly + Daily Mon–Sat + Inventory Protection Buffer)
  const productDemands: ProductDemandItem[] = [];

  rawProductsMap.forEach((agg) => {
    const prodId = agg.productId;
    const prodName = agg.productName;
    const norm = prodName.trim().toLowerCase();

    if (nonDairyKeywords.some((kw) => norm.includes(kw))) return;

    const skuMatch = configuredSkusMap.get(norm);
    const catalogMatch = masterCatalogMap.get(norm) || masterCatalogMap.get(`id_${prodId}`);

    let category = skuMatch?.category || catalogMatch?.odooCategory || '';
    let cleanCat = cleanCategoryName(category);

    if (!category || cleanCat === 'Otros Lácteos') {
      const inferred = inferCategoryFromName(prodName);
      if (inferred) {
        cleanCat = inferred;
        category = `All / Quesos / ${inferred}`;
      } else {
        cleanCat = 'Otros Lácteos';
        category = 'Otros Lácteos';
      }
    }

    // Resolve weight: Odoo catalog weight > skuMatch.peso > parseWeightFromTitle
    let pesoUnitarioKg =
      catalogMatch && Number(catalogMatch.weight) > 0
        ? Number(catalogMatch.weight)
        : skuMatch && Number(skuMatch.peso) > 0
        ? Number(skuMatch.peso)
        : parseWeightFromTitle(prodName);

    if (!pesoUnitarioKg || pesoUnitarioKg <= 0) pesoUnitarioKg = 1.0;

    // Average historical sales per weekday (unbiased by holidays/partial weeks)
    const avgQtyByDay = {} as Record<ForecastDayName, number>;
    const avgAmtByDay = {} as Record<ForecastDayName, number>;
    let weeklyAvgQtyFloat = 0;
    let weeklyAvgAmtFloat = 0;

    for (const d of FORECAST_DAYS) {
      const qd = agg.qtyByDay[d] / occurrencesByDay[d];
      const ad = agg.amountByDay[d] / occurrencesByDay[d];
      avgQtyByDay[d] = qd;
      avgAmtByDay[d] = ad;
      weeklyAvgQtyFloat += qd;
      weeklyAvgAmtFloat += ad;
    }

    const piezasSemanalesBase = Math.round(weeklyAvgQtyFloat);
    const montoVentaBase = Math.round(weeklyAvgAmtFloat);

    if (piezasSemanalesBase <= 0) return;

    const avgUnitPrice = weeklyAvgQtyFloat > 0 ? weeklyAvgAmtFloat / weeklyAvgQtyFloat : 0;

    // Projected weekly sales (before inventory protection)
    const piezasVentaSemanal = Math.max(0, Math.round(weeklyAvgQtyFloat * growthFactor));

    // Projected weekly production target (Sales + Inventory Protection %, or manual override)
    const override = manualOverrides[prodId] ?? manualOverrides[prodName];
    const piezasSemanalesProyectadas =
      override !== undefined
        ? Math.max(0, Math.round(Number(override)))
        : Math.max(0, Math.ceil(piezasVentaSemanal * bufferMultiplier));

    const piezasProteccionSemanal = Math.max(0, piezasSemanalesProyectadas - piezasVentaSemanal);

    // Apportion weekly sales & production pieces across Mon–Sat proportionally to this SKU's real daily pattern
    const dayWeights = weeklyAvgQtyFloat > 0 ? avgQtyByDay : globalDayQtyWeights;
    const ventaPzByDay = apportionIntegersByDay(piezasVentaSemanal, dayWeights);
    const prodPzByDay = apportionIntegersByDay(piezasSemanalesProyectadas, dayWeights);

    // Ensure every day has prodPz >= ventaPz whenever weekly prod >= weekly sales
    if (piezasSemanalesProyectadas >= piezasVentaSemanal) {
      let extraPool = 0;
      for (const d of FORECAST_DAYS) {
        if (prodPzByDay[d] < ventaPzByDay[d]) {
          extraPool += ventaPzByDay[d] - prodPzByDay[d];
          prodPzByDay[d] = ventaPzByDay[d];
        }
      }
      if (extraPool > 0) {
        const surplusDays = [...FORECAST_DAYS]
          .filter((d) => prodPzByDay[d] > ventaPzByDay[d])
          .sort((a, b) => (prodPzByDay[b] - ventaPzByDay[b]) - (prodPzByDay[a] - ventaPzByDay[a]));
        for (const d of surplusDays) {
          if (extraPool <= 0) break;
          const canTake = Math.min(extraPool, prodPzByDay[d] - ventaPzByDay[d]);
          prodPzByDay[d] -= canTake;
          extraPool -= canTake;
        }
      }
    }

    const porDia = {} as Record<ForecastDayName, DailyProductForecast>;
    let sumKgVenta = 0;
    let sumKgProd = 0;
    let sumMontoVenta = 0;

    for (const d of FORECAST_DAYS) {
      const pVenta = ventaPzByDay[d];
      const pProd = prodPzByDay[d];
      const pProt = Math.max(0, pProd - pVenta);
      const kgV = Number((pVenta * pesoUnitarioKg).toFixed(2));
      const kgP = Number((pProd * pesoUnitarioKg).toFixed(2));
      const kgPr = Number(Math.max(0, kgP - kgV).toFixed(2));
      const montoV = Math.round(pVenta * avgUnitPrice);

      porDia[d] = {
        piezasVenta: pVenta,
        piezasProteccion: pProt,
        piezasProduccion: pProd,
        kgVenta: kgV,
        kgProteccion: kgPr,
        kgProduccion: kgP,
        montoVenta: montoV
      };

      sumKgVenta += kgV;
      sumKgProd += kgP;
      sumMontoVenta += montoV;
    }

    const kgVentaSemanal = Number(sumKgVenta.toFixed(2));
    const kgSemanalesProyectados = Number(sumKgProd.toFixed(2));
    const kgProteccionSemanal = Number(Math.max(0, kgSemanalesProyectados - kgVentaSemanal).toFixed(2));

    productDemands.push({
      productId: prodId,
      productName: prodName,
      category,
      cleanCategory: cleanCat,
      pesoUnitarioKg,
      piezasSemanalesBase,
      piezasVentaSemanal,
      piezasProteccionSemanal,
      piezasSemanalesProyectadas,
      kgVentaSemanal,
      kgProteccionSemanal,
      kgSemanalesProyectados,
      montoVentaBase,
      montoVentaProyectada: sumMontoVenta,
      empaques: skuMatch?.empaques || catalogMatch?.empaques || [],
      etiqueta: skuMatch?.etiqueta || catalogMatch?.etiqueta || '',
      adicionales: skuMatch?.adicionales || [],
      porcentajeCategoria: 0,
      porDia
    });
  });

  // Total kg of all products
  const totalKgAll = productDemands.reduce((sum, p) => sum + p.kgSemanalesProyectados, 0);
  const totalKgVentaAll = productDemands.reduce((sum, p) => sum + p.kgVentaSemanal, 0);
  const totalKgProteccionAll = Math.max(0, totalKgAll - totalKgVentaAll);

  // 5. Group by Category (Weekly + Mon–Sat Daily)
  const categoryMap = new Map<string, {
    categoria: string;
    cleanCategoria: string;
    kgVentaProyectados: number;
    kgProteccion: number;
    kgProyectados: number;
    piezasVentaProyectadas: number;
    piezasProteccion: number;
    piezasProyectadas: number;
    montoVentaProyectada: number;
    porDia: Record<ForecastDayName, DailyCategoryForecast>;
    productos: ProductDemandItem[];
  }>();

  productDemands.forEach((p) => {
    const key = p.cleanCategory;
    if (!categoryMap.has(key)) {
      categoryMap.set(key, {
        categoria: p.category,
        cleanCategoria: key,
        kgVentaProyectados: 0,
        kgProteccion: 0,
        kgProyectados: 0,
        piezasVentaProyectadas: 0,
        piezasProteccion: 0,
        piezasProyectadas: 0,
        montoVentaProyectada: 0,
        porDia: emptyDailyCatMap(),
        productos: []
      });
    }
    const cat = categoryMap.get(key)!;
    cat.kgVentaProyectados += p.kgVentaSemanal;
    cat.kgProteccion += p.kgProteccionSemanal;
    cat.kgProyectados += p.kgSemanalesProyectados;
    cat.piezasVentaProyectadas += p.piezasVentaSemanal;
    cat.piezasProteccion += p.piezasProteccionSemanal;
    cat.piezasProyectadas += p.piezasSemanalesProyectadas;
    cat.montoVentaProyectada += p.montoVentaProyectada;
    cat.productos.push(p);

    for (const d of FORECAST_DAYS) {
      const pd = p.porDia[d];
      const cd = cat.porDia[d];
      cd.piezasVenta += pd.piezasVenta;
      cd.piezasProteccion += pd.piezasProteccion;
      cd.piezasProduccion += pd.piezasProduccion;
      cd.kgVenta += pd.kgVenta;
      cd.kgProteccion += pd.kgProteccion;
      cd.kgProduccion += pd.kgProduccion;
      cd.montoVenta += pd.montoVenta;
    }
  });

  // Calculate percentages and milk yield per category (weekly & daily)
  let totalLitrosLeche = 0;
  const productionByCategory: CategoryProductionForecast[] = Array.from(categoryMap.values()).map((cat) => {
    cat.kgVentaProyectados = Number(cat.kgVentaProyectados.toFixed(2));
    cat.kgProteccion = Number(cat.kgProteccion.toFixed(2));
    cat.kgProyectados = Number(cat.kgProyectados.toFixed(2));
    const porcentajeDelTotal = totalKgAll > 0 ? Number(((cat.kgProyectados / totalKgAll) * 100).toFixed(1)) : 0;

    // Detect milk yield
    const normKey = cat.cleanCategoria.toLowerCase();
    let rendimiento = 9.0;
    for (const [k, y] of Object.entries(LECHE_YIELDS_BY_CAT)) {
      if (normKey.includes(k)) {
        rendimiento = y;
        break;
      }
    }

    let litrosCatSum = 0;
    for (const d of FORECAST_DAYS) {
      const cd = cat.porDia[d];
      cd.kgVenta = Number(cd.kgVenta.toFixed(2));
      cd.kgProteccion = Number(cd.kgProteccion.toFixed(2));
      cd.kgProduccion = Number(cd.kgProduccion.toFixed(2));
      cd.litrosLeche = Math.round(cd.kgProduccion * rendimiento);
      litrosCatSum += cd.litrosLeche;
    }

    const litrosLeche = litrosCatSum;
    totalLitrosLeche += litrosLeche;

    // Update product category percentages
    cat.productos.forEach((prod) => {
      prod.porcentajeCategoria =
        cat.kgProyectados > 0
          ? Number(((prod.kgSemanalesProyectados / cat.kgProyectados) * 100).toFixed(1))
          : 0;
    });

    // Sort products by kg desc
    cat.productos.sort((a, b) => b.kgSemanalesProyectados - a.kgSemanalesProyectados);

    return {
      categoria: cat.categoria,
      cleanCategoria: cat.cleanCategoria,
      kgVentaProyectados: cat.kgVentaProyectados,
      kgProteccion: cat.kgProteccion,
      kgProyectados: cat.kgProyectados,
      piezasVentaProyectadas: cat.piezasVentaProyectadas,
      piezasProteccion: cat.piezasProteccion,
      piezasProyectadas: cat.piezasProyectadas,
      montoVentaProyectada: Math.round(cat.montoVentaProyectada),
      porcentajeDelTotal,
      litrosLecheRequeridos: litrosLeche,
      rendimientoLitrosPorKg: rendimiento,
      porDia: cat.porDia,
      productos: cat.productos
    };
  });

  // Sort categories by kg desc
  productionByCategory.sort((a, b) => b.kgProyectados - a.kgProyectados);

  // 5b. Build top-level dailyBreakdown (Lunes → Sábado) with per-category slices
  const dailyBreakdown: DailyForecastSummary[] = FORECAST_DAYS.map((dia) => {
    let piezasVenta = 0;
    let piezasProteccion = 0;
    let piezasProduccion = 0;
    let kgVenta = 0;
    let kgProteccion = 0;
    let kgProduccion = 0;
    let litrosLeche = 0;
    let montoVenta = 0;
    const categorias: DailyForecastCategorySlice[] = [];

    for (const cat of productionByCategory) {
      const cd = cat.porDia[dia];
      const activeProds = cat.productos.filter((p) => p.porDia[dia].piezasProduccion > 0 || p.porDia[dia].piezasVenta > 0).length;

      piezasVenta += cd.piezasVenta;
      piezasProteccion += cd.piezasProteccion;
      piezasProduccion += cd.piezasProduccion;
      kgVenta += cd.kgVenta;
      kgProteccion += cd.kgProteccion;
      kgProduccion += cd.kgProduccion;
      litrosLeche += cd.litrosLeche;
      montoVenta += cd.montoVenta;

      if (cd.piezasProduccion > 0 || cd.piezasVenta > 0) {
        categorias.push({
          categoria: cat.categoria,
          cleanCategoria: cat.cleanCategoria,
          piezasVenta: cd.piezasVenta,
          piezasProteccion: cd.piezasProteccion,
          piezasProduccion: cd.piezasProduccion,
          kgVenta: cd.kgVenta,
          kgProteccion: cd.kgProteccion,
          kgProduccion: cd.kgProduccion,
          litrosLeche: cd.litrosLeche,
          montoVenta: cd.montoVenta,
          productosActivos: activeProds
        });
      }
    }

    categorias.sort((a, b) => b.kgProduccion - a.kgProduccion);

    const kgProdRound = Number(kgProduccion.toFixed(2));
    return {
      dia,
      shortDia: DAY_SHORT[dia],
      diasMuestreados: sampledDatesByDay[dia].size,
      porcentajeSemana: totalKgAll > 0 ? Number(((kgProdRound / totalKgAll) * 100).toFixed(1)) : 0,
      piezasVenta,
      piezasProteccion,
      piezasProduccion,
      kgVenta: Number(kgVenta.toFixed(2)),
      kgProteccion: Number(kgProteccion.toFixed(2)),
      kgProduccion: kgProdRound,
      litrosLeche,
      montoVenta: Math.round(montoVenta),
      categorias
    };
  });

  // 6. Insumos Explosion (BOM) & Inventory Comparison (uses production target WITH +10% protection)
  const suppliesInventory = getSuppliesInventory();
  const currentStockMap = new Map<string, any>();
  (suppliesInventory.supplies || []).forEach((s) => {
    currentStockMap.set(s.nombre.trim().toLowerCase(), s);
  });

  const requirementsMap = new Map<string, {
    nombre: string;
    tipo: 'ingrediente' | 'empaque' | 'etiqueta';
    unidadBase: string;
    consumoSemanal: number;
    usadoEnCategorias: Set<string>;
  }>();

  const addRequirement = (
    nombre: string,
    tipo: 'ingrediente' | 'empaque' | 'etiqueta',
    unidadBase: string,
    cantidad: number,
    categoria: string
  ) => {
    if (!nombre || cantidad <= 0) return;
    const norm = nombre.trim().toLowerCase();
    if (!requirementsMap.has(norm)) {
      requirementsMap.set(norm, {
        nombre: nombre.trim(),
        tipo,
        unidadBase,
        consumoSemanal: 0,
        usadoEnCategorias: new Set()
      });
    }
    const item = requirementsMap.get(norm)!;
    item.consumoSemanal += cantidad;
    item.usadoEnCategorias.add(categoria);
  };

  // 6.1 Milk requirement
  addRequirement('Leche Entera de Vaca', 'ingrediente', 'lt', totalLitrosLeche, 'Todas las tinas');

  // 6.2 Raw Ingredients from category volume
  productionByCategory.forEach((cat) => {
    const kgCat = cat.kgProyectados;
    const catNorm = cat.cleanCategoria.toLowerCase();

    (config.ingredients || []).forEach((ing: any) => {
      if (!ing.isIngredient) return;
      const ingNorm = ing.name.trim().toLowerCase();

      const applies = (ing.applicableCategories || []).some((ac: string) => {
        const cleanAc = cleanCategoryName(ac).toLowerCase();
        return catNorm.includes(cleanAc) || cleanAc.includes(catNorm);
      });

      if (applies) {
        let dosage = INGREDIENTS_DOSAGE_PER_KG[ingNorm] || 0.002;
        if (ingNorm.includes('sal')) dosage = 0.022;
        if (ingNorm.includes('cloruro')) dosage = 0.0025;
        if (ingNorm.includes('cuajo')) dosage = 0.0003;
        if (ingNorm.includes('ácido') || ingNorm.includes('acido')) dosage = 0.0018;
        if (ingNorm.includes('benzoato')) dosage = 0.0005;

        const needed = kgCat * dosage;
        addRequirement(ing.name, 'ingrediente', ing.baseUnit || 'kg', needed, cat.cleanCategoria);
      }
    });
  });

  // 6.3 Packaging & Labels from SKUs
  productDemands.forEach((p) => {
    const pieces = p.piezasSemanalesProyectadas;
    if (pieces <= 0) return;

    (p.empaques || []).forEach((emp) => {
      if (emp) {
        addRequirement(emp, 'empaque', 'pz', pieces, p.cleanCategory);
      }
    });

    if (p.etiqueta) {
      addRequirement(p.etiqueta, 'etiqueta', 'pz', pieces, p.cleanCategory);
    }
  });

  // 7. Calculate Supplies & Purchases Planning (Lead time 2.5 days, 6-day operating cycle)
  const suppliesForecast: SupplyRequirementItem[] = [];

  requirementsMap.forEach((req) => {
    const norm = req.nombre.trim().toLowerCase();
    const stockInfo = currentStockMap.get(norm);

    const configIng = (config.ingredients || []).find((i: any) => i.name.trim().toLowerCase() === norm);
    const unitCost = Number(stockInfo?.costoUnitario) || Number(configIng?.unitCost) || 0;
    const proveedor = stockInfo?.proveedor || configIng?.provider || 'TASSA';
    const presentacionCompra = configIng?.empaquePresentation || stockInfo?.unidadBase || req.unidadBase;

    const consumoSemanal = Number(req.consumoSemanal.toFixed(2));
    const consumoDiario = Number((consumoSemanal / 6).toFixed(2));

    const stockSeguridad = Number((consumoDiario * safetyDays).toFixed(2));
    const abastoMinimoCiclo = Number((consumoSemanal + stockSeguridad).toFixed(2));
    const stockActual = Number((stockInfo?.stockActual || 0).toFixed(2));

    const diasCobertura =
      consumoDiario > 0
        ? Number(Math.max(0, stockActual / consumoDiario).toFixed(1))
        : 999;

    let estatusAbasto: 'critico' | 'riesgo' | 'optimo' = 'optimo';
    let estatusLabel = 'Abasto Garantizado';

    if (diasCobertura < leadTimeDays) {
      estatusAbasto = 'critico';
      estatusLabel = 'Desabasto Inminente (< 3 días)';
    } else if (diasCobertura < 6.0 + leadTimeDays) {
      estatusAbasto = 'riesgo';
      estatusLabel = 'Reorden Semanal Necesario';
    }

    let compraSugerida = 0;
    if (stockActual < abastoMinimoCiclo) {
      const faltanteNeto = abastoMinimoCiclo - stockActual;
      const packSize =
        configIng?.empaqueCost && configIng?.empaquePresentation
          ? parseFloat(configIng.empaquePresentation.match(/(\d+(?:\.\d+)?)/)?.[1] || '1')
          : 1;

      if (packSize > 1) {
        const bultos = Math.ceil(faltanteNeto / packSize);
        compraSugerida = bultos * packSize;
      } else {
        compraSugerida = Math.ceil(faltanteNeto);
      }
    }

    const costoEstimadoCompra = Number((compraSugerida * unitCost).toFixed(2));

    let tipoLabel = 'Materia Prima / Insumo';
    if (req.tipo === 'empaque') tipoLabel = 'Empaque / Contenedor';
    if (req.tipo === 'etiqueta') tipoLabel = 'Etiqueta';

    suppliesForecast.push({
      nombre: req.nombre,
      tipo: req.tipo,
      tipoLabel,
      unidadBase: req.unidadBase,
      proveedor,
      costoUnitario: unitCost,
      stockActual,
      consumoSemanal,
      consumoDiario,
      stockSeguridad,
      abastoMinimoCiclo,
      diasCobertura,
      estatusAbasto,
      estatusLabel,
      compraSugerida,
      presentacionCompra,
      costoEstimadoCompra,
      usadoEnCategorias: Array.from(req.usadoEnCategorias)
    });
  });

  suppliesForecast.sort((a, b) => {
    const prio = { critico: 0, riesgo: 1, optimo: 2 };
    if (prio[a.estatusAbasto] !== prio[b.estatusAbasto]) {
      return prio[a.estatusAbasto] - prio[b.estatusAbasto];
    }
    return b.consumoSemanal - a.consumoSemanal;
  });

  // 8. Group Purchases by Provider
  const providerMap = new Map<string, ProviderPurchaseSummary>();

  suppliesForecast.forEach((item) => {
    const prov = item.proveedor || 'TASSA';
    if (!providerMap.has(prov)) {
      providerMap.set(prov, {
        proveedor: prov,
        totalItems: 0,
        itemsRequeridos: 0,
        itemsCriticos: 0,
        itemsRiesgo: 0,
        costoTotalOrden: 0,
        items: []
      });
    }
    const summary = providerMap.get(prov)!;
    summary.totalItems++;
    if (item.compraSugerida > 0) {
      summary.itemsRequeridos++;
      summary.costoTotalOrden += item.costoEstimadoCompra;
    }
    if (item.estatusAbasto === 'critico') summary.itemsCriticos++;
    if (item.estatusAbasto === 'riesgo') summary.itemsRiesgo++;
    summary.items.push(item);
  });

  const purchasesByProvider: ProviderPurchaseSummary[] = Array.from(providerMap.values());
  purchasesByProvider.sort((a, b) => b.costoTotalOrden - a.costoTotalOrden);

  // 9. KPIs
  const totalPiezasVenta = productDemands.reduce((sum, p) => sum + p.piezasVentaSemanal, 0);
  const totalPiezas = productDemands.reduce((sum, p) => sum + p.piezasSemanalesProyectadas, 0);
  const totalPiezasProteccion = Math.max(0, totalPiezas - totalPiezasVenta);
  const totalMontoVentaProyectada = Math.round(productDemands.reduce((sum, p) => sum + p.montoVentaProyectada, 0));
  const totalInsumosAlerta = suppliesForecast.filter((s) => s.estatusAbasto !== 'optimo').length;
  const costoTotalCompras = suppliesForecast.reduce((sum, s) => sum + s.costoEstimadoCompra, 0);

  const activeDaysList = suppliesForecast.filter((s) => s.diasCobertura >= 0 && s.diasCobertura < 900).map((s) => s.diasCobertura);
  const coberturaPromedioDias =
    activeDaysList.length > 0
      ? Number(Math.max(0, activeDaysList.reduce((a, b) => a + b, 0) / activeDaysList.length).toFixed(1))
      : 6.0;

  const result: ForecastResponse = {
    periodType: period,
    periodLabel,
    periodStartDate: startDateStr,
    leadTimeDays,
    safetyDays,
    growthFactor,
    inventoryBufferPct,
    excludedDays,
    validDaysByWeekday: occurrencesByDay,
    fechaCalculo: new Date().toISOString(),
    kpis: {
      totalKgVenta: Number(totalKgVentaAll.toFixed(2)),
      totalKgProteccion: Number(totalKgProteccionAll.toFixed(2)),
      totalKgProduccion: Number(totalKgAll.toFixed(2)),
      totalPiezasVenta,
      totalPiezasProteccion,
      totalPiezasProduccion: totalPiezas,
      totalMontoVentaProyectada,
      totalLitrosLeche,
      totalCategorias: productionByCategory.length,
      totalProductosActivos: productDemands.length,
      totalInsumosAlerta,
      costoTotalComprasSugeridas: Number(costoTotalCompras.toFixed(2)),
      coberturaPromedioDias
    },
    dailyBreakdown,
    productionByCategory,
    suppliesForecast,
    purchasesByProvider,
    manualOverrides
  };

  try {
    fs.writeFileSync(FORECAST_CACHE_FILE, JSON.stringify(result, null, 2), 'utf8');
  } catch {
    // ignore
  }

  return result;
}

export function invalidateForecastCache(): void {
  try {
    if (fs.existsSync(FORECAST_CACHE_FILE)) {
      fs.unlinkSync(FORECAST_CACHE_FILE);
    }
  } catch {
    // ignore
  }
}
