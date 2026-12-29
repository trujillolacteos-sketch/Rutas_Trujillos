import { executeKw } from './odoo';
import { cleanCategoryName, inferCategoryFromName } from './productsSheetService';

export interface ReportKPIs {
  totalSales: number;
  totalPieces: number;
  totalOrders: number;
  ticketAvgAmount: number;
  ticketAvgPieces: number;
}

export interface ComparisonKPIs {
  current: ReportKPIs;
  previousPeriod: ReportKPIs;
  samePeriodLastYear: ReportKPIs;
  growthVsPrevious: {
    salesPct: number;
    salesDiff: number;
    piecesPct: number;
    piecesDiff: number;
    ordersPct: number;
    ordersDiff: number;
    ticketAmountPct: number;
    ticketPiecesPct: number;
  };
  growthVsLastYear: {
    salesPct: number;
    salesDiff: number;
    piecesPct: number;
    piecesDiff: number;
    ordersPct: number;
    ordersDiff: number;
    ticketAmountPct: number;
    ticketPiecesPct: number;
  };
}

export interface ChartDataPoint {
  label: string;
  dateKey: string;
  totalSales: number;
  totalPieces: number;
  orders: number;
  ticketAvgAmount: number;
  ticketAvgPieces: number;
}

export interface TopItem {
  id: number;
  name: string;
  pieces: number;
  amount: number;
  avgPrice: number;
  orderCount?: number;
  category?: string;
  sharePct?: number;
}

export interface CategorySummaryItem {
  name: string;
  pieces: number;
  amount: number;
  avgPrice: number;
  skuCount: number;
  sharePct: number;
}

export interface SalesReportResponse {
  periodType: 'weekly' | 'monthly' | 'yearly';
  periodLabel: string;
  selectedCategory: string;
  availableCategories: string[];
  currentRange: { start: string; end: string };
  previousRange: { start: string; end: string };
  lastYearRange: { start: string; end: string };
  kpis: ComparisonKPIs;
  dualAxisChart: ChartDataPoint[];
  comparisonSalesChart: {
    label: string;
    actual: number;
    anterior: number;
    anoPasado: number;
  }[];
  categorySummary: {
    byAmount: CategorySummaryItem[];
    byPieces: CategorySummaryItem[];
  };
  topProducts: {
    byAmount: TopItem[];
    byPieces: TopItem[];
  };
  topClients: {
    byAmount: TopItem[];
    byPieces: TopItem[];
  };
}

// In-memory cache with 5-minute TTL
const reportCache = new Map<string, { data: SalesReportResponse; timestamp: number }>();
const CACHE_TTL = 5 * 60 * 1000;

// In-memory product -> category index (10-minute TTL)
interface ProductCategoryIndex {
  productIdToCategory: Map<number, string>;
  productIdToName: Map<number, string>;
  categoryToProductIds: Map<string, number[]>;
  categoryLowerToCanonical: Map<string, string>;
  allCategories: string[];
  timestamp: number;
}

let productCategoryCache: ProductCategoryIndex | null = null;
const PRODUCT_CAT_TTL = 10 * 60 * 1000;

const GENERIC_CATEGORIES = new Set([
  'all',
  'otros lácteos',
  'otros lacteos',
  'quesos',
  'lácteos',
  'lacteos',
  'saleable',
  'consumable',
  'productos',
  'pos',
  'sin categoría',
  'sin categoria',
]);

function isDiscountOrPromoProduct(name: string): boolean {
  const n = (name || '').toLowerCase();
  return /descuento|por punto|redondeo|promoci[oó]n|cup[oó]n|recompensa|loyalty|discount|tarjeta de regalo|gift card/i.test(n);
}

function resolveProductCategory(productName: string, rawOdooCategory?: string): string {
  let cleaned = cleanCategoryName(rawOdooCategory || '');
  const cleanedLower = cleaned.toLowerCase();

  // Unify sub-categories that Odoo splits by presentation (e.g. "Yogurt / Yogurt Litro", "JocoqueJocoque medio")
  if (cleanedLower.startsWith('yogurt')) return 'Yogurt';
  if (cleanedLower.startsWith('jocoque')) return 'Jocoque';
  if (cleanedLower.startsWith('crema')) return 'Crema';
  if (cleanedLower.startsWith('mantequilla')) return 'Mantequilla';

  if (cleaned.includes('/')) {
    const parts = cleaned.split('/').map(p => p.trim()).filter(Boolean);
    if (parts.length > 0) {
      cleaned = parts[parts.length - 1];
    }
  }

  if (!cleaned || GENERIC_CATEGORIES.has(cleaned.toLowerCase())) {
    const inferred = inferCategoryFromName(productName);
    if (inferred) return inferred;
    if ((productName || '').toLowerCase().includes('yogurt')) return 'Yogurt';
  }
  return cleaned || 'Otros Lácteos';
}

async function getProductCategoryIndex(): Promise<ProductCategoryIndex> {
  if (productCategoryCache && Date.now() - productCategoryCache.timestamp < PRODUCT_CAT_TTL) {
    return productCategoryCache;
  }

  const products = await executeKw(
    'product.product',
    'search_read',
    [[['active', 'in', [true, false]]]],
    {
      fields: ['id', 'name', 'categ_id'],
      limit: 3000,
    }
  );

  const productIdToCategory = new Map<number, string>();
  const productIdToName = new Map<number, string>();
  const categoryToProductIds = new Map<string, number[]>();
  const categoryLowerToCanonical = new Map<string, string>();

  for (const p of products || []) {
    const id = Number(p.id);
    const name = String(p.name || 'Desconocido');
    if (isDiscountOrPromoProduct(name)) continue;

    const rawCat = Array.isArray(p.categ_id) ? String(p.categ_id[1] || '') : '';
    const cat = resolveProductCategory(name, rawCat);

    productIdToCategory.set(id, cat);
    productIdToName.set(id, name);

    const lower = cat.toLowerCase();
    const canonical = categoryLowerToCanonical.get(lower) || cat;
    categoryLowerToCanonical.set(lower, canonical);

    const list = categoryToProductIds.get(canonical) || [];
    list.push(id);
    categoryToProductIds.set(canonical, list);
  }

  const allCategories = Array.from(categoryToProductIds.keys()).sort((a, b) =>
    a.localeCompare(b, 'es')
  );

  productCategoryCache = {
    productIdToCategory,
    productIdToName,
    categoryToProductIds,
    categoryLowerToCanonical,
    allCategories,
    timestamp: Date.now(),
  };

  return productCategoryCache;
}

function buildCategorySummaryFromGroupedLines(
  groupedLines: any[],
  catIndex: ProductCategoryIndex
): {
  byAmount: CategorySummaryItem[];
  byPieces: CategorySummaryItem[];
  availableCategories: string[];
} {
  const catMap = new Map<string, { name: string; pieces: number; amount: number; skuIds: Set<number> }>();

  for (const row of groupedLines || []) {
    const prodId = Array.isArray(row.product_id) ? Number(row.product_id[0]) : 0;
    const prodName = Array.isArray(row.product_id) ? String(row.product_id[1] || '') : '';
    const qty = Number(row.qty || 0);
    const amount = Number(row.price_subtotal_incl || 0);

    if (!prodId || isDiscountOrPromoProduct(prodName)) continue;
    if (qty <= 0 && amount <= 0) continue;

    const catName =
      catIndex.productIdToCategory.get(prodId) ||
      resolveProductCategory(prodName, '');

    const prev = catMap.get(catName) || {
      name: catName,
      pieces: 0,
      amount: 0,
      skuIds: new Set<number>(),
    };
    prev.pieces += qty;
    prev.amount += amount;
    prev.skuIds.add(prodId);
    catMap.set(catName, prev);
  }

  const totalAmount = Array.from(catMap.values()).reduce((acc, c) => acc + Math.max(0, c.amount), 0);

  const items: CategorySummaryItem[] = Array.from(catMap.values()).map(c => ({
    name: c.name,
    pieces: Math.round(c.pieces),
    amount: Math.round(c.amount * 100) / 100,
    avgPrice: c.pieces > 0 ? Math.round((c.amount / c.pieces) * 100) / 100 : 0,
    skuCount: c.skuIds.size,
    sharePct: totalAmount > 0 ? Math.round((c.amount / totalAmount) * 1000) / 10 : 0,
  }));

  const byAmount = [...items].sort((a, b) => b.amount - a.amount);
  const byPieces = [...items].sort((a, b) => b.pieces - a.pieces);
  const availableCategories = byAmount.map(c => c.name);

  return { byAmount, byPieces, availableCategories };
}

