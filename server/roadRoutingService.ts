import fs from 'fs';
import crypto from 'crypto';

export interface GeoPoint {
  lat: number;
  lng: number;
}

export interface RoadRouteMetrics {
  realDistanceKm: number;
  realDurationMin: number;
  linearDistanceKm: number;
  detoursEliminated?: number;
  source: 'osrm' | 'haversine';
  stopsCount: number;
}

export interface RoadOptimizationResult<T> {
  ordered: T[];
  polyline: string | null;
  metrics: RoadRouteMetrics;
}

export interface MicrozoneCluster<T> {
  id: string;
  label: string;
  isRemote: boolean;
  centerLat: number;
  centerLng: number;
  clients: T[];
}

const OSRM_BASE = process.env.OSRM_BASE_URL || 'https://router.project-osrm.org';
const ROAD_CACHE_FILE = 'road_routing_cache.json';

interface CachedRouteEntry {
  orderedIds: (number | string)[];
  polyline: string | null;
  metrics: RoadRouteMetrics;
  savedAt: number;
}

let _memoryCache: Record<string, CachedRouteEntry> | null = null;

function loadRoadCache(): Record<string, CachedRouteEntry> {
  if (_memoryCache) return _memoryCache;
  try {
    if (fs.existsSync(ROAD_CACHE_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(ROAD_CACHE_FILE, 'utf8'));
      if (parsed && typeof parsed === 'object') {
        _memoryCache = parsed;
        return _memoryCache!;
      }
    }
  } catch {}
  _memoryCache = {};
  return _memoryCache;
}

function saveRoadCache(cache: Record<string, CachedRouteEntry>) {
  _memoryCache = cache;
  try {
    // Keep cache compact (max 120 route-day entries)
    const entries = Object.entries(cache);
    if (entries.length > 120) {
      entries.sort((a, b) => (b[1].savedAt || 0) - (a[1].savedAt || 0));
      const trimmed: Record<string, CachedRouteEntry> = {};
      for (const [k, v] of entries.slice(0, 100)) trimmed[k] = v;
      _memoryCache = trimmed;
    }
    fs.writeFileSync(ROAD_CACHE_FILE, JSON.stringify(_memoryCache));
  } catch {}
}

export function haversineMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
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

