import { executeKw } from './odoo';
import { cleanCategoryName, inferCategoryFromName } from './productsSheetService';

export type SalesChannelFilter = 'all' | 'pos_only' | 'sale_order' | 'direct_invoice';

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
  clientCount?: number;
  category?: string;
  sharePct?: number;
  prevAmount?: number;
  prevPieces?: number;
  growthPrevAmountPct?: number;
  growthPrevAmountDiff?: number;
  growthPrevPiecesPct?: number;
  growthPrevPiecesDiff?: number;
  lastYearAmount?: number;
  lastYearPieces?: number;
  growthLastYearAmountPct?: number;
  growthLastYearAmountDiff?: number;
  growthLastYearPiecesPct?: number;
  growthLastYearPiecesDiff?: number;
}

export interface CategorySummaryItem {
  name: string;
  pieces: number;
  amount: number;
  avgPrice: number;
  skuCount: number;
  sharePct: number;
}

export interface SkuTimeSeriesPoint {
  label: string;
  dateKey: string;
  bySku: Record<string, { amount: number; pieces: number }>;
}

export interface ChannelBreakdownItem {
  key: string;
  channelType: 'pos_route' | 'sale_order' | 'direct_invoice';
  routeId?: number;
  name: string;
  amount: number;
  pieces: number;
  orders: number;
  ticketAvgAmount: number;
  sharePct: number;
  withClientOrders: number;
  withClientAmount: number;
  withoutClientOrders: number;
  withoutClientAmount: number;
  prevAmount?: number;
  growthPrevPct?: number;
  lastYearAmount?: number;
  growthLastYearPct?: number;
}

export interface ChannelTotals {
  posAmount: number;
  posOrders: number;
  posPieces: number;
  saleOrderAmount: number;
  saleOrderOrders: number;
  saleOrderPieces: number;
  directInvoiceAmount: number;
  directInvoiceOrders: number;
  directInvoicePieces: number;
  nonPosAmount: number;
  nonPosOrders: number;
  nonPosPieces: number;
  grandTotalAmount: number;
  grandTotalOrders: number;
  grandTotalPieces: number;
  withClientOrders: number;
  withClientAmount: number;
  withoutClientOrders: number;
  withoutClientAmount: number;
}

export interface OpenQuotationItem {
  id: number;
  name: string;
  date: string;
  partnerName: string;
  amount: number;
  state: string;
}

export interface OpenQuotationsSummary {
  count: number;
  amount: number;
  items: OpenQuotationItem[];
}

