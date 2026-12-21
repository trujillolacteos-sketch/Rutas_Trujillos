import fs from 'fs';
import { executeKw, ensureOpenSessionsAssignedToRouteDrivers } from './odoo';
import { db } from '../src/db/index.ts';
import { commissions } from '../src/db/schema.ts';
import { inArray } from 'drizzle-orm';
import cron from 'node-cron';

const STORE_FILE = 'data_store.json';

function normalizeText(value: unknown) {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();
}

function isCustomerAccountPayment(paymentMethod: any) {
  if (!paymentMethod) return false;

  // Odoo devuelve Many2one como [id, nombre].
  const methodName = Array.isArray(paymentMethod)
    ? paymentMethod[1]
    : paymentMethod;

  const normalized = normalizeText(methodName);

  // Contempla Odoo en inglés y español.
  return (
    normalized.includes('customer account') ||
    normalized.includes('cuenta de cliente') ||
    normalized.includes('cuenta del cliente') ||
    normalized.includes('cuenta cliente')
  );
}

function getCommissionSettings() {
  let rateCompany = 0.01;
  let ratePerson = 0.015;
  let adjustmentMultiplier = 1;
  let clientOverrides: Record<string, any> = {};

  try {
    if (fs.existsSync(STORE_FILE)) {
      const state = JSON.parse(fs.readFileSync(STORE_FILE, 'utf8'));
      clientOverrides = state.clientOverrides || {};

      if (state.settings) {
        if (typeof state.settings.commissionRateCompany === 'number') {
          rateCompany = state.settings.commissionRateCompany / 100;
        }
        if (typeof state.settings.commissionRatePerson === 'number') {
          ratePerson = state.settings.commissionRatePerson / 100;
        }
        if (
          typeof state.settings.commissionAdjustmentMultiplier === 'number' &&
          Number.isFinite(state.settings.commissionAdjustmentMultiplier) &&
          state.settings.commissionAdjustmentMultiplier >= 0
        ) {
          adjustmentMultiplier = state.settings.commissionAdjustmentMultiplier;
        }
      }
    }
  } catch (e) {
    console.error('No se pudieron leer los ajustes de comisión:', e);
  }

  return { rateCompany, ratePerson, adjustmentMultiplier, clientOverrides };
}

const COMMISSIONS_FILE = 'commissions_store.json';
let _commissionsCache: any[] | null = null;
let _commissionsSyncInFlight = false;
let _posSessionsCheckInFlight = false;

export function loadLocalCommissions(): any[] {
  if (_commissionsCache) {
    return _commissionsCache;
  }
  if (fs.existsSync(COMMISSIONS_FILE)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(COMMISSIONS_FILE, 'utf8'));
      _commissionsCache = Array.isArray(parsed) ? parsed : [];
      return _commissionsCache;
    } catch (e) {
      console.error('Error reading commissions_store.json:', e);
    }
  }
  _commissionsCache = [];
  return _commissionsCache;
}

export function saveLocalCommissions(records: any[]) {
  _commissionsCache = Array.isArray(records) ? records : [];
  try {
    const payload = JSON.stringify(_commissionsCache);
    const tmpFile = `${COMMISSIONS_FILE}.tmp`;
    fs.promises
      .writeFile(tmpFile, payload, 'utf8')
      .then(() => fs.promises.rename(tmpFile, COMMISSIONS_FILE))
      .catch((e) => console.error('Error saving commissions_store.json:', e));
  } catch (e) {
    console.error('Error serializing commissions_store.json:', e);
  }
}

// Sync every 15 minutes, with POS auto-assignment every 3 minutes
export function startOdooSync() {
  // Verificación y asignación inicial de sesiones de TPV
  setTimeout(() => {
    ensureOpenSessionsAssignedToRouteDrivers().catch(e => console.error('[OdooSync] Initial POS assign error:', e));
  }, 5000);

  cron.schedule('*/15 * * * *', async () => {
    if (_commissionsSyncInFlight) {
      console.log('[OdooSync] Sincronización previa en curso, omitiendo ciclo solapado.');
      return;
    }
    _commissionsSyncInFlight = true;
    console.log('Running Odoo Sync...');
    try {
      await syncCommissions();
    } catch (e) {
      console.error('Error in Odoo sync:', e);
    } finally {
      _commissionsSyncInFlight = false;
    }
  });

  // Reconciliación continua de sesiones abiertas de POS cada 3 minutos
  cron.schedule('*/3 * * * *', async () => {
    if (_posSessionsCheckInFlight) return;
    _posSessionsCheckInFlight = true;
    try {
      await ensureOpenSessionsAssignedToRouteDrivers();
    } catch (e) {
      console.error('Error in POS sessions periodic auto-assign:', e);
    } finally {
      _posSessionsCheckInFlight = false;
    }
  });
}