function normalizeText(str: string): string {
  return (str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Extrae una etiqueta normalizada de ranchería, colonia o corredor carretero desde el campo street.
 */
export function extractMicrozoneTag(street: string): string | null {
  const norm = normalizeText(street);
  if (!norm || norm.length < 4) return null;

  // 1. Rancherías / comunidades / ejidos explícitos
  const ranchMatch = norm.match(/\b(rancho|rancheria|ejido|comunidad|poblado|delegacion)\s+([a-z0-9]+(?:\s+[a-z0-9]+)?)/);
  if (ranchMatch) {
    return `${ranchMatch[1]} ${ranchMatch[2]}`.trim();
  }

  // 2. Colonias / fraccionamientos / barrios explícitos
  const colMatch = norm.match(/\b(colonia|col|fraccionamiento|fracc|barrio|lomas|prados|club)\s+([a-z0-9]+(?:\s+[a-z0-9]+)?)/);
  if (colMatch) {
    const prefix = colMatch[1] === 'col' ? 'colonia' : colMatch[1] === 'fracc' ? 'fraccionamiento' : colMatch[1];
    return `${prefix} ${colMatch[2]}`.trim();
  }

  // 3. Corredores carreteros frecuentes alrededor de San Juan de los Lagos
  if (norm.includes('san sebastian')) return 'corr san sebastian';
  if (norm.includes('aguirre')) return 'corr los aguirre';
  if (norm.includes('agostadero')) return 'rancho agostadero';
  if (norm.includes('desperdicio')) return 'camino desperdicio';
  if (norm.includes('mezquitic')) return 'mezquitic';
  if (norm.includes('transportina')) return 'santa maria transportina';
  if (norm.includes('espiritu santo')) return 'colonia espiritu santo';
  if (norm.includes('benito juarez')) return 'colonia benito juarez';
  if (norm.includes('rosario')) return 'colonia el rosario';
  if (norm.includes('sagrada familia')) return 'colonia sagrada familia';
  if (norm.includes('sangre de cristo')) return 'colonia sangre de cristo';

  return null;
}

/**
 * Agrupa clientes en microzonas indivisibles (rancherías alejadas y colonias urbanas)
 * para evitar que dos rutas distintas viajen el mismo día a la misma ranchería o colonia.
 */
export function buildMicrozoneClusters<T extends { id: number; lat: number; lng: number; street?: string; city?: string }>(
  clients: T[],
  urbanCenter: GeoPoint = { lat: 21.25113, lng: -102.32519 }
): MicrozoneCluster<T>[] {
  const n = clients.length;
  if (n === 0) return [];

  const parent = Array.from({ length: n }, (_, i) => i);
  const find = (i: number): number => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]];
      i = parent[i];
    }
    return i;
  };
  const union = (a: number, b: number) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[ra] = rb;
  };

  const tags = clients.map((c) => extractMicrozoneTag(c.street || ''));
  const distToCenterKm = clients.map((c) => haversineMeters(c.lat, c.lng, urbanCenter.lat, urbanCenter.lng) / 1000);

  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const dMeters = haversineMeters(clients[i].lat, clients[i].lng, clients[j].lat, clients[j].lng);
      const bothRemote = distToCenterKm[i] > 3.0 && distToCenterKm[j] > 3.0;
      const eitherRemote = distToCenterKm[i] > 3.5 || distToCenterKm[j] > 3.5;

      // Misma ranchería / colonia detectada por texto y dentro de rango razonable
      if (tags[i] && tags[i] === tags[j]) {
        const maxTagDist = eitherRemote ? 4500 : 950;
        if (dMeters <= maxTagDist) {
          union(i, j);
          continue;
        }
      }

      // Agrupación espacial por proximidad física
      if (bothRemote) {
        // Rancherías / carreteras alejadas: radio amplio (1.8 km) para que NUNCA se dividan entre 2 rutas
        if (dMeters <= 1800) {
          union(i, j);
        }
      } else if (!eitherRemote) {
        // Zona urbana (colonias): radio compacto (240 m) para mantener cuadras/colonias unidas
        if (dMeters <= 240) {
          union(i, j);
        }
      } else {
        // Transición borde urbano - carretera
        if (dMeters <= 450) {
          union(i, j);
        }
      }
    }
  }

  const rawGroups = new Map<number, T[]>();
  for (let i = 0; i < n; i++) {
    const root = find(i);
    if (!rawGroups.has(root)) rawGroups.set(root, []);
    rawGroups.get(root)!.push(clients[i]);
  }

  const finalClusters: MicrozoneCluster<T>[] = [];
  let clusterCounter = 1;

  for (const group of rawGroups.values()) {
    const avgLat = group.reduce((s, c) => s + c.lat, 0) / group.length;
    const avgLng = group.reduce((s, c) => s + c.lng, 0) / group.length;
    const isRemote = haversineMeters(avgLat, avgLng, urbanCenter.lat, urbanCenter.lng) > 3000;

    // Determinar etiqueta más frecuente del grupo
    const tagCounts: Record<string, number> = {};
    for (const c of group) {
      const t = extractMicrozoneTag(c.street || '');
      if (t) tagCounts[t] = (tagCounts[t] || 0) + 1;
    }
    const topTag = Object.entries(tagCounts).sort((a, b) => b[1] - a[1])[0]?.[0];

    // Solo subdividir bloques urbanos muy grandes (> 14 paradas en un mismo día) para permitir balanceo justo entre rutas,
    // NUNCA dividir rancherías alejadas (hasta 28 paradas juntas se quedan indivisibles en una sola ruta).
    const maxChunk = isRemote ? 28 : 14;
    if (group.length > maxChunk) {
      // Ordenar por eje principal (lat o lng de mayor dispersión) para cortar en bloques contiguos
      const lats = group.map((c) => c.lat);
      const lngs = group.map((c) => c.lng);
      const latSpan = Math.max(...lats) - Math.min(...lats);
      const lngSpan = Math.max(...lngs) - Math.min(...lngs);
      const sorted = [...group].sort((a, b) => (latSpan >= lngSpan ? a.lat - b.lat : a.lng - b.lng));

      const numChunks = Math.ceil(sorted.length / maxChunk);
      const chunkSize = Math.ceil(sorted.length / numChunks);
      for (let cIdx = 0; cIdx < numChunks; cIdx++) {
        const slice = sorted.slice(cIdx * chunkSize, (cIdx + 1) * chunkSize);
        if (slice.length === 0) continue;
        const cLat = slice.reduce((s, c) => s + c.lat, 0) / slice.length;
        const cLng = slice.reduce((s, c) => s + c.lng, 0) / slice.length;
        finalClusters.push({
          id: `mz-${clusterCounter++}`,
          label: topTag ? `${topTag} (${cIdx + 1})` : `Microzona Urbana ${clusterCounter}`,
          isRemote,
          centerLat: cLat,
          centerLng: cLng,
          clients: slice
        });
      }
    } else {
      finalClusters.push({
        id: `mz-${clusterCounter++}`,
        label: topTag || (isRemote ? `Ranchería ${clusterCounter}` : `Colonia ${clusterCounter}`),
        isRemote,
        centerLat: avgLat,
        centerLng: avgLng,
        clients: group
      });
    }
  }

  return finalClusters;
}