export interface SalesReportResponse {
  periodType: 'weekly' | 'monthly' | 'yearly';
  periodLabel: string;
  selectedChannel: SalesChannelFilter;
  selectedRouteId: number | null;
  selectedCategory: string;
  selectedProductId: number | null;
  selectedProductName: string | null;
  availableCategories: string[];
  availableSkus: { id: number; name: string }[];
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
  skuTimeSeries: SkuTimeSeriesPoint[];
  channelBreakdown: ChannelBreakdownItem[];
  channelTotals: ChannelTotals;
  openQuotations: OpenQuotationsSummary;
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

function buildCategorySummaryFromProductMap(
  prodMap: Map<number, { id: number; name: string; pieces: number; amount: number }>,
  catIndex: ProductCategoryIndex
): {
  byAmount: CategorySummaryItem[];
  byPieces: CategorySummaryItem[];
  availableCategories: string[];
} {
  const catMap = new Map<string, { name: string; pieces: number; amount: number; skuIds: Set<number> }>();

  for (const row of prodMap.values()) {
    if (!row.id || isDiscountOrPromoProduct(row.name)) continue;
    if (row.pieces <= 0 && row.amount <= 0) continue;

    const catName =
      catIndex.productIdToCategory.get(row.id) ||
      resolveProductCategory(row.name, '');

    const prev = catMap.get(catName) || {
      name: catName,
      pieces: 0,
      amount: 0,
      skuIds: new Set<number>(),
    };
    prev.pieces += row.pieces;
    prev.amount += row.amount;
    prev.skuIds.add(row.id);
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

// Mexico City permanent UTC-6 offset helpers
const MX_OFFSET_MS = 6 * 3600 * 1000;

function toOdooUtcStart(d: Date): string {
  return `${formatDateStr(d)} 06:00:00`;
}

function toOdooUtcEnd(d: Date): string {
  const next = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1);
  return `${formatDateStr(next)} 05:59:59`;
}

function utcStrToMxDateStr(utcStr: string): string {
  if (!utcStr) return '';
  if (!utcStr.includes(' ') && !utcStr.includes('T')) return utcStr.slice(0, 10);
  const iso = utcStr.replace(' ', 'T') + (utcStr.endsWith('Z') ? '' : 'Z');
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return utcStr.split(' ')[0];
  const mx = new Date(dt.getTime() - MX_OFFSET_MS);
  return `${mx.getUTCFullYear()}-${pad(mx.getUTCMonth() + 1)}-${pad(mx.getUTCDate())}`;
}

function utcStrToMxMonthIdx(utcStr: string): number {
  const dStr = utcStrToMxDateStr(utcStr);
  if (!dStr) return -1;
  const idx = parseInt(dStr.split('-')[1], 10) - 1;
  return idx >= 0 && idx <= 11 ? idx : -1;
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

function parseMonthIndexFromGroup(m: any, key: string): number {
  const fromStr = m.__range?.[key]?.from || '';
  if (fromStr) {
    const idx = parseInt(fromStr.split('-')[1], 10) - 1;
    if (idx >= 0 && idx <= 11) return idx;
  }
  const label = String(m[key] || '').toLowerCase();
  const enMonths = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
  const esMonths = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
  for (let i = 0; i < 12; i++) {
    if (label.startsWith(enMonths[i]) || label.startsWith(esMonths[i])) return i;
  }
  return -1;
}

const MONTH_NAMES = [
  'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
  'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'
];

const DAY_NAMES = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];

// ---------------------------------------------------------------------------
// Non-POS Channels Fetcher: sale.order (Órdenes de Venta + Cotizaciones)
// and standalone account.move (Facturación Directa sin POS ni OV)
// ---------------------------------------------------------------------------
interface NonPosBucket {
  sales: number;
  pieces: number;
  orders: number;
  withClientOrders: number;
  withClientAmount: number;
  withoutClientOrders: number;
  withoutClientAmount: number;
  byDate: Map<string, { sales: number; pieces: number; orderIds: Set<number>; bySku: Record<string, { amount: number; pieces: number }> }>;
  byMonth: Map<number, { sales: number; pieces: number; orderIds: Set<number>; bySku: Record<string, { amount: number; pieces: number }> }>;
  byProduct: Map<number, { id: number; name: string; amount: number; pieces: number; orderIds: Set<number>; clientIds: Set<number> }>;
  byClient: Map<number, { id: number; name: string; amount: number; pieces: number; orderIds: Set<number> }>;
}

function createEmptyNonPosBucket(): NonPosBucket {
  return {
    sales: 0,
    pieces: 0,
    orders: 0,
    withClientOrders: 0,
    withClientAmount: 0,
    withoutClientOrders: 0,
    withoutClientAmount: 0,
    byDate: new Map(),
    byMonth: new Map(),
    byProduct: new Map(),
    byClient: new Map(),
  };
}

interface NonPosDataResult {
  saleOrder: {
    curr: NonPosBucket;
    prev: NonPosBucket;
    lastYear: NonPosBucket;
  };
  directInvoice: {
    curr: NonPosBucket;
    prev: NonPosBucket;
    lastYear: NonPosBucket;
  };
  openQuotations: OpenQuotationsSummary;
}

function emptyNonPosData(): NonPosDataResult {
  return {
    saleOrder: {
      curr: createEmptyNonPosBucket(),
      prev: createEmptyNonPosBucket(),
      lastYear: createEmptyNonPosBucket(),
    },
    directInvoice: {
      curr: createEmptyNonPosBucket(),
      prev: createEmptyNonPosBucket(),
      lastYear: createEmptyNonPosBucket(),
    },
    openQuotations: { count: 0, amount: 0, items: [] },
  };
}

function isDateInRange(dateStr: string, startStr: string, endStr: string): boolean {
  return dateStr >= startStr && dateStr <= endStr;
}

async function fetchNonPosChannelData(
  currStart: Date,
  currEnd: Date,
  prevStart: Date,
  prevEnd: Date,
  lastYearStart: Date,
  lastYearEnd: Date,
  scopeProductIds?: Set<number> | null
): Promise<NonPosDataResult> {
  const currS = formatDateStr(currStart);
  const currE = formatDateStr(currEnd);
  const prevS = formatDateStr(prevStart);
  const prevE = formatDateStr(prevEnd);
  const lyS = formatDateStr(lastYearStart);
  const lyE = formatDateStr(lastYearEnd);

  const earliestDate = lastYearStart < prevStart ? lastYearStart : prevStart;

  const [confirmedSo, openQuotesRaw, invoicesRaw] = await Promise.all([
    executeKw(
      'sale.order',
      'search_read',
      [[
        ['date_order', '>=', toOdooUtcStart(earliestDate)],
        ['date_order', '<=', toOdooUtcEnd(currEnd)],
        ['state', 'in', ['sale', 'done']],
      ]],
      {
        fields: ['id', 'name', 'date_order', 'partner_id', 'amount_total'],
        limit: 2000,
      }
    ),
    executeKw(
      'sale.order',
      'search_read',
      [[
        ['date_order', '>=', toOdooUtcStart(currStart)],
        ['date_order', '<=', toOdooUtcEnd(currEnd)],
        ['state', 'in', ['draft', 'sent']],
      ]],
      {
        fields: ['id', 'name', 'date_order', 'partner_id', 'amount_total', 'state'],
        limit: 200,
        order: 'date_order desc',
      }
    ),
    executeKw(
      'account.move',
      'search_read',
      [[
        ['move_type', 'in', ['out_invoice', 'out_refund']],
        ['state', '=', 'posted'],
        ['invoice_date', '>=', formatDateStr(earliestDate)],
        ['invoice_date', '<=', currE],
      ]],
      {
        fields: ['id', 'name', 'invoice_date', 'partner_id', 'amount_total_signed', 'invoice_origin', 'pos_order_ids'],
        limit: 500,
      }
    ),
  ]);

  const result = emptyNonPosData();

  // Open quotations summary (current period)
  const validQuotes = (openQuotesRaw || []).filter((q: any) => Number(q.amount_total || 0) > 0);
  result.openQuotations = {
    count: validQuotes.length,
    amount: Math.round(validQuotes.reduce((acc: number, q: any) => acc + Number(q.amount_total || 0), 0) * 100) / 100,
    items: validQuotes.slice(0, 20).map((q: any) => ({
      id: q.id,
      name: q.name || `SO-${q.id}`,
      date: utcStrToMxDateStr(q.date_order || ''),
      partnerName: Array.isArray(q.partner_id) ? String(q.partner_id[1]) : 'Sin cliente',
      amount: Math.round(Number(q.amount_total || 0) * 100) / 100,
      state: q.state === 'sent' ? 'Enviada' : 'Borrador',
    })),
  };

  // Classify confirmed sale.orders into curr / prev / lastYear
  const soMeta = new Map<number, { period: 'curr' | 'prev' | 'lastYear'; dateStr: string; monthIdx: number; partnerId: number; partnerName: string; amountTotal: number }>();
  const relevantSoIds: number[] = [];

  for (const so of confirmedSo || []) {
    const dStr = utcStrToMxDateStr(so.date_order || '');
    let period: 'curr' | 'prev' | 'lastYear' | null = null;
    if (isDateInRange(dStr, currS, currE)) period = 'curr';
    else if (isDateInRange(dStr, prevS, prevE)) period = 'prev';
    else if (isDateInRange(dStr, lyS, lyE)) period = 'lastYear';
    if (!period) continue;

    soMeta.set(so.id, {
      period,
      dateStr: dStr,
      monthIdx: parseInt(dStr.split('-')[1] || '1', 10) - 1,
      partnerId: Array.isArray(so.partner_id) ? Number(so.partner_id[0]) : 0,
      partnerName: Array.isArray(so.partner_id) ? String(so.partner_id[1]) : '',
      amountTotal: Number(so.amount_total || 0),
    });
    relevantSoIds.push(so.id);
  }

  // Fetch sale.order.line for relevant confirmed sale orders
  const soLines =
    relevantSoIds.length > 0
      ? await executeKw(
          'sale.order.line',
          'search_read',
          [[['order_id', 'in', relevantSoIds], ['display_type', '=', false]]],
          {
            fields: ['order_id', 'product_id', 'product_uom_qty', 'price_total'],
            limit: 10000,
          }
        )
      : [];

  const soOrdersSeen: Record<'curr' | 'prev' | 'lastYear', Set<number>> = {
    curr: new Set(),
    prev: new Set(),
    lastYear: new Set(),
  };
  const soOrderAmtAccum: Record<'curr' | 'prev' | 'lastYear', Map<number, number>> = {
    curr: new Map(),
    prev: new Map(),
    lastYear: new Map(),
  };

  for (const l of soLines || []) {
    const oid = Array.isArray(l.order_id) ? Number(l.order_id[0]) : 0;
    const meta = soMeta.get(oid);
    if (!meta) continue;

    const pid = Array.isArray(l.product_id) ? Number(l.product_id[0]) : 0;
    const pname = Array.isArray(l.product_id) ? String(l.product_id[1] || 'Desconocido') : 'Desconocido';
    if (scopeProductIds && (!pid || !scopeProductIds.has(pid))) continue;

    const qty = Number(l.product_uom_qty || 0);
    const amt = Number(l.price_total || 0);

    const bucket = result.saleOrder[meta.period];
    bucket.sales += amt;
    bucket.pieces += qty;
    soOrdersSeen[meta.period].add(oid);
    soOrderAmtAccum[meta.period].set(oid, (soOrderAmtAccum[meta.period].get(oid) || 0) + amt);

    // Date bucket
    const dEntry = bucket.byDate.get(meta.dateStr) || { sales: 0, pieces: 0, orderIds: new Set<number>(), bySku: {} };
    dEntry.sales += amt;
    dEntry.pieces += qty;
    dEntry.orderIds.add(oid);
    if (pid) {
      const pKey = String(pid);
      const curS = dEntry.bySku[pKey] || { amount: 0, pieces: 0 };
      curS.amount = Math.round((curS.amount + amt) * 100) / 100;
      curS.pieces = Math.round(curS.pieces + qty);
      dEntry.bySku[pKey] = curS;
    }
    bucket.byDate.set(meta.dateStr, dEntry);

    // Month bucket
    if (meta.monthIdx >= 0 && meta.monthIdx <= 11) {
      const mEntry = bucket.byMonth.get(meta.monthIdx) || { sales: 0, pieces: 0, orderIds: new Set<number>(), bySku: {} };
      mEntry.sales += amt;
      mEntry.pieces += qty;
      mEntry.orderIds.add(oid);
      if (pid) {
        const pKey = String(pid);
        const curS = mEntry.bySku[pKey] || { amount: 0, pieces: 0 };
        curS.amount = Math.round((curS.amount + amt) * 100) / 100;
        curS.pieces = Math.round(curS.pieces + qty);
        mEntry.bySku[pKey] = curS;
      }
      bucket.byMonth.set(meta.monthIdx, mEntry);
    }

    // Product bucket
    if (pid) {
      const pEntry = bucket.byProduct.get(pid) || {
        id: pid,
        name: pname,
        amount: 0,
        pieces: 0,
        orderIds: new Set<number>(),
        clientIds: new Set<number>(),
      };
      pEntry.amount += amt;
      pEntry.pieces += qty;
      pEntry.orderIds.add(oid);
      if (meta.partnerId) pEntry.clientIds.add(meta.partnerId);
      bucket.byProduct.set(pid, pEntry);
    }

    // Client bucket
    if (meta.partnerId) {
      const cEntry = bucket.byClient.get(meta.partnerId) || {
        id: meta.partnerId,
        name: meta.partnerName,
        amount: 0,
        pieces: 0,
        orderIds: new Set<number>(),
      };
      cEntry.amount += amt;
      cEntry.pieces += qty;
      cEntry.orderIds.add(oid);
      bucket.byClient.set(meta.partnerId, cEntry);
    }
  }

  for (const period of ['curr', 'prev', 'lastYear'] as const) {
    const bucket = result.saleOrder[period];
    bucket.orders = soOrdersSeen[period].size;
    for (const [oid, oAmt] of soOrderAmtAccum[period].entries()) {
      const meta = soMeta.get(oid);
      if (meta?.partnerId) {
        bucket.withClientOrders += 1;
        bucket.withClientAmount += oAmt;
      } else {
        bucket.withoutClientOrders += 1;
        bucket.withoutClientAmount += oAmt;
      }
    }
  }

  // Standalone direct invoices (account.move without pos_order_ids and not originating from POS or Sale Order)
  const standaloneInvoices = (invoicesRaw || []).filter((inv: any) => {
    if (Array.isArray(inv.pos_order_ids) && inv.pos_order_ids.length > 0) return false;
    const orig = String(inv.invoice_origin || '').trim();
    if (/^Ruta|^Order|^S\d+/i.test(orig)) return false;
    return true;
  });

  if (standaloneInvoices.length > 0 && !scopeProductIds) {
    for (const inv of standaloneInvoices) {
      const dStr = String(inv.invoice_date || '').slice(0, 10);
      let period: 'curr' | 'prev' | 'lastYear' | null = null;
      if (isDateInRange(dStr, currS, currE)) period = 'curr';
      else if (isDateInRange(dStr, prevS, prevE)) period = 'prev';
      else if (isDateInRange(dStr, lyS, lyE)) period = 'lastYear';
      if (!period) continue;

      const amt = Number(inv.amount_total_signed || 0);
      const partnerId = Array.isArray(inv.partner_id) ? Number(inv.partner_id[0]) : 0;
      const partnerName = Array.isArray(inv.partner_id) ? String(inv.partner_id[1]) : '';
      const mIdx = parseInt(dStr.split('-')[1] || '1', 10) - 1;

      const bucket = result.directInvoice[period];
      bucket.sales += amt;
      bucket.orders += 1;
      if (partnerId) {
        bucket.withClientOrders += 1;
        bucket.withClientAmount += amt;
        const cEntry = bucket.byClient.get(partnerId) || {
          id: partnerId,
          name: partnerName,
          amount: 0,
          pieces: 0,
          orderIds: new Set<number>(),
        };
        cEntry.amount += amt;
        cEntry.orderIds.add(inv.id);
        bucket.byClient.set(partnerId, cEntry);
      } else {
        bucket.withoutClientOrders += 1;
        bucket.withoutClientAmount += amt;
      }

      const dEntry = bucket.byDate.get(dStr) || { sales: 0, pieces: 0, orderIds: new Set<number>(), bySku: {} };
      dEntry.sales += amt;
      dEntry.orderIds.add(inv.id);
      bucket.byDate.set(dStr, dEntry);

      if (mIdx >= 0 && mIdx <= 11) {
        const mEntry = bucket.byMonth.get(mIdx) || { sales: 0, pieces: 0, orderIds: new Set<number>(), bySku: {} };
        mEntry.sales += amt;
        mEntry.orderIds.add(inv.id);
        bucket.byMonth.set(mIdx, mEntry);
      }
    }
  }

  return result;
}

function finalizeChannelBreakdown(
  rawItems: Omit<ChannelBreakdownItem, 'sharePct' | 'ticketAvgAmount' | 'growthPrevPct' | 'growthLastYearPct'>[]
): { breakdown: ChannelBreakdownItem[]; totals: ChannelTotals } {
  const grandTotalAmount = rawItems.reduce((acc, it) => acc + it.amount, 0);
  const grandTotalOrders = rawItems.reduce((acc, it) => acc + it.orders, 0);
  const grandTotalPieces = rawItems.reduce((acc, it) => acc + it.pieces, 0);

  let posAmount = 0, posOrders = 0, posPieces = 0;
  let saleOrderAmount = 0, saleOrderOrders = 0, saleOrderPieces = 0;
  let directInvoiceAmount = 0, directInvoiceOrders = 0, directInvoicePieces = 0;
  let withClientOrders = 0, withClientAmount = 0, withoutClientOrders = 0, withoutClientAmount = 0;

  const breakdown: ChannelBreakdownItem[] = rawItems
    .filter(it => it.orders > 0 || Math.abs(it.amount) > 0)
    .map(it => {
      if (it.channelType === 'pos_route') {
        posAmount += it.amount;
        posOrders += it.orders;
        posPieces += it.pieces;
      } else if (it.channelType === 'sale_order') {
        saleOrderAmount += it.amount;
        saleOrderOrders += it.orders;
        saleOrderPieces += it.pieces;
      } else {
        directInvoiceAmount += it.amount;
        directInvoiceOrders += it.orders;
        directInvoicePieces += it.pieces;
      }
      withClientOrders += it.withClientOrders;
      withClientAmount += it.withClientAmount;
      withoutClientOrders += it.withoutClientOrders;
      withoutClientAmount += it.withoutClientAmount;

      const prevAmt = it.prevAmount;
      const lyAmt = it.lastYearAmount;

      return {
        ...it,
        amount: Math.round(it.amount * 100) / 100,
        pieces: Math.round(it.pieces),
        withClientAmount: Math.round(it.withClientAmount * 100) / 100,
        withoutClientAmount: Math.round(it.withoutClientAmount * 100) / 100,
        ticketAvgAmount: it.orders > 0 ? Math.round((it.amount / it.orders) * 100) / 100 : 0,
        sharePct: grandTotalAmount > 0 ? Math.round((it.amount / grandTotalAmount) * 1000) / 10 : 0,
        prevAmount: prevAmt !== undefined ? Math.round(prevAmt * 100) / 100 : undefined,
        growthPrevPct: prevAmt !== undefined ? calcGrowth(it.amount, prevAmt).pct : undefined,
        lastYearAmount: lyAmt !== undefined ? Math.round(lyAmt * 100) / 100 : undefined,
        growthLastYearPct: lyAmt !== undefined ? calcGrowth(it.amount, lyAmt).pct : undefined,
      };
    })
    .sort((a, b) => {
      // Keep POS routes sorted by sales desc first, then non-POS channels below
      if (a.channelType === 'pos_route' && b.channelType !== 'pos_route') return -1;
      if (a.channelType !== 'pos_route' && b.channelType === 'pos_route') return 1;
      return b.amount - a.amount;
    });

  return {
    breakdown,
    totals: {
      posAmount: Math.round(posAmount * 100) / 100,
      posOrders,
      posPieces: Math.round(posPieces),
      saleOrderAmount: Math.round(saleOrderAmount * 100) / 100,
      saleOrderOrders,
      saleOrderPieces: Math.round(saleOrderPieces),
      directInvoiceAmount: Math.round(directInvoiceAmount * 100) / 100,
      directInvoiceOrders,
      directInvoicePieces: Math.round(directInvoicePieces),
      nonPosAmount: Math.round((saleOrderAmount + directInvoiceAmount) * 100) / 100,
      nonPosOrders: saleOrderOrders + directInvoiceOrders,
      nonPosPieces: Math.round(saleOrderPieces + directInvoicePieces),
      grandTotalAmount: Math.round(grandTotalAmount * 100) / 100,
      grandTotalOrders,
      grandTotalPieces: Math.round(grandTotalPieces),
      withClientOrders,
      withClientAmount: Math.round(withClientAmount * 100) / 100,
      withoutClientOrders,
      withoutClientAmount: Math.round(withoutClientAmount * 100) / 100,
    },
  };
}

export async function getSalesReport(
  type: 'weekly' | 'monthly' | 'yearly',
  targetDateStr?: string,
  routeId?: number,
  category?: string,
  productId?: number,
  channel: SalesChannelFilter = 'all'
): Promise<SalesReportResponse> {
  const targetDate = targetDateStr ? new Date(targetDateStr + (targetDateStr.includes('T') ? '' : 'T12:00:00')) : new Date();
  const catIndex = await getProductCategoryIndex();

  const effectiveChannel: SalesChannelFilter = routeId ? 'pos_only' : channel;
  const includeNonPos = effectiveChannel === 'all';
  const isNonPosOnly = effectiveChannel === 'sale_order' || effectiveChannel === 'direct_invoice';

  const validProductId = productId && Number.isFinite(productId) && productId > 0 ? productId : null;
  let rawCat = (category || '').trim();
  if ((!rawCat || rawCat.toLowerCase() === 'all') && validProductId) {
    rawCat = catIndex.productIdToCategory.get(validProductId) || '';
  }

  const isCategoryFiltered = rawCat !== '' && rawCat.toLowerCase() !== 'all';
  const canonicalCategory = isCategoryFiltered
    ? (catIndex.categoryLowerToCanonical.get(rawCat.toLowerCase()) || rawCat)
    : 'all';

  const activeProductId = isCategoryFiltered ? validProductId : null;
  const activeProductName = activeProductId ? (catIndex.productIdToName.get(activeProductId) || `SKU #${activeProductId}`) : null;

  const baseCacheKey = `${type}_${formatDateStr(targetDate)}_${routeId || 'all'}_${effectiveChannel}`;
  const cacheKey = `${baseCacheKey}_${canonicalCategory}_${activeProductId || 'all'}`;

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

  // Helper to enrich SKU items with historical comparisons
  const enrichSkuItem = (
    base: { id: number; name: string; pieces: number; amount: number; orderCount?: number; clientCount?: number },
    totalCurrSales: number,
    prevMap: Map<number, { amount: number; pieces: number }>,
    lyMap: Map<number, { amount: number; pieces: number }>
  ): TopItem => {
    const prev = prevMap.get(base.id) || { amount: 0, pieces: 0 };
    const ly = lyMap.get(base.id) || { amount: 0, pieces: 0 };
    const gPrevAmt = calcGrowth(base.amount, prev.amount);
    const gPrevPcs = calcGrowth(base.pieces, prev.pieces);
    const gLyAmt = calcGrowth(base.amount, ly.amount);
    const gLyPcs = calcGrowth(base.pieces, ly.pieces);

    return {
      id: base.id,
      name: base.name,
      category: canonicalCategory,
      pieces: Math.round(base.pieces),
      amount: Math.round(base.amount * 100) / 100,
      avgPrice: base.pieces > 0 ? Math.round((base.amount / base.pieces) * 100) / 100 : 0,
      orderCount: base.orderCount || 0,
      clientCount: base.clientCount || 0,
      sharePct: totalCurrSales > 0 ? Math.round((base.amount / totalCurrSales) * 1000) / 10 : 0,
      prevAmount: Math.round(prev.amount * 100) / 100,
      prevPieces: Math.round(prev.pieces),
      growthPrevAmountPct: gPrevAmt.pct,
      growthPrevAmountDiff: gPrevAmt.diff,
      growthPrevPiecesPct: gPrevPcs.pct,
      growthPrevPiecesDiff: Math.round(gPrevPcs.diff),
      lastYearAmount: Math.round(ly.amount * 100) / 100,
      lastYearPieces: Math.round(ly.pieces),
      growthLastYearAmountPct: gLyAmt.pct,
      growthLastYearAmountDiff: gLyAmt.diff,
      growthLastYearPiecesPct: gLyPcs.pct,
      growthLastYearPiecesDiff: Math.round(gLyPcs.diff),
    };
  };

  // =========================================================================
  // PATH C: NON-POS ONLY CHANNEL ('sale_order' OR 'direct_invoice')
  // =========================================================================
  if (isNonPosOnly) {
    let parentCatReport: SalesReportResponse | null = null;
    if (activeProductId) {
      parentCatReport = await getSalesReport(type, targetDateStr, undefined, canonicalCategory, undefined, effectiveChannel);
    }

    const catProductIds = isCategoryFiltered ? (catIndex.categoryToProductIds.get(canonicalCategory) || []) : [];
    const scopeSet = activeProductId
      ? new Set<number>([activeProductId])
      : isCategoryFiltered
      ? new Set<number>(catProductIds)
      : null;

    const nonPos = await fetchNonPosChannelData(
      currStart,
      currEnd,
      prevStart,
      prevEnd,
      lastYearStart,
      lastYearEnd,
      scopeSet
    );

    const src = effectiveChannel === 'sale_order' ? nonPos.saleOrder : nonPos.directInvoice;
    const channelLabel =
      effectiveChannel === 'sale_order'
        ? 'Órdenes de Venta / Venta Directa'
        : 'Facturación Directa (sin POS / OV)';

    const dualAxisChart: ChartDataPoint[] = [];
    const comparisonSalesChart: { label: string; actual: number; anterior: number; anoPasado: number }[] = [];
    const skuTimeSeries: SkuTimeSeriesPoint[] = [];

    if (type === 'yearly') {
      for (let i = 0; i < 12; i++) {
        const curM = src.curr.byMonth.get(i);
        const prevM = src.prev.byMonth.get(i);
        const lyM = src.lastYear.byMonth.get(i);
        const sales = curM?.sales || 0;
        const pieces = curM?.pieces || 0;
        const orders = curM?.orderIds.size || 0;
        const key = `${currStart.getFullYear()}-${pad(i + 1)}`;

        dualAxisChart.push({
          label: MONTH_NAMES[i],
          dateKey: key,
          totalSales: Math.round(sales * 100) / 100,
          totalPieces: Math.round(pieces),
          orders,
          ticketAvgAmount: orders > 0 ? Math.round((sales / orders) * 100) / 100 : 0,
          ticketAvgPieces: orders > 0 ? Math.round((pieces / orders) * 10) / 10 : 0,
        });
        comparisonSalesChart.push({
          label: MONTH_NAMES[i].slice(0, 3),
          actual: Math.round(sales),
          anterior: Math.round(prevM?.sales || 0),
          anoPasado: Math.round(lyM?.sales || 0),
        });
        skuTimeSeries.push({
          label: MONTH_NAMES[i].slice(0, 3),
          dateKey: key,
          bySku: curM?.bySku || {},
        });
      }
    } else if (type === 'weekly') {
      const daysArr = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
      for (let i = 0; i < 7; i++) {
        const d = new Date(currStart); d.setDate(d.getDate() + i);
        const pD = new Date(prevStart); pD.setDate(pD.getDate() + i);
        const lyD = new Date(lastYearStart); lyD.setDate(lyD.getDate() + i);
        const k = formatDateStr(d);
        const curD = src.curr.byDate.get(k);
        const prevD = src.prev.byDate.get(formatDateStr(pD));
        const lyEntry = src.lastYear.byDate.get(formatDateStr(lyD));
        const sales = curD?.sales || 0;
        const pieces = curD?.pieces || 0;
        const orders = curD?.orderIds.size || 0;

        dualAxisChart.push({
          label: `${DAY_NAMES[d.getDay()]} ${pad(d.getDate())}`,
          dateKey: k,
          totalSales: Math.round(sales * 100) / 100,
          totalPieces: Math.round(pieces),
          orders,
          ticketAvgAmount: orders > 0 ? Math.round((sales / orders) * 100) / 100 : 0,
          ticketAvgPieces: orders > 0 ? Math.round((pieces / orders) * 10) / 10 : 0,
        });
        comparisonSalesChart.push({
          label: daysArr[i],
          actual: Math.round(sales),
          anterior: Math.round(prevD?.sales || 0),
          anoPasado: Math.round(lyEntry?.sales || 0),
        });
        skuTimeSeries.push({
          label: `${DAY_NAMES[d.getDay()]} ${pad(d.getDate())}`,
          dateKey: k,
          bySku: curD?.bySku || {},
        });
      }
    } else {
      const daysInMonth = currEnd.getDate();
      const curW: Record<number, number> = { 1: 0, 2: 0, 3: 0, 4: 0 };
      const prevW: Record<number, number> = { 1: 0, 2: 0, 3: 0, 4: 0 };
      const lyW: Record<number, number> = { 1: 0, 2: 0, 3: 0, 4: 0 };

      for (let i = 1; i <= daysInMonth; i++) {
        const d = new Date(currStart.getFullYear(), currStart.getMonth(), i);
        const k = formatDateStr(d);
        const curD = src.curr.byDate.get(k);
        const sales = curD?.sales || 0;
        const pieces = curD?.pieces || 0;
        const orders = curD?.orderIds.size || 0;
        const w = Math.min(4, Math.floor((i - 1) / 7) + 1);
        curW[w] += sales;

        dualAxisChart.push({
          label: `${pad(i)} ${MONTH_NAMES[currStart.getMonth()].slice(0, 3)}`,
          dateKey: k,
          totalSales: Math.round(sales * 100) / 100,
          totalPieces: Math.round(pieces),
          orders,
          ticketAvgAmount: orders > 0 ? Math.round((sales / orders) * 100) / 100 : 0,
          ticketAvgPieces: orders > 0 ? Math.round((pieces / orders) * 10) / 10 : 0,
        });
        skuTimeSeries.push({
          label: `${pad(i)} ${MONTH_NAMES[currStart.getMonth()].slice(0, 3)}`,
          dateKey: k,
          bySku: curD?.bySku || {},
        });
      }
      for (const [k, v] of src.prev.byDate.entries()) {
        const dayNum = parseInt(k.split('-')[2] || '1', 10);
        prevW[Math.min(4, Math.floor((dayNum - 1) / 7) + 1)] += v.sales;
      }
      for (const [k, v] of src.lastYear.byDate.entries()) {
        const dayNum = parseInt(k.split('-')[2] || '1', 10);
        lyW[Math.min(4, Math.floor((dayNum - 1) / 7) + 1)] += v.sales;
      }
      for (let w = 1; w <= 4; w++) {
        comparisonSalesChart.push({
          label: `Semana ${w}`,
          actual: Math.round(curW[w] || 0),
          anterior: Math.round(prevW[w] || 0),
          anoPasado: Math.round(lyW[w] || 0),
        });
      }
    }

    const prevProdMap = new Map<number, { amount: number; pieces: number }>();
    for (const [pid, p] of src.prev.byProduct.entries()) prevProdMap.set(pid, { amount: p.amount, pieces: p.pieces });
    const lyProdMap = new Map<number, { amount: number; pieces: number }>();
    for (const [pid, p] of src.lastYear.byProduct.entries()) lyProdMap.set(pid, { amount: p.amount, pieces: p.pieces });

    const catBreakdown = !isCategoryFiltered
      ? buildCategorySummaryFromProductMap(src.curr.byProduct, catIndex)
      : { byAmount: [], byPieces: [], availableCategories: parentCatReport?.availableCategories || [canonicalCategory] };

    const skuItems: TopItem[] = isCategoryFiltered
      ? Array.from(src.curr.byProduct.values())
          .filter(s => s.pieces > 0 || s.amount > 0)
          .map(s =>
            enrichSkuItem(
              { id: s.id, name: s.name, pieces: s.pieces, amount: s.amount, orderCount: s.orderIds.size, clientCount: s.clientIds.size },
              src.curr.sales,
              prevProdMap,
              lyProdMap
            )
          )
      : [];

    const topProductsByAmount = parentCatReport
      ? parentCatReport.topProducts.byAmount
      : [...skuItems].sort((a, b) => b.amount - a.amount);
    const topProductsByPieces = parentCatReport
      ? parentCatReport.topProducts.byPieces
      : [...skuItems].sort((a, b) => b.pieces - a.pieces);

    const clientsArr = Array.from(src.curr.byClient.values());
    const mapClient = (c: { id: number; name: string; pieces: number; amount: number; orderIds: Set<number> }): TopItem => ({
      id: c.id,
      name: c.name,
      pieces: Math.round(c.pieces),
      amount: Math.round(c.amount * 100) / 100,
      avgPrice: c.pieces > 0 ? Math.round((c.amount / c.pieces) * 100) / 100 : 0,
      orderCount: c.orderIds.size,
    });

    const { breakdown, totals } = finalizeChannelBreakdown([
      {
        key: effectiveChannel,
        channelType: effectiveChannel,
        name: channelLabel,
        amount: src.curr.sales,
        pieces: src.curr.pieces,
        orders: src.curr.orders,
        withClientOrders: src.curr.withClientOrders,
        withClientAmount: src.curr.withClientAmount,
        withoutClientOrders: src.curr.withoutClientOrders,
        withoutClientAmount: src.curr.withoutClientAmount,
        prevAmount: src.prev.sales,
        lastYearAmount: src.lastYear.sales,
      },
    ]);

    const response: SalesReportResponse = {
      periodType: type,
      periodLabel,
      selectedChannel: effectiveChannel,
      selectedRouteId: null,
      selectedCategory: canonicalCategory,
      selectedProductId: activeProductId,
      selectedProductName: activeProductName,
      availableCategories: catBreakdown.availableCategories,
      availableSkus: isCategoryFiltered ? topProductsByAmount.map(s => ({ id: s.id, name: s.name })) : [],
      currentRange: { start: formatDateStr(currStart), end: formatDateStr(currEnd) },
      previousRange: { start: formatDateStr(prevStart), end: formatDateStr(prevEnd) },
      lastYearRange: { start: formatDateStr(lastYearStart), end: formatDateStr(lastYearEnd) },
      kpis: buildComparisonKPIs(
        src.curr.sales,
        src.curr.pieces,
        src.curr.orders,
        src.prev.sales,
        src.prev.pieces,
        src.prev.orders,
        src.lastYear.sales,
        src.lastYear.pieces,
        src.lastYear.orders
      ),
      dualAxisChart,
      comparisonSalesChart,
      skuTimeSeries: parentCatReport ? parentCatReport.skuTimeSeries : (isCategoryFiltered ? skuTimeSeries : []),
      channelBreakdown: breakdown,
      channelTotals: totals,
      openQuotations: nonPos.openQuotations,
      categorySummary: {
        byAmount: catBreakdown.byAmount,
        byPieces: catBreakdown.byPieces,
      },
      topProducts: {
        byAmount: topProductsByAmount,
        byPieces: topProductsByPieces,
      },
      topClients: {
        byAmount: [...clientsArr].sort((a, b) => b.amount - a.amount).slice(0, 10).map(mapClient),
        byPieces: [...clientsArr].sort((a, b) => b.pieces - a.pieces).slice(0, 10).map(mapClient),
      },
    };

    reportCache.set(cacheKey, { data: response, timestamp: Date.now() });
    return response;
  }

  // Build Odoo POS domains (Mexico City UTC-6)
  const buildOrderDomain = (start: Date, end: Date, extra: any[] = []) => {
    const d: any[] = [
      ['date_order', '>=', toOdooUtcStart(start)],
      ['date_order', '<=', toOdooUtcEnd(end)],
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
      ['order_id.date_order', '>=', toOdooUtcStart(start)],
      ['order_id.date_order', '<=', toOdooUtcEnd(end)],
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

  const getAvailableCategoriesForPeriod = async (): Promise<string[]> => {
    const cachedAll = reportCache.get(`${baseCacheKey}_all_all`);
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
    const prodMap = new Map<number, { id: number; name: string; pieces: number; amount: number }>();
    for (const r of groupedAll || []) {
      const pid = Array.isArray(r.product_id) ? Number(r.product_id[0]) : 0;
      const pname = Array.isArray(r.product_id) ? String(r.product_id[1] || '') : '';
      if (pid) prodMap.set(pid, { id: pid, name: pname, pieces: Number(r.qty || 0), amount: Number(r.price_subtotal_incl || 0) });
    }
    const summary = buildCategorySummaryFromProductMap(prodMap, catIndex);
    const list = [...summary.availableCategories];
    if (isCategoryFiltered && !list.includes(canonicalCategory)) list.push(canonicalCategory);
    return list;
  };

  const buildSkuLookup = (rows: any[]) => {
    const map = new Map<number, { amount: number; pieces: number }>();
    let totalAmount = 0;
    let totalPieces = 0;
    for (const r of rows || []) {
      const pid = Array.isArray(r.product_id) ? Number(r.product_id[0]) : 0;
      const amt = Number(r.price_subtotal_incl || 0);
      const qty = Number(r.qty || 0);
      totalAmount += amt;
      totalPieces += qty;
      if (pid) {
        const prev = map.get(pid) || { amount: 0, pieces: 0 };
        prev.amount += amt;
        prev.pieces += qty;
        map.set(pid, prev);
      }
    }
    return { map, totalAmount, totalPieces };
  };

  // Fetch non-POS data whenever we're in 'all' channel mode (or 'pos_only' without routeId so openQuotations are still shown)
  const catProductIds = isCategoryFiltered ? (catIndex.categoryToProductIds.get(canonicalCategory) || []) : [];
  const scopeIds = activeProductId
    ? [activeProductId]
    : (catProductIds.length > 0 ? catProductIds : [-1]);
  const scopeSet = isCategoryFiltered ? new Set<number>(scopeIds) : null;

  const nonPosPromise = !routeId
    ? fetchNonPosChannelData(currStart, currEnd, prevStart, prevEnd, lastYearStart, lastYearEnd, scopeSet)
    : Promise.resolve(emptyNonPosData());

  let response: SalesReportResponse;

  // =========================================================================
  // PATH B: FILTERED BY A SPECIFIC CATEGORY (and optionally 1 specific SKU!)
  // =========================================================================
  if (isCategoryFiltered) {
    let parentCatReport: SalesReportResponse | null = null;
    if (activeProductId) {
      parentCatReport = await getSalesReport(type, targetDateStr, routeId, canonicalCategory, undefined, effectiveChannel);
    }

    if (type === 'yearly') {
      const [
        currSkuMonthGrouped,
        prevSkuGrouped,
        lySkuGrouped,
        currOrderCount,
        prevOrderCount,
        lastYearOrderCount,
        nonPos,
      ] = await Promise.all([
        executeKw(
          'pos.order.line',
          'read_group',
          [buildLineDomain(currStart, currEnd, scopeIds), ['qty:sum', 'price_subtotal_incl:sum'], ['product_id', 'create_date:month']],
          { lazy: false }
        ),
        executeKw('pos.order.line', 'read_group', [
          buildLineDomain(prevStart, prevEnd, scopeIds),
          ['qty:sum', 'price_subtotal_incl:sum'],
          ['product_id'],
          0,
          200,
        ]),
        executeKw('pos.order.line', 'read_group', [
          buildLineDomain(lastYearStart, lastYearEnd, scopeIds),
          ['qty:sum', 'price_subtotal_incl:sum'],
          ['product_id'],
          0,
          200,
        ]),
        executeKw('pos.order', 'search_count', [buildOrderDomain(currStart, currEnd, [['lines.product_id', 'in', scopeIds]])]),
        executeKw('pos.order', 'search_count', [buildOrderDomain(prevStart, prevEnd, [['lines.product_id', 'in', scopeIds]])]),
        executeKw('pos.order', 'search_count', [buildOrderDomain(lastYearStart, lastYearEnd, [['lines.product_id', 'in', scopeIds]])]),
        nonPosPromise,
      ]);

      const [
        prevMonthsLines,
        lyMonthsLines,
        currMonthsOrders,
        availableCategories,
        currClientOrders,
        currCatLinesForClients,
      ] = await Promise.all([
        executeKw('pos.order.line', 'read_group', [buildLineDomain(prevStart, prevEnd, scopeIds), ['price_subtotal_incl:sum'], ['create_date:month']]),
        executeKw('pos.order.line', 'read_group', [buildLineDomain(lastYearStart, lastYearEnd, scopeIds), ['price_subtotal_incl:sum'], ['create_date:month']]),
        executeKw('pos.order', 'read_group', [buildOrderDomain(currStart, currEnd, [['lines.product_id', 'in', scopeIds]]), ['id:count'], ['date_order:month']]),
        parentCatReport ? Promise.resolve(parentCatReport.availableCategories) : getAvailableCategoriesForPeriod(),
        executeKw('pos.order', 'search_read', [buildOrderDomain(currStart, currEnd, [['lines.product_id', 'in', scopeIds]])], {
          fields: ['id', 'partner_id', 'config_id'],
          limit: 30000,
        }),
        executeKw('pos.order.line', 'search_read', [buildLineDomain(currStart, currEnd, scopeIds)], {
          fields: ['order_id', 'product_id', 'qty', 'price_subtotal_incl'],
          limit: 35000,
        }),
      ]);

      const prevLookup = buildSkuLookup(prevSkuGrouped || []);
      const lyLookup = buildSkuLookup(lySkuGrouped || []);

      if (includeNonPos) {
        for (const [pid, p] of nonPos.saleOrder.prev.byProduct.entries()) {
          const ex = prevLookup.map.get(pid) || { amount: 0, pieces: 0 };
          ex.amount += p.amount; ex.pieces += p.pieces;
          prevLookup.map.set(pid, ex);
        }
        prevLookup.totalAmount += nonPos.saleOrder.prev.sales + nonPos.directInvoice.prev.sales;
        prevLookup.totalPieces += nonPos.saleOrder.prev.pieces;

        for (const [pid, p] of nonPos.saleOrder.lastYear.byProduct.entries()) {
          const ex = lyLookup.map.get(pid) || { amount: 0, pieces: 0 };
          ex.amount += p.amount; ex.pieces += p.pieces;
          lyLookup.map.set(pid, ex);
        }
        lyLookup.totalAmount += nonPos.saleOrder.lastYear.sales + nonPos.directInvoice.lastYear.sales;
        lyLookup.totalPieces += nonPos.saleOrder.lastYear.pieces;
      }

      let currTotalSales = 0;
      let currTotalPieces = 0;
      const monthLinesMap: Record<number, { amount: number; pieces: number }> = {};
      const skuTotalsMap = new Map<number, { id: number; name: string; amount: number; pieces: number; orderCount: number }>();
      const skuMonthSeriesMap: Record<number, Record<string, { amount: number; pieces: number }>> = {};

      for (const row of currSkuMonthGrouped || []) {
        const pid = Array.isArray(row.product_id) ? Number(row.product_id[0]) : 0;
        const pname = Array.isArray(row.product_id) ? String(row.product_id[1] || 'Desconocido') : 'Desconocido';
        const amt = Number(row.price_subtotal_incl || 0);
        const qty = Number(row.qty || 0);
        const cnt = Number(row.__count || 0);
        const mIdx = parseMonthIndexFromGroup(row, 'create_date:month');

        currTotalSales += amt;
        currTotalPieces += qty;

        if (mIdx >= 0 && mIdx <= 11) {
          const prevM = monthLinesMap[mIdx] || { amount: 0, pieces: 0 };
          prevM.amount += amt;
          prevM.pieces += qty;
          monthLinesMap[mIdx] = prevM;

          if (pid) {
            if (!skuMonthSeriesMap[mIdx]) skuMonthSeriesMap[mIdx] = {};
            const pKey = String(pid);
            const curS = skuMonthSeriesMap[mIdx][pKey] || { amount: 0, pieces: 0 };
            curS.amount = Math.round((curS.amount + amt) * 100) / 100;
            curS.pieces = Math.round(curS.pieces + qty);
            skuMonthSeriesMap[mIdx][pKey] = curS;
          }
        }

        if (pid) {
          const prevS = skuTotalsMap.get(pid) || { id: pid, name: pname, amount: 0, pieces: 0, orderCount: 0 };
          prevS.amount += amt;
          prevS.pieces += qty;
          prevS.orderCount += cnt;
          skuTotalsMap.set(pid, prevS);
        }
      }

      if (includeNonPos) {
        currTotalSales += nonPos.saleOrder.curr.sales;
        currTotalPieces += nonPos.saleOrder.curr.pieces;
        for (const [mIdx, mData] of nonPos.saleOrder.curr.byMonth.entries()) {
          const prevM = monthLinesMap[mIdx] || { amount: 0, pieces: 0 };
          prevM.amount += mData.sales;
          prevM.pieces += mData.pieces;
          monthLinesMap[mIdx] = prevM;
          if (!skuMonthSeriesMap[mIdx]) skuMonthSeriesMap[mIdx] = {};
          for (const [pKey, sv] of Object.entries(mData.bySku)) {
            const curS = skuMonthSeriesMap[mIdx][pKey] || { amount: 0, pieces: 0 };
            curS.amount = Math.round((curS.amount + sv.amount) * 100) / 100;
            curS.pieces = Math.round(curS.pieces + sv.pieces);
            skuMonthSeriesMap[mIdx][pKey] = curS;
          }
        }
        for (const p of nonPos.saleOrder.curr.byProduct.values()) {
          const prevS = skuTotalsMap.get(p.id) || { id: p.id, name: p.name, amount: 0, pieces: 0, orderCount: 0 };
          prevS.amount += p.amount;
          prevS.pieces += p.pieces;
          prevS.orderCount += p.orderIds.size;
          skuTotalsMap.set(p.id, prevS);
        }
      }

      const monthOrdersMap: Record<number, number> = {};
      (currMonthsOrders || []).forEach((m: any) => {
        const idx = parseMonthIndexFromGroup(m, 'date_order:month');
        if (idx >= 0) monthOrdersMap[idx] = m.date_order_count || m.__count || 0;
      });
      if (includeNonPos) {
        for (const [mIdx, mData] of nonPos.saleOrder.curr.byMonth.entries()) {
          monthOrdersMap[mIdx] = (monthOrdersMap[mIdx] || 0) + mData.orderIds.size;
        }
      }

      const prevMonthMap: Record<number, number> = {};
      (prevMonthsLines || []).forEach((m: any) => {
        const idx = parseMonthIndexFromGroup(m, 'create_date:month');
        if (idx >= 0) prevMonthMap[idx] = m.price_subtotal_incl || 0;
      });
      if (includeNonPos) {
        for (const [mIdx, mData] of nonPos.saleOrder.prev.byMonth.entries()) {
          prevMonthMap[mIdx] = (prevMonthMap[mIdx] || 0) + mData.sales;
        }
      }

      const lyMonthMap: Record<number, number> = {};
      (lyMonthsLines || []).forEach((m: any) => {
        const idx = parseMonthIndexFromGroup(m, 'create_date:month');
        if (idx >= 0) lyMonthMap[idx] = m.price_subtotal_incl || 0;
      });
      if (includeNonPos) {
        for (const [mIdx, mData] of nonPos.saleOrder.lastYear.byMonth.entries()) {
          lyMonthMap[mIdx] = (lyMonthMap[mIdx] || 0) + mData.sales;
        }
      }

      const dualAxisChart: ChartDataPoint[] = [];
      const comparisonSalesChart: { label: string; actual: number; anterior: number; anoPasado: number }[] = [];
      const skuTimeSeries: SkuTimeSeriesPoint[] = [];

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

        skuTimeSeries.push({
          label: MONTH_NAMES[i].slice(0, 3),
          dateKey: key,
          bySku: skuMonthSeriesMap[i] || {},
        });
      }

      // Per-route breakdown + clients + clientCount per SKU
      const orderMeta = new Map<number, { partnerId: number; partnerName: string; configId: number; configName: string }>();
      for (const o of currClientOrders || []) {
        orderMeta.set(o.id, {
          partnerId: Array.isArray(o.partner_id) ? Number(o.partner_id[0]) : 0,
          partnerName: Array.isArray(o.partner_id) ? String(o.partner_id[1]) : '',
          configId: Array.isArray(o.config_id) ? Number(o.config_id[0]) : 0,
          configName: Array.isArray(o.config_id) ? String(o.config_id[1]) : 'POS Sin Ruta',
        });
      }

      const clientsMap = new Map<number, { id: number; name: string; pieces: number; amount: number; orderIds: Set<number> }>();
      const skuClientSets = new Map<number, Set<number>>();
      const routeAccum = new Map<number, { routeId: number; name: string; amount: number; pieces: number; orderIds: Set<number>; withClientIds: Set<number>; withClientAmt: number; withoutClientIds: Set<number>; withoutClientAmt: number }>();

      for (const l of currCatLinesForClients || []) {
        const oid = Array.isArray(l.order_id) ? Number(l.order_id[0]) : 0;
        const pid = Array.isArray(l.product_id) ? Number(l.product_id[0]) : 0;
        const qty = Number(l.qty || 0);
        const amt = Number(l.price_subtotal_incl || 0);
        const om = orderMeta.get(oid);

        if (om) {
          const rAcc = routeAccum.get(om.configId) || {
            routeId: om.configId,
            name: om.configName,
            amount: 0,
            pieces: 0,
            orderIds: new Set<number>(),
            withClientIds: new Set<number>(),
            withClientAmt: 0,
            withoutClientIds: new Set<number>(),
            withoutClientAmt: 0,
          };
          rAcc.amount += amt;
          rAcc.pieces += qty;
          rAcc.orderIds.add(oid);
          if (om.partnerId) {
            rAcc.withClientIds.add(oid);
            rAcc.withClientAmt += amt;
          } else {
            rAcc.withoutClientIds.add(oid);
            rAcc.withoutClientAmt += amt;
          }
          routeAccum.set(om.configId, rAcc);

          if (om.partnerId) {
            const prev = clientsMap.get(om.partnerId) || {
              id: om.partnerId,
              name: om.partnerName,
              pieces: 0,
              amount: 0,
              orderIds: new Set<number>(),
            };
            prev.pieces += qty;
            prev.amount += amt;
            prev.orderIds.add(oid);
            clientsMap.set(om.partnerId, prev);

            if (pid) {
              const cSet = skuClientSets.get(pid) || new Set<number>();
              cSet.add(om.partnerId);
              skuClientSets.set(pid, cSet);
            }
          }
        }
      }

      if (includeNonPos) {
        for (const c of nonPos.saleOrder.curr.byClient.values()) {
          const prev = clientsMap.get(c.id) || { id: c.id, name: c.name, pieces: 0, amount: 0, orderIds: new Set<number>() };
          prev.pieces += c.pieces;
          prev.amount += c.amount;
          c.orderIds.forEach(id => prev.orderIds.add(id + 10000000));
          clientsMap.set(c.id, prev);
        }
        for (const p of nonPos.saleOrder.curr.byProduct.values()) {
          const cSet = skuClientSets.get(p.id) || new Set<number>();
          p.clientIds.forEach(cid => cSet.add(cid));
          skuClientSets.set(p.id, cSet);
        }
      }

      const rawChannels: Omit<ChannelBreakdownItem, 'sharePct' | 'ticketAvgAmount' | 'growthPrevPct' | 'growthLastYearPct'>[] = Array.from(routeAccum.values()).map(r => ({
        key: `pos_${r.routeId}`,
        channelType: 'pos_route',
        routeId: r.routeId,
        name: r.name,
        amount: r.amount,
        pieces: r.pieces,
        orders: r.orderIds.size,
        withClientOrders: r.withClientIds.size,
        withClientAmount: r.withClientAmt,
        withoutClientOrders: r.withoutClientIds.size,
        withoutClientAmount: r.withoutClientAmt,
      }));
      if (includeNonPos && (nonPos.saleOrder.curr.orders > 0 || nonPos.saleOrder.curr.sales > 0)) {
        rawChannels.push({
          key: 'sale_order',
          channelType: 'sale_order',
          name: 'Órdenes de Venta / Venta Directa',
          amount: nonPos.saleOrder.curr.sales,
          pieces: nonPos.saleOrder.curr.pieces,
          orders: nonPos.saleOrder.curr.orders,
          withClientOrders: nonPos.saleOrder.curr.withClientOrders,
          withClientAmount: nonPos.saleOrder.curr.withClientAmount,
          withoutClientOrders: nonPos.saleOrder.curr.withoutClientOrders,
          withoutClientAmount: nonPos.saleOrder.curr.withoutClientAmount,
          prevAmount: nonPos.saleOrder.prev.sales,
          lastYearAmount: nonPos.saleOrder.lastYear.sales,
        });
      }
      const { breakdown: channelBreakdown, totals: channelTotals } = finalizeChannelBreakdown(rawChannels);

      const skuItems: TopItem[] = Array.from(skuTotalsMap.values())
        .filter(s => s.pieces > 0 || s.amount > 0)
        .map(s =>
          enrichSkuItem(
            { ...s, clientCount: skuClientSets.get(s.id)?.size || 0 },
            currTotalSales,
            prevLookup.map,
            lyLookup.map
          )
        );

      const topProductsByAmount = parentCatReport
        ? parentCatReport.topProducts.byAmount
        : [...skuItems].sort((a, b) => b.amount - a.amount);
      const topProductsByPieces = parentCatReport
        ? parentCatReport.topProducts.byPieces
        : [...skuItems].sort((a, b) => b.pieces - a.pieces);

      const clientArr = Array.from(clientsMap.values());
      const mapClient = (c: { id: number; name: string; pieces: number; amount: number; orderIds: Set<number> }): TopItem => ({
        id: c.id,
        name: c.name,
        pieces: Math.round(c.pieces),
        amount: Math.round(c.amount * 100) / 100,
        avgPrice: c.pieces > 0 ? Math.round((c.amount / c.pieces) * 100) / 100 : 0,
        orderCount: c.orderIds.size,
      });

      const finalCurrOrders = Number(currOrderCount || 0) + (includeNonPos ? nonPos.saleOrder.curr.orders : 0);
      const finalPrevOrders = Number(prevOrderCount || 0) + (includeNonPos ? nonPos.saleOrder.prev.orders : 0);
      const finalLyOrders = Number(lastYearOrderCount || 0) + (includeNonPos ? nonPos.saleOrder.lastYear.orders : 0);

      response = {
        periodType: 'yearly',
        periodLabel,
        selectedChannel: effectiveChannel,
        selectedRouteId: routeId || null,
        selectedCategory: canonicalCategory,
        selectedProductId: activeProductId,
        selectedProductName: activeProductName,
        availableCategories,
        availableSkus: topProductsByAmount.map(s => ({ id: s.id, name: s.name })),
        currentRange: { start: formatDateStr(currStart), end: formatDateStr(currEnd) },
        previousRange: { start: formatDateStr(prevStart), end: formatDateStr(prevEnd) },
        lastYearRange: { start: formatDateStr(lastYearStart), end: formatDateStr(lastYearEnd) },
        kpis: buildComparisonKPIs(
          currTotalSales,
          currTotalPieces,
          finalCurrOrders,
          prevLookup.totalAmount,
          prevLookup.totalPieces,
          finalPrevOrders,
          lyLookup.totalAmount,
          lyLookup.totalPieces,
          finalLyOrders
        ),
        dualAxisChart,
        comparisonSalesChart,
        skuTimeSeries: parentCatReport ? parentCatReport.skuTimeSeries : skuTimeSeries,
        channelBreakdown,
        channelTotals,
        openQuotations: nonPos.openQuotations,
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
      // Weekly or Monthly + Category (and optional single SKU)
      const [
        currOrders,
        prevSkuGrouped,
        lySkuGrouped,
        prevOrderCount,
        lastYearOrderCount,
        nonPos,
      ] = await Promise.all([
        executeKw('pos.order', 'search_read', [buildOrderDomain(currStart, currEnd, [['lines.product_id', 'in', scopeIds]])], {
          fields: ['id', 'date_order', 'partner_id', 'config_id'],
          limit: 3000,
        }),
        executeKw('pos.order.line', 'read_group', [
          buildLineDomain(prevStart, prevEnd, scopeIds),
          ['qty:sum', 'price_subtotal_incl:sum'],
          ['product_id'],
          0,
          200,
        ]),
        executeKw('pos.order.line', 'read_group', [
          buildLineDomain(lastYearStart, lastYearEnd, scopeIds),
          ['qty:sum', 'price_subtotal_incl:sum'],
          ['product_id'],
          0,
          200,
        ]),
        executeKw('pos.order', 'search_count', [buildOrderDomain(prevStart, prevEnd, [['lines.product_id', 'in', scopeIds]])]),
        executeKw('pos.order', 'search_count', [buildOrderDomain(lastYearStart, lastYearEnd, [['lines.product_id', 'in', scopeIds]])]),
        nonPosPromise,
      ]);

      const currOrderIds = (currOrders || []).map((o: any) => o.id);

      const [
        currCatLines,
        prevDaysRes,
        lyDaysRes,
        availableCategories,
      ] = await Promise.all([
        currOrderIds.length > 0
          ? executeKw(
              'pos.order.line',
              'search_read',
              [[['order_id', 'in', currOrderIds], ['product_id', 'in', scopeIds]]],
              {
                fields: ['order_id', 'product_id', 'qty', 'price_subtotal_incl'],
                limit: 15000,
              }
            )
          : Promise.resolve([]),
        executeKw('pos.order.line', 'read_group', [buildLineDomain(prevStart, prevEnd, scopeIds), ['price_subtotal_incl:sum'], ['create_date:day']]),
        executeKw('pos.order.line', 'read_group', [buildLineDomain(lastYearStart, lastYearEnd, scopeIds), ['price_subtotal_incl:sum'], ['create_date:day']]),
        parentCatReport ? Promise.resolve(parentCatReport.availableCategories) : getAvailableCategoriesForPeriod(),
      ]);

      const prevLookup = buildSkuLookup(prevSkuGrouped || []);
      const lyLookup = buildSkuLookup(lySkuGrouped || []);

      if (includeNonPos) {
        for (const [pid, p] of nonPos.saleOrder.prev.byProduct.entries()) {
          const ex = prevLookup.map.get(pid) || { amount: 0, pieces: 0 };
          ex.amount += p.amount; ex.pieces += p.pieces;
          prevLookup.map.set(pid, ex);
        }
        prevLookup.totalAmount += nonPos.saleOrder.prev.sales;
        prevLookup.totalPieces += nonPos.saleOrder.prev.pieces;

        for (const [pid, p] of nonPos.saleOrder.lastYear.byProduct.entries()) {
          const ex = lyLookup.map.get(pid) || { amount: 0, pieces: 0 };
          ex.amount += p.amount; ex.pieces += p.pieces;
          lyLookup.map.set(pid, ex);
        }
        lyLookup.totalAmount += nonPos.saleOrder.lastYear.sales;
        lyLookup.totalPieces += nonPos.saleOrder.lastYear.pieces;
      }

      const orderMetaMap = new Map<number, { dateStr: string; partnerId: number; partnerName: string; configId: number; configName: string }>();
      for (const o of currOrders || []) {
        orderMetaMap.set(o.id, {
          dateStr: utcStrToMxDateStr(o.date_order || ''),
          partnerId: o.partner_id ? o.partner_id[0] : 0,
          partnerName: o.partner_id ? o.partner_id[1] : '',
          configId: Array.isArray(o.config_id) ? Number(o.config_id[0]) : 0,
          configName: Array.isArray(o.config_id) ? String(o.config_id[1]) : 'POS Sin Ruta',
        });
      }

      const chartIntervals = new Map<
        string,
        {
          label: string;
          dateKey: string;
          totalSales: number;
          totalPieces: number;
          orderIds: Set<number>;
          bySku: Record<string, { amount: number; pieces: number }>;
        }
      >();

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
            bySku: {},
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
            bySku: {},
          });
        }
      }

      let currTotalSales = 0;
      let currTotalPieces = 0;
      const distinctOrderIds = new Set<number>();
      const skuMap = new Map<number, { id: number; name: string; pieces: number; amount: number; orderIds: Set<number>; clientIds: Set<number> }>();
      const clientsMap = new Map<number, { id: number; name: string; pieces: number; amount: number; orderIds: Set<number> }>();
      const routeAccum = new Map<number, { routeId: number; name: string; amount: number; pieces: number; orderIds: Set<number>; withClientIds: Set<number>; withClientAmt: number; withoutClientIds: Set<number>; withoutClientAmt: number }>();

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
          const rAcc = routeAccum.get(meta.configId) || {
            routeId: meta.configId,
            name: meta.configName,
            amount: 0,
            pieces: 0,
            orderIds: new Set<number>(),
            withClientIds: new Set<number>(),
            withClientAmt: 0,
            withoutClientIds: new Set<number>(),
            withoutClientAmt: 0,
          };
          rAcc.amount += amt;
          rAcc.pieces += qty;
          if (oid) rAcc.orderIds.add(oid);
          if (meta.partnerId) {
            if (oid) rAcc.withClientIds.add(oid);
            rAcc.withClientAmt += amt;
          } else {
            if (oid) rAcc.withoutClientIds.add(oid);
            rAcc.withoutClientAmt += amt;
          }
          routeAccum.set(meta.configId, rAcc);

          const bucket = chartIntervals.get(meta.dateStr);
          if (bucket) {
            bucket.totalSales += amt;
            bucket.totalPieces += qty;
            if (oid) bucket.orderIds.add(oid);
            if (pid) {
              const pKey = String(pid);
              const curS = bucket.bySku[pKey] || { amount: 0, pieces: 0 };
              curS.amount = Math.round((curS.amount + amt) * 100) / 100;
              curS.pieces = Math.round(curS.pieces + qty);
              bucket.bySku[pKey] = curS;
            }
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
            clientIds: new Set<number>(),
          };
          s.pieces += qty;
          s.amount += amt;
          if (oid) s.orderIds.add(oid);
          if (meta?.partnerId) s.clientIds.add(meta.partnerId);
          skuMap.set(pid, s);
        }
      }

