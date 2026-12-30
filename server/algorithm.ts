import { fetchClients, fetchRoutes, fetchRecentSales } from './odoo.ts';
import {
  buildMicrozoneClusters,
  haversineMeters,
  optimizeRouteOrderWithRoads,
  RoadRouteMetrics
} from './roadRoutingService.ts';
export const DEPOT = { lat: 20.3831, lng: -99.9828 };
export const DAYS = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];



function nearestNeighborTSP(clients, startLat, startLng) {
  if (clients.length === 0) return [];
  const unvisited = [...clients];
  const route = [];
  let currentLat = startLat;
  let currentLng = startLng;

  while (unvisited.length > 0) {
    let nearestIdx = 0;
    let minDistance = Infinity;
    
    for (let i = 0; i < unvisited.length; i++) {
      const c = unvisited[i];
      let d = Math.sqrt(Math.pow(currentLat - c.lat, 2) + Math.pow(currentLng - c.lng, 2));
      
      if (d < minDistance) {
        minDistance = d;
        nearestIdx = i;
      }
    }
    const nextClient = unvisited.splice(nearestIdx, 1)[0];
    route.push(nextClient);
    currentLat = nextClient.lat;
    currentLng = nextClient.lng;
  }
  
  // 2-opt optimization to remove crosses
  let improved = true;
  while (improved) {
      improved = false;
      for (let i = 1; i < route.length - 2; i++) {
          for (let j = i + 1; j < route.length - 1; j++) {
              const p1 = route[i-1];
              const p2 = route[i];
              const p3 = route[j];
              const p4 = route[j+1];
              
              const d1 = Math.sqrt(Math.pow(p1.lat - p2.lat, 2) + Math.pow(p1.lng - p2.lng, 2));
              const d2 = Math.sqrt(Math.pow(p3.lat - p4.lat, 2) + Math.pow(p3.lng - p4.lng, 2));
              
              const d3 = Math.sqrt(Math.pow(p1.lat - p3.lat, 2) + Math.pow(p1.lng - p3.lng, 2));
              const d4 = Math.sqrt(Math.pow(p2.lat - p4.lat, 2) + Math.pow(p2.lng - p4.lng, 2));
              
              if (d3 + d4 < d1 + d2) {
                  const temp = [];
                  for (let k = j; k >= i; k--) {
                      temp.push(route[k]);
                  }
                  for (let k = i; k <= j; k++) {
                      route[k] = temp[k - i];
                  }
                  improved = true;
              }
          }
      }
  }

  return route;
}

