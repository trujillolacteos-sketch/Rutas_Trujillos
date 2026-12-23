import { AppState, ClientData, PlannedVisit, UnregisteredClientReport } from '../src/types';
import { haversineMeters, optimizeRouteOrderWithRoads } from './roadRoutingService';
import { getGoogleAccessToken } from './googleCredentials';

const MASTER_SPREADSHEET_ID = process.env.NEW_SPREADSHEET_ID || '1Qh14NXamdskjHWPQj2VaijhwBGPSvSaPl2d76fEvElE';
const UNREGISTERED_SHEET_TAB = 'Clientes_No_Registrados';

export const DEPOT_COORDS = { lat: 21.343263, lng: -102.264407 };

export const VALID_DAYS = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'] as const;

export const ORDER_METHODS = [
  { id: 'whatsapp', label: 'WhatsApp' },
  { id: 'telefono', label: 'Teléfono / Llamada' },
  { id: 'odoo', label: 'Pedido en Odoo / Portal' },
  { id: 'presencial', label: 'Presencial / Tienda' },
  { id: 'rutero', label: 'Directo con Rutero' },
  { id: 'otro', label: 'Otro método' },
] as const;

export type ProximityTier = 'en_paso' | 'muy_cerca' | 'misma_zona' | 'desvio' | 'sin_gps';