      // Merge Non-POS sale.order into current period if channel === 'all'
      if (includeNonPos) {
        currTotalSales += nonPos.saleOrder.curr.sales;
        currTotalPieces += nonPos.saleOrder.curr.pieces;

        for (const [dKey, dVal] of nonPos.saleOrder.curr.byDate.entries()) {
          const bucket = chartIntervals.get(dKey);
          if (bucket) {
            bucket.totalSales += dVal.sales;
            bucket.totalPieces += dVal.pieces;
            dVal.orderIds.forEach(id => bucket.orderIds.add(id + 10000000));
            for (const [pKey, sv] of Object.entries(dVal.bySku)) {
              const curS = bucket.bySku[pKey] || { amount: 0, pieces: 0 };
              curS.amount = Math.round((curS.amount + sv.amount) * 100) / 100;
              curS.pieces = Math.round(curS.pieces + sv.pieces);
              bucket.bySku[pKey] = curS;
            }
          }
        }

        for (const p of nonPos.saleOrder.curr.byProduct.values()) {
          const s = skuMap.get(p.id) || {
            id: p.id,
            name: p.name,
            pieces: 0,
            amount: 0,
            orderIds: new Set<number>(),
            clientIds: new Set<number>(),
          };
          s.pieces += p.pieces;
          s.amount += p.amount;
          p.orderIds.forEach(id => s.orderIds.add(id + 10000000));
          p.clientIds.forEach(cid => s.clientIds.add(cid));
          skuMap.set(p.id, s);
        }

        for (const c of nonPos.saleOrder.curr.byClient.values()) {
          const ex = clientsMap.get(c.id) || { id: c.id, name: c.name, pieces: 0, amount: 0, orderIds: new Set<number>() };
          ex.pieces += c.pieces;
          ex.amount += c.amount;
          c.orderIds.forEach(id => ex.orderIds.add(id + 10000000));
          clientsMap.set(c.id, ex);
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

      const skuTimeSeries: SkuTimeSeriesPoint[] = Array.from(chartIntervals.values()).map(it => ({
        label: it.label,
        dateKey: it.dateKey,
        bySku: it.bySku,
      }));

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
          const curD = new Date(currStart); curD.setDate(curD.getDate() + i);
          const pD = new Date(prevStart); pD.setDate(pD.getDate() + i);
          const lyD = new Date(lastYearStart); lyD.setDate(lyD.getDate() + i);
          const curSum = chartIntervals.get(formatDateStr(curD))?.totalSales || 0;
          const prevNonPos = includeNonPos ? (nonPos.saleOrder.prev.byDate.get(formatDateStr(pD))?.sales || 0) : 0;
          const lyNonPos = includeNonPos ? (nonPos.saleOrder.lastYear.byDate.get(formatDateStr(lyD))?.sales || 0) : 0;

          comparisonSalesChart.push({
            label: daysArr[i],
            actual: Math.round(curSum),
            anterior: Math.round((prevDayMap[i] || 0) + prevNonPos),
            anoPasado: Math.round((lyDayMap[i] || 0) + lyNonPos),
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
        if (includeNonPos) {
          for (const [k, v] of nonPos.saleOrder.prev.byDate.entries()) {
            const dayNum = parseInt(k.split('-')[2] || '1', 10);
            prevWeekTotals[Math.min(4, Math.floor((dayNum - 1) / 7) + 1)] += v.sales;
          }
          for (const [k, v] of nonPos.saleOrder.lastYear.byDate.entries()) {
            const dayNum = parseInt(k.split('-')[2] || '1', 10);
            lyWeekTotals[Math.min(4, Math.floor((dayNum - 1) / 7) + 1)] += v.sales;
          }
        }
        for (let w = 1; w <= 4; w++) {
          comparisonSalesChart.push({
            label: `Semana ${w}`,
            actual: Math.round(curWeekTotals[w] || 0),
            anterior: Math.round(prevWeekTotals[w] || 0),
            anoPasado: Math.round(lyWeekTotals[w] || 0),
          });
        }
      }

      const rawChannels: Omit<ChannelBreakdownItem, 'sharePct' | 'ticketAvgAmount' | 'growthPrevPct' | 'growthLastYearPct'>[] = Array.from(routeAccum.values()).map(r => ({
        key: `pos_${r.routeId}`,
        channelType: 'pos_route',
        routeId: r.routeId,
        name: r.name,
        amount: r.amount,
        pieces: r.pieces,
        orders: r.orderIds.size,
        withClientOrders: r.withClientIds.size,
        withClientAmount: r.withClientAmt,
        withoutClientOrders: r.withoutClientIds.size,
        withoutClientAmount: r.withoutClientAmt,
      }));
      if (includeNonPos && (nonPos.saleOrder.curr.orders > 0 || nonPos.saleOrder.curr.sales > 0)) {
        rawChannels.push({
          key: 'sale_order',
          channelType: 'sale_order',
          name: 'Órdenes de Venta / Venta Directa',
          amount: nonPos.saleOrder.curr.sales,
          pieces: nonPos.saleOrder.curr.pieces,
          orders: nonPos.saleOrder.curr.orders,
          withClientOrders: nonPos.saleOrder.curr.withClientOrders,
          withClientAmount: nonPos.saleOrder.curr.withClientAmount,
          withoutClientOrders: nonPos.saleOrder.curr.withoutClientOrders,
          withoutClientAmount: nonPos.saleOrder.curr.withoutClientAmount,
          prevAmount: nonPos.saleOrder.prev.sales,
          lastYearAmount: nonPos.saleOrder.lastYear.sales,
        });
      }
      const { breakdown: channelBreakdown, totals: channelTotals } = finalizeChannelBreakdown(rawChannels);

      const skuItems: TopItem[] = Array.from(skuMap.values())
        .filter(s => s.pieces > 0 || s.amount > 0)
        .map(s =>
          enrichSkuItem(
            {
              id: s.id,
              name: s.name,
              pieces: s.pieces,
              amount: s.amount,
              orderCount: s.orderIds.size,
              clientCount: s.clientIds.size,
            },
            currTotalSales,
            prevLookup.map,
            lyLookup.map
          )
        );

      const topProductsByAmount = parentCatReport
        ? parentCatReport.topProducts.byAmount
        : [...skuItems].sort((a, b) => b.amount - a.amount);
      const topProductsByPieces = parentCatReport
        ? parentCatReport.topProducts.byPieces
        : [...skuItems].sort((a, b) => b.pieces - a.pieces);

      const clientsArr = Array.from(clientsMap.values());
      const mapClient = (c: { id: number; name: string; pieces: number; amount: number; orderIds: Set<number> }): TopItem => ({
        id: c.id,
        name: c.name,
        pieces: Math.round(c.pieces),
        amount: Math.round(c.amount * 100) / 100,
        avgPrice: c.pieces > 0 ? Math.round((c.amount / c.pieces) * 100) / 100 : 0,
        orderCount: c.orderIds.size,
      });

      const finalCurrOrders = distinctOrderIds.size + (includeNonPos ? nonPos.saleOrder.curr.orders : 0);
      const finalPrevOrders = Number(prevOrderCount || 0) + (includeNonPos ? nonPos.saleOrder.prev.orders : 0);
      const finalLyOrders = Number(lastYearOrderCount || 0) + (includeNonPos ? nonPos.saleOrder.lastYear.orders : 0);

      response = {
        periodType: type,
        periodLabel,
        selectedChannel: effectiveChannel,
        selectedRouteId: routeId || null,
        selectedCategory: canonicalCategory,
        selectedProductId: activeProductId,
        selectedProductName: activeProductName,
        availableCategories,
        availableSkus: topProductsByAmount.map(s => ({ id: s.id, name: s.name })),
        currentRange: { start: formatDateStr(currStart), end: formatDateStr(currEnd) },
        previousRange: { start: formatDateStr(prevStart), end: formatDateStr(prevEnd) },
        lastYearRange: { start: formatDateStr(lastYearStart), end: formatDateStr(lastYearEnd) },
        kpis: buildComparisonKPIs(
          currTotalSales,
          currTotalPieces,
          finalCurrOrders,
          prevLookup.totalAmount,
          prevLookup.totalPieces,
          finalPrevOrders,
          lyLookup.totalAmount,
          lyLookup.totalPieces,
          finalLyOrders
        ),
        dualAxisChart,
        comparisonSalesChart,
        skuTimeSeries: parentCatReport ? parentCatReport.skuTimeSeries : skuTimeSeries,
        channelBreakdown,
        channelTotals,
        openQuotations: nonPos.openQuotations,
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
  // PATH A: UNFILTERED ("Todas las Categorías") -> Overall KPIs + Channel Breakdown + Category Breakdown (NO SKUs)
  // =========================================================================
  if (type === 'yearly') {
    const [
      currByCfg,
      prevByCfg,
      lyByCfg,
      currNoClientByCfg,
      currLineAgg,
      prevLineAgg,
      lastYearLineAgg,
      nonPos,
    ] = await Promise.all([
      executeKw('pos.order', 'read_group', [buildOrderDomain(currStart, currEnd), ['amount_total:sum'], ['config_id']]),
      executeKw('pos.order', 'read_group', [buildOrderDomain(prevStart, prevEnd), ['amount_total:sum'], ['config_id']]),
      executeKw('pos.order', 'read_group', [buildOrderDomain(lastYearStart, lastYearEnd), ['amount_total:sum'], ['config_id']]),
      executeKw('pos.order', 'read_group', [buildOrderDomain(currStart, currEnd, [['partner_id', '=', false]]), ['amount_total:sum'], ['config_id']]),
      executeKw('pos.order.line', 'read_group', [buildLineDomain(currStart, currEnd), ['qty:sum'], []]),
      executeKw('pos.order.line', 'read_group', [buildLineDomain(prevStart, prevEnd), ['qty:sum'], []]),
      executeKw('pos.order.line', 'read_group', [buildLineDomain(lastYearStart, lastYearEnd), ['qty:sum'], []]),
      nonPosPromise,
    ]);

    const [
      currMonthsOrders,
      prevMonthsOrders,
      lastYearMonthsOrders,
      currMonthsLines,
      allProductsGroupedRes,
      topClientsByAmountRes,
    ] = await Promise.all([
      executeKw('pos.order', 'read_group', [buildOrderDomain(currStart, currEnd), ['amount_total:sum'], ['date_order:month']]),
      executeKw('pos.order', 'read_group', [buildOrderDomain(prevStart, prevEnd), ['amount_total:sum'], ['date_order:month']]),
      executeKw('pos.order', 'read_group', [buildOrderDomain(lastYearStart, lastYearEnd), ['amount_total:sum'], ['date_order:month']]),
      executeKw('pos.order.line', 'read_group', [buildLineDomain(currStart, currEnd), ['qty:sum'], ['create_date:month']]),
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
        15,
        'amount_total desc',
      ]),
    ]);

    // Build per-route breakdown for yearly
    const prevCfgMap = new Map<number, number>();
    for (const c of prevByCfg || []) {
      if (Array.isArray(c.config_id)) prevCfgMap.set(Number(c.config_id[0]), Number(c.amount_total || 0));
    }
    const lyCfgMap = new Map<number, number>();
    for (const c of lyByCfg || []) {
      if (Array.isArray(c.config_id)) lyCfgMap.set(Number(c.config_id[0]), Number(c.amount_total || 0));
    }
    const noClientCfgMap = new Map<number, { count: number; amount: number }>();
    for (const c of currNoClientByCfg || []) {
      if (Array.isArray(c.config_id)) {
        noClientCfgMap.set(Number(c.config_id[0]), {
          count: Number(c.config_id_count || c.__count || 0),
          amount: Number(c.amount_total || 0),
        });
      }
    }

    let posCurrSales = 0, posCurrOrders = 0;
    const rawChannels: Omit<ChannelBreakdownItem, 'sharePct' | 'ticketAvgAmount' | 'growthPrevPct' | 'growthLastYearPct'>[] = [];
    for (const c of currByCfg || []) {
      const cfgId = Array.isArray(c.config_id) ? Number(c.config_id[0]) : 0;
      const cfgName = Array.isArray(c.config_id) ? String(c.config_id[1]) : 'POS Sin Ruta';
      const amt = Number(c.amount_total || 0);
      const cnt = Number(c.config_id_count || c.__count || 0);
      const nc = noClientCfgMap.get(cfgId) || { count: 0, amount: 0 };
      posCurrSales += amt;
      posCurrOrders += cnt;
      rawChannels.push({
        key: `pos_${cfgId}`,
        channelType: 'pos_route',
        routeId: cfgId,
        name: cfgName,
        amount: amt,
        pieces: 0,
        orders: cnt,
        withClientOrders: Math.max(0, cnt - nc.count),
        withClientAmount: amt - nc.amount,
        withoutClientOrders: nc.count,
        withoutClientAmount: nc.amount,
        prevAmount: prevCfgMap.get(cfgId) || 0,
        lastYearAmount: lyCfgMap.get(cfgId) || 0,
      });
    }

    if (includeNonPos) {
      if (nonPos.saleOrder.curr.orders > 0 || nonPos.saleOrder.curr.sales > 0) {
        rawChannels.push({
          key: 'sale_order',
          channelType: 'sale_order',
          name: 'Órdenes de Venta / Venta Directa',
          amount: nonPos.saleOrder.curr.sales,
          pieces: nonPos.saleOrder.curr.pieces,
          orders: nonPos.saleOrder.curr.orders,
          withClientOrders: nonPos.saleOrder.curr.withClientOrders,
          withClientAmount: nonPos.saleOrder.curr.withClientAmount,
          withoutClientOrders: nonPos.saleOrder.curr.withoutClientOrders,
          withoutClientAmount: nonPos.saleOrder.curr.withoutClientAmount,
          prevAmount: nonPos.saleOrder.prev.sales,
          lastYearAmount: nonPos.saleOrder.lastYear.sales,
        });
      }
      if (nonPos.directInvoice.curr.orders > 0 || Math.abs(nonPos.directInvoice.curr.sales) > 0) {
        rawChannels.push({
          key: 'direct_invoice',
          channelType: 'direct_invoice',
          name: 'Facturación Directa (sin POS / OV)',
          amount: nonPos.directInvoice.curr.sales,
          pieces: nonPos.directInvoice.curr.pieces,
          orders: nonPos.directInvoice.curr.orders,
          withClientOrders: nonPos.directInvoice.curr.withClientOrders,
          withClientAmount: nonPos.directInvoice.curr.withClientAmount,
          withoutClientOrders: nonPos.directInvoice.curr.withoutClientOrders,
          withoutClientAmount: nonPos.directInvoice.curr.withoutClientAmount,
          prevAmount: nonPos.directInvoice.prev.sales,
          lastYearAmount: nonPos.directInvoice.lastYear.sales,
        });
      }
    }

    const { breakdown: channelBreakdown, totals: channelTotals } = finalizeChannelBreakdown(rawChannels);

    const posPrevSales = (prevByCfg || []).reduce((a: number, c: any) => a + Number(c.amount_total || 0), 0);
    const posPrevOrders = (prevByCfg || []).reduce((a: number, c: any) => a + Number(c.config_id_count || c.__count || 0), 0);
    const posLySales = (lyByCfg || []).reduce((a: number, c: any) => a + Number(c.amount_total || 0), 0);
    const posLyOrders = (lyByCfg || []).reduce((a: number, c: any) => a + Number(c.config_id_count || c.__count || 0), 0);

    const extraCurrSales = includeNonPos ? (nonPos.saleOrder.curr.sales + nonPos.directInvoice.curr.sales) : 0;
    const extraCurrPieces = includeNonPos ? (nonPos.saleOrder.curr.pieces + nonPos.directInvoice.curr.pieces) : 0;
    const extraCurrOrders = includeNonPos ? (nonPos.saleOrder.curr.orders + nonPos.directInvoice.curr.orders) : 0;

    const extraPrevSales = includeNonPos ? (nonPos.saleOrder.prev.sales + nonPos.directInvoice.prev.sales) : 0;
    const extraPrevPieces = includeNonPos ? (nonPos.saleOrder.prev.pieces + nonPos.directInvoice.prev.pieces) : 0;
    const extraPrevOrders = includeNonPos ? (nonPos.saleOrder.prev.orders + nonPos.directInvoice.prev.orders) : 0;

    const extraLySales = includeNonPos ? (nonPos.saleOrder.lastYear.sales + nonPos.directInvoice.lastYear.sales) : 0;
    const extraLyPieces = includeNonPos ? (nonPos.saleOrder.lastYear.pieces + nonPos.directInvoice.lastYear.pieces) : 0;
    const extraLyOrders = includeNonPos ? (nonPos.saleOrder.lastYear.orders + nonPos.directInvoice.lastYear.orders) : 0;

    const currTotalSales = posCurrSales + extraCurrSales;
    const currOrderCount = posCurrOrders + extraCurrOrders;
    const currTotalPieces = Number(currLineAgg?.[0]?.qty || 0) + extraCurrPieces;

    const prevTotalSales = posPrevSales + extraPrevSales;
    const prevOrderCount = posPrevOrders + extraPrevOrders;
    const prevTotalPieces = Number(prevLineAgg?.[0]?.qty || 0) + extraPrevPieces;

    const lastYearTotalSales = posLySales + extraLySales;
    const lastYearOrderCount = posLyOrders + extraLyOrders;
    const lastYearTotalPieces = Number(lastYearLineAgg?.[0]?.qty || 0) + extraLyPieces;

    const dualAxisChart: ChartDataPoint[] = [];
    const comparisonSalesChart: { label: string; actual: number; anterior: number; anoPasado: number }[] = [];

    const monthSalesMap: Record<number, { amount: number; count: number }> = {};
    (currMonthsOrders || []).forEach((m: any) => {
      const monthIdx = parseMonthIndexFromGroup(m, 'date_order:month');
      if (monthIdx >= 0) {
        monthSalesMap[monthIdx] = { amount: m.amount_total || 0, count: m.date_order_count || m.__count || 0 };
      }
    });
    const monthPiecesMap: Record<number, number> = {};
    (currMonthsLines || []).forEach((m: any) => {
      const monthIdx = parseMonthIndexFromGroup(m, 'create_date:month');
      if (monthIdx >= 0) monthPiecesMap[monthIdx] = m.qty || 0;
    });
    const prevMonthSalesMap: Record<number, number> = {};
    (prevMonthsOrders || []).forEach((m: any) => {
      const monthIdx = parseMonthIndexFromGroup(m, 'date_order:month');
      if (monthIdx >= 0) prevMonthSalesMap[monthIdx] = m.amount_total || 0;
    });
    const lyMonthSalesMap: Record<number, number> = {};
    (lastYearMonthsOrders || []).forEach((m: any) => {
      const monthIdx = parseMonthIndexFromGroup(m, 'date_order:month');
      if (monthIdx >= 0) lyMonthSalesMap[monthIdx] = m.amount_total || 0;
    });

    if (includeNonPos) {
      for (const src of [nonPos.saleOrder, nonPos.directInvoice]) {
        for (const [mIdx, mv] of src.curr.byMonth.entries()) {
          const ex = monthSalesMap[mIdx] || { amount: 0, count: 0 };
          ex.amount += mv.sales; ex.count += mv.orderIds.size;
          monthSalesMap[mIdx] = ex;
          monthPiecesMap[mIdx] = (monthPiecesMap[mIdx] || 0) + mv.pieces;
        }
        for (const [mIdx, mv] of src.prev.byMonth.entries()) prevMonthSalesMap[mIdx] = (prevMonthSalesMap[mIdx] || 0) + mv.sales;
        for (const [mIdx, mv] of src.lastYear.byMonth.entries()) lyMonthSalesMap[mIdx] = (lyMonthSalesMap[mIdx] || 0) + mv.sales;
      }
    }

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

    // Merge products for categorySummary
    const prodMap = new Map<number, { id: number; name: string; pieces: number; amount: number }>();
    for (const r of allProductsGroupedRes || []) {
      const pid = Array.isArray(r.product_id) ? Number(r.product_id[0]) : 0;
      const pname = Array.isArray(r.product_id) ? String(r.product_id[1] || '') : '';
      if (pid) prodMap.set(pid, { id: pid, name: pname, pieces: Number(r.qty || 0), amount: Number(r.price_subtotal_incl || 0) });
    }
    if (includeNonPos) {
      for (const p of nonPos.saleOrder.curr.byProduct.values()) {
        const ex = prodMap.get(p.id) || { id: p.id, name: p.name, pieces: 0, amount: 0 };
        ex.pieces += p.pieces; ex.amount += p.amount;
        prodMap.set(p.id, ex);
      }
    }
    const catBreakdown = buildCategorySummaryFromProductMap(prodMap, catIndex);

    // Clients merge
    const clientMap = new Map<number, TopItem>();
    for (const item of topClientsByAmountRes || []) {
      const cid = item.partner_id ? Number(item.partner_id[0]) : 0;
      if (!cid) continue;
      clientMap.set(cid, {
        id: cid,
        name: item.partner_id[1] || 'Desconocido',
        pieces: 0,
        amount: Math.round((item.amount_total || 0) * 100) / 100,
        avgPrice: 0,
        orderCount: item.partner_id_count || item.__count || 0,
      });
    }
    if (includeNonPos) {
      for (const src of [nonPos.saleOrder.curr, nonPos.directInvoice.curr]) {
        for (const c of src.byClient.values()) {
          const ex = clientMap.get(c.id) || { id: c.id, name: c.name, pieces: 0, amount: 0, avgPrice: 0, orderCount: 0 };
          ex.amount = Math.round((ex.amount + c.amount) * 100) / 100;
          ex.pieces += Math.round(c.pieces);
          ex.orderCount = (ex.orderCount || 0) + c.orderIds.size;
          clientMap.set(c.id, ex);
        }
      }
    }
    const topClientsSorted = Array.from(clientMap.values()).sort((a, b) => b.amount - a.amount).slice(0, 10);

    response = {
      periodType: 'yearly',
      periodLabel,
      selectedChannel: effectiveChannel,
      selectedRouteId: routeId || null,
      selectedCategory: 'all',
      selectedProductId: null,
      selectedProductName: null,
      availableCategories: catBreakdown.availableCategories,
      availableSkus: [],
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
      skuTimeSeries: [],
      channelBreakdown,
      channelTotals,
      openQuotations: nonPos.openQuotations,
      categorySummary: {
        byAmount: catBreakdown.byAmount,
        byPieces: catBreakdown.byPieces,
      },
      topProducts: {
        byAmount: [],
        byPieces: [],
      },
      topClients: {
        byAmount: topClientsSorted,
        byPieces: topClientsSorted,
      },
    };
  } else {
    // Weekly or Monthly (Unfiltered)
    const [
      currOrders,
      prevByCfg,
      lyByCfg,
      prevLineAgg,
      lastYearLineAgg,
      nonPos,
    ] = await Promise.all([
      executeKw('pos.order', 'search_read', [buildOrderDomain(currStart, currEnd)], {
        fields: ['id', 'name', 'date_order', 'amount_total', 'partner_id', 'config_id'],
        limit: 4000,
      }),
      executeKw('pos.order', 'read_group', [buildOrderDomain(prevStart, prevEnd), ['amount_total:sum'], ['config_id']]),
      executeKw('pos.order', 'read_group', [buildOrderDomain(lastYearStart, lastYearEnd), ['amount_total:sum'], ['config_id']]),
      executeKw('pos.order.line', 'read_group', [buildLineDomain(prevStart, prevEnd), ['qty:sum'], []]),
      executeKw('pos.order.line', 'read_group', [buildLineDomain(lastYearStart, lastYearEnd), ['qty:sum'], []]),
      nonPosPromise,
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
    let posCurrPieces = 0;
    (currLinesByOrder || []).forEach((l: any) => {
      if (l.order_id) {
        const q = l.qty || 0;
        piecesByOrder[l.order_id[0]] = q;
        posCurrPieces += q;
      }
    });

    // Per-route breakdown for weekly/monthly (with exact Con Cliente / Sin Cliente + pieces!)
    const prevCfgMap = new Map<number, number>();
    let posPrevSales = 0, posPrevOrders = 0;
    for (const c of prevByCfg || []) {
      const amt = Number(c.amount_total || 0);
      const cnt = Number(c.config_id_count || c.__count || 0);
      posPrevSales += amt;
      posPrevOrders += cnt;
      if (Array.isArray(c.config_id)) prevCfgMap.set(Number(c.config_id[0]), amt);
    }

    const lyCfgMap = new Map<number, number>();
    let posLySales = 0, posLyOrders = 0;
    for (const c of lyByCfg || []) {
      const amt = Number(c.amount_total || 0);
      const cnt = Number(c.config_id_count || c.__count || 0);
      posLySales += amt;
      posLyOrders += cnt;
      if (Array.isArray(c.config_id)) lyCfgMap.set(Number(c.config_id[0]), amt);
    }

    const routeAccum = new Map<number, { routeId: number; name: string; amount: number; pieces: number; orders: number; withClientOrders: number; withClientAmount: number; withoutClientOrders: number; withoutClientAmount: number }>();
    let posCurrSales = 0;
    for (const o of currOrders || []) {
      const amt = Number(o.amount_total || 0);
      const pcs = Number(piecesByOrder[o.id] || 0);
      const cfgId = Array.isArray(o.config_id) ? Number(o.config_id[0]) : 0;
      const cfgName = Array.isArray(o.config_id) ? String(o.config_id[1]) : 'POS Sin Ruta';
      const hasPartner = Array.isArray(o.partner_id) && Boolean(o.partner_id[0]);

      posCurrSales += amt;
      const r = routeAccum.get(cfgId) || {
        routeId: cfgId,
        name: cfgName,
        amount: 0,
        pieces: 0,
        orders: 0,
        withClientOrders: 0,
        withClientAmount: 0,
        withoutClientOrders: 0,
        withoutClientAmount: 0,
      };
      r.amount += amt;
      r.pieces += pcs;
      r.orders += 1;
      if (hasPartner) {
        r.withClientOrders += 1;
        r.withClientAmount += amt;
      } else {
        r.withoutClientOrders += 1;
        r.withoutClientAmount += amt;
      }
      routeAccum.set(cfgId, r);
    }

    const rawChannels: Omit<ChannelBreakdownItem, 'sharePct' | 'ticketAvgAmount' | 'growthPrevPct' | 'growthLastYearPct'>[] = Array.from(routeAccum.values()).map(r => ({
      key: `pos_${r.routeId}`,
      channelType: 'pos_route',
      routeId: r.routeId,
      name: r.name,
      amount: r.amount,
      pieces: r.pieces,
      orders: r.orders,
      withClientOrders: r.withClientOrders,
      withClientAmount: r.withClientAmount,
      withoutClientOrders: r.withoutClientOrders,
      withoutClientAmount: r.withoutClientAmount,
      prevAmount: prevCfgMap.get(r.routeId) || 0,
      lastYearAmount: lyCfgMap.get(r.routeId) || 0,
    }));

    if (includeNonPos) {
      if (nonPos.saleOrder.curr.orders > 0 || nonPos.saleOrder.curr.sales > 0) {
        rawChannels.push({
          key: 'sale_order',
          channelType: 'sale_order',
          name: 'Órdenes de Venta / Venta Directa',
          amount: nonPos.saleOrder.curr.sales,
          pieces: nonPos.saleOrder.curr.pieces,
          orders: nonPos.saleOrder.curr.orders,
          withClientOrders: nonPos.saleOrder.curr.withClientOrders,
          withClientAmount: nonPos.saleOrder.curr.withClientAmount,
          withoutClientOrders: nonPos.saleOrder.curr.withoutClientOrders,
          withoutClientAmount: nonPos.saleOrder.curr.withoutClientAmount,
          prevAmount: nonPos.saleOrder.prev.sales,
          lastYearAmount: nonPos.saleOrder.lastYear.sales,
        });
      }
      if (nonPos.directInvoice.curr.orders > 0 || Math.abs(nonPos.directInvoice.curr.sales) > 0) {
        rawChannels.push({
          key: 'direct_invoice',
          channelType: 'direct_invoice',
          name: 'Facturación Directa (sin POS / OV)',
          amount: nonPos.directInvoice.curr.sales,
          pieces: nonPos.directInvoice.curr.pieces,
          orders: nonPos.directInvoice.curr.orders,
          withClientOrders: nonPos.directInvoice.curr.withClientOrders,
          withClientAmount: nonPos.directInvoice.curr.withClientAmount,
          withoutClientOrders: nonPos.directInvoice.curr.withoutClientOrders,
          withoutClientAmount: nonPos.directInvoice.curr.withoutClientAmount,
          prevAmount: nonPos.directInvoice.prev.sales,
          lastYearAmount: nonPos.directInvoice.lastYear.sales,
        });
      }
    }

    const { breakdown: channelBreakdown, totals: channelTotals } = finalizeChannelBreakdown(rawChannels);

    const extraCurrSales = includeNonPos ? (nonPos.saleOrder.curr.sales + nonPos.directInvoice.curr.sales) : 0;
    const extraCurrPieces = includeNonPos ? (nonPos.saleOrder.curr.pieces + nonPos.directInvoice.curr.pieces) : 0;
    const extraCurrOrders = includeNonPos ? (nonPos.saleOrder.curr.orders + nonPos.directInvoice.curr.orders) : 0;

    const extraPrevSales = includeNonPos ? (nonPos.saleOrder.prev.sales + nonPos.directInvoice.prev.sales) : 0;
    const extraPrevPieces = includeNonPos ? (nonPos.saleOrder.prev.pieces + nonPos.directInvoice.prev.pieces) : 0;
    const extraPrevOrders = includeNonPos ? (nonPos.saleOrder.prev.orders + nonPos.directInvoice.prev.orders) : 0;

    const extraLySales = includeNonPos ? (nonPos.saleOrder.lastYear.sales + nonPos.directInvoice.lastYear.sales) : 0;
    const extraLyPieces = includeNonPos ? (nonPos.saleOrder.lastYear.pieces + nonPos.directInvoice.lastYear.pieces) : 0;
    const extraLyOrders = includeNonPos ? (nonPos.saleOrder.lastYear.orders + nonPos.directInvoice.lastYear.orders) : 0;

    const currTotalSales = posCurrSales + extraCurrSales;
    const currOrderCount = (currOrders || []).length + extraCurrOrders;
    const currTotalPieces = posCurrPieces + extraCurrPieces;

    const prevTotalSales = posPrevSales + extraPrevSales;
    const prevOrderCount = posPrevOrders + extraPrevOrders;
    const prevTotalPieces = Number(prevLineAgg?.[0]?.qty || 0) + extraPrevPieces;

    const lastYearTotalSales = posLySales + extraLySales;
    const lastYearOrderCount = posLyOrders + extraLyOrders;
    const lastYearTotalPieces = Number(lastYearLineAgg?.[0]?.qty || 0) + extraLyPieces;

    const chartIntervals: Map<string, { label: string; dateKey: string; totalSales: number; totalPieces: number; orders: number }> = new Map();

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
      const dStr = utcStrToMxDateStr(o.date_order || '');
      const item = chartIntervals.get(dStr);
      if (item) {
        item.orders += 1;
        item.totalSales += (o.amount_total || 0);
        item.totalPieces += (piecesByOrder[o.id] || 0);
      }
    });

    if (includeNonPos) {
      for (const src of [nonPos.saleOrder.curr, nonPos.directInvoice.curr]) {
        for (const [dStr, dVal] of src.byDate.entries()) {
          const item = chartIntervals.get(dStr);
          if (item) {
            item.orders += dVal.orderIds.size;
            item.totalSales += dVal.sales;
            item.totalPieces += dVal.pieces;
          }
        }
      }
    }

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
        const pD = new Date(prevStart); pD.setDate(pD.getDate() + i);
        const lyD = new Date(lastYearStart); lyD.setDate(lyD.getDate() + i);
        const curSum = chartIntervals.get(formatDateStr(curD))?.totalSales || 0;
        const prevNonPos = includeNonPos
          ? (nonPos.saleOrder.prev.byDate.get(formatDateStr(pD))?.sales || 0) + (nonPos.directInvoice.prev.byDate.get(formatDateStr(pD))?.sales || 0)
          : 0;
        const lyNonPos = includeNonPos
          ? (nonPos.saleOrder.lastYear.byDate.get(formatDateStr(lyD))?.sales || 0) + (nonPos.directInvoice.lastYear.byDate.get(formatDateStr(lyD))?.sales || 0)
          : 0;

        comparisonSalesChart.push({
          label: daysArr[i],
          actual: Math.round(curSum),
          anterior: Math.round((prevDayMap[i] || 0) + prevNonPos),
          anoPasado: Math.round((lyDayMap[i] || 0) + lyNonPos),
        });
      }
    } else {
      const [prevWeeksRes, lyWeeksRes] = await Promise.all([
        executeKw('pos.order', 'read_group', [buildOrderDomain(prevStart, prevEnd), ['amount_total:sum'], ['date_order:day']]),
        executeKw('pos.order', 'read_group', [buildOrderDomain(lastYearStart, lastYearEnd), ['amount_total:sum'], ['date_order:day']]),
      ]);

      const curWeekTotals: Record<number, number> = { 1: 0, 2: 0, 3: 0, 4: 0 };
      for (const it of chartIntervals.values()) {
        const dayNum = parseInt(it.dateKey.split('-')[2] || '1', 10);
        const w = Math.min(4, Math.floor((dayNum - 1) / 7) + 1);
        curWeekTotals[w] = (curWeekTotals[w] || 0) + it.totalSales;
      }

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

      if (includeNonPos) {
        for (const src of [nonPos.saleOrder, nonPos.directInvoice]) {
          for (const [k, v] of src.prev.byDate.entries()) {
            const dayNum = parseInt(k.split('-')[2] || '1', 10);
            prevWeekTotals[Math.min(4, Math.floor((dayNum - 1) / 7) + 1)] += v.sales;
          }
          for (const [k, v] of src.lastYear.byDate.entries()) {
            const dayNum = parseInt(k.split('-')[2] || '1', 10);
            lyWeekTotals[Math.min(4, Math.floor((dayNum - 1) / 7) + 1)] += v.sales;
          }
        }
      }

      for (let w = 1; w <= 4; w++) {
        comparisonSalesChart.push({
          label: `Semana ${w}`,
          actual: Math.round(curWeekTotals[w] || 0),
          anterior: Math.round(prevWeekTotals[w] || 0),
          anoPasado: Math.round(lyWeekTotals[w] || 0),
        });
      }
    }

    const prodMap = new Map<number, { id: number; name: string; pieces: number; amount: number }>();
    for (const r of allProductsGroupedRes || []) {
      const pid = Array.isArray(r.product_id) ? Number(r.product_id[0]) : 0;
      const pname = Array.isArray(r.product_id) ? String(r.product_id[1] || '') : '';
      if (pid) prodMap.set(pid, { id: pid, name: pname, pieces: Number(r.qty || 0), amount: Number(r.price_subtotal_incl || 0) });
    }
    if (includeNonPos) {
      for (const p of nonPos.saleOrder.curr.byProduct.values()) {
        const ex = prodMap.get(p.id) || { id: p.id, name: p.name, pieces: 0, amount: 0 };
        ex.pieces += p.pieces; ex.amount += p.amount;
        prodMap.set(p.id, ex);
      }
    }
    const catBreakdown = buildCategorySummaryFromProductMap(prodMap, catIndex);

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
    if (includeNonPos) {
      for (const src of [nonPos.saleOrder.curr, nonPos.directInvoice.curr]) {
        for (const c of src.byClient.values()) {
          const prev = clientsMap.get(c.id) || { id: c.id, name: c.name, pieces: 0, amount: 0, orderCount: 0 };
          prev.amount += c.amount;
          prev.pieces += c.pieces;
          prev.orderCount += c.orderIds.size;
          clientsMap.set(c.id, prev);
        }
      }
    }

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
      selectedChannel: effectiveChannel,
      selectedRouteId: routeId || null,
      selectedCategory: 'all',
      selectedProductId: null,
      selectedProductName: null,
      availableCategories: catBreakdown.availableCategories,
      availableSkus: [],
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
      skuTimeSeries: [],
      channelBreakdown,
      channelTotals,
      openQuotations: nonPos.openQuotations,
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
