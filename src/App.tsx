import React, { useEffect, useState, useRef, lazy, Suspense } from 'react';
import { apiFetch } from './lib/api';
import { flushOfflineQueue, getOfflineQueue, getPendingVisitStatusMap } from './lib/offlineQueue';
import { AppState, PlannedVisit, ClientData } from './types';
import { Truck, Route, LayoutDashboard, Map, Map as MapIcon, Bell, Settings as SettingsIcon, LogOut, CheckCircle2, Navigation, AlertTriangle, RefreshCw, Users, Clock, DollarSign, BarChart3, Factory, ShoppingCart, Layers, Boxes, Activity, PackageCheck, Calculator, FileText, TrendingUp, FolderDown, Headphones } from 'lucide-react';
import { motion } from 'motion/react';

// Subcomponents cargados bajo demanda (Code-Splitting para reducir carga inicial y RAM en móviles/PC)
import ErrorBoundary from './ErrorBoundary';
import { useAuth } from './hooks/useAuth';
import type { CalculatorPrefillPayload } from './components/RecipeCalculatorView';
import { auth } from './lib/firebase';

const DashboardView = lazy(() => import('./components/DashboardView'));
const PlannerView = lazy(() => import('./components/PlannerView'));
const AlertsView = lazy(() => import('./components/AlertsView'));
const SettingsView = lazy(() => import('./components/SettingsView'));
const ZonesView = lazy(() => import('./components/ZonesView'));
const ClientsView = lazy(() => import('./components/ClientsView'));
const ReportsView = lazy(() => import('./components/ReportsView'));
const SalesReportView = lazy(() => import('./components/SalesReportView'));
const LiveRouteMonitor = lazy(() => import('./components/LiveRouteMonitor'));
const CommissionsView = lazy(() => import('./components/CommissionsView'));
const ProductionPipelineView = lazy(() => import('./components/ProductionPipelineView'));
const PurchasesView = lazy(() => import('./components/PurchasesView'));
const SuppliesInventoryView = lazy(() => import('./components/SuppliesInventoryView'));
const ProductionKpisView = lazy(() => import('./components/ProductionKpisView'));
const ProductionForecastView = lazy(() => import('./components/ProductionForecastView'));
const ContabilidadView = lazy(() => import('./components/ContabilidadView'));
const EstadoResultadosView = lazy(() => import('./components/EstadoResultadosView'));
const RecursosHumanosView = lazy(() => import('./components/RecursosHumanosView'));
const ChecadasView = lazy(() => import('./components/ChecadasView'));
const NominaRecibosView = lazy(() =>
  import('./components/NominaRecibosView').then((m) => ({ default: m.NominaRecibosView }))
);
const FormatosView = lazy(() => import('./components/FormatosView'));
const RecipeCalculatorView = lazy(() => import('./components/RecipeCalculatorView'));
const CustomerServiceView = lazy(() => import('./components/CustomerServiceView'));