export async function generateMasterPlan(
  existingRoutes: any[] = [],
  clientOverrides: Record<string, any> = {},
  disabledZones: string[] = [],
  existingVisits: any[] = [],
  zoneOverrides: Record<string, any> = {},
  authoritativeRouteStatuses: Record<string, { isAuthorized: boolean; isDelivery: boolean; activeDays?: string[] }> | null = null
) {
  const logs = [];
  const addLog = (type, message) => {
    logs.push({
      id: Math.random().toString(36).substr(2, 9),
      timestamp: (/* @__PURE__ */ new Date()).toISOString(),
      type,
      message
    });
  };
  addLog("info", "Iniciando sincronizaci\xF3n con Odoo...");
  const [rawClients, rawRoutes, rawSales] = await Promise.all([
    fetchClients(),
    fetchRoutes(),
    fetchRecentSales()
  ]);
  addLog("success", `Datos descargados: ${rawClients.length} clientes, ${rawRoutes.length} rutas, ${rawSales.length} ventas recientes.`);
  const hasAuthStatuses = !!(authoritativeRouteStatuses && Object.keys(authoritativeRouteStatuses).length > 0);
  const hasKnownConfig = existingRoutes.length > 0 || hasAuthStatuses;
  const normalizeRouteDays = (raw: any): string[] | undefined => {
    if (!Array.isArray(raw)) return undefined;
    const set = new Set(raw.filter((d: any) => DAYS.includes(String(d))));
    return DAYS.filter((d) => set.has(d));
  };
  const routes = rawRoutes.map((r) => {
    const rIdStr = String(r.id);
    const rNameLower = String(r.name || '').trim().toLowerCase();
    const sheetSt = hasAuthStatuses
      ? (authoritativeRouteStatuses![rIdStr] || authoritativeRouteStatuses![r.name] || authoritativeRouteStatuses![rNameLower])
      : undefined;
    const existing = existingRoutes.find((er) =>
      String(er.id) === rIdStr ||
      (er.name && r.name && String(er.name).trim().toLowerCase() === rNameLower)
    );
    const isDelivery = sheetSt !== undefined
      ? Boolean(sheetSt.isDelivery)
      : existing && existing.isDelivery !== undefined
      ? Boolean(existing.isDelivery)
      : !hasKnownConfig;
    const isAuthorized = sheetSt !== undefined
      ? Boolean(sheetSt.isAuthorized)
      : existing && existing.isAuthorized !== undefined
      ? Boolean(existing.isAuthorized)
      : !hasKnownConfig;
    const sheetDays = sheetSt && sheetSt.activeDays !== undefined ? normalizeRouteDays(sheetSt.activeDays) : undefined;
    const existingDays = existing && existing.activeDays !== undefined ? normalizeRouteDays(existing.activeDays) : undefined;
    const activeDays = sheetDays !== undefined
      ? sheetDays
      : existingDays !== undefined
      ? existingDays
      : [...DAYS];
    return {
      id: r.id,
      name: r.name,
      isDelivery,
      isAuthorized,
      activeDays
    };
  });
  const activeRouteNames = routes.filter((r) => r.isDelivery && r.isAuthorized && r.activeDays.length > 0).map((r) => r.name);
  const excludedRouteNames = routes.filter((r) => !r.isDelivery || !r.isAuthorized || r.activeDays.length === 0).map((r) => r.name);
  const routesWithInactiveDays = routes
    .filter((r) => r.isDelivery && r.isAuthorized && r.activeDays.length > 0 && r.activeDays.length < DAYS.length)
    .map((r) => {
      const inactive = DAYS.filter((d) => !r.activeDays.includes(d));
      return `${r.name} (inactiva: ${inactive.join(', ')})`;
    });
  addLog(
    "info",
    `Ajustes de rutas aplicados — Activas de reparto (${activeRouteNames.length}): ${activeRouteNames.join(', ') || 'Ninguna'} | Excluidas (${excludedRouteNames.length}): ${excludedRouteNames.join(', ') || 'Ninguna'}${routesWithInactiveDays.length > 0 ? ` | Días inactivos: ${routesWithInactiveDays.join('; ')}` : ''}`
  );
  const MX_OFFSET_MS = -6 * 60 * 60 * 1000;
  const nowUtcMs = Date.now();
  const nowMx = new Date(nowUtcMs + MX_OFFSET_MS);
  const currentDayMx = nowMx.getUTCDay();
  const daysSinceMonday = currentDayMx === 0 ? 6 : currentDayMx - 1;
  // Lunes 00:00:00 hora México (UTC-6) expresado en timestamp UTC (= Lunes 06:00:00 UTC)
  const startOfWeekUtcMs = Date.UTC(
    nowMx.getUTCFullYear(),
    nowMx.getUTCMonth(),
    nowMx.getUTCDate() - daysSinceMonday,
    6,
    0,
    0,
    0
  );
  const parseOdooOrderUtcMs = (rawDate: any): number => {
    if (!rawDate) return NaN;
    const str = String(rawDate).trim();
    if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(str)) {
      return Date.parse(str.replace(' ', 'T') + 'Z');
    }
    return Date.parse(str);
  };
  const salesByClient: Record<number, { volume: number; orderCount: number; boughtThisWeek: boolean; boughtDaysSet: Set<string> }> = {};
  rawSales.forEach((s) => {
    if (s.partner_id && s.partner_id[0]) {
      const cId = s.partner_id[0];
      if (!salesByClient[cId]) {
        salesByClient[cId] = { volume: 0, orderCount: 0, boughtThisWeek: false, boughtDaysSet: new Set<string>() };
      }
      salesByClient[cId].volume += s.amount_total;
      salesByClient[cId].orderCount += 1;
      const orderUtcMs = parseOdooOrderUtcMs(s.date_order);
      if (!isNaN(orderUtcMs) && orderUtcMs >= startOfWeekUtcMs) {
        salesByClient[cId].boughtThisWeek = true;
        const orderMx = new Date(orderUtcMs + MX_OFFSET_MS);
        const mxDow = orderMx.getUTCDay(); // 1=Lunes .. 6=Sábado
        if (mxDow >= 1 && mxDow <= 6) {
          salesByClient[cId].boughtDaysSet.add(DAYS[mxDow - 1]);
        }
      }
    }
  });
  const KNOWN_CITIES = [
    { name: "Guadalajara", lat: 20.6596, lng: -103.3496 },
    { name: "Zona Metropolitana AGS", lat: 21.8852, lng: -102.2915 },
    // Aguascalientes
    { name: "San Juan de los Lagos", lat: 21.2447, lng: -102.333 },
    { name: "Encarnaci\xF3n de D\xEDaz", lat: 21.5269, lng: -102.2405 },
    { name: "Zona Metropolitana AGS", lat: 21.961, lng: -102.3438 },
    // Jesús María
    
    { name: "Zona Metropolitana AGS", lat: 21.8464, lng: -102.7186 },
    // Zacatecas
    { name: "Zacatecas", lat: 22.4285, lng: -102.2486 }, // Luis Moya
    { name: "Zacatecas", lat: 22.5699, lng: -102.2536 }, // Ojocaliente

    // Calvillo
    { name: "Zona Metropolitana AGS", lat: 22.2272, lng: -102.3161 },
    // Rincón de Romos
    { name: "Zona Metropolitana AGS", lat: 22.1462, lng: -102.2775 },
    // Pabellón de Arteaga
    { name: "Zona Metropolitana AGS", lat: 22.0747, lng: -102.2703 },
    // San Francisco de los Romo
    { name: "Zona Metropolitana AGS", lat: 22.1506, lng: -102.4158 },
    // San José de Gracia
    { name: "Zona Metropolitana AGS", lat: 22.2272, lng: -102.1794 },
    // Tepezalá
    { name: "Zona Metropolitana AGS", lat: 22.2383, lng: -102.0892 },
    // Asientos
    { name: "Zona Metropolitana AGS", lat: 22.3664, lng: -102.3 },
    // Cosío
    { name: "Zona Metropolitana AGS", lat: 21.9189, lng: -101.9658 },
    // El Llano
    { name: "San Miguel el Alto", lat: 21.0294, lng: -102.4042 },
    { name: "Jalostotitl\xE1n", lat: 21.1213, lng: -102.4658 },
    { name: "Lagos de Moreno", lat: 21.3551, lng: -101.9304 },
    { name: "Yahualica", lat: 21.1319, lng: -102.9017 },
    { name: "Tepatitl\xE1n", lat: 20.8066, lng: -102.7601 },
    { name: "Arandas", lat: 20.7047, lng: -102.3467 },
    { name: "Arandas", lat: 20.605, lng: -102.22 }, // Jesús María, Jalisco (región Arandas / Altos Sur)
    { name: "Valle de Guadalupe", lat: 21.0867, lng: -102.5513 },
    { name: "Ojocaliente", lat: 22.648, lng: -102.2881 }
  ];
  function getCityFromCoords(lat: number, lng: number, fallback?: string) {
    const agsMunis = ["aguascalientes", "asientos", "calvillo", "cosío", "cosio", "el llano", "pabellón de arteaga", "pabellon de arteaga", "rincón de romos", "rincon de romos", "san francisco de los romo", "san josé de gracia", "san jose de gracia", "tepezalá", "tepezala"];

    // 1. Las coordenadas GPS mandan de forma estricta:
    if (lat && lng) {
      // Región Jesús María / Arandas, Jalisco (al sur de San Juan de los Lagos, Latitud < 21.0)
      if (lat >= 20.4 && lat <= 20.98 && lng >= -102.6 && lng <= -102.0) {
        return "Arandas";
      }

      // Región Aguascalientes Metropolitana (estrictamente al norte, Latitud >= 21.75)
      if (lat >= 21.75 && lat <= 22.4 && lng >= -102.5 && lng <= -102.0) {
        return "Zona Metropolitana AGS";
      }

      let closest = null;
      let minD = Infinity;
      for (let c of KNOWN_CITIES) {
        let d = Math.sqrt(Math.pow(c.lat - lat, 2) + Math.pow(c.lng - lng, 2)) * 111;
        if (d < minD) {
          minD = d;
          closest = c;
        }
      }
      if (closest && minD < 30) {
        // Blindaje: Nunca clasificar como AGS si está al sur de San Juan (lat < 21.4)
        if (closest.name === "Zona Metropolitana AGS" && lat < 21.4) {
          return "Arandas";
        }
        return closest.name;
      }

      // Región Zacatecas por coordenadas (norte de Aguascalientes)
      if (lat >= 22.4 && lat <= 25.0 && lng >= -104.5 && lng <= -100.5) {
        return "Zacatecas";
      }
    }

    // 2. Fallback de texto si no hay GPS preciso:
    if (fallback) {
      const fbLow = fallback.toLowerCase();
      // Distinguir Jesús María, Jalisco vs Jesús María, Aguascalientes
      if (fbLow.includes("jesus maria") || fbLow.includes("jesús maría")) {
        if (lat && lat < 21.4) return "Arandas";
        if (fbLow.includes("jal") || fbLow.includes("jalisco")) return "Arandas";
        if (fbLow.includes("ags") || fbLow.includes("aguascalientes")) return "Zona Metropolitana AGS";
        // Por proximidad al centro de operaciones en Jalisco, asumir Jalisco si no especifica AGS
        return "Arandas";
      }
      if (agsMunis.some((m) => fbLow.includes(m))) {
        if (!lat || lat >= 21.5) return "Zona Metropolitana AGS";
      }
      if (fbLow.includes("san juan de l")) return "San Juan de los Lagos";
      if (fbLow.includes("tepatitlan") || fbLow.includes("tepatitlán")) return "Tepatitlán";
      if (fbLow.includes("cuquio")) return "Cuquio";
      if (fbLow.includes("jalos")) return "Jalostotitlán";
      if (fbLow.includes("san miguel")) return "San Miguel el Alto";
      if (fbLow.includes("valle de g")) return "Valle de Guadalupe";
      if (fbLow.includes("arandas")) return "Arandas";
      if (fbLow.includes("yahualica")) return "Yahualica";
      if (fbLow.includes("lagos de")) return "Lagos de Moreno";
      if (fbLow.includes("encarnaci") || fbLow.includes("chona")) return "Encarnación de Díaz";
    }
    return fallback || "Sin Ubicación";
  }
  const DEPOT = { lat: 21.343263, lng: -102.264407 };
  const SJ_CENTER = { lat: 21.25113, lng: -102.32519 };

  function getBearing(lat1: number, lng1: number, lat2: number, lng2: number) {
    const y = Math.sin((lng2 - lng1) * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180);
    const x = Math.cos(lat1 * Math.PI / 180) * Math.sin(lat2 * Math.PI / 180) -
              Math.sin(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) * Math.cos((lng2 - lng1) * Math.PI / 180);
    return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
  }

  // Normalización para comparación de zonas independiente de acentos o mayúsculas
  function normalizeZoneKey(str: string): string {
    return (str || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .trim();
  }

  function getZoneOverride(zoneOverridesObj: Record<string, any>, cityName: string) {
    if (!zoneOverridesObj || !cityName) return {};
    if (zoneOverridesObj[cityName]) return zoneOverridesObj[cityName];
    const lower = cityName.toLowerCase().trim();
    if (zoneOverridesObj[lower]) return zoneOverridesObj[lower];
    const normalized = normalizeZoneKey(cityName);
    for (const [k, v] of Object.entries(zoneOverridesObj)) {
      if (normalizeZoneKey(k) === normalized) {
        return v;
      }
    }
    return {};
  }

  const safeDisabled = new Set(Array.isArray(disabledZones) ? disabledZones.map((z: any) => String(z).toLowerCase().trim()) : []);
  const allClients = rawClients.map((c) => {
    const sales = salesByClient[c.id] || { volume: 0, orderCount: 0, boughtThisWeek: false, boughtDaysSet: new Set<string>() };
    const lat = c.partner_latitude || 0;
    const lng = c.partner_longitude || 0;
    const distKm = Math.sqrt((lat - DEPOT.lat) ** 2 + (lng - DEPOT.lng) ** 2) * 111;
    const cityStr = getCityFromCoords(lat, lng, c.city);
    c.city = cityStr;
    const isForeign = distKm > 45 && !cityStr.includes("san juan");
    let freq = isForeign ? 1 : Math.min(Math.ceil(sales.orderCount / 14), 3);
    freq = Math.max(1, freq);
    const isCompany = c.company_type === "company" || c.is_company;
    const clientType = isCompany ? "company" : "person";
    let isActive = true;
    if (safeDisabled.has(cityStr.trim().toLowerCase())) {
      isActive = false;
    }
    const cOverride = clientOverrides[c.id] || {};
    const zOverride = getZoneOverride(zoneOverrides, cityStr);

    if (cOverride.isActive !== void 0) {
      isActive = cOverride.isActive;
    }
    if (cOverride.visitFrequency !== void 0) {
      freq = cOverride.visitFrequency;
    }

    // Dato base permanente desde el campo category_id (Etiquetas de Odoo: res.partner.category)
    const odooTagDays = (c.permanentDays && c.permanentDays.length > 0) ? c.permanentDays : undefined;
    const permanentRouteId = cOverride.permanentRouteId !== void 0 ? cOverride.permanentRouteId : (c.permanentRouteId || undefined);
    const manualOverrideDays = cOverride.manualDayOverride === true
      ? (
          Array.isArray(cOverride.permanentDays) && cOverride.permanentDays.length > 0
            ? cOverride.permanentDays
            : Array.isArray(cOverride.assignedDays) && cOverride.assignedDays.length > 0
            ? cOverride.assignedDays
            : cOverride.permanentDay
            ? [cOverride.permanentDay]
            : cOverride.assignedDay
            ? [cOverride.assignedDay]
            : undefined
        )
      : undefined;
    
    // Si existe un override manual explícito en la app (sin tocar Odoo), respetarlo primero;
    // en caso contrario, las etiquetas de días de Odoo (category_id) mandan exactamente.
    const permanentDays = manualOverrideDays || odooTagDays || cOverride.permanentDays || c.permanentDays || undefined;
    const permanentDay = (permanentDays && permanentDays.length > 0) ? permanentDays[0] : (cOverride.permanentDay !== void 0 ? cOverride.permanentDay : c.permanentDay);
    const assignedDays = manualOverrideDays || permanentDays || cOverride.assignedDays || c.assignedDays || undefined;
    const assignedDay = permanentDay;
    
    // Si tiene días explícitos (desde category_id o override manual), la frecuencia es EXACTAMENTE la cantidad de días marcados
    const explicitDays = (permanentDays && permanentDays.length > 0) ? permanentDays : (assignedDays && assignedDays.length > 0 ? assignedDays : undefined);
    if (explicitDays && explicitDays.length > 0) {
      freq = explicitDays.length;
    }

    const finalRouteId = permanentRouteId !== void 0 ? permanentRouteId : (cOverride.assignedRouteId !== void 0 ? cOverride.assignedRouteId : zOverride.assignedRouteId);
    const primaryAssignedDay = (explicitDays && explicitDays.length > 0) ? explicitDays[0] : (cOverride.assignedDay !== void 0 ? cOverride.assignedDay : zOverride.assignedDay);
    const finalDay = permanentDay !== void 0 ? permanentDay : primaryAssignedDay;
    const isOnDemand = Boolean(cOverride.onDemand);

    return {
      id: c.id,
      isActive,
      onDemand: isOnDemand,
      onDemandUpdatedBy: cOverride.onDemandUpdatedBy,
      onDemandUpdatedAt: cOverride.onDemandUpdatedAt,
      assignedRouteId: isOnDemand ? undefined : finalRouteId,
      permanentRouteId: isOnDemand ? undefined : permanentRouteId,
      assignedDay: isOnDemand ? undefined : finalDay,
      permanentDay: isOnDemand ? undefined : permanentDay,
      assignedDays: isOnDemand ? undefined : (explicitDays || (finalDay ? [finalDay] : undefined)),
      permanentDays: isOnDemand ? undefined : permanentDays,
      tags: c.tags || [],
      name: c.name,
      lat,
      lng,
      city: c.city || "Desconocida",
      street: c.street || "",
      salesVolume: sales.volume,
      visitFrequency: freq,
      isForeign,
      distKm: distKm || 0,
      boughtThisWeek: sales.boughtThisWeek,
      boughtDaysThisWeek: Array.from(sales.boughtDaysSet || []),
      clientType
    };
  });

  const onDemandClients = allClients.filter((c) => c.onDemand === true);
  if (onDemandClients.length > 0) {
    addLog("info", `Se excluyeron ${onDemandClients.length} cliente(s) en modalidad "Sobre Pedido" de las rutas regulares (solo se visitan cuando generan pedido).`);
  }

  const validClients = allClients.filter((c) => c.lat !== 0 && c.lng !== 0 && c.isActive !== false && c.onDemand !== true);
  const invalidClients = allClients.filter((c) => (c.lat === 0 || c.lng === 0) && c.isActive !== false && c.onDemand !== true);
  if (invalidClients.length > 0) {
    addLog("warning", "Se encontraron " + invalidClients.length + " clientes sin coordenadas. Se agruparán al final.");
  }
  const activeRoutes = routes.filter((r) => r.isDelivery && r.isAuthorized && Array.isArray(r.activeDays) && r.activeDays.length > 0);
  const k = activeRoutes.length;
  if (k === 0 || validClients.length === 0) {
    addLog("error", "No hay rutas activas (con al menos un día hábil) o clientes.");
    return { clients: allClients, visits: [], routes, logs };
  }

  // Mapa rápido de días activos por ruta
  const activeDaysByRouteId = new Map<number, Set<string>>();
  activeRoutes.forEach((r: any) => {
    const validDays = Array.isArray(r.activeDays) ? r.activeDays.filter((d: string) => DAYS.includes(d)) : [...DAYS];
    activeDaysByRouteId.set(r.id, new Set(validDays));
  });

  function isRouteActiveOnDay(routeId: number, dayName: string): boolean {
    const set = activeDaysByRouteId.get(routeId);
    if (!set) return false;
    return set.has(dayName);
  }

  function getActiveRoutesOnDay(dayName: string): any[] {
    return activeRoutes.filter((r: any) => isRouteActiveOnDay(r.id, dayName));
  }

  // Mapeo canónico de municipios foráneos a su corredor geográfico natural
  const CITY_CORRIDORS: Record<string, { targetName: string; corridor: string; preferredDay?: string }> = {
    'zona metropolitana ags': { targetName: 'Ruta 1', corridor: 'NORTE', preferredDay: 'Lunes' },
    'zona metropolitana aguascalientes': { targetName: 'Ruta 1', corridor: 'NORTE', preferredDay: 'Lunes' },
    'aguascalientes': { targetName: 'Ruta 1', corridor: 'NORTE', preferredDay: 'Lunes' },
    'ags': { targetName: 'Ruta 1', corridor: 'NORTE', preferredDay: 'Lunes' },
    'jesus maria ags': { targetName: 'Ruta 1', corridor: 'NORTE', preferredDay: 'Lunes' },
    'jesús maría ags': { targetName: 'Ruta 1', corridor: 'NORTE', preferredDay: 'Lunes' },
    'san francisco de los romo': { targetName: 'Ruta 1', corridor: 'NORTE', preferredDay: 'Lunes' },
    'encarnación de díaz': { targetName: 'Ruta 1', corridor: 'NORTE' },
    'encarnacion de diaz': { targetName: 'Ruta 1', corridor: 'NORTE' },
    'encarnacion': { targetName: 'Ruta 1', corridor: 'NORTE' },
    'la chona': { targetName: 'Ruta 1', corridor: 'NORTE' },
    'chona': { targetName: 'Ruta 1', corridor: 'NORTE' },
    'el bajío': { targetName: 'Ruta 1', corridor: 'NORTE' },
    'el bajio': { targetName: 'Ruta 1', corridor: 'NORTE' },
    'zacatecas': { targetName: 'Ruta 1', corridor: 'NORTE', preferredDay: 'Lunes' },
    'ojocaliente': { targetName: 'Ruta 1', corridor: 'NORTE', preferredDay: 'Lunes' },
    'arandas': { targetName: 'Ruta 2', corridor: 'SUR', preferredDay: 'Miércoles' },
    'jesús maría': { targetName: 'Ruta 2', corridor: 'SUR', preferredDay: 'Miércoles' },
    'jesus maria': { targetName: 'Ruta 2', corridor: 'SUR', preferredDay: 'Miércoles' },
    'manuel doblado': { targetName: 'Ruta 2', corridor: 'SUR', preferredDay: 'Miércoles' },
    'jalostotitlán': { targetName: 'Ruta 2', corridor: 'SUR', preferredDay: 'Martes' },
    'jalostotitlan': { targetName: 'Ruta 2', corridor: 'SUR', preferredDay: 'Martes' },
    'san miguel el alto': { targetName: 'Ruta 2', corridor: 'SUR', preferredDay: 'Martes' },
    'valle de guadalupe': { targetName: 'Ruta 2', corridor: 'SUR', preferredDay: 'Martes' },
    'tepatitlán': { targetName: 'Ruta 2', corridor: 'SUR', preferredDay: 'Martes' },
    'tepatitlan': { targetName: 'Ruta 2', corridor: 'SUR', preferredDay: 'Martes' },
    'yahualica': { targetName: 'Ruta 3', corridor: 'OESTE', preferredDay: 'Lunes' },
    'cuquio': { targetName: 'Ruta 3', corridor: 'OESTE', preferredDay: 'Lunes' },
    'lagos de moreno': { targetName: 'Ruta 4', corridor: 'ESTE', preferredDay: 'Jueves' }
  };

  function getCorridorInfo(cityName: string) {
    if (!cityName) return null;
    const lower = cityName.toLowerCase().trim();
    if (CITY_CORRIDORS[lower]) return CITY_CORRIDORS[lower];
    const normalized = normalizeZoneKey(cityName);
    if (CITY_CORRIDORS[normalized]) return CITY_CORRIDORS[normalized];
    for (const [k, v] of Object.entries(CITY_CORRIDORS)) {
      if (normalizeZoneKey(k) === normalized) {
        return v;
      }
    }
    return null;
  }

  // Mapear rutas activas por nombre y por índice
  const activeRouteMap: Record<string, any> = {};
  activeRoutes.forEach((r: any, idx: number) => {
    activeRouteMap[r.name] = r;
    activeRouteMap['idx_' + idx] = r;
  });

  const getRouteForName = (name: string, fallbackIdx: number) => {
    return activeRouteMap[name] || activeRoutes[fallbackIdx % activeRoutes.length];
  };

  const r1Route = getRouteForName('Ruta 1', 0);
  const r2Route = getRouteForName('Ruta 2', 1);
  const r3Route = getRouteForName('Ruta 3', 2);
  const r4Route = getRouteForName('Ruta 4', 3);

  // Mapear afinidad de cuadrantes radiales de San Juan a rutas:
  // Norte (315° a 45°) -> Ruta 1
  // Sur (135° a 225°) -> Ruta 2
  // Oeste (225° a 315°) -> Ruta 3
  // Este (45° a 135°) -> Ruta 4
  function getPreferredRouteForBearing(bearing: number): any {
    if (bearing >= 315 || bearing < 45) return r1Route;
    if (bearing >= 135 && bearing < 225) return r2Route;
    if (bearing >= 225 && bearing < 315) return r3Route;
    return r4Route;
  }

  // Helper para resolver la ruta de una zona en un día específico (soporta routePerDay)
  function resolveRouteForZoneDay(zOverride: any, dayName: string, fallbackRoute: any) {
    if (zOverride) {
      if (zOverride.routePerDay && zOverride.routePerDay[dayName] !== undefined && zOverride.routePerDay[dayName] !== null && zOverride.routePerDay[dayName] !== '') {
        const rId = Number(zOverride.routePerDay[dayName]);
        const match = activeRoutes.find((r: any) => r.id === rId);
        if (match) return match;
      }
      if (zOverride.assignedRouteId !== undefined && zOverride.assignedRouteId !== null && zOverride.assignedRouteId !== '') {
        const rId = Number(zOverride.assignedRouteId);
        const match = activeRoutes.find((r: any) => r.id === rId);
        if (match) return match;
      }
    }
    return fallbackRoute;
  }

  // Helper para verificar si un cliente tiene zona o ruta específica asignada
  // JERARQUÍA ESTRICTA:
  // 1. PRIORIDAD 1: Zona del cliente (zoneOverrides: routePerDay / assignedRouteId) SIEMPRE gana.
  // 2. PRIORIDAD 2: Cliente fidelizado al 100% a una ruta (permanentRouteId / assignedRouteId).
  // 3. PRIORIDAD 3: Corredor geográfico foráneo natural.
  function resolveSpecificRoute(c: any, cOverride: any, zOverride: any, corridor: any, dayName: string): any {
    if (zOverride) {
      if (zOverride.routePerDay && zOverride.routePerDay[dayName] !== undefined && zOverride.routePerDay[dayName] !== null && zOverride.routePerDay[dayName] !== '') {
        const rId = Number(zOverride.routePerDay[dayName]);
        const match = activeRoutes.find((r: any) => r.id === rId);
        if (match) return match;
      }
      if (zOverride.assignedRouteId !== undefined && zOverride.assignedRouteId !== null && zOverride.assignedRouteId !== '') {
        const rId = Number(zOverride.assignedRouteId);
        const match = activeRoutes.find((r: any) => r.id === rId);
        if (match) return match;
      }
    }
    if (c.permanentRouteId) {
      const match = activeRoutes.find((r: any) => r.id === c.permanentRouteId);
      if (match) return match;
    }
    if (cOverride.assignedRouteId) {
      const match = activeRoutes.find((r: any) => r.id === cOverride.assignedRouteId);
      if (match) return match;
    }
    if (corridor) {
      return getRouteForName(corridor.targetName, 0);
    }
    return null;
  }

  // Matriz de visitas diarias por ruta: routeDailyVisits[routeId][dayIdx] = [clients...]
  const routeDailyVisits: Record<number, any[][]> = {};
  activeRoutes.forEach((r: any) => {
    routeDailyVisits[r.id] = Array(6).fill(null).map(() => []);
  });

  function resolveAvailableRouteForDay(preferredRoute: any, dayName: string): any | null {
    if (preferredRoute && isRouteActiveOnDay(preferredRoute.id, dayName)) {
      return preferredRoute;
    }
    const candidates = getActiveRoutesOnDay(dayName);
    if (candidates.length === 0) return null;
    const dIdx = DAYS.indexOf(dayName);
    let best = candidates[0];
    let bestLoad = Infinity;
    for (const cand of candidates) {
      const dayLoad = dIdx !== -1 ? routeDailyVisits[cand.id][dIdx].length : 0;
      const weekLoad = routeDailyVisits[cand.id].reduce((acc: number, arr: any[]) => acc + arr.length, 0);
      const score = dayLoad * 3 + weekLoad;
      if (score < bestLoad) {
        bestLoad = score;
        best = cand;
      }
    }
    return best;
  }

  function findFallbackActiveDayForRoute(routeId: number, preferredDayName: string, excludeDays: Set<string>): string | null {
    const set = activeDaysByRouteId.get(routeId);
    if (!set || set.size === 0) return null;
    const prefIdx = Math.max(0, DAYS.indexOf(preferredDayName));
    const candidates = DAYS.filter((d) => set.has(d) && !excludeDays.has(d));
    if (candidates.length === 0) return null;
    candidates.sort((a, b) => {
      const da = Math.abs(DAYS.indexOf(a) - prefIdx);
      const db = Math.abs(DAYS.indexOf(b) - prefIdx);
      const distA = Math.min(da, 6 - da);
      const distB = Math.min(db, 6 - db);
      if (distA !== distB) return distA - distB;
      return routeDailyVisits[routeId][DAYS.indexOf(a)].length - routeDailyVisits[routeId][DAYS.indexOf(b)].length;
    });
    return candidates[0];
  }

  // Conjunto de IDs de clientes ya programados
  const scheduledClientIds = new Set<number>();

  // Helper para espaciar días cuando un cliente tiene freq > 1 pero días automáticos
  function getSpacedDays(freq: number, startDay?: string): string[] {
    if (freq <= 1) return startDay && DAYS.includes(startDay) ? [startDay] : ['Lunes'];
    if (freq === 2) {
      if (startDay === 'Martes') return ['Martes', 'Viernes'];
      if (startDay === 'Miércoles') return ['Miércoles', 'Sábado'];
      if (startDay === 'Jueves') return ['Lunes', 'Jueves'];
      if (startDay === 'Viernes') return ['Martes', 'Viernes'];
      if (startDay === 'Sábado') return ['Miércoles', 'Sábado'];
      return ['Lunes', 'Jueves'];
    }
    if (freq === 3) {
      if (startDay === 'Martes') return ['Martes', 'Jueves', 'Sábado'];
      return ['Lunes', 'Miércoles', 'Viernes'];
    }
    if (freq === 4) return ['Lunes', 'Martes', 'Jueves', 'Viernes'];
    if (freq === 5) return ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes'];
    return DAYS.slice(0, 6);
  }

  // 1. PRIORIDAD 1: CLIENTES CON DÍAS FIJOS INDIVIDUALES (permanentDays, assignedDays, permanentDay, assignedDay)
  // Se dividen en dos grupos:
  // a) Clientes con ZONA o RUTA priorizada (foráneos, corredores o asignaciones directas)
  // b) Clientes LOCALES con días fijos (San Juan de los Lagos) -> se equilibran equitativamente entre las 4 rutas
  const clientsWithFixedDaysZone: any[] = [];
  const clientsWithFixedDaysLocal: any[] = [];

  validClients.forEach((c: any) => {
    const cOverride = clientOverrides[c.id] || {};
    const zOverride = getZoneOverride(zoneOverrides, c.city);
    const corridor = getCorridorInfo(c.city);

    const explicitDays = (c.permanentDays && c.permanentDays.length > 0)
      ? c.permanentDays.filter((d: string) => DAYS.includes(d))
      : (cOverride.assignedDays && cOverride.assignedDays.length > 0)
      ? cOverride.assignedDays.filter((d: string) => DAYS.includes(d))
      : (c.permanentDay && DAYS.includes(c.permanentDay))
      ? [c.permanentDay]
      : (cOverride.assignedDay && DAYS.includes(cOverride.assignedDay))
      ? [cOverride.assignedDay]
      : [];

    if (explicitDays.length === 0) return;

    // Respetar EXACTAMENTE los días marcados en category_id (Etiquetas de Odoo) sin inventar ni sustituir días por historial de ventas
    const targetDays = [...explicitDays];

    const hasSpecificRoute = resolveSpecificRoute(c, cOverride, zOverride, corridor, targetDays[0]);
    if (hasSpecificRoute) {
      clientsWithFixedDaysZone.push({ client: c, targetDays, cOverride, zOverride, corridor });
    } else {
      clientsWithFixedDaysLocal.push({ client: c, targetDays, cOverride, zOverride });
    }
  });

  // 1.1 Asignar clientes con zona/ruta priorizada (respetando días activos/inactivos por ruta)
  clientsWithFixedDaysZone.forEach(({ client: c, targetDays, cOverride, zOverride, corridor }) => {
    targetDays.forEach((dayName: string) => {
      const dIdx = DAYS.indexOf(dayName);
      if (dIdx === -1) return;

      const preferredR = resolveSpecificRoute(c, cOverride, zOverride, corridor, dayName) || r1Route;
      const targetR = resolveAvailableRouteForDay(preferredR, dayName);
      if (!targetR) return;
      routeDailyVisits[targetR.id][dIdx].push({
        ...c,
        assignedDay: dayName,
        assignedRouteId: targetR.id
      });
    });
    scheduledClientIds.add(c.id);
  });

  // 1.2 Agrupar clientes locales con días fijos en MICROZONAS indivisibles (Rancherías + Colonias)
  // Garantiza que NUNCA se manden 2 rutas distintas a la misma ranchería o colonia el mismo día.
  const localItemById = new Map<number, any>();
  clientsWithFixedDaysLocal.forEach((item: any) => {
    item.client.bearing = getBearing(SJ_CENTER.lat, SJ_CENTER.lng, item.client.lat || SJ_CENTER.lat, item.client.lng || SJ_CENTER.lng);
    localItemById.set(item.client.id, item);
  });

  const localMicrozones = buildMicrozoneClusters(
    clientsWithFixedDaysLocal.map((x: any) => x.client),
    SJ_CENTER
  );

  // Ordenar microzonas: primero rancherías alejadas (más grandes primero), luego colonias urbanas (más grandes primero)
  localMicrozones.sort((a, b) => {
    if (a.isRemote !== b.isRemote) return a.isRemote ? -1 : 1;
    return b.clients.length - a.clients.length;
  });

  localMicrozones.forEach((mz) => {
    // Calcular qué días de la semana toca esta microzona y cuántas paradas aporta en cada día
    const dayCounts: Record<number, number> = {};
    mz.clients.forEach((c: any) => {
      const item = localItemById.get(c.id);
      if (!item) return;
      item.targetDays.forEach((dayName: string) => {
        const dIdx = DAYS.indexOf(dayName);
        if (dIdx !== -1) dayCounts[dIdx] = (dayCounts[dIdx] || 0) + 1;
      });
    });

    const mzDayIndices = Object.keys(dayCounts).map(Number);
    const mzBearing = getBearing(SJ_CENTER.lat, SJ_CENTER.lng, mz.centerLat, mz.centerLng);

    // Priorizar rutas activas en TODOS los días que requiere esta microzona
    const fullyCompatibleRoutes = activeRoutes.filter((r: any) =>
      mzDayIndices.every((dIdx) => isRouteActiveOnDay(r.id, DAYS[dIdx]))
    );
    const candidateRoutes = fullyCompatibleRoutes.length > 0 ? fullyCompatibleRoutes : activeRoutes;

    let bestR = candidateRoutes[0];
    let minScore = Infinity;

    candidateRoutes.forEach((r: any) => {
      let targetDaysLoad = 0;
      let hasEmptyDay = false;
      let minDistToExistingSameDay = Infinity;
      let inactiveDaysPenalty = 0;

      mzDayIndices.forEach((dIdx: number) => {
        if (!isRouteActiveOnDay(r.id, DAYS[dIdx])) {
          inactiveDaysPenalty += 50000;
          return;
        }
        const existingDayList = routeDailyVisits[r.id][dIdx];
        const count = existingDayList.length;
        targetDaysLoad += count * (dayCounts[dIdx] || 1);
        if (count === 0) hasEmptyDay = true;

        // Revisar si esta ruta YA va cerca de esta microzona el mismo día
        for (const ev of existingDayList) {
          if (ev.lat && ev.lng) {
            const dM = haversineMeters(mz.centerLat, mz.centerLng, ev.lat, ev.lng);
            if (dM < minDistToExistingSameDay) minDistToExistingSameDay = dM;
          }
        }
      });

      const weeklyTotal = routeDailyVisits[r.id].reduce((acc: number, d: any[]) => acc + d.length, 0);

      // Score base: balance de carga diaria en los días afectados + carga semanal
      let score = inactiveDaysPenalty + targetDaysLoad * 3.5 + weeklyTotal;
      if (hasEmptyDay) score -= 25;

      // Bonificación FUERTE si esta ruta ya atiende un punto muy cercano ese mismo día (evita 2 rutas en la misma ranchería/colonia)
      if (mz.isRemote && minDistToExistingSameDay <= 2500) {
        score -= 180;
      } else if (!mz.isRemote && minDistToExistingSameDay <= 650) {
        score -= 35;
      } else if (!mz.isRemote && minDistToExistingSameDay <= 1200) {
        score -= 12;
      }

      // Bonificación geográfica por cuadrante radial
      const prefR = getPreferredRouteForBearing(mzBearing);
      if (prefR && prefR.id === r.id) {
        score -= 14;
      }

      if (score < minScore) {
        minScore = score;
        bestR = r;
      }
    });

    // Asignar TODA la microzona completa a la misma ruta ganadora (nunca en un día inactivo)
    mz.clients.forEach((c: any) => {
      const item = localItemById.get(c.id);
      if (!item) return;
      item.targetDays.forEach((dayName: string) => {
        const dIdx = DAYS.indexOf(dayName);
        if (dIdx !== -1) {
          const chosenR = resolveAvailableRouteForDay(bestR, dayName);
          if (!chosenR) return;
          routeDailyVisits[chosenR.id][dIdx].push({
            ...c,
            microzone: mz.label,
            assignedDay: dayName,
            assignedRouteId: chosenR.id
          });
        }
      });
      scheduledClientIds.add(c.id);
    });
  });

  // 2. PRIORIDAD 2: CLIENTES DE ZONAS CONFIGURADAS EN zoneOverrides (assignedDays, assignedDay, routePerDay)
  // Agrupar clientes no programados por zona
  const unscheduledByZone = new Map<string, any[]>();
  validClients.forEach((c: any) => {
    if (scheduledClientIds.has(c.id)) return;
    const normCity = normalizeZoneKey(c.city || '');
    if (!unscheduledByZone.has(normCity)) {
      unscheduledByZone.set(normCity, []);
    }
    unscheduledByZone.get(normCity)!.push(c);
  });

  unscheduledByZone.forEach((zoneClients, normCity) => {
    if (zoneClients.length === 0) return;
    const sampleClient = zoneClients[0];
    const zOverride = getZoneOverride(zoneOverrides, sampleClient.city);

    const rawZDays = Array.isArray(zOverride.assignedDays) && zOverride.assignedDays.length > 0
      ? zOverride.assignedDays
      : (zOverride.assignedDay ? [zOverride.assignedDay] : []);
    const validZDays = rawZDays.filter((d: string) => DAYS.includes(d));

    if (validZDays.length === 0) return; // Se procesará más adelante

    const corridor = getCorridorInfo(sampleClient.city);
    const fallbackR = corridor ? getRouteForName(corridor.targetName, 0) : r1Route;

    if (validZDays.length === 1) {
      // Toda la zona en un solo día (solo en rutas activas ese día)
      const dayName = validZDays[0];
      const dIdx = DAYS.indexOf(dayName);
      if (dIdx !== -1) {
        const preferredR = resolveRouteForZoneDay(zOverride, dayName, fallbackR);
        const targetR = resolveAvailableRouteForDay(preferredR, dayName);
        if (targetR) {
          zoneClients.forEach((c: any) => {
            routeDailyVisits[targetR.id][dIdx].push({
              ...c,
              assignedDay: dayName,
              assignedRouteId: targetR.id
            });
            scheduledClientIds.add(c.id);
          });
        }
      }
    } else {
      // Zona con múltiples días (ej. Encarnación de Díaz: Lunes y Jueves, con ruta por día)
      // Filtrar solo los días donde existe al menos una ruta activa
      const activeZDays = validZDays.filter((dayName: string) => getActiveRoutesOnDay(dayName).length > 0);
      if (activeZDays.length === 0) return;

      // Se ordenan por proximidad TSP para agrupar microzonas continuas y se reparten equitativamente
      const orderedZoneClients = nearestNeighborTSP(zoneClients, DEPOT.lat, DEPOT.lng);

      // Separar clientes con visitas múltiples (visitFrequency >= activeZDays.length)
      const multiVisit = orderedZoneClients.filter((c: any) => (c.visitFrequency || 1) >= activeZDays.length);
      const singleVisit = orderedZoneClients.filter((c: any) => (c.visitFrequency || 1) < activeZDays.length);

      // Clientes multidía se visitan en TODOS los días activos de la zona
      multiVisit.forEach((c: any) => {
        activeZDays.forEach((dayName: string) => {
          const dIdx = DAYS.indexOf(dayName);
          if (dIdx !== -1) {
            const preferredR = resolveRouteForZoneDay(zOverride, dayName, fallbackR);
            const targetR = resolveAvailableRouteForDay(preferredR, dayName);
            if (!targetR) return;
            routeDailyVisits[targetR.id][dIdx].push({
              ...c,
              assignedDay: dayName,
              assignedRouteId: targetR.id
            });
          }
        });
        scheduledClientIds.add(c.id);
      });

      // Clientes de una visita se reparten equitativamente entre los días activos asignados a la zona
      const perDay = Math.ceil(singleVisit.length / activeZDays.length);
      activeZDays.forEach((dayName: string, step: number) => {
        const dIdx = DAYS.indexOf(dayName);
        if (dIdx !== -1) {
          const preferredR = resolveRouteForZoneDay(zOverride, dayName, fallbackR);
          const targetR = resolveAvailableRouteForDay(preferredR, dayName);
          if (!targetR) return;
          const slice = singleVisit.slice(step * perDay, (step + 1) * perDay);
          slice.forEach((c: any) => {
            routeDailyVisits[targetR.id][dIdx].push({
              ...c,
              assignedDay: dayName,
              assignedRouteId: targetR.id
            });
            scheduledClientIds.add(c.id);
          });
        }
      });
    }
  });

  // 3. PRIORIDAD 3: FORÁNEOS RESTANTES CON CORREDOR GEOGRÁFICO (respetando días activos/inactivos)
  validClients.forEach((c: any) => {
    if (scheduledClientIds.has(c.id)) return;
    const corridor = getCorridorInfo(c.city);
    if (!corridor) return;

    const targetR = getRouteForName(corridor.targetName, 0);
    const prefDay = corridor.preferredDay || 'Lunes';
    const freq = c.visitFrequency || 1;
    const daysToAssign = getSpacedDays(freq, prefDay);
    const usedDays = new Set<string>();

    daysToAssign.forEach((dayName: string) => {
      if (isRouteActiveOnDay(targetR.id, dayName) && !usedDays.has(dayName)) {
        const dIdx = DAYS.indexOf(dayName);
        if (dIdx !== -1) {
          routeDailyVisits[targetR.id][dIdx].push({
            ...c,
            assignedDay: dayName,
            assignedRouteId: targetR.id
          });
          usedDays.add(dayName);
        }
        return;
      }

      // Si el día preferido está inactivo en la ruta del corredor, intentar otro día activo de esa misma ruta
      const altDay = findFallbackActiveDayForRoute(targetR.id, dayName, usedDays);
      if (altDay) {
        const dIdx = DAYS.indexOf(altDay);
        if (dIdx !== -1) {
          routeDailyVisits[targetR.id][dIdx].push({
            ...c,
            assignedDay: altDay,
            assignedRouteId: targetR.id
          });
          usedDays.add(altDay);
        }
        return;
      }

      // Si la ruta no tiene más días activos libres, buscar otra ruta activa en dayName
      const altRoute = resolveAvailableRouteForDay(targetR, dayName);
      if (altRoute && !usedDays.has(dayName)) {
        const dIdx = DAYS.indexOf(dayName);
        if (dIdx !== -1) {
          routeDailyVisits[altRoute.id][dIdx].push({
            ...c,
            assignedDay: dayName,
            assignedRouteId: altRoute.id
          });
          usedDays.add(dayName);
        }
      }
    });

    if (usedDays.size > 0) {
      scheduledClientIds.add(c.id);
    }
  });

  // 4. PRIORIDAD 4: CLIENTES FLEXIBLES (SAN JUAN DE LOS LAGOS Y ZONAS RESTANTES)
  // Agrupación por MICROZONAS indivisibles + Water-Filling inteligente con SUPER-PRIORIDAD a slots con 0 visitas
  // Garantiza:
  // a) NINGUNA RUTA Y NINGÚN DÍA SE QUEDA CON 0 CLIENTES
  // b) NINGUNA RANCHERÍA O COLONIA SE PARTE EN 2 RUTAS EL MISMO DÍA
  // c) Balanceo equitativo de carga diaria y semanal entre rutas
  const flexiblePool = validClients.filter((c: any) => !scheduledClientIds.has(c.id));

  const flexibleMicrozones = buildMicrozoneClusters(flexiblePool, SJ_CENTER);
  flexibleMicrozones.sort((a, b) => {
    if (a.isRemote !== b.isRemote) return a.isRemote ? -1 : 1;
    return b.clients.length - a.clients.length;
  });

  flexibleMicrozones.forEach((mz) => {
    const mzBearing = getBearing(SJ_CENTER.lat, SJ_CENTER.lng, mz.centerLat, mz.centerLng);
    const maxFreq = Math.min(Math.max(...mz.clients.map((c: any) => c.visitFrequency || 1)), 3);

    // Elegir la mejor ruta + día principal ACTIVO para la microzona completa
    let bestRouteId: number | null = null;
    let bestPrimaryDayIdx = -1;
    let minScore = Infinity;

    activeRoutes.forEach((r: any) => {
      const totalInRoute = routeDailyVisits[r.id].reduce((acc, d) => acc + d.length, 0);
      for (let d = 0; d < 6; d++) {
        // Respetar estrictamente días inactivos configurados en Ajustes
        if (!isRouteActiveOnDay(r.id, DAYS[d])) continue;

        const existingDayList = routeDailyVisits[r.id][d];
        const currentDayLoad = existingDayList.length;
        let score = currentDayLoad === 0 ? -10000 : (currentDayLoad * 3 + totalInRoute);

        // Proximidad a clientes ya asignados ese día en la misma ruta
        let minDistM = Infinity;
        for (const ev of existingDayList) {
          if (ev.lat && ev.lng) {
            const dm = haversineMeters(mz.centerLat, mz.centerLng, ev.lat, ev.lng);
            if (dm < minDistM) minDistM = dm;
          }
        }
        if (mz.isRemote && minDistM <= 2500) score -= 180;
        else if (!mz.isRemote && minDistM <= 650) score -= 35;

        const preferredR = getPreferredRouteForBearing(mzBearing);
        if (preferredR && preferredR.id === r.id) {
          score -= 12;
        }

        if (score < minScore) {
          minScore = score;
          bestRouteId = r.id;
          bestPrimaryDayIdx = d;
        }
      }
    });

    if (bestRouteId === null || bestPrimaryDayIdx === -1) return;

    const chosenRouteId = bestRouteId;
    const primaryDayName = DAYS[bestPrimaryDayIdx];
    const rawSpacedDays = getSpacedDays(maxFreq, primaryDayName);
    const chosenSpacedDays: string[] = [];
    for (const dName of rawSpacedDays) {
      if (isRouteActiveOnDay(chosenRouteId, dName) && !chosenSpacedDays.includes(dName)) {
        chosenSpacedDays.push(dName);
      }
    }
    if (!chosenSpacedDays.includes(primaryDayName) && isRouteActiveOnDay(chosenRouteId, primaryDayName)) {
      chosenSpacedDays.unshift(primaryDayName);
    }
    // Si algún día espaciado estaba inactivo en la ruta, completar con otros días activos menos cargados de la misma ruta
    if (chosenSpacedDays.length < maxFreq) {
      const remainingActiveDays = DAYS
        .filter((dName) => isRouteActiveOnDay(chosenRouteId, dName) && !chosenSpacedDays.includes(dName))
        .sort((a, b) => routeDailyVisits[chosenRouteId][DAYS.indexOf(a)].length - routeDailyVisits[chosenRouteId][DAYS.indexOf(b)].length);
      for (const extraD of remainingActiveDays) {
        if (chosenSpacedDays.length >= maxFreq) break;
        chosenSpacedDays.push(extraD);
      }
    }

    mz.clients.forEach((c: any) => {
      const cFreq = Math.min(c.visitFrequency || 1, chosenSpacedDays.length);
      const cDays = chosenSpacedDays.slice(0, cFreq);
      cDays.forEach((chosenDayName: string) => {
        const dIdx = DAYS.indexOf(chosenDayName);
        if (dIdx !== -1 && isRouteActiveOnDay(chosenRouteId, chosenDayName)) {
          routeDailyVisits[chosenRouteId][dIdx].push({
            ...c,
            microzone: mz.label,
            assignedDay: chosenDayName,
            assignedRouteId: chosenRouteId
          });
        }
      });
      scheduledClientIds.add(c.id);
    });
  });

  // 5. GENERACIÓN FINAL DE VISITAS CON OPTIMIZACIÓN ASIMÉTRICA POR VÍAS HABILITADAS (MODO HÍBRIDO OSRM)
  const allVisits: any[] = [];
  const routeGeometries: Record<string, string> = {};
  const routeMetrics: Record<string, RoadRouteMetrics> = {};
  let osrmOptimizedCount = 0;

  for (const route of activeRoutes) {
    for (let dayIdx = 0; dayIdx < 6; dayIdx++) {
      const actualDay = DAYS[dayIdx];
      // Blindaje final: nunca generar visitas ni polilíneas en días inactivos de la ruta
      if (!isRouteActiveOnDay(route.id, actualDay)) continue;

      const clientsInDay = routeDailyVisits[route.id][dayIdx];
      if (clientsInDay.length === 0) continue;

      const optResult = await optimizeRouteOrderWithRoads(clientsInDay, DEPOT);
      const orderedDay = optResult.ordered;
      const geomKey = `${route.id}_${actualDay}`;

      if (optResult.polyline) {
        routeGeometries[geomKey] = optResult.polyline;
      }
      routeMetrics[geomKey] = optResult.metrics;
      if (optResult.metrics.source === 'osrm') {
        osrmOptimizedCount++;
      }

      orderedDay.forEach((c: any, vIdx: number) => {
        const existingV = existingVisits.find((ev: any) => ev.clientId === c.id && ev.day === actualDay);
        const boughtOnThisDay = Array.isArray(c.boughtDaysThisWeek) && c.boughtDaysThisWeek.includes(actualDay);
        const wasManuallyUpdated = Boolean(existingV && existingV.updatedAt);

        let finalStatus = 'PENDIENTE';
        if (existingV && existingV.status && existingV.status !== 'PENDIENTE') {
          if (existingV.status === 'SURTIDO' && !wasManuallyUpdated && !boughtOnThisDay) {
            // Limpiar visitas futuras/otros días auto-marcados como SURTIDO sin venta real en ese día
            finalStatus = 'PENDIENTE';
          } else {
            finalStatus = existingV.status;
          }
        } else if (boughtOnThisDay) {
          finalStatus = 'SURTIDO';
        }

        allVisits.push({
          id: existingV ? existingV.id : 'v-' + c.id + '-' + actualDay + '-' + vIdx + '-' + Math.random().toString(36).substr(2, 4),
          clientId: c.id,
          clientName: c.name,
          lat: c.lat,
          lng: c.lng,
          routeId: route.id,
          routeName: route.name,
          day: actualDay,
          status: finalStatus,
          ...(wasManuallyUpdated ? { updatedAt: existingV.updatedAt } : {})
        });
      });
    }
  }

  // 5b. PRESERVAR VISITAS EXTRAS / SOBRE PEDIDO YA AGENDADAS EN LA SEMANA ACTUAL (SOLO EN RUTAS Y DÍAS ACTIVOS)
  const activeRouteIdsSet = new Set(activeRoutes.map((r: any) => r.id));
  const preservedExtras = (existingVisits || []).filter((ev: any) =>
    ev && ev.isExtra === true && activeRouteIdsSet.has(ev.routeId) && isRouteActiveOnDay(ev.routeId, ev.day)
  );
  preservedExtras.forEach((ev: any) => {
    const alreadyExists = allVisits.some(
      (v: any) => v.clientId === ev.clientId && v.day === ev.day && v.routeId === ev.routeId
    );
    if (!alreadyExists) {
      allVisits.push(ev);
    }
  });

  // 6. SINCRONIZAR ASIGNACIONES EN allClients PARA PERSISTENCIA
  allClients.forEach((mc: any) => {
    if (mc.onDemand === true) return;
    const visitsForClient = allVisits.filter((v: any) => v.clientId === mc.id && !v.isExtra);
    if (visitsForClient.length > 0) {
      mc.assignedRouteId = visitsForClient[0].routeId;
      mc.assignedDay = visitsForClient[0].day;
      mc.assignedDays = Array.from(new Set(visitsForClient.map((v: any) => v.day)));
      mc.visitFrequency = visitsForClient.length;
    }
  });

  if (invalidClients.length > 0) {
    addLog("warning", "Se excluyeron " + invalidClients.length + " clientes anómalos (sin GPS) de las rutas.");
    const supRouteIdx = routes.findIndex((r) => r.id === 999999);
    if (supRouteIdx !== -1) {
      routes.splice(supRouteIdx, 1);
    }
  }

  addLog(
    "success",
    `Planificador por microzonas y vías reales (Modo Híbrido) generado. Visitas: ${allVisits.length} | Rutas-día con trazado vial OSRM: ${osrmOptimizedCount}`
  );
  return { clients: allClients, visits: allVisits, routes, logs, routeGeometries, routeMetrics };
}
