import React, { useState, useEffect, useMemo } from 'react';
import { apiFetch } from '../lib/api';
import { AppState } from '../types';
import {
  BarChart3,
  TrendingUp,
  TrendingDown,
  DollarSign,
  Package,
  ShoppingBag,
  Filter,
  Calendar,
  ChevronLeft,
  ChevronRight,
  RefreshCw,
  Award,
  Users,
  Layers,
  ArrowUpRight,
  ArrowDownRight,
  Minus,
  Tag,
  X,
  ArrowLeft,
  Box,
  Check,
  GitCompareArrows,
  Truck,
  FileText,
  Receipt,
  ChevronDown,
  ChevronUp
} from 'lucide-react';
import {
  ResponsiveContainer,
  ComposedChart,
  BarChart,
  LineChart,
  Bar,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
} from 'recharts';

interface TopItem {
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

interface CategorySummaryItem {
  name: string;
  pieces: number;
  amount: number;
  avgPrice: number;
  skuCount: number;
  sharePct: number;
}

interface SkuTimeSeriesPoint {
  label: string;
  dateKey: string;
  bySku: Record<string, { amount: number; pieces: number }>;
}

interface ChannelBreakdownItem {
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

interface ChannelTotals {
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

interface OpenQuotationItem {
  id: number;
  name: string;
  date: string;
  partnerName: string;
  amount: number;
  state: string;
}

interface OpenQuotationsSummary {
  count: number;
  amount: number;
  items: OpenQuotationItem[];
}

const COMPARE_COLORS = ['#2563eb', '#10b981', '#f59e0b', '#8b5cf6', '#ef4444'];

interface SalesReportData {
  periodType: 'weekly' | 'monthly' | 'yearly';
  periodLabel: string;
  selectedChannel?: 'all' | 'pos_only' | 'sale_order' | 'direct_invoice';
  selectedRouteId?: number | null;
  selectedCategory: string;
  selectedProductId: number | null;
  selectedProductName: string | null;
  availableCategories: string[];
  availableSkus: { id: number; name: string }[];
  currentRange: { start: string; end: string };
  previousRange: { start: string; end: string };
  lastYearRange: { start: string; end: string };
  kpis: {
    current: {
      totalSales: number;
      totalPieces: number;
      totalOrders: number;
      ticketAvgAmount: number;
      ticketAvgPieces: number;
    };
    previousPeriod: {
      totalSales: number;
      totalPieces: number;
      totalOrders: number;
      ticketAvgAmount: number;
      ticketAvgPieces: number;
    };
    samePeriodLastYear: {
      totalSales: number;
      totalPieces: number;
      totalOrders: number;
      ticketAvgAmount: number;
      ticketAvgPieces: number;
    };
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
  };
  dualAxisChart: {
    label: string;
    dateKey: string;
    totalSales: number;
    totalPieces: number;
    orders: number;
    ticketAvgAmount: number;
    ticketAvgPieces: number;
  }[];
  comparisonSalesChart: {
    label: string;
    actual: number;
    anterior: number;
    anoPasado: number;
  }[];
  skuTimeSeries: SkuTimeSeriesPoint[];
  channelBreakdown?: ChannelBreakdownItem[];
  channelTotals?: ChannelTotals;
  openQuotations?: OpenQuotationsSummary;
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

function pad(n: number) {
  return n < 10 ? '0' + n : String(n);
}

function formatDateStr(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export default function SalesReportView({ state, role, user }: { state: AppState; role?: string; user?: { username: string; role: string } }) {
  const isOperator = role === 'operator';
  const operatorRoute = useMemo(() => {
    if (!isOperator || !user) return null;
    return (state.routes || []).find(r => r.name.toLowerCase() === user.username.toLowerCase());
  }, [isOperator, user, state.routes]);

  const [periodType, setPeriodType] = useState<'weekly' | 'monthly' | 'yearly'>('weekly');
  const [targetDate, setTargetDate] = useState<string>(() => formatDateStr(new Date()));
  const [selectedRoute, setSelectedRoute] = useState<string>(
    isOperator && operatorRoute ? String(operatorRoute.id) : 'all'
  );
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [selectedProductId, setSelectedProductId] = useState<number | null>(null);
  const [compareSkuIds, setCompareSkuIds] = useState<number[]>([]);
  const [compareMetric, setCompareMetric] = useState<'amount' | 'pieces'>('amount');
  const [compareChartType, setCompareChartType] = useState<'line' | 'bar'>('line');

  const isCategoryFiltered = selectedCategory !== 'all';
  const isSkuFiltered = isCategoryFiltered && selectedProductId !== null;

  const handleSelectCategory = (cat: string) => {
    setSelectedCategory(cat);
    setSelectedProductId(null);
    setCompareSkuIds([]);
  };

  const toggleCompareSku = (skuId: number) => {
    setCompareSkuIds(prev => {
      if (prev.includes(skuId)) return prev.filter(id => id !== skuId);
      if (prev.length >= 5) return prev; // max 5 SKUs side-by-side
      return [...prev, skuId];
    });
  };

  useEffect(() => {
    if (isOperator && operatorRoute) {
      setSelectedRoute(String(operatorRoute.id));
    }
  }, [isOperator, operatorRoute]);

  const [report, setReport] = useState<SalesReportData | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [errorMsg, setErrorMsg] = useState<string>('');

  // Top rankings selectors
  const [topMetric, setTopMetric] = useState<'amount' | 'pieces'>('amount');
  const [topCategory, setTopCategory] = useState<'products' | 'clients'>('products');
  const [showQuotations, setShowQuotations] = useState<boolean>(false);

  const fetchReport = async () => {
    setLoading(true);
    setErrorMsg('');
    try {
      const token = localStorage.getItem('token');
      const headers: Record<string, string> = {};
      if (token) headers['Authorization'] = 'Bearer ' + token;

      const effectiveRouteId = isOperator && operatorRoute ? String(operatorRoute.id) : selectedRoute;

      const params = new URLSearchParams({
        type: periodType,
        date: targetDate,
      });
      if (effectiveRouteId === 'all') {
        params.append('channel', 'all');
      } else if (effectiveRouteId === 'pos_only' || effectiveRouteId === 'sale_order' || effectiveRouteId === 'direct_invoice') {
        params.append('channel', effectiveRouteId);
      } else {
        params.append('routeId', effectiveRouteId);
        params.append('channel', 'pos_only');
      }
      if (selectedCategory !== 'all') {
        params.append('category', selectedCategory);
        if (selectedProductId !== null) {
          params.append('productId', String(selectedProductId));
        }
      }

      const res = await apiFetch(`/api/reports/sales?${params.toString()}`, { headers });
      if (res.ok) {
        const data = await res.json();
        setReport(data);
      } else {
        setErrorMsg(`Error ${res.status}: no se pudo cargar el reporte`);
      }
    } catch (e: any) {
      console.error(e);
      setErrorMsg(e.message || 'Error de conexión');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchReport();
  }, [periodType, targetDate, selectedRoute, selectedCategory, selectedProductId, isOperator, operatorRoute]);

  // Date navigation handlers
  const handlePrevPeriod = () => {
    const d = new Date(targetDate + (targetDate.includes('T') ? '' : 'T12:00:00'));
    if (periodType === 'weekly') {
      d.setDate(d.getDate() - 7);
    } else if (periodType === 'monthly') {
      d.setMonth(d.getMonth() - 1);
    } else {
      d.setFullYear(d.getFullYear() - 1);
    }
    setTargetDate(formatDateStr(d));
  };

  const handleNextPeriod = () => {
    const d = new Date(targetDate + (targetDate.includes('T') ? '' : 'T12:00:00'));
    if (periodType === 'weekly') {
      d.setDate(d.getDate() + 7);
    } else if (periodType === 'monthly') {
      d.setMonth(d.getMonth() + 1);
    } else {
      d.setFullYear(d.getFullYear() + 1);
    }
    setTargetDate(formatDateStr(d));
  };

  const handleResetToToday = () => {
    setTargetDate(formatDateStr(new Date()));
  };

  // Badge rendering helper for comparative % and absolute values
  const renderComparisonBadge = (pct: number, diff: number, prefix = '$', isCurrency = true) => {
    const isPositive = pct > 0;
    const isZero = pct === 0;

    const colorClasses = isPositive
      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
      : isZero
      ? 'bg-slate-50 text-slate-600 border-slate-200'
      : 'bg-rose-50 text-rose-700 border-rose-200';

    const Icon = isPositive ? ArrowUpRight : isZero ? Minus : ArrowDownRight;
    const diffFormatted = `${isPositive ? '+' : ''}${isCurrency ? prefix : ''}${diff.toLocaleString(undefined, { maximumFractionDigits: 1 })}${!isCurrency ? ' ' + prefix : ''}`;
    const pctFormatted = `${isPositive ? '+' : ''}${pct}%`;

    return (
      <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-xs font-semibold border ${colorClasses}`}>
        <Icon className="w-3 h-3 shrink-0" />
        <span>{pctFormatted}</span>
        <span className="text-[10px] font-normal opacity-75">
          {`(${diffFormatted})`}
        </span>
      </span>
    );
  };

  // Compact % pill for SKU rows & comparison table
  const renderMiniPctBadge = (label: string, pct?: number) => {
    const val = typeof pct === 'number' ? pct : 0;
    const isPositive = val > 0;
    const isZero = val === 0;
    const colorClasses = isPositive
      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
      : isZero
      ? 'bg-slate-100 text-slate-500 border-slate-200'
      : 'bg-rose-50 text-rose-700 border-rose-200';
    const Icon = isPositive ? ArrowUpRight : isZero ? Minus : ArrowDownRight;

    return (
      <span
        className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md text-[10px] font-semibold border whitespace-nowrap ${colorClasses}`}
        title={`${label}: ${isPositive ? '+' : ''}${val}%`}
      >
        <span className="opacity-70 mr-0.5">{label}</span>
        <Icon className="w-2.5 h-2.5 shrink-0" />
        <span>{`${isPositive ? '+' : ''}${val}%`}</span>
      </span>
    );
  };

  // Active category summary items (used when NO category filter is selected)
  const activeCategoryItems = useMemo(() => {
    if (!report || !report.categorySummary) return [];
    return topMetric === 'amount'
      ? report.categorySummary.byAmount
      : report.categorySummary.byPieces;
  }, [report, topMetric]);

  // Active top items (SKUs only when a category filter is active; clients always)
  const activeTopItems = useMemo(() => {
    if (!report) return [];
    if (topCategory === 'products') {
      if (!isCategoryFiltered) return [];
      return topMetric === 'amount' ? report.topProducts.byAmount : report.topProducts.byPieces;
    } else {
      return topMetric === 'amount' ? report.topClients.byAmount : report.topClients.byPieces;
    }
  }, [report, topCategory, topMetric, isCategoryFiltered]);

  const maxTopValue = useMemo(() => {
    if (topCategory === 'products' && !isCategoryFiltered) {
      if (activeCategoryItems.length === 0) return 1;
      return topMetric === 'amount'
        ? Math.max(...activeCategoryItems.map(i => i.amount), 1)
        : Math.max(...activeCategoryItems.map(i => i.pieces), 1);
    }
    if (!activeTopItems || activeTopItems.length === 0) return 1;
    return topMetric === 'amount'
      ? Math.max(...activeTopItems.map(i => i.amount), 1)
      : Math.max(...activeTopItems.map(i => i.pieces), 1);
  }, [activeCategoryItems, activeTopItems, topCategory, topMetric, isCategoryFiltered]);

  // Available categories for the dropdown
  const availableCategories = useMemo(() => {
    const list = report?.availableCategories || [];
    if (isCategoryFiltered && !list.includes(selectedCategory)) {
      return [...list, selectedCategory];
    }
    return list;
  }, [report?.availableCategories, isCategoryFiltered, selectedCategory]);

  // Available SKUs within the active category
  const availableSkus = useMemo(() => {
    if (!isCategoryFiltered || !report) return [];
    const list = report.availableSkus || [];
    if (selectedProductId !== null && !list.some(s => s.id === selectedProductId)) {
      return [...list, { id: selectedProductId, name: report.selectedProductName || `SKU #${selectedProductId}` }];
    }
    return list;
  }, [isCategoryFiltered, report, selectedProductId]);

  // Selected SKUs for side-by-side comparison (Option 3)
  const comparedSkus = useMemo(() => {
    if (!isCategoryFiltered || !report || compareSkuIds.length === 0) return [];
    const allSkus = report.topProducts.byAmount || [];
    return compareSkuIds
      .map(id => allSkus.find(s => s.id === id))
      .filter((s): s is TopItem => Boolean(s));
  }, [isCategoryFiltered, report, compareSkuIds]);

  const multiSkuChartData = useMemo(() => {
    if (!report?.skuTimeSeries || comparedSkus.length < 2) return [];
    return report.skuTimeSeries.map(pt => {
      const row: Record<string, any> = { label: pt.label, dateKey: pt.dateKey };
      comparedSkus.forEach(sku => {
        const entry = pt.bySku?.[String(sku.id)];
        row[`sku_${sku.id}`] = compareMetric === 'amount' ? (entry?.amount || 0) : (entry?.pieces || 0);
        row[`sku_${sku.id}_amount`] = entry?.amount || 0;
        row[`sku_${sku.id}_pieces`] = entry?.pieces || 0;
      });
      return row;
    });
  }, [report?.skuTimeSeries, comparedSkus, compareMetric]);

  const handleCompareTopSkus = () => {
    if (!report?.topProducts?.byAmount) return;
    const topIds = report.topProducts.byAmount.slice(0, 3).map(s => s.id);
    if (topIds.length >= 2) {
      setCompareSkuIds(topIds);
      setTopCategory('products');
    }
  };

  return (
    <div className="space-y-6">
      {/* Header & Controls */}
      <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 bg-indigo-600 text-white rounded-xl flex items-center justify-center shadow-md shadow-indigo-100">
              <BarChart3 className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-xl font-bold text-slate-900">
                {isOperator ? `Reporte de Ventas (${operatorRoute?.name || user?.username || 'Mi Ruta'})` : 'Reportes de Ventas & Analítica'}
              </h1>
              <p className="text-xs text-slate-500">
                {isOperator 
                  ? 'Comparativas de tus ventas vs periodo anterior, año pasado y productos más vendidos'
                  : 'Comparativas vs periodo anterior, año pasado y rendimiento por ticket'}
              </p>
            </div>
          </div>
        </div>

        {/* Global Toolbar */}
        <div className="flex flex-wrap items-center gap-3">
          {/* Period Type Switcher */}
          <div className="bg-slate-100 p-1 rounded-xl flex items-center border border-slate-200 notranslate" translate="no">
            <button
              onClick={() => setPeriodType('weekly')}
              translate="no"
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all notranslate ${
                periodType === 'weekly'
                  ? 'bg-white text-indigo-700 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Semanal
            </button>
            <button
              onClick={() => setPeriodType('monthly')}
              translate="no"
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all notranslate ${
                periodType === 'monthly'
                  ? 'bg-white text-indigo-700 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Mensual
            </button>
            <button
              onClick={() => setPeriodType('yearly')}
              translate="no"
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all notranslate ${
                periodType === 'yearly'
                  ? 'bg-white text-indigo-700 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Anual
            </button>
          </div>

          {/* Date Navigator */}
          <div className="flex items-center gap-1 bg-slate-50 border border-slate-200 rounded-xl px-2 py-1">
            <button
              onClick={handlePrevPeriod}
              title="Periodo Anterior"
              className="p-1 hover:bg-white rounded-lg text-slate-600 hover:text-slate-900 transition-colors"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <span className="text-xs font-semibold text-slate-800 px-2 min-w-[140px] text-center">
              {report?.periodLabel || 'Cargando...'}
            </span>
            <button
              onClick={handleNextPeriod}
              title="Periodo Siguiente"
              className="p-1 hover:bg-white rounded-lg text-slate-600 hover:text-slate-900 transition-colors"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>

          <button
            onClick={handleResetToToday}
            className="px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:text-indigo-600 hover:bg-indigo-50 rounded-xl border border-slate-200 transition-colors"
          >
            Hoy
          </button>

          {/* Route / Channel Filter */}
          <div
            className={`flex items-center gap-1.5 rounded-xl px-2.5 py-1 border transition-colors ${
              !isOperator && selectedRoute !== 'all'
                ? 'bg-blue-50 border-blue-300 text-blue-800'
                : 'bg-slate-50 border-slate-200 text-slate-700'
            }`}
          >
            <Filter className={`w-3.5 h-3.5 shrink-0 ${!isOperator && selectedRoute !== 'all' ? 'text-blue-600' : 'text-slate-400'}`} />
            {isOperator ? (
              <span className="text-xs font-bold text-slate-700">
                {operatorRoute?.name || user?.username || 'Mi Ruta'}
              </span>
            ) : (
              <>
                <select
                  value={selectedRoute}
                  onChange={e => setSelectedRoute(e.target.value)}
                  className="bg-transparent text-xs font-semibold outline-none cursor-pointer max-w-[215px]"
                  title="Filtrar por Ruta POS o por Otro Medio de Venta"
                >
                  <option value="all">Todos los Canales (POS + Otros)</option>
                  <option value="pos_only">Solo Punto de Venta (Rutas)</option>
                  <optgroup label="Rutas Punto de Venta">
                    {(state.routes || [])
                      .filter(r => r.isAuthorized !== false)
                      .map(r => (
                        <option key={r.id} value={String(r.id)}>
                          {r.name}
                        </option>
                      ))}
                    {(report?.channelBreakdown || [])
                      .filter(
                        ch =>
                          ch.channelType === 'pos_route' &&
                          ch.routeId &&
                          !(state.routes || []).some(r => r.isAuthorized !== false && r.id === ch.routeId)
                      )
                      .map(ch => (
                        <option key={`extra_${ch.routeId}`} value={String(ch.routeId)}>
                          {`${ch.name} (POS)`}
                        </option>
                      ))}
                  </optgroup>
                  <optgroup label="Otros Medios (No POS)">
                    <option value="sale_order">Órdenes de Venta / Venta Directa</option>
                    <option value="direct_invoice">Facturación Directa (sin POS/OV)</option>
                  </optgroup>
                </select>
                {selectedRoute !== 'all' && (
                  <button
                    onClick={() => setSelectedRoute('all')}
                    title="Mostrar todos los canales y rutas"
                    className="p-0.5 rounded-md hover:bg-blue-100 text-blue-600 transition-colors"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </>
            )}
          </div>

          {/* Category Filter */}
          <div
            className={`flex items-center gap-1.5 rounded-xl px-2.5 py-1 border transition-colors ${
              isCategoryFiltered
                ? 'bg-indigo-50 border-indigo-300 text-indigo-700'
                : 'bg-slate-50 border-slate-200 text-slate-700'
            }`}
          >
            <Tag className={`w-3.5 h-3.5 shrink-0 ${isCategoryFiltered ? 'text-indigo-600' : 'text-slate-400'}`} />
            <select
              value={selectedCategory}
              onChange={e => handleSelectCategory(e.target.value)}
              className="bg-transparent text-xs font-semibold outline-none cursor-pointer max-w-[170px]"
              title="Filtrar reporte por categoría"
            >
              <option value="all">Todas las Categorías</option>
              {availableCategories.map(cat => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>
            {isCategoryFiltered && (
              <button
                onClick={() => handleSelectCategory('all')}
                title="Quitar filtro de categoría"
                className="p-0.5 rounded-md hover:bg-indigo-100 text-indigo-600 transition-colors"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>

          {/* SKU Filter (only visible when a Category is selected) */}
          {isCategoryFiltered && (
            <div
              className={`flex items-center gap-1.5 rounded-xl px-2.5 py-1 border transition-colors ${
                isSkuFiltered
                  ? 'bg-violet-50 border-violet-300 text-violet-800'
                  : 'bg-slate-50 border-slate-200 text-slate-700'
              }`}
            >
              <Box className={`w-3.5 h-3.5 shrink-0 ${isSkuFiltered ? 'text-violet-600' : 'text-slate-400'}`} />
              <select
                value={selectedProductId === null ? 'all' : String(selectedProductId)}
                onChange={e => {
                  const v = e.target.value;
                  setSelectedProductId(v === 'all' ? null : parseInt(v, 10));
                }}
                className="bg-transparent text-xs font-semibold outline-none cursor-pointer max-w-[210px]"
                title="Filtrar por un SKU específico de esta categoría"
              >
                <option value="all">{`Todos los SKUs (${availableSkus.length})`}</option>
                {availableSkus.map(sku => (
                  <option key={sku.id} value={sku.id}>
                    {sku.name}
                  </option>
                ))}
              </select>
              {isSkuFiltered && (
                <button
                  onClick={() => setSelectedProductId(null)}
                  title="Quitar filtro de SKU"
                  className="p-0.5 rounded-md hover:bg-violet-100 text-violet-700 transition-colors"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>
          )}

          {/* Refresh button */}
          <button
            onClick={fetchReport}
            disabled={loading}
            className="p-2 text-slate-500 hover:text-indigo-600 hover:bg-indigo-50 rounded-xl border border-slate-200 transition-colors"
            title="Recargar datos"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin text-indigo-600' : ''}`} />
          </button>
        </div>
      </div>

      {/* Active Category / SKU Filter Banner */}
      {isCategoryFiltered && (
        <div
          className={`border px-4 py-3 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
            isSkuFiltered
              ? 'bg-violet-50/90 border-violet-200'
              : 'bg-indigo-50/90 border-indigo-200'
          }`}
        >
          <div className="flex items-center gap-2.5 text-indigo-950">
            <div
              className={`w-8 h-8 rounded-xl text-white flex items-center justify-center shrink-0 ${
                isSkuFiltered ? 'bg-violet-600' : 'bg-indigo-600'
              }`}
            >
              {isSkuFiltered ? <Box className="w-4 h-4" /> : <Tag className="w-4 h-4" />}
            </div>
            <div>
              <p className="text-sm font-bold leading-tight flex items-center gap-1.5 flex-wrap">
                <span>{selectedCategory}</span>
                {isSkuFiltered && (
                  <>
                    <ChevronRight className="w-3.5 h-3.5 text-violet-400" />
                    <span className="text-violet-800">
                      {report?.selectedProductName || `SKU #${selectedProductId}`}
                    </span>
                  </>
                )}
              </p>
              <p className={`text-xs ${isSkuFiltered ? 'text-violet-700/80' : 'text-indigo-700/80'}`}>
                {isSkuFiltered
                  ? 'Indicadores, gráficas Actual vs Anterior vs Año Pasado y Top Clientes filtrados exclusivamente a este SKU.'
                  : 'Indicadores, gráficas y clientes filtrados a esta categoría. Abajo puedes ver variaciones por SKU, entrar al detalle de 1 SKU o marcar varios para compararlos.'}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 self-start sm:self-center shrink-0">
            {isSkuFiltered && (
              <button
                onClick={() => setSelectedProductId(null)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white hover:bg-violet-100 text-violet-700 border border-violet-200 text-xs font-bold shadow-sm transition-colors"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                {`Volver a ${selectedCategory}`}
              </button>
            )}
            <button
              onClick={() => handleSelectCategory('all')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white hover:bg-indigo-100 text-indigo-700 border border-indigo-200 text-xs font-bold shadow-sm transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Todas las categorías
            </button>
          </div>
        </div>
      )}

      {errorMsg && (
        <div className="bg-rose-50 border border-rose-200 text-rose-700 px-4 py-3 rounded-2xl text-sm font-medium">
          {errorMsg}
        </div>
      )}

      {/* KPI Cards Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-4">
        {/* Card 1: Venta Total */}
        <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm flex flex-col justify-between">
          <div className="flex justify-between items-start mb-3">
            <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">Venta Total</span>
            <div className="w-8 h-8 rounded-lg bg-emerald-50 text-emerald-600 flex items-center justify-center">
              <DollarSign className="w-4 h-4" />
            </div>
          </div>
          <div>
            <h3 className="text-2xl font-extrabold text-slate-900 tracking-tight">
              {`$${report?.kpis.current.totalSales.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) || '0.00'}`}
            </h3>
            {!isOperator && selectedRoute === 'all' && report?.channelTotals && report.channelTotals.nonPosAmount > 0 && (
              <p className="text-[10px] font-medium text-slate-500 mt-1">
                {`POS: $${report.channelTotals.posAmount.toLocaleString(undefined, { maximumFractionDigits: 0 })} · Otros: $${report.channelTotals.nonPosAmount.toLocaleString(undefined, { maximumFractionDigits: 0 })}`}
              </p>
            )}
          </div>
          <div className="mt-3 pt-3 border-t border-slate-100 space-y-1.5">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-slate-400">vs Anterior:</span>
              {report && renderComparisonBadge(report.kpis.growthVsPrevious.salesPct, report.kpis.growthVsPrevious.salesDiff, '$', true)}
            </div>
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-slate-400">vs Año Pasado:</span>
              {report && renderComparisonBadge(report.kpis.growthVsLastYear.salesPct, report.kpis.growthVsLastYear.salesDiff, '$', true)}
            </div>
          </div>
        </div>

        {/* Card 2: Total Piezas */}
        <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm flex flex-col justify-between">
          <div className="flex justify-between items-start mb-3">
            <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">Piezas Vendidas</span>
            <div className="w-8 h-8 rounded-lg bg-indigo-50 text-indigo-600 flex items-center justify-center">
              <Package className="w-4 h-4" />
            </div>
          </div>
          <div>
            <h3 className="text-2xl font-extrabold text-slate-900 tracking-tight">
              {`${report?.kpis.current.totalPieces.toLocaleString() || '0'} `}
              <span className="text-xs font-medium text-slate-400">pzas</span>
            </h3>
          </div>
          <div className="mt-3 pt-3 border-t border-slate-100 space-y-1.5">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-slate-400">vs Anterior:</span>
              {report && renderComparisonBadge(report.kpis.growthVsPrevious.piecesPct, report.kpis.growthVsPrevious.piecesDiff, 'pzas', false)}
            </div>
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-slate-400">vs Año Pasado:</span>
              {report && renderComparisonBadge(report.kpis.growthVsLastYear.piecesPct, report.kpis.growthVsLastYear.piecesDiff, 'pzas', false)}
            </div>
          </div>
        </div>

        {/* Card 3: Total Tickets */}
        <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm flex flex-col justify-between">
          <div className="flex justify-between items-start mb-3">
            <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">Tickets (Órdenes)</span>
            <div className="w-8 h-8 rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center">
              <ShoppingBag className="w-4 h-4" />
            </div>
          </div>
          <div>
            <h3 className="text-2xl font-extrabold text-slate-900 tracking-tight">
              {`${report?.kpis.current.totalOrders.toLocaleString() || '0'} `}
              <span className="text-xs font-medium text-slate-400">pedidos</span>
            </h3>
          </div>
          <div className="mt-3 pt-3 border-t border-slate-100 space-y-1.5">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-slate-400">vs Anterior:</span>
              {report && renderComparisonBadge(report.kpis.growthVsPrevious.ordersPct, report.kpis.growthVsPrevious.ordersDiff, 'pedidos', false)}
            </div>
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-slate-400">vs Año Pasado:</span>
              {report && renderComparisonBadge(report.kpis.growthVsLastYear.ordersPct, report.kpis.growthVsLastYear.ordersDiff, 'pedidos', false)}
            </div>
          </div>
        </div>

        {/* Card 4: Ticket Promedio ($) */}
        <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm flex flex-col justify-between">
          <div className="flex justify-between items-start mb-3">
            <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">Ticket Prom. ($)</span>
            <div className="w-8 h-8 rounded-lg bg-teal-50 text-teal-600 flex items-center justify-center">
              <TrendingUp className="w-4 h-4" />
            </div>
          </div>
          <div>
            <h3 className="text-2xl font-extrabold text-slate-900 tracking-tight">
              {`$${report?.kpis.current.ticketAvgAmount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) || '0.00'}`}
            </h3>
          </div>
          <div className="mt-3 pt-3 border-t border-slate-100 space-y-1.5">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-slate-400">vs Anterior:</span>
              {report && renderComparisonBadge(report.kpis.growthVsPrevious.ticketAmountPct, (report.kpis.current.ticketAvgAmount - report.kpis.previousPeriod.ticketAvgAmount), '$', true)}
            </div>
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-slate-400">vs Año Pasado:</span>
              {report && renderComparisonBadge(report.kpis.growthVsLastYear.ticketAmountPct, (report.kpis.current.ticketAvgAmount - report.kpis.samePeriodLastYear.ticketAvgAmount), '$', true)}
            </div>
          </div>
        </div>

        {/* Card 5: Ticket Promedio (Piezas) */}
        <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm flex flex-col justify-between">
          <div className="flex justify-between items-start mb-3">
            <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">Ticket Prom. (Pzas)</span>
            <div className="w-8 h-8 rounded-lg bg-purple-50 text-purple-600 flex items-center justify-center">
              <Layers className="w-4 h-4" />
            </div>
          </div>
          <div>
            <h3 className="text-2xl font-extrabold text-slate-900 tracking-tight">
              {`${report?.kpis.current.ticketAvgPieces || 0} `}
              <span className="text-xs font-medium text-slate-400">pzas/pedido</span>
            </h3>
          </div>
          <div className="mt-3 pt-3 border-t border-slate-100 space-y-1.5">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-slate-400">vs Anterior:</span>
              {report && renderComparisonBadge(report.kpis.growthVsPrevious.ticketPiecesPct, (report.kpis.current.ticketAvgPieces - report.kpis.previousPeriod.ticketAvgPieces), 'pzas', false)}
            </div>
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-slate-400">vs Año Pasado:</span>
              {report && renderComparisonBadge(report.kpis.growthVsLastYear.ticketPiecesPct, (report.kpis.current.ticketAvgPieces - report.kpis.samePeriodLastYear.ticketAvgPieces), 'pzas', false)}
            </div>
          </div>
        </div>
      </div>

      {/* Desglose de Ventas por Ruta y Canal (operadores ven únicamente su propia ruta) */}
      {report && ((report.channelBreakdown && report.channelBreakdown.length > 0) || (!isOperator && report.openQuotations && report.openQuotations.count > 0)) && (
        <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-4 border-b border-slate-100">
            <div>
              <h3 className="font-bold text-slate-900 text-lg flex items-center gap-2 flex-wrap">
                <Truck className="w-5 h-5 text-blue-600" />
                {isOperator
                  ? `Desglose de Mi Ruta (${operatorRoute?.name || user?.username || 'Mi Ruta'})`
                  : 'Desglose por Ruta y Canal de Venta'}
                {!isOperator && selectedRoute !== 'all' && (
                  <button
                    onClick={() => setSelectedRoute('all')}
                    className="ml-1 inline-flex items-center gap-1 px-2.5 py-0.5 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 text-xs font-semibold transition-colors"
                  >
                    <ArrowLeft className="w-3 h-3" />
                    Ver todos los canales
                  </button>
                )}
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                {isOperator
                  ? isCategoryFiltered
                    ? `Resumen de ${isSkuFiltered ? report.selectedProductName : selectedCategory} en tu ruta (ventas con cliente asignado vs sin cliente)`
                    : 'Resumen de tu ruta: ventas totales, variación vs periodos anteriores y tickets con cliente asignado vs sin cliente'
                  : isCategoryFiltered
                  ? `Distribución de ${isSkuFiltered ? report.selectedProductName : selectedCategory} por Ruta POS (Con/Sin cliente) y Ventas Directas / Órdenes de Venta`
                  : 'Ventas de Punto de Venta por Ruta (Con Cliente vs Sin Cliente) + Órdenes de Venta / Venta Directa + Facturación Directa'}
              </p>
            </div>

            {/* Channel Totals Summary Pills */}
            {report.channelTotals && (
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <div className="px-3 py-1.5 rounded-xl bg-blue-50 border border-blue-200 text-blue-800 font-semibold">
                  <span>{isOperator ? 'Mi Ruta POS: ' : 'POS Rutas: '}</span>
                  <span className="font-extrabold">
                    {`$${report.channelTotals.posAmount.toLocaleString(undefined, { maximumFractionDigits: 0 })}`}
                  </span>
                  <span className="text-[10px] opacity-75 ml-1">{`(${report.channelTotals.posOrders})`}</span>
                </div>

                {!isOperator && (
                  <div
                    className={`px-3 py-1.5 rounded-xl border font-semibold ${
                      report.channelTotals.nonPosAmount > 0
                        ? 'bg-amber-50 border-amber-200 text-amber-800'
                        : 'bg-slate-50 border-slate-200 text-slate-500'
                    }`}
                  >
                    <span>Otros Medios (OV / Directa): </span>
                    <span className="font-extrabold">
                      {`$${report.channelTotals.nonPosAmount.toLocaleString(undefined, { maximumFractionDigits: 0 })}`}
                    </span>
                    <span className="text-[10px] opacity-75 ml-1">{`(${report.channelTotals.nonPosOrders})`}</span>
                  </div>
                )}

                {report.channelTotals.withoutClientOrders > 0 && (
                  <div
                    className="px-3 py-1.5 rounded-xl bg-orange-50 border border-orange-200 text-orange-800 font-semibold"
                    title="Tickets POS vendidos sin asignar un cliente específico"
                  >
                    <span>Sin Cliente: </span>
                    <span className="font-extrabold">
                      {`$${report.channelTotals.withoutClientAmount.toLocaleString(undefined, { maximumFractionDigits: 0 })}`}
                    </span>
                    <span className="text-[10px] opacity-75 ml-1">{`(${report.channelTotals.withoutClientOrders} tkt)`}</span>
                  </div>
                )}

                {!isOperator && report.openQuotations && report.openQuotations.count > 0 && (
                  <button
                    type="button"
                    onClick={() => setShowQuotations(prev => !prev)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-purple-50 hover:bg-purple-100 border border-purple-200 text-purple-800 font-semibold transition-colors"
                    title="Cotizaciones en borrador o enviadas (no sumadas a venta confirmada)"
                  >
                    <FileText className="w-3.5 h-3.5" />
                    <span>{`Cotizaciones abiertas: ${report.openQuotations.count} ($${report.openQuotations.amount.toLocaleString(undefined, { maximumFractionDigits: 0 })})`}</span>
                    {showQuotations ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Expandable Open Quotations list (draft / sent) */}
          {!isOperator && showQuotations && report.openQuotations && report.openQuotations.items.length > 0 && (
            <div className="p-3.5 rounded-xl bg-purple-50/60 border border-purple-200 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-purple-900">
                  Cotizaciones abiertas (Borrador / Enviadas — informativas, no sumadas en Venta Total)
                </span>
                <span className="text-xs font-extrabold text-purple-800">
                  {`Total cotizado: $${report.openQuotations.amount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
                </span>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2">
                {report.openQuotations.items.map(q => (
                  <div key={q.id} className="bg-white px-3 py-2 rounded-lg border border-purple-100 flex items-center justify-between text-xs gap-2">
                    <div className="min-w-0">
                      <p className="font-bold text-slate-800 truncate">{`${q.name} · ${q.partnerName}`}</p>
                      <p className="text-[10px] text-slate-500">{`${q.date} · ${q.state}`}</p>
                    </div>
                    <span className="font-bold text-purple-700 shrink-0">
                      {`$${q.amount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Route & Channel Breakdown Table */}
          {report.channelBreakdown && report.channelBreakdown.length > 0 && (
            <div className="overflow-x-auto rounded-xl border border-slate-200">
              <table className="w-full text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase tracking-wider text-[10px]">
                    <th className="text-left px-3.5 py-2.5 font-bold">{isOperator ? 'Ruta' : 'Ruta / Canal'}</th>
                    <th className="text-left px-3 py-2.5 font-bold">Tipo</th>
                    <th className="text-right px-3 py-2.5 font-bold">Venta Total ($)</th>
                    <th className="text-center px-3 py-2.5 font-bold">vs Ant. / Año</th>
                    <th className="text-right px-3 py-2.5 font-bold">Tickets / Órd.</th>
                    <th className="text-right px-3 py-2.5 font-bold">Ticket Prom.</th>
                    <th className="text-right px-3 py-2.5 font-bold">Con Cliente</th>
                    <th className="text-right px-3 py-2.5 font-bold">Sin Cliente</th>
                    {!isOperator && <th className="text-right px-3.5 py-2.5 font-bold">Filtro</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {report.channelBreakdown.map(ch => {
                    const targetRouteValue =
                      ch.channelType === 'pos_route' && ch.routeId
                        ? String(ch.routeId)
                        : ch.channelType;
                    const isSelectedRow = !isOperator && selectedRoute === targetRouteValue;

                    const badgeCfg =
                      ch.channelType === 'pos_route'
                        ? { label: 'POS Ruta', cls: 'bg-blue-50 text-blue-700 border-blue-200', icon: Truck }
                        : ch.channelType === 'sale_order'
                        ? { label: 'Venta Directa / OV', cls: 'bg-amber-50 text-amber-800 border-amber-200', icon: FileText }
                        : { label: 'Fact. Directa', cls: 'bg-emerald-50 text-emerald-800 border-emerald-200', icon: Receipt };
                    const BadgeIcon = badgeCfg.icon;

                    return (
                      <tr
                        key={ch.key}
                        className={isSelectedRow ? 'bg-blue-50/70' : 'hover:bg-slate-50/80 transition-colors'}
                      >
                        <td className="px-3.5 py-3">
                          <div className="space-y-1 min-w-[160px]">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-bold text-slate-900">{ch.name}</span>
                              {!isOperator && (
                                <span className="text-[11px] font-bold text-indigo-600">{`${ch.sharePct}%`}</span>
                              )}
                            </div>
                            <div className="w-full bg-slate-200/70 h-1.5 rounded-full overflow-hidden">
                              <div
                                className={`h-full rounded-full ${
                                  ch.channelType === 'pos_route'
                                    ? 'bg-blue-600'
                                    : ch.channelType === 'sale_order'
                                    ? 'bg-amber-500'
                                    : 'bg-emerald-500'
                                }`}
                                style={{ width: `${Math.min(100, Math.max(2, ch.sharePct))}%` }}
                              />
                            </div>
                          </div>
                        </td>
                        <td className="px-3 py-3 whitespace-nowrap">
                          <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[10px] font-bold ${badgeCfg.cls}`}>
                            <BadgeIcon className="w-3 h-3" />
                            {badgeCfg.label}
                          </span>
                        </td>
                        <td className="px-3 py-3 text-right font-extrabold text-emerald-700 whitespace-nowrap">
                          {`$${ch.amount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
                        </td>
                        <td className="px-3 py-3 whitespace-nowrap">
                          {typeof ch.growthPrevPct === 'number' || typeof ch.growthLastYearPct === 'number' ? (
                            <div className="flex items-center justify-center gap-1">
                              {typeof ch.growthPrevPct === 'number' && renderMiniPctBadge('Ant', ch.growthPrevPct)}
                              {typeof ch.growthLastYearPct === 'number' && renderMiniPctBadge('Año', ch.growthLastYearPct)}
                            </div>
                          ) : (
                            <span className="text-slate-400 text-[11px] block text-center">—</span>
                          )}
                        </td>
                        <td className="px-3 py-3 text-right font-bold text-slate-800 whitespace-nowrap">
                          {ch.orders.toLocaleString()}
                          {ch.pieces > 0 && (
                            <span className="block text-[10px] font-normal text-slate-400">
                              {`${ch.pieces.toLocaleString()} pzas`}
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-3 text-right font-semibold text-slate-700 whitespace-nowrap">
                          {`$${ch.ticketAvgAmount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
                        </td>
                        <td className="px-3 py-3 text-right whitespace-nowrap">
                          <span className="font-semibold text-slate-800">
                            {`$${ch.withClientAmount.toLocaleString(undefined, { maximumFractionDigits: 0 })}`}
                          </span>
                          <span className="block text-[10px] text-slate-400">
                            {`${ch.withClientOrders} tkt`}
                          </span>
                        </td>
                        <td className="px-3 py-3 text-right whitespace-nowrap">
                          {ch.withoutClientOrders > 0 ? (
                            <span className="inline-block text-right">
                              <span className="font-bold text-orange-700">
                                {`$${ch.withoutClientAmount.toLocaleString(undefined, { maximumFractionDigits: 0 })}`}
                              </span>
                              <span className="block text-[10px] font-semibold text-orange-600">
                                {`${ch.withoutClientOrders} sin cliente`}
                              </span>
                            </span>
                          ) : (
                            <span className="text-slate-300 font-medium">$0</span>
                          )}
                        </td>
                        {!isOperator && (
                          <td className="px-3.5 py-3 text-right whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => setSelectedRoute(isSelectedRow ? 'all' : targetRouteValue)}
                              className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-colors ${
                                isSelectedRow
                                  ? 'bg-blue-600 text-white border-blue-600 hover:bg-blue-700'
                                  : 'bg-white text-blue-700 border-blue-200 hover:bg-blue-50'
                              }`}
                            >
                              {isSelectedRow ? 'Quitar' : 'Filtrar'}
                            </button>
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Gráfica: Venta Total en Monto y Piezas */}
      <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between mb-6 gap-2">
          <div>
            <div className="flex items-center gap-2">
              <span className="w-3 h-3 rounded-full bg-blue-600"></span>
              <span className="w-3 h-3 rounded-full bg-purple-600"></span>
              <h3 className="font-bold text-slate-900 text-lg">
                Venta Total en Monto ($) y Volumen en Piezas (Doble Eje Y)
              </h3>
            </div>
            <p className="text-xs text-slate-500 mt-1">
              Eje Azul (Izquierdo): Venta Total ($) • Eje Morado (Derecho): Piezas Totales Vendidas (pzas)
            </p>
          </div>
          <div className="flex items-center gap-3 text-xs font-semibold flex-wrap">
            <div className="flex items-center gap-1.5 text-blue-700 bg-blue-50 px-2.5 py-1 rounded-lg border border-blue-200">
              <span className="w-3 h-3 bg-blue-600 rounded-sm inline-block"></span>
              <span>{`Venta Total: $${report?.kpis.current.totalSales.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) || '0.00'}`}</span>
            </div>
            <div className="flex items-center gap-1.5 text-purple-700 bg-purple-50 px-2.5 py-1 rounded-lg border border-purple-200">
              <span className="w-3 h-1.5 bg-purple-600 rounded-full inline-block"></span>
              <span>{`Total Piezas: ${report?.kpis.current.totalPieces.toLocaleString() || 0} pzas`}</span>
            </div>
          </div>
        </div>

        <div className="h-80 w-full">
          {report && report.dualAxisChart.length > 0 ? (
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={report.dualAxisChart} margin={{ top: 10, right: 30, left: 10, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
                <XAxis dataKey="label" stroke="#64748b" fontSize={12} tickLine={false} />
                {/* Eje Izquierdo: Venta Total ($) */}
                <YAxis
                  yAxisId="left"
                  orientation="left"
                  stroke="#2563eb"
                  fontSize={12}
                  tickLine={false}
                  axisLine={false}
                  tickFormatter={val => `$${val >= 1000 ? `${(val / 1000).toFixed(0)}k` : val}`}
                />
                {/* Eje Derecho: Piezas Totales */}
                <YAxis
                  yAxisId="right"
                  orientation="right"
                  stroke="#8b5cf6"
                  fontSize={12}
                  tickLine={false}
                  axisLine={false}
                  tickFormatter={val => `${val >= 1000 ? `${(val / 1000).toFixed(0)}k` : val} pz`}
                />
                <Tooltip
                  content={({ active, payload, label }) => {
                    if (active && payload && payload.length) {
                      const data = payload[0].payload;
                      return (
                        <div className="bg-white p-4 rounded-xl shadow-xl border border-slate-200 text-xs space-y-2">
                          <p className="font-bold text-slate-800 border-b border-slate-100 pb-1.5 text-sm">{label}</p>
                          <div className="flex items-center justify-between gap-6 text-blue-700 font-semibold">
                            <span>Venta Total ($):</span>
                            <span>${data.totalSales.toLocaleString(undefined, { minimumFractionDigits: 2 })}</span>
                          </div>
                          <div className="flex items-center justify-between gap-6 text-purple-700 font-semibold">
                            <span>Piezas Vendidas:</span>
                            <span>{data.totalPieces.toLocaleString()} pzas</span>
                          </div>
                          <div className="pt-2 border-t border-slate-100 text-slate-500 space-y-1">
                            <div className="flex justify-between gap-4">
                              <span>Pedidos / Tickets:</span>
                              <span className="font-semibold text-slate-800">{data.orders}</span>
                            </div>
                            <div className="flex justify-between gap-4">
                              <span>Ticket Promedio ($):</span>
                              <span className="font-semibold text-emerald-600">${data.ticketAvgAmount.toLocaleString(undefined, { minimumFractionDigits: 2 })}</span>
                            </div>
                          </div>
                        </div>
                      );
                    }
                    return null;
                  }}
                />
                <Legend verticalAlign="top" height={36} />
                <Bar
                  yAxisId="left"
                  dataKey="totalSales"
                  name="Venta Total ($)"
                  fill="#3b82f6"
                  radius={[6, 6, 0, 0]}
                  barSize={32}
                />
                <Line
                  yAxisId="right"
                  type="monotone"
                  dataKey="totalPieces"
                  name="Total Piezas"
                  stroke="#8b5cf6"
                  strokeWidth={3}
                  dot={{ r: 5, fill: '#8b5cf6', strokeWidth: 2, stroke: '#ffffff' }}
                  activeDot={{ r: 7 }}
                />
              </ComposedChart>
            </ResponsiveContainer>
          ) : (
            <div className="h-full flex items-center justify-center text-slate-400 text-sm">
              Sin datos para este periodo
            </div>
          )}
        </div>
      </div>

      {/* Gráfica: Ticket Promedio con Doble Eje Y */}
      <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between mb-6 gap-2">
          <div>
            <div className="flex items-center gap-2">
              <span className="w-3 h-3 rounded-full bg-emerald-500"></span>
              <span className="w-3 h-3 rounded-full bg-indigo-600"></span>
              <h3 className="font-bold text-slate-900 text-lg">
                Ticket Promedio en Piezas y Monto (Doble Eje Y)
              </h3>
            </div>
            <p className="text-xs text-slate-500 mt-1">
              Eje Verde (Izquierdo): Monto Promedio ($/ticket) • Eje Morado (Derecho): Piezas Promedio (pzas/ticket)
            </p>
          </div>
          <div className="flex items-center gap-4 text-xs font-semibold">
            <div className="flex items-center gap-1.5 text-emerald-700 bg-emerald-50 px-2.5 py-1 rounded-lg border border-emerald-200">
              <span className="w-3 h-3 bg-emerald-500 rounded-sm inline-block"></span>
              <span>{`Ticket ($): $${report?.kpis.current.ticketAvgAmount.toFixed(2) || '0.00'}`}</span>
            </div>
            <div className="flex items-center gap-1.5 text-indigo-700 bg-indigo-50 px-2.5 py-1 rounded-lg border border-indigo-200">
              <span className="w-3 h-1.5 bg-indigo-600 rounded-full inline-block"></span>
              <span>{`Ticket (Pzas): ${report?.kpis.current.ticketAvgPieces || 0} pzas`}</span>
            </div>
          </div>
        </div>

        <div className="h-80 w-full">
          {report && report.dualAxisChart.length > 0 ? (
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={report.dualAxisChart} margin={{ top: 10, right: 30, left: 10, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
                <XAxis dataKey="label" stroke="#64748b" fontSize={12} tickLine={false} />
                {/* Eje Izquierdo: Monto ($) */}
                <YAxis
                  yAxisId="left"
                  orientation="left"
                  stroke="#059669"
                  fontSize={12}
                  tickLine={false}
                  axisLine={false}
                  tickFormatter={val => `$${val.toLocaleString()}`}
                />
                {/* Eje Derecho: Piezas */}
                <YAxis
                  yAxisId="right"
                  orientation="right"
                  stroke="#4f46e5"
                  fontSize={12}
                  tickLine={false}
                  axisLine={false}
                  tickFormatter={val => `${val} pz`}
                />
                <Tooltip
                  content={({ active, payload, label }) => {
                    if (active && payload && payload.length) {
                      const data = payload[0].payload;
                      return (
                        <div className="bg-white p-4 rounded-xl shadow-xl border border-slate-200 text-xs space-y-2">
                          <p className="font-bold text-slate-800 border-b border-slate-100 pb-1.5 text-sm">{label}</p>
                          <div className="flex items-center justify-between gap-6 text-emerald-700 font-semibold">
                            <span>Ticket Promedio ($):</span>
                            <span>${data.ticketAvgAmount.toLocaleString(undefined, { minimumFractionDigits: 2 })}</span>
                          </div>
                          <div className="flex items-center justify-between gap-6 text-indigo-700 font-semibold">
                            <span>Ticket Promedio (Piezas):</span>
                            <span>{data.ticketAvgPieces} pzas</span>
                          </div>
                          <div className="pt-2 border-t border-slate-100 text-slate-500 space-y-1">
                            <div className="flex justify-between gap-4">
                              <span>Venta Total:</span>
                              <span className="font-semibold text-slate-800">${data.totalSales.toLocaleString()}</span>
                            </div>
                            <div className="flex justify-between gap-4">
                              <span>Total Piezas:</span>
                              <span className="font-semibold text-slate-800">{data.totalPieces.toLocaleString()} pzas</span>
                            </div>
                            <div className="flex justify-between gap-4">
                              <span>Total Pedidos:</span>
                              <span className="font-semibold text-slate-800">{data.orders} pedidos</span>
                            </div>
                          </div>
                        </div>
                      );
                    }
                    return null;
                  }}
                />
                <Legend verticalAlign="top" height={36} />
                <Bar
                  yAxisId="left"
                  dataKey="ticketAvgAmount"
                  name="Ticket Promedio ($)"
                  fill="#10b981"
                  radius={[6, 6, 0, 0]}
                  barSize={32}
                />
                <Line
                  yAxisId="right"
                  type="monotone"
                  dataKey="ticketAvgPieces"
                  name="Ticket Promedio (Piezas)"
                  stroke="#4f46e5"
                  strokeWidth={3}
                  dot={{ r: 5, fill: '#4f46e5', strokeWidth: 2, stroke: '#ffffff' }}
                  activeDot={{ r: 7 }}
                />
              </ComposedChart>
            </ResponsiveContainer>
          ) : (
            <div className="h-full flex items-center justify-center text-slate-400 text-sm">
              Sin datos para este periodo
            </div>
          )}
        </div>
      </div>

      {/* Gráfica de Comparativa de Ventas vs Periodo Anterior y Año Pasado */}
      <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between mb-6 gap-2">
          <div>
            <h3 className="font-bold text-slate-900 text-lg">
              Comparativa de Ventas: Actual vs Anterior vs Año Pasado
            </h3>
            <p className="text-xs text-slate-500 mt-1">
              Desglose comparativo por subperiodos de venta
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-4 text-xs font-semibold">
            <div className="flex items-center gap-1.5 text-blue-700">
              <span className="w-3 h-3 bg-blue-600 rounded-sm"></span>
              <span>{`Periodo Actual ($${report?.kpis.current.totalSales.toLocaleString() || 0})`}</span>
            </div>
            <div className="flex items-center gap-1.5 text-slate-500">
              <span className="w-3 h-3 bg-slate-400 rounded-sm"></span>
              <span>{`Periodo Anterior ($${report?.kpis.previousPeriod.totalSales.toLocaleString() || 0})`}</span>
            </div>
            <div className="flex items-center gap-1.5 text-amber-600">
              <span className="w-3 h-3 bg-amber-400 rounded-sm"></span>
              <span>{`Año Pasado ($${report?.kpis.samePeriodLastYear.totalSales.toLocaleString() || 0})`}</span>
            </div>
          </div>
        </div>

        <div className="h-72 w-full">
          {report && report.comparisonSalesChart.length > 0 ? (
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={report.comparisonSalesChart} margin={{ top: 10, right: 10, left: 10, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
                <XAxis dataKey="label" stroke="#64748b" fontSize={12} tickLine={false} />
                <YAxis
                  stroke="#64748b"
                  fontSize={12}
                  tickLine={false}
                  axisLine={false}
                  tickFormatter={v => `$${(v / 1000).toFixed(0)}k`}
                />
                <Tooltip
                  formatter={(val: number, name: string) => [
                    `$${val.toLocaleString()}`,
                    name === 'actual' ? 'Periodo Actual' : name === 'anterior' ? 'Periodo Anterior' : 'Mismo Periodo Año Pasado'
                  ]}
                  labelStyle={{ fontWeight: 'bold' }}
                />
                <Bar dataKey="actual" name="actual" fill="#2563eb" radius={[4, 4, 0, 0]} barSize={20} />
                <Bar dataKey="anterior" name="anterior" fill="#94a3b8" radius={[4, 4, 0, 0]} barSize={20} />
                <Bar dataKey="anoPasado" name="anoPasado" fill="#f59e0b" radius={[4, 4, 0, 0]} barSize={20} />
              </BarChart>
            </ResponsiveContainer>
          ) : (
            <div className="h-full flex items-center justify-center text-slate-400 text-sm">
              Sin datos para este periodo
            </div>
          )}
        </div>
      </div>

      {/* Panel Comparador Frente a Frente de 2 a 5 SKUs (solo cuando se marcan 2+ SKUs dentro de una categoría) */}
      {isCategoryFiltered && comparedSkus.length >= 2 && (
        <div className="bg-white p-6 rounded-2xl border-2 border-indigo-200 shadow-sm space-y-5">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-4 border-b border-slate-100">
            <div>
              <h3 className="font-bold text-slate-900 text-lg flex items-center gap-2">
                <GitCompareArrows className="w-5 h-5 text-indigo-600" />
                {`Comparativa Frente a Frente (${comparedSkus.length} SKUs — ${selectedCategory})`}
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Evolución en el periodo seleccionado y tabla comparativa lado a lado
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {/* Metric Toggle */}
              <div className="bg-slate-100 p-1 rounded-xl flex items-center border border-slate-200">
                <button
                  onClick={() => setCompareMetric('amount')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                    compareMetric === 'amount'
                      ? 'bg-white text-emerald-700 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Monto ($)
                </button>
                <button
                  onClick={() => setCompareMetric('pieces')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                    compareMetric === 'pieces'
                      ? 'bg-white text-purple-700 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Piezas
                </button>
              </div>

              {/* Chart Type Toggle */}
              <div className="bg-slate-100 p-1 rounded-xl flex items-center border border-slate-200">
                <button
                  onClick={() => setCompareChartType('line')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                    compareChartType === 'line'
                      ? 'bg-white text-indigo-700 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Líneas
                </button>
                <button
                  onClick={() => setCompareChartType('bar')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                    compareChartType === 'bar'
                      ? 'bg-white text-indigo-700 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Barras
                </button>
              </div>

              <button
                onClick={() => setCompareSkuIds([])}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-rose-50 hover:text-rose-700 text-slate-600 text-xs font-bold transition-colors"
              >
                <X className="w-3.5 h-3.5" />
                Cerrar
              </button>
            </div>
          </div>

          {/* Selected SKU pills */}
          <div className="flex flex-wrap items-center gap-2">
            {comparedSkus.map((sku, idx) => {
              const color = COMPARE_COLORS[idx % COMPARE_COLORS.length];
              return (
                <span
                  key={sku.id}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-50 border border-slate-200 text-xs font-semibold text-slate-800"
                >
                  <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: color }} />
                  <span className="max-w-[220px] truncate">{sku.name}</span>
                  <button
                    onClick={() => toggleCompareSku(sku.id)}
                    className="text-slate-400 hover:text-rose-600 ml-0.5"
                    title="Quitar de la comparativa"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </span>
              );
            })}
          </div>

          {/* Multi-SKU Trend Chart */}
          <div className="h-72 w-full">
            {multiSkuChartData.length > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                {compareChartType === 'line' ? (
                  <LineChart data={multiSkuChartData} margin={{ top: 10, right: 20, left: 10, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
                    <XAxis dataKey="label" stroke="#64748b" fontSize={12} tickLine={false} />
                    <YAxis
                      stroke="#64748b"
                      fontSize={12}
                      tickLine={false}
                      axisLine={false}
                      tickFormatter={val =>
                        compareMetric === 'amount'
                          ? `$${val >= 1000 ? `${(val / 1000).toFixed(0)}k` : val}`
                          : `${val >= 1000 ? `${(val / 1000).toFixed(1)}k` : val} pz`
                      }
                    />
                    <Tooltip
                      content={({ active, payload, label }) => {
                        if (!active || !payload || !payload.length) return null;
                        const row = payload[0].payload;
                        return (
                          <div className="bg-white p-3.5 rounded-xl shadow-xl border border-slate-200 text-xs space-y-2 max-w-xs">
                            <p className="font-bold text-slate-800 border-b border-slate-100 pb-1 text-sm">{label}</p>
                            {comparedSkus.map((sku, idx) => {
                              const color = COMPARE_COLORS[idx % COMPARE_COLORS.length];
                              const amt = row[`sku_${sku.id}_amount`] || 0;
                              const pcs = row[`sku_${sku.id}_pieces`] || 0;
                              return (
                                <div key={sku.id} className="flex items-center justify-between gap-4">
                                  <span className="flex items-center gap-1.5 min-w-0">
                                    <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: color }} />
                                    <span className="truncate text-slate-700 font-medium">{sku.name}</span>
                                  </span>
                                  <span className="font-bold text-slate-900 shrink-0">
                                    {compareMetric === 'amount'
                                      ? `$${amt.toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 0 })} (${pcs} pz)`
                                      : `${pcs.toLocaleString()} pz ($${amt.toLocaleString(undefined, { maximumFractionDigits: 0 })})`}
                                  </span>
                                </div>
                              );
                            })}
                          </div>
                        );
                      }}
                    />
                    <Legend verticalAlign="top" height={36} />
                    {comparedSkus.map((sku, idx) => {
                      const color = COMPARE_COLORS[idx % COMPARE_COLORS.length];
                      return (
                        <Line
                          key={sku.id}
                          type="monotone"
                          dataKey={`sku_${sku.id}`}
                          name={sku.name}
                          stroke={color}
                          strokeWidth={2.5}
                          dot={{ r: 4, fill: color, strokeWidth: 2, stroke: '#ffffff' }}
                          activeDot={{ r: 6 }}
                        />
                      );
                    })}
                  </LineChart>
                ) : (
                  <BarChart data={multiSkuChartData} margin={{ top: 10, right: 20, left: 10, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
                    <XAxis dataKey="label" stroke="#64748b" fontSize={12} tickLine={false} />
                    <YAxis
                      stroke="#64748b"
                      fontSize={12}
                      tickLine={false}
                      axisLine={false}
                      tickFormatter={val =>
                        compareMetric === 'amount'
                          ? `$${val >= 1000 ? `${(val / 1000).toFixed(0)}k` : val}`
                          : `${val >= 1000 ? `${(val / 1000).toFixed(1)}k` : val} pz`
                      }
                    />
                    <Tooltip
                      formatter={(val: number, name: string) => [
                        compareMetric === 'amount' ? `$${val.toLocaleString()}` : `${val.toLocaleString()} pzas`,
                        name,
                      ]}
                      labelStyle={{ fontWeight: 'bold' }}
                    />
                    <Legend verticalAlign="top" height={36} />
                    {comparedSkus.map((sku, idx) => {
                      const color = COMPARE_COLORS[idx % COMPARE_COLORS.length];
                      return (
                        <Bar
                          key={sku.id}
                          dataKey={`sku_${sku.id}`}
                          name={sku.name}
                          fill={color}
                          radius={[4, 4, 0, 0]}
                          maxBarSize={26}
                        />
                      );
                    })}
                  </BarChart>
                )}
              </ResponsiveContainer>
            ) : (
              <div className="h-full flex items-center justify-center text-slate-400 text-sm">
                Sin serie temporal para comparar en este periodo
              </div>
            )}
          </div>

          {/* Side-by-side comparison table */}
          <div className="overflow-x-auto rounded-xl border border-slate-200">
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase tracking-wider text-[10px]">
                  <th className="text-left px-3 py-2.5 font-bold">SKU</th>
                  <th className="text-right px-3 py-2.5 font-bold">Venta ($)</th>
                  <th className="text-center px-3 py-2.5 font-bold">vs Ant. / Año ($)</th>
                  <th className="text-right px-3 py-2.5 font-bold">Piezas</th>
                  <th className="text-center px-3 py-2.5 font-bold">vs Ant. / Año (Pzas)</th>
                  <th className="text-right px-3 py-2.5 font-bold">Precio Prom.</th>
                  <th className="text-right px-3 py-2.5 font-bold">% Cat.</th>
                  <th className="text-right px-3 py-2.5 font-bold">Clientes</th>
                  <th className="text-right px-3 py-2.5 font-bold">Acción</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {comparedSkus.map((sku, idx) => {
                  const color = COMPARE_COLORS[idx % COMPARE_COLORS.length];
                  const isActiveDetail = selectedProductId === sku.id;
                  return (
                    <tr key={sku.id} className={isActiveDetail ? 'bg-violet-50/50' : 'hover:bg-slate-50'}>
                      <td className="px-3 py-2.5 font-semibold text-slate-900">
                        <div className="flex items-center gap-2">
                          <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: color }} />
                          <span className="max-w-[240px] truncate">{sku.name}</span>
                        </div>
                      </td>
                      <td className="px-3 py-2.5 text-right font-bold text-emerald-700 whitespace-nowrap">
                        {`$${sku.amount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="flex items-center justify-center gap-1 flex-wrap">
                          {renderMiniPctBadge('Ant', sku.growthPrevAmountPct)}
                          {renderMiniPctBadge('Año', sku.growthLastYearAmountPct)}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 text-right font-bold text-slate-800 whitespace-nowrap">
                        {`${sku.pieces.toLocaleString()} pzas`}
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="flex items-center justify-center gap-1 flex-wrap">
                          {renderMiniPctBadge('Ant', sku.growthPrevPiecesPct)}
                          {renderMiniPctBadge('Año', sku.growthLastYearPiecesPct)}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 text-right text-slate-600 whitespace-nowrap">
                        {`$${sku.avgPrice.toFixed(2)}`}
                      </td>
                      <td className="px-3 py-2.5 text-right font-semibold text-indigo-700 whitespace-nowrap">
                        {`${sku.sharePct ?? 0}%`}
                      </td>
                      <td className="px-3 py-2.5 text-right font-semibold text-slate-700 whitespace-nowrap">
                        {sku.clientCount ?? 0}
                      </td>
                      <td className="px-3 py-2.5 text-right whitespace-nowrap">
                        <button
                          onClick={() => setSelectedProductId(isActiveDetail ? null : sku.id)}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-colors ${
                            isActiveDetail
                              ? 'bg-violet-600 text-white border-violet-600'
                              : 'bg-white hover:bg-violet-50 text-violet-700 border-violet-200'
                          }`}
                        >
                          {isActiveDetail ? 'Viendo' : 'Ver detalle'}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Sección Top de Ventas en Piezas y Monto (Categorías por defecto, SKUs solo con filtro de categoría) */}
      <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm">
        <div className="flex flex-col md:flex-row md:items-center justify-between pb-4 mb-6 border-b border-slate-100 gap-4">
          <div>
            <h3 className="font-bold text-slate-900 text-lg flex items-center gap-2 flex-wrap">
              <Award className="w-5 h-5 text-amber-500" />
              {topCategory === 'clients'
                ? isSkuFiltered
                  ? `Top Clientes — ${report?.selectedProductName || 'SKU'}`
                  : isCategoryFiltered
                  ? `Top Clientes — ${selectedCategory}`
                  : 'Top Clientes del Periodo'
                : isCategoryFiltered
                ? `Desglose por SKU — ${selectedCategory}`
                : 'Ventas por Categoría'}
              {isCategoryFiltered && (
                <button
                  onClick={() => handleSelectCategory('all')}
                  className="ml-1 inline-flex items-center gap-1 px-2.5 py-0.5 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 text-xs font-semibold transition-colors"
                >
                  <ArrowLeft className="w-3 h-3" />
                  Volver a Categorías
                </button>
              )}
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              {topCategory === 'clients'
                ? isSkuFiltered
                  ? `Clientes líderes que compraron ${report?.selectedProductName || 'este SKU'} durante el periodo seleccionado`
                  : isCategoryFiltered
                  ? `Clientes líderes en la categoría ${selectedCategory} durante el periodo seleccionado`
                  : 'Clientes líderes durante el periodo seleccionado'
                : isCategoryFiltered
                ? `Marca 2 a 5 SKUs para compararlos frente a frente, o pulsa "Ver detalle" en un SKU para ver sus KPIs y clientes.`
                : 'Resumen por categoría. Selecciona una categoría aquí o en el filtro superior para ver sus números y el desglose por SKU.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Quick multi-SKU compare action (only when category is active and >=2 SKUs exist) */}
            {isCategoryFiltered && topCategory === 'products' && activeTopItems.length >= 2 && (
              compareSkuIds.length >= 2 ? (
                <button
                  onClick={() => setCompareSkuIds([])}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold shadow-sm transition-colors"
                >
                  <GitCompareArrows className="w-3.5 h-3.5" />
                  {`Comparando ${compareSkuIds.length} SKUs`}
                  <X className="w-3 h-3 ml-0.5 opacity-80" />
                </button>
              ) : (
                <button
                  onClick={handleCompareTopSkus}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 text-xs font-bold transition-colors"
                  title="Comparar los 3 SKUs principales frente a frente"
                >
                  <GitCompareArrows className="w-3.5 h-3.5" />
                  {`Comparar Top ${Math.min(3, activeTopItems.length)}`}
                </button>
              )
            )}

            {/* Category Toggle: Categorías/SKUs vs Clientes */}
            <div className="bg-slate-100 p-1 rounded-xl flex items-center border border-slate-200">
              <button
                onClick={() => setTopCategory('products')}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                  topCategory === 'products'
                    ? 'bg-white text-indigo-700 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {isCategoryFiltered ? 'Por SKU' : 'Por Categoría'}
              </button>
              <button
                onClick={() => setTopCategory('clients')}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                  topCategory === 'clients'
                    ? 'bg-white text-indigo-700 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Clientes
              </button>
            </div>

            {/* Metric Toggle: Piezas vs Monto */}
            <div className="bg-slate-100 p-1 rounded-xl flex items-center border border-slate-200">
              <button
                onClick={() => setTopMetric('amount')}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                  topMetric === 'amount'
                    ? 'bg-white text-emerald-700 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Top en Monto ($)
              </button>
              <button
                onClick={() => setTopMetric('pieces')}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                  topMetric === 'pieces'
                    ? 'bg-white text-purple-700 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Top en Piezas
              </button>
            </div>
          </div>
        </div>

        {/* Hint when 1 SKU is checked for comparison */}
        {isCategoryFiltered && topCategory === 'products' && compareSkuIds.length === 1 && (
          <div className="mb-4 px-3.5 py-2 rounded-xl bg-indigo-50 border border-indigo-200 text-xs text-indigo-800 flex items-center justify-between gap-2">
            <span className="font-medium">
              Has marcado 1 SKU. Selecciona al menos <strong>1 SKU más</strong> (hasta 5) para abrir la gráfica y tabla comparativa frente a frente.
            </span>
            <button
              onClick={() => setCompareSkuIds([])}
              className="text-indigo-600 hover:text-indigo-900 font-bold shrink-0"
            >
              Cancelar
            </button>
          </div>
        )}

        {/* Top List: Categories when unfiltered & on 'products' tab; SKUs only when category filter is active; Clients when on 'clients' tab */}
        <div className="space-y-3">
          {topCategory === 'products' && !isCategoryFiltered ? (
            activeCategoryItems.length > 0 ? (
              activeCategoryItems.map((cat, idx) => {
                const mainVal = topMetric === 'amount' ? cat.amount : cat.pieces;
                const barPercent = Math.min(100, Math.round((mainVal / maxTopValue) * 100));

                return (
                  <button
                    key={cat.name}
                    type="button"
                    onClick={() => handleSelectCategory(cat.name)}
                    className="w-full text-left p-3.5 bg-slate-50 hover:bg-indigo-50/70 rounded-xl border border-slate-100 hover:border-indigo-200 transition-all flex flex-col sm:flex-row sm:items-center justify-between gap-3 group cursor-pointer"
                    title={`Ver números y SKUs de ${cat.name}`}
                  >
                    <div className="flex items-center gap-3 min-w-0 flex-1">
                      {/* Position Badge */}
                      <span
                        className={`w-7 h-7 rounded-lg flex items-center justify-center font-bold text-xs shrink-0 ${
                          idx === 0
                            ? 'bg-amber-100 text-amber-800 border border-amber-300'
                            : idx === 1
                            ? 'bg-slate-200 text-slate-800 border border-slate-300'
                            : idx === 2
                            ? 'bg-amber-50 text-amber-700 border border-amber-200'
                            : 'bg-white text-slate-500 border border-slate-200'
                        }`}
                      >
                        {`#${idx + 1}`}
                      </span>

                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2 mb-1 flex-wrap">
                          <div className="flex items-center gap-2 min-w-0">
                            <h4 className="font-bold text-slate-900 group-hover:text-indigo-700 text-sm truncate transition-colors">
                              {cat.name}
                            </h4>
                            <span className="px-2 py-0.5 rounded-md bg-white border border-slate-200 text-[10px] font-semibold text-slate-600 shrink-0">
                              {`${cat.skuCount} ${cat.skuCount === 1 ? 'SKU' : 'SKUs'}`}
                            </span>
                            <span className="text-[11px] font-semibold text-indigo-600 shrink-0">
                              {`${cat.sharePct}%`}
                            </span>
                          </div>
                          {cat.avgPrice > 0 && (
                            <span className="text-[11px] text-slate-400 hidden sm:inline">
                              {`Precio prom: $${cat.avgPrice.toFixed(2)}`}
                            </span>
                          )}
                        </div>

                        {/* Progress Bar */}
                        <div className="w-full bg-slate-200/70 h-2 rounded-full overflow-hidden">
                          <div
                            className={`h-full rounded-full ${
                              topMetric === 'amount' ? 'bg-emerald-500' : 'bg-purple-600'
                            }`}
                            style={{ width: `${barPercent}%` }}
                          ></div>
                        </div>
                      </div>
                    </div>

                    {/* Right numbers + drilldown hint */}
                    <div className="flex items-center gap-5 self-end sm:self-center shrink-0 pl-10 sm:pl-0">
                      <div className="text-right">
                        <span className="text-xs text-slate-400 block font-medium">Piezas</span>
                        <span className="text-sm font-bold text-slate-800">
                          {`${cat.pieces.toLocaleString()} pzas`}
                        </span>
                      </div>

                      <div className="text-right min-w-[95px]">
                        <span className="text-xs text-slate-400 block font-medium">Venta Total</span>
                        <span className="text-sm font-bold text-emerald-700">
                          {`$${cat.amount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
                        </span>
                      </div>

                      <span className="hidden md:inline-flex items-center gap-1 text-[11px] font-semibold text-indigo-600 bg-white group-hover:bg-indigo-600 group-hover:text-white border border-indigo-200 px-2.5 py-1 rounded-lg transition-colors">
                        Ver SKUs
                        <ChevronRight className="w-3.5 h-3.5" />
                      </span>
                    </div>
                  </button>
                );
              })
            ) : (
              <div className="py-12 text-center text-slate-400 text-sm">
                No hay categorías con ventas disponibles en este periodo.
              </div>
            )
          ) : activeTopItems.length > 0 ? (
            activeTopItems.map((item, idx) => {
              const mainVal = topMetric === 'amount' ? item.amount : item.pieces;
              const barPercent = Math.min(100, Math.round((mainVal / maxTopValue) * 100));
              const isSkuRow = topCategory === 'products' && isCategoryFiltered;
              const isChecked = isSkuRow && compareSkuIds.includes(item.id);
              const compareIdx = isChecked ? compareSkuIds.indexOf(item.id) : -1;
              const isActiveDetail = isSkuRow && selectedProductId === item.id;
              const prevPct = topMetric === 'amount' ? item.growthPrevAmountPct : item.growthPrevPiecesPct;
              const lyPct = topMetric === 'amount' ? item.growthLastYearAmountPct : item.growthLastYearPiecesPct;

              return (
                <div
                  key={item.id || idx}
                  className={`p-3.5 rounded-xl border transition-all flex flex-col lg:flex-row lg:items-center justify-between gap-3 ${
                    isActiveDetail
                      ? 'bg-violet-50/70 border-violet-300 shadow-sm'
                      : isChecked
                      ? 'bg-indigo-50/50 border-indigo-200'
                      : 'bg-slate-50 hover:bg-slate-100/80 border-slate-100'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0 flex-1">
                    {/* Multi-SKU Compare Checkbox */}
                    {isSkuRow && (
                      <button
                        type="button"
                        onClick={() => toggleCompareSku(item.id)}
                        disabled={!isChecked && compareSkuIds.length >= 5}
                        title={
                          isChecked
                            ? 'Quitar de comparativa'
                            : compareSkuIds.length >= 5
                            ? 'Máximo 5 SKUs simultáneos'
                            : 'Marcar para comparar frente a frente'
                        }
                        className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 transition-colors ${
                          isChecked
                            ? 'text-white border-transparent'
                            : compareSkuIds.length >= 5
                            ? 'bg-slate-100 border-slate-200 opacity-40 cursor-not-allowed'
                            : 'bg-white border-slate-300 hover:border-indigo-400 cursor-pointer'
                        }`}
                        style={
                          isChecked
                            ? { backgroundColor: COMPARE_COLORS[compareIdx % COMPARE_COLORS.length] }
                            : undefined
                        }
                      >
                        {isChecked && <Check className="w-3.5 h-3.5 stroke-[3]" />}
                      </button>
                    )}

                    {/* Position Badge */}
                    <span
                      className={`w-7 h-7 rounded-lg flex items-center justify-center font-bold text-xs shrink-0 ${
                        idx === 0
                          ? 'bg-amber-100 text-amber-800 border border-amber-300'
                          : idx === 1
                          ? 'bg-slate-200 text-slate-800 border border-slate-300'
                          : idx === 2
                          ? 'bg-amber-50 text-amber-700 border border-amber-200'
                          : 'bg-white text-slate-500 border border-slate-200'
                      }`}
                    >
                      {`#${idx + 1}`}
                    </span>

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2 mb-1 flex-wrap">
                        <div className="flex items-center gap-2 min-w-0 flex-wrap">
                          {isSkuRow ? (
                            <button
                              type="button"
                              onClick={() => setSelectedProductId(isActiveDetail ? null : item.id)}
                              className="font-semibold text-slate-900 hover:text-violet-700 text-sm truncate text-left transition-colors cursor-pointer"
                              title="Ver KPIs, gráficas y clientes exclusivos de este SKU"
                            >
                              {item.name}
                            </button>
                          ) : (
                            <h4 className="font-semibold text-slate-900 text-sm truncate">{item.name}</h4>
                          )}
                          {typeof item.sharePct === 'number' && isSkuRow && (
                            <span className="text-[11px] font-semibold text-indigo-600 shrink-0">
                              {`${item.sharePct}%`}
                            </span>
                          )}
                          {isSkuRow && typeof item.clientCount === 'number' && item.clientCount > 0 && (
                            <span className="hidden sm:inline-flex items-center gap-0.5 text-[10px] font-medium text-slate-500 bg-white border border-slate-200 px-1.5 py-0.5 rounded-md shrink-0">
                              <Users className="w-2.5 h-2.5" />
                              {item.clientCount}
                            </span>
                          )}
                          {isActiveDetail && (
                            <span className="px-2 py-0.5 rounded-md bg-violet-600 text-white text-[10px] font-bold shrink-0">
                              Viendo detalle
                            </span>
                          )}
                        </div>
                        {item.avgPrice > 0 && (
                          <span className="text-[11px] text-slate-400 hidden sm:inline">
                            {`Precio prom: $${item.avgPrice.toFixed(2)}`}
                          </span>
                        )}
                      </div>

                      {/* Progress Bar */}
                      <div className="w-full bg-slate-200/70 h-2 rounded-full overflow-hidden">
                        <div
                          className={`h-full rounded-full ${
                            topMetric === 'amount' ? 'bg-emerald-500' : 'bg-purple-600'
                          }`}
                          style={{ width: `${barPercent}%` }}
                        ></div>
                      </div>

                      {/* Option 1: Automatic vs Anterior & vs Año Pasado badges for each SKU */}
                      {isSkuRow && (
                        <div className="flex items-center gap-1.5 mt-2 flex-wrap">
                          {renderMiniPctBadge('vs Ant.', prevPct)}
                          {renderMiniPctBadge('vs Año', lyPct)}
                          <span className="text-[10px] text-slate-400 ml-1 hidden sm:inline">
                            {topMetric === 'amount'
                              ? `(Ant: $${(item.prevAmount ?? 0).toLocaleString(undefined, { maximumFractionDigits: 0 })} • Año pas.: $${(item.lastYearAmount ?? 0).toLocaleString(undefined, { maximumFractionDigits: 0 })})`
                              : `(Ant: ${(item.prevPieces ?? 0).toLocaleString()} pz • Año pas.: ${(item.lastYearPieces ?? 0).toLocaleString()} pz)`}
                          </span>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Right numbers + Drill-down button */}
                  <div className="flex items-center gap-5 self-end lg:self-center shrink-0 pl-10 lg:pl-0">
                    <div className="text-right">
                      <span className="text-xs text-slate-400 block font-medium">Piezas</span>
                      <span className="text-sm font-bold text-slate-800">
                        {`${item.pieces.toLocaleString()} pzas`}
                      </span>
                    </div>

                    <div className="text-right min-w-[90px]">
                      <span className="text-xs text-slate-400 block font-medium">Venta Total</span>
                      <span className="text-sm font-bold text-emerald-700">
                        {`$${item.amount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
                      </span>
                    </div>

                    {isSkuRow && (
                      <button
                        type="button"
                        onClick={() => setSelectedProductId(isActiveDetail ? null : item.id)}
                        className={`inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-1.5 rounded-lg border transition-colors ${
                          isActiveDetail
                            ? 'bg-violet-600 text-white border-violet-600 hover:bg-violet-700'
                            : 'bg-white text-violet-700 border-violet-200 hover:bg-violet-50'
                        }`}
                        title={isActiveDetail ? 'Volver a toda la categoría' : 'Filtrar todo el reporte a este SKU'}
                      >
                        {isActiveDetail ? 'Quitar' : 'Detalle'}
                        {!isActiveDetail && <ChevronRight className="w-3.5 h-3.5" />}
                      </button>
                    )}
                  </div>
                </div>
              );
            })
          ) : (
            <div className="py-12 text-center text-slate-400 text-sm">
              No hay datos disponibles para mostrar en este periodo.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
