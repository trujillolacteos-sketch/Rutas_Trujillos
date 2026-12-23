import React, { useEffect, useMemo, useState } from 'react';
import { apiFetch } from '../lib/api';
import { AppState, ClientData, PlannedVisit } from '../types';
import {
  Zap,
  MapPin,
  Search,
  UserPlus,
  Navigation,
  RefreshCw,
  ShoppingCart,
  CheckCircle2,
  AlertTriangle,
  ExternalLink,
  X,
  Send,
  Phone,
  Building2,
  Package
} from 'lucide-react';

function haversineMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371000;
  const p1 = (lat1 * Math.PI) / 180;
  const p2 = (lat2 * Math.PI) / 180;
  const dp = ((lat2 - lat1) * Math.PI) / 180;
  const dl = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dp / 2) * Math.sin(dp / 2) +
    Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) * Math.sin(dl / 2);
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function fmtDist(m: number | null): string {
  if (m === null || !Number.isFinite(m)) return 'Sin GPS';
  if (m < 1000) return `${Math.round(m)} m`;
  return `${(m / 1000).toFixed(1)} km`;
}

export default function UnscheduledClientModal({
  open,
  onClose,
  state,
  setState,
  routeId,
  routeName,
  day,
  userLocation,
  gpsAccuracy,
  role,
  user,
  onOpenPos
}: {
  open: boolean;
  onClose: () => void;
  state: AppState;
  setState: any;
  routeId: number | null;
  routeName: string;
  day: string;
  userLocation: [number, number] | null;
  gpsAccuracy: number | null;
  role: string;
  user?: { username: string; role: string };
  onOpenPos?: (visit: PlannedVisit) => void;
}) {
  const [mode, setMode] = useState<'nearby' | 'unregistered'>('nearby');
  const [localCoords, setLocalCoords] = useState<[number, number] | null>(userLocation);
  const [localAccuracy, setLocalAccuracy] = useState<number | null>(gpsAccuracy);
  const [fetchingGps, setFetchingGps] = useState(false);
  const [gpsError, setGpsError] = useState<string | null>(null);

  // Estado modo Cliente Cercano / Registrado
  const [search, setSearch] = useState('');
  const [selectedClient, setSelectedClient] = useState<ClientData | null>(null);
  const [urgencyNotes, setUrgencyNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Estado modo Cliente No Registrado
  const [newName, setNewName] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [newAddress, setNewAddress] = useState('');
  const [newCity, setNewCity] = useState('');
  const [newNotes, setNewNotes] = useState('');
  const [registerVisitNow, setRegisterVisitNow] = useState(true);

  const authHeaders = useMemo(
    () => ({
      'Content-Type': 'application/json',
      'X-Username': user?.username || '',
      'X-User-Role': role || user?.role || ''
    }),
    [user?.username, role, user?.role]
  );

  const captureGpsNow = () => {
    if (!navigator.geolocation) {
      setGpsError('Este dispositivo no soporta geolocalización GPS.');
      return;
    }
    setFetchingGps(true);
    setGpsError(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocalCoords([pos.coords.latitude, pos.coords.longitude]);
        setLocalAccuracy(typeof pos.coords.accuracy === 'number' ? Math.round(pos.coords.accuracy) : null);
        setFetchingGps(false);
      },
      (err) => {
        setGpsError(err.message || 'No se pudo obtener tu ubicación GPS.');
        setFetchingGps(false);
      },
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 10000 }
    );
  };

  useEffect(() => {
    if (!open) return;
    setFeedback(null);
    setSelectedClient(null);
    setUrgencyNotes('');
    if (userLocation && userLocation[0] !== 0 && userLocation[1] !== 0) {
      setLocalCoords(userLocation);
      setLocalAccuracy(gpsAccuracy);
    } else {
      captureGpsNow();
    }
  }, [open]);

  useEffect(() => {
    if (userLocation && userLocation[0] !== 0 && userLocation[1] !== 0) {
      setLocalCoords(userLocation);
      setLocalAccuracy(gpsAccuracy);
    }
  }, [userLocation, gpsAccuracy]);

  const todayRouteClientIds = useMemo(() => {
    const set = new Set<number>();
    (state.visits || []).forEach((v) => {
      if (v.day === day && (!routeId || v.routeId === routeId)) {
        set.add(v.clientId);
      }
    });
    return set;
  }, [state.visits, day, routeId]);

  const clientsWithDistance = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = (state.clients || []).map((c) => {
      const hasGps = c.lat !== 0 && c.lng !== 0;
      const dist =
        localCoords && hasGps
          ? haversineMeters(localCoords[0], localCoords[1], c.lat, c.lng)
          : null;
      return { client: c, dist };
    });

    const filtered = q
      ? list.filter(
          ({ client }) =>
            client.name.toLowerCase().includes(q) ||
            (client.street || '').toLowerCase().includes(q) ||
            (client.city || '').toLowerCase().includes(q)
        )
      : list;

    filtered.sort((a, b) => {
      if (a.dist !== null && b.dist !== null) return a.dist - b.dist;
      if (a.dist !== null) return -1;
      if (b.dist !== null) return 1;
      return (b.client.salesVolume || 0) - (a.client.salesVolume || 0);
    });

    return filtered.slice(0, 35);
  }, [state.clients, localCoords, search]);

  // Auto-sugerir ciudad para cliente no registrado según el cliente más cercano al GPS
  useEffect(() => {
    if (mode === 'unregistered' && !newCity && clientsWithDistance.length > 0 && clientsWithDistance[0].dist !== null) {
      const nearestCity = clientsWithDistance[0].client.city;
      if (nearestCity && nearestCity !== 'Desconocida' && nearestCity !== 'Sin Ubicación') {
        setNewCity(nearestCity);
      }
    }
  }, [mode, clientsWithDistance, newCity]);

  if (!open) return null;

  const handleConfirmExistingUrgency = async (markAsVisitedAndPos: boolean) => {
    if (!selectedClient || !routeId) return;
    setSubmitting(true);
    setFeedback(null);
    try {
      const res = await apiFetch('/api/planner/unscheduled-visit', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          clientId: selectedClient.id,
          routeId,
          day,
          notes: urgencyNotes.trim(),
          lat: localCoords ? localCoords[0] : undefined,
          lng: localCoords ? localCoords[1] : undefined,
          markAsVisited: markAsVisitedAndPos
        })
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setFeedback({ type: 'error', text: data?.error || 'No se pudo agregar la visita de urgencia.' });
        return;
      }
      if (Array.isArray(data.visits)) {
        setState((prev: AppState) => ({
          ...prev,
          visits: data.visits,
          stateVersion: data.stateVersion || prev.stateVersion
        }));
      }
      if (markAsVisitedAndPos && data.visit && onOpenPos) {
        onOpenPos(data.visit);
      }
      setFeedback({ type: 'success', text: data.message });
      setTimeout(() => {
        onClose();
      }, 900);
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Error de conexión.' });
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmitUnregistered = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) {
      setFeedback({ type: 'error', text: 'Escribe el nombre del cliente o negocio.' });
      return;
    }
    if (!localCoords || (localCoords[0] === 0 && localCoords[1] === 0)) {
      setFeedback({
        type: 'error',
        text: 'Se necesitan tus coordenadas GPS para enviar el reporte. Pulsa "Actualizar GPS" y acepta el permiso de ubicación.'
      });
      return;
    }

    setSubmitting(true);
    setFeedback(null);
    try {
      const res = await apiFetch('/api/planner/unregistered-client-report', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          clientName: newName.trim(),
          phone: newPhone.trim(),
          addressReference: newAddress.trim(),
          city: newCity.trim(),
          notes: newNotes.trim(),
          lat: localCoords[0],
          lng: localCoords[1],
          gpsAccuracy: localAccuracy,
          routeId: routeId || 0,
          day,
          registerVisitNow
        })
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setFeedback({ type: 'error', text: data?.error || 'No se pudo enviar el reporte.' });
        return;
      }
      setState((prev: AppState) => ({
        ...prev,
        visits: Array.isArray(data.visits) ? data.visits : prev.visits,
        unregisteredClientReports: Array.isArray(data.unregisteredClientReports)
          ? data.unregisteredClientReports
          : prev.unregisteredClientReports,
        stateVersion: data.stateVersion || prev.stateVersion
      }));
      setFeedback({ type: 'success', text: data.message });
      setNewName('');
      setNewPhone('');
      setNewAddress('');
      setNewNotes('');
      setTimeout(() => {
        onClose();
      }, 1500);
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Error de conexión al enviar reporte.' });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[2000] bg-slate-900/65 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
      <div className="bg-white rounded-3xl w-full max-w-xl shadow-2xl border border-slate-200 flex flex-col max-h-[92vh] overflow-hidden my-auto">
        {/* Header */}
        <div className="px-5 py-4 bg-gradient-to-r from-amber-600 to-orange-600 text-white flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="p-2 rounded-xl bg-white/20 shrink-0">
              <Zap className="w-5 h-5 text-white" />
            </div>
            <div className="min-w-0">
              <h3 className="font-black text-base leading-tight truncate">
                Cliente sin Programación (Urgencia)
              </h3>
              <p className="text-[11px] text-amber-100 truncate">
                {routeName || 'Ruta activa'} · {day}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-xl bg-white/15 hover:bg-white/25 text-white shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Barra de estado GPS */}
        <div className="px-5 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 min-w-0">
            <MapPin className={`w-4 h-4 shrink-0 ${localCoords ? 'text-emerald-600' : 'text-amber-500'}`} />
            {fetchingGps ? (
              <span className="text-blue-700 font-semibold">Obteniendo ubicación GPS actual...</span>
            ) : localCoords ? (
              <span className="text-slate-700 font-mono text-[11px] truncate">
                <b>GPS:</b> {localCoords[0].toFixed(5)}, {localCoords[1].toFixed(5)}
                {localAccuracy ? ` (±${localAccuracy}m)` : ''}
              </span>
            ) : (
              <span className="text-amber-700 font-semibold">
                {gpsError || 'Sin lectura GPS todavía'}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={captureGpsNow}
            disabled={fetchingGps}
            className="px-2.5 py-1 rounded-lg bg-white border border-slate-300 hover:bg-slate-100 text-slate-700 font-bold text-[11px] flex items-center gap-1 shrink-0"
          >
            <RefreshCw className={`w-3 h-3 ${fetchingGps ? 'animate-spin' : ''}`} />
            Actualizar GPS
          </button>
        </div>

        {/* Pestañas */}
        <div className="px-5 pt-3 pb-1 flex gap-2">
          <button
            type="button"
            onClick={() => {
              setMode('nearby');
              setFeedback(null);
            }}
            className={`flex-1 py-2.5 px-3 rounded-xl text-xs font-black flex items-center justify-center gap-1.5 border transition-all ${
              mode === 'nearby'
                ? 'bg-slate-900 text-white border-slate-900 shadow-xs'
                : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
            }`}
          >
            <Search className="w-3.5 h-3.5" />
            <span>Cercanos / Registrados</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('unregistered');
              setFeedback(null);
            }}
            className={`flex-1 py-2.5 px-3 rounded-xl text-xs font-black flex items-center justify-center gap-1.5 border transition-all ${
              mode === 'unregistered'
                ? 'bg-amber-600 text-white border-amber-600 shadow-xs'
                : 'bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-100'
            }`}
          >
            <UserPlus className="w-3.5 h-3.5" />
            <span>Cliente No Registrado</span>
          </button>
        </div>

        {/* Feedback */}
        {feedback && (
          <div className="px-5 pt-2">
            <div
              className={`p-3 rounded-2xl border text-xs font-bold flex items-center gap-2 ${
                feedback.type === 'success'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  : 'bg-rose-50 border-rose-200 text-rose-800'
              }`}
            >
              {feedback.type === 'success' ? (
                <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
              ) : (
                <AlertTriangle className="w-4 h-4 shrink-0 text-rose-600" />
              )}
              <span>{feedback.text}</span>
            </div>
          </div>
        )}

        {/* Contenido scrollable */}
        <div className="p-5 overflow-y-auto space-y-4 flex-1">
          {mode === 'nearby' ? (
            <>
              <div className="relative">
                <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Buscar cliente cercano o por nombre, calle, ciudad..."
                  className="w-full pl-10 pr-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm outline-none focus:ring-2 focus:ring-amber-500 focus:bg-white"
                />
              </div>

              {!selectedClient ? (
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-[11px] font-bold text-slate-500">
                    <span>
                      {localCoords
                        ? 'Ordenados por cercanía a tu ubicación actual'
                        : 'Directorio de clientes registrados'}
                    </span>
                    <span>{clientsWithDistance.length} mostrados</span>
                  </div>

                  <div className="space-y-2 max-h-[300px] overflow-y-auto pr-1">
                    {clientsWithDistance.map(({ client, dist }) => {
                      const inToday = todayRouteClientIds.has(client.id);
                      const isOnDemand = Boolean(state.clientOverrides?.[client.id]?.onDemand ?? client.onDemand);
                      const nearBadgeColor =
                        dist !== null && dist <= 300
                          ? 'bg-emerald-100 text-emerald-800 border-emerald-200'
                          : dist !== null && dist <= 2000
                          ? 'bg-blue-100 text-blue-800 border-blue-200'
                          : 'bg-slate-100 text-slate-600 border-slate-200';

                      return (
                        <button
                          key={client.id}
                          type="button"
                          onClick={() => setSelectedClient(client)}
                          className="w-full text-left p-3 rounded-2xl border border-slate-200 bg-white hover:border-amber-400 hover:bg-amber-50/40 transition-all flex items-center justify-between gap-2"
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="text-sm font-bold text-slate-900 truncate">{client.name}</span>
                              {isOnDemand && (
                                <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 border border-amber-200 inline-flex items-center gap-0.5">
                                  <Package className="w-2.5 h-2.5" /> Sobre Pedido
                                </span>
                              )}
                              {inToday && (
                                <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-700">
                                  En tu ruta hoy
                                </span>
                              )}
                            </div>
                            <p className="text-xs text-slate-500 truncate mt-0.5">
                              {client.street ? `${client.street}, ` : ''}
                              {client.city}
                            </p>
                          </div>

                          <span className={`text-xs font-black px-2.5 py-1 rounded-xl border shrink-0 ${nearBadgeColor}`}>
                            {fmtDist(dist)}
                          </span>
                        </button>
                      );
                    })}

                    {clientsWithDistance.length === 0 && (
                      <div className="text-center py-6 text-xs text-slate-500 space-y-2">
                        <p>No se encontró ningún cliente registrado con "{search}".</p>
                      </div>
                    )}
                  </div>

                  {/* Acceso rápido a Cliente No Registrado */}
                  <button
                    type="button"
                    onClick={() => {
                      if (search.trim() && !newName) setNewName(search.trim());
                      setMode('unregistered');
                    }}
                    className="w-full p-3 rounded-2xl bg-amber-50 hover:bg-amber-100 border border-amber-300 text-amber-900 text-xs font-black flex items-center justify-center gap-2 transition-colors"
                  >
                    <UserPlus className="w-4 h-4 text-amber-700" />
                    <span>¿No aparece en la lista? Reportar Cliente No Registrado con GPS</span>
                  </button>
                </div>
              ) : (
                /* Confirmación del cliente registrado seleccionado */
                <div className="space-y-4">
                  <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10px] font-black uppercase tracking-wider text-amber-700">
                        Cliente Seleccionado (Urgencia)
                      </span>
                      <button
                        type="button"
                        onClick={() => setSelectedClient(null)}
                        className="text-xs font-bold text-amber-800 hover:underline"
                      >
                        Cambiar cliente
                      </button>
                    </div>
                    <p className="text-base font-black text-slate-900">{selectedClient.name}</p>
                    <p className="text-xs text-slate-600">
                      {selectedClient.street || 'Sin dirección'}, <b>{selectedClient.city}</b>
                    </p>
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Motivo de urgencia / detalle (opcional)
                    </label>
                    <textarea
                      rows={2}
                      value={urgencyNotes}
                      onChange={(e) => setUrgencyNotes(e.target.value)}
                      placeholder="Ej. Cliente habló de urgencia, se quedó sin queso Oaxaca..."
                      className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm outline-none focus:ring-2 focus:ring-amber-500 focus:bg-white resize-none"
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <button
                      type="button"
                      disabled={submitting || !routeId}
                      onClick={() => handleConfirmExistingUrgency(false)}
                      className="py-3 px-4 rounded-xl bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white font-black text-xs flex items-center justify-center gap-2 shadow-sm"
                    >
                      <Navigation className="w-4 h-4" />
                      <span>{submitting ? 'Agregando...' : 'Agregar como Siguiente Parada'}</span>
                    </button>

                    <button
                      type="button"
                      disabled={submitting || !routeId}
                      onClick={() => handleConfirmExistingUrgency(true)}
                      className="py-3 px-4 rounded-xl bg-slate-900 hover:bg-black disabled:opacity-50 text-white font-black text-xs flex items-center justify-center gap-2 shadow-sm"
                    >
                      <ShoppingCart className="w-4 h-4" />
                      <span>{submitting ? 'Registrando...' : 'Registrar Visita + Abrir POS'}</span>
                    </button>
                  </div>
                </div>
              )}
            </>
          ) : (
            /* PESTAÑA 2: CLIENTE NO REGISTRADO (REPORTE A GERENCIA Y ADMIN CON COORDENADAS) */
            <form onSubmit={handleSubmitUnregistered} className="space-y-3.5">
              <div className="p-3.5 rounded-2xl bg-indigo-50 border border-indigo-200 text-xs text-indigo-950 space-y-1.5">
                <div className="font-black flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5">
                    <MapPin className="w-4 h-4 text-indigo-600" />
                    Coordenadas que se enviarán a Gerencia y Admin
                  </span>
                  {localCoords && (
                    <a
                      href={`https://www.google.com/maps?q=${localCoords[0]},${localCoords[1]}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-[11px] font-bold text-indigo-700 hover:underline inline-flex items-center gap-1"
                    >
                      Ver mapa <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                </div>
                {localCoords ? (
                  <p className="font-mono font-bold text-indigo-900">
                    Lat: {localCoords[0].toFixed(6)} · Lng: {localCoords[1].toFixed(6)}
                    {localAccuracy ? ` (Precisión ±${localAccuracy} m)` : ''}
                  </p>
                ) : (
                  <p className="text-rose-700 font-bold">
                    Aún no hay coordenadas GPS. Pulsa "Actualizar GPS" arriba antes de enviar.
                  </p>
                )}
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Nombre del Cliente / Negocio <span className="text-rose-600">*</span>
                </label>
                <div className="relative">
                  <Building2 className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    required
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    placeholder="Ej. Abarrotes La Guadalupana / Cremería Don Pepe"
                    className="w-full pl-9 pr-3 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-sm font-semibold outline-none focus:ring-2 focus:ring-amber-500 focus:bg-white"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Teléfono / WhatsApp</label>
                  <div className="relative">
                    <Phone className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                    <input
                      type="text"
                      value={newPhone}
                      onChange={(e) => setNewPhone(e.target.value)}
                      placeholder="Ej. 395 123 4567"
                      className="w-full pl-9 pr-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-sm outline-none focus:ring-2 focus:ring-amber-500 focus:bg-white"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Ciudad / Zona</label>
                  <input
                    type="text"
                    value={newCity}
                    onChange={(e) => setNewCity(e.target.value)}
                    placeholder="Ej. San Juan de los Lagos"
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-sm outline-none focus:ring-2 focus:ring-amber-500 focus:bg-white"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Dirección o Referencia</label>
                <input
                  type="text"
                  value={newAddress}
                  onChange={(e) => setNewAddress(e.target.value)}
                  placeholder="Calle, colonia, esquina o referencia para ubicarlo en Odoo..."
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-sm outline-none focus:ring-2 focus:ring-amber-500 focus:bg-white"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Notas / Pedido de urgencia</label>
                <textarea
                  rows={2}
                  value={newNotes}
                  onChange={(e) => setNewNotes(e.target.value)}
                  placeholder="Ej. Cliente nuevo sobre carretera, pidió 4 kg panela y quiere visita los martes..."
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-sm outline-none focus:ring-2 focus:ring-amber-500 focus:bg-white resize-none"
                />
              </div>

              <label className="flex items-center gap-2.5 text-xs font-semibold text-slate-700 cursor-pointer bg-slate-50 p-2.5 rounded-xl border border-slate-200">
                <input
                  type="checkbox"
                  checked={registerVisitNow}
                  onChange={(e) => setRegisterVisitNow(e.target.checked)}
                  className="w-4 h-4 rounded text-amber-600 focus:ring-amber-500"
                />
                <span>Registrar también mi visita de urgencia en la ruta de hoy</span>
              </label>

              <button
                type="submit"
                disabled={submitting || !newName.trim() || !localCoords}
                className="w-full py-3 px-4 rounded-xl bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white font-black text-sm flex items-center justify-center gap-2 shadow-md transition-all"
              >
                <Send className="w-4 h-4" />
                <span>
                  {submitting
                    ? 'Enviando reporte a Gerencia y Admin...'
                    : 'Enviar Reporte con Coordenadas a Gerencia y Admin'}
                </span>
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