function App() {
  const { user: fbUser, token, login, logout, loading: fbLoading } = useAuth();
  const [user, setUser] = useState<{ username: string; role: string; extraMenus?: string[]; extraMenusExpiresAt?: string | null } | null>(() => {
    try {
      const stored = localStorage.getItem('offline_user');
      return stored ? JSON.parse(stored) : null;
    } catch { return null; }
  });
  const [loginForm, setLoginForm] = useState({ username: '', password: '' });
  const [loginError, setLoginError] = useState('');
  const [state, setState] = useState<AppState>(() => {
    try {
      const stored = localStorage.getItem('offline_state');
      return stored ? JSON.parse(stored) : { clients: [], visits: [], routes: [], lastSync: null };
    } catch {
      return { clients: [], visits: [], routes: [], lastSync: null };
    }
  });
  const [activeTab, setActiveTab] = useState<'dashboard' | 'planner' | 'atencion_clientes' | 'alerts' | 'clientes' | 'settings' | 'reports' | 'sales_reports' | 'commissions' | 'zones' | 'production' | 'production_lines' | 'recipe_calculator' | 'purchases' | 'supplies_inventory' | 'production_kpis' | 'production_forecast' | 'estado_resultados' | 'contabilidad' | 'recursos_humanos' | 'checadas' | 'nomina' | 'formatos'>('dashboard');
  const [calculatorPrefill, setCalculatorPrefill] = useState<CalculatorPrefillPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [isOffline, setIsOffline] = useState(false);
  const [pendingOfflineCount, setPendingOfflineCount] = useState<number>(() => getOfflineQueue().length);
  const [syncingOfflineQueue, setSyncingOfflineQueue] = useState(false);

  const syncOfflinePending = async () => {
    const queueLen = getOfflineQueue().length;
    if (queueLen === 0) return;
    setSyncingOfflineQueue(true);
    try {
      const { syncedCount, remainingCount } = await flushOfflineQueue(apiFetch);
      setPendingOfflineCount(remainingCount);
      if (syncedCount > 0) {
        fetchDelta();
      }
    } finally {
      setSyncingOfflineQueue(false);
    }
  };

  useEffect(() => {
    const onQueueUpdate = (e: any) => {
      const count = typeof e?.detail?.count === 'number' ? e.detail.count : getOfflineQueue().length;
      setPendingOfflineCount(count);
    };
    window.addEventListener('offline-queue-updated', onQueueUpdate);
    return () => window.removeEventListener('offline-queue-updated', onQueueUpdate);
  }, []);

  const fetchData = () => {
    apiFetch('/api/data?t=' + Date.now(), { cache: 'no-store' })
      .then(r => r.json())
      .then(data => {
        if (data.error === 'Offline') {
          setIsOffline(true);
          setLoading(false);
          return;
        }
        // Proteger cambios hechos sin conexión que aún estén en cola de recuperación
        const pendingMap = getPendingVisitStatusMap();
        if (Object.keys(pendingMap).length > 0 && Array.isArray(data.visits)) {
          data.visits = data.visits.map((v: any) => pendingMap[v.id] ? { ...v, status: pendingMap[v.id] } : v);
        }
        setState(data);
        setLoading(false);
        setIsOffline(false);
        if (getOfflineQueue().length > 0) {
          syncOfflinePending();
        }
      })
      .catch(e => {
        if (e.message === 'Failed to fetch' || e.name === 'TypeError') {
          setIsOffline(true);
        } else {
          if (e && e.message !== 'Failed to fetch' && !(e instanceof SyntaxError)) { console.error(e); }
        }
        setLoading(false);
      });
  };

  const stateRef = useRef(state);
  const deltaInFlightRef = useRef(false);
  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  const fetchDelta = () => {
    if (deltaInFlightRef.current) return;
    deltaInFlightRef.current = true;
    const since = Date.now() - 15 * 60 * 1000; // 15 mins
    const currentVersion = stateRef.current?.stateVersion || 0;
    apiFetch(`/api/data/delta?since=${since}&version=${currentVersion}`, { cache: 'no-store' })
      .then(r => r.json())
      .then(delta => {
        if (delta?.error === 'Offline') {
          setIsOffline(true);
          return;
        }
        setLoading(false);
        setIsOffline(false);

        // Si el servidor confirma que nada cambió, evitar clonar arreglos y re-renderizar toda la app
        const hasVisitUpdates = Array.isArray(delta.visits) && delta.visits.length > 0;
        const hasLogUpdates = Array.isArray(delta.trackingLogs) && delta.trackingLogs.length > 0;
        if (!delta.needsFullSync && (delta.unchanged || (!hasVisitUpdates && !hasLogUpdates))) {
          if (getOfflineQueue().length > 0) {
            syncOfflinePending();
          }
          return;
        }

        const pendingMap = getPendingVisitStatusMap();
        setState(prev => {
          const newVisits = [...prev.visits];
          if (hasVisitUpdates) {
             delta.visits.forEach((dv: any) => {
               const protectedVisit = pendingMap[dv.id] ? { ...dv, status: pendingMap[dv.id] } : dv;
               const idx = newVisits.findIndex(v => v.id === dv.id);
               if (idx >= 0) newVisits[idx] = protectedVisit;
               else newVisits.push(protectedVisit);
             });
          }
          // Sincronizar trackingLogs (Mente Colmena en tiempo real) con búsqueda O(1) en lugar de O(n²)
          let newLogs = prev.trackingLogs || [];
          if (hasLogUpdates) {
            const existingKeys = new Set<string>();
            for (const l of newLogs) {
              if (l.id) existingKeys.add(`id:${l.id}`);
              existingKeys.add(`ts:${l.timestamp}:${l.routeId}`);
            }
            const toAdd: any[] = [];
            delta.trackingLogs.forEach((dl: any) => {
              const idKey = dl.id ? `id:${dl.id}` : '';
              const tsKey = `ts:${dl.timestamp}:${dl.routeId}`;
              if ((idKey && existingKeys.has(idKey)) || existingKeys.has(tsKey)) return;
              if (idKey) existingKeys.add(idKey);
              existingKeys.add(tsKey);
              toAdd.push(dl);
            });
            if (toAdd.length > 0) {
              newLogs = [...newLogs, ...toAdd];
            }
          }

          if (delta.needsFullSync) {
            if (prev.stateVersion && delta.stateVersion && delta.stateVersion < prev.stateVersion) {
              return prev;
            }
            // En full sync reemplazar completamente visits para eliminar visitas obsoletas de rutas deshabilitadas
            const fullVisits = Array.isArray(delta.visits)
              ? delta.visits.map((dv: any) => (pendingMap[dv.id] ? { ...dv, status: pendingMap[dv.id] } : dv))
              : newVisits;
            return {
              ...prev,
              clients: Array.isArray(delta.clients) ? delta.clients : prev.clients,
              visits: fullVisits,
              trackingLogs: Array.isArray(delta.trackingLogs) ? delta.trackingLogs : newLogs,
              unregisteredClientReports: Array.isArray(delta.unregisteredClientReports) ? delta.unregisteredClientReports : prev.unregisteredClientReports,
              users: delta.users || prev.users,
              settings: delta.settings || prev.settings,
              routes: delta.routes || prev.routes,
              routeGeometries: delta.routeGeometries || prev.routeGeometries,
              routeMetrics: delta.routeMetrics || prev.routeMetrics,
              disabledZones: delta.disabledZones || prev.disabledZones,
              clientOverrides: delta.clientOverrides || prev.clientOverrides,
              zoneOverrides: delta.zoneOverrides || prev.zoneOverrides,
              stateVersion: delta.stateVersion || prev.stateVersion,
            };
          }

          return {
            ...prev,
            visits: newVisits,
            trackingLogs: newLogs,
            stateVersion: delta.stateVersion || prev.stateVersion
          };
        });
        if (getOfflineQueue().length > 0) {
          syncOfflinePending();
        }
      })
      .catch(() => {
        setIsOffline(true);
      })
      .finally(() => {
        deltaInFlightRef.current = false;
      });
  };

  useEffect(() => {
    fetchData(); // initial full fetch

    const handleOnline = () => {
      syncOfflinePending();
      fetchDelta();
    };
    const handleVisibilityChange = () => {
      // Al volver a la pestaña/app desde segundo plano, sincronizar al instante
      if (!document.hidden && navigator.onLine) {
        fetchDelta();
      }
    };
    window.addEventListener('online', handleOnline);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    const interval = setInterval(() => {
      // Ahorra batería, datos móviles y CPU del servidor pausando el polling en segundo plano
      if (document.hidden) return;
      if (navigator.onLine) {
        fetchDelta();
      } else {
        setIsOffline(true);
      }
    }, 15000);

    return () => {
      clearInterval(interval);
      window.removeEventListener('online', handleOnline);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, []);

  // Persistencia offline única y con debounce (evita congelar el navegador y exceder cuota de localStorage)
  useEffect(() => {
    if (state.clients.length === 0 && state.visits.length === 0) return;
    const timer = window.setTimeout(() => {
      try {
        const offlineSnapshot = {
          ...state,
          // Conserva los últimos 250 logs en caché local para evitar llenar los 5MB de localStorage
          trackingLogs: Array.isArray(state.trackingLogs) ? state.trackingLogs.slice(-250) : [],
          syncLogs: Array.isArray(state.syncLogs) ? state.syncLogs.slice(-30) : [],
        };
        localStorage.setItem('offline_state', JSON.stringify(offlineSnapshot));
      } catch {
        // Fallback ligero si el dispositivo tiene poco espacio en localStorage
        try {
          localStorage.setItem(
            'offline_state',
            JSON.stringify({
              ...state,
              trackingLogs: [],
              syncLogs: [],
              routeGeometries: {},
            })
          );
        } catch {}
      }
    }, 1200);
    return () => window.clearTimeout(timer);
  }, [state]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();

    const sanitizedUsername = loginForm.username.trim().replace(/[\x00-\x1F\x7F]/g, '');
    const sanitizedPassword = loginForm.password.trim();

    if (!sanitizedUsername || !sanitizedPassword) {
      setLoginError('Por favor, completa ambos campos.');
      return;
    }

    try {
      const res = await apiFetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: sanitizedUsername, password: sanitizedPassword })
      });
      if (res.ok) {
        const data = await res.json();
        if (data.success && data.user) {
          const userInfo = { username: data.user.username, role: data.user.role, extraMenus: data.user.extraMenus || [], extraMenusExpiresAt: data.user.extraMenusExpiresAt || null };
          setUser(userInfo);
          localStorage.setItem('offline_user', JSON.stringify(userInfo));
          setLoginError('');
          setLoginForm({ username: '', password: '' });
          fetchDelta();
          return;
        }
      } else if (res.status === 401) {
        setLoginError('Usuario o contraseña incorrectos');
        return;
      }
    } catch (netErr) {
      console.warn("Server login unreachable, trying offline fallback:", netErr);
    }

    const fallbackUsers = [
      { id: 1, username: 'Administrador', role: 'admin', password: 'Admin.1234' },
      { id: 2, username: 'Supervisor', role: 'supervisor', password: 'Super.1234' },
      { id: 3, username: 'Ruta 1', role: 'operator', password: 'Ruta1.1234' },
      { id: 4, username: 'Ruta 2', role: 'operator', password: 'Ruta2.1234' },
      { id: 5, username: 'Ruta 3', role: 'operator', password: 'Ruta3.1234' },
      { id: 6, username: 'Ruta 4', role: 'operator', password: 'Ruta4.1234' },
      { id: 7, username: 'Ruta 5', role: 'operator', password: 'Ruta5.1234' },
      { id: 8, username: 'Operador Producción', role: 'produccion', password: 'Produccion.1234' },
      { id: 9, username: 'Operador Planta', role: 'produccion', password: 'Produccion.1234' },
      { id: 10, username: 'Operador Línea', role: 'produccion_linea', password: 'Linea.1234' },
      { id: 11, username: 'Auxiliar Contable', role: 'auxiliar_contable', password: 'Contable.1234' },
      { id: 13, username: 'Recursos Humanos', role: 'rh', password: 'Rh.1234' }
    ];

    const usersList = (state?.users && state.users.length > 0) ? state.users : fallbackUsers;
    const foundUser = usersList.find((u: any) => 
      u.username?.toLowerCase() === sanitizedUsername.toLowerCase() && 
      u.password === sanitizedPassword
    );
    
    if (foundUser) {
      const userInfo = { username: foundUser.username, role: foundUser.role, extraMenus: (foundUser as any).extraMenus || [], extraMenusExpiresAt: (foundUser as any).extraMenusExpiresAt || null };
      setUser(userInfo);
      localStorage.setItem('offline_user', JSON.stringify(userInfo));
      setLoginError('');
      setLoginForm({ username: '', password: '' });
    } else {
      setLoginError('Usuario o contraseña incorrectos');
    }
  };

  useEffect(() => {
    if (token && fbUser) {
      apiFetch('/api/auth/role', { headers: { Authorization: 'Bearer ' + token }})
      .then(r => r.json())
      .then(d => {
         const r = d.role || 'user';
         const userInfo = { username: fbUser.email, role: r };
         setUser(userInfo);
         localStorage.setItem('offline_user', JSON.stringify(userInfo));
      }).catch(e => {
        if (e && e.message !== 'Failed to fetch') console.error(e);
      });
    }
  }, [token, fbUser]);

  const handleSignOut = () => {
    logout();
    setUser(null);
    localStorage.removeItem('offline_user');
    setLoginForm({ username: '', password: '' });
    setLoginError('');
  };

  const isAdmin = user?.role === 'admin';
  const isGerencia = user?.role === 'gerencia';
  const isSupervisorRutas = user?.role === 'supervisor_rutas' || user?.role === 'supervisor';
  const isSupervisorProduccion = user?.role === 'supervisor_produccion';
  const isProduccion = user?.role === 'produccion';
  const isProduccionLinea = user?.role === 'produccion_linea';
  const isOperator = user?.role === 'operator';
  const isAuxiliarContable = user?.role === 'auxiliar_contable';
  const isRH = user?.role === 'rh' || user?.role === 'recursos_humanos';

  const canAccessRoutes = (isAdmin || isGerencia || isSupervisorRutas) && !isAuxiliarContable && !isRH;
  const canAccessProduction = (isAdmin || isGerencia || isSupervisorProduccion || isProduccion || isProduccionLinea) && !isAuxiliarContable && !isRH;
  const canAccessProductionLines = canAccessProduction;
  const canAccessPurchases = (isAdmin || isGerencia || isSupervisorProduccion || isProduccion) && !isAuxiliarContable && !isRH;
  const canAccessSupplies = (isAdmin || isGerencia || isSupervisorProduccion || isProduccion) && !isAuxiliarContable && !isRH;
  const canAccessProductionKpis = (isAdmin || isGerencia || isSupervisorProduccion || isProduccion || isProduccionLinea) && !isAuxiliarContable && !isRH;
  const canManageCosts = (isAdmin || isGerencia || isSupervisorProduccion || isProduccion) && !isAuxiliarContable && !isRH;
  const role = user?.role || 'user';
  // Sincronización en tiempo real del usuario activo con state.users
  useEffect(() => {
    if (user?.username && state?.users) {
      const match = state.users.find((u: any) => u.username?.toLowerCase() === user.username.toLowerCase());
      if (match) {
        const extraMenus = match.extraMenus || [];
        const extraMenusExpiresAt = match.extraMenusExpiresAt || null;
        const currentExtra = user.extraMenus || [];
        const currentExp = user.extraMenusExpiresAt || null;
        if (
          JSON.stringify(extraMenus) !== JSON.stringify(currentExtra) ||
          extraMenusExpiresAt !== currentExp
        ) {
          const updated = {
            ...user,
            extraMenus,
            extraMenusExpiresAt
          };
          setUser(updated);
          localStorage.setItem('offline_user', JSON.stringify(updated));
        }
      }
    }
  }, [state?.users]);

  // Verificador de menú o función temporal asignada
  const hasExtraMenu = (menuKey: string) => {
    if (!user?.extraMenus || !Array.isArray(user.extraMenus)) return false;
    if (!user.extraMenus.includes(menuKey)) return false;
    if (user.extraMenusExpiresAt) {
      const today = new Date().toISOString().slice(0, 10);
      if (today > user.extraMenusExpiresAt) return false;
    }
    return true;
  };

  // Banderas de visibilidad que combinan rol base + menús temporales autorizados
  const showDashboard = !isAuxiliarContable && ((canAccessRoutes || isOperator) || hasExtraMenu('dashboard'));
  const showPlanner = !isAuxiliarContable && ((canAccessRoutes || isOperator) || hasExtraMenu('planner'));
  const showAtencionClientes = !isAuxiliarContable && !isRH && ((canAccessRoutes || isOperator) || hasExtraMenu('atencion_clientes'));
  const showClientes = !isAuxiliarContable && (canAccessRoutes || hasExtraMenu('clientes'));
  const showReports = !isAuxiliarContable && (canAccessRoutes || hasExtraMenu('reports'));
  const showAlerts = !isAuxiliarContable && (canAccessRoutes || hasExtraMenu('alerts'));
  const showGroupRoutes = showDashboard || showPlanner || showAtencionClientes || showClientes || showReports || showAlerts;

  const showProductionLines = !isAuxiliarContable && (canAccessProductionLines || hasExtraMenu('production_lines'));
  const showProduction = !isAuxiliarContable && (canAccessProduction || hasExtraMenu('production'));
  const showRecipeCalculator = !isAuxiliarContable && (canAccessProduction || hasExtraMenu('recipe_calculator'));
  const showSupplies = !isAuxiliarContable && (canAccessSupplies || hasExtraMenu('supplies_inventory'));
  const showProductionKpis = !isAuxiliarContable && (canAccessProductionKpis || hasExtraMenu('production_kpis'));
  const showPurchases = !isAuxiliarContable && (canAccessPurchases || hasExtraMenu('purchases'));
  const showProductionForecast = !isAuxiliarContable && (canAccessProduction || hasExtraMenu('production_forecast'));
  const showGroupProduction = showProductionLines || showProduction || showRecipeCalculator || showSupplies || showProductionKpis || showPurchases || showProductionForecast;

  const showSalesReports = !isAuxiliarContable && !isRH && ((canAccessRoutes || isOperator) || hasExtraMenu('sales_reports'));
  const showCommissions = !isAuxiliarContable && (isAdmin || isGerencia || isRH || canAccessRoutes || isOperator || hasExtraMenu('commissions'));
  const showEstadoResultados = !isRH && (isAdmin || isGerencia || isAuxiliarContable || hasExtraMenu('estado_resultados') || hasExtraMenu('contabilidad'));
  const showContabilidad = !isRH && (isAdmin || isGerencia || isAuxiliarContable || hasExtraMenu('contabilidad'));
  const showGroupAdmin = showSalesReports || showCommissions || showEstadoResultados || showContabilidad;

  const showRecursosHumanos = !isAuxiliarContable && (isAdmin || isGerencia || isRH || hasExtraMenu('recursos_humanos') || hasExtraMenu('rh'));
  const showChecadas = !isAuxiliarContable && (isAdmin || isGerencia || isRH || hasExtraMenu('checadas') || hasExtraMenu('rh'));
  const showNomina = !isAuxiliarContable && (isAdmin || isGerencia || isRH || hasExtraMenu('nomina') || hasExtraMenu('rh'));
  const showGroupRH = showRecursosHumanos || showChecadas || showNomina;

  const showZones = !isAuxiliarContable && !isRH && (isAdmin || hasExtraMenu('zones'));
  const showSettings = !isAuxiliarContable && !isRH && (isAdmin || hasExtraMenu('settings'));
  const showGroupSystem = showZones || showSettings;

  // Formatos: disponible para TODOS los perfiles EXCEPTO usuarios de ruta (operator)
  const showFormatos = !isOperator;

  const [loginMode, setLoginMode] = useState<'rutas' | 'produccion' | 'gerencia' | 'rh' | 'all'>('rutas');

  useEffect(() => {
    const preferred = localStorage.getItem('preferred_view');
    if (preferred === 'production' && canAccessProduction) {
      setActiveTab('production');
      localStorage.removeItem('preferred_view');
      return;
    }
    if (user?.role === 'auxiliar_contable') {
      if (activeTab !== 'contabilidad' && activeTab !== 'estado_resultados' && activeTab !== 'formatos') {
        setActiveTab('contabilidad');
      }
    } else if (user?.role === 'rh' || user?.role === 'recursos_humanos') {
      if (activeTab !== 'recursos_humanos' && activeTab !== 'checadas' && activeTab !== 'nomina' && activeTab !== 'formatos') {
        setActiveTab('recursos_humanos');
      }
    } else if (user?.role === 'produccion_linea' || user?.role === 'produccion' || user?.role === 'supervisor_produccion') {
      if (activeTab !== 'formatos' && activeTab !== 'recipe_calculator') {
        setActiveTab('production');
      }
    } else if (user?.role === 'supervisor_rutas' || user?.role === 'supervisor') {
      if (activeTab !== 'formatos' && activeTab !== 'atencion_clientes') {
        setActiveTab('dashboard');
      }
    } else if (user?.role === 'operator') {
      if (!['dashboard', 'planner', 'atencion_clientes', 'sales_reports', 'commissions'].includes(activeTab)) {
        setActiveTab('planner');
      }
    }
  }, [user?.role]);

  if (!user) {
    const rawUsers = (state?.users && state.users.length > 0) ? state.users : [
      { id: 1, username: 'Administrador', role: 'admin' },
      { id: 2, username: 'Gerencia', role: 'gerencia' },
      { id: 3, username: 'Supervisor Rutas', role: 'supervisor_rutas' },
      { id: 4, username: 'Supervisor Planta', role: 'supervisor_produccion' },
      { id: 5, username: 'Operador Producción', role: 'produccion' },
      { id: 6, username: 'Operador Línea', role: 'produccion_linea' },
      { id: 12, username: 'Auxiliar Contable', role: 'auxiliar_contable' },
      { id: 13, username: 'Recursos Humanos', role: 'rh' },
      { id: 7, username: 'Ruta 1', role: 'operator' },
      { id: 8, username: 'Ruta 2', role: 'operator' },
      { id: 9, username: 'Ruta 3', role: 'operator' },
      { id: 10, username: 'Ruta 4', role: 'operator' },
      { id: 11, username: 'Ruta 5', role: 'operator' }
    ];

    const availableUsers = rawUsers.filter((u: any) => {
      if (loginMode === 'rutas') {
        return ['supervisor_rutas', 'supervisor', 'operator', 'gerencia', 'admin'].includes(u.role);
      }
      if (loginMode === 'produccion') {
        return ['supervisor_produccion', 'produccion', 'produccion_linea', 'gerencia', 'admin'].includes(u.role);
      }
      if (loginMode === 'gerencia') {
        return ['gerencia', 'admin', 'auxiliar_contable', 'rh'].includes(u.role);
      }
      if (loginMode === 'rh') {
        return ['rh', 'gerencia', 'admin'].includes(u.role);
      }
      return true;
    });

    return (
      <div className="min-h-screen bg-slate-100 flex items-center justify-center p-4 font-sans text-slate-800">
        <motion.div initial={{opacity:0, y:20}} animate={{opacity:1, y:0}} className="bg-white p-7 rounded-3xl shadow-xl border border-slate-200 max-w-md w-full">
          {/* Logo & Header */}
          <div className="flex flex-col items-center justify-center mb-3">
            <img 
              src="/logo-trujillos.png" 
              alt="Lácteos Trujillos" 
              className="h-16 w-auto object-contain drop-shadow-sm mb-1" 
            />
          </div>
          <h1 className="text-base font-bold text-center mb-0.5 tracking-tight text-slate-900">Distribución & Planta</h1>
          <p className="text-xs text-slate-500 text-center mb-4">
            {loginMode === 'produccion'
              ? 'Supervisión de Planta, Producción y Compras'
              : loginMode === 'gerencia'
              ? 'Panel de Gerencia, Administración y Finanzas'
              : loginMode === 'rh'
              ? 'Padrón de Empleados, Checadas y Nómina'
              : 'Supervisión de Rutas y Choferes'}
          </p>

          {/* Area Selector Tabs */}
          <div className="grid grid-cols-5 gap-1 p-1 bg-slate-100 rounded-xl mb-4 text-[11px] font-bold">
            <button
              type="button"
              onClick={() => { setLoginMode('rutas'); setLoginForm({ username: '', password: '' }); }}
              className={`py-1.5 px-1 rounded-lg transition-all flex items-center justify-center gap-1 ${
                loginMode === 'rutas' ? 'bg-white text-blue-700 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Route className="w-3 h-3 shrink-0" />
              <span>Rutas</span>
            </button>
            <button
              type="button"
              onClick={() => { setLoginMode('produccion'); setLoginForm({ username: '', password: '' }); }}
              className={`py-1.5 px-1 rounded-lg transition-all flex items-center justify-center gap-1 ${
                loginMode === 'produccion' ? 'bg-white text-emerald-700 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Factory className="w-3 h-3 shrink-0" />
              <span>Planta</span>
            </button>
            <button
              type="button"
              onClick={() => { setLoginMode('gerencia'); setLoginForm({ username: '', password: '' }); }}
              className={`py-1.5 px-1 rounded-lg transition-all flex items-center justify-center gap-1 ${
                loginMode === 'gerencia' ? 'bg-white text-purple-700 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <span>Gerencia</span>
            </button>
            <button
              type="button"
              onClick={() => { setLoginMode('rh'); setLoginForm({ username: '', password: '' }); }}
              className={`py-1.5 px-1 rounded-lg transition-all flex items-center justify-center gap-1 ${
                loginMode === 'rh' ? 'bg-white text-indigo-700 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Users className="w-3 h-3 shrink-0" />
              <span>RH</span>
            </button>
            <button
              type="button"
              onClick={() => { setLoginMode('all'); setLoginForm({ username: '', password: '' }); }}
              className={`py-1.5 px-1 rounded-lg transition-all flex items-center justify-center gap-1 ${
                loginMode === 'all' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <span>Todos</span>
            </button>
          </div>
          
          <form onSubmit={handleLogin} className="space-y-3.5 mb-5">
            <div>
              <label className="block text-xs font-bold text-slate-600 uppercase tracking-wider mb-1">
                Usuario / Perfil
              </label>
              <select 
                value={loginForm.username} 
                onChange={e => {
                  setLoginForm({...loginForm, username: e.target.value});
                  setLoginError('');
                }}
                className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 outline-none focus:ring-2 focus:ring-blue-500 font-medium text-slate-700 text-xs"
              >
                <option value="">-- Selecciona tu usuario o rol --</option>
                {availableUsers.map((u: any) => (
                  <option key={u.id || u.username} value={u.username}>
                    {u.username} ({u.role})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-600 uppercase tracking-wider mb-1">Contraseña</label>
              <input 
                type="password"
                value={loginForm.password}
                onChange={e => {
                  setLoginForm({...loginForm, password: e.target.value});
                  setLoginError('');
                }}
                className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 outline-none focus:ring-2 focus:ring-blue-500 font-medium text-slate-700 text-xs"
                placeholder="Ingresa tu contraseña"
              />
            </div>
            {loginError && (
              <div className="p-2.5 bg-red-50 border border-red-200 rounded-xl text-red-600 text-xs font-medium text-center">
                {loginError}
              </div>
            )}
            <button 
              type="submit" 
              className={`w-full py-3 text-white rounded-xl font-bold transition-all shadow-md hover:shadow-lg active:scale-[0.98] text-xs ${
                loginMode === 'produccion' ? 'bg-emerald-600 hover:bg-emerald-700' : loginMode === 'rh' ? 'bg-indigo-600 hover:bg-indigo-700' : loginMode === 'gerencia' ? 'bg-purple-600 hover:bg-purple-700' : 'bg-blue-600 hover:bg-blue-700'
              }`}
            >
              Iniciar Sesión
            </button>
          </form>

          <div className="relative mb-4">
             <div className="absolute inset-0 flex items-center"><div className="w-full border-t border-slate-200"></div></div>
             <div className="relative flex justify-center text-xs"><span className="bg-white px-3 text-slate-400 font-semibold uppercase tracking-wider text-[10px]">Supervisión con Google</span></div>
          </div>

          {/* Dual Clear Supervision Buttons */}
          <div className="space-y-2 text-center">
            <button 
              type="button" 
              onClick={() => {
                localStorage.setItem('preferred_view', 'dashboard');
                login();
              }} 
              className="w-full py-2.5 bg-slate-800 hover:bg-slate-900 text-white rounded-xl font-bold transition-colors shadow-sm flex items-center justify-center gap-2 text-xs"
            >
              <Route className="w-3.5 h-3.5 text-blue-400" />
              <span>Supervisión de Rutas (Google)</span>
            </button>

            <button 
              type="button" 
              onClick={() => {
                localStorage.setItem('preferred_view', 'production');
                login();
              }} 
              className="w-full py-2.5 bg-emerald-800 hover:bg-emerald-900 text-white rounded-xl font-bold transition-colors shadow-sm flex items-center justify-center gap-2 text-xs"
            >
              <Factory className="w-3.5 h-3.5 text-emerald-300" />
              <span>Supervisión de Producción (Google)</span>
            </button>
          </div>
        </motion.div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col md:flex-row font-sans text-slate-800">
      {/* Sidebar / Topbar */}
      <div className="w-full md:w-64 bg-white border-b md:border-b-0 md:border-r border-slate-200 flex flex-col z-20 sticky top-0 md:h-screen shadow-sm md:shadow-none">
        {/* Header with App Title & Mobile User Switcher */}
        <div className="p-3 md:p-5 flex items-center justify-between border-b md:border-b-0 border-slate-100">
          <div className="flex items-center gap-2.5">
            <img 
              src="/logo-trujillos.png" 
              alt="Lácteos Trujillos" 
              className="h-10 w-auto object-contain shrink-0" 
            />
            <div>
              <h1 className="font-bold text-slate-900 leading-tight text-sm md:text-base">Lácteos Trujillos</h1>
              <div className="flex items-center gap-1.5 mt-0.5">
                <span className="text-[10px] md:text-xs font-bold text-emerald-800 bg-emerald-50 px-2 py-0.5 rounded-md border border-emerald-200">
                  {user?.username || role}
                </span>
                <span className="text-[10px] text-slate-400 font-semibold uppercase hidden md:inline">
                  • {role}
                </span>
              </div>
            </div>
          </div>

          {/* Quick Change User / Logout button visible on mobile */}
          <button 
            onClick={handleSignOut} 
            className="flex md:hidden items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-rose-700 bg-rose-50 hover:bg-rose-100 active:bg-rose-200 rounded-xl transition-colors border border-rose-200 shadow-sm"
            title="Cambiar de usuario o cerrar sesión"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Salir / Cambiar</span>
          </button>
        </div>

        {/* Tab Navigation with Clear Visible Labels on Both Mobile & Desktop */}
        <nav className="flex-1 px-3 md:px-4 py-2.5 md:py-2 flex md:flex-col gap-2 md:gap-3 overflow-x-auto md:overflow-y-auto no-scrollbar">
          {/* GRUPO 1: RUTAS Y DISTRIBUCIÓN */}
          {showGroupRoutes && (
            <div className="flex md:flex-col items-center md:items-stretch gap-1 md:gap-1">
              <div className="hidden md:flex items-center gap-1.5 px-3 pt-1 pb-1 text-[10px] font-black uppercase tracking-wider text-blue-600">
                <Truck className="w-3.5 h-3.5" />
                <span>Rutas y Distribución</span>
              </div>

              {/* Ventas */}
              {showDashboard && (
                <button 
                  onClick={() => setActiveTab('dashboard')} 
                  className={`flex items-center gap-2 md:gap-3 px-3.5 md:px-3 py-2 md:py-2.5 rounded-xl text-xs md:text-sm font-bold transition-all whitespace-nowrap shrink-0 ${
                    activeTab === 'dashboard' 
                      ? 'bg-blue-600 text-white shadow-sm' 
                      : 'text-slate-700 hover:bg-blue-50 hover:text-blue-700 bg-slate-50 md:bg-transparent border border-slate-200/60 md:border-transparent'
                  }`}
                >
                  <LayoutDashboard className={`w-4 h-4 md:w-4.5 md:h-4.5 shrink-0 ${activeTab === 'dashboard' ? 'text-white' : 'text-blue-600'}`} />
                  <span>Ventas</span>
                </button>
              )}

              {/* Planificador */}
              {showPlanner && (
                <button 
                  onClick={() => setActiveTab('planner')} 
                  className={`flex items-center gap-2 md:gap-3 px-3.5 md:px-3 py-2 md:py-2.5 rounded-xl text-xs md:text-sm font-bold transition-all whitespace-nowrap shrink-0 ${
                    activeTab === 'planner' 
                      ? 'bg-blue-600 text-white shadow-sm' 
                      : 'text-slate-700 hover:bg-blue-50 hover:text-blue-700 bg-slate-50 md:bg-transparent border border-slate-200/60 md:border-transparent'
                  }`}
                >
                  <Map className={`w-4 h-4 md:w-4.5 md:h-4.5 shrink-0 ${activeTab === 'planner' ? 'text-white' : 'text-blue-600'}`} />
                  <span>Planificador</span>
                </button>
              )}

              {/* Atención a Clientes (Ruteros, Supervisor, Gerencia y Admin) */}
              {showAtencionClientes && (
                <button 
                  onClick={() => setActiveTab('atencion_clientes')} 
                  className={`flex items-center gap-2 md:gap-3 px-3.5 md:px-3 py-2 md:py-2.5 rounded-xl text-xs md:text-sm font-bold transition-all whitespace-nowrap shrink-0 ${
                    activeTab === 'atencion_clientes' 
                      ? 'bg-blue-600 text-white shadow-sm' 
                      : 'text-slate-700 hover:bg-blue-50 hover:text-blue-700 bg-slate-50 md:bg-transparent border border-slate-200/60 md:border-transparent'
                  }`}
                >
                  <Headphones className={`w-4 h-4 md:w-4.5 md:h-4.5 shrink-0 ${activeTab === 'atencion_clientes' ? 'text-white' : 'text-blue-600'}`} />
                  <span>Atención a Clientes</span>
                  {(() => {
                    const opRoute = isOperator && user?.username
                      ? (state.routes || []).find((r) => r.name?.trim().toLowerCase() === user.username.trim().toLowerCase())
                      : null;
                    const pendingExtras = (state.visits || []).filter((v) => {
                      if (!v.isExtra || v.status !== 'PENDIENTE') return false;
                      if (isOperator && opRoute) return v.routeId === opRoute.id;
                      return true;
                    }).length;
                    const pendingUnreg = !isOperator
                      ? (state.unregisteredClientReports || []).filter((r) => r.status === 'PENDIENTE').length
                      : 0;
                    const totalBadge = pendingExtras + pendingUnreg;
                    if (totalBadge === 0) return null;
                    return (
                      <span
                        className={`ml-auto text-[10px] font-black px-1.5 py-0.5 rounded-full ${
                          activeTab === 'atencion_clientes'
                            ? 'bg-blue-800 text-white'
                            : pendingUnreg > 0
                            ? 'bg-rose-600 text-white'
                            : 'bg-amber-100 text-amber-800'
                        }`}
                        title={pendingUnreg > 0 ? `${pendingExtras} extra(s) · ${pendingUnreg} cliente(s) nuevo(s) por registrar en Odoo` : undefined}
                      >
                        {totalBadge}
                      </span>
                    );
                  })()}
                </button>
              )}

              {/* Clientes */}
              {showClientes && (
                <button 
                  onClick={() => setActiveTab('clientes')} 
                  className={`flex items-center gap-2 md:gap-3 px-3.5 md:px-3 py-2 md:py-2.5 rounded-xl text-xs md:text-sm font-bold transition-all whitespace-nowrap shrink-0 ${
                    activeTab === 'clientes' 
                      ? 'bg-blue-600 text-white shadow-sm' 
                      : 'text-slate-700 hover:bg-blue-50 hover:text-blue-700 bg-slate-50 md:bg-transparent border border-slate-200/60 md:border-transparent'
                  }`}
                >
                  <Users className={`w-4 h-4 md:w-4.5 md:h-4.5 shrink-0 ${activeTab === 'clientes' ? 'text-white' : 'text-blue-600'}`} />
                  <span>Clientes</span>
                </button>
              )}

              {/* Histórico GPS */}
              {showReports && (
                <button 
                  onClick={() => setActiveTab('reports')} 
                  className={`flex items-center gap-2 md:gap-3 px-3.5 md:px-3 py-2 md:py-2.5 rounded-xl text-xs md:text-sm font-bold transition-all whitespace-nowrap shrink-0 ${
                    activeTab === 'reports' 
                      ? 'bg-blue-600 text-white shadow-sm' 
                      : 'text-slate-700 hover:bg-blue-50 hover:text-blue-700 bg-slate-50 md:bg-transparent border border-slate-200/60 md:border-transparent'
                  }`}
                >
                  <Clock className={`w-4 h-4 md:w-4.5 md:h-4.5 shrink-0 ${activeTab === 'reports' ? 'text-white' : 'text-blue-600'}`} />
                  <span>Histórico GPS</span>
                </button>
              )}

              {/* Inteligencia */}
              {showAlerts && (
                <button 
                  onClick={() => setActiveTab('alerts')} 
                  className={`flex items-center gap-2 md:gap-3 px-3.5 md:px-3 py-2 md:py-2.5 rounded-xl text-xs md:text-sm font-bold transition-all whitespace-nowrap shrink-0 ${
                    activeTab === 'alerts' 
                      ? 'bg-blue-600 text-white shadow-sm' 
                      : 'text-slate-700 hover:bg-blue-50 hover:text-blue-700 bg-slate-50 md:bg-transparent border border-slate-200/60 md:border-transparent'
                  }`}
                >
                  <Bell className={`w-4 h-4 md:w-4.5 md:h-4.5 shrink-0 ${activeTab === 'alerts' ? 'text-white' : 'text-blue-600'}`} />
                  <span>Inteligencia</span>
                </button>
              )}
            </div>
          )}

          {/* Separador móvil */}
          {showGroupRoutes && showGroupProduction && (
            <div className="w-px h-6 bg-slate-200 my-auto shrink-0 md:hidden" />
          )}

          {/* GRUPO 2: PLANTA Y PRODUCCIÓN */}
          {showGroupProduction && (
            <div className="flex md:flex-col items-center md:items-stretch gap-1 md:gap-1 md:pt-2 md:border-t md:border-slate-100">
              <div className="hidden md:flex items-center gap-1.5 px-3 pt-1 pb-1 text-[10px] font-black uppercase tracking-wider text-indigo-600">
                <Factory className="w-3.5 h-3.5" />
                <span>Planta y Producción</span>
              </div>

              {/* Producción Unificada (3/4 Fases + Empaque + Odoo) */}
              {(showProduction || showProductionLines) && (
                <button 
                  onClick={() => setActiveTab('production')} 
                  className={`flex items-center gap-2 md:gap-3 px-3.5 md:px-3 py-2 md:py-2.5 rounded-xl text-xs md:text-sm font-bold transition-all whitespace-nowrap shrink-0 ${
                    activeTab === 'production' || activeTab === 'production_lines'
                      ? 'bg-indigo-600 text-white shadow-sm' 
                      : 'text-slate-700 hover:bg-indigo-50 hover:text-indigo-700 bg-slate-50 md:bg-transparent border border-slate-200/60 md:border-transparent'
                  }`}
                >
                  <PackageCheck className={`w-4 h-4 md:w-4.5 md:h-4.5 shrink-0 ${activeTab === 'production' || activeTab === 'production_lines' ? 'text-white' : 'text-indigo-600'}`} />
                  <span>Producción</span>
                </button>
              )}

              {/* Calculadora de Recetas */}
              {showRecipeCalculator && (
                <button
                  onClick={() => setActiveTab('recipe_calculator')}
                  className={`flex items-center gap-2 md:gap-3 px-3.5 md:px-3 py-2 md:py-2.5 rounded-xl text-xs md:text-sm font-bold transition-all whitespace-nowrap shrink-0 ${
                    activeTab === 'recipe_calculator'
                      ? 'bg-emerald-600 text-white shadow-sm'
                      : 'text-slate-700 hover:bg-emerald-50 hover:text-emerald-700 bg-slate-50 md:bg-transparent border border-slate-200/60 md:border-transparent'
                  }`}
                >
                  <Calculator className={`w-4 h-4 md:w-4.5 md:h-4.5 shrink-0 ${activeTab === 'recipe_calculator' ? 'text-white' : 'text-emerald-600'}`} />
                  <span>Calculadora Recetas</span>
                </button>
              )}

              {/* Inventario de Insumos */}
              {showSupplies && (
                <button 
                  onClick={() => setActiveTab('supplies_inventory')} 
                  className={`flex items-center gap-2 md:gap-3 px-3.5 md:px-3 py-2 md:py-2.5 rounded-xl text-xs md:text-sm font-bold transition-all whitespace-nowrap shrink-0 ${
                    activeTab === 'supplies_inventory' 
                      ? 'bg-indigo-600 text-white shadow-sm' 
                      : 'text-slate-700 hover:bg-indigo-50 hover:text-indigo-700 bg-slate-50 md:bg-transparent border border-slate-200/60 md:border-transparent'
                  }`}
                >
                  <Boxes className={`w-4 h-4 md:w-4.5 md:h-4.5 shrink-0 ${activeTab === 'supplies_inventory' ? 'text-white' : 'text-indigo-600'}`} />
                  <span>Inventario de Insumos</span>
                </button>
              )}

              {/* KPIs de Producción */}
              {showProductionKpis && (
                <button 
                  onClick={() => setActiveTab('production_kpis')} 
                  className={`flex items-center gap-2 md:gap-3 px-3.5 md:px-3 py-2 md:py-2.5 rounded-xl text-xs md:text-sm font-bold transition-all whitespace-nowrap shrink-0 ${
                    activeTab === 'production_kpis' 
                      ? 'bg-indigo-600 text-white shadow-sm' 
                      : 'text-slate-700 hover:bg-indigo-50 hover:text-indigo-700 bg-slate-50 md:bg-transparent border border-slate-200/60 md:border-transparent'
                  }`}
                >
                  <Activity className={`w-4 h-4 md:w-4.5 md:h-4.5 shrink-0 ${activeTab === 'production_kpis' ? 'text-white' : 'text-indigo-600'}`} />
                  <span>KPIs de Producción</span>
                </button>
              )}

              {/* Compras e Insumos */}
              {showPurchases && (
                <button 
                  onClick={() => setActiveTab('purchases')} 
                  className={`flex items-center gap-2 md:gap-3 px-3.5 md:px-3 py-2 md:py-2.5 rounded-xl text-xs md:text-sm font-bold transition-all whitespace-nowrap shrink-0 ${
                    activeTab === 'purchases' 
                      ? 'bg-indigo-600 text-white shadow-sm' 
                      : 'text-slate-700 hover:bg-indigo-50 hover:text-indigo-700 bg-slate-50 md:bg-transparent border border-slate-200/60 md:border-transparent'
                  }`}
                >
                  <ShoppingCart className={`w-4 h-4 md:w-4.5 md:h-4.5 shrink-0 ${activeTab === 'purchases' ? 'text-white' : 'text-indigo-600'}`} />
                  <span>Compras e Insumos</span>
                </button>
              )}

              {/* Pronóstico y Abasto */}
              {showProductionForecast && (
                <button 
                  onClick={() => setActiveTab('production_forecast')} 
                  className={`flex items-center gap-2 md:gap-3 px-3.5 md:px-3 py-2 md:py-2.5 rounded-xl text-xs md:text-sm font-bold transition-all whitespace-nowrap shrink-0 ${
                    activeTab === 'production_forecast' 
                      ? 'bg-indigo-600 text-white shadow-sm' 
                      : 'text-slate-700 hover:bg-indigo-50 hover:text-indigo-700 bg-slate-50 md:bg-transparent border border-slate-200/60 md:border-transparent'
                  }`}
                >
                  <TrendingUp className={`w-4 h-4 md:w-4.5 md:h-4.5 shrink-0 ${activeTab === 'production_forecast' ? 'text-white' : 'text-indigo-600'}`} />
                  <span>Pronóstico y Abasto</span>
                </button>
              )}
            </div>
          )}

          {/* Separador móvil */}
          {showGroupProduction && showGroupAdmin && (
            <div className="w-px h-6 bg-slate-200 my-auto shrink-0 md:hidden" />
          )}

          {/* GRUPO 3: ADMINISTRACIÓN Y FINANZAS */}
          {showGroupAdmin && (
            <div className="flex md:flex-col items-center md:items-stretch gap-1 md:gap-1 md:pt-2 md:border-t md:border-slate-100">
              <div className="hidden md:flex items-center gap-1.5 px-3 pt-1 pb-1 text-[10px] font-black uppercase tracking-wider text-emerald-700">
                <DollarSign className="w-3.5 h-3.5" />
                <span>Administración y Finanzas</span>
              </div>

              {/* Reportes de Venta */}
              {showSalesReports && (
                <button 
                  onClick={() => setActiveTab('sales_reports')} 
                  className={`flex items-center gap-2 md:gap-3 px-3.5 md:px-3 py-2 md:py-2.5 rounded-xl text-xs md:text-sm font-bold transition-all whitespace-nowrap shrink-0 ${
                    activeTab === 'sales_reports' 
                      ? 'bg-emerald-600 text-white shadow-sm' 
                      : 'text-slate-700 hover:bg-emerald-50 hover:text-emerald-700 bg-slate-50 md:bg-transparent border border-slate-200/60 md:border-transparent'
                  }`}
                >
                  <BarChart3 className={`w-4 h-4 md:w-4.5 md:h-4.5 shrink-0 ${activeTab === 'sales_reports' ? 'text-white' : 'text-emerald-600'}`} />
                  <span>Reportes</span>
                </button>
              )}

              {/* Nómina y Comisiones */}
              {showCommissions && (
                <button 
                  onClick={() => setActiveTab('commissions')} 
                  className={`flex items-center gap-2 md:gap-3 px-3.5 md:px-3 py-2 md:py-2.5 rounded-xl text-xs md:text-sm font-bold transition-all whitespace-nowrap shrink-0 ${
                    activeTab === 'commissions' 
                      ? 'bg-emerald-600 text-white shadow-sm' 
                      : 'text-slate-700 hover:bg-emerald-50 hover:text-emerald-700 bg-slate-50 md:bg-transparent border border-slate-200/60 md:border-transparent'
                  }`}
                >
                  <DollarSign className={`w-4 h-4 md:w-4.5 md:h-4.5 shrink-0 ${activeTab === 'commissions' ? 'text-white' : 'text-emerald-600'}`} />
                  <span>Nómina y Comisiones</span>
                </button>
              )}

              {/* Estado de Resultados */}
              {showEstadoResultados && (
                <button 
                  onClick={() => setActiveTab('estado_resultados')} 
                  className={`flex items-center gap-2 md:gap-3 px-3.5 md:px-3 py-2 md:py-2.5 rounded-xl text-xs md:text-sm font-bold transition-all whitespace-nowrap shrink-0 ${
                    activeTab === 'estado_resultados' 
                      ? 'bg-emerald-600 text-white shadow-sm' 
                      : 'text-slate-700 hover:bg-emerald-50 hover:text-emerald-700 bg-slate-50 md:bg-transparent border border-slate-200/60 md:border-transparent'
                  }`}
                >
                  <BarChart3 className={`w-4 h-4 md:w-4.5 md:h-4.5 shrink-0 ${activeTab === 'estado_resultados' ? 'text-white' : 'text-emerald-600'}`} />
                  <span>Estado de Resultados</span>
                </button>
              )}

              {/* Contabilidad y Balances */}
              {showContabilidad && (
                <button 
                  onClick={() => setActiveTab('contabilidad')} 
                  className={`flex items-center gap-2 md:gap-3 px-3.5 md:px-3 py-2 md:py-2.5 rounded-xl text-xs md:text-sm font-bold transition-all whitespace-nowrap shrink-0 ${
                    activeTab === 'contabilidad' 
                      ? 'bg-emerald-600 text-white shadow-sm' 
                      : 'text-slate-700 hover:bg-emerald-50 hover:text-emerald-700 bg-slate-50 md:bg-transparent border border-slate-200/60 md:border-transparent'
                  }`}
                >
                  <Calculator className={`w-4 h-4 md:w-4.5 md:h-4.5 shrink-0 ${activeTab === 'contabilidad' ? 'text-white' : 'text-emerald-600'}`} />
                  <span>Contabilidad</span>
                </button>
              )}
            </div>
          )}

          {/* Separador móvil */}
          {(showGroupRoutes || showGroupProduction || showGroupAdmin) && showGroupSystem && (
            <div className="w-px h-6 bg-slate-200 my-auto shrink-0 md:hidden" />
          )}

          {/* GRUPO RH: RECURSOS HUMANOS */}
          {showGroupRH && (
            <div className="flex md:flex-col items-center md:items-stretch gap-1 md:gap-1 md:pt-2 md:border-t md:border-slate-100">
              <div className="hidden md:flex items-center gap-1.5 px-3 pt-1 pb-1 text-[10px] font-black uppercase tracking-wider text-slate-500">
                <Users className="w-3.5 h-3.5" />
                <span>Recursos Humanos</span>
              </div>

              {showRecursosHumanos && (
                <button 
                  onClick={() => setActiveTab('recursos_humanos')} 
                  className={`flex items-center gap-2 md:gap-3 px-3.5 md:px-3 py-2 md:py-2.5 rounded-xl text-xs md:text-sm font-bold transition-all whitespace-nowrap shrink-0 ${
                    activeTab === 'recursos_humanos' 
                      ? 'bg-indigo-600 text-white shadow-sm' 
                      : 'text-slate-700 hover:bg-indigo-50 hover:text-indigo-700 bg-slate-50 md:bg-transparent border border-slate-200/60 md:border-transparent'
                  }`}
                >
                  <Users className={`w-4 h-4 md:w-4.5 md:h-4.5 shrink-0 ${activeTab === 'recursos_humanos' ? 'text-white' : 'text-indigo-600'}`} />
                  <span>Padrón RH</span>
                </button>
              )}

              {showChecadas && (
                <button 
                  onClick={() => setActiveTab('checadas')} 
                  className={`flex items-center gap-2 md:gap-3 px-3.5 md:px-3 py-2 md:py-2.5 rounded-xl text-xs md:text-sm font-bold transition-all whitespace-nowrap shrink-0 ${
                    activeTab === 'checadas' 
                      ? 'bg-indigo-600 text-white shadow-sm' 
                      : 'text-slate-700 hover:bg-indigo-50 hover:text-indigo-700 bg-slate-50 md:bg-transparent border border-slate-200/60 md:border-transparent'
                  }`}
                >
                  <Clock className={`w-4 h-4 md:w-4.5 md:h-4.5 shrink-0 ${activeTab === 'checadas' ? 'text-white' : 'text-indigo-600'}`} />
                  <span>Checadas</span>
                </button>
              )}

              {showNomina && (
                <button 
                  onClick={() => setActiveTab('nomina')} 
                  className={`flex items-center gap-2 md:gap-3 px-3.5 md:px-3 py-2 md:py-2.5 rounded-xl text-xs md:text-sm font-bold transition-all whitespace-nowrap shrink-0 ${
                    activeTab === 'nomina' 
                      ? 'bg-indigo-600 text-white shadow-sm' 
                      : 'text-slate-700 hover:bg-indigo-50 hover:text-indigo-700 bg-slate-50 md:bg-transparent border border-slate-200/60 md:border-transparent'
                  }`}
                >
                  <FileText className={`w-4 h-4 md:w-4.5 md:h-4.5 shrink-0 ${activeTab === 'nomina' ? 'text-white' : 'text-indigo-600'}`} />
                  <span>Nómina & Recibos</span>
                </button>
              )}
            </div>
          )}

          {/* GRUPO DOCUMENTOS: FORMATOS (TODOS EXCEPTO RUTAS) */}
          {showFormatos && (
            <>
              {(showGroupRoutes || showGroupProduction || showGroupAdmin || showGroupRH) && (
                <div className="w-px h-6 bg-slate-200 my-auto shrink-0 md:hidden" />
              )}
              <div className="flex md:flex-col items-center md:items-stretch gap-1 md:gap-1 md:pt-2 md:border-t md:border-slate-100">
                <div className="hidden md:flex items-center gap-1.5 px-3 pt-1 pb-1 text-[10px] font-black uppercase tracking-wider text-teal-600">
                  <FolderDown className="w-3.5 h-3.5" />
                  <span>Documentos</span>
                </div>

                <button
                  onClick={() => setActiveTab('formatos')}
                  className={`flex items-center gap-2 md:gap-3 px-3.5 md:px-3 py-2 md:py-2.5 rounded-xl text-xs md:text-sm font-bold transition-all whitespace-nowrap shrink-0 ${
                    activeTab === 'formatos'
                      ? 'bg-teal-600 text-white shadow-sm'
                      : 'text-slate-700 hover:bg-teal-50 hover:text-teal-700 bg-slate-50 md:bg-transparent border border-slate-200/60 md:border-transparent'
                  }`}
                >
                  <FolderDown className={`w-4 h-4 md:w-4.5 md:h-4.5 shrink-0 ${activeTab === 'formatos' ? 'text-white' : 'text-teal-600'}`} />
                  <span>Formatos</span>
                </button>
              </div>
            </>
          )}

          {/* GRUPO 4: SISTEMA Y AJUSTES */}
          {showGroupSystem && (
            <div className="flex md:flex-col items-center md:items-stretch gap-1 md:gap-1 md:pt-2 md:border-t md:border-slate-100">
              <div className="hidden md:flex items-center gap-1.5 px-3 pt-1 pb-1 text-[10px] font-black uppercase tracking-wider text-slate-500">
                <SettingsIcon className="w-3.5 h-3.5" />
                <span>Sistema</span>
              </div>

              {/* Zonas */}
              {showZones && (
                <button 
                  onClick={() => setActiveTab('zones')} 
                  className={`flex items-center gap-2 md:gap-3 px-3.5 md:px-3 py-2 md:py-2.5 rounded-xl text-xs md:text-sm font-bold transition-all whitespace-nowrap shrink-0 ${
                    activeTab === 'zones' 
                      ? 'bg-slate-800 text-white shadow-sm' 
                      : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900 bg-slate-50 md:bg-transparent border border-slate-200/60 md:border-transparent'
                  }`}
                >
                  <MapIcon className={`w-4 h-4 md:w-4.5 md:h-4.5 shrink-0 ${activeTab === 'zones' ? 'text-white' : 'text-slate-600'}`} />
                  <span>Zonas</span>
                </button>
              )}

              {/* Ajustes */}
              {showSettings && (
                <button 
                  onClick={() => setActiveTab('settings')} 
                  className={`flex items-center gap-2 md:gap-3 px-3.5 md:px-3 py-2 md:py-2.5 rounded-xl text-xs md:text-sm font-bold transition-all whitespace-nowrap shrink-0 ${
                    activeTab === 'settings' 
                      ? 'bg-slate-800 text-white shadow-sm' 
                      : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900 bg-slate-50 md:bg-transparent border border-slate-200/60 md:border-transparent'
                  }`}
                >
                  <SettingsIcon className={`w-4 h-4 md:w-4.5 md:h-4.5 shrink-0 ${activeTab === 'settings' ? 'text-white' : 'text-slate-600'}`} />
                  <span>Ajustes</span>
                </button>
              )}
            </div>
          )}
        </nav>

        {/* User Card on Desktop Sidebar */}
        <div className="p-4 mt-auto border-t border-slate-100 hidden md:block">
          <div className="px-3 py-2.5 mb-2.5 bg-slate-50 rounded-xl border border-slate-100">
            <span className="text-[10px] text-slate-400 uppercase font-bold tracking-wider block">Sesión iniciada como:</span>
            <span className="text-sm font-bold text-slate-800 block truncate">{user?.username}</span>
            <div className="flex items-center gap-1.5 mt-0.5 flex-wrap">
              <span className="text-[11px] text-blue-600 font-semibold uppercase">{role}</span>
              {user?.extraMenus && user.extraMenus.length > 0 && (
                <span className="text-[10px] font-bold text-indigo-700 bg-indigo-50 px-1.5 py-0.5 rounded border border-indigo-200">
                  +{user.extraMenus.length} extra
                </span>
              )}
            </div>
          </div>
          <button 
            onClick={handleSignOut} 
            className="w-full flex items-center justify-center gap-2 py-2.5 px-3 text-xs font-bold text-rose-700 bg-rose-50 hover:bg-rose-100 active:bg-rose-200 rounded-xl transition-colors border border-rose-200 shadow-sm"
            title="Cambiar de usuario o cerrar sesión"
          >
            <LogOut className="w-4 h-4" />
            <span>Cerrar Sesión / Cambiar</span>
          </button>
        </div>
      </div>

      {/* Main Content */}
      <div className="flex-1 overflow-auto bg-slate-50 relative">
        {isOffline && (
          <div className="bg-amber-100 border-b border-amber-200 text-amber-900 px-4 py-2 flex flex-wrap items-center justify-center gap-2 text-xs sm:text-sm font-medium">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>
              Modo Sin Conexión — Puedes seguir trabajando en ruta; tus entregas y ubicaciones se guardan localmente
              {pendingOfflineCount > 0 ? ` (${pendingOfflineCount} por recuperar al volver señal)` : ''}.
            </span>
          </div>
        )}
        {!isOffline && pendingOfflineCount > 0 && (
          <div className="bg-blue-50 border-b border-blue-200 text-blue-900 px-4 py-2 flex flex-wrap items-center justify-center gap-3 text-xs sm:text-sm font-medium">
            <RefreshCw className={`w-4 h-4 shrink-0 ${syncingOfflineQueue ? 'animate-spin' : ''}`} />
            <span>
              Conexión restablecida: {pendingOfflineCount} registro(s) guardados sin conexión listos para sincronizar.
            </span>
            <button
              type="button"
              onClick={syncOfflinePending}
              disabled={syncingOfflineQueue}
              className="px-3 py-1 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-xs font-bold disabled:opacity-50"
            >
              {syncingOfflineQueue ? 'Recuperando...' : 'Recuperar ahora'}
            </button>
          </div>
        )}
        <div className="p-4 md:p-8 max-w-6xl mx-auto min-h-full">
          {loading ? (
            <div className="flex items-center justify-center h-full text-slate-400 gap-2">
              <RefreshCw className="w-5 h-5 animate-spin" /> Cargando datos...
            </div>
          ) : (
            <ErrorBoundary>
              <Suspense
                fallback={
                  <div className="flex items-center justify-center py-20 text-slate-500 gap-2.5 text-sm font-medium">
                    <RefreshCw className="w-5 h-5 animate-spin text-blue-600" />
                    <span>Cargando módulo...</span>
                  </div>
                }
              >
              {activeTab === 'dashboard' && showDashboard && <DashboardView state={state} role={role} user={user} />}
              {activeTab === 'planner' && showPlanner && <PlannerView state={state} role={role} user={user} setState={setState} />}
              {activeTab === 'atencion_clientes' && showAtencionClientes && (
                <CustomerServiceView
                  state={state}
                  setState={setState}
                  role={role}
                  user={user}
                  onGoToPlanner={() => setActiveTab('planner')}
                />
              )}
              {activeTab === 'clientes' && showClientes && <ClientsView state={state} setState={setState} role={role} user={user} />}
              {activeTab === 'reports' && showReports && (
                <>
                  {canAccessRoutes && (
                    <LiveRouteMonitor state={state} setState={setState} />
                  )}
                  <ReportsView state={state} />
                </>
              )}
              {activeTab === 'sales_reports' && showSalesReports && <SalesReportView state={state} role={role} user={user} />}
              {activeTab === 'commissions' && showCommissions && <CommissionsView token={token!} state={state} role={role} user={user} />}
              {activeTab === 'estado_resultados' && showEstadoResultados && <EstadoResultadosView token={token!} state={state} role={role} user={user} />}
              {activeTab === 'contabilidad' && showContabilidad && <ContabilidadView token={token!} state={state} role={role} user={user} />}
              {activeTab === 'alerts' && showAlerts && <AlertsView state={state} setState={setState} />}
              {activeTab === 'settings' && showSettings && <SettingsView state={state} setState={setState} />}
              {activeTab === 'zones' && showZones && <ZonesView state={state} setState={setState} />}
              {(activeTab === 'production' || activeTab === 'production_lines') && (showProduction || showProductionLines) && (
                <ProductionPipelineView
                  role={role}
                  user={user}
                  state={state}
                  calculatorPrefill={calculatorPrefill}
                  onClearCalculatorPrefill={() => setCalculatorPrefill(null)}
                  onOpenCalculator={() => setActiveTab('recipe_calculator')}
                />
              )}
              {activeTab === 'recipe_calculator' && showRecipeCalculator && (
                <RecipeCalculatorView
                  role={role}
                  user={user}
                  onSendToCapture={(payload) => {
                    setCalculatorPrefill(payload);
                    setActiveTab('production');
                  }}
                />
              )}
              {activeTab === 'supplies_inventory' && showSupplies && <SuppliesInventoryView role={role} user={user} state={state} />}
              {activeTab === 'production_kpis' && showProductionKpis && <ProductionKpisView role={role} user={user} state={state} />}
              {activeTab === 'purchases' && showPurchases && <PurchasesView role={role} user={user} state={state} />}
              {activeTab === 'production_forecast' && showProductionForecast && <ProductionForecastView role={role} user={user} state={state} />}
              {activeTab === 'recursos_humanos' && showRecursosHumanos && <RecursosHumanosView token={token!} role={role} user={user} />}
              {activeTab === 'checadas' && showChecadas && <ChecadasView token={token!} role={role} user={user} />}
              {activeTab === 'nomina' && showNomina && <NominaRecibosView token={token!} role={role} user={user} />}
              {activeTab === 'formatos' && showFormatos && <FormatosView role={role} user={user} />}
              </Suspense>
            </ErrorBoundary>
          )}
        </div>
      </div>
    </div>
  );
}

export default App;
