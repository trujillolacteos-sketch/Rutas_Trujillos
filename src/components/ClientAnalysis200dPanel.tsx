import React, { useEffect, useMemo, useState } from 'react';
import { apiFetch } from '../lib/api';
import {
  Activity,
  AlertCircle,
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  Clock,
  Download,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  MapPinOff,
  Moon,
  PowerOff,
  RefreshCw,
  Search,
  TrendingUp,
} from 'lucide-react';

export type ClientHealthStatusKey =
  | 'activo'
  | 'en_riesgo'
  | 'critico'
  | 'dormido'
  | 'sin_venta'
  | 'zona_apagada';

export interface ClientAnalysisItem {
  id: number;
  name: string;
  city: string;
  odooCity: string;
  odooState: string;
  address: string;
  phone: string;
  routeId: number | null;
  routeName: string;
  scheduledDays: string[];
  hasGps: boolean;
  lat: number;
  lng: number;
  statusKey: ClientHealthStatusKey;
  statusLabel: string;
  salesStatusKey: 'activo' | 'en_riesgo' | 'critico' | 'dormido' | 'sin_venta';
  salesStatusLabel: string;
  isDisabledZone: boolean;
  disabledZoneMatch: string | null;
  lastSaleDate: string | null;
  daysSinceLastSale: number | null;
  salesVolume200d: number;
  ordersCount200d: number;
  avgTicket200d: number;
}

export interface ClientAnalysisResponse {
  success?: boolean;
  generatedAt: string;
  generatedAtMx: string;
  windowDays: number;
  windowStartDate: string;
  windowEndDate: string;
  trigger: string;
  scheduleCron: string;
  scheduleLabel: string;
  nextScheduledRunMx: string;
  disabledZones: string[];
  sheetUrl: string;
  summary: {
    totalClients: number;
    activeZoneClients: number;
    disabledZoneClients: number;
    salesVolume200dTotal: number;
    ordersCount200dTotal: number;
    byStatus: {
      activo: number;
      en_riesgo: number;
      critico: number;
      dormido: number;
      sin_venta: number;
      zona_apagada: number;
    };
    disabledZonesBreakdown: Array<{
      zone: string;
      total: number;
      activo: number;
      en_riesgo: number;
      critico: number;
      dormido: number;
      sin_venta: number;
      salesVolume200d: number;
    }>;
    byRoute: Array<{
      routeName: string;
      total: number;
      activo: number;
      en_riesgo: number;
      critico: number;
      dormido: number;
      sin_venta: number;
      zona_apagada: number;
      salesVolume200d: number;
    }>;
    byZone: Array<{
      zone: string;
      isDisabledZone: boolean;
      total: number;
      activo: number;
      en_riesgo: number;
      critico: number;
      dormido: number;
      sin_venta: number;
      zona_apagada: number;
      salesVolume200d: number;
    }>;
  };
  clients: ClientAnalysisItem[];
}

const DAY_PILLS = [
  { key: 'Lunes', short: 'L' },
  { key: 'Martes', short: 'M' },
  { key: 'Miércoles', short: 'Mi' },
  { key: 'Jueves', short: 'J' },
  { key: 'Viernes', short: 'V' },
  { key: 'Sábado', short: 'S' },
];

function getStatusBadgeClasses(key: ClientHealthStatusKey): string {
  switch (key) {
    case 'activo':
      return 'bg-emerald-100 text-emerald-800 border-emerald-200';
    case 'en_riesgo':
      return 'bg-amber-100 text-amber-800 border-amber-200';
    case 'critico':
      return 'bg-rose-100 text-rose-800 border-rose-200';
    case 'dormido':
      return 'bg-slate-200 text-slate-800 border-slate-300';
    case 'sin_venta':
      return 'bg-zinc-100 text-zinc-700 border-zinc-300';
    case 'zona_apagada':
      return 'bg-purple-100 text-purple-800 border-purple-200';
    default:
      return 'bg-slate-100 text-slate-700 border-slate-200';
  }
}