function pad(n: number) {
  return n < 10 ? '0' + n : String(n);
}

function formatDateStr(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function getWeekNumber(d: Date): number {
  const date = new Date(d.getTime());
  date.setHours(0, 0, 0, 0);
  const startOfYear = new Date(date.getFullYear(), 0, 1);
  startOfYear.setHours(0, 0, 0, 0);
  const pastDaysOfYear = Math.round((date.getTime() - startOfYear.getTime()) / 86400000);
  return Math.floor((pastDaysOfYear + startOfYear.getDay()) / 7) + 1;
}

function getWeekRange(date: Date): { start: Date; end: Date } {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  const day = d.getDay();
  const diffToMonday = day === 0 ? -6 : 1 - day;
  const start = new Date(d);
  start.setDate(d.getDate() + diffToMonday);
  start.setHours(0, 0, 0, 0);

  const end = new Date(start);
  end.setDate(start.getDate() + 6);
  end.setHours(23, 59, 59, 999);
  return { start, end };
}

function getMonthRange(date: Date): { start: Date; end: Date } {
  const start = new Date(date.getFullYear(), date.getMonth(), 1, 0, 0, 0, 0);
  const end = new Date(date.getFullYear(), date.getMonth() + 1, 0, 23, 59, 59, 999);
  return { start, end };
}

function getYearRange(date: Date): { start: Date; end: Date } {
  const start = new Date(date.getFullYear(), 0, 1, 0, 0, 0, 0);
  const end = new Date(date.getFullYear(), 11, 31, 23, 59, 59, 999);
  return { start, end };
}

function calcGrowth(curr: number, prev: number) {
  const diff = curr - prev;
  const pct = prev > 0 ? (diff / prev) * 100 : (curr > 0 ? 100 : 0);
  return {
    diff: Math.round(diff * 100) / 100,
    pct: Math.round(pct * 10) / 10,
  };
}

function buildComparisonKPIs(
  currTotalSales: number,
  currTotalPieces: number,
  currOrderCount: number,
  prevTotalSales: number,
  prevTotalPieces: number,
  prevOrderCount: number,
  lastYearTotalSales: number,
  lastYearTotalPieces: number,
  lastYearOrderCount: number
): ComparisonKPIs {
  const currTicketAmount = currOrderCount > 0 ? currTotalSales / currOrderCount : 0;
  const prevTicketAmount = prevOrderCount > 0 ? prevTotalSales / prevOrderCount : 0;
  const lastYearTicketAmount = lastYearOrderCount > 0 ? lastYearTotalSales / lastYearOrderCount : 0;

  const currTicketPieces = currOrderCount > 0 ? currTotalPieces / currOrderCount : 0;
  const prevTicketPieces = prevOrderCount > 0 ? prevTotalPieces / prevOrderCount : 0;
  const lastYearTicketPieces = lastYearOrderCount > 0 ? lastYearTotalPieces / lastYearOrderCount : 0;

  return {
    current: {
      totalSales: Math.round(currTotalSales * 100) / 100,
      totalPieces: Math.round(currTotalPieces),
      totalOrders: currOrderCount,
      ticketAvgAmount: Math.round(currTicketAmount * 100) / 100,
      ticketAvgPieces: Math.round(currTicketPieces * 10) / 10,
    },
    previousPeriod: {
      totalSales: Math.round(prevTotalSales * 100) / 100,
      totalPieces: Math.round(prevTotalPieces),
      totalOrders: prevOrderCount,
      ticketAvgAmount: Math.round(prevTicketAmount * 100) / 100,
      ticketAvgPieces: Math.round(prevTicketPieces * 10) / 10,
    },
    samePeriodLastYear: {
      totalSales: Math.round(lastYearTotalSales * 100) / 100,
      totalPieces: Math.round(lastYearTotalPieces),
      totalOrders: lastYearOrderCount,
      ticketAvgAmount: Math.round(lastYearTicketAmount * 100) / 100,
      ticketAvgPieces: Math.round(lastYearTicketPieces * 10) / 10,
    },
    growthVsPrevious: {
      salesPct: calcGrowth(currTotalSales, prevTotalSales).pct,
      salesDiff: calcGrowth(currTotalSales, prevTotalSales).diff,
      piecesPct: calcGrowth(currTotalPieces, prevTotalPieces).pct,
      piecesDiff: calcGrowth(currTotalPieces, prevTotalPieces).diff,
      ordersPct: calcGrowth(currOrderCount, prevOrderCount).pct,
      ordersDiff: calcGrowth(currOrderCount, prevOrderCount).diff,
      ticketAmountPct: calcGrowth(currTicketAmount, prevTicketAmount).pct,
      ticketPiecesPct: calcGrowth(currTicketPieces, prevTicketPieces).pct,
    },
    growthVsLastYear: {
      salesPct: calcGrowth(currTotalSales, lastYearTotalSales).pct,
      salesDiff: calcGrowth(currTotalSales, lastYearTotalSales).diff,
      piecesPct: calcGrowth(currTotalPieces, lastYearTotalPieces).pct,
      piecesDiff: calcGrowth(currTotalPieces, lastYearTotalPieces).diff,
      ordersPct: calcGrowth(currOrderCount, lastYearOrderCount).pct,
      ordersDiff: calcGrowth(currOrderCount, lastYearOrderCount).diff,
      ticketAmountPct: calcGrowth(currTicketAmount, lastYearTicketAmount).pct,
      ticketPiecesPct: calcGrowth(currTicketPieces, lastYearTicketPieces).pct,
    },
  };
}

const MONTH_NAMES = [
  'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
  'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'
];

const DAY_NAMES = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];

