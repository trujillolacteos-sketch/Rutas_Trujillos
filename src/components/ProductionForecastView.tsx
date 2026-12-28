import React, { useState, useEffect, useMemo } from 'react';
import { apiFetch } from '../lib/api';
import {
  TrendingUp,
  Package,
  Boxes,
  ShoppingCart,
  Calendar,
  Clock,
  AlertTriangle,
  CheckCircle2,
  AlertCircle,
  RefreshCw,
  Search,
  Filter,
  Layers,
  ChevronDown,
  ChevronUp,
  Milk,
  DollarSign,
  Share2,
  Printer,
  FileSpreadsheet,
  Check,
  Sliders,
  Copy,
  Info,
  ArrowRight,
  Sparkles,
  ShieldCheck,
  ExternalLink,
  X,
  Database
} from 'lucide-react';
import { AppState } from '../types';

const FORECAST_DAYS = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'] as const;
type ForecastDayName = (typeof FORECAST_DAYS)[number];
const DAY_SHORT: Record<ForecastDayName, string> = {
  Lunes: 'Lun',
  Martes: 'Mar',
  Miércoles: 'Mié',
  Jueves: 'Jue',
  Viernes: 'Vie',
  Sábado: 'Sáb'
};

interface DailyProductForecast {
  piezasVenta: number;
  piezasProteccion: number;
  piezasProduccion: number;
  kgVenta: number;
  kgProteccion: number;
  kgProduccion: number;
  montoVenta: number;
}

interface DailyCategoryForecast {
  piezasVenta: number;
  piezasProteccion: number;
  piezasProduccion: number;
  kgVenta: number;
  kgProteccion: number;
  kgProduccion: number;
  litrosLeche: number;
  montoVenta: number;
}