async function fetchWithTimeout(url: string, timeoutMs: number = 12000): Promise<any> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { 'User-Agent': 'LacteosTrujillos-Rutas/2.0' }
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Resuelve TSP asimétrico (Nearest Neighbor + 2-opt dirigido + Or-opt-1 + Or-opt-2)
 * minimizando una matriz de costo dirigida NxN donde nodo 0 es el punto de partida (DEPOT).
 */
function solveDirectedTSP(costMatrix: number[][], n: number): number[] {
  if (n <= 1) return [0];
  if (n === 2) return [0, 1];

  // 1. Vecino más cercano desde nodo 0
  const visited = new Array(n).fill(false);
  visited[0] = true;
  const order: number[] = [0];
  let curr = 0;

  for (let step = 1; step < n; step++) {
    let best = -1;
    let bestCost = Infinity;
    for (let j = 1; j < n; j++) {
      if (!visited[j]) {
        const c = costMatrix[curr][j];
        if (c < bestCost) {
          bestCost = c;
          best = j;
        }
      }
    }
    if (best === -1) break;
    visited[best] = true;
    order.push(best);
    curr = best;
  }

  const totalCost = (ord: number[]): number => {
    let sum = 0;
    for (let i = 0; i < ord.length - 1; i++) {
      sum += costMatrix[ord[i]][ord[i + 1]];
    }
    return sum;
  };

  let curTotal = totalCost(order);
  let improved = true;
  let maxPasses = 12;

  while (improved && maxPasses-- > 0) {
    improved = false;

    // 2. 2-opt dirigido (evalúa el costo real en el sentido invertido para respetar calles de 1 sentido)
    for (let i = 1; i < n - 2; i++) {
      for (let j = i + 1; j < n - 1; j++) {
        const cand = [
          ...order.slice(0, i),
          ...order.slice(i, j + 1).reverse(),
          ...order.slice(j + 1)
        ];
        const candCost = totalCost(cand);
        if (candCost + 1 < curTotal) {
          for (let k = 0; k < n; k++) order[k] = cand[k];
          curTotal = candCost;
          improved = true;
        }
      }
    }

    // 3. Or-opt-1 (reubicar 1 parada a la mejor posición de la ruta)
    for (let i = 1; i < n; i++) {
      const node = order[i];
      const without = [...order.slice(0, i), ...order.slice(i + 1)];
      let bestPos = -1;
      let bestCandCost = curTotal - 1;

      for (let p = 1; p <= without.length; p++) {
        if (p === i) continue;
        const cand = [...without.slice(0, p), node, ...without.slice(p)];
        const cc = totalCost(cand);
        if (cc < bestCandCost) {
          bestCandCost = cc;
          bestPos = p;
        }
      }

      if (bestPos !== -1) {
        const cand = [...without.slice(0, bestPos), node, ...without.slice(bestPos)];
        for (let k = 0; k < n; k++) order[k] = cand[k];
        curTotal = bestCandCost;
        improved = true;
      }
    }

    // 4. Or-opt-2 (reubicar bloques de 2 paradas contiguas)
    if (n >= 5) {
      for (let i = 1; i < n - 1; i++) {
        const pair = [order[i], order[i + 1]];
        const without = [...order.slice(0, i), ...order.slice(i + 2)];
        let bestPos = -1;
        let bestCandCost = curTotal - 1;

        for (let p = 1; p <= without.length; p++) {
          if (p === i) continue;
          const cand = [...without.slice(0, p), ...pair, ...without.slice(p)];
          const cc = totalCost(cand);
          if (cc < bestCandCost) {
            bestCandCost = cc;
            bestPos = p;
          }
        }

        if (bestPos !== -1) {
          const cand = [...without.slice(0, bestPos), ...pair, ...without.slice(bestPos)];
          for (let k = 0; k < n; k++) order[k] = cand[k];
          curTotal = bestCandCost;
          improved = true;
        }
      }
    }
  }

  return order;
}

