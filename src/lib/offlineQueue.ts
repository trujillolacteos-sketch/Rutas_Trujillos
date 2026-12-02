export type OfflineActionType = 'visit_status' | 'tracking_log';

export interface OfflineQueuedAction {
  id: string;
  type: OfflineActionType;
  payload: any;
  createdAt: number;
}

const QUEUE_KEY = 'offline_sync_queue';

export function getOfflineQueue(): OfflineQueuedAction[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(QUEUE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveOfflineQueue(items: OfflineQueuedAction[]) {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(QUEUE_KEY, JSON.stringify(items));
    window.dispatchEvent(new CustomEvent('offline-queue-updated', { detail: { count: items.length } }));
  } catch {}
}

export function enqueueOfflineAction(type: OfflineActionType, payload: any): OfflineQueuedAction[] {
  const queue = getOfflineQueue();

  // Si ya hay un cambio pendiente para el mismo visitId, conservar el estado más reciente
  let nextQueue = queue;
  if (type === 'visit_status' && payload?.visitId) {
    nextQueue = queue.filter(
      (item) => !(item.type === 'visit_status' && item.payload?.visitId === payload.visitId)
    );
  }

  nextQueue.push({
    id: `${type}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    type,
    payload,
    createdAt: Date.now()
  });

  saveOfflineQueue(nextQueue);
  return nextQueue;
}

export function getPendingVisitStatusMap(): Record<string, string> {
  const map: Record<string, string> = {};
  for (const item of getOfflineQueue()) {
    if (item.type === 'visit_status' && item.payload?.visitId && item.payload?.status) {
      map[item.payload.visitId] = item.payload.status;
    }
  }
  return map;
}

let _isFlushing = false;

export async function flushOfflineQueue(
  fetchFn: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>
): Promise<{ syncedCount: number; remainingCount: number }> {
  if (_isFlushing) {
    return { syncedCount: 0, remainingCount: getOfflineQueue().length };
  }
  const queue = getOfflineQueue();
  if (queue.length === 0) {
    return { syncedCount: 0, remainingCount: 0 };
  }

  _isFlushing = true;
  let syncedCount = 0;
  const remaining: OfflineQueuedAction[] = [];

  try {
    for (const item of queue) {
      try {
        const endpoint = item.type === 'visit_status' ? '/api/visit/status' : '/api/tracking';
        const res = await fetchFn(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(item.payload)
        });
        if (res.ok) {
          syncedCount++;
        } else if (res.status === 503 || res.status === 0 || res.status >= 500) {
          // Aún sin conexión o servidor reiniciando: conservar para siguiente intento
          remaining.push(item);
        } else {
          // Error 4xx permanente (ej. visita eliminada): descartar para no bloquear la cola
          syncedCount++;
        }
      } catch {
        remaining.push(item);
      }
    }
  } finally {
    saveOfflineQueue(remaining);
    _isFlushing = false;
  }

  return { syncedCount, remainingCount: remaining.length };
}