export interface RouteSuggestion {
  routeId: number;
  routeName: string;
  recommended: boolean;
  tier: ProximityTier;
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

function normalizeCity(str?: string): string {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

/**
 * Decodifica una polilínea OSRM (precisión 5) a pares [lat, lng].
 */
export function decodeOsrmPolyline(encoded?: string | null): [number, number][] {
  if (!encoded) return [];
  const points: [number, number][] = [];
  let index = 0;
  const len = encoded.length;
  let lat = 0;
  let lng = 0;

  while (index < len) {
    let b: number;
    let shift = 0;
    let result = 0;
    do {
      b = encoded.charCodeAt(index++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20 && index < len);
    const dlat = (result & 1) !== 0 ? ~(result >> 1) : result >> 1;
    lat += dlat;

    shift = 0;
    result = 0;
    do {
      b = encoded.charCodeAt(index++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20 && index < len);
    const dlng = (result & 1) !== 0 ? ~(result >> 1) : result >> 1;
    lng += dlng;

    points.push([lat / 1e5, lng / 1e5]);
  }
  return points;
}

/**
 * Distancia mínima en metros desde un punto (pLat, pLng) a un segmento AB en coordenadas geográficas.
 * Usa proyección equirectangular local centrada en pLat (precisión < 0.3% en distancias regionales).
 */
function pointToSegmentMeters(
  pLat: number,
  pLng: number,
  aLat: number,
  aLng: number,
  bLat: number,
  bLng: number
): number {
  const cosLat = Math.cos((pLat * Math.PI) / 180);
  const mPerDegLat = 111320;
  const mPerDegLng = 111320 * cosLat;

  const ax = (aLng - pLng) * mPerDegLng;
  const ay = (aLat - pLat) * mPerDegLat;
  const bx = (bLng - pLng) * mPerDegLng;
  const by = (bLat - pLat) * mPerDegLat;

  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;

  if (lenSq < 1e-6) {
    return Math.hypot(ax, ay);
  }

  let t = -(ax * dx + ay * dy) / lenSq;
  if (t < 0) t = 0;
  else if (t > 1) t = 1;

  const projX = ax + t * dx;
  const projY = ay + t * dy;
  return Math.hypot(projX, projY);
}

/**
 * Distancia mínima en metros desde un punto al trazado completo de la polilínea OSRM.
 */
function distanceToPolylineMeters(lat: number, lng: number, pts: [number, number][]): number | null {
  if (!pts || pts.length === 0) return null;
  if (pts.length === 1) {
    return Math.round(haversineMeters(lat, lng, pts[0][0], pts[0][1]));
  }
  let minD = Infinity;
  // Para polilíneas largas (> 600 pts), muestrear con paso 2 para mantener respuesta < 2ms
  const step = pts.length > 600 ? 2 : 1;
  for (let i = 0; i < pts.length - step; i += step) {
    const d = pointToSegmentMeters(lat, lng, pts[i][0], pts[i][1], pts[i + step][0], pts[i + step][1]);
    if (d < minD) minD = d;
  }
  // Asegurar último segmento
  const lastIdx = pts.length - 1;
  const dLast = pointToSegmentMeters(lat, lng, pts[lastIdx - 1][0], pts[lastIdx - 1][1], pts[lastIdx][0], pts[lastIdx][1]);
  if (dLast < minD) minD = dLast;

  return Number.isFinite(minD) ? Math.round(minD) : null;
}

function formatMetersShort(m: number): string {
  if (m < 1000) return `${Math.round(m)} m`;
  return `${(m / 1000).toFixed(1)} km`;
}

/**
 * Sugiere la mejor ruta activa para atender un cliente extra en un día determinado,
 * analizando:
 *  1) Distancia al recorrido vial real (polilínea OSRM) de cada ruta ese día
 *  2) Distancia a paradas PENDIENTES de cada ruta ese día (quién aún pasa por ahí)
 *  3) Distancia a paradas totales del día
 *  4) Ubicación GPS en vivo reciente del rutero (últimas 6 horas)
 *  5) Coincidencia de ciudad/zona y carga actual de paradas
 */
export function suggestRoutesForClient(
  state: AppState,
  clientId: number,
  day: string
): {
  client: ClientData | null;
  day: string;
  hasValidGps: boolean;
  existingVisitsToday: PlannedVisit[];
  suggestions: RouteSuggestion[];
} {
  const client = (state.clients || []).find((c) => c.id === clientId) || null;
  if (!client) {
    return { client: null, day, hasValidGps: false, existingVisitsToday: [], suggestions: [] };
  }

  const activeRoutes = (state.routes || []).filter(
    (r) =>
      r.isAuthorized !== false &&
      r.isDelivery !== false &&
      (!Array.isArray(r.activeDays) || r.activeDays.includes(day))
  );
  const allDayVisits = (state.visits || []).filter((v) => v.day === day);
  const existingVisitsToday = allDayVisits.filter((v) => v.clientId === clientId);

  const clientLat = Number(client.lat || 0);
  const clientLng = Number(client.lng || 0);
  const hasValidGps = Number.isFinite(clientLat) && Number.isFinite(clientLng) && clientLat !== 0 && clientLng !== 0;
  const targetCityNorm = normalizeCity(client.city);

  const clientsById = new Map<number, ClientData>();
  (state.clients || []).forEach((c) => clientsById.set(c.id, c));

  // Última posición GPS reciente (últimas 6 horas) por ruta
  const sixHoursAgo = Date.now() - 6 * 60 * 60 * 1000;
  const latestGpsByRoute = new Map<number, { lat: number; lng: number; ts: number }>();
  for (const log of state.trackingLogs || []) {
    if (!log || !log.routeId || !log.lat || !log.lng) continue;
    const ts = new Date(log.timestamp).getTime();
    if (isNaN(ts) || ts < sixHoursAgo) continue;
    const prev = latestGpsByRoute.get(log.routeId);
    if (!prev || ts > prev.ts) {
      latestGpsByRoute.set(log.routeId, { lat: Number(log.lat), lng: Number(log.lng), ts });
    }
  }

  const suggestions: RouteSuggestion[] = activeRoutes.map((route) => {
    const routeVisits = allDayVisits.filter((v) => v.routeId === route.id);
    const pendingVisits = routeVisits.filter((v) => v.status === 'PENDIENTE');
    const extraStops = routeVisits.filter((v) => v.isExtra === true).length;

    let sameCity = false;
    if (targetCityNorm) {
      for (const v of routeVisits) {
        const c = clientsById.get(v.clientId);
        if (c && normalizeCity(c.city) === targetCityNorm) {
          sameCity = true;
          break;
        }
      }
    }

    let polylineDistanceMeters: number | null = null;
    let nearestPendingStopMeters: number | null = null;
    let nearestPendingStopName: string | null = null;
    let nearestAnyStopMeters: number | null = null;
    let nearestAnyStopName: string | null = null;
    let liveGpsMeters: number | null = null;

    if (hasValidGps) {
      const geomKey = `${route.id}_${day}`;
      const encodedPoly = state.routeGeometries?.[geomKey];
      if (encodedPoly) {
        const pts = decodeOsrmPolyline(encodedPoly);
        polylineDistanceMeters = distanceToPolylineMeters(clientLat, clientLng, pts);
      }

      for (const v of routeVisits) {
        const vLat = Number(v.lat || 0);
        const vLng = Number(v.lng || 0);
        if (!vLat || !vLng) continue;
        const d = Math.round(haversineMeters(clientLat, clientLng, vLat, vLng));
        if (nearestAnyStopMeters === null || d < nearestAnyStopMeters) {
          nearestAnyStopMeters = d;
          nearestAnyStopName = v.clientName;
        }
        if (v.status === 'PENDIENTE' && (nearestPendingStopMeters === null || d < nearestPendingStopMeters)) {
          nearestPendingStopMeters = d;
          nearestPendingStopName = v.clientName;
        }
      }

      const live = latestGpsByRoute.get(route.id);
      if (live) {
        liveGpsMeters = Math.round(haversineMeters(clientLat, clientLng, live.lat, live.lng));
      }
    }

    const candidates = [
      polylineDistanceMeters,
      nearestPendingStopMeters,
      nearestAnyStopMeters,
      liveGpsMeters,
    ].filter((n): n is number => typeof n === 'number' && Number.isFinite(n));

    const effectiveDistanceMeters = candidates.length > 0 ? Math.min(...candidates) : null;

    let tier: ProximityTier = 'sin_gps';
    let tierLabel = 'Sin GPS';
    let score = 500000;
    let reason = '';

    if (hasValidGps && effectiveDistanceMeters !== null) {
      // Score compuesto: prioriza proximidad real al paso + bonus si aún tiene paradas pendientes cerca + misma ciudad
      score = effectiveDistanceMeters + routeVisits.length * 40;
      if (nearestPendingStopMeters !== null && nearestPendingStopMeters <= 3000) {
        score -= 350; // Todavía no pasa por ahí
      }
      if (sameCity) {
        score -= 250;
      }

      if (effectiveDistanceMeters <= 600) {
        tier = 'en_paso';
        tierLabel = 'De paso en ruta';
      } else if (effectiveDistanceMeters <= 2500) {
        tier = 'muy_cerca';
        tierLabel = 'Muy cerca';
      } else if (effectiveDistanceMeters <= 8000 || sameCity) {
        tier = 'misma_zona';
        tierLabel = 'Misma zona';
      } else {
        tier = 'desvio';
        tierLabel = 'Desvío mayor';
      }

      if (nearestPendingStopMeters !== null && nearestPendingStopName) {
        reason = `Pasa a ${formatMetersShort(effectiveDistanceMeters)} (parada pendiente más cercana: ${nearestPendingStopName} a ${formatMetersShort(nearestPendingStopMeters)})`;
      } else if (polylineDistanceMeters !== null) {
        reason = `El trayecto vial del día pasa a ${formatMetersShort(polylineDistanceMeters)} del cliente`;
      } else if (nearestAnyStopMeters !== null && nearestAnyStopName) {
        reason = `Parada más cercana del día: ${nearestAnyStopName} (${formatMetersShort(nearestAnyStopMeters)})`;
      } else if (liveGpsMeters !== null) {
        reason = `Unidad actualmente a ${formatMetersShort(liveGpsMeters)} (GPS en vivo)`;
      }
    } else if (hasValidGps) {
      // Ruta sin paradas asignadas ese día
      tier = 'desvio';
      tierLabel = 'Sin paradas hoy';
      score = 200000 + routeVisits.length * 40;
      reason = `Esta ruta no tiene paradas registradas para el ${day}`;
    } else {
      // Cliente sin GPS: usar coincidencia de ciudad y carga
      tier = sameCity ? 'misma_zona' : 'sin_gps';
      tierLabel = sameCity ? 'Misma ciudad (Sin GPS)' : 'Sin GPS';
      score = (sameCity ? 1000 : 100000) + routeVisits.length * 100;
      reason = sameCity
        ? `Atiende ${client.city} el ${day} (${routeVisits.length} paradas)`
        : `Cliente sin coordenadas GPS — ${routeVisits.length} paradas el ${day}`;
    }

    return {
      routeId: route.id,
      routeName: route.name,
      recommended: false,
      tier,
      tierLabel,
      distanceMeters: effectiveDistanceMeters,
      polylineDistanceMeters,
      nearestPendingStopMeters,
      nearestPendingStopName,
      nearestAnyStopMeters,
      nearestAnyStopName,
      liveGpsMeters,
      sameCity,
      totalStops: routeVisits.length,
      pendingStops: pendingVisits.length,
      extraStops,
      reason,
      score,
    };
  });

  suggestions.sort((a, b) => a.score - b.score);
  if (suggestions.length > 0) {
    suggestions[0].recommended = true;
  }

  return {
    client,
    day,
    hasValidGps,
    existingVisitsToday,
    suggestions,
  };
}

/**
 * Inserta una visita en state.visits en la posición óptima dentro de las paradas PENDIENTES
 * de esa ruta y día para minimizar el desvío (en lugar de mandarla al final).
 */
export function insertVisitOptimallyInState(
  state: AppState,
  newVisit: PlannedVisit
): { insertedIndex: number; pendingPosition: number; totalPending: number } {
  if (!Array.isArray(state.visits)) state.visits = [];

  const pendingIndices: number[] = [];
  const pendingStops: PlannedVisit[] = [];
  state.visits.forEach((v, idx) => {
    if (v.routeId === newVisit.routeId && v.day === newVisit.day && v.status === 'PENDIENTE') {
      pendingIndices.push(idx);
      pendingStops.push(v);
    }
  });

  const hasCoords =
    Number.isFinite(newVisit.lat) &&
    Number.isFinite(newVisit.lng) &&
    newVisit.lat !== 0 &&
    newVisit.lng !== 0;

  if (!hasCoords || pendingStops.length === 0) {
    state.visits.push(newVisit);
    return {
      insertedIndex: state.visits.length - 1,
      pendingPosition: pendingStops.length + 1,
      totalPending: pendingStops.length + 1,
    };
  }

  // Evaluar cada ranura [0 .. pendingStops.length] por incremento mínimo de distancia
  let bestSlot = pendingStops.length;
  let bestDelta = Infinity;

  for (let slot = 0; slot <= pendingStops.length; slot++) {
    const prevPt =
      slot === 0
        ? DEPOT_COORDS
        : pendingStops[slot - 1].lat && pendingStops[slot - 1].lng
        ? { lat: pendingStops[slot - 1].lat, lng: pendingStops[slot - 1].lng }
        : DEPOT_COORDS;
    const nextStop = slot < pendingStops.length ? pendingStops[slot] : null;
    const nextPt =
      nextStop && nextStop.lat && nextStop.lng
        ? { lat: nextStop.lat, lng: nextStop.lng }
        : null;

    let delta: number;
    if (nextPt) {
      const before = haversineMeters(prevPt.lat, prevPt.lng, nextPt.lat, nextPt.lng);
      const after =
        haversineMeters(prevPt.lat, prevPt.lng, newVisit.lat, newVisit.lng) +
        haversineMeters(newVisit.lat, newVisit.lng, nextPt.lat, nextPt.lng);
      delta = after - before;
    } else {
      delta = haversineMeters(prevPt.lat, prevPt.lng, newVisit.lat, newVisit.lng);
    }

    if (delta < bestDelta) {
      bestDelta = delta;
      bestSlot = slot;
    }
  }

  const arrayInsertIdx =
    bestSlot < pendingIndices.length
      ? pendingIndices[bestSlot]
      : pendingIndices[pendingIndices.length - 1] + 1;

  state.visits.splice(arrayInsertIdx, 0, newVisit);

  return {
    insertedIndex: arrayInsertIdx,
    pendingPosition: bestSlot + 1,
    totalPending: pendingStops.length + 1,
  };
}

/**
 * Recalcula la polilínea OSRM de una ruta-día en segundo plano (best-effort)
 * después de agregar/reasignar una visita extra para que el mapa refleje el nuevo trazado.
 */
export async function refreshRouteGeometryBestEffort(
  state: AppState,
  routeId: number,
  day: string
): Promise<boolean> {
  try {
    const pendingWithCoords = (state.visits || [])
      .filter((v) => v.routeId === routeId && v.day === day && v.status === 'PENDIENTE' && v.lat && v.lng)
      .map((v, idx) => ({ id: idx + 1, lat: Number(v.lat), lng: Number(v.lng), _visit: v }));

    if (pendingWithCoords.length === 0) return false;

    const opt = await optimizeRouteOrderWithRoads(pendingWithCoords, DEPOT_COORDS, {
      skipDiskCache: true,
    });
    if (opt.metrics.source !== 'osrm') return false;

    const geomKey = `${routeId}_${day}`;
    if (!state.routeGeometries) state.routeGeometries = {};
    if (!state.routeMetrics) state.routeMetrics = {};
    if (opt.polyline) state.routeGeometries[geomKey] = opt.polyline;
    state.routeMetrics[geomKey] = opt.metrics;
    return true;
  } catch {
    return false;
  }
}

/**
 * Respaldo asíncrono (best-effort) de reportes de clientes no registrados en la pestaña
 * `Clientes_No_Registrados` del Google Sheet maestro para consulta de Gerencia y Administración.
 */
export async function appendUnregisteredClientReportToSheet(report: UnregisteredClientReport): Promise<void> {
  try {
    const token = await getGoogleAccessToken();
    if (!token) return;

    const metaRes = await fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${MASTER_SPREADSHEET_ID}?fields=sheets.properties.title`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    if (!metaRes.ok) return;
    const metaData: any = await metaRes.json();
    const exists = (metaData.sheets || []).some(
      (s: any) => s?.properties?.title === UNREGISTERED_SHEET_TAB
    );

    if (!exists) {
      await fetch(
        `https://sheets.googleapis.com/v4/spreadsheets/${MASTER_SPREADSHEET_ID}:batchUpdate`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            requests: [{ addSheet: { properties: { title: UNREGISTERED_SHEET_TAB } } }]
          })
        }
      );
      await fetch(
        `https://sheets.googleapis.com/v4/spreadsheets/${MASTER_SPREADSHEET_ID}/values/${encodeURIComponent(UNREGISTERED_SHEET_TAB)}!A1:M1?valueInputOption=USER_ENTERED`,
        {
          method: 'PUT',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            values: [[
              'ID Reporte', 'Fecha/Hora', 'Ruta', 'Día', 'Reportado Por',
              'Nombre Cliente', 'Teléfono', 'Dirección / Referencia', 'Ciudad',
              'Latitud', 'Longitud', 'Google Maps', 'Notas / Estatus'
            ]]
          })
        }
      );
    }

    const mapsUrl = `https://www.google.com/maps?q=${report.lat},${report.lng}`;
    await fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${MASTER_SPREADSHEET_ID}/values/${encodeURIComponent(UNREGISTERED_SHEET_TAB)}!A:M:append?valueInputOption=USER_ENTERED`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          values: [[
            report.id,
            report.reportedAt,
            report.routeName,
            report.day,
            report.reportedBy,
            report.clientName,
            report.phone || '',
            report.addressReference || '',
            report.city || '',
            report.lat,
            report.lng,
            mapsUrl,
            `${report.status}${report.notes ? ' | ' + report.notes : ''}`
          ]]
        })
      }
    );
  } catch (err: any) {
    console.warn('[customerServiceService] Aviso guardando cliente no registrado en Sheets:', err?.message);
  }
}
