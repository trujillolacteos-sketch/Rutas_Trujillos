import React, { useState, useMemo, useEffect } from 'react';
import { apiFetch } from '../lib/api';
import { AppState, ClientData, PlannedVisit } from '../types';
import {
  Headphones,
  Search,
  MapPin,
  Navigation,
  Plus,
  CheckCircle2,
  AlertTriangle,
  Package,
  Truck,
  Calendar,
  Trash2,
  RefreshCw,
  ArrowRightLeft,
  Phone,
  MessageSquare,
  ShoppingBag,
  Store,
  FileText,
  Sparkles,
  UserPlus,
  X,
  RotateCcw,
  Clock,
  ExternalLink,
  Copy,
  Check,
  MapPinned
} from 'lucide-react';

interface RouteSuggestion {
  routeId: number;
  routeName: string;
  recommended: boolean;
  tier: 'en_paso' | 'muy_cerca' | 'misma_zona' | 'desvio' | 'sin_gps';
  tierLabel: string;
  distanceMeters: number | null;
  polylineDistanceMeters: number | null;
  nearestPendingStopMeters: number | null;
  nearestPendingStopName: string | null;
  nearestAnyStopMeters: number | null;
  nearestAnyStopName: string | null;
  liveGpsMeters: number | null;
  sameCity: boolean;
  totalStops: number;
  pendingStops: number;
  extraStops: number;
  reason: string;
  score: number;
}

const DAYS = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];

const ORDER_METHOD_OPTIONS = [
  { id: 'whatsapp', label: 'WhatsApp', icon: MessageSquare, color: 'emerald' },
  { id: 'telefono', label: 'Teléfono', icon: Phone, color: 'blue' },
  { id: 'odoo', label: 'Odoo / Portal', icon: ShoppingBag, color: 'indigo' },
  { id: 'presencial', label: 'Presencial / Tienda', icon: Store, color: 'amber' },
  { id: 'rutero', label: 'Directo con Rutero', icon: Truck, color: 'sky' },
  { id: 'otro', label: 'Otro método', icon: FileText, color: 'slate' },
] as const;

const ORDER_METHOD_LABEL: Record<string, string> = {
  whatsapp: 'WhatsApp',
  telefono: 'Teléfono',
  odoo: 'Odoo / Portal',
  presencial: 'Presencial',
  rutero: 'Directo con Rutero',
  otro: 'Otro',
};

const getCurrentDayName = () => {
  const daysMap = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
  const currentDay = new Date().getDay();
  return currentDay === 0 ? 'Lunes' : daysMap[currentDay];
};

function formatDistance(meters: number | null): string {
  if (meters === null || meters === undefined || !Number.isFinite(meters)) return 'Sin GPS';
  if (meters < 1000) return `${Math.round(meters)} m`;
  return `${(meters / 1000).toFixed(1)} km`;
}