/**
 * Optimiza el orden de visitas de una ruta-día usando distancias y tiempos reales por vías habilitadas (OSRM),
 * en Modo Híbrido (metros + 8 * segundos), respetando calles de 1 sentido, retornos y obstáculos urbanos.
 * Incluye caché local y fallback automático a Haversine si el servicio OSRM no está disponible.
 */
export async function optimizeRouteOrderWithRoads<T extends { id: number; lat: number; lng: number }>(
  clients: T[],
  depot: GeoPoint,
  options?: { skipDiskCache?: boolean }
): Promise<RoadOptimizationResult<T>> {
  if (clients.length === 0) {
    return {
      ordered: [],
      polyline: null,
      metrics: { realDistanceKm: 0, realDurationMin: 0, linearDistanceKm: 0, source: 'haversine', stopsCount: 0 }
    };
  }

  const pts: GeoPoint[] = [depot, ...clients.map((c) => ({ lat: c.lat, lng: c.lng }))];
  const n = pts.length;
  const skipDiskCache = Boolean(options?.skipDiskCache);

  // Firma determinística del conjunto de paradas para caché (v2: overview=full por calles exactas)
  const sigInput = `v2_full|${depot.lat.toFixed(4)},${depot.lng.toFixed(4)}|` +
    clients
      .map((c) => `${c.id}:${c.lat.toFixed(5)},${c.lng.toFixed(5)}`)
      .sort()
      .join(';');
  const cacheKey = crypto.createHash('md5').update(sigInput).digest('hex');

  const cache = skipDiskCache ? {} : loadRoadCache();
  const cached = !skipDiskCache ? cache[cacheKey] : null;
  // Caché válido por 7 días (solo entradas con geometría completa overview=full)
  if (
    cached &&
    cached.geomDetail === 'full' &&
    cached.metrics?.source === 'osrm' &&
    Date.now() - (cached.savedAt || 0) < 7 * 24 * 3600 * 1000
  ) {
    const byId = new Map(clients.map((c) => [c.id, c]));
    const restored = cached.orderedIds.map((id) => byId.get(Number(id))).filter(Boolean) as T[];
    if (restored.length === clients.length) {
      return {
        ordered: restored,
        polyline: cached.polyline,
        metrics: cached.metrics
      };
    }
  }

  // Fallback helper basado en Haversine real
  const buildHaversineFallback = (): RoadOptimizationResult<T> => {
    const hMatrix: number[][] = Array.from({ length: n }, () => new Array(n).fill(0));
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        hMatrix[i][j] = i === j ? 0 : haversineMeters(pts[i].lat, pts[i].lng, pts[j].lat, pts[j].lng);
      }
    }
    const orderIdx = solveDirectedTSP(hMatrix, n);
    let linMeters = 0;
    for (let i = 0; i < orderIdx.length - 1; i++) {
      linMeters += hMatrix[orderIdx[i]][orderIdx[i + 1]];
    }
    const ordered = orderIdx.slice(1).map((idx) => clients[idx - 1]);
    // Estimación conservadora si no hay conexión a OSRM (factor tortuosidad 1.35x, 38 km/h)
    const estKm = (linMeters * 1.35) / 1000;
    return {
      ordered,
      polyline: null,
      metrics: {
        realDistanceKm: Number(estKm.toFixed(1)),
        realDurationMin: Math.round((estKm / 38) * 60),
        linearDistanceKm: Number((linMeters / 1000).toFixed(1)),
        source: 'haversine',
        stopsCount: ordered.length
      }
    };
  };

  // OSRM Table API soporta hasta 100 coordenadas en una sola consulta
  if (n > 98) {
    return buildHaversineFallback();
  }

  try {
    const coordsStr = pts.map((p) => `${p.lng.toFixed(6)},${p.lat.toFixed(6)}`).join(';');
    const tableUrl = `${OSRM_BASE}/table/v1/driving/${coordsStr}?annotations=duration,distance`;

    let tableData: any = null;
    try {
      tableData = await fetchWithTimeout(tableUrl, 12000);
    } catch {
      await sleep(500);
      tableData = await fetchWithTimeout(tableUrl, 12000);
    }

    if (!tableData || tableData.code !== 'Ok' || !Array.isArray(tableData.distances) || !Array.isArray(tableData.durations)) {
      return buildHaversineFallback();
    }

    const distM: number[][] = tableData.distances;
    const durS: number[][] = tableData.durations;

    // Matriz de costo Modo Híbrido: metros reales + 8 * segundos reales
    // Evita tanto rodeos innecesarios en km como trampas de 1 sentido/retornos lentos.
    const hybridMatrix: number[][] = Array.from({ length: n }, () => new Array(n).fill(0));
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        if (i === j) {
          hybridMatrix[i][j] = 0;
        } else {
          const d = distM[i][j];
          const t = durS[i][j];
          if (typeof d === 'number' && typeof t === 'number' && isFinite(d) && isFinite(t)) {
            hybridMatrix[i][j] = d + t * 8;
          } else {
            // Penalización alta si OSRM indica tramo desconectado
            hybridMatrix[i][j] = haversineMeters(pts[i].lat, pts[i].lng, pts[j].lat, pts[j].lng) * 4;
          }
        }
      }
    }

    const orderIdx = solveDirectedTSP(hybridMatrix, n);
    const ordered = orderIdx.slice(1).map((idx) => clients[idx - 1]);

    let totalDistM = 0;
    let totalDurS = 0;
    let totalLinearM = 0;
    for (let i = 0; i < orderIdx.length - 1; i++) {
      const a = orderIdx[i];
      const b = orderIdx[i + 1];
      totalDistM += typeof distM[a][b] === 'number' ? distM[a][b] : haversineMeters(pts[a].lat, pts[a].lng, pts[b].lat, pts[b].lng);
      totalDurS += typeof durS[a][b] === 'number' ? durS[a][b] : 0;
      totalLinearM += haversineMeters(pts[a].lat, pts[a].lng, pts[b].lat, pts[b].lng);
    }

    // Obtener geometría completa real sobre calles (overview=full para respetar cada esquina y no cruzar manzanas)
    let polyline: string | null = null;
    try {
      await sleep(150);
      const orderedCoordsStr = orderIdx
        .map((idx) => `${pts[idx].lng.toFixed(6)},${pts[idx].lat.toFixed(6)}`)
        .join(';');
      const routeUrl = `${OSRM_BASE}/route/v1/driving/${orderedCoordsStr}?overview=full&geometries=polyline`;
      const routeData = await fetchWithTimeout(routeUrl, 12000);
      if (routeData && routeData.code === 'Ok' && routeData.routes?.[0]?.geometry) {
        polyline = routeData.routes[0].geometry;
        if (typeof routeData.routes[0].distance === 'number') {
          totalDistM = routeData.routes[0].distance;
        }
        if (typeof routeData.routes[0].duration === 'number') {
          totalDurS = routeData.routes[0].duration;
        }
      }
    } catch (geomErr: any) {
      console.warn('[roadRoutingService] Geometría OSRM no disponible (se mantiene orden vial real):', geomErr?.message || geomErr);
    }

    const metrics: RoadRouteMetrics = {
      realDistanceKm: Number((totalDistM / 1000).toFixed(1)),
      realDurationMin: Math.round(totalDurS / 60),
      linearDistanceKm: Number((totalLinearM / 1000).toFixed(1)),
      source: 'osrm',
      stopsCount: ordered.length
    };

    if (!skipDiskCache) {
      cache[cacheKey] = {
        orderedIds: ordered.map((c) => c.id),
        polyline,
        metrics,
        geomDetail: 'full',
        savedAt: Date.now()
      };
      saveRoadCache(cache);
      // Respetar rate-limit amigable en OSRM público durante planeaciones masivas
      await sleep(250);
    }

    return { ordered, polyline, metrics };
  } catch (err: any) {
    console.warn('[roadRoutingService] Fallback a Haversine por error OSRM:', err?.message || err);
    return buildHaversineFallback();
  }
}