export async function syncCommissions() {
  const dateAgo = new Date();
  dateAgo.setDate(dateAgo.getDate() - 100);
  const dateString = dateAgo.toISOString().split('T')[0] + ' 00:00:00';

  const orders = await executeKw(
    'pos.order',
    'search_read',
    [[['date_order', '>=', dateString]]],
    {
      fields: [
        'id',
        'name',
        'date_order',
        'partner_id',
        'config_id',
        'amount_total',
        'payment_ids',
        'state',
      ],
      limit: 5000,
    },
  );

  // Sólo consideramos ventas POS operativas. Evitamos borradores/cancelaciones.
  const validOrders = (orders || []).filter((o: any) => {
    const state = normalizeText(o.state);
    return state !== 'draft' && state !== 'cancel' && state !== 'cancelled';
  });

  // Regla: Las comisiones son sobre VENTA HECHA, condicionadas únicamente a tener cliente asignado.
  // Ya no se requiere consultar pos.payment ni condicionar a venta cobrada / crédito.
  const partnerIds = new Set<number>();
  for (const o of validOrders) {
    if (o.partner_id) partnerIds.add(o.partner_id[0]);
  }

  const partnersMap = new Map<number, any>();
  if (partnerIds.size > 0) {
    const partners = await executeKw(
      'res.partner',
      'search_read',
      [[['id', 'in', Array.from(partnerIds)]]],
      { fields: ['id', 'name', 'company_type', 'is_company'] },
    );

    for (const p of partners || []) {
      partnersMap.set(p.id, p);
    }
  }
  // Leemos registros existentes para preservar pagos previos
  const existingByOrderId = new Map<number, any>();
  const orderIds = validOrders.map((o: any) => o.id);
  let dbAvailable = true;

  if (orderIds.length > 0) {
    try {
      const existing = await db
        .select()
        .from(commissions)
        .where(inArray(commissions.orderId, orderIds));

      for (const row of existing) existingByOrderId.set(row.orderId, row);
    } catch (dbErr) {
      dbAvailable = false;
      const localExisting = loadLocalCommissions();
      for (const row of localExisting) existingByOrderId.set(row.orderId, row);
    }
  }

  const {
    rateCompany,
    ratePerson,
    adjustmentMultiplier,
    clientOverrides,
  } = getCommissionSettings();

  const newRecords: any[] = [];

  for (const o of validOrders) {
    // Venta POS sin cliente = Se registra para análisis de ventas totales y sin cliente (con comisión = 0).
    if (!o.partner_id) {
      const previous = existingByOrderId.get(o.id);
      newRecords.push({
        orderId: o.id,
        orderName: o.name,
        routeId: o.config_id ? o.config_id[0] : 0,
        clientId: null,
        clientName: 'Público General (Sin Cliente)',
        clientType: 'sin_cliente',
        orderTotal: Number(o.amount_total || 0),
        commissionAmount: 0,
        commissionRate: 0,
        isPaid: previous?.isPaid ?? false,
        isLiquidated: false,
        dateOrder: new Date(o.date_order),
      });
      continue;
    }

    const pId = o.partner_id[0];
    const partner = partnersMap.get(pId);
    if (!partner) continue;

    const overrideType = clientOverrides?.[pId]?.clientType || null;
    const isCompany = overrideType
      ? overrideType === 'company'
      : partner.company_type === 'company' || partner.is_company;

    const baseRate = isCompany ? rateCompany : ratePerson;
    const effectiveRate = baseRate * adjustmentMultiplier;
    const commissionAmount = Number(o.amount_total || 0) * effectiveRate;
    const previous = existingByOrderId.get(o.id);

    newRecords.push({
      orderId: o.id,
      orderName: o.name,
      routeId: o.config_id ? o.config_id[0] : 0,
      clientId: pId,
      clientName: partner.name,
      clientType: isCompany ? 'company' : 'person',
      orderTotal: Number(o.amount_total || 0),
      commissionAmount,
      commissionRate: effectiveRate,
      isPaid: previous?.isPaid ?? false,
      isLiquidated: true, // Venta hecha con cliente asignado -> Comisión activa inmediata
      dateOrder: new Date(o.date_order),
    });
  }

  if (dbAvailable) {
    try {
      for (const record of newRecords) {
        await db
          .insert(commissions)
          .values(record)
          .onConflictDoUpdate({
            target: commissions.orderId,
            set: {
              routeId: record.routeId,
              clientId: record.clientId,
              clientType: record.clientType,
              commissionAmount: record.commissionAmount,
              commissionRate: record.commissionRate,
              clientName: record.clientName,
              orderTotal: record.orderTotal,
              isLiquidated: record.isLiquidated,
            },
          });
      }
    } catch (dbErr) {
      console.warn("DB save skipped for commissions (offline mode):", dbErr);
    }
  }

  // Always keep local commissions_store.json updated as reliable storage or fallback
  const localMap = new Map<number, any>();
  const currentLocal = loadLocalCommissions();
  for (const c of currentLocal) localMap.set(c.orderId, c);
  for (const r of newRecords) {
    const prev = localMap.get(r.orderId);
    localMap.set(r.orderId, {
      ...r,
      id: prev?.id || r.orderId,
      dateOrder: r.dateOrder instanceof Date ? r.dateOrder.toISOString() : r.dateOrder,
    });
  }
  saveLocalCommissions(Array.from(localMap.values()));
}