export default function CustomerServiceView({
  state,
  setState,
  role,
  user,
  onGoToPlanner
}: {
  state: AppState;
  setState: React.Dispatch<React.SetStateAction<AppState>>;
  role: string;
  user?: { username: string; role: string } | null;
  onGoToPlanner?: () => void;
}) {
  const isSupervisorOrManagement =
    role === 'admin' ||
    role === 'gerencia' ||
    role === 'supervisor' ||
    role === 'supervisor_rutas' ||
    user?.role === 'admin' ||
    user?.role === 'gerencia' ||
    user?.role === 'supervisor' ||
    user?.role === 'supervisor_rutas';

  const isOperator = role === 'operator' || user?.role === 'operator';

  const activeRoutes = useMemo(
    () => (state.routes || []).filter((r) => r.isAuthorized !== false && r.isDelivery !== false),
    [state.routes]
  );

  const operatorRoute = useMemo(() => {
    if (!isOperator || !user?.username) return null;
    return activeRoutes.find(
      (r) => r.name.trim().toLowerCase() === user.username.trim().toLowerCase()
    ) || null;
  }, [isOperator, user?.username, activeRoutes]);

  const [subTab, setSubTab] = useState<'agregar' | 'activas' | 'sobre_pedido' | 'por_registrar'>('agregar');
  const [unregFilter, setUnregFilter] = useState<'PENDIENTE' | 'ALL'>('PENDIENTE');
  const [copiedReportId, setCopiedReportId] = useState<string | null>(null);
  const [updatingReportId, setUpdatingReportId] = useState<string | null>(null);

  // Estado para Agregar Visita Extra
  const [selectedDay, setSelectedDay] = useState<string>(getCurrentDayName());
  const [clientSearch, setClientSearch] = useState<string>('');
  const [clientQuickFilter, setClientQuickFilter] = useState<'all' | 'on_demand' | 'without_visit'>('all');
  const [selectedClientId, setSelectedClientId] = useState<number | null>(null);
  const [orderMethod, setOrderMethod] = useState<string>(isOperator ? 'rutero' : 'whatsapp');
  const [extraNotes, setExtraNotes] = useState<string>('');
  const [replaceOtherRoutePending, setReplaceOtherRoutePending] = useState<boolean>(false);

  const [loadingSuggest, setLoadingSuggest] = useState<boolean>(false);
  const [suggestions, setSuggestions] = useState<RouteSuggestion[]>([]);
  const [existingTodayVisits, setExistingTodayVisits] = useState<PlannedVisit[]>([]);
  const [selectedRouteId, setSelectedRouteId] = useState<number | null>(null);
  const [submittingExtra, setSubmittingExtra] = useState<boolean>(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Estado para Tablero de Visitas Extras Activas
  const [filterExtraDay, setFilterExtraDay] = useState<string>(getCurrentDayName());
  const [filterExtraRoute, setFilterExtraRoute] = useState<string>('all');
  const [filterExtraStatus, setFilterExtraStatus] = useState<'all' | 'PENDIENTE' | 'ATENDIDAS'>('all');
  const [reassigningVisitId, setReassigningVisitId] = useState<string | null>(null);
  const [reassignRouteId, setReassignRouteId] = useState<number | null>(null);
  const [reassignDay, setReassignDay] = useState<string>(getCurrentDayName());
  const [actionBusyId, setActionBusyId] = useState<string | null>(null);

  // Estado para Gestión de Clientes Sobre Pedido (Supervisor/Gerencia/Admin)
  const [onDemandSearch, setOnDemandSearch] = useState<string>('');
  const [addOnDemandQuery, setAddOnDemandQuery] = useState<string>('');
  const [togglingOnDemandId, setTogglingOnDemandId] = useState<number | null>(null);

  const authHeaders = useMemo(
    () => ({
      'Content-Type': 'application/json',
      'X-Username': user?.username || '',
      'X-User-Role': role || user?.role || '',
    }),
    [user?.username, role, user?.role]
  );

  const isClientOnDemand = (c: ClientData): boolean =>
    Boolean(state.clientOverrides?.[c.id]?.onDemand ?? c.onDemand);

  const onDemandClients = useMemo(
    () => (state.clients || []).filter((c) => isClientOnDemand(c)).sort((a, b) => a.name.localeCompare(b.name)),
    [state.clients, state.clientOverrides]
  );

  const allUnregisteredReports = useMemo(
    () =>
      [...(state.unregisteredClientReports || [])].sort((a, b) =>
        (b.reportedAt || '').localeCompare(a.reportedAt || '')
      ),
    [state.unregisteredClientReports]
  );

  const pendingUnregisteredReports = useMemo(
    () => allUnregisteredReports.filter((r) => r.status === 'PENDIENTE'),
    [allUnregisteredReports]
  );

  const visibleUnregisteredReports = useMemo(
    () =>
      unregFilter === 'PENDIENTE'
        ? pendingUnregisteredReports
        : allUnregisteredReports,
    [unregFilter, pendingUnregisteredReports, allUnregisteredReports]
  );

  const handleUpdateUnregisteredStatus = async (
    reportId: string,
    status: 'PENDIENTE' | 'REGISTRADO_ODOO' | 'DESCARTADO'
  ) => {
    if (!isSupervisorOrManagement) return;
    setUpdatingReportId(reportId);
    try {
      const res = await apiFetch(
        `/api/customer-service/unregistered-reports/${encodeURIComponent(reportId)}`,
        {
          method: 'PATCH',
          headers: authHeaders,
          body: JSON.stringify({ status }),
        }
      );
      const data = await res.json();
      if (res.ok && data.success) {
        setState((prev) => ({
          ...prev,
          unregisteredClientReports: Array.isArray(data.unregisteredClientReports)
            ? data.unregisteredClientReports
            : prev.unregisteredClientReports,
          stateVersion: data.stateVersion || prev.stateVersion,
        }));
      } else {
        alert(data?.error || 'No se pudo actualizar el reporte.');
      }
    } catch (err: any) {
      alert(err?.message || 'Error de conexión.');
    } finally {
      setUpdatingReportId(null);
    }
  };

  const handleCopyCoords = (reportId: string, lat: number, lng: number) => {
    const text = `${lat}, ${lng}`;
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedReportId(reportId);
    setTimeout(() => setCopiedReportId((curr) => (curr === reportId ? null : curr)), 2000);
  };

  const regularClientsForOnDemandAdd = useMemo(() => {
    const q = addOnDemandQuery.trim().toLowerCase();
    if (!q) return [];
    return (state.clients || [])
      .filter((c) => !isClientOnDemand(c))
      .filter(
        (c) =>
          c.name.toLowerCase().includes(q) ||
          (c.city || '').toLowerCase().includes(q) ||
          (c.street || '').toLowerCase().includes(q)
      )
      .slice(0, 12);
  }, [state.clients, state.clientOverrides, addOnDemandQuery]);

  const filteredOnDemandList = useMemo(() => {
    const q = onDemandSearch.trim().toLowerCase();
    if (!q) return onDemandClients;
    return onDemandClients.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        (c.city || '').toLowerCase().includes(q) ||
        (c.street || '').toLowerCase().includes(q)
    );
  }, [onDemandClients, onDemandSearch]);

  const scheduledTodayClientIds = useMemo(() => {
    const set = new Set<number>();
    (state.visits || []).forEach((v) => {
      if (v.day === selectedDay) set.add(v.clientId);
    });
    return set;
  }, [state.visits, selectedDay]);

  const filteredClientsForPicker = useMemo(() => {
    const q = clientSearch.trim().toLowerCase();
    let list = state.clients || [];
    if (clientQuickFilter === 'on_demand') {
      list = list.filter((c) => isClientOnDemand(c));
    } else if (clientQuickFilter === 'without_visit') {
      list = list.filter((c) => !scheduledTodayClientIds.has(c.id));
    }
    if (q) {
      list = list.filter(
        (c) =>
          c.name.toLowerCase().includes(q) ||
          (c.city || '').toLowerCase().includes(q) ||
          (c.street || '').toLowerCase().includes(q)
      );
    }
    // Priorizar clientes sobre pedido y coincidencias exactas primero
    return [...list]
      .sort((a, b) => {
        const aOd = isClientOnDemand(a) ? 1 : 0;
        const bOd = isClientOnDemand(b) ? 1 : 0;
        if (aOd !== bOd && clientQuickFilter !== 'on_demand') return bOd - aOd;
        return (b.salesVolume || 0) - (a.salesVolume || 0);
      })
      .slice(0, 40);
  }, [state.clients, state.clientOverrides, clientSearch, clientQuickFilter, scheduledTodayClientIds]);

  const selectedClient = useMemo(
    () => (state.clients || []).find((c) => c.id === selectedClientId) || null,
    [state.clients, selectedClientId]
  );

  // Consultar ruta más cercana / de paso al cambiar cliente o día
  useEffect(() => {
    if (!selectedClientId || !selectedDay) {
      setSuggestions([]);
      setExistingTodayVisits([]);
      setSelectedRouteId(null);
      return;
    }

    let cancelled = false;
    setLoadingSuggest(true);
    setReplaceOtherRoutePending(false);

    apiFetch(
      `/api/customer-service/suggest-route?clientId=${selectedClientId}&day=${encodeURIComponent(selectedDay)}`,
      { headers: authHeaders }
    )
      .then((r) => r.json())
      .then((data) => {
        if (cancelled) return;
        if (data?.success && Array.isArray(data.suggestions)) {
          setSuggestions(data.suggestions);
          setExistingTodayVisits(Array.isArray(data.existingVisitsToday) ? data.existingVisitsToday : []);
          // Preseleccionar la ruta recomendada (la más cercana / de paso)
          const best = data.suggestions.find((s: RouteSuggestion) => s.recommended) || data.suggestions[0];
          setSelectedRouteId(best ? best.routeId : null);
        } else {
          setSuggestions([]);
          setExistingTodayVisits([]);
          setSelectedRouteId(activeRoutes[0]?.id || null);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setSuggestions([]);
          setSelectedRouteId(activeRoutes[0]?.id || null);
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingSuggest(false);
      });

    return () => {
      cancelled = true;
    };
  }, [selectedClientId, selectedDay]);

  const allExtraVisits = useMemo(() => {
    return (state.visits || [])
      .filter((v) => v.isExtra === true)
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  }, [state.visits]);

  const scopedExtraVisits = useMemo(() => {
    if (isOperator && operatorRoute) {
      const uname = (user?.username || '').trim().toLowerCase();
      return allExtraVisits.filter(
        (v) =>
          v.routeId === operatorRoute.id ||
          (v.addedBy && v.addedBy.trim().toLowerCase() === uname)
      );
    }
    return allExtraVisits;
  }, [allExtraVisits, isOperator, operatorRoute, user?.username]);

  const todayDay = getCurrentDayName();
  const extraTodayAll = useMemo(
    () => scopedExtraVisits.filter((v) => v.day === todayDay),
    [scopedExtraVisits, todayDay]
  );
  const extraTodayPending = useMemo(
    () => extraTodayAll.filter((v) => v.status === 'PENDIENTE'),
    [extraTodayAll]
  );

  const visibleExtraVisits = useMemo(() => {
    let list = scopedExtraVisits;
    if (filterExtraDay !== 'all') {
      list = list.filter((v) => v.day === filterExtraDay);
    }
    if (filterExtraRoute !== 'all') {
      list = list.filter((v) => String(v.routeId) === filterExtraRoute);
    }
    if (filterExtraStatus === 'PENDIENTE') {
      list = list.filter((v) => v.status === 'PENDIENTE');
    } else if (filterExtraStatus === 'ATENDIDAS') {
      list = list.filter((v) => v.status !== 'PENDIENTE');
    }
    return list;
  }, [scopedExtraVisits, filterExtraDay, filterExtraRoute, filterExtraStatus]);

  const handleAddExtraVisit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedClient || !selectedRouteId) return;
    setSubmittingExtra(true);
    setFeedback(null);
    try {
      const res = await apiFetch('/api/customer-service/extra-visits', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          clientId: selectedClient.id,
          routeId: selectedRouteId,
          day: selectedDay,
          orderMethod,
          extraNotes: extraNotes.trim(),
          replaceOtherRoutePending,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setFeedback({ type: 'error', text: data?.error || 'No se pudo agregar la visita extra.' });
        return;
      }
      if (Array.isArray(data.visits)) {
        setState((prev) => ({
          ...prev,
          visits: data.visits,
          stateVersion: data.stateVersion || prev.stateVersion,
        }));
      }
      setFeedback({
        type: 'success',
        text: data.message || `Visita extra agregada correctamente para ${selectedClient.name}.`,
      });
      setExtraNotes('');
      setReplaceOtherRoutePending(false);
      // Refrescar sugerencias para que refleje la nueva parada
      setFilterExtraDay(selectedDay);
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Error de conexión al guardar visita extra.' });
    } finally {
      setSubmittingExtra(false);
    }
  };

  const handleCancelExtraVisit = async (visit: PlannedVisit) => {
    if (!window.confirm(`¿Cancelar la visita extra de "${visit.clientName}" en ${visit.routeName} (${visit.day})?`)) {
      return;
    }
    setActionBusyId(visit.id);
    try {
      const res = await apiFetch(`/api/customer-service/extra-visits/${encodeURIComponent(visit.id)}`, {
        method: 'DELETE',
        headers: authHeaders,
      });
      const data = await res.json();
      if (res.ok && data.success) {
        if (Array.isArray(data.visits)) {
          setState((prev) => ({
            ...prev,
            visits: data.visits,
            stateVersion: data.stateVersion || prev.stateVersion,
          }));
        }
      } else {
        alert(data?.error || 'No se pudo cancelar la visita extra.');
      }
    } catch (err: any) {
      alert(err?.message || 'Error de conexión.');
    } finally {
      setActionBusyId(null);
    }
  };

  const handleSaveReassign = async (visitId: string) => {
    if (!reassignRouteId) return;
    setActionBusyId(visitId);
    try {
      const res = await apiFetch(`/api/customer-service/extra-visits/${encodeURIComponent(visitId)}`, {
        method: 'PATCH',
        headers: authHeaders,
        body: JSON.stringify({
          routeId: reassignRouteId,
          day: reassignDay,
        }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        if (Array.isArray(data.visits)) {
          setState((prev) => ({
            ...prev,
            visits: data.visits,
            stateVersion: data.stateVersion || prev.stateVersion,
          }));
        }
        setReassigningVisitId(null);
      } else {
        alert(data?.error || 'No se pudo reasignar la visita.');
      }
    } catch (err: any) {
      alert(err?.message || 'Error de conexión.');
    } finally {
      setActionBusyId(null);
    }
  };

  const handleToggleOnDemand = async (client: ClientData, makeOnDemand: boolean) => {
    if (!isSupervisorOrManagement) return;
    setTogglingOnDemandId(client.id);
    setFeedback(null);
    try {
      const res = await apiFetch(`/api/customer-service/on-demand/${client.id}`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ onDemand: makeOnDemand }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        alert(data?.error || 'No se pudo actualizar el cliente.');
        return;
      }
      setState((prev) => ({
        ...prev,
        clients: Array.isArray(data.clients) ? data.clients : prev.clients,
        clientOverrides: data.clientOverrides || prev.clientOverrides,
        visits: Array.isArray(data.visits) ? data.visits : prev.visits,
        stateVersion: data.stateVersion || prev.stateVersion,
      }));
      setFeedback({ type: 'success', text: data.message });
      if (makeOnDemand) {
        setAddOnDemandQuery('');
      }
    } catch (err: any) {
      alert(err?.message || 'Error de conexión.');
    } finally {
      setTogglingOnDemandId(null);
    }
  };

  const tierBadgeStyle = (tier: RouteSuggestion['tier']) => {
    switch (tier) {
      case 'en_paso':
        return 'bg-emerald-100 text-emerald-800 border-emerald-200';
      case 'muy_cerca':
        return 'bg-blue-100 text-blue-800 border-blue-200';
      case 'misma_zona':
        return 'bg-amber-100 text-amber-800 border-amber-200';
      default:
        return 'bg-slate-100 text-slate-600 border-slate-200';
    }
  };

  const otherRouteExistingToday = useMemo(
    () => existingTodayVisits.filter((v) => v.routeId !== selectedRouteId && v.status === 'PENDIENTE'),
    [existingTodayVisits, selectedRouteId]
  );

  return (
    <div className="space-y-6">
      {/* Header */}
      <header className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold text-slate-900 tracking-tight flex items-center gap-2.5">
            <span className="p-2 bg-blue-600 text-white rounded-2xl shadow-sm">
              <Headphones className="w-5 h-5" />
            </span>
            <span>Atención a Clientes</span>
          </h2>
          <p className="text-slate-500 text-sm mt-1">
            {isSupervisorOrManagement
              ? 'Agrega visitas extras a la ruta que pase más cerca y administra clientes en modalidad "Sobre Pedido".'
              : 'Registra visitas extras o pedidos fuera de ruta asignándolos a la ruta que tenga paso o esté más cerca.'}
          </p>
        </div>

        {/* Resumen rápido */}
        <div className="flex flex-wrap gap-2">
          <div className="bg-white border border-slate-200 rounded-2xl px-3.5 py-2 shadow-2xs flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center font-black text-sm">
              {extraTodayPending.length}
            </div>
            <div>
              <p className="text-[10px] font-bold uppercase text-slate-400">Extras Hoy ({todayDay})</p>
              <p className="text-xs font-bold text-slate-800">{extraTodayAll.length} total</p>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-2xl px-3.5 py-2 shadow-2xs flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center font-black text-sm">
              {onDemandClients.length}
            </div>
            <div>
              <p className="text-[10px] font-bold uppercase text-slate-400">Sobre Pedido</p>
              <p className="text-xs font-bold text-slate-800">Fuera de ruta</p>
            </div>
          </div>

          {isSupervisorOrManagement && (
            <button
              type="button"
              onClick={() => setSubTab('por_registrar')}
              className={`border rounded-2xl px-3.5 py-2 shadow-2xs flex items-center gap-2.5 text-left transition-colors ${
                pendingUnregisteredReports.length > 0
                  ? 'bg-rose-50 border-rose-300 hover:bg-rose-100'
                  : 'bg-white border-slate-200 hover:bg-slate-50'
              }`}
            >
              <div
                className={`w-8 h-8 rounded-xl flex items-center justify-center font-black text-sm ${
                  pendingUnregisteredReports.length > 0
                    ? 'bg-rose-600 text-white'
                    : 'bg-slate-100 text-slate-600'
                }`}
              >
                {pendingUnregisteredReports.length}
              </div>
              <div>
                <p className="text-[10px] font-bold uppercase text-rose-600">Alta Odoo</p>
                <p className="text-xs font-bold text-slate-800">No registrados</p>
              </div>
            </button>
          )}
        </div>
      </header>

      {/* Banner de feedback */}
      {feedback && (
        <div
          className={`p-4 rounded-2xl border flex items-center justify-between gap-3 text-sm font-semibold shadow-2xs ${
            feedback.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          <div className="flex items-center gap-2.5">
            {feedback.type === 'success' ? (
              <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
            ) : (
              <AlertTriangle className="w-5 h-5 text-rose-600 shrink-0" />
            )}
            <span>{feedback.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="p-1 rounded-lg hover:bg-black/5"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Sub-pestañas */}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => setSubTab('agregar')}
          className={`flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-bold transition-all ${
            subTab === 'agregar'
              ? 'bg-blue-600 text-white shadow-sm'
              : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
          }`}
        >
          <UserPlus className="w-4 h-4" />
          <span>Agregar Visita Extra</span>
        </button>

        <button
          type="button"
          onClick={() => setSubTab('activas')}
          className={`flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-bold transition-all ${
            subTab === 'activas'
              ? 'bg-blue-600 text-white shadow-sm'
              : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
          }`}
        >
          <Truck className="w-4 h-4" />
          <span>Visitas Extras Activas</span>
          <span
            className={`px-2 py-0.5 rounded-full text-xs ${
              subTab === 'activas' ? 'bg-blue-700 text-white' : 'bg-slate-100 text-slate-600'
            }`}
          >
            {scopedExtraVisits.length}
          </span>
        </button>

        {isSupervisorOrManagement && (
          <>
            <button
              type="button"
              onClick={() => setSubTab('sobre_pedido')}
              className={`flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-bold transition-all ${
                subTab === 'sobre_pedido'
                  ? 'bg-amber-600 text-white shadow-sm'
                  : 'bg-white border border-amber-200 text-amber-800 hover:bg-amber-50'
              }`}
            >
              <Package className="w-4 h-4" />
              <span>Clientes Sobre Pedido</span>
              <span
                className={`px-2 py-0.5 rounded-full text-xs ${
                  subTab === 'sobre_pedido' ? 'bg-amber-700 text-white' : 'bg-amber-100 text-amber-800'
                }`}
              >
                {onDemandClients.length}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setSubTab('por_registrar')}
              className={`flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-bold transition-all ${
                subTab === 'por_registrar'
                  ? 'bg-rose-600 text-white shadow-sm'
                  : pendingUnregisteredReports.length > 0
                  ? 'bg-rose-50 border border-rose-300 text-rose-800 hover:bg-rose-100'
                  : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
              }`}
            >
              <MapPinned className="w-4 h-4" />
              <span>Por Registrar en Odoo</span>
              <span
                className={`px-2 py-0.5 rounded-full text-xs font-black ${
                  subTab === 'por_registrar'
                    ? 'bg-rose-800 text-white'
                    : pendingUnregisteredReports.length > 0
                    ? 'bg-rose-600 text-white'
                    : 'bg-slate-100 text-slate-600'
                }`}
              >
                {pendingUnregisteredReports.length}
              </span>
            </button>
          </>
        )}
      </div>

      {/* ============================================================== */}
      {/* TAB 1: AGREGAR VISITA EXTRA CON SUGERENCIA DE RUTA DE PASO     */}
      {/* ============================================================== */}
      {subTab === 'agregar' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Columna izquierda: Buscador y selección de cliente */}
          <div className="lg:col-span-5 bg-white rounded-3xl border border-slate-200 shadow-sm p-5 flex flex-col gap-4">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-black uppercase tracking-wider text-slate-700 flex items-center gap-2">
                <Search className="w-4 h-4 text-blue-600" />
                1. Seleccionar Cliente
              </h3>
              <select
                value={selectedDay}
                onChange={(e) => setSelectedDay(e.target.value)}
                className="bg-blue-50 border border-blue-200 text-blue-800 text-xs font-bold rounded-xl px-3 py-1.5 outline-none focus:ring-2 focus:ring-blue-500"
              >
                {DAYS.map((d) => (
                  <option key={d} value={d}>
                    Día: {d}
                  </option>
                ))}
              </select>
            </div>

            <div className="relative">
              <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={clientSearch}
                onChange={(e) => setClientSearch(e.target.value)}
                placeholder="Buscar por nombre, calle o ciudad..."
                className="w-full pl-10 pr-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm outline-none focus:ring-2 focus:ring-blue-500 focus:bg-white"
              />
            </div>

            {/* Filtros rápidos */}
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => setClientQuickFilter('all')}
                className={`px-2.5 py-1 rounded-lg text-xs font-bold border transition-colors ${
                  clientQuickFilter === 'all'
                    ? 'bg-slate-800 text-white border-slate-800'
                    : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                }`}
              >
                Todos ({state.clients.length})
              </button>
              <button
                type="button"
                onClick={() => setClientQuickFilter('on_demand')}
                className={`px-2.5 py-1 rounded-lg text-xs font-bold border transition-colors ${
                  clientQuickFilter === 'on_demand'
                    ? 'bg-amber-600 text-white border-amber-600'
                    : 'bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-100'
                }`}
              >
                📦 Sobre Pedido ({onDemandClients.length})
              </button>
              <button
                type="button"
                onClick={() => setClientQuickFilter('without_visit')}
                className={`px-2.5 py-1 rounded-lg text-xs font-bold border transition-colors ${
                  clientQuickFilter === 'without_visit'
                    ? 'bg-blue-600 text-white border-blue-600'
                    : 'bg-blue-50 text-blue-700 border-blue-200 hover:bg-blue-100'
                }`}
              >
                Sin visita el {selectedDay}
              </button>
            </div>

            {/* Lista de clientes */}
            <div className="space-y-2 max-h-[460px] overflow-y-auto pr-1">
              {filteredClientsForPicker.length === 0 ? (
                <div className="text-center py-10 text-slate-400 text-sm">
                  No se encontraron clientes con ese filtro.
                </div>
              ) : (
                filteredClientsForPicker.map((c) => {
                  const isSelected = c.id === selectedClientId;
                  const onDemand = isClientOnDemand(c);
                  const hasToday = scheduledTodayClientIds.has(c.id);
                  const hasGps = c.lat !== 0 && c.lng !== 0;

                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => {
                        setSelectedClientId(c.id);
                        setFeedback(null);
                      }}
                      className={`w-full text-left p-3 rounded-2xl border transition-all ${
                        isSelected
                          ? 'bg-blue-50 border-blue-500 ring-2 ring-blue-500/20 shadow-xs'
                          : 'bg-white border-slate-200 hover:border-blue-300 hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <p className="text-sm font-bold text-slate-900 leading-snug">{c.name}</p>
                        <div className="flex items-center gap-1 shrink-0">
                          {onDemand && (
                            <span className="text-[10px] font-bold bg-amber-100 text-amber-800 border border-amber-300 px-1.5 py-0.5 rounded-md">
                              Sobre Pedido
                            </span>
                          )}
                          {hasToday && (
                            <span className="text-[10px] font-bold bg-emerald-100 text-emerald-700 border border-emerald-200 px-1.5 py-0.5 rounded-md">
                              En ruta hoy
                            </span>
                          )}
                        </div>
                      </div>
                      <p className="text-xs text-slate-500 mt-1 flex items-center gap-1 truncate">
                        <MapPin className="w-3 h-3 shrink-0 text-slate-400" />
                        <span className="truncate">
                          {c.street ? `${c.street}, ` : ''}
                          {c.city}
                        </span>
                        {!hasGps && (
                          <span className="ml-auto text-[10px] font-bold text-amber-600 shrink-0">
                            Sin GPS
                          </span>
                        )}
                      </p>
                    </button>
                  );
                })
              )}
            </div>
          </div>

          {/* Columna derecha: Sugerencia inteligente de ruta + datos del pedido */}
          <div className="lg:col-span-7 bg-white rounded-3xl border border-slate-200 shadow-sm p-5 sm:p-6">
            {!selectedClient ? (
              <div className="h-full min-h-[380px] flex flex-col items-center justify-center text-center px-6 text-slate-400 gap-3">
                <div className="w-14 h-14 rounded-3xl bg-blue-50 text-blue-500 flex items-center justify-center">
                  <Navigation className="w-7 h-7" />
                </div>
                <p className="text-base font-bold text-slate-700">
                  Selecciona un cliente de la lista
                </p>
                <p className="text-xs text-slate-500 max-w-md leading-relaxed">
                  Al elegir un cliente y el día de entrega, calcularemos automáticamente qué ruta activa pasa por ahí o queda más cerca de su ubicación para insertarlo de paso sin desvíos innecesarios.
                </p>
              </div>
            ) : (
              <form onSubmit={handleAddExtraVisit} className="space-y-5">
                {/* Tarjeta del cliente seleccionado */}
                <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="text-base font-black text-slate-900">{selectedClient.name}</h3>
                      {isClientOnDemand(selectedClient) && (
                        <span className="inline-flex items-center gap-1 text-[11px] font-bold bg-amber-100 text-amber-800 border border-amber-300 px-2 py-0.5 rounded-full">
                          <Package className="w-3 h-3" /> Sobre Pedido
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-500 mt-0.5 flex items-center gap-1">
                      <MapPin className="w-3.5 h-3.5 text-blue-500 shrink-0" />
                      <span>
                        {selectedClient.street || 'Sin dirección registrada'} · <b>{selectedClient.city}</b>
                      </span>
                    </p>
                  </div>
                  <div className="text-right shrink-0">
                    <span className="text-[10px] font-bold uppercase text-slate-400 block">Día de entrega</span>
                    <span className="inline-flex items-center gap-1 text-xs font-black text-blue-700 bg-blue-100 px-2.5 py-1 rounded-lg">
                      <Calendar className="w-3.5 h-3.5" /> {selectedDay}
                    </span>
                  </div>
                </div>

                {/* Alerta si ya tiene visita ese día */}
                {existingTodayVisits.length > 0 && (
                  <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-200 text-xs text-amber-900 space-y-2">
                    <div className="flex items-start gap-2 font-bold">
                      <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                      <span>
                        Este cliente ya aparece el {selectedDay} en:{' '}
                        {existingTodayVisits.map((v) => `${v.routeName} (${v.status})`).join(', ')}.
                      </span>
                    </div>
                    {otherRouteExistingToday.length > 0 && (
                      <label className="flex items-center gap-2 cursor-pointer text-amber-900 font-semibold pl-6">
                        <input
                          type="checkbox"
                          checked={replaceOtherRoutePending}
                          onChange={(e) => setReplaceOtherRoutePending(e.target.checked)}
                          className="w-4 h-4 rounded border-amber-400 text-amber-600 focus:ring-amber-500"
                        />
                        <span>Mover su visita pendiente de la otra ruta hacia la nueva ruta seleccionada (evita duplicados)</span>
                      </label>
                    )}
                  </div>
                )}

                {/* Paso 2: Rutas sugeridas por cercanía / paso */}
                <div>
                  <div className="flex items-center justify-between mb-2.5">
                    <h4 className="text-sm font-black uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
                      <Sparkles className="w-4 h-4 text-blue-600" />
                      2. Ruta con Paso o Más Cercana ({selectedDay})
                    </h4>
                    {loadingSuggest && (
                      <span className="text-xs text-blue-600 font-semibold flex items-center gap-1">
                        <RefreshCw className="w-3.5 h-3.5 animate-spin" /> Calculando cercanía...
                      </span>
                    )}
                  </div>

                  {suggestions.length === 0 && !loadingSuggest ? (
                    <div className="p-4 rounded-2xl bg-rose-50 border border-rose-200 text-xs text-rose-700 font-semibold">
                      No hay rutas activas de reparto configuradas en Ajustes.
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      {suggestions.map((s) => {
                        const isPicked = selectedRouteId === s.routeId;
                        const isOwnRoute = operatorRoute && operatorRoute.id === s.routeId;
                        return (
                          <button
                            key={s.routeId}
                            type="button"
                            onClick={() => setSelectedRouteId(s.routeId)}
                            className={`w-full text-left p-3.5 rounded-2xl border transition-all flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 ${
                              isPicked
                                ? 'border-blue-600 bg-blue-50/80 ring-2 ring-blue-500/20 shadow-xs'
                                : 'border-slate-200 bg-white hover:bg-slate-50'
                            }`}
                          >
                            <div className="space-y-1 min-w-0">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="text-sm font-black text-slate-900">{s.routeName}</span>
                                {s.recommended && (
                                  <span className="text-[10px] font-black uppercase tracking-wider px-2 py-0.5 rounded-full bg-blue-600 text-white">
                                    ★ Sugerida
                                  </span>
                                )}
                                {isOwnRoute && (
                                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-800 border border-indigo-200">
                                    Tu ruta
                                  </span>
                                )}
                                <span
                                  className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${tierBadgeStyle(s.tier)}`}
                                >
                                  {s.tierLabel}
                                </span>
                              </div>
                              <p className="text-xs text-slate-600 leading-snug">{s.reason}</p>
                            </div>

                            <div className="flex sm:flex-col items-center sm:items-end justify-between gap-1 shrink-0 border-t sm:border-t-0 pt-2 sm:pt-0 border-slate-100">
                              <span className="text-sm font-black text-slate-900">
                                {formatDistance(s.distanceMeters)}
                              </span>
                              <span className="text-[11px] font-semibold text-slate-500">
                                {s.pendingStops} pend. / {s.totalStops} paradas
                                {s.extraStops > 0 ? ` (${s.extraStops} extra)` : ''}
                              </span>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Paso 3: Canal / Método del pedido y notas */}
                <div className="space-y-3 pt-1">
                  <h4 className="text-sm font-black uppercase tracking-wider text-slate-700">
                    3. Método de Pedido y Detalles
                  </h4>

                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    {ORDER_METHOD_OPTIONS.map((opt) => {
                      const Icon = opt.icon;
                      const active = orderMethod === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setOrderMethod(opt.id)}
                          className={`flex items-center gap-2 px-3 py-2.5 rounded-xl border text-xs font-bold transition-all ${
                            active
                              ? 'bg-slate-900 text-white border-slate-900 shadow-xs'
                              : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                          }`}
                        >
                          <Icon className={`w-3.5 h-3.5 shrink-0 ${active ? 'text-blue-300' : 'text-slate-400'}`} />
                          <span className="truncate">{opt.label}</span>
                        </button>
                      );
                    })}
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-600 mb-1">
                      Detalle del pedido / indicaciones para el rutero (opcional)
                    </label>
                    <textarea
                      rows={2}
                      value={extraNotes}
                      onChange={(e) => setExtraNotes(e.target.value)}
                      placeholder="Ej. 5 kg queso Oaxaca, 2 cubetas crema, entregar antes de las 2:00 pm..."
                      className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm outline-none focus:ring-2 focus:ring-blue-500 focus:bg-white resize-none"
                    />
                  </div>
                </div>

                {/* Botón enviar */}
                <div className="pt-2 flex flex-wrap items-center justify-end gap-3 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedClientId(null);
                      setExtraNotes('');
                    }}
                    className="px-4 py-2.5 rounded-xl text-sm font-bold text-slate-600 hover:bg-slate-100 transition-colors"
                  >
                    Limpiar
                  </button>
                  <button
                    type="submit"
                    disabled={submittingExtra || !selectedRouteId}
                    className="px-6 py-3 rounded-xl text-sm font-black text-white bg-blue-600 hover:bg-blue-700 shadow-md transition-all disabled:opacity-50 flex items-center gap-2 active:scale-[0.99]"
                  >
                    <Plus className="w-4 h-4" />
                    <span>
                      {submittingExtra
                        ? 'Agregando a ruta...'
                        : `Agregar Visita Extra a ${
                            activeRoutes.find((r) => r.id === selectedRouteId)?.name || 'Ruta'
                          } (${selectedDay})`}
                    </span>
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {/* ============================================================== */}
      {/* TAB 2: TABLERO DE VISITAS EXTRAS ACTIVAS                       */}
      {/* ============================================================== */}
      {subTab === 'activas' && (
        <div className="bg-white rounded-3xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="p-4 sm:p-5 bg-slate-50 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-black text-slate-900">
                Visitas Extras Programadas ({visibleExtraVisits.length})
              </h3>
              <p className="text-xs text-slate-500">
                {isSupervisorOrManagement
                  ? 'Vista global de todas las visitas extras y pedidos asignados en todas las rutas.'
                  : 'Visitas extras asignadas a tu ruta y pedidos que canalizaste por cercanía.'}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                value={filterExtraDay}
                onChange={(e) => setFilterExtraDay(e.target.value)}
                className="bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs font-bold text-slate-700 outline-none focus:ring-2 focus:ring-blue-500"
              >
                <option value="all">Todos los días</option>
                {DAYS.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>

              {!isOperator && (
                <select
                  value={filterExtraRoute}
                  onChange={(e) => setFilterExtraRoute(e.target.value)}
                  className="bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs font-bold text-slate-700 outline-none focus:ring-2 focus:ring-blue-500"
                >
                  <option value="all">Todas las rutas</option>
                  {activeRoutes.map((r) => (
                    <option key={r.id} value={String(r.id)}>
                      {r.name}
                    </option>
                  ))}
                </select>
              )}

              <select
                value={filterExtraStatus}
                onChange={(e) => setFilterExtraStatus(e.target.value as any)}
                className="bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs font-bold text-slate-700 outline-none focus:ring-2 focus:ring-blue-500"
              >
                <option value="all">Todos los estados</option>
                <option value="PENDIENTE">Solo Pendientes</option>
                <option value="ATENDIDAS">Atendidas / Omitidas</option>
              </select>
            </div>
          </div>

          <div className="divide-y divide-slate-100">
            {visibleExtraVisits.length === 0 ? (
              <div className="p-10 text-center text-slate-400 text-sm space-y-2">
                <Truck className="w-8 h-8 mx-auto opacity-40" />
                <p className="font-semibold text-slate-600">No hay visitas extras con los filtros seleccionados.</p>
                <button
                  type="button"
                  onClick={() => setSubTab('agregar')}
                  className="mt-2 inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-blue-600 text-white text-xs font-bold hover:bg-blue-700"
                >
                  <Plus className="w-3.5 h-3.5" /> Agregar Visita Extra
                </button>
              </div>
            ) : (
              visibleExtraVisits.map((v) => {
                const isPending = v.status === 'PENDIENTE';
                const isCreator =
                  v.addedBy &&
                  user?.username &&
                  v.addedBy.trim().toLowerCase() === user.username.trim().toLowerCase();
                const canDelete = isPending && (isSupervisorOrManagement || isCreator);
                const clientObj = (state.clients || []).find((c) => c.id === v.clientId);
                const isReassigning = reassigningVisitId === v.id;

                return (
                  <div
                    key={v.id}
                    className="p-4 sm:p-5 flex flex-col md:flex-row md:items-center justify-between gap-4 hover:bg-slate-50/70 transition-colors"
                  >
                    <div className="space-y-1.5 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-[10px] font-black uppercase px-2 py-0.5 rounded-md bg-blue-600 text-white">
                          EXTRA
                        </span>
                        {v.isOnDemandClient && (
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-amber-100 text-amber-800 border border-amber-300">
                            📦 Sobre Pedido
                          </span>
                        )}
                        <span className="text-sm font-black text-slate-900">{v.clientName}</span>
                        <span
                          className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded-full ${
                            isPending
                              ? 'bg-amber-100 text-amber-800'
                              : 'bg-emerald-100 text-emerald-700'
                          }`}
                        >
                          {v.status}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600">
                        <span className="font-bold text-blue-700 flex items-center gap-1">
                          <Truck className="w-3.5 h-3.5" /> {v.routeName} · {v.day}
                        </span>
                        {v.orderMethod && (
                          <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 font-semibold">
                            Canal: {ORDER_METHOD_LABEL[v.orderMethod] || v.orderMethod}
                          </span>
                        )}
                        {v.proximityMeters !== null && v.proximityMeters !== undefined && (
                          <span className="text-emerald-700 font-semibold flex items-center gap-1">
                            <Navigation className="w-3 h-3" /> A {formatDistance(v.proximityMeters)}
                            {v.nearestStopName ? ` de ${v.nearestStopName}` : ''}
                          </span>
                        )}
                      </div>

                      {clientObj && (
                        <p className="text-xs text-slate-500 flex items-center gap-1">
                          <MapPin className="w-3 h-3 text-slate-400 shrink-0" />
                          <span>
                            {clientObj.street || 'Sin calle'}, {clientObj.city}
                          </span>
                        </p>
                      )}

                      {v.extraNotes && (
                        <p className="text-xs text-slate-800 bg-amber-50/70 border border-amber-200/70 rounded-xl px-3 py-1.5 mt-1">
                          <b>Nota del pedido:</b> {v.extraNotes}
                        </p>
                      )}

                      <p className="text-[11px] text-slate-400 flex items-center gap-1.5">
                        <Clock className="w-3 h-3" />
                        <span>
                          Agregada por <strong className="text-slate-600">{v.addedBy || 'Sistema'}</strong>
                          {v.addedAt
                            ? ` · ${new Date(v.addedAt).toLocaleString('es-MX', {
                                day: '2-digit',
                                month: 'short',
                                hour: '2-digit',
                                minute: '2-digit',
                              })}`
                            : ''}
                        </span>
                      </p>
                    </div>

                    {/* Acciones */}
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {isReassigning ? (
                        <div className="flex flex-wrap items-center gap-2 bg-blue-50 p-2 rounded-xl border border-blue-200">
                          <select
                            value={reassignRouteId || ''}
                            onChange={(e) => setReassignRouteId(Number(e.target.value))}
                            className="bg-white border border-slate-300 rounded-lg px-2 py-1 text-xs font-bold"
                          >
                            {activeRoutes.map((r) => {
                              const isInactiveDay = Array.isArray(r.activeDays) && !r.activeDays.includes(reassignDay);
                              return (
                                <option key={r.id} value={r.id} disabled={isInactiveDay}>
                                  {isInactiveDay ? `${r.name} (Inactiva el ${reassignDay})` : r.name}
                                </option>
                              );
                            })}
                          </select>
                          <select
                            value={reassignDay}
                            onChange={(e) => setReassignDay(e.target.value)}
                            className="bg-white border border-slate-300 rounded-lg px-2 py-1 text-xs font-bold"
                          >
                            {DAYS.map((d) => (
                              <option key={d} value={d}>
                                {d}
                              </option>
                            ))}
                          </select>
                          <button
                            type="button"
                            disabled={actionBusyId === v.id}
                            onClick={() => handleSaveReassign(v.id)}
                            className="px-2.5 py-1 rounded-lg bg-blue-600 text-white text-xs font-bold hover:bg-blue-700 disabled:opacity-50"
                          >
                            Guardar
                          </button>
                          <button
                            type="button"
                            onClick={() => setReassigningVisitId(null)}
                            className="px-2 py-1 rounded-lg bg-white text-slate-600 text-xs font-bold border border-slate-200"
                          >
                            Cancelar
                          </button>
                        </div>
                      ) : (
                        <>
                          {onGoToPlanner && isPending && (!isOperator || v.routeId === operatorRoute?.id) && (
                            <button
                              type="button"
                              onClick={onGoToPlanner}
                              className="px-3 py-1.5 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 text-xs font-bold flex items-center gap-1"
                            >
                              <ExternalLink className="w-3.5 h-3.5" /> Ver en Ruta
                            </button>
                          )}

                          {isSupervisorOrManagement && isPending && (
                            <button
                              type="button"
                              onClick={() => {
                                setReassigningVisitId(v.id);
                                setReassignRouteId(v.routeId);
                                setReassignDay(v.day);
                              }}
                              className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold flex items-center gap-1"
                            >
                              <ArrowRightLeft className="w-3.5 h-3.5" /> Reasignar
                            </button>
                          )}

                          {canDelete && (
                            <button
                              type="button"
                              disabled={actionBusyId === v.id}
                              onClick={() => handleCancelExtraVisit(v)}
                              className="px-3 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-bold flex items-center gap-1 disabled:opacity-50"
                            >
                              <Trash2 className="w-3.5 h-3.5" /> Quitar
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* ============================================================== */}
      {/* TAB 3: CLIENTES SOBRE PEDIDO (EXCLUSIVO SUPERVISOR/GERENCIA)   */}
      {/* ============================================================== */}
      {subTab === 'sobre_pedido' && isSupervisorOrManagement && (
        <div className="space-y-5">
          {/* Aviso de asignación manual */}
          <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 flex items-start gap-3 text-xs text-amber-900">
            <Package className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <p className="font-black text-sm">Modalidad Manual "Sobre Pedido"</p>
              <p className="text-amber-800/90 leading-relaxed">
                Solo <b>Supervisor, Gerencia o Administración</b> pueden asignar esta modalidad de forma manual. Los clientes marcados aquí <b>salen automáticamente de las rutas regulares</b> (tanto hoy como en el cálculo dominical) y únicamente son visitados cuando realizan un pedido (WhatsApp, teléfono, Odoo, tienda o con rutero) agregándolos como visita extra.
              </p>
            </div>
          </div>

          {/* Buscador rápido para marcar clientes como Sobre Pedido */}
          <div className="bg-white rounded-3xl border border-slate-200 shadow-sm p-5 space-y-3">
            <h3 className="text-sm font-black uppercase tracking-wider text-slate-700 flex items-center gap-2">
              <Plus className="w-4 h-4 text-amber-600" />
              Asignar Cliente a "Sobre Pedido" (Sacar de Ruta Regular)
            </h3>
            <div className="relative">
              <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={addOnDemandQuery}
                onChange={(e) => setAddOnDemandQuery(e.target.value)}
                placeholder="Escribe el nombre o ciudad del cliente que quieres pasar a Sobre Pedido..."
                className="w-full pl-10 pr-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm outline-none focus:ring-2 focus:ring-amber-500 focus:bg-white"
              />
            </div>

            {addOnDemandQuery.trim().length > 0 && (
              <div className="divide-y divide-slate-100 border border-slate-200 rounded-2xl overflow-hidden">
                {regularClientsForOnDemandAdd.length === 0 ? (
                  <p className="p-4 text-xs text-slate-400 text-center">
                    No se encontraron clientes regulares con esa búsqueda.
                  </p>
                ) : (
                  regularClientsForOnDemandAdd.map((c) => (
                    <div
                      key={c.id}
                      className="p-3 bg-white hover:bg-amber-50/40 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                    >
                      <div>
                        <p className="text-sm font-bold text-slate-900">{c.name}</p>
                        <p className="text-xs text-slate-500">
                          {c.street ? `${c.street}, ` : ''}
                          {c.city}
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={togglingOnDemandId === c.id}
                        onClick={() => handleToggleOnDemand(c, true)}
                        className="px-3.5 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold flex items-center gap-1.5 shrink-0 disabled:opacity-50"
                      >
                        <Package className="w-3.5 h-3.5" />
                        <span>{togglingOnDemandId === c.id ? 'Aplicando...' : 'Pasar a Sobre Pedido'}</span>
                      </button>
                    </div>
                  ))
                )}
              </div>
            )}
          </div>

          {/* Lista de clientes actualmente en Sobre Pedido */}
          <div className="bg-white rounded-3xl border border-slate-200 shadow-sm overflow-hidden">
            <div className="p-4 sm:p-5 bg-slate-50 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-black text-slate-900">
                  Clientes en Modalidad Sobre Pedido ({onDemandClients.length})
                </h3>
                <p className="text-xs text-slate-500">
                  Fuera de rutas regulares hasta que soliciten pedido.
                </p>
              </div>
              <div className="relative w-full sm:w-64">
                <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={onDemandSearch}
                  onChange={(e) => setOnDemandSearch(e.target.value)}
                  placeholder="Filtrar lista..."
                  className="w-full pl-9 pr-3 py-2 bg-white border border-slate-200 rounded-xl text-xs outline-none focus:ring-2 focus:ring-amber-500"
                />
              </div>
            </div>

            <div className="divide-y divide-slate-100">
              {filteredOnDemandList.length === 0 ? (
                <div className="p-10 text-center text-slate-400 text-sm">
                  {onDemandClients.length === 0
                    ? 'Aún no hay clientes asignados a modalidad "Sobre Pedido". Usa el buscador de arriba o la ficha del cliente en Directorio.'
                    : 'Ningún cliente coincide con el filtro.'}
                </div>
              ) : (
                filteredOnDemandList.map((c) => {
                  const updatedBy = state.clientOverrides?.[c.id]?.onDemandUpdatedBy || c.onDemandUpdatedBy;
                  const updatedAt = state.clientOverrides?.[c.id]?.onDemandUpdatedAt || c.onDemandUpdatedAt;
                  return (
                    <div
                      key={c.id}
                      className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50"
                    >
                      <div className="space-y-0.5 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-sm font-black text-slate-900">{c.name}</span>
                          <span className="text-[10px] font-bold bg-amber-100 text-amber-800 border border-amber-300 px-2 py-0.5 rounded-full">
                            📦 Sobre Pedido
                          </span>
                        </div>
                        <p className="text-xs text-slate-500">
                          {c.street ? `${c.street}, ` : ''}
                          <b>{c.city}</b> · Ventas ref: ${(c.salesVolume || 0).toLocaleString()}
                        </p>
                        {updatedBy && (
                          <p className="text-[11px] text-slate-400">
                            Asignado manualmente por <b>{updatedBy}</b>
                            {updatedAt
                              ? ` el ${new Date(updatedAt).toLocaleDateString('es-MX', {
                                  day: '2-digit',
                                  month: 'short',
                                  year: 'numeric',
                                })}`
                              : ''}
                          </p>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedClientId(c.id);
                            setClientSearch(c.name);
                            setSubTab('agregar');
                          }}
                          className="px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold flex items-center gap-1.5 shadow-2xs"
                        >
                          <Plus className="w-3.5 h-3.5" /> Levantar Pedido / Ruta
                        </button>
                        <button
                          type="button"
                          disabled={togglingOnDemandId === c.id}
                          onClick={() => handleToggleOnDemand(c, false)}
                          className="px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold flex items-center gap-1.5 disabled:opacity-50"
                        >
                          <RotateCcw className="w-3.5 h-3.5" /> Regresar a Ruta
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}

      {/* ============================================================== */}
      {/* TAB 4: CLIENTES NO REGISTRADOS (REPORTES CON GPS PARA ODOO)    */}
      {/* ============================================================== */}
      {subTab === 'por_registrar' && isSupervisorOrManagement && (
        <div className="bg-white rounded-3xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="p-4 sm:p-5 bg-rose-50/70 border-b border-rose-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-black text-rose-950 flex items-center gap-2">
                <MapPinned className="w-5 h-5 text-rose-600" />
                Reportes de Clientes No Registrados (Para Alta en Odoo)
              </h3>
              <p className="text-xs text-rose-800/90 mt-0.5">
                Enviados por los ruteros desde el botón <b>Cliente sin Programación</b> con sus coordenadas GPS exactas (también respaldados en la hoja <b>Clientes_No_Registrados</b> de Google Sheets).
              </p>
            </div>
            <div className="flex items-center gap-1.5 bg-white p-1 rounded-xl border border-rose-200 shrink-0">
              <button
                type="button"
                onClick={() => setUnregFilter('PENDIENTE')}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold ${
                  unregFilter === 'PENDIENTE' ? 'bg-rose-600 text-white' : 'text-slate-600 hover:bg-slate-50'
                }`}
              >
                Pendientes ({pendingUnregisteredReports.length})
              </button>
              <button
                type="button"
                onClick={() => setUnregFilter('ALL')}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold ${
                  unregFilter === 'ALL' ? 'bg-slate-800 text-white' : 'text-slate-600 hover:bg-slate-50'
                }`}
              >
                Todos ({allUnregisteredReports.length})
              </button>
            </div>
          </div>

          <div className="divide-y divide-slate-100">
            {visibleUnregisteredReports.length === 0 ? (
              <div className="p-10 text-center text-slate-400 text-sm space-y-1">
                <CheckCircle2 className="w-8 h-8 mx-auto text-emerald-500 opacity-70" />
                <p className="font-bold text-slate-600">
                  {unregFilter === 'PENDIENTE'
                    ? 'No hay clientes pendientes por registrar en Odoo.'
                    : 'Aún no se han recibido reportes de clientes no registrados.'}
                </p>
              </div>
            ) : (
              visibleUnregisteredReports.map((rep) => {
                const isPend = rep.status === 'PENDIENTE';
                const mapsUrl = `https://www.google.com/maps?q=${rep.lat},${rep.lng}`;
                return (
                  <div
                    key={rep.id}
                    className="p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 hover:bg-slate-50/70"
                  >
                    <div className="space-y-1.5 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-sm font-black text-slate-900">{rep.clientName}</span>
                        <span
                          className={`text-[10px] font-black uppercase px-2 py-0.5 rounded-full ${
                            rep.status === 'PENDIENTE'
                              ? 'bg-rose-100 text-rose-800 border border-rose-200'
                              : rep.status === 'REGISTRADO_ODOO'
                              ? 'bg-emerald-100 text-emerald-800 border border-emerald-200'
                              : 'bg-slate-100 text-slate-600 border border-slate-200'
                          }`}
                        >
                          {rep.status === 'REGISTRADO_ODOO' ? 'Registrado en Odoo' : rep.status}
                        </span>
                        <span className="text-[11px] font-bold text-blue-700 bg-blue-50 px-2 py-0.5 rounded-md border border-blue-200">
                          {rep.routeName} · {rep.day}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600">
                        {rep.phone && (
                          <span className="flex items-center gap-1 font-semibold">
                            <Phone className="w-3.5 h-3.5 text-slate-400" /> {rep.phone}
                          </span>
                        )}
                        {(rep.addressReference || rep.city) && (
                          <span className="flex items-center gap-1">
                            <MapPin className="w-3.5 h-3.5 text-slate-400" />
                            {[rep.addressReference, rep.city].filter(Boolean).join(' · ')}
                          </span>
                        )}
                      </div>

                      {/* Coordenadas GPS destacadas */}
                      <div className="flex flex-wrap items-center gap-2 pt-0.5">
                        <span className="font-mono text-xs font-black bg-indigo-50 text-indigo-900 border border-indigo-200 px-2.5 py-1 rounded-lg">
                          GPS: {rep.lat}, {rep.lng}
                          {rep.gpsAccuracy ? ` (±${rep.gpsAccuracy}m)` : ''}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleCopyCoords(rep.id, rep.lat, rep.lng)}
                          className="px-2.5 py-1 rounded-lg bg-white hover:bg-slate-100 border border-slate-300 text-xs font-bold text-slate-700 inline-flex items-center gap-1"
                        >
                          {copiedReportId === rep.id ? (
                            <>
                              <Check className="w-3.5 h-3.5 text-emerald-600" /> Copiado
                            </>
                          ) : (
                            <>
                              <Copy className="w-3.5 h-3.5" /> Copiar Coords
                            </>
                          )}
                        </button>
                        <a
                          href={mapsUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="px-2.5 py-1 rounded-lg bg-blue-50 hover:bg-blue-100 border border-blue-200 text-xs font-bold text-blue-700 inline-flex items-center gap-1"
                        >
                          <ExternalLink className="w-3.5 h-3.5" /> Abrir Google Maps
                        </a>
                      </div>

                      {rep.notes && (
                        <p className="text-xs text-slate-800 bg-amber-50 border border-amber-200/80 rounded-xl px-3 py-1.5">
                          <b>Nota del rutero:</b> {rep.notes}
                        </p>
                      )}

                      <p className="text-[11px] text-slate-400">
                        Reportado por <b className="text-slate-600">{rep.reportedBy}</b> ·{' '}
                        {new Date(rep.reportedAt).toLocaleString('es-MX', {
                          day: '2-digit',
                          month: 'short',
                          year: 'numeric',
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                        {rep.resolvedBy ? ` · Actualizado por ${rep.resolvedBy}` : ''}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {isPend ? (
                        <>
                          <button
                            type="button"
                            disabled={updatingReportId === rep.id}
                            onClick={() => handleUpdateUnregisteredStatus(rep.id, 'REGISTRADO_ODOO')}
                            className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-black flex items-center gap-1.5 shadow-2xs"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>Marcar Registrado en Odoo</span>
                          </button>
                          <button
                            type="button"
                            disabled={updatingReportId === rep.id}
                            onClick={() => handleUpdateUnregisteredStatus(rep.id, 'DESCARTADO')}
                            className="px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 disabled:opacity-50 text-slate-600 text-xs font-bold"
                          >
                            Descartar
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          disabled={updatingReportId === rep.id}
                          onClick={() => handleUpdateUnregisteredStatus(rep.id, 'PENDIENTE')}
                          className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold flex items-center gap-1"
                        >
                          <RotateCcw className="w-3.5 h-3.5" /> Reabrir
                        </button>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}