export default function ClientAnalysis200dPanel({
  isGerenciaOrAdmin,
  user,
  role,
  onSelectClientId,
}: {
  isGerenciaOrAdmin: boolean;
  user?: { username: string; role: string };
  role?: string;
  onSelectClientId?: (clientId: number) => void;
}) {
  const [data, setData] = useState<ClientAnalysisResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<'all' | ClientHealthStatusKey>('all');
  const [zoneFilter, setZoneFilter] = useState<string>('all');
  const [routeFilter, setRouteFilter] = useState<string>('all');
  const [sortBy, setSortBy] = useState<'urgency' | 'sales_desc' | 'orders_desc' | 'name'>('urgency');

  const loadAnalysis = async () => {
    try {
      setLoading(true);
      setError(null);
      const res = await apiFetch('/api/clients/analysis?t=' + Date.now(), { cache: 'no-store' });
      const json = await res.json();
      if (!res.ok || !json.summary) {
        throw new Error(json.error || 'No se pudo cargar el análisis de clientes.');
      }
      setData(json);
    } catch (err: any) {
      setError(err.message || 'Error al cargar el análisis de clientes.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAnalysis();
  }, []);

  const handleRefresh = async () => {
    try {
      setRefreshing(true);
      setError(null);
      setStatusMessage(null);
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (user?.username) headers['X-Username'] = user.username;
      if (user?.role || role) headers['X-User-Role'] = user?.role || role || '';

      const res = await apiFetch('/api/clients/analysis/refresh', {
        method: 'POST',
        headers,
      });
      const json = await res.json();
      if (!res.ok || !json.summary) {
        throw new Error(json.error || 'No se pudo actualizar el análisis de clientes.');
      }
      setData(json);
      setStatusMessage(
        `Análisis actualizado (${json.summary.totalClients} clientes · ventana ${json.windowDays} días · ${json.summary.byStatus.zona_apagada} en Zona Apagada) y respaldado en Google Sheets.`
      );
      setTimeout(() => setStatusMessage(null), 9000);
    } catch (err: any) {
      setError(err.message || 'Error al actualizar el análisis.');
    } finally {
      setRefreshing(false);
    }
  };

  const uniqueZones = useMemo(() => {
    if (!data) return [];
    return data.summary.byZone.map((z) => ({
      zone: z.zone,
      isDisabledZone: z.isDisabledZone,
      total: z.total,
    }));
  }, [data]);

  const uniqueRoutes = useMemo(() => {
    if (!data) return [];
    return data.summary.byRoute.map((r) => r.routeName);
  }, [data]);

  const filteredClients = useMemo(() => {
    if (!data) return [];
    let list = [...data.clients];

    if (categoryFilter !== 'all') {
      list = list.filter((c) => c.statusKey === categoryFilter);
    }
    if (zoneFilter !== 'all') {
      list = list.filter((c) => {
        const z = c.isDisabledZone ? c.disabledZoneMatch || c.city : c.city;
        return z.toLowerCase() === zoneFilter.toLowerCase() || c.city.toLowerCase() === zoneFilter.toLowerCase();
      });
    }
    if (routeFilter !== 'all') {
      list = list.filter((c) => {
        const r = c.isDisabledZone ? 'Zona Apagada' : c.routeName;
        return r === routeFilter;
      });
    }
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      list = list.filter(
        (c) =>
          c.name.toLowerCase().includes(q) ||
          c.city.toLowerCase().includes(q) ||
          c.address.toLowerCase().includes(q) ||
          c.routeName.toLowerCase().includes(q) ||
          (c.disabledZoneMatch || '').toLowerCase().includes(q) ||
          c.phone.toLowerCase().includes(q)
      );
    }

    if (sortBy === 'sales_desc') {
      list.sort((a, b) => b.salesVolume200d - a.salesVolume200d);
    } else if (sortBy === 'orders_desc') {
      list.sort((a, b) => b.ordersCount200d - a.ordersCount200d);
    } else if (sortBy === 'name') {
      list.sort((a, b) => a.name.localeCompare(b.name, 'es'));
    }

    return list;
  }, [data, categoryFilter, zoneFilter, routeFilter, search, sortBy]);

  const handleExportCsv = () => {
    if (!data) return;
    const headers = [
      'ID Odoo',
      'Nombre',
      'Categoría (200d)',
      'Estatus Ventas',
      'Zona Apagada',
      'Ciudad / Zona',
      'Dirección',
      'Teléfono',
      'Ruta',
      'L',
      'M',
      'Mi',
      'J',
      'V',
      'S',
      'Última Venta',
      'Días Sin Venta',
      'Pedidos 200d',
      'Ventas 200d ($)',
      'Ticket Promedio ($)',
    ];
    const esc = (v: any) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const rows = filteredClients.map((c) => [
      c.id,
      esc(c.name),
      esc(c.statusLabel),
      esc(c.salesStatusLabel),
      esc(c.isDisabledZone ? `SÍ (${c.disabledZoneMatch || c.city})` : 'NO'),
      esc(c.city),
      esc(c.address),
      esc(c.phone),
      esc(c.routeName),
      c.scheduledDays.includes('Lunes') ? '✓' : '',
      c.scheduledDays.includes('Martes') ? '✓' : '',
      c.scheduledDays.includes('Miércoles') ? '✓' : '',
      c.scheduledDays.includes('Jueves') ? '✓' : '',
      c.scheduledDays.includes('Viernes') ? '✓' : '',
      c.scheduledDays.includes('Sábado') ? '✓' : '',
      esc(c.lastSaleDate || 'Sin compras'),
      c.daysSinceLastSale ?? 'N/A',
      c.ordersCount200d,
      c.salesVolume200d.toFixed(2),
      c.avgTicket200d.toFixed(2),
    ]);
    const csv = '\uFEFF' + [headers.map(esc).join(','), ...rows.map((r) => r.join(','))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `analisis_clientes_200d_${data.windowEndDate}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  if (loading && !data) {
    return (
      <div className="bg-white rounded-3xl border border-slate-200 p-10 text-center shadow-sm">
        <RefreshCw className="w-8 h-8 text-indigo-600 animate-spin mx-auto mb-3" />
        <p className="text-sm font-bold text-slate-700">
          Calculando Análisis de Clientes (últimos 200 días + Zonas Apagadas)...
        </p>
        <p className="text-xs text-slate-500 mt-1">Consultando historial de ventas POS en Odoo ERP.</p>
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="bg-rose-50 rounded-3xl border border-rose-200 p-8 text-center">
        <AlertCircle className="w-8 h-8 text-rose-600 mx-auto mb-2" />
        <p className="text-sm font-bold text-rose-900">{error}</p>
        <button
          onClick={loadAnalysis}
          className="mt-4 px-4 py-2 bg-rose-600 text-white rounded-xl text-xs font-bold hover:bg-rose-700"
        >
          Reintentar
        </button>
      </div>
    );
  }

  if (!data) return null;

  const s = data.summary;

  return (
    <div className="space-y-5">
      {/* Encabezado ejecutivo y programación automática */}
      <div className="bg-gradient-to-br from-slate-900 via-indigo-950 to-slate-900 text-white rounded-3xl p-5 sm:p-6 shadow-md">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2 mb-1.5">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-black bg-indigo-500/30 text-indigo-100 border border-indigo-400/40">
                <Activity className="w-3.5 h-3.5" /> Ventana: {data.windowDays} días
              </span>
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold bg-emerald-500/20 text-emerald-200 border border-emerald-400/30">
                <CalendarClock className="w-3.5 h-3.5" /> Auto: {data.scheduleLabel}
              </span>
              {data.disabledZones.length > 0 && (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold bg-purple-500/25 text-purple-200 border border-purple-400/40">
                  <PowerOff className="w-3.5 h-3.5" /> Zonas apagadas: {data.disabledZones.join(', ')}
                </span>
              )}
            </div>
            <h3 className="text-xl font-black tracking-tight">
              Análisis de Cartera de Clientes ({data.windowDays} días)
            </h3>
            <p className="text-xs text-slate-300 mt-1">
              Periodo analizado: <strong className="text-white">{data.windowStartDate}</strong> al{' '}
              <strong className="text-white">{data.windowEndDate}</strong> · Último corte:{' '}
              <strong className="text-white">{data.generatedAtMx}</strong> · Próxima ejecución automática:{' '}
              <strong className="text-emerald-300">{data.nextScheduledRunMx}</strong>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <a
              href={data.sheetUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-3 py-2 bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-100 border border-emerald-400/40 rounded-xl text-xs font-bold transition-all"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              <span>Ver en Sheets</span>
              <ExternalLink className="w-3 h-3" />
            </a>

            <a
              href="/api/clients/analysis/pdf"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-3 py-2 bg-rose-500/20 hover:bg-rose-500/30 text-rose-100 border border-rose-400/40 rounded-xl text-xs font-bold transition-all"
              title="Descargar formato imprimible Carta con corte a 200 días y Zonas Apagadas"
            >
              <FileText className="w-3.5 h-3.5" />
              <span>PDF (Carta)</span>
            </a>

            <button
              onClick={handleExportCsv}
              className="inline-flex items-center gap-1.5 px-3 py-2 bg-white/10 hover:bg-white/20 text-white border border-white/20 rounded-xl text-xs font-bold transition-all"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Exportar CSV</span>
            </button>

            {isGerenciaOrAdmin && (
              <button
                onClick={handleRefresh}
                disabled={refreshing}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-indigo-500 hover:bg-indigo-400 text-white rounded-xl text-xs font-black transition-all shadow-sm disabled:opacity-60"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                <span>{refreshing ? 'Actualizando...' : 'Actualizar Ahora'}</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {statusMessage && (
        <div className="p-3.5 bg-emerald-50 border border-emerald-200 text-emerald-900 rounded-2xl text-xs font-bold flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
          <span>{statusMessage}</span>
        </div>
      )}

      {error && (
        <div className="p-3.5 bg-rose-50 border border-rose-200 text-rose-900 rounded-2xl text-xs font-bold flex items-center gap-2">
          <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* 6 Tarjetas KPI interactivas por categoría */}
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
        {[
          {
            key: 'activo' as ClientHealthStatusKey,
            title: 'Activos',
            sub: '0 - 14 días',
            count: s.byStatus.activo,
            icon: CheckCircle2,
            bg: 'bg-emerald-50 border-emerald-200 hover:border-emerald-400',
            activeRing: 'ring-2 ring-emerald-500 bg-emerald-100/70',
            text: 'text-emerald-800',
            num: 'text-emerald-900',
          },
          {
            key: 'en_riesgo' as ClientHealthStatusKey,
            title: 'En Riesgo',
            sub: '15 - 29 días',
            count: s.byStatus.en_riesgo,
            icon: Clock,
            bg: 'bg-amber-50 border-amber-200 hover:border-amber-400',
            activeRing: 'ring-2 ring-amber-500 bg-amber-100/70',
            text: 'text-amber-800',
            num: 'text-amber-900',
          },
          {
            key: 'critico' as ClientHealthStatusKey,
            title: 'Críticos',
            sub: '30 - 59 días',
            count: s.byStatus.critico,
            icon: AlertTriangle,
            bg: 'bg-rose-50 border-rose-200 hover:border-rose-400',
            activeRing: 'ring-2 ring-rose-500 bg-rose-100/70',
            text: 'text-rose-800',
            num: 'text-rose-900',
          },
          {
            key: 'dormido' as ClientHealthStatusKey,
            title: 'Dormidos',
            sub: '60 - 200 días',
            count: s.byStatus.dormido,
            icon: Moon,
            bg: 'bg-slate-100 border-slate-300 hover:border-slate-500',
            activeRing: 'ring-2 ring-slate-600 bg-slate-200/70',
            text: 'text-slate-700',
            num: 'text-slate-900',
          },
          {
            key: 'sin_venta' as ClientHealthStatusKey,
            title: 'Sin Venta',
            sub: '>200d o nunca',
            count: s.byStatus.sin_venta,
            icon: MapPinOff,
            bg: 'bg-zinc-50 border-zinc-300 hover:border-zinc-500',
            activeRing: 'ring-2 ring-zinc-600 bg-zinc-200/70',
            text: 'text-zinc-700',
            num: 'text-zinc-900',
          },
          {
            key: 'zona_apagada' as ClientHealthStatusKey,
            title: 'Zona Apagada',
            sub: data.disabledZones.length > 0 ? data.disabledZones.join(', ') : 'Sin zonas apagadas',
            count: s.byStatus.zona_apagada,
            icon: PowerOff,
            bg: 'bg-purple-50 border-purple-200 hover:border-purple-400',
            activeRing: 'ring-2 ring-purple-600 bg-purple-100/80',
            text: 'text-purple-800',
            num: 'text-purple-950',
          },
        ].map((card) => {
          const Icon = card.icon;
          const isSelected = categoryFilter === card.key;
          const pct = s.totalClients > 0 ? Math.round((card.count / s.totalClients) * 100) : 0;
          return (
            <button
              key={card.key}
              type="button"
              onClick={() => setCategoryFilter(isSelected ? 'all' : card.key)}
              className={`text-left p-4 rounded-2xl border transition-all shadow-sm ${card.bg} ${
                isSelected ? card.activeRing : ''
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className={`text-xs font-black uppercase tracking-wider ${card.text}`}>{card.title}</span>
                <Icon className={`w-4 h-4 shrink-0 ${card.text}`} />
              </div>
              <div className="flex items-baseline gap-2 mt-2">
                <span className={`text-2xl font-black ${card.num}`}>{card.count}</span>
                <span className={`text-xs font-bold opacity-75 ${card.text}`}>{pct}%</span>
              </div>
              <p className={`text-[11px] font-medium mt-1 truncate ${card.text}`} title={card.sub}>
                {card.sub}
              </p>
            </button>
          );
        })}
      </div>

      {/* Desglose por Ruta y Desglose de Zonas Apagadas */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-white rounded-3xl border border-slate-200 p-5 shadow-sm">
          <h4 className="text-sm font-black text-slate-800 mb-3 flex items-center gap-2">
            <TrendingUp className="w-4 h-4 text-indigo-600" />
            Distribución por Ruta (Ventana 200 días)
          </h4>
          <div className="overflow-x-auto">
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="border-b border-slate-100 text-slate-500">
                  <th className="py-2 text-left font-bold">Ruta</th>
                  <th className="py-2 text-center font-bold text-emerald-700">Act.</th>
                  <th className="py-2 text-center font-bold text-amber-700">Riesg.</th>
                  <th className="py-2 text-center font-bold text-rose-700">Crít.</th>
                  <th className="py-2 text-center font-bold text-slate-600">Dorm.</th>
                  <th className="py-2 text-center font-bold text-zinc-600">S/V</th>
                  <th className="py-2 text-center font-bold text-purple-700">Apag.</th>
                  <th className="py-2 text-right font-bold">Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {s.byRoute.map((r) => (
                  <tr
                    key={r.routeName}
                    onClick={() => setRouteFilter(routeFilter === r.routeName ? 'all' : r.routeName)}
                    className={`cursor-pointer hover:bg-slate-50 ${
                      routeFilter === r.routeName ? 'bg-indigo-50/70' : ''
                    }`}
                  >
                    <td className="py-2 font-bold text-slate-800">{r.routeName}</td>
                    <td className="py-2 text-center font-semibold text-emerald-700">{r.activo}</td>
                    <td className="py-2 text-center font-semibold text-amber-700">{r.en_riesgo}</td>
                    <td className="py-2 text-center font-semibold text-rose-700">{r.critico}</td>
                    <td className="py-2 text-center font-semibold text-slate-700">{r.dormido}</td>
                    <td className="py-2 text-center font-semibold text-zinc-600">{r.sin_venta}</td>
                    <td className="py-2 text-center font-semibold text-purple-700">{r.zona_apagada}</td>
                    <td className="py-2 text-right font-black text-slate-900">{r.total}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="bg-white rounded-3xl border border-purple-200/80 p-5 shadow-sm">
          <h4 className="text-sm font-black text-purple-900 mb-3 flex items-center gap-2">
            <PowerOff className="w-4 h-4 text-purple-600" />
            Detalle de Zonas Apagadas ({s.disabledZoneClients} clientes)
          </h4>
          {s.disabledZonesBreakdown.length === 0 ? (
            <p className="text-xs text-slate-500 py-6 text-center">
              No hay clientes asignados a zonas apagadas actualmente.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="border-b border-purple-100 text-slate-500">
                    <th className="py-2 text-left font-bold">Zona Apagada</th>
                    <th className="py-2 text-center font-bold text-emerald-700">Act.</th>
                    <th className="py-2 text-center font-bold text-amber-700">Riesg.</th>
                    <th className="py-2 text-center font-bold text-rose-700">Crít.</th>
                    <th className="py-2 text-center font-bold text-slate-600">Dorm.</th>
                    <th className="py-2 text-center font-bold text-zinc-600">S/V</th>
                    <th className="py-2 text-right font-bold">Ventas 200d</th>
                    <th className="py-2 text-right font-bold">Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-purple-50">
                  {s.disabledZonesBreakdown.map((dz) => (
                    <tr
                      key={dz.zone}
                      onClick={() => {
                        setCategoryFilter('zona_apagada');
                        setZoneFilter(zoneFilter === dz.zone ? 'all' : dz.zone);
                      }}
                      className="cursor-pointer hover:bg-purple-50/70"
                    >
                      <td className="py-2 font-bold text-purple-900">{dz.zone}</td>
                      <td className="py-2 text-center font-semibold text-emerald-700">{dz.activo}</td>
                      <td className="py-2 text-center font-semibold text-amber-700">{dz.en_riesgo}</td>
                      <td className="py-2 text-center font-semibold text-rose-700">{dz.critico}</td>
                      <td className="py-2 text-center font-semibold text-slate-700">{dz.dormido}</td>
                      <td className="py-2 text-center font-semibold text-zinc-600">{dz.sin_venta}</td>
                      <td className="py-2 text-right font-bold text-slate-700">
                        ${Math.round(dz.salesVolume200d).toLocaleString()}
                      </td>
                      <td className="py-2 text-right font-black text-purple-900">{dz.total}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="text-[11px] text-purple-700/80 mt-2.5">
                Los clientes en zonas apagadas se separan en su propia categoría para no distorsionar los indicadores de rutas activas, conservando su estatus real de compras.
              </p>
            </div>
          )}
        </div>
      </div>

      {/* Tabla principal de clientes analizados */}
      <div className="bg-white rounded-3xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="p-4 sm:p-5 border-b border-slate-100 bg-slate-50 flex flex-col lg:flex-row gap-3 justify-between">
          <div className="relative flex-1 max-w-md">
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              placeholder="Buscar cliente, dirección, ciudad, ruta..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="pl-9 pr-4 py-2 bg-white border border-slate-200 rounded-xl text-sm w-full outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value as any)}
              className="bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs font-bold text-slate-700 outline-none focus:ring-2 focus:ring-indigo-500"
            >
              <option value="all">Todas las categorías ({s.totalClients})</option>
              <option value="activo">🟢 Activos 0-14d ({s.byStatus.activo})</option>
              <option value="en_riesgo">🟡 En Riesgo 15-29d ({s.byStatus.en_riesgo})</option>
              <option value="critico">🔴 Críticos 30-59d ({s.byStatus.critico})</option>
              <option value="dormido">⚫ Dormidos 60-200d ({s.byStatus.dormido})</option>
              <option value="sin_venta">⚪ Sin Venta 200d ({s.byStatus.sin_venta})</option>
              <option value="zona_apagada">🟣 Zona Apagada ({s.byStatus.zona_apagada})</option>
            </select>

            <select
              value={zoneFilter}
              onChange={(e) => setZoneFilter(e.target.value)}
              className="bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs font-bold text-slate-700 outline-none focus:ring-2 focus:ring-indigo-500"
            >
              <option value="all">Todas las zonas</option>
              {uniqueZones.map((z) => (
                <option key={z.zone} value={z.zone}>
                  {z.isDisabledZone ? `🟣 ${z.zone} (Apagada)` : z.zone} ({z.total})
                </option>
              ))}
            </select>

            <select
              value={routeFilter}
              onChange={(e) => setRouteFilter(e.target.value)}
              className="bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs font-bold text-slate-700 outline-none focus:ring-2 focus:ring-indigo-500"
            >
              <option value="all">Todas las rutas</option>
              {uniqueRoutes.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>

            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as any)}
              className="bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs font-bold text-slate-700 outline-none focus:ring-2 focus:ring-indigo-500"
            >
              <option value="urgency">Orden: Urgencia / Días</option>
              <option value="sales_desc">Mayor Venta (200d)</option>
              <option value="orders_desc">Más Pedidos (200d)</option>
              <option value="name">Nombre A-Z</option>
            </select>
          </div>
        </div>

        <div className="px-5 py-2.5 bg-slate-50/70 border-b border-slate-100 flex items-center justify-between text-xs text-slate-600">
          <span>
            Mostrando <strong>{filteredClients.length}</strong> de <strong>{s.totalClients}</strong> clientes
          </span>
          {(categoryFilter !== 'all' || zoneFilter !== 'all' || routeFilter !== 'all' || search) && (
            <button
              onClick={() => {
                setCategoryFilter('all');
                setZoneFilter('all');
                setRouteFilter('all');
                setSearch('');
              }}
              className="text-indigo-600 hover:text-indigo-800 font-bold"
            >
              Limpiar filtros
            </button>
          )}
        </div>

        <div className="overflow-x-auto max-h-[600px]">
          <table className="w-full text-left border-collapse">
            <thead className="sticky top-0 z-10 bg-slate-50 border-b border-slate-200">
              <tr className="text-[11px] font-black text-slate-500 uppercase tracking-wider">
                <th className="px-4 py-3">Cliente y Dirección</th>
                <th className="px-4 py-3">Zona / Ciudad</th>
                <th className="px-4 py-3">Ruta y Días</th>
                <th className="px-4 py-3">Última Venta</th>
                <th className="px-4 py-3 text-right">Ventas 200d</th>
                <th className="px-4 py-3">Categoría (200d)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {filteredClients.map((c) => (
                <tr
                  key={c.id}
                  onClick={() => onSelectClientId?.(c.id)}
                  className="hover:bg-slate-50 transition-colors cursor-pointer"
                >
                  <td className="px-4 py-3 max-w-xs">
                    <p className="font-bold text-slate-900 truncate">{c.name}</p>
                    <p className="text-[11px] text-slate-500 truncate">{c.address}</p>
                  </td>
                  <td className="px-4 py-3 whitespace-nowrap">
                    <span
                      className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${
                        c.isDisabledZone
                          ? 'bg-purple-50 text-purple-800 border-purple-200'
                          : 'bg-slate-100 text-slate-700 border-slate-200'
                      }`}
                    >
                      {c.isDisabledZone && <PowerOff className="w-3 h-3" />}
                      {c.isDisabledZone ? c.disabledZoneMatch || c.city : c.city}
                    </span>
                  </td>
                  <td className="px-4 py-3 whitespace-nowrap">
                    <p className="font-bold text-slate-700">{c.routeName}</p>
                    <div className="flex items-center gap-1 mt-1">
                      {DAY_PILLS.map((dp) => {
                        const active = c.scheduledDays.includes(dp.key);
                        return (
                          <span
                            key={dp.key}
                            className={`w-5 h-5 inline-flex items-center justify-center rounded text-[10px] font-black ${
                              active
                                ? 'bg-indigo-600 text-white'
                                : 'bg-slate-100 text-slate-300'
                            }`}
                            title={dp.key}
                          >
                            {dp.short}
                          </span>
                        );
                      })}
                    </div>
                  </td>
                  <td className="px-4 py-3 whitespace-nowrap">
                    {c.lastSaleDate ? (
                      <div>
                        <p className="font-bold text-slate-800">{c.lastSaleDate}</p>
                        <p className="text-[11px] text-slate-500">hace {c.daysSinceLastSale} días</p>
                      </div>
                    ) : (
                      <span className="text-slate-400 font-semibold">Sin compras</span>
                    )}
                  </td>
                  <td className="px-4 py-3 whitespace-nowrap text-right">
                    <p className="font-black text-slate-800">
                      ${Math.round(c.salesVolume200d).toLocaleString()}
                    </p>
                    <p className="text-[11px] text-slate-500">{c.ordersCount200d} pedidos</p>
                  </td>
                  <td className="px-4 py-3 whitespace-nowrap">
                    <div className="flex flex-col gap-1 items-start">
                      <span
                        className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-black border ${getStatusBadgeClasses(
                          c.statusKey
                        )}`}
                      >
                        {c.statusLabel}
                      </span>
                      {c.isDisabledZone && (
                        <span className="text-[10px] font-semibold text-slate-500">
                          Ventas: {c.salesStatusLabel}
                        </span>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
              {filteredClients.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-6 py-10 text-center text-slate-500">
                    No se encontraron clientes con los filtros seleccionados.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