export async function getSalesReport(
  type: 'weekly' | 'monthly' | 'yearly',
  targetDateStr?: string,
  routeId?: number,
  category?: string
): Promise<SalesReportResponse> {
  const targetDate = targetDateStr ? new Date(targetDateStr + (targetDateStr.includes('T') ? '' : 'T12:00:00')) : new Date();
  const catIndex = await getProductCategoryIndex();

  const rawCat = (category || '').trim();
  const isCategoryFiltered = rawCat !== '' && rawCat.toLowerCase() !== 'all';
  const canonicalCategory = isCategoryFiltered
    ? (catIndex.categoryLowerToCanonical.get(rawCat.toLowerCase()) || rawCat)
    : 'all';

  const baseCacheKey = `${type}_${formatDateStr(targetDate)}_${routeId || 'all'}`;
  const cacheKey = `${baseCacheKey}_${canonicalCategory}`;

  const cached = reportCache.get(cacheKey);
  if (cached && Date.now() - cached.timestamp < CACHE_TTL) {
    return cached.data;
  }

  let currStart: Date, currEnd: Date;
  let prevStart: Date, prevEnd: Date;
  let lastYearStart: Date, lastYearEnd: Date;
  let periodLabel = '';

  if (type === 'weekly') {
    const range = getWeekRange(targetDate);
    currStart = range.start;
    currEnd = range.end;

    prevStart = new Date(currStart);
    prevStart.setDate(prevStart.getDate() - 7);
    prevEnd = new Date(currEnd);
    prevEnd.setDate(prevEnd.getDate() - 7);

    lastYearStart = new Date(currStart);
    lastYearStart.setDate(lastYearStart.getDate() - 364);
    lastYearEnd = new Date(currEnd);
    lastYearEnd.setDate(lastYearEnd.getDate() - 364);

    periodLabel = `Semana ${getWeekNumber(currStart)} (${pad(currStart.getDate())} ${MONTH_NAMES[currStart.getMonth()].slice(0, 3)} - ${pad(currEnd.getDate())} ${MONTH_NAMES[currEnd.getMonth()].slice(0, 3)} ${currEnd.getFullYear()})`;
  } else if (type === 'monthly') {
    const range = getMonthRange(targetDate);
    currStart = range.start;
    currEnd = range.end;

    const prevMonthDate = new Date(currStart.getFullYear(), currStart.getMonth() - 1, 15);
    const prevRange = getMonthRange(prevMonthDate);
    prevStart = prevRange.start;
    prevEnd = prevRange.end;

    const lastYearDate = new Date(currStart.getFullYear() - 1, currStart.getMonth(), 15);
    const lastYearRange = getMonthRange(lastYearDate);
    lastYearStart = lastYearRange.start;
    lastYearEnd = lastYearRange.end;

    periodLabel = `${MONTH_NAMES[currStart.getMonth()]} ${currStart.getFullYear()}`;
  } else {
    const range = getYearRange(targetDate);
    currStart = range.start;
    currEnd = range.end;

    const prevYearDate = new Date(currStart.getFullYear() - 1, 5, 15);
    const prevRange = getYearRange(prevYearDate);
    prevStart = prevRange.start;
    prevEnd = prevRange.end;

    const lastYearDate = new Date(currStart.getFullYear() - 2, 5, 15);
    const lastYearRange = getYearRange(lastYearDate);
    lastYearStart = lastYearRange.start;
    lastYearEnd = lastYearRange.end;

    periodLabel = `Año ${currStart.getFullYear()}`;
  }

  // Build Odoo domains
  const buildOrderDomain = (start: Date, end: Date, extra: any[] = []) => {
    const d: any[] = [
      ['date_order', '>=', `${formatDateStr(start)} 00:00:00`],
      ['date_order', '<=', `${formatDateStr(end)} 23:59:59`],
      ['state', 'not in', ['draft', 'cancel']],
      ...extra,
    ];
    if (routeId) {
      d.push(['config_id', '=', routeId]);
    }
    return d;
  };

  const buildLineDomain = (start: Date, end: Date, productIds?: number[]) => {
    const d: any[] = [
      ['order_id.date_order', '>=', `${formatDateStr(start)} 00:00:00`],
      ['order_id.date_order', '<=', `${formatDateStr(end)} 23:59:59`],
      ['order_id.state', 'not in', ['draft', 'cancel']],
    ];
    if (routeId) {
      d.push(['order_id.config_id', '=', routeId]);
    }
    if (productIds) {
      d.push(['product_id', 'in', productIds.length > 0 ? productIds : [-1]]);
    }
    return d;
  };

  // Helper to obtain the period's available categories (for dropdown) when filtered by a single category
  const getAvailableCategoriesForPeriod = async (): Promise<string[]> => {
    const cachedAll = reportCache.get(`${baseCacheKey}_all`);
    if (cachedAll && Date.now() - cachedAll.timestamp < CACHE_TTL) {
      const list = [...cachedAll.data.availableCategories];
      if (isCategoryFiltered && !list.includes(canonicalCategory)) list.push(canonicalCategory);
      return list;
    }
    const groupedAll = await executeKw('pos.order.line', 'read_group', [
      buildLineDomain(currStart, currEnd),
      ['qty:sum', 'price_subtotal_incl:sum'],
      ['product_id'],
      0,
      1000,
      'price_subtotal_incl desc',
    ]);
    const summary = buildCategorySummaryFromGroupedLines(groupedAll || [], catIndex);
    const list = [...summary.availableCategories];
    if (isCategoryFiltered && !list.includes(canonicalCategory)) list.push(canonicalCategory);
    return list;
  };

  let response: SalesReportResponse;

  // =========================================================================
  // PATH B: FILTERED BY A SPECIFIC CATEGORY (All KPIs, charts & SKUs scoped!)
  // =========================================================================
  if (isCategoryFiltered) {
    const catProductIds = catIndex.categoryToProductIds.get(canonicalCategory) || [];
    const safeCatIds = catProductIds.length > 0 ? catProductIds : [-1];

    if (type === 'yearly') {
      const [
        currLineAgg,
        prevLineAgg,
        lastYearLineAgg,
        currOrderCount,
        prevOrderCount,
        lastYearOrderCount,
        currMonthsLines,
        prevMonthsLines,
        lyMonthsLines,
        currMonthsOrders,
        skuGroupedRes,
        availableCategories,
        currClientOrders,
        currCatLinesForClients,
      ] = await Promise.all([
        executeKw('pos.order.line', 'read_group', [buildLineDomain(currStart, currEnd, safeCatIds), ['qty:sum', 'price_subtotal_incl:sum'], []]),
        executeKw('pos.order.line', 'read_group', [buildLineDomain(prevStart, prevEnd, safeCatIds), ['qty:sum', 'price_subtotal_incl:sum'], []]),
        executeKw('pos.order.line', 'read_group', [buildLineDomain(lastYearStart, lastYearEnd, safeCatIds), ['qty:sum', 'price_subtotal_incl:sum'], []]),
        executeKw('pos.order', 'search_count', [buildOrderDomain(currStart, currEnd, [['lines.product_id', 'in', safeCatIds]])]),
        executeKw('pos.order', 'search_count', [buildOrderDomain(prevStart, prevEnd, [['lines.product_id', 'in', safeCatIds]])]),
        executeKw('pos.order', 'search_count', [buildOrderDomain(lastYearStart, lastYearEnd, [['lines.product_id', 'in', safeCatIds]])]),
        executeKw('pos.order.line', 'read_group', [buildLineDomain(currStart, currEnd, safeCatIds), ['qty:sum', 'price_subtotal_incl:sum'], ['create_date:month']]),
        executeKw('pos.order.line', 'read_group', [buildLineDomain(prevStart, prevEnd, safeCatIds), ['price_subtotal_incl:sum'], ['create_date:month']]),
        executeKw('pos.order.line', 'read_group', [buildLineDomain(lastYearStart, lastYearEnd, safeCatIds), ['price_subtotal_incl:sum'], ['create_date:month']]),
        executeKw('pos.order', 'read_group', [buildOrderDomain(currStart, currEnd, [['lines.product_id', 'in', safeCatIds]]), ['id:count'], ['date_order:month']]),
        executeKw('pos.order.line', 'read_group', [
          buildLineDomain(currStart, currEnd, safeCatIds),
          ['qty:sum', 'price_subtotal_incl:sum'],
          ['product_id'],
          0,
          100,
          'price_subtotal_incl desc',
        ]),
        getAvailableCategoriesForPeriod(),
        executeKw('pos.order', 'search_read', [buildOrderDomain(currStart, currEnd, [['lines.product_id', 'in', safeCatIds], ['partner_id', '!=', false]])], {
          fields: ['id', 'partner_id'],
          limit: 15000,
        }),
        executeKw('pos.order.line', 'search_read', [buildLineDomain(currStart, currEnd, safeCatIds)], {
          fields: ['order_id', 'qty', 'price_subtotal_incl'],
          limit: 25000,
        }),
      ]);

      const currTotalSales = currLineAgg?.[0]?.price_subtotal_incl || 0;
      const currTotalPieces = currLineAgg?.[0]?.qty || 0;
      const prevTotalSales = prevLineAgg?.[0]?.price_subtotal_incl || 0;
      const prevTotalPieces = prevLineAgg?.[0]?.qty || 0;
      const lastYearTotalSales = lastYearLineAgg?.[0]?.price_subtotal_incl || 0;
      const lastYearTotalPieces = lastYearLineAgg?.[0]?.qty || 0;

      const monthLinesMap: Record<number, { amount: number; pieces: number }> = {};
      (currMonthsLines || []).forEach((m: any) => {
        const fromStr = m.__range?.['create_date:month']?.from || '';
        if (fromStr) {
          const idx = parseInt(fromStr.split('-')[1], 10) - 1;
          monthLinesMap[idx] = { amount: m.price_subtotal_incl || 0, pieces: m.qty || 0 };
        }
      });

      const monthOrdersMap: Record<number, number> = {};
      (currMonthsOrders || []).forEach((m: any) => {
        const fromStr = m.__range?.['date_order:month']?.from || '';
        if (fromStr) {
          const idx = parseInt(fromStr.split('-')[1], 10) - 1;
          monthOrdersMap[idx] = m.date_order_count || m.__count || 0;
        }
      });

      const prevMonthMap: Record<number, number> = {};
      (prevMonthsLines || []).forEach((m: any) => {
        const fromStr = m.__range?.['create_date:month']?.from || '';
        if (fromStr) {
          const idx = parseInt(fromStr.split('-')[1], 10) - 1;
          prevMonthMap[idx] = m.price_subtotal_incl || 0;
        }
      });

      const lyMonthMap: Record<number, number> = {};
      (lyMonthsLines || []).forEach((m: any) => {
        const fromStr = m.__range?.['create_date:month']?.from || '';
        if (fromStr) {
          const idx = parseInt(fromStr.split('-')[1], 10) - 1;
          lyMonthMap[idx] = m.price_subtotal_incl || 0;
        }
      });

      const dualAxisChart: ChartDataPoint[] = [];
      const comparisonSalesChart: { label: string; actual: number; anterior: number; anoPasado: number }[] = [];

      for (let i = 0; i < 12; i++) {
        const sales = monthLinesMap[i]?.amount || 0;
        const pieces = monthLinesMap[i]?.pieces || 0;
        const count = monthOrdersMap[i] || 0;
        const key = `${currStart.getFullYear()}-${pad(i + 1)}`;

        dualAxisChart.push({
          label: MONTH_NAMES[i],
          dateKey: key,
          totalSales: Math.round(sales * 100) / 100,
          totalPieces: Math.round(pieces),
          orders: count,
          ticketAvgAmount: count > 0 ? Math.round((sales / count) * 100) / 100 : 0,
          ticketAvgPieces: count > 0 ? Math.round((pieces / count) * 10) / 10 : 0,
        });

        comparisonSalesChart.push({
          label: MONTH_NAMES[i].slice(0, 3),
          actual: Math.round(sales),
          anterior: Math.round(prevMonthMap[i] || 0),
          anoPasado: Math.round(lyMonthMap[i] || 0),
        });
      }

      // SKUs for this category
      const skuItems: TopItem[] = (skuGroupedRes || [])
        .filter((it: any) => (it.qty || 0) > 0 || (it.price_subtotal_incl || 0) > 0)
        .map((item: any) => {
          const amt = Number(item.price_subtotal_incl || 0);
          const qty = Number(item.qty || 0);
          return {
            id: item.product_id ? item.product_id[0] : 0,
            name: item.product_id ? item.product_id[1] : 'Desconocido',
            category: canonicalCategory,
            pieces: Math.round(qty),
            amount: Math.round(amt * 100) / 100,
            avgPrice: qty > 0 ? Math.round((amt / qty) * 100) / 100 : 0,
            orderCount: item.product_id_count || 0,
            sharePct: currTotalSales > 0 ? Math.round((amt / currTotalSales) * 1000) / 10 : 0,
          };
        });

      const topProductsByAmount = [...skuItems].sort((a, b) => b.amount - a.amount);
      const topProductsByPieces = [...skuItems].sort((a, b) => b.pieces - a.pieces);

      // Clients for this category
      const orderToPartner = new Map<number, { id: number; name: string }>();
      for (const o of currClientOrders || []) {
        if (o.partner_id && o.partner_id[0]) {
          orderToPartner.set(o.id, { id: o.partner_id[0], name: o.partner_id[1] });
        }
      }

      const clientsMap = new Map<number, { id: number; name: string; pieces: number; amount: number; orderIds: Set<number> }>();
      for (const l of currCatLinesForClients || []) {
        const oid = Array.isArray(l.order_id) ? l.order_id[0] : 0;
        const partner = orderToPartner.get(oid);
        if (!partner) continue;
        const prev = clientsMap.get(partner.id) || {
          id: partner.id,
          name: partner.name,
          pieces: 0,
          amount: 0,
          orderIds: new Set<number>(),
        };
        prev.pieces += Number(l.qty || 0);
        prev.amount += Number(l.price_subtotal_incl || 0);
        prev.orderIds.add(oid);
        clientsMap.set(partner.id, prev);
      }

      const clientArr = Array.from(clientsMap.values());
      const mapClient = (c: { id: number; name: string; pieces: number; amount: number; orderIds: Set<number> }): TopItem => ({
        id: c.id,
        name: c.name,
        pieces: Math.round(c.pieces),
        amount: Math.round(c.amount * 100) / 100,
        avgPrice: c.pieces > 0 ? Math.round((c.amount / c.pieces) * 100) / 100 : 0,
        orderCount: c.orderIds.size,
      });

      response = {
        periodType: 'yearly',
        periodLabel,
        selectedCategory: canonicalCategory,
        availableCategories,
        currentRange: { start: formatDateStr(currStart), end: formatDateStr(currEnd) },
        previousRange: { start: formatDateStr(prevStart), end: formatDateStr(prevEnd) },
        lastYearRange: { start: formatDateStr(lastYearStart), end: formatDateStr(lastYearEnd) },
        kpis: buildComparisonKPIs(
          currTotalSales,
          currTotalPieces,
          Number(currOrderCount || 0),
          prevTotalSales,
          prevTotalPieces,
          Number(prevOrderCount || 0),
          lastYearTotalSales,
          lastYearTotalPieces,
          Number(lastYearOrderCount || 0)
        ),
        dualAxisChart,
        comparisonSalesChart,
        categorySummary: { byAmount: [], byPieces: [] },
        topProducts: {
          byAmount: topProductsByAmount,
          byPieces: topProductsByPieces,
        },
        topClients: {
          byAmount: [...clientArr].sort((a, b) => b.amount - a.amount).slice(0, 10).map(mapClient),
          byPieces: [...clientArr].sort((a, b) => b.pieces - a.pieces).slice(0, 10).map(mapClient),
        },
      };
    } else {
      // Weekly or Monthly + Category Filter
      const [
        currOrders,
        prevLineAgg,
        lastYearLineAgg,
        prevOrderCount,
        lastYearOrderCount,
        prevDaysRes,
        lyDaysRes,
        availableCategories,
      ] = await Promise.all([
        executeKw('pos.order', 'search_read', [buildOrderDomain(currStart, currEnd, [['lines.product_id', 'in', safeCatIds]])], {
          fields: ['id', 'date_order', 'partner_id', 'config_id'],
          limit: 3000,
        }),
        executeKw('pos.order.line', 'read_group', [buildLineDomain(prevStart, prevEnd, safeCatIds), ['qty:sum', 'price_subtotal_incl:sum'], []]),
        executeKw('pos.order.line', 'read_group', [buildLineDomain(lastYearStart, lastYearEnd, safeCatIds), ['qty:sum', 'price_subtotal_incl:sum'], []]),
        executeKw('pos.order', 'search_count', [buildOrderDomain(prevStart, prevEnd, [['lines.product_id', 'in', safeCatIds]])]),
        executeKw('pos.order', 'search_count', [buildOrderDomain(lastYearStart, lastYearEnd, [['lines.product_id', 'in', safeCatIds]])]),
        executeKw('pos.order.line', 'read_group', [buildLineDomain(prevStart, prevEnd, safeCatIds), ['price_subtotal_incl:sum'], ['create_date:day']]),
        executeKw('pos.order.line', 'read_group', [buildLineDomain(lastYearStart, lastYearEnd, safeCatIds), ['price_subtotal_incl:sum'], ['create_date:day']]),
        getAvailableCategoriesForPeriod(),
      ]);

      const currOrderIds = (currOrders || []).map((o: any) => o.id);
      const currCatLines =
        currOrderIds.length > 0
          ? await executeKw(
              'pos.order.line',
              'search_read',
              [[['order_id', 'in', currOrderIds], ['product_id', 'in', safeCatIds]]],
              {
                fields: ['order_id', 'product_id', 'qty', 'price_subtotal_incl'],
                limit: 15000,
              }
            )
          : [];

      const orderMetaMap = new Map<number, { dateStr: string; partnerId: number; partnerName: string }>();
      for (const o of currOrders || []) {
        orderMetaMap.set(o.id, {
          dateStr: (o.date_order || '').split(' ')[0],
          partnerId: o.partner_id ? o.partner_id[0] : 0,
          partnerName: o.partner_id ? o.partner_id[1] : '',
        });
      }

      // Build chart intervals
      const chartIntervals = new Map<string, { label: string; dateKey: string; totalSales: number; totalPieces: number; orderIds: Set<number> }>();
      if (type === 'weekly') {
        for (let i = 0; i < 7; i++) {
          const d = new Date(currStart);
          d.setDate(d.getDate() + i);
          const key = formatDateStr(d);
          chartIntervals.set(key, {
            label: `${DAY_NAMES[d.getDay()]} ${pad(d.getDate())}`,
            dateKey: key,
            totalSales: 0,
            totalPieces: 0,
            orderIds: new Set<number>(),
          });
        }
      } else {
        const daysInMonth = currEnd.getDate();
        for (let i = 1; i <= daysInMonth; i++) {
          const d = new Date(currStart.getFullYear(), currStart.getMonth(), i);
          const key = formatDateStr(d);
          chartIntervals.set(key, {
            label: `${pad(i)} ${MONTH_NAMES[currStart.getMonth()].slice(0, 3)}`,
            dateKey: key,
            totalSales: 0,
            totalPieces: 0,
            orderIds: new Set<number>(),
          });
        }
      }

      let currTotalSales = 0;
      let currTotalPieces = 0;
      const distinctOrderIds = new Set<number>();
      const skuMap = new Map<number, { id: number; name: string; pieces: number; amount: number; orderIds: Set<number> }>();
      const clientsMap = new Map<number, { id: number; name: string; pieces: number; amount: number; orderIds: Set<number> }>();

      for (const l of currCatLines || []) {
        const oid = Array.isArray(l.order_id) ? l.order_id[0] : 0;
        const pid = Array.isArray(l.product_id) ? l.product_id[0] : 0;
        const pname = Array.isArray(l.product_id) ? String(l.product_id[1] || 'Desconocido') : 'Desconocido';
        const qty = Number(l.qty || 0);
        const amt = Number(l.price_subtotal_incl || 0);
        const meta = orderMetaMap.get(oid);

        currTotalSales += amt;
        currTotalPieces += qty;
        if (oid) distinctOrderIds.add(oid);

        if (meta) {
          const bucket = chartIntervals.get(meta.dateStr);
          if (bucket) {
            bucket.totalSales += amt;
            bucket.totalPieces += qty;
            if (oid) bucket.orderIds.add(oid);
          }

          if (meta.partnerId) {
            const c = clientsMap.get(meta.partnerId) || {
              id: meta.partnerId,
              name: meta.partnerName,
              pieces: 0,
              amount: 0,
              orderIds: new Set<number>(),
            };
            c.pieces += qty;
            c.amount += amt;
            if (oid) c.orderIds.add(oid);
            clientsMap.set(meta.partnerId, c);
          }
        }

        if (pid) {
          const s = skuMap.get(pid) || {
            id: pid,
            name: pname,
            pieces: 0,
            amount: 0,
            orderIds: new Set<number>(),
          };
          s.pieces += qty;
          s.amount += amt;
          if (oid) s.orderIds.add(oid);
          skuMap.set(pid, s);
        }
      }

      const dualAxisChart: ChartDataPoint[] = Array.from(chartIntervals.values()).map(it => {
        const count = it.orderIds.size;
        return {
          label: it.label,
          dateKey: it.dateKey,
          totalSales: Math.round(it.totalSales * 100) / 100,
          totalPieces: Math.round(it.totalPieces),
          orders: count,
          ticketAvgAmount: count > 0 ? Math.round((it.totalSales / count) * 100) / 100 : 0,
          ticketAvgPieces: count > 0 ? Math.round((it.totalPieces / count) * 10) / 10 : 0,
        };
      });

      // Comparison chart
      const comparisonSalesChart: { label: string; actual: number; anterior: number; anoPasado: number }[] = [];
      if (type === 'weekly') {
        const prevDayMap: Record<number, number> = {};
        (prevDaysRes || []).forEach((d: any) => {
          const fromStr = d.__range?.['create_date:day']?.from || '';
          if (fromStr) {
            const dt = new Date(fromStr.replace(' ', 'T'));
            const dayIdx = (dt.getDay() + 6) % 7;
            prevDayMap[dayIdx] = (prevDayMap[dayIdx] || 0) + (d.price_subtotal_incl || 0);
          }
        });

        const lyDayMap: Record<number, number> = {};
        (lyDaysRes || []).forEach((d: any) => {
          const fromStr = d.__range?.['create_date:day']?.from || '';
          if (fromStr) {
            const dt = new Date(fromStr.replace(' ', 'T'));
            const dayIdx = (dt.getDay() + 6) % 7;
            lyDayMap[dayIdx] = (lyDayMap[dayIdx] || 0) + (d.price_subtotal_incl || 0);
          }
        });

        const daysArr = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
        for (let i = 0; i < 7; i++) {
          const curD = new Date(currStart);
          curD.setDate(curD.getDate() + i);
          const curKey = formatDateStr(curD);
          const curSum = chartIntervals.get(curKey)?.totalSales || 0;
          comparisonSalesChart.push({
            label: daysArr[i],
            actual: Math.round(curSum),
            anterior: Math.round(prevDayMap[i] || 0),
            anoPasado: Math.round(lyDayMap[i] || 0),
          });
        }
      } else {
        const curWeekTotals: Record<number, number> = { 1: 0, 2: 0, 3: 0, 4: 0 };
        for (const it of chartIntervals.values()) {
          const dayNum = parseInt(it.dateKey.split('-')[2] || '1', 10);
          const w = Math.min(4, Math.floor((dayNum - 1) / 7) + 1);
          curWeekTotals[w] = (curWeekTotals[w] || 0) + it.totalSales;
        }

        const prevWeekTotals: Record<number, number> = { 1: 0, 2: 0, 3: 0, 4: 0 };
        (prevDaysRes || []).forEach((d: any) => {
          const fromStr = d.__range?.['create_date:day']?.from || '';
          if (fromStr) {
            const dayNum = parseInt(fromStr.split('-')[2]?.split(' ')[0] || '1', 10);
            const w = Math.min(4, Math.floor((dayNum - 1) / 7) + 1);
            prevWeekTotals[w] = (prevWeekTotals[w] || 0) + (d.price_subtotal_incl || 0);
          }
        });

        const lyWeekTotals: Record<number, number> = { 1: 0, 2: 0, 3: 0, 4: 0 };
        (lyDaysRes || []).forEach((d: any) => {
          const fromStr = d.__range?.['create_date:day']?.from || '';
          if (fromStr) {
            const dayNum = parseInt(fromStr.split('-')[2]?.split(' ')[0] || '1', 10);
            const w = Math.min(4, Math.floor((dayNum - 1) / 7) + 1);
            lyWeekTotals[w] = (lyWeekTotals[w] || 0) + (d.price_subtotal_incl || 0);
          }
        });

        for (let w = 1; w <= 4; w++) {
          comparisonSalesChart.push({
            label: `Semana ${w}`,
            actual: Math.round(curWeekTotals[w] || 0),
            anterior: Math.round(prevWeekTotals[w] || 0),
            anoPasado: Math.round(lyWeekTotals[w] || 0),
          });
        }
      }

      // SKUs for this category
      const skuItems: TopItem[] = Array.from(skuMap.values())
        .filter(s => s.pieces > 0 || s.amount > 0)
        .map(s => ({
          id: s.id,
          name: s.name,
          category: canonicalCategory,
          pieces: Math.round(s.pieces),
          amount: Math.round(s.amount * 100) / 100,
          avgPrice: s.pieces > 0 ? Math.round((s.amount / s.pieces) * 100) / 100 : 0,
          orderCount: s.orderIds.size,
          sharePct: currTotalSales > 0 ? Math.round((s.amount / currTotalSales) * 1000) / 10 : 0,
        }));

      const topProductsByAmount = [...skuItems].sort((a, b) => b.amount - a.amount);
      const topProductsByPieces = [...skuItems].sort((a, b) => b.pieces - a.pieces);

      const clientsArr = Array.from(clientsMap.values());
      const mapClient = (c: { id: number; name: string; pieces: number; amount: number; orderIds: Set<number> }): TopItem => ({
        id: c.id,
        name: c.name,
        pieces: Math.round(c.pieces),
        amount: Math.round(c.amount * 100) / 100,
        avgPrice: c.pieces > 0 ? Math.round((c.amount / c.pieces) * 100) / 100 : 0,
        orderCount: c.orderIds.size,
      });

      const prevTotalSales = prevLineAgg?.[0]?.price_subtotal_incl || 0;
      const prevTotalPieces = prevLineAgg?.[0]?.qty || 0;
      const lastYearTotalSales = lastYearLineAgg?.[0]?.price_subtotal_incl || 0;
      const lastYearTotalPieces = lastYearLineAgg?.[0]?.qty || 0;

      response = {
        periodType: type,
        periodLabel,
        selectedCategory: canonicalCategory,
        availableCategories,
        currentRange: { start: formatDateStr(currStart), end: formatDateStr(currEnd) },
        previousRange: { start: formatDateStr(prevStart), end: formatDateStr(prevEnd) },
        lastYearRange: { start: formatDateStr(lastYearStart), end: formatDateStr(lastYearEnd) },
        kpis: buildComparisonKPIs(
          currTotalSales,
          currTotalPieces,
          distinctOrderIds.size,
          prevTotalSales,
          prevTotalPieces,
          Number(prevOrderCount || 0),
          lastYearTotalSales,
          lastYearTotalPieces,
          Number(lastYearOrderCount || 0)
        ),
        dualAxisChart,
        comparisonSalesChart,
        categorySummary: { byAmount: [], byPieces: [] },
        topProducts: {
          byAmount: topProductsByAmount,
          byPieces: topProductsByPieces,
        },
        topClients: {
          byAmount: [...clientsArr].sort((a, b) => b.amount - a.amount).slice(0, 10).map(mapClient),
          byPieces: [...clientsArr].sort((a, b) => b.pieces - a.pieces).slice(0, 10).map(mapClient),
        },
      };
    }

    reportCache.set(cacheKey, { data: response, timestamp: Date.now() });
    return response;
  }

  // =========================================================================
  // PATH A: UNFILTERED ("Todas las Categorías") -> Overall KPIs + Category Breakdown (NO SKUs)
  // =========================================================================
  if (type === 'yearly') {
    const [currAgg, prevAgg, lastYearAgg] = await Promise.all([
      executeKw('pos.order', 'read_group', [buildOrderDomain(currStart, currEnd), ['amount_total:sum'], []]),
      executeKw('pos.order', 'read_group', [buildOrderDomain(prevStart, prevEnd), ['amount_total:sum'], []]),
      executeKw('pos.order', 'read_group', [buildOrderDomain(lastYearStart, lastYearEnd), ['amount_total:sum'], []]),
    ]);

    const [currLineAgg, prevLineAgg, lastYearLineAgg] = await Promise.all([
      executeKw('pos.order.line', 'read_group', [buildLineDomain(currStart, currEnd), ['qty:sum'], []]),
      executeKw('pos.order.line', 'read_group', [buildLineDomain(prevStart, prevEnd), ['qty:sum'], []]),
      executeKw('pos.order.line', 'read_group', [buildLineDomain(lastYearStart, lastYearEnd), ['qty:sum'], []]),
    ]);

    const [currMonthsOrders, prevMonthsOrders, lastYearMonthsOrders, currMonthsLines] = await Promise.all([
      executeKw('pos.order', 'read_group', [buildOrderDomain(currStart, currEnd), ['amount_total:sum'], ['date_order:month']]),
      executeKw('pos.order', 'read_group', [buildOrderDomain(prevStart, prevEnd), ['amount_total:sum'], ['date_order:month']]),
      executeKw('pos.order', 'read_group', [buildOrderDomain(lastYearStart, lastYearEnd), ['amount_total:sum'], ['date_order:month']]),
      executeKw('pos.order.line', 'read_group', [buildLineDomain(currStart, currEnd), ['qty:sum'], ['create_date:month']]),
    ]);

    const [allProductsGroupedRes, topClientsByAmountRes] = await Promise.all([
      executeKw('pos.order.line', 'read_group', [
        buildLineDomain(currStart, currEnd),
        ['qty:sum', 'price_subtotal_incl:sum'],
        ['product_id'],
        0,
        1000,
        'price_subtotal_incl desc',
      ]),
      executeKw('pos.order', 'read_group', [
        [...buildOrderDomain(currStart, currEnd), ['partner_id', '!=', false]],
        ['amount_total:sum'],
        ['partner_id'],
        0,
        10,
        'amount_total desc',
      ]),
    ]);

    const currTotalSales = currAgg?.[0]?.amount_total || 0;
    const currOrderCount = currAgg?.[0]?.__count || 0;
    const currTotalPieces = currLineAgg?.[0]?.qty || 0;

    const prevTotalSales = prevAgg?.[0]?.amount_total || 0;
    const prevOrderCount = prevAgg?.[0]?.__count || 0;
    const prevTotalPieces = prevLineAgg?.[0]?.qty || 0;

    const lastYearTotalSales = lastYearAgg?.[0]?.amount_total || 0;
    const lastYearOrderCount = lastYearAgg?.[0]?.__count || 0;
    const lastYearTotalPieces = lastYearLineAgg?.[0]?.qty || 0;

    const dualAxisChart: ChartDataPoint[] = [];
    const comparisonSalesChart: { label: string; actual: number; anterior: number; anoPasado: number }[] = [];

    const monthSalesMap: Record<number, { amount: number; count: number }> = {};
    (currMonthsOrders || []).forEach((m: any) => {
      const fromStr = m.__range?.['date_order:month']?.from || '';
      if (fromStr) {
        const monthIdx = parseInt(fromStr.split('-')[1], 10) - 1;
        monthSalesMap[monthIdx] = { amount: m.amount_total || 0, count: m.date_order_count || m.__count || 0 };
      }
    });

    const monthPiecesMap: Record<number, number> = {};
    (currMonthsLines || []).forEach((m: any) => {
      const fromStr = m.__range?.['create_date:month']?.from || '';
      if (fromStr) {
        const monthIdx = parseInt(fromStr.split('-')[1], 10) - 1;
        monthPiecesMap[monthIdx] = m.qty || 0;
      }
    });

    const prevMonthSalesMap: Record<number, number> = {};
    (prevMonthsOrders || []).forEach((m: any) => {
      const fromStr = m.__range?.['date_order:month']?.from || '';
      if (fromStr) {
        const monthIdx = parseInt(fromStr.split('-')[1], 10) - 1;
        prevMonthSalesMap[monthIdx] = m.amount_total || 0;
      }
    });

    const lyMonthSalesMap: Record<number, number> = {};
    (lastYearMonthsOrders || []).forEach((m: any) => {
      const fromStr = m.__range?.['date_order:month']?.from || '';
      if (fromStr) {
        const monthIdx = parseInt(fromStr.split('-')[1], 10) - 1;
        lyMonthSalesMap[monthIdx] = m.amount_total || 0;
      }
    });

    for (let i = 0; i < 12; i++) {
      const sales = monthSalesMap[i]?.amount || 0;
      const count = monthSalesMap[i]?.count || 0;
      const pieces = monthPiecesMap[i] || 0;
      const key = `${currStart.getFullYear()}-${pad(i + 1)}`;

      dualAxisChart.push({
        label: MONTH_NAMES[i],
        dateKey: key,
        totalSales: Math.round(sales * 100) / 100,
        totalPieces: Math.round(pieces),
        orders: count,
        ticketAvgAmount: count > 0 ? Math.round((sales / count) * 100) / 100 : 0,
        ticketAvgPieces: count > 0 ? Math.round((pieces / count) * 10) / 10 : 0,
      });

      comparisonSalesChart.push({
        label: MONTH_NAMES[i].slice(0, 3),
        actual: Math.round(sales),
        anterior: Math.round(prevMonthSalesMap[i] || 0),
        anoPasado: Math.round(lyMonthSalesMap[i] || 0),
      });
    }

    const catBreakdown = buildCategorySummaryFromGroupedLines(allProductsGroupedRes || [], catIndex);

    const formatTopClient = (item: any): TopItem => ({
      id: item.partner_id ? item.partner_id[0] : 0,
      name: item.partner_id ? item.partner_id[1] : 'Desconocido',
      pieces: 0,
      amount: Math.round((item.amount_total || 0) * 100) / 100,
      avgPrice: 0,
      orderCount: item.partner_id_count || item.__count || 0,
    });

    response = {
      periodType: 'yearly',
      periodLabel,
      selectedCategory: 'all',
      availableCategories: catBreakdown.availableCategories,
      currentRange: { start: formatDateStr(currStart), end: formatDateStr(currEnd) },
      previousRange: { start: formatDateStr(prevStart), end: formatDateStr(prevEnd) },
      lastYearRange: { start: formatDateStr(lastYearStart), end: formatDateStr(lastYearEnd) },
      kpis: buildComparisonKPIs(
        currTotalSales,
        currTotalPieces,
        currOrderCount,
        prevTotalSales,
        prevTotalPieces,
        prevOrderCount,
        lastYearTotalSales,
        lastYearTotalPieces,
        lastYearOrderCount
      ),
      dualAxisChart,
      comparisonSalesChart,
      categorySummary: {
        byAmount: catBreakdown.byAmount,
        byPieces: catBreakdown.byPieces,
      },
      topProducts: {
        byAmount: [],
        byPieces: [],
      },
      topClients: {
        byAmount: (topClientsByAmountRes || []).map(formatTopClient),
        byPieces: (topClientsByAmountRes || []).map(formatTopClient),
      },
    };
  } else {
    // Weekly or Monthly (Unfiltered)
    const currOrders = await executeKw('pos.order', 'search_read', [buildOrderDomain(currStart, currEnd)], {
      fields: ['id', 'name', 'date_order', 'amount_total', 'partner_id', 'config_id'],
      limit: 3000,
    });

    const [prevAgg, lastYearAgg, prevLineAgg, lastYearLineAgg] = await Promise.all([
      executeKw('pos.order', 'read_group', [buildOrderDomain(prevStart, prevEnd), ['amount_total:sum'], []]),
      executeKw('pos.order', 'read_group', [buildOrderDomain(lastYearStart, lastYearEnd), ['amount_total:sum'], []]),
      executeKw('pos.order.line', 'read_group', [buildLineDomain(prevStart, prevEnd), ['qty:sum'], []]),
      executeKw('pos.order.line', 'read_group', [buildLineDomain(lastYearStart, lastYearEnd), ['qty:sum'], []]),
    ]);

    const currOrderIds = (currOrders || []).map((o: any) => o.id);

    const [currLinesByOrder, allProductsGroupedRes] = await Promise.all([
      currOrderIds.length > 0
        ? executeKw('pos.order.line', 'read_group', [
            [['order_id', 'in', currOrderIds]],
            ['qty:sum', 'price_subtotal_incl:sum'],
            ['order_id'],
          ])
        : [],
      currOrderIds.length > 0
        ? executeKw('pos.order.line', 'read_group', [
            [['order_id', 'in', currOrderIds]],
            ['qty:sum', 'price_subtotal_incl:sum'],
            ['product_id'],
            0,
            1000,
            'price_subtotal_incl desc',
          ])
        : [],
    ]);

    const piecesByOrder: Record<number, number> = {};
    let currTotalPieces = 0;
    (currLinesByOrder || []).forEach((l: any) => {
      if (l.order_id) {
        const q = l.qty || 0;
        piecesByOrder[l.order_id[0]] = q;
        currTotalPieces += q;
      }
    });

    const prevTotalPieces = prevLineAgg?.[0]?.qty || 0;
    const lastYearTotalPieces = lastYearLineAgg?.[0]?.qty || 0;

    const currTotalSales = (currOrders || []).reduce((acc: number, o: any) => acc + (o.amount_total || 0), 0);
    const prevTotalSales = prevAgg?.[0]?.amount_total || 0;
    const lastYearTotalSales = lastYearAgg?.[0]?.amount_total || 0;

    const currOrderCount = (currOrders || []).length;
    const prevOrderCount = prevAgg?.[0]?.__count || 0;
    const lastYearOrderCount = lastYearAgg?.[0]?.__count || 0;

    const chartIntervals: Map<string, { label: string; dateKey: string; totalSales: number; totalPieces: number; orders: number }> = new Map();

    if (type === 'weekly') {
      for (let i = 0; i < 7; i++) {
        const d = new Date(currStart);
        d.setDate(d.getDate() + i);
        const key = formatDateStr(d);
        const dayName = DAY_NAMES[d.getDay()];
        chartIntervals.set(key, {
          label: `${dayName} ${pad(d.getDate())}`,
          dateKey: key,
          totalSales: 0,
          totalPieces: 0,
          orders: 0,
        });
      }
    } else {
      const daysInMonth = currEnd.getDate();
      for (let i = 1; i <= daysInMonth; i++) {
        const d = new Date(currStart.getFullYear(), currStart.getMonth(), i);
        const key = formatDateStr(d);
        chartIntervals.set(key, {
          label: `${pad(i)} ${MONTH_NAMES[currStart.getMonth()].slice(0, 3)}`,
          dateKey: key,
          totalSales: 0,
          totalPieces: 0,
          orders: 0,
        });
      }
    }

    (currOrders || []).forEach((o: any) => {
      const dStr = (o.date_order || '').split(' ')[0];
      const item = chartIntervals.get(dStr);
      if (item) {
        item.orders += 1;
        item.totalSales += (o.amount_total || 0);
        item.totalPieces += (piecesByOrder[o.id] || 0);
      }
    });

    const dualAxisChart: ChartDataPoint[] = Array.from(chartIntervals.values()).map(it => ({
      label: it.label,
      dateKey: it.dateKey,
      totalSales: Math.round(it.totalSales * 100) / 100,
      totalPieces: Math.round(it.totalPieces),
      orders: it.orders,
      ticketAvgAmount: it.orders > 0 ? Math.round((it.totalSales / it.orders) * 100) / 100 : 0,
      ticketAvgPieces: it.orders > 0 ? Math.round((it.totalPieces / it.orders) * 10) / 10 : 0,
    }));

    const comparisonSalesChart: { label: string; actual: number; anterior: number; anoPasado: number }[] = [];

    if (type === 'weekly') {
      const [prevDaysRes, lyDaysRes] = await Promise.all([
        executeKw('pos.order', 'read_group', [buildOrderDomain(prevStart, prevEnd), ['amount_total:sum'], ['date_order:day']]),
        executeKw('pos.order', 'read_group', [buildOrderDomain(lastYearStart, lastYearEnd), ['amount_total:sum'], ['date_order:day']]),
      ]);

      const prevDayMap: Record<number, number> = {};
      (prevDaysRes || []).forEach((d: any) => {
        const fromStr = d.__range?.['date_order:day']?.from || '';
        if (fromStr) {
          const dt = new Date(fromStr.replace(' ', 'T'));
          const dayIdx = (dt.getDay() + 6) % 7;
          prevDayMap[dayIdx] = (prevDayMap[dayIdx] || 0) + (d.amount_total || 0);
        }
      });

      const lyDayMap: Record<number, number> = {};
      (lyDaysRes || []).forEach((d: any) => {
        const fromStr = d.__range?.['date_order:day']?.from || '';
        if (fromStr) {
          const dt = new Date(fromStr.replace(' ', 'T'));
          const dayIdx = (dt.getDay() + 6) % 7;
          lyDayMap[dayIdx] = (lyDayMap[dayIdx] || 0) + (d.amount_total || 0);
        }
      });

      const daysArr = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
      for (let i = 0; i < 7; i++) {
        const curD = new Date(currStart); curD.setDate(curD.getDate() + i);
        const curKey = formatDateStr(curD);
        const curSum = (currOrders || []).filter((o: any) => o.date_order?.startsWith(curKey)).reduce((acc: number, o: any) => acc + (o.amount_total || 0), 0);

        comparisonSalesChart.push({
          label: daysArr[i],
          actual: Math.round(curSum),
          anterior: Math.round(prevDayMap[i] || 0),
          anoPasado: Math.round(lyDayMap[i] || 0),
        });
      }
    } else {
      const [prevWeeksRes, lyWeeksRes] = await Promise.all([
        executeKw('pos.order', 'read_group', [buildOrderDomain(prevStart, prevEnd), ['amount_total:sum'], ['date_order:day']]),
        executeKw('pos.order', 'read_group', [buildOrderDomain(lastYearStart, lastYearEnd), ['amount_total:sum'], ['date_order:day']]),
      ]);

      const curWeekTotals: Record<number, number> = { 1: 0, 2: 0, 3: 0, 4: 0 };
      (currOrders || []).forEach((o: any) => {
        const dayNum = parseInt(o.date_order?.split(' ')[0]?.split('-')[2] || '1', 10);
        const w = Math.min(4, Math.floor((dayNum - 1) / 7) + 1);
        curWeekTotals[w] = (curWeekTotals[w] || 0) + (o.amount_total || 0);
      });

      const prevWeekTotals: Record<number, number> = { 1: 0, 2: 0, 3: 0, 4: 0 };
      (prevWeeksRes || []).forEach((d: any) => {
        const fromStr = d.__range?.['date_order:day']?.from || '';
        if (fromStr) {
          const dayNum = parseInt(fromStr.split('-')[2]?.split(' ')[0] || '1', 10);
          const w = Math.min(4, Math.floor((dayNum - 1) / 7) + 1);
          prevWeekTotals[w] = (prevWeekTotals[w] || 0) + (d.amount_total || 0);
        }
      });

      const lyWeekTotals: Record<number, number> = { 1: 0, 2: 0, 3: 0, 4: 0 };
      (lyWeeksRes || []).forEach((d: any) => {
        const fromStr = d.__range?.['date_order:day']?.from || '';
        if (fromStr) {
          const dayNum = parseInt(fromStr.split('-')[2]?.split(' ')[0] || '1', 10);
          const w = Math.min(4, Math.floor((dayNum - 1) / 7) + 1);
          lyWeekTotals[w] = (lyWeekTotals[w] || 0) + (d.amount_total || 0);
        }
      });

      for (let w = 1; w <= 4; w++) {
        comparisonSalesChart.push({
          label: `Semana ${w}`,
          actual: Math.round(curWeekTotals[w] || 0),
          anterior: Math.round(prevWeekTotals[w] || 0),
          anoPasado: Math.round(lyWeekTotals[w] || 0),
        });
      }
    }

    const catBreakdown = buildCategorySummaryFromGroupedLines(allProductsGroupedRes || [], catIndex);

    const clientsMap = new Map<number, { id: number; name: string; pieces: number; amount: number; orderCount: number }>();
    (currOrders || []).forEach((o: any) => {
      if (o.partner_id && o.partner_id[0]) {
        const cId = o.partner_id[0];
        const cName = o.partner_id[1];
        const prev = clientsMap.get(cId) || { id: cId, name: cName, pieces: 0, amount: 0, orderCount: 0 };
        prev.amount += (o.amount_total || 0);
        prev.pieces += (piecesByOrder[o.id] || 0);
        prev.orderCount += 1;
        clientsMap.set(cId, prev);
      }
    });

    const clientsArr = Array.from(clientsMap.values());
    const topClientsByAmount: TopItem[] = [...clientsArr]
      .sort((a, b) => b.amount - a.amount)
      .slice(0, 10)
      .map(c => ({
        id: c.id,
        name: c.name,
        pieces: Math.round(c.pieces),
        amount: Math.round(c.amount * 100) / 100,
        avgPrice: c.pieces > 0 ? Math.round((c.amount / c.pieces) * 100) / 100 : 0,
        orderCount: c.orderCount,
      }));

    const topClientsByPieces: TopItem[] = [...clientsArr]
      .sort((a, b) => b.pieces - a.pieces)
      .slice(0, 10)
      .map(c => ({
        id: c.id,
        name: c.name,
        pieces: Math.round(c.pieces),
        amount: Math.round(c.amount * 100) / 100,
        avgPrice: c.pieces > 0 ? Math.round((c.amount / c.pieces) * 100) / 100 : 0,
        orderCount: c.orderCount,
      }));

    response = {
      periodType: type,
      periodLabel,
      selectedCategory: 'all',
      availableCategories: catBreakdown.availableCategories,
      currentRange: { start: formatDateStr(currStart), end: formatDateStr(currEnd) },
      previousRange: { start: formatDateStr(prevStart), end: formatDateStr(prevEnd) },
      lastYearRange: { start: formatDateStr(lastYearStart), end: formatDateStr(lastYearEnd) },
      kpis: buildComparisonKPIs(
        currTotalSales,
        currTotalPieces,
        currOrderCount,
        prevTotalSales,
        prevTotalPieces,
        prevOrderCount,
        lastYearTotalSales,
        lastYearTotalPieces,
        lastYearOrderCount
      ),
      dualAxisChart,
      comparisonSalesChart,
      categorySummary: {
        byAmount: catBreakdown.byAmount,
        byPieces: catBreakdown.byPieces,
      },
      topProducts: {
        byAmount: [],
        byPieces: [],
      },
      topClients: {
        byAmount: topClientsByAmount,
        byPieces: topClientsByPieces,
      },
    };
  }

  reportCache.set(cacheKey, { data: response, timestamp: Date.now() });
  return response;
}