interface DailyForecastCategorySlice {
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

interface DailyForecastSummary {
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

interface ProductDemandItem {
  productId: number;
  productName: string;
  category: string;
  cleanCategory: string;
  pesoUnitarioKg: number;
  piezasSemanalesBase: number;
  piezasVentaSemanal: number;
  piezasProteccionSemanal: number;
  piezasSemanalesProyectadas: number;
  kgVentaSemanal: number;
  kgProteccionSemanal: number;
  kgSemanalesProyectados: number;
  montoVentaBase: number;
  montoVentaProyectada: number;
  empaques: string[];
  etiqueta: string;
  adicionales: string[];
  porcentajeCategoria: number;
  porDia?: Record<ForecastDayName, DailyProductForecast>;
}

interface CategoryProductionForecast {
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
  porDia?: Record<ForecastDayName, DailyCategoryForecast>;
  productos: ProductDemandItem[];
}

interface SupplyRequirementItem {
  nombre: string;
  tipo: 'ingrediente' | 'empaque' | 'etiqueta';
  tipoLabel: string;
  unidadBase: string;
  proveedor: string;
  costoUnitario: number;
  stockActual: number;
  consumoSemanal: number;
  consumoDiario: number;
  stockSeguridad: number;
  abastoMinimoCiclo: number;
  diasCobertura: number;
  estatusAbasto: 'critico' | 'riesgo' | 'optimo';
  estatusLabel: string;
  compraSugerida: number;
  presentacionCompra?: string;
  costoEstimadoCompra: number;
  usadoEnCategorias: string[];
}

interface ProviderPurchaseSummary {
  proveedor: string;
  totalItems: number;
  itemsRequeridos: number;
  itemsCriticos: number;
  itemsRiesgo: number;
  costoTotalOrden: number;
  items: SupplyRequirementItem[];
}

type ForecastPeriodType = 'last_2_weeks' | 'last_4_weeks' | 'last_8_weeks' | 'last_12_weeks' | 'since_june' | 'last_week';

interface ExcludedForecastDay {
  fecha: string;
  dia: ForecastDayName;
  motivo: 'festivo_sin_venta' | 'dia_atipico_bajo' | 'dia_en_curso';
  motivoLabel: string;
  piezasDia: number;
  medianaDia: number;
}

interface ForecastResponse {
  periodType: ForecastPeriodType;
  periodLabel: string;
  periodStartDate?: string;
  leadTimeDays: number;
  safetyDays: number;
  growthFactor: number;
  inventoryBufferPct?: number;
  excludedDays?: ExcludedForecastDay[];
  validDaysByWeekday?: Record<ForecastDayName, number>;
  fechaCalculo: string;
  kpis: {
    totalKgVenta?: number;
    totalKgProteccion?: number;
    totalKgProduccion: number;
    totalPiezasVenta?: number;
    totalPiezasProteccion?: number;
    totalPiezasProduccion: number;
    totalMontoVentaProyectada?: number;
    totalLitrosLeche: number;
    totalCategorias: number;
    totalProductosActivos: number;
    totalInsumosAlerta: number;
    costoTotalComprasSugeridas: number;
    coberturaPromedioDias: number;
  };
  dailyBreakdown?: DailyForecastSummary[];
  productionByCategory: CategoryProductionForecast[];
  suppliesForecast: SupplyRequirementItem[];
  purchasesByProvider: ProviderPurchaseSummary[];
}

export default function ProductionForecastView({
  role,
  user,
  state
}: {
  role?: string;
  user?: { username: string; role: string };
  state: AppState;
}) {
  const [data, setData] = useState<ForecastResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');
  const [activeTab, setActiveTab] = useState<'production' | 'supplies' | 'purchases'>('production');

  // Filters and Control Parameters
  const [selectedPeriod, setSelectedPeriod] = useState<ForecastPeriodType>('last_12_weeks');
  const [leadTimeDays, setLeadTimeDays] = useState<number>(2.5);
  const [growthFactor, setGrowthFactor] = useState<number>(1.0);
  const [inventoryBufferPct, setInventoryBufferPct] = useState<number>(10);
  const [selectedDay, setSelectedDay] = useState<'all' | ForecastDayName>('all');
  const [matrixUnit, setMatrixUnit] = useState<'kg' | 'pz'>('kg');
  const [showZeroDaySkus, setShowZeroDaySkus] = useState<boolean>(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [supplyTypeFilter, setSupplyTypeFilter] = useState<'all' | 'ingrediente' | 'empaque' | 'etiqueta'>('all');
  const [providerFilter, setProviderFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'critico' | 'riesgo' | 'optimo'>('all');

  // Manual Overrides for individual SKU pieces
  const [manualOverrides, setManualOverrides] = useState<Record<string, number>>({});
  const [expandedCategories, setExpandedCategories] = useState<Record<string, boolean>>({});

  // Action status
  const [copySuccess, setCopySuccess] = useState<string | null>(null);
  const [copiedPlanLabel, setCopiedPlanLabel] = useState<string | null>(null);
  const [purchasingProvider, setPurchasingProvider] = useState<string | null>(null);
  const [purchaseSuccessMessage, setPurchaseSuccessMessage] = useState<string | null>(null);

  // Permisos para sincronización de Odoo y Google Sheets (Gerencia y Administrativo)
  const isGerenciaOrAdmin =
    role === 'admin' ||
    role === 'gerencia' ||
    user?.role === 'admin' ||
    user?.role === 'gerencia' ||
    role === 'supervisor_produccion' ||
    user?.role === 'supervisor_produccion';

  // Sincronización Odoo y Google Sheets
  const [showOdooSyncModal, setShowOdooSyncModal] = useState(false);
  const [singleSyncQuery, setSingleSyncQuery] = useState('');
  const [syncingSingle, setSyncingSingle] = useState(false);
  const [syncingAll, setSyncingAll] = useState(false);
  const [syncSingleSuccess, setSyncSingleSuccess] = useState<any>(null);
  const [syncSingleError, setSyncSingleError] = useState<string | null>(null);
  const [syncAllStatus, setSyncAllStatus] = useState<{ success: boolean; message: string; count?: number } | null>(null);

  const handleSyncSingleProduct = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!singleSyncQuery.trim()) return;
    try {
      setSyncingSingle(true);
      setSyncSingleError(null);
      setSyncSingleSuccess(null);
      const res = await apiFetch('/api/production/sync-single-product', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: singleSyncQuery.trim() })
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.message || data.error || 'No se pudo actualizar el producto desde Odoo');
      }
      setSyncSingleSuccess(data.product);
      fetchForecast(true);
    } catch (err: any) {
      setSyncSingleError(err.message || 'Error al conectar con Odoo');
    } finally {
      setSyncingSingle(false);
    }
  };

  const handleSyncAllOdooProducts = async () => {
    try {
      setSyncingAll(true);
      setSyncAllStatus(null);
      const res = await apiFetch('/api/production/sync-odoo-products', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' }
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Error al sincronizar catálogo');
      }
      setSyncAllStatus({
        success: true,
        count: data.count,
        message: data.message || `Sincronización completa: ${data.count} productos actualizados en Google Sheets.`
      });
      fetchForecast(true);
    } catch (err: any) {
      setSyncAllStatus({
        success: false,
        message: err.message || 'Error en la sincronización del catálogo'
      });
    } finally {
      setSyncingAll(false);
    }
  };

  const formatMoney = (val: number) => {
    return '$' + Number(val || 0).toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  };

  const formatNumber = (val: number, decimals = 1) => {
    return Number(val || 0).toLocaleString('es-MX', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
  };

  const fetchForecast = async (force = false) => {
    try {
      setLoading(true);
      setErrorMsg('');

      const params = new URLSearchParams({
        period: selectedPeriod,
        leadTimeDays: String(leadTimeDays),
        safetyDays: String(leadTimeDays),
        growthFactor: String(growthFactor),
        inventoryBufferPct: String(inventoryBufferPct),
        force: force ? 'true' : 'false'
      });

      if (Object.keys(manualOverrides).length > 0) {
        params.append('overrides', JSON.stringify(manualOverrides));
      }

      const res = await apiFetch(`/api/production/forecast?${params.toString()}`);
      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        throw new Error(errJson.error || 'Error al obtener el pronóstico');
      }

      const result: ForecastResponse = await res.json();
      setData(result);

      // Auto-expand the top 3 categories by default
      if (result.productionByCategory && result.productionByCategory.length > 0) {
        const initialExpand: Record<string, boolean> = {};
        result.productionByCategory.slice(0, 3).forEach(c => {
          initialExpand[c.cleanCategoria] = true;
        });
        setExpandedCategories(prev => ({ ...initialExpand, ...prev }));
      }
    } catch (err: any) {
      console.error('[ProductionForecastView] Error:', err);
      setErrorMsg(err.message || 'Error cargando datos del pronóstico');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchForecast();
  }, [selectedPeriod, leadTimeDays, growthFactor, inventoryBufferPct]);

  // Handle in-line SKU projection adjustment
  const handleOverrideChange = (prodId: number, val: string) => {
    const num = parseInt(val, 10);
    setManualOverrides(prev => {
      const next = { ...prev };
      if (isNaN(num) || num < 0) {
        delete next[prodId];
      } else {
        next[prodId] = num;
      }
      return next;
    });
  };

  const handleApplyOverrides = () => {
    fetchForecast(false);
  };

  const handleResetOverrides = () => {
    setManualOverrides({});
    setGrowthFactor(1.0);
    setInventoryBufferPct(10);
    fetchForecast(false);
  };

  const toggleCategoryExpand = (cat: string) => {
    setExpandedCategories(prev => ({
      ...prev,
      [cat]: !prev[cat]
    }));
  };

  // Quick Purchase generation for a specific provider
  const handleQuickPurchaseForProvider = async (providerSummary: ProviderPurchaseSummary) => {
    const itemsToBuy = providerSummary.items.filter(i => i.compraSugerida > 0);
    if (itemsToBuy.length === 0) {
      alert('No hay insumos con compras sugeridas para este proveedor.');
      return;
    }

    const confirmMsg = `¿Deseas registrar la compra automática de ${itemsToBuy.length} insumos con el proveedor ${providerSummary.proveedor} por un total estimado de ${formatMoney(providerSummary.costoTotalOrden)}?`;
    if (!window.confirm(confirmMsg)) return;

    try {
      setPurchasingProvider(providerSummary.proveedor);
      setPurchaseSuccessMessage(null);

      const res = await apiFetch('/api/production/forecast/quick-purchase', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          proveedor: providerSummary.proveedor,
          items: itemsToBuy.map(i => ({
            nombre: i.nombre,
            tipo: i.tipo,
            cantidad: i.compraSugerida,
            unidadBase: i.unidadBase,
            presentacion: i.presentacionCompra,
            costoUnitario: i.costoUnitario,
            costoTotal: i.costoEstimadoCompra
          })),
          notas: `Pedido semanal de abasto garantizado (Lead Time: ${leadTimeDays} días)`
        })
      });

      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || 'Error al registrar compras');
      }

      setPurchaseSuccessMessage(`¡Orden de compra generada exitosamente para ${providerSummary.proveedor}! Ya puedes verla en Compras e Insumos.`);
      fetchForecast(true);
    } catch (e: any) {
      alert('Error al registrar compra: ' + e.message);
    } finally {
      setPurchasingProvider(null);
    }
  };

  // Copy purchase order text for WhatsApp/Email
  const handleCopyProviderOrder = (prov: ProviderPurchaseSummary) => {
    const itemsToBuy = prov.items.filter(i => i.compraSugerida > 0);
    if (itemsToBuy.length === 0) {
      alert('No hay insumos con compra sugerida para este proveedor.');
      return;
    }

    const lines = [
      `🧀 *LÁCTEOS TRUJILLOS - PEDIDO SEMANAL DE INSUMOS* 🧀`,
      `📦 *Proveedor:* ${prov.proveedor}`,
      `📅 *Fecha de Solicitud:* ${new Date().toLocaleDateString('es-MX')}`,
      `⏱️ *Tiempo de Entrega Requerido:* ${leadTimeDays} días hábiles`,
      `------------------------------------------`,
      ...itemsToBuy.map(i => `• *${i.nombre}:* ${formatNumber(i.compraSugerida, 0)} ${i.unidadBase} (${i.presentacionCompra || 'Presentación Estándar'}) - Est: ${formatMoney(i.costoEstimadoCompra)}`),
      `------------------------------------------`,
      `💰 *Total Estimado Orden:* ${formatMoney(prov.costoTotalOrden)} MXN`,
      `_Favor de confirmar recepción y fecha estimada de entrega._`
    ];

    const text = lines.join('\n');
    navigator.clipboard.writeText(text);
    setCopySuccess(prov.proveedor);
    setTimeout(() => setCopySuccess(null), 3000);
  };

  // Copiar Plan de Producción (del día seleccionado o de toda la semana) listo para planta / WhatsApp
  const handleCopyProductionPlan = (targetDay: 'all' | ForecastDayName) => {
    if (!data) return;
    const bufPct = data.inventoryBufferPct ?? inventoryBufferPct;
    const lines: string[] = [];

    if (targetDay === 'all') {
      lines.push(`🧀 *LÁCTEOS TRUJILLOS — PLAN DE PRODUCCIÓN SEMANAL (+${bufPct}% PROTECCIÓN)*`);
      lines.push(`📅 Base: ${data.periodLabel} · Demanda 100% + ${bufPct}% protección`);
      lines.push(`🥛 Leche total semana: ${formatNumber(data.kpis.totalLitrosLeche, 0)} L`);
      lines.push(`📦 Venta: ${formatNumber(data.kpis.totalKgVenta ?? 0, 1)} kg + ${bufPct}%: +${formatNumber(data.kpis.totalKgProteccion ?? 0, 1)} kg = *${formatNumber(data.kpis.totalKgProduccion, 1)} kg* (${formatNumber(data.kpis.totalPiezasProduccion, 0)} pz)`);
      lines.push(`------------------------------------------`);
      (data.dailyBreakdown || []).forEach((d) => {
        lines.push(`📌 *${d.dia.toUpperCase()}*: Vta ${formatNumber(d.kgVenta, 1)} kg + ${bufPct}% (+${formatNumber(d.kgProteccion, 1)} kg) = *${formatNumber(d.kgProduccion, 1)} kg* (${formatNumber(d.piezasProduccion, 0)} pz · ${formatNumber(d.litrosLeche, 0)} L leche)`);
        d.categorias.forEach((c) => {
          lines.push(`   • ${c.cleanCategoria}: ${formatNumber(c.kgProduccion, 1)} kg (${c.piezasProduccion} pz · ${formatNumber(c.litrosLeche, 0)} L)`);
        });
      });
    } else {
      const dayInfo = (data.dailyBreakdown || []).find((d) => d.dia === targetDay);
      if (!dayInfo) return;
      lines.push(`🧀 *LÁCTEOS TRUJILLOS — PLAN DE PRODUCCIÓN ${targetDay.toUpperCase()} (+${bufPct}% PROTECCIÓN)*`);
      lines.push(`🥛 Leche requerida: *${formatNumber(dayInfo.litrosLeche, 0)} L*`);
      lines.push(`📦 Venta: ${formatNumber(dayInfo.kgVenta, 1)} kg + ${bufPct}% (+${formatNumber(dayInfo.kgProteccion, 1)} kg) = *${formatNumber(dayInfo.kgProduccion, 1)} kg* (${formatNumber(dayInfo.piezasProduccion, 0)} pz)`);
      lines.push(`💰 Venta estimada ${targetDay}: ${formatMoney(dayInfo.montoVenta)}`);
      lines.push(`------------------------------------------`);
      filteredCategories.forEach((cat) => {
        const cd = cat.porDia?.[targetDay];
        if (!cd || (cd.piezasProduccion <= 0 && cd.piezasVenta <= 0)) return;
        lines.push(`🔹 *${cat.cleanCategoria}*: ${formatNumber(cd.kgProduccion, 1)} kg (${cd.piezasProduccion} pz · Vta ${formatNumber(cd.kgVenta, 1)} + ${bufPct}% +${formatNumber(cd.kgProteccion, 1)} · ${formatNumber(cd.litrosLeche, 0)} L)`);
        cat.productos.forEach((p) => {
          const pd = p.porDia?.[targetDay];
          if (!pd || pd.piezasProduccion <= 0) return;
          lines.push(`   - ${p.productName}: *${pd.piezasProduccion} pz* (${formatNumber(pd.kgProduccion, 1)} kg | Vta ${pd.piezasVenta} + Prot ${pd.piezasProteccion})`);
        });
      });
    }

    navigator.clipboard?.writeText(lines.join('\n')).catch(() => {});
    const label = targetDay === 'all' ? 'Semana completa' : targetDay;
    setCopiedPlanLabel(label);
    setTimeout(() => setCopiedPlanLabel(null), 3000);
  };

  // Filtered lists
  const filteredCategories = useMemo(() => {
    if (!data?.productionByCategory) return [];
    return data.productionByCategory.filter(cat => {
      if (categoryFilter !== 'all' && cat.cleanCategoria.toLowerCase() !== categoryFilter.toLowerCase()) return false;
      if (searchTerm) {
        const s = searchTerm.toLowerCase();
        const matchCat = cat.cleanCategoria.toLowerCase().includes(s);
        const matchProd = cat.productos.some(p => p.productName.toLowerCase().includes(s));
        return matchCat || matchProd;
      }
      return true;
    });
  }, [data?.productionByCategory, categoryFilter, searchTerm]);

  const filteredSupplies = useMemo(() => {
    if (!data?.suppliesForecast) return [];
    return data.suppliesForecast.filter(item => {
      if (supplyTypeFilter !== 'all' && item.tipo !== supplyTypeFilter) return false;
      if (statusFilter !== 'all' && item.estatusAbasto !== statusFilter) return false;
      if (searchTerm) {
        const s = searchTerm.toLowerCase();
        return item.nombre.toLowerCase().includes(s) || item.proveedor.toLowerCase().includes(s);
      }
      return true;
    });
  }, [data?.suppliesForecast, supplyTypeFilter, statusFilter, searchTerm]);

  const filteredProviders = useMemo(() => {
    if (!data?.purchasesByProvider) return [];
    return data.purchasesByProvider.filter(prov => {
      if (providerFilter !== 'all' && prov.proveedor !== providerFilter) return false;
      if (searchTerm) {
        const s = searchTerm.toLowerCase();
        const matchProv = prov.proveedor.toLowerCase().includes(s);
        const matchItem = prov.items.some(i => i.nombre.toLowerCase().includes(s));
        return matchProv || matchItem;
      }
      return true;
    });
  }, [data?.purchasesByProvider, providerFilter, searchTerm]);

  return (
    <div className="space-y-6 max-w-7xl mx-auto px-4 sm:px-6 py-6 pb-20 font-sans">
      {/* HEADER PRINCIPAL */}
      <div className="bg-white rounded-3xl p-6 shadow-sm border border-slate-200/80">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full text-xs font-bold bg-indigo-50 text-indigo-700 border border-indigo-200/60 mb-2">
              <TrendingUp className="w-3.5 h-3.5" />
              <span>Modelo de Planificación de la Demanda & Abasto</span>
            </div>
            <h1 className="text-2xl font-black text-slate-900 tracking-tight flex items-center gap-2.5">
              <span>Pronóstico de Producción, Venta e Insumos</span>
            </h1>
            <p className="text-xs text-slate-500 mt-1">
              Desglose diario <span className="font-bold text-slate-700">Lunes a Sábado</span> por categoría y SKU basado en ventas reales de Odoo, con <span className="font-bold text-emerald-700">+{inventoryBufferPct}% de protección de inventario</span> y abasto de insumos (lead time {leadTimeDays} días).
            </p>
          </div>

          {/* PARAMETROS Y RECALCULAR */}
          <div className="flex flex-wrap items-center gap-2.5">
            {/* Periodo de Ventas */}
            <div className="flex items-center gap-1.5 bg-slate-50 border border-slate-200 rounded-xl px-3 py-1.5">
              <Calendar className="w-3.5 h-3.5 text-slate-400" />
              <span className="text-[11px] font-bold text-slate-500">Histórico:</span>
              <select
                value={selectedPeriod}
                onChange={(e) => setSelectedPeriod(e.target.value as ForecastPeriodType)}
                className="bg-transparent text-xs font-bold text-slate-800 outline-none cursor-pointer"
              >
                <option value="last_12_weeks">Últimas 12 Semanas (Trimestre · Rec.)</option>
                <option value="since_june">Histórico Odoo 100% (Desde Jun 2026)</option>
                <option value="last_8_weeks">Últimas 8 Semanas (2 Meses)</option>
                <option value="last_4_weeks">Últimas 4 Semanas (1 Mes)</option>
                <option value="last_2_weeks">Últimas 2 Semanas</option>
              </select>
            </div>

            {/* Tiempo de Entrega Proveedor (Lead Time) */}
            <div className="flex items-center gap-1.5 bg-slate-50 border border-slate-200 rounded-xl px-3 py-1.5">
              <Clock className="w-3.5 h-3.5 text-slate-400" />
              <span className="text-[11px] font-bold text-slate-500">Lead Time:</span>
              <select
                value={leadTimeDays}
                onChange={(e) => setLeadTimeDays(parseFloat(e.target.value))}
                className="bg-transparent text-xs font-bold text-indigo-900 outline-none cursor-pointer font-mono"
              >
                <option value="2.0">2.0 días</option>
                <option value="2.5">2.5 días (Media)</option>
                <option value="3.0">3.0 días</option>
                <option value="4.0">4.0 días</option>
              </select>
            </div>

            {/* Demanda Fija al 100% hasta Junio 2027 */}
            <div
              className="flex items-center gap-1.5 bg-slate-100 border border-slate-200 rounded-xl px-3 py-1.5"
              title="Demanda fijada al 100% real de Odoo hasta completar 12 meses de operación POS (Junio 2027)"
            >
              <Sliders className="w-3.5 h-3.5 text-slate-500" />
              <span className="text-[11px] font-bold text-slate-600">Demanda:</span>
              <span className="text-xs font-black text-slate-900 font-mono">100%</span>
              <span className="text-[10px] text-slate-500 font-semibold hidden sm:inline">(Fija → Jun 2027)</span>
            </div>

            {/* Protección de Inventario */}
            <div className="flex items-center gap-1.5 bg-emerald-50 border border-emerald-200 rounded-xl px-3 py-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
              <span className="text-[11px] font-bold text-emerald-800">Protección Inv:</span>
              <select
                value={inventoryBufferPct}
                onChange={(e) => setInventoryBufferPct(parseFloat(e.target.value))}
                className="bg-transparent text-xs font-black text-emerald-900 outline-none cursor-pointer font-mono"
              >
                <option value="0">0% (Sin colchón)</option>
                <option value="5">+5%</option>
                <option value="10">+10% (Rec.)</option>
                <option value="15">+15% (Llenado canal)</option>
                <option value="20">+20% (Alta / Post-festivo)</option>
              </select>
            </div>

            {/* Botón Refrescar */}
            <button
              onClick={() => fetchForecast(true)}
              disabled={loading}
              className="flex items-center gap-1.5 px-3 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold transition-all shadow-sm active:scale-95 disabled:opacity-50"
              title="Recalcular pronóstico con ventas más recientes de Odoo"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>{loading ? 'Calculando...' : 'Actualizar'}</span>
            </button>

            {/* Enlace Directo Catálogo Google Sheets */}
            <a
              href="https://docs.google.com/spreadsheets/d/1Qh14NXamdskjHWPQj2VaijhwBGPSvSaPl2d76fEvElE/edit#gid=1167506769"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-3 py-2 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-300 rounded-xl text-xs font-bold transition-all shadow-sm active:scale-95"
              title="Abrir pestaña Catalogo_Productos en Google Sheets"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" />
              <span className="hidden sm:inline">Catálogo Sheets</span>
              <ExternalLink className="w-3 h-3 text-emerald-600 ml-0.5" />
            </a>

            {/* Botón Exclusivo Gerencia y Administrativo para Sincronizar Odoo */}
            {isGerenciaOrAdmin && (
              <button
                onClick={() => {
                  setShowOdooSyncModal(true);
                  setSyncSingleSuccess(null);
                  setSyncSingleError(null);
                  setSyncAllStatus(null);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-600 hover:to-amber-700 text-white rounded-xl text-xs font-bold transition-all shadow-sm active:scale-95"
                title="Actualizar productos y categorías directamente desde Odoo a Sheets y la app"
              >
                <Database className="w-3.5 h-3.5" />
                <span>Actualizar de Odoo</span>
              </button>
            )}
          </div>
        </div>

        {/* NOTIFICACION DE ORDEN REGISTRADA */}
        {purchaseSuccessMessage && (
          <div className="mt-4 p-3.5 bg-emerald-50 border border-emerald-200 rounded-2xl flex items-center justify-between text-xs text-emerald-800 animate-fadeIn">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>{purchaseSuccessMessage}</span>
            </div>
            <button onClick={() => setPurchaseSuccessMessage(null)} className="text-emerald-600 hover:text-emerald-800 font-bold ml-2">
              ✕
            </button>
          </div>
        )}

        {errorMsg && (
          <div className="mt-4 p-3 bg-rose-50 border border-rose-200 rounded-2xl text-xs text-rose-700 flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-rose-500 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        {/* AVISO DE PROTECCIÓN ANTI-FESTIVOS Y DÍAS EXCLUIDOS */}
        {data?.excludedDays && data.excludedDays.length > 0 && (
          <div className="mt-3 px-3.5 py-2.5 bg-sky-50 border border-sky-200 rounded-2xl text-xs text-sky-900 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="flex items-start gap-2">
              <ShieldCheck className="w-4 h-4 text-sky-600 shrink-0 mt-0.5" />
              <div>
                <span className="font-bold">Protección anti-festivos activa:</span>{' '}
                se excluyeron automáticamente{' '}
                <b>{data.excludedDays.length} día(s) no laborados, parciales o en curso</b> del promedio para evitar caídas artificiales en días como Jueves o Viernes:{' '}
                <span className="font-mono text-[11px] text-sky-800">
                  {data.excludedDays
                    .slice(0, 6)
                    .map((ex) => `${ex.fecha} (${DAY_SHORT[ex.dia]} · ${ex.motivo === 'festivo_sin_venta' ? 'Cerrado' : ex.motivo === 'dia_en_curso' ? 'Hoy' : 'Parcial'})`)
                    .join(' · ')}
                  {data.excludedDays.length > 6 ? ` (+${data.excludedDays.length - 6} más)` : ''}
                </span>
              </div>
            </div>
            {data.periodStartDate && (
              <span className="text-[10px] font-mono font-bold text-sky-700 bg-white/80 px-2 py-1 rounded-lg border border-sky-200 shrink-0">
                Desde {data.periodStartDate}
              </span>
            )}
          </div>
        )}

        {/* OVERRIDES APPLIED BANNER */}
        {Object.keys(manualOverrides).length > 0 && (
          <div className="mt-3 px-3 py-2 bg-amber-50 border border-amber-200 rounded-xl flex items-center justify-between text-xs text-amber-800">
            <span>Se aplicaron {Object.keys(manualOverrides).length} ajustes manuales a productos específicos.</span>
            <div className="flex gap-2">
              <button onClick={handleApplyOverrides} className="px-2 py-0.5 bg-amber-600 text-white font-bold rounded text-[11px]">
                Recalcular
              </button>
              <button onClick={handleResetOverrides} className="px-2 py-0.5 bg-white border border-amber-300 font-bold rounded text-[11px]">
                Restablecer a Odoo
              </button>
            </div>
          </div>
        )}
      </div>

      {/* KPI CARDS RESUMEN EJECUTIVO */}
      {data?.kpis && (
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
          {/* Venta Semanal Proyectada */}
          <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm relative overflow-hidden">
            <div className="flex items-center justify-between text-slate-500 mb-1">
              <span className="text-[10px] font-bold uppercase tracking-wider">Venta Proyectada</span>
              <DollarSign className="w-4 h-4 text-emerald-500" />
            </div>
            <div className="text-lg md:text-xl font-black text-slate-900 font-mono">
              {formatMoney(data.kpis.totalMontoVentaProyectada || 0)}
            </div>
            <div className="text-[10px] text-slate-500 mt-1 font-mono">
              {formatNumber(data.kpis.totalKgVenta ?? data.kpis.totalKgProduccion, 1)} kg · {formatNumber(data.kpis.totalPiezasVenta ?? data.kpis.totalPiezasProduccion, 0)} pz
            </div>
          </div>

          {/* Producción Total Kg (+ Protección Inventario) */}
          <div className="bg-white p-4 rounded-2xl border border-indigo-200/80 shadow-sm relative overflow-hidden">
            <div className="flex items-center justify-between text-indigo-700 mb-1">
              <span className="text-[10px] font-bold uppercase tracking-wider">Producción (+{data.inventoryBufferPct ?? inventoryBufferPct}%)</span>
              <Package className="w-4 h-4 text-indigo-500" />
            </div>
            <div className="text-lg md:text-xl font-black text-indigo-950 font-mono">
              {formatNumber(data.kpis.totalKgProduccion, 1)} <span className="text-xs font-normal text-slate-500">kg</span>
            </div>
            <div className="text-[10px] text-emerald-700 font-bold mt-1">
              +{formatNumber(data.kpis.totalKgProteccion || 0, 1)} kg colchón inv.
            </div>
          </div>

          {/* Piezas Totales */}
          <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm relative overflow-hidden">
            <div className="flex items-center justify-between text-slate-500 mb-1">
              <span className="text-[10px] font-bold uppercase tracking-wider">Piezas a Empacar</span>
              <Boxes className="w-4 h-4 text-purple-500" />
            </div>
            <div className="text-lg md:text-xl font-black text-slate-900 font-mono">
              {formatNumber(data.kpis.totalPiezasProduccion, 0)} <span className="text-xs font-normal text-slate-500">pz</span>
            </div>
            <div className="text-[10px] text-slate-400 mt-1">
              +{formatNumber(data.kpis.totalPiezasProteccion || 0, 0)} pz prot. · {data.kpis.totalProductosActivos} SKUs
            </div>
          </div>

          {/* Leche Total */}
          <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm relative overflow-hidden">
            <div className="flex items-center justify-between text-slate-500 mb-1">
              <span className="text-[10px] font-bold uppercase tracking-wider">Leche Requerida</span>
              <Milk className="w-4 h-4 text-sky-500" />
            </div>
            <div className="text-lg md:text-xl font-black text-slate-900 font-mono">
              {formatNumber(data.kpis.totalLitrosLeche, 0)} <span className="text-xs font-normal text-slate-500">L</span>
            </div>
            <div className="text-[10px] text-slate-400 mt-1">
              {data.kpis.totalCategorias} categorías lácteas
            </div>
          </div>

          {/* Insumos en Alerta */}
          <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm relative overflow-hidden">
            <div className="flex items-center justify-between text-slate-500 mb-1">
              <span className="text-[10px] font-bold uppercase tracking-wider">Insumos en Alerta</span>
              <AlertTriangle className={`w-4 h-4 ${data.kpis.totalInsumosAlerta > 0 ? 'text-amber-500' : 'text-emerald-500'}`} />
            </div>
            <div className={`text-lg md:text-xl font-black font-mono ${data.kpis.totalInsumosAlerta > 0 ? 'text-amber-600' : 'text-emerald-600'}`}>
              {data.kpis.totalInsumosAlerta} <span className="text-xs font-normal text-slate-500">ítems</span>
            </div>
            <div className="text-[10px] text-amber-700 font-bold mt-1">
              Lead time {leadTimeDays} días
            </div>
          </div>

          {/* Inversión en Compras */}
          <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm relative overflow-hidden">
            <div className="flex items-center justify-between text-slate-500 mb-1">
              <span className="text-[10px] font-bold uppercase tracking-wider">Compras Sugeridas</span>
              <ShoppingCart className="w-4 h-4 text-emerald-500" />
            </div>
            <div className="text-lg md:text-xl font-black text-emerald-700 font-mono">
              {formatMoney(data.kpis.costoTotalComprasSugeridas)}
            </div>
            <div className="text-[10px] text-emerald-700 font-bold mt-1">
              Para garantizar abasto
            </div>
          </div>
        </div>
      )}

      {/* PESTAÑAS DE VISTA */}
      <div className="flex border-b border-slate-200 gap-2">
        <button
          onClick={() => setActiveTab('production')}
          className={`flex items-center gap-2 px-4 py-2.5 text-xs md:text-sm font-bold border-b-2 transition-all ${
            activeTab === 'production'
              ? 'border-indigo-600 text-indigo-700 bg-indigo-50/40 rounded-t-xl'
              : 'border-transparent text-slate-600 hover:text-slate-900'
          }`}
        >
          <Package className="w-4 h-4" />
          <span>1. Pronóstico de Producción por Categoría ({data?.productionByCategory?.length || 0})</span>
        </button>

        <button
          onClick={() => setActiveTab('supplies')}
          className={`flex items-center gap-2 px-4 py-2.5 text-xs md:text-sm font-bold border-b-2 transition-all ${
            activeTab === 'supplies'
              ? 'border-indigo-600 text-indigo-700 bg-indigo-50/40 rounded-t-xl'
              : 'border-transparent text-slate-600 hover:text-slate-900'
          }`}
        >
          <Boxes className="w-4 h-4" />
          <span>2. Insumos y Materiales Requeridos ({data?.suppliesForecast?.length || 0})</span>
        </button>

        <button
          onClick={() => setActiveTab('purchases')}
          className={`flex items-center gap-2 px-4 py-2.5 text-xs md:text-sm font-bold border-b-2 transition-all ${
            activeTab === 'purchases'
              ? 'border-indigo-600 text-indigo-700 bg-indigo-50/40 rounded-t-xl'
              : 'border-transparent text-slate-600 hover:text-slate-900'
          }`}
        >
          <ShoppingCart className="w-4 h-4" />
          <span>3. Plan de Compras y Abasto ({data?.purchasesByProvider?.length || 0} Proveedores)</span>
          {data?.kpis?.totalInsumosAlerta ? (
            <span className="px-1.5 py-0.5 rounded-full text-[10px] font-black bg-amber-100 text-amber-800">
              {data.kpis.totalInsumosAlerta}
            </span>
          ) : null}
        </button>
      </div>

      {/* BARRA DE BÚSQUEDA Y FILTROS RÁPIDOS */}
      <div className="flex flex-col sm:flex-row items-center justify-between gap-3 bg-white p-3.5 rounded-2xl border border-slate-200">
        <div className="relative w-full sm:w-80">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            placeholder={
              activeTab === 'production' 
                ? 'Buscar producto o categoría...' 
                : activeTab === 'supplies' 
                  ? 'Buscar insumo, bolsa, etiqueta...' 
                  : 'Buscar proveedor o insumo...'
            }
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="w-full pl-9 pr-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs outline-none focus:ring-2 focus:ring-indigo-500"
          />
        </div>

        {/* Filtros específicos según pestaña */}
        <div className="flex items-center gap-2 w-full sm:w-auto overflow-x-auto">
          {activeTab === 'production' && (
            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-700 outline-none"
            >
              <option value="all">Todas las Categorías</option>
              {data?.productionByCategory?.map(c => (
                <option key={c.cleanCategoria} value={c.cleanCategoria}>
                  {c.cleanCategoria} ({formatNumber(c.kgProyectados, 0)} kg)
                </option>
              ))}
            </select>
          )}

          {activeTab === 'supplies' && (
            <>
              <select
                value={supplyTypeFilter}
                onChange={(e) => setSupplyTypeFilter(e.target.value as any)}
                className="px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-700 outline-none"
              >
                <option value="all">Todos los Insumos</option>
                <option value="ingrediente">Ingredientes y Materia Prima</option>
                <option value="empaque">Empaques y Contenedores</option>
                <option value="etiqueta">Etiquetas</option>
              </select>

              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as any)}
                className="px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-700 outline-none"
              >
                <option value="all">Todos los Estatus</option>
                <option value="critico">🔴 Desabasto Inminente (&lt; 3 d)</option>
                <option value="riesgo">🟡 Reorden Necesario</option>
                <option value="optimo">🟢 Abasto Garantizado</option>
              </select>
            </>
          )}

          {activeTab === 'purchases' && (
            <>
              <select
                value={providerFilter}
                onChange={(e) => setProviderFilter(e.target.value)}
                className="px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-700 outline-none"
              >
                <option value="all">Todos los Proveedores</option>
                {data?.purchasesByProvider?.map(p => (
                  <option key={p.proveedor} value={p.proveedor}>
                    {p.proveedor} ({formatMoney(p.costoTotalOrden)})
                  </option>
                ))}
              </select>

              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as any)}
                className="px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-700 outline-none"
              >
                <option value="all">Todos los Estatus</option>
                <option value="critico">🔴 Críticos (&lt; 3 días)</option>
                <option value="riesgo">🟡 En Riesgo (Reorden)</option>
                <option value="optimo">🟢 Óptimos</option>
              </select>
            </>
          )}
        </div>
      </div>

      {/* CONTENIDO 1: PRONÓSTICO DE PRODUCCIÓN Y VENTA (DESGLOSE DIARIO + CATEGORÍA + SKU) */}
      {activeTab === 'production' && (
        <div className="space-y-4">
          {/* SELECTOR DE DÍA DE LA SEMANA (LUNES A SÁBADO + SEMANA COMPLETA) */}
          {data?.dailyBreakdown && data.dailyBreakdown.length > 0 && (
            <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-4 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-black text-slate-900 flex items-center gap-2">
                    <Calendar className="w-4 h-4 text-indigo-600" />
                    <span>Plan de Producción y Venta por Día (Lunes a Sábado · +{data.inventoryBufferPct ?? inventoryBufferPct}%)</span>
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    Cada día desglosa <b>Venta esperada</b> + <b className="text-emerald-700">+{data.inventoryBufferPct ?? inventoryBufferPct}% protección</b> = <b>Plan de Producción</b>. Pulsa un día para ver su plan por categoría y SKU.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleCopyProductionPlan(selectedDay)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-xs transition-colors"
                    title="Copiar plan de producción formateado para WhatsApp o planta"
                  >
                    {copiedPlanLabel ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>
                      {copiedPlanLabel
                        ? `Copiado (${copiedPlanLabel})`
                        : selectedDay === 'all'
                        ? 'Copiar Plan Semanal'
                        : `Copiar Plan ${selectedDay}`}
                    </span>
                  </button>
                  {selectedDay !== 'all' && (
                    <>
                      <label className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-600 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={showZeroDaySkus}
                          onChange={(e) => setShowZeroDaySkus(e.target.checked)}
                          className="rounded border-slate-300"
                        />
                        <span>Mostrar SKUs en 0</span>
                      </label>
                      <button
                        type="button"
                        onClick={() => setSelectedDay('all')}
                        className="px-3 py-1.5 rounded-xl bg-slate-900 text-white text-xs font-bold hover:bg-slate-800 transition-colors"
                      >
                        Ver Semana Completa
                      </button>
                    </>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2.5">
                {/* Tarjeta Semana Completa */}
                <button
                  type="button"
                  onClick={() => setSelectedDay('all')}
                  className={`text-left p-3 rounded-2xl border transition-all ${
                    selectedDay === 'all'
                      ? 'bg-indigo-600 text-white border-indigo-600 shadow-md ring-2 ring-indigo-200'
                      : 'bg-slate-50 hover:bg-slate-100 text-slate-800 border-slate-200'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-black">Semana</span>
                    <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded-full ${selectedDay === 'all' ? 'bg-white/20 text-white' : 'bg-indigo-100 text-indigo-700'}`}>
                      100%
                    </span>
                  </div>
                  <div className={`mt-1.5 text-[10px] font-mono flex justify-between ${selectedDay === 'all' ? 'text-indigo-100' : 'text-slate-500'}`}>
                    <span>Venta:</span>
                    <span>{formatNumber(data.kpis.totalKgVenta ?? 0, 1)} kg</span>
                  </div>
                  <div className={`text-[10px] font-mono font-bold flex justify-between ${selectedDay === 'all' ? 'text-emerald-200' : 'text-emerald-700'}`}>
                    <span>+{data.inventoryBufferPct ?? inventoryBufferPct}%:</span>
                    <span>+{formatNumber(data.kpis.totalKgProteccion ?? 0, 1)} kg</span>
                  </div>
                  <div className="mt-1 pt-1 border-t border-current/15 font-mono font-black text-sm flex justify-between items-baseline">
                    <span className={`text-[9px] font-sans uppercase ${selectedDay === 'all' ? 'text-indigo-100' : 'text-slate-500'}`}>Plan</span>
                    <span>{formatNumber(data.kpis.totalKgProduccion, 1)} kg</span>
                  </div>
                  <div className={`text-[10px] font-mono ${selectedDay === 'all' ? 'text-indigo-100' : 'text-slate-500'}`}>
                    {formatNumber(data.kpis.totalPiezasProduccion, 0)} pz · {formatNumber(data.kpis.totalLitrosLeche, 0)} L
                  </div>
                  <div className={`text-[10px] font-bold mt-1 pt-1 border-t ${selectedDay === 'all' ? 'border-white/20 text-emerald-200' : 'border-slate-200 text-emerald-700'}`}>
                    Vta: {formatMoney(data.kpis.totalMontoVentaProyectada || 0)}
                  </div>
                </button>

                {/* Tarjetas Lunes a Sábado con Venta + 10% = Plan de Producción */}
                {data.dailyBreakdown.map((d) => {
                  const isActive = selectedDay === d.dia;
                  const bufPct = data.inventoryBufferPct ?? inventoryBufferPct;
                  return (
                    <button
                      key={d.dia}
                      type="button"
                      onClick={() => setSelectedDay(d.dia)}
                      className={`text-left p-3 rounded-2xl border transition-all ${
                        isActive
                          ? 'bg-indigo-600 text-white border-indigo-600 shadow-md ring-2 ring-indigo-200'
                          : 'bg-white hover:bg-indigo-50/50 text-slate-800 border-slate-200'
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-black">{d.dia}</span>
                        <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded-full ${isActive ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-600'}`}>
                          {d.porcentajeSemana}%
                        </span>
                      </div>
                      <div className={`mt-1.5 text-[10px] font-mono flex justify-between ${isActive ? 'text-indigo-100' : 'text-slate-500'}`}>
                        <span>Venta:</span>
                        <span>{formatNumber(d.kgVenta, 1)} kg</span>
                      </div>
                      <div className={`text-[10px] font-mono font-bold flex justify-between ${isActive ? 'text-emerald-200' : 'text-emerald-700'}`}>
                        <span>+{bufPct}%:</span>
                        <span>+{formatNumber(d.kgProteccion, 1)} kg</span>
                      </div>
                      <div className="mt-1 pt-1 border-t border-current/15 font-mono font-black text-sm flex justify-between items-baseline">
                        <span className={`text-[9px] font-sans uppercase ${isActive ? 'text-indigo-100' : 'text-slate-500'}`}>Plan</span>
                        <span>{formatNumber(d.kgProduccion, 1)} kg</span>
                      </div>
                      <div className={`text-[10px] font-mono ${isActive ? 'text-indigo-100' : 'text-slate-500'}`}>
                        {formatNumber(d.piezasProduccion, 0)} pz · {formatNumber(d.litrosLeche, 0)} L
                      </div>
                      <div className={`text-[10px] font-bold mt-1 pt-1 border-t ${isActive ? 'border-white/20 text-emerald-200' : 'border-slate-100 text-emerald-700'}`}>
                        Vta: {formatMoney(d.montoVenta)}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* MATRIZ DIARIA POR CATEGORÍA (SOLO EN VISTA SEMANA COMPLETA) */}
          {selectedDay === 'all' && filteredCategories.length > 0 && (
            <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
              <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-xs font-black uppercase tracking-wider text-slate-800 flex items-center gap-1.5">
                    <Layers className="w-4 h-4 text-indigo-600" />
                    <span>Matriz Diaria por Categoría (Producción con +{data?.inventoryBufferPct ?? inventoryBufferPct}% Protección)</span>
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    Resumen rápido por día de la semana para planeación de tinas y empaque. Haz clic en cualquier día arriba o expande una categoría abajo para ver SKU por SKU.
                  </p>
                </div>
                <div className="inline-flex rounded-xl bg-slate-200/70 p-0.5 text-[11px] font-bold">
                  <button
                    type="button"
                    onClick={() => setMatrixUnit('kg')}
                    className={`px-3 py-1 rounded-lg transition-all ${matrixUnit === 'kg' ? 'bg-white text-indigo-700 shadow-xs' : 'text-slate-600 hover:text-slate-900'}`}
                  >
                    Ver en Kg
                  </button>
                  <button
                    type="button"
                    onClick={() => setMatrixUnit('pz')}
                    className={`px-3 py-1 rounded-lg transition-all ${matrixUnit === 'pz' ? 'bg-white text-indigo-700 shadow-xs' : 'text-slate-600 hover:text-slate-900'}`}
                  >
                    Ver en Piezas
                  </button>
                </div>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left border-collapse">
                  <thead>
                    <tr className="bg-slate-50/80 text-[11px] font-bold text-slate-600 border-b border-slate-200">
                      <th className="px-3 py-2.5">Categoría</th>
                      {FORECAST_DAYS.map((dia) => (
                        <th key={dia} className="px-2.5 py-2.5 text-right">
                          <button
                            type="button"
                            onClick={() => setSelectedDay(dia)}
                            className="hover:text-indigo-700 underline-offset-2 hover:underline"
                            title={`Filtrar solo ${dia}`}
                          >
                            {DAY_SHORT[dia]}
                          </button>
                        </th>
                      ))}
                      <th className="px-3 py-2.5 text-right text-slate-500">Venta Sem.</th>
                      <th className="px-3 py-2.5 text-right text-emerald-700">+{data?.inventoryBufferPct ?? inventoryBufferPct}%</th>
                      <th className="px-3 py-2.5 text-right text-indigo-900">Prod. Semanal</th>
                      <th className="px-3 py-2.5 text-right text-sky-800">Leche (L)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 font-mono">
                    {filteredCategories.map((cat) => (
                      <tr key={`mat-${cat.cleanCategoria}`} className="hover:bg-indigo-50/30 transition-colors">
                        <td className="px-3 py-2 font-sans font-bold text-slate-900 whitespace-nowrap">
                          {cat.cleanCategoria}
                        </td>
                        {FORECAST_DAYS.map((dia) => {
                          const cd = cat.porDia?.[dia];
                          const valProd = matrixUnit === 'kg' ? (cd?.kgProduccion || 0) : (cd?.piezasProduccion || 0);
                          const valVta = matrixUnit === 'kg' ? (cd?.kgVenta || 0) : (cd?.piezasVenta || 0);
                          const valProt = matrixUnit === 'kg' ? (cd?.kgProteccion || 0) : (cd?.piezasProteccion || 0);
                          return (
                            <td
                              key={dia}
                              className={`px-2.5 py-2 text-right ${valProd > 0 ? 'text-slate-900' : 'text-slate-300'}`}
                              title={cd ? `${cat.cleanCategoria} (${dia}): Venta ${formatNumber(cd.kgVenta, 1)} kg + Protección ${formatNumber(cd.kgProteccion, 1)} kg = Plan ${formatNumber(cd.kgProduccion, 1)} kg (${cd.piezasProduccion} pz · ${formatNumber(cd.litrosLeche, 0)} L leche)` : dia}
                            >
                              {valProd > 0 ? (
                                <div>
                                  <div className="font-black text-xs">
                                    {matrixUnit === 'kg' ? formatNumber(valProd, 1) : formatNumber(valProd, 0)}
                                  </div>
                                  <div className="text-[9px] text-slate-400 leading-tight">
                                    {matrixUnit === 'kg' ? formatNumber(valVta, 1) : formatNumber(valVta, 0)}
                                    <span className="text-emerald-700 font-bold">
                                      {' '}+{matrixUnit === 'kg' ? formatNumber(valProt, 1) : formatNumber(valProt, 0)}
                                    </span>
                                  </div>
                                </div>
                              ) : (
                                '—'
                              )}
                            </td>
                          );
                        })}
                        <td className="px-3 py-2 text-right text-slate-500">
                          {matrixUnit === 'kg'
                            ? `${formatNumber(cat.kgVentaProyectados ?? cat.kgProyectados, 1)} kg`
                            : `${formatNumber(cat.piezasVentaProyectadas ?? cat.piezasProyectadas, 0)} pz`}
                        </td>
                        <td className="px-3 py-2 text-right text-emerald-700 font-bold">
                          +{matrixUnit === 'kg'
                            ? `${formatNumber(cat.kgProteccion || 0, 1)}`
                            : `${formatNumber(cat.piezasProteccion || 0, 0)}`}
                        </td>
                        <td className="px-3 py-2 text-right font-black text-indigo-950">
                          {matrixUnit === 'kg'
                            ? `${formatNumber(cat.kgProyectados, 1)} kg`
                            : `${formatNumber(cat.piezasProyectadas, 0)} pz`}
                        </td>
                        <td className="px-3 py-2 text-right font-bold text-sky-800">
                          {formatNumber(cat.litrosLecheRequeridos, 0)} L
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  {data?.dailyBreakdown && (
                    <tfoot>
                      <tr className="bg-indigo-50/60 border-t-2 border-indigo-200 font-mono font-black text-slate-900">
                        <td className="px-3 py-2.5 font-sans">
                          <div>TOTAL PLAN PROD.</div>
                          <div className="text-[9px] font-semibold text-slate-500">Venta + {data.inventoryBufferPct ?? inventoryBufferPct}% / Leche</div>
                        </td>
                        {data.dailyBreakdown.map((d) => (
                          <td key={`tot-${d.dia}`} className="px-2.5 py-2.5 text-right text-indigo-950">
                            <div>{matrixUnit === 'kg' ? formatNumber(d.kgProduccion, 1) : formatNumber(d.piezasProduccion, 0)}</div>
                            <div className="text-[9px] font-semibold text-slate-500">
                              {matrixUnit === 'kg' ? formatNumber(d.kgVenta, 1) : formatNumber(d.piezasVenta, 0)}
                              <span className="text-emerald-700 font-bold">
                                {' '}+{matrixUnit === 'kg' ? formatNumber(d.kgProteccion, 1) : formatNumber(d.piezasProteccion, 0)}
                              </span>
                            </div>
                            <div className="text-[9px] font-bold text-sky-700">{formatNumber(d.litrosLeche, 0)} L</div>
                          </td>
                        ))}
                        <td className="px-3 py-2.5 text-right text-slate-600">
                          {matrixUnit === 'kg'
                            ? `${formatNumber(data.kpis.totalKgVenta ?? data.kpis.totalKgProduccion, 1)} kg`
                            : `${formatNumber(data.kpis.totalPiezasVenta ?? data.kpis.totalPiezasProduccion, 0)} pz`}
                        </td>
                        <td className="px-3 py-2.5 text-right text-emerald-700">
                          +{matrixUnit === 'kg'
                            ? formatNumber(data.kpis.totalKgProteccion || 0, 1)
                            : formatNumber(data.kpis.totalPiezasProteccion || 0, 0)}
                        </td>
                        <td className="px-3 py-2.5 text-right text-indigo-950">
                          {matrixUnit === 'kg'
                            ? `${formatNumber(data.kpis.totalKgProduccion, 1)} kg`
                            : `${formatNumber(data.kpis.totalPiezasProduccion, 0)} pz`}
                        </td>
                        <td className="px-3 py-2.5 text-right text-sky-900">
                          {formatNumber(data.kpis.totalLitrosLeche, 0)} L
                        </td>
                      </tr>
                    </tfoot>
                  )}
                </table>
              </div>
            </div>
          )}

          {/* AVISO CUANDO SE FILTRA UN DÍA ESPECÍFICO */}
          {selectedDay !== 'all' && (
            <div className="px-4 py-3 bg-indigo-50 border border-indigo-200 rounded-2xl flex flex-wrap items-center justify-between gap-2 text-xs text-indigo-950">
              <div className="flex items-center gap-2">
                <Calendar className="w-4 h-4 text-indigo-600 shrink-0" />
                <span>
                  Mostrando programación detallada por categoría y SKU para el <b className="uppercase">{selectedDay}</b> (Venta proyectada + <b>{data?.inventoryBufferPct ?? inventoryBufferPct}% protección de inventario</b>).
                </span>
              </div>
              <span className="text-[11px] text-indigo-700 font-semibold">
                Para ajustar piezas manualmente a nivel semanal, cambia a "Semana".
              </span>
            </div>
          )}

          {/* ACORDEONES POR CATEGORÍA Y SKU */}
          {filteredCategories.map((cat) => {
            const isExpanded = expandedCategories[cat.cleanCategoria] !== false;
            const dayCat = selectedDay !== 'all' ? cat.porDia?.[selectedDay] : null;
            const catKgProd = dayCat ? dayCat.kgProduccion : cat.kgProyectados;
            const catKgVenta = dayCat ? dayCat.kgVenta : (cat.kgVentaProyectados ?? cat.kgProyectados);
            const catKgProt = dayCat ? dayCat.kgProteccion : (cat.kgProteccion || 0);
            const catPiezasProd = dayCat ? dayCat.piezasProduccion : cat.piezasProyectadas;
            const catLeche = dayCat ? dayCat.litrosLeche : cat.litrosLecheRequeridos;
            const catMontoVenta = dayCat ? dayCat.montoVenta : (cat.montoVentaProyectada || 0);

            const visibleProducts = selectedDay === 'all' || showZeroDaySkus
              ? cat.productos
              : cat.productos.filter((p) => (p.porDia?.[selectedDay]?.piezasProduccion || 0) > 0 || (p.porDia?.[selectedDay]?.piezasVenta || 0) > 0);

            if (selectedDay !== 'all' && !showZeroDaySkus && visibleProducts.length === 0) {
              return null;
            }

            return (
              <div key={cat.cleanCategoria} className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
                {/* Cabecera de Categoría */}
                <div
                  onClick={() => toggleCategoryExpand(cat.cleanCategoria)}
                  className="p-4 bg-slate-50/70 hover:bg-slate-100/70 cursor-pointer flex flex-wrap items-center justify-between gap-3 transition-colors border-b border-slate-200"
                >
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-indigo-100 text-indigo-700 flex items-center justify-center font-black text-sm">
                      {cat.cleanCategoria.slice(0, 2).toUpperCase()}
                    </div>
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="font-black text-slate-900 text-base">{cat.cleanCategoria}</h3>
                        {selectedDay !== 'all' ? (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-indigo-600 text-white">
                            {selectedDay}
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-indigo-100 text-indigo-800">
                            {cat.porcentajeDelTotal}% de producción
                          </span>
                        )}
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-200">
                          Venta Est: {formatMoney(catMontoVenta)}
                        </span>
                      </div>
                      <div className="text-xs text-slate-500 mt-0.5 flex flex-wrap items-center gap-2.5">
                        <span>{visibleProducts.length} SKUs</span>
                        <span>•</span>
                        <span className="font-mono">{formatNumber(catPiezasProd, 0)} pz</span>
                        <span>•</span>
                        <span className="font-mono text-sky-800 font-bold">Leche: {formatNumber(catLeche, 0)} L</span>
                        <span>•</span>
                        <span className="font-mono text-emerald-700 font-semibold">
                          Vta {formatNumber(catKgVenta, 1)} kg + Prot. {formatNumber(catKgProt, 1)} kg
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-4">
                    <div className="text-right">
                      <div className="text-[10px] text-slate-400 font-bold uppercase">
                        {selectedDay === 'all' ? 'Kg Prod. Semanal' : `Kg Prod. ${selectedDay}`}
                      </div>
                      <div className="font-mono font-black text-lg text-slate-900">
                        {formatNumber(catKgProd, 1)} kg
                      </div>
                    </div>
                    <div className="p-1 rounded-lg text-slate-400 hover:text-slate-600">
                      {isExpanded ? <ChevronUp className="w-5 h-5" /> : <ChevronDown className="w-5 h-5" />}
                    </div>
                  </div>
                </div>

                {/* Desglose de Productos en la Categoría */}
                {isExpanded && (
                  <div className="overflow-x-auto">
                    {selectedDay === 'all' ? (
                      <table className="w-full text-xs text-left border-collapse">
                        <thead>
                          <tr className="bg-slate-50 font-bold text-slate-600 text-[11px] border-b border-slate-200">
                            <th className="p-2.5">Producto / SKU</th>
                            <th className="p-2.5 text-center">Peso</th>
                            <th className="p-2.5 text-center text-slate-500">Vta Sem.</th>
                            <th className="p-2.5 text-center text-emerald-700">+{data?.inventoryBufferPct ?? inventoryBufferPct}%</th>
                            <th className="p-2.5 text-center text-indigo-900">Prod. Semanal</th>
                            {FORECAST_DAYS.map((dia) => (
                              <th key={dia} className="p-2 text-center bg-indigo-50/40 text-indigo-900 border-l border-slate-200/70">
                                {DAY_SHORT[dia]}
                              </th>
                            ))}
                            <th className="p-2.5 text-right border-l border-slate-200/70">Kg Prod.</th>
                            <th className="p-2.5">Empaque</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 font-mono">
                          {visibleProducts.map((p) => {
                            const isOverridden = manualOverrides[p.productId] !== undefined;
                            return (
                              <tr key={p.productId} className={`hover:bg-slate-50/60 transition-colors ${isOverridden ? 'bg-amber-50/40' : ''}`}>
                                <td className="p-2.5 font-sans min-w-[180px]">
                                  <div className="font-bold text-slate-900 text-xs">{p.productName}</div>
                                  <div className="text-[10px] text-slate-400">
                                    Vta Est: {formatMoney(p.montoVentaProyectada ?? p.montoVentaBase)}
                                    {p.etiqueta ? ` · 🏷️ ${p.etiqueta}` : ''}
                                  </div>
                                </td>
                                <td className="p-2.5 text-center text-slate-700 font-bold whitespace-nowrap">
                                  {formatNumber(p.pesoUnitarioKg, 2)} kg
                                </td>
                                <td className="p-2.5 text-center text-slate-500 whitespace-nowrap">
                                  {p.piezasVentaSemanal ?? p.piezasSemanalesBase} pz
                                </td>
                                <td className="p-2.5 text-center text-emerald-700 font-bold whitespace-nowrap">
                                  +{p.piezasProteccionSemanal || 0}
                                </td>
                                <td className="p-2.5 text-center whitespace-nowrap">
                                  <div className="inline-flex items-center gap-1">
                                    <input
                                      type="number"
                                      min="0"
                                      value={manualOverrides[p.productId] !== undefined ? manualOverrides[p.productId] : p.piezasSemanalesProyectadas}
                                      onChange={(e) => handleOverrideChange(p.productId, e.target.value)}
                                      className={`w-16 px-1.5 py-1 text-center font-bold font-mono rounded-lg border text-xs outline-none focus:ring-2 focus:ring-indigo-500 ${
                                        isOverridden ? 'bg-amber-100 border-amber-300 text-amber-900' : 'bg-white border-slate-200 text-slate-800'
                                      }`}
                                    />
                                    <span className="text-[10px] text-slate-400 font-sans">pz</span>
                                  </div>
                                </td>
                                {FORECAST_DAYS.map((dia) => {
                                  const dRow = p.porDia?.[dia];
                                  const dPz = dRow?.piezasProduccion || 0;
                                  const dProt = dRow?.piezasProteccion || 0;
                                  const dKg = dRow?.kgProduccion || 0;
                                  return (
                                    <td
                                      key={dia}
                                      className={`p-2 text-center border-l border-slate-100 ${dPz > 0 ? 'bg-indigo-50/20 text-slate-900' : 'text-slate-300'}`}
                                      title={dRow ? `${dia}: Venta ${dRow.piezasVenta} pz + Prot. ${dRow.piezasProteccion} pz = Plan ${dRow.piezasProduccion} pz (${formatNumber(dRow.kgProduccion, 1)} kg)` : dia}
                                    >
                                      {dPz > 0 ? (
                                        <div>
                                          <div className="font-black text-[11px]">{dPz} pz</div>
                                          <div className="text-[9px] leading-tight">
                                            <span className="text-slate-500">{formatNumber(dKg, 1)}k</span>
                                            {dProt > 0 && (
                                              <span className="text-emerald-700 font-bold ml-0.5">(+{dProt})</span>
                                            )}
                                          </div>
                                        </div>
                                      ) : (
                                        '—'
                                      )}
                                    </td>
                                  );
                                })}
                                <td className="p-2.5 text-right font-black text-slate-900 border-l border-slate-100 whitespace-nowrap">
                                  {formatNumber(p.kgSemanalesProyectados, 1)} kg
                                </td>
                                <td className="p-2.5 font-sans">
                                  {p.empaques && p.empaques.length > 0 ? (
                                    <div className="flex flex-wrap gap-1">
                                      {p.empaques.map((emp) => (
                                        <span key={emp} className="px-1.5 py-0.5 bg-slate-100 text-slate-700 rounded text-[10px]">
                                          {emp}
                                        </span>
                                      ))}
                                    </div>
                                  ) : (
                                    <span className="text-slate-400 text-[10px]">—</span>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    ) : (
                      /* TABLA ENFOCADA AL DÍA SELECCIONADO (EJ. LUNES, MARTES...) */
                      <table className="w-full text-xs text-left border-collapse">
                        <thead>
                          <tr className="bg-slate-50 font-bold text-slate-600 text-[11px] border-b border-slate-200">
                            <th className="p-3">Producto / SKU ({selectedDay})</th>
                            <th className="p-3 text-center">Peso Unit.</th>
                            <th className="p-3 text-center text-slate-500">Venta {DAY_SHORT[selectedDay]}</th>
                            <th className="p-3 text-center text-emerald-700">+{data?.inventoryBufferPct ?? inventoryBufferPct}% Prot.</th>
                            <th className="p-3 text-center text-indigo-900">Producir {DAY_SHORT[selectedDay]}</th>
                            <th className="p-3 text-right">Kg Producir</th>
                            <th className="p-3 text-right text-emerald-800">Venta Est. ($)</th>
                            <th className="p-3">Materiales de Empaque</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 font-mono">
                          {visibleProducts.map((p) => {
                            const dRow = p.porDia?.[selectedDay];
                            return (
                              <tr key={`${p.productId}-${selectedDay}`} className="hover:bg-slate-50/60 transition-colors">
                                <td className="p-3 font-sans">
                                  <div className="font-bold text-slate-900 text-xs">{p.productName}</div>
                                  {p.etiqueta && (
                                    <div className="text-[10px] text-slate-400">🏷️ {p.etiqueta}</div>
                                  )}
                                </td>
                                <td className="p-3 text-center text-slate-700 font-bold">
                                  {formatNumber(p.pesoUnitarioKg, 3)} kg
                                </td>
                                <td className="p-3 text-center text-slate-600">
                                  {dRow?.piezasVenta || 0} pz
                                  <div className="text-[10px] text-slate-400">{formatNumber(dRow?.kgVenta || 0, 1)} kg</div>
                                </td>
                                <td className="p-3 text-center text-emerald-700 font-bold">
                                  +{dRow?.piezasProteccion || 0} pz
                                  <div className="text-[10px] text-emerald-600">+{formatNumber(dRow?.kgProteccion || 0, 1)} kg</div>
                                </td>
                                <td className="p-3 text-center">
                                  <span className="inline-flex items-center px-2.5 py-1 rounded-lg bg-indigo-100 text-indigo-900 font-black text-xs">
                                    {dRow?.piezasProduccion || 0} pz
                                  </span>
                                </td>
                                <td className="p-3 text-right font-black text-slate-900">
                                  {formatNumber(dRow?.kgProduccion || 0, 1)} kg
                                </td>
                                <td className="p-3 text-right font-bold text-emerald-700">
                                  {formatMoney(dRow?.montoVenta || 0)}
                                </td>
                                <td className="p-3 font-sans">
                                  {p.empaques && p.empaques.length > 0 ? (
                                    <div className="flex flex-wrap gap-1">
                                      {p.empaques.map((emp) => (
                                        <span key={emp} className="px-1.5 py-0.5 bg-slate-100 text-slate-700 rounded text-[10px]">
                                          {emp}
                                        </span>
                                      ))}
                                    </div>
                                  ) : (
                                    <span className="text-slate-400 text-[10px]">Sin empaque configurado</span>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* CONTENIDO 2: INSUMOS Y EXPLOSIÓN DE MATERIALES */}
      {activeTab === 'supplies' && (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="p-4 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
            <div>
              <h3 className="font-bold text-slate-900 text-sm">Explosión de Insumos para la Semana</h3>
              <p className="text-xs text-slate-500">
                Cantidades netas requeridas para producir los {formatNumber(data?.kpis?.totalKgProduccion || 0, 1)} kg pronosticados.
              </p>
            </div>
            <div className="text-xs text-slate-500 font-bold">
              Total Insumos: <span className="text-slate-900 font-mono">{filteredSupplies.length}</span>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left border-collapse">
              <thead>
                <tr className="bg-slate-100/70 font-bold text-slate-600 text-[11px] border-b border-slate-200">
                  <th className="p-3">Insumo / Material</th>
                  <th className="p-3">Tipo</th>
                  <th className="p-3 text-right">Consumo Semanal</th>
                  <th className="p-3 text-right">Consumo Diario</th>
                  <th className="p-3 text-right">Stock Seguridad ({leadTimeDays}d)</th>
                  <th className="p-3 text-right">Stock Actual</th>
                  <th className="p-3 text-center">Cobertura</th>
                  <th className="p-3 text-center">Estatus Abasto</th>
                  <th className="p-3">Usado En</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-mono">
                {filteredSupplies.map(item => (
                  <tr key={item.nombre} className="hover:bg-slate-50/60 transition-colors">
                    <td className="p-3 font-sans">
                      <div className="font-bold text-slate-900 text-xs">{item.nombre}</div>
                      <div className="text-[10px] text-slate-400">Prov: {item.proveedor}</div>
                    </td>
                    <td className="p-3 font-sans">
                      <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                        item.tipo === 'ingrediente' ? 'bg-sky-50 text-sky-800 border border-sky-200' :
                        item.tipo === 'empaque' ? 'bg-indigo-50 text-indigo-800 border border-indigo-200' :
                        'bg-purple-50 text-purple-800 border border-purple-200'
                      }`}>
                        {item.tipoLabel}
                      </span>
                    </td>
                    <td className="p-3 text-right font-black text-slate-900">
                      {formatNumber(item.consumoSemanal, 1)} {item.unidadBase}
                    </td>
                    <td className="p-3 text-right text-slate-600">
                      {formatNumber(item.consumoDiario, 1)} {item.unidadBase}/d
                    </td>
                    <td className="p-3 text-right text-indigo-700 font-bold">
                      {formatNumber(item.stockSeguridad, 1)} {item.unidadBase}
                    </td>
                    <td className="p-3 text-right font-bold text-slate-800">
                      {formatNumber(item.stockActual, 1)} {item.unidadBase}
                    </td>
                    <td className="p-3 text-center font-bold">
                      <span className={item.diasCobertura < leadTimeDays ? 'text-rose-600 font-black' : item.diasCobertura < 7 ? 'text-amber-600' : 'text-emerald-600'}>
                        {item.diasCobertura >= 900 ? 'Sin consumo' : `${item.diasCobertura} d`}
                      </span>
                    </td>
                    <td className="p-3 text-center font-sans">
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold inline-block ${
                        item.estatusAbasto === 'critico' ? 'bg-rose-100 text-rose-800 font-black' :
                        item.estatusAbasto === 'riesgo' ? 'bg-amber-100 text-amber-800 font-bold' :
                        'bg-emerald-100 text-emerald-800 font-bold'
                      }`}>
                        {item.estatusLabel}
                      </span>
                    </td>
                    <td className="p-3 font-sans text-slate-500 text-[10px]">
                      {item.usadoEnCategorias?.slice(0, 3).join(', ') || 'General'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* CONTENIDO 3: PLAN DE COMPRAS Y ABASTO POR PROVEEDOR */}
      {activeTab === 'purchases' && (
        <div className="space-y-6">
          {filteredProviders.map(prov => {
            const itemsWithOrders = prov.items.filter(i => i.compraSugerida > 0);

            return (
              <div key={prov.proveedor} className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
                {/* Cabecera Proveedor */}
                <div className="p-4 bg-slate-50 flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200">
                  <div>
                    <div className="flex items-center gap-2">
                      <h3 className="font-black text-slate-900 text-base">{prov.proveedor}</h3>
                      {prov.itemsCriticos > 0 && (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-rose-100 text-rose-800 animate-pulse">
                          {prov.itemsCriticos} críticos
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-slate-500 mt-0.5">
                      {itemsWithOrders.length} de {prov.totalItems} insumos requieren pedido para garantizar el abasto semanal
                    </div>
                  </div>

                  <div className="flex items-center gap-3">
                    <div className="text-right">
                      <div className="text-[10px] text-slate-400 font-bold uppercase">Total Orden Estimado</div>
                      <div className="font-mono font-black text-base text-emerald-700">
                        {formatMoney(prov.costoTotalOrden)}
                      </div>
                    </div>

                    {/* Botón WhatsApp / Copiar */}
                    <button
                      onClick={() => handleCopyProviderOrder(prov)}
                      className="flex items-center gap-1.5 px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold transition-all shadow-sm active:scale-95"
                      title="Copiar lista para WhatsApp o Correo"
                    >
                      {copySuccess === prov.proveedor ? <Check className="w-3.5 h-3.5" /> : <Share2 className="w-3.5 h-3.5" />}
                      <span>{copySuccess === prov.proveedor ? '¡Copiado!' : 'Compartir Pedido'}</span>
                    </button>

                    {/* Botón Generar Compra Automática */}
                    <button
                      onClick={() => handleQuickPurchaseForProvider(prov)}
                      disabled={purchasingProvider === prov.proveedor || itemsWithOrders.length === 0}
                      className="flex items-center gap-1.5 px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold transition-all shadow-sm active:scale-95 disabled:opacity-40"
                    >
                      <ShoppingCart className="w-3.5 h-3.5" />
                      <span>{purchasingProvider === prov.proveedor ? 'Registrando...' : 'Registrar Compra'}</span>
                    </button>
                  </div>
                </div>

                {/* Tabla de Insumos del Proveedor */}
                <div className="overflow-x-auto">
                  <table className="w-full text-xs text-left border-collapse">
                    <thead>
                      <tr className="bg-slate-100/60 font-bold text-slate-600 text-[11px] border-b border-slate-200">
                        <th className="p-3">Insumo</th>
                        <th className="p-3">Tipo</th>
                        <th className="p-3 text-right">Stock Actual</th>
                        <th className="p-3 text-right">Consumo Semanal</th>
                        <th className="p-3 text-right">Stock Seguridad ({leadTimeDays}d)</th>
                        <th className="p-3 text-center">Cobertura Actual</th>
                        <th className="p-3 text-center">Estatus</th>
                        <th className="p-3 text-right bg-amber-50 text-amber-900">Compra Sugerida</th>
                        <th className="p-3 text-right bg-emerald-50 text-emerald-900">Costo Estimado</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 font-mono">
                      {prov.items.map(item => (
                        <tr key={item.nombre} className={`hover:bg-slate-50/60 transition-colors ${item.compraSugerida > 0 ? 'bg-amber-50/20' : ''}`}>
                          <td className="p-3 font-sans">
                            <div className="font-bold text-slate-900 text-xs">{item.nombre}</div>
                            {item.presentacionCompra && (
                              <div className="text-[10px] text-slate-400">Presentación: {item.presentacionCompra}</div>
                            )}
                          </td>
                          <td className="p-3 font-sans">
                            <span className="text-[10px] font-bold text-slate-600">
                              {item.tipoLabel}
                            </span>
                          </td>
                          <td className="p-3 text-right font-bold text-slate-800">
                            {formatNumber(item.stockActual, 1)} {item.unidadBase}
                          </td>
                          <td className="p-3 text-right text-slate-600">
                            {formatNumber(item.consumoSemanal, 1)} {item.unidadBase}
                          </td>
                          <td className="p-3 text-right text-indigo-700 font-bold">
                            {formatNumber(item.stockSeguridad, 1)} {item.unidadBase}
                          </td>
                          <td className="p-3 text-center font-bold">
                            <span className={item.diasCobertura < leadTimeDays ? 'text-rose-600 font-black' : item.diasCobertura < 7 ? 'text-amber-600' : 'text-emerald-600'}>
                              {item.diasCobertura >= 900 ? 'Sin consumo' : `${item.diasCobertura} d`}
                            </span>
                          </td>
                          <td className="p-3 text-center font-sans">
                            <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold inline-block ${
                              item.estatusAbasto === 'critico' ? 'bg-rose-100 text-rose-800 font-black' :
                              item.estatusAbasto === 'riesgo' ? 'bg-amber-100 text-amber-800' :
                              'bg-emerald-100 text-emerald-800'
                            }`}>
                              {item.estatusLabel}
                            </span>
                          </td>
                          <td className="p-3 text-right font-black text-amber-950 bg-amber-50/50">
                            {item.compraSugerida > 0 ? `${formatNumber(item.compraSugerida, 0)} ${item.unidadBase}` : '0'}
                          </td>
                          <td className="p-3 text-right font-black text-emerald-800 bg-emerald-50/50">
                            {item.compraSugerida > 0 ? formatMoney(item.costoEstimadoCompra) : '---'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            );
          })}
        </div>
      )}
      {/* MODAL DE ACTUALIZACIÓN DE PRODUCTOS ODOO & SHEETS (GERENCIA Y ADMINISTRATIVO) */}
      {showOdooSyncModal && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-50 flex items-center justify-center p-4 overflow-y-auto animate-fadeIn">
          <div className="bg-white rounded-3xl max-w-2xl w-full p-6 shadow-2xl border border-slate-200 relative my-8 text-left">
            {/* Modal Header */}
            <div className="flex items-center justify-between pb-4 border-b border-slate-100">
              <div className="flex items-center gap-2.5">
                <div className="p-2.5 bg-amber-100 text-amber-800 rounded-2xl">
                  <Database className="w-5 h-5" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h2 className="text-lg font-black text-slate-900">Actualizar Catálogo de Odoo</h2>
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-amber-100 text-amber-800 border border-amber-200">
                      Gerencia & Administrativo
                    </span>
                  </div>
                  <p className="text-xs text-slate-500">
                    Sincronización en tiempo real con Odoo y respaldo en Google Sheets
                  </p>
                </div>
              </div>
              <button
                onClick={() => setShowOdooSyncModal(false)}
                className="p-1.5 rounded-full text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition-all"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Info Respaldo & Regla de Categorización */}
            <div className="mt-4 p-4 bg-slate-50 border border-slate-200 rounded-2xl text-xs space-y-2">
              <div className="flex items-start gap-2 text-slate-700">
                <Info className="w-4 h-4 text-indigo-600 shrink-0 mt-0.5" />
                <div>
                  <span className="font-bold text-slate-900">Regla de Categorías: </span>
                  La app toma directamente el dato <code className="bg-white px-1.5 py-0.5 rounded border border-slate-200 font-mono text-slate-800">categ_id</code> de Odoo. Solo aquellos productos que no tengan categoría asignada en Odoo y cuyo nombre no coincida con ningún lácteo se agrupan en <span className="font-bold text-amber-800">"Otros Lácteos"</span>.
                </div>
              </div>
              <div className="flex items-start gap-2 text-slate-700">
                <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                <div>
                  <span className="font-bold text-slate-900">Protección contra caídas de Odoo: </span>
                  El catálogo se respalda automáticamente en la hoja <span className="font-bold text-emerald-800">Catalogo_Productos</span> de Google Sheets todas las madrugadas (03:30 AM). Si Odoo llegase a fallar, la app sigue operando desde la hoja de Sheets sin interrupciones.
                </div>
              </div>
            </div>

            {/* SECCIÓN 1: ACTUALIZAR PRODUCTO ESPECÍFICO */}
            <div className="mt-6">
              <h3 className="text-xs font-black uppercase tracking-wider text-slate-500 mb-2 flex items-center gap-1.5">
                <Search className="w-3.5 h-3.5 text-slate-400" />
                <span>1. Actualizar Producto Específico desde Odoo</span>
              </h3>
              <form onSubmit={handleSyncSingleProduct} className="flex gap-2">
                <input
                  type="text"
                  value={singleSyncQuery}
                  onChange={(e) => setSingleSyncQuery(e.target.value)}
                  placeholder="Nombre o ID del producto en Odoo (ej. Mozzarella Amarillo Barra 1 kg o 1995)"
                  className="flex-1 px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium text-slate-900 focus:outline-none focus:ring-2 focus:ring-amber-500 focus:bg-white"
                />
                <button
                  type="submit"
                  disabled={syncingSingle || !singleSyncQuery.trim()}
                  className="px-4 py-2.5 bg-amber-600 hover:bg-amber-700 text-white rounded-xl text-xs font-bold transition-all shadow-sm disabled:opacity-50 flex items-center gap-1.5 shrink-0"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${syncingSingle ? 'animate-spin' : ''}`} />
                  <span>{syncingSingle ? 'Buscando...' : 'Actualizar'}</span>
                </button>
              </form>

              {/* Resultado del Producto Actualizado */}
              {syncSingleSuccess && (
                <div className="mt-3 p-3.5 bg-emerald-50 border border-emerald-200 rounded-2xl animate-fadeIn">
                  <div className="flex items-center gap-2 text-emerald-800 text-xs font-bold mb-2">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                    <span>¡Producto actualizado en Odoo y sincronizado en Google Sheets!</span>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                    <div className="bg-white p-2 rounded-xl border border-emerald-200/60">
                      <span className="text-[10px] text-slate-400 block">ID Odoo:</span>
                      <span className="font-mono font-black text-slate-800">{syncSingleSuccess.id}</span>
                    </div>
                    <div className="bg-white p-2 rounded-xl border border-emerald-200/60">
                      <span className="text-[10px] text-slate-400 block">Categoría Odoo:</span>
                      <span className="font-bold text-slate-800 truncate block" title={syncSingleSuccess.category}>
                        {syncSingleSuccess.category}
                      </span>
                    </div>
                    <div className="bg-white p-2 rounded-xl border border-emerald-200/60">
                      <span className="text-[10px] text-slate-400 block">Categoría Limpia:</span>
                      <span className="font-black text-indigo-700">{syncSingleSuccess.cleanCategory}</span>
                    </div>
                    <div className="bg-white p-2 rounded-xl border border-emerald-200/60">
                      <span className="text-[10px] text-slate-400 block">Peso Unitario:</span>
                      <span className="font-mono font-black text-emerald-800">{syncSingleSuccess.weight} kg</span>
                    </div>
                  </div>
                  <div className="mt-2 text-[11px] text-slate-600 font-medium">
                    <span className="font-bold text-slate-800">Producto:</span> {syncSingleSuccess.name}
                  </div>
                </div>
              )}

              {syncSingleError && (
                <div className="mt-3 p-3 bg-rose-50 border border-rose-200 rounded-2xl text-xs text-rose-700 flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 text-rose-500 shrink-0" />
                  <span>{syncSingleError}</span>
                </div>
              )}
            </div>

            {/* SECCIÓN 2: SINCRONIZACIÓN MASIVA COMPLETA */}
            <div className="mt-6 pt-5 border-t border-slate-100">
              <h3 className="text-xs font-black uppercase tracking-wider text-slate-500 mb-2 flex items-center gap-1.5">
                <RefreshCw className="w-3.5 h-3.5 text-slate-400" />
                <span>2. Sincronizar Catálogo Completo Odoo ➔ Sheets</span>
              </h3>
              <p className="text-xs text-slate-600 mb-3">
                Lee todos los productos lácteos activos desde Odoo con sus categorías y los respalda en la pestaña <span className="font-bold">Catalogo_Productos</span> de Google Sheets.
              </p>
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={handleSyncAllOdooProducts}
                  disabled={syncingAll}
                  className="px-4 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold transition-all shadow-sm disabled:opacity-50 flex items-center gap-2"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${syncingAll ? 'animate-spin' : ''}`} />
                  <span>{syncingAll ? 'Sincronizando con Odoo & Sheets...' : 'Sincronizar Todo el Catálogo Ahora'}</span>
                </button>

                <a
                  href="https://docs.google.com/spreadsheets/d/1Qh14NXamdskjHWPQj2VaijhwBGPSvSaPl2d76fEvElE/edit#gid=1167506769"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-3.5 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" />
                  <span>Abrir Hoja Catalogo_Productos</span>
                  <ExternalLink className="w-3 h-3 text-slate-400 ml-0.5" />
                </a>
              </div>

              {syncAllStatus && (
                <div className={`mt-3 p-3.5 rounded-2xl text-xs flex items-center gap-2 animate-fadeIn ${
                  syncAllStatus.success ? 'bg-emerald-50 border border-emerald-200 text-emerald-800' : 'bg-rose-50 border border-rose-200 text-rose-700'
                }`}>
                  {syncAllStatus.success ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  ) : (
                    <AlertCircle className="w-4 h-4 text-rose-500 shrink-0" />
                  )}
                  <span>{syncAllStatus.message}</span>
                </div>
              )}
            </div>

            {/* Modal Footer */}
            <div className="mt-6 pt-4 border-t border-slate-100 flex justify-end">
              <button
                type="button"
                onClick={() => setShowOdooSyncModal(false)}
                className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold transition-all"
              >
                Cerrar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
