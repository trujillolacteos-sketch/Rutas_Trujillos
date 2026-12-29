import { executeKw } from './odoo';
import {
  fetchGoogleSheetContabilidad,
  loadLocalContabilidad,
  MovimientoContable,
} from './contabilidadService';
import { loadRouteAssignmentsFromGoogleSheet } from './routeAssignmentsSheetService';

export interface DayReconciliationItem {
  date: string;        // YYYY-MM-DD
  dayLabel: string;    // Lun 21, Mar 22, etc.
  odooVentaTotal: number;
  odooEfectivo: number;
  odooCredito: number;
  odooTickets: number;
  contabEfectivo: number;
  diffVsOdooEfectivo: number;
  diffVsOdooVenta: number;
  sobrantes: number;
  faltantes: number;
  adelantos: number;
  dieselGastos: number;
  notas: string[];
}

export interface RouteReconciliationRow {
  routeId: number;
  routeName: string;
  driverName: string;
  odooVentaTotal: number;
  odooEfectivo: number;
  odooCredito: number;
  odooTickets: number;
  contabEfectivo: number;
  diffVsOdooEfectivo: number;
  diffVsOdooVenta: number;
  sobrantes: number;
  faltantes: number;
  adelantos: number;
  dieselGastos: number;
  days: DayReconciliationItem[];
}

export interface BanorteTransferItem {
  fecha: string;
  monto: number;
  motivo: string;
}

export interface UnmatchedRouteEntry {
  fecha: string;
  monto: number;
  motivo: string;
  cuentaMenor: string;
}

export interface OdooVsContabilidadResponse {
  semana: string;
  semanaNum: number;
  year: number;
  range: {
    start: string;
    end: string;
    label: string;
  };
  routes: RouteReconciliationRow[];
  extraOdooRoutes: Array<{
    routeName: string;
    odooVentaTotal: number;
    odooEfectivo: number;
    odooCredito: number;
    odooTickets: number;
  }>;
  unmatchedContabEntries: UnmatchedRouteEntry[];
  banorteTransfers: BanorteTransferItem[];
  totals: {
    rutasOdooVentaTotal: number;
    rutasOdooEfectivo: number;
    rutasOdooCredito: number;
    rutasOdooTickets: number;
    rutasContabEfectivo: number;
    rutasDiffVsOdooEfectivo: number;
    rutasDiffVsOdooVenta: number;
    sobrantesTotales: number;
    faltantesTotales: number;
    adelantosTotales: number;
    dieselTotales: number;
    // Global cuadre
    extraOdooPosEfectivo: number;
    extraOdooPosVenta: number;
    odooSaleOrdersTotal: number;
    odooSaleOrdersCount: number;
    contabVentaDirectaEfectivo: number;
    contabVentaDirectaBanorte: number;
    diferenciaEnCalculoContab: number;
    totalOdooEfectivoGlobal: number;
    totalOdooGlobal: number;
    totalContabVentasGlobal: number;
    diffGlobal: number;
    diffCreditoVsBanorte: number;
    diffVentaDirecta: number;
  };
  generatedAt: string;
}

const MX_OFFSET_MS = 6 * 3600 * 1000;
const DAY_SHORT = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
const MONTH_SHORT = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];

const reconciliationCache = new Map<string, { data: OdooVsContabilidadResponse; timestamp: number }>();
const CACHE_TTL = 2 * 60 * 1000;

function pad(n: number): string {
  return n < 10 ? '0' + n : String(n);
}

function formatDateStr(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function toOdooUtcStart(d: Date): string {
  return `${formatDateStr(d)} 06:00:00`;
}

function toOdooUtcEnd(d: Date): string {
  const next = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1);
  return `${formatDateStr(next)} 05:59:59`;
}

function utcStrToMxDateStr(utcStr: string): string {
  if (!utcStr) return '';
  const iso = utcStr.replace(' ', 'T') + (utcStr.endsWith('Z') ? '' : 'Z');
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return utcStr.split(' ')[0];
  const mx = new Date(dt.getTime() - MX_OFFSET_MS);
  return `${mx.getUTCFullYear()}-${pad(mx.getUTCMonth() + 1)}-${pad(mx.getUTCDate())}`;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Exact Excel =NUM.DE.SEMANA(fecha, 1) (Sunday-Saturday) date range for a given year & week number
 */
export function getExcelWeekRange(year: number, weekNum: number): { start: Date; end: Date } {
  const yearStart = new Date(year, 0, 1);
  const startDow = yearStart.getDay(); // 0 = Sun ... 6 = Sat
  if (weekNum <= 1) {
    const end = new Date(year, 0, 1 + (6 - startDow));
    return { start: yearStart, end };
  }
  // Sunday of weekNum: dayOfYear = (weekNum - 1) * 7 - startDow + 1
  const startDayOfYear = (weekNum - 1) * 7 - startDow + 1;
  const start = new Date(year, 0, startDayOfYear);
  const end = new Date(year, 0, startDayOfYear + 6);
  return { start, end };
}

function normalizeText(s: string): string {
  return String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  const dp: number[][] = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
  for (let i = 0; i <= a.length; i++) dp[i][0] = i;
  for (let j = 0; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  return dp[a.length][b.length];
}

function phoneticKey(word: string): string {
  return word
    .replace(/y/g, 'i')
    .replace(/v/g, 'b')
    .replace(/([a-z])\1+/g, '$1');
}

function matchDriverToRoute(
  motivo: string,
  routeMatchers: Array<{ routeId: number; routeName: string; driverName: string; tokens: string[]; routeNum: string }>
): { routeId: number; routeName: string; driverName: string } | null {
  const norm = normalizeText(motivo);
  if (!norm) return null;
  const words = norm.split(' ').filter(Boolean);

  // 1. Explicit "ruta 1" / "ruta 2" etc.
  for (const rm of routeMatchers) {
    if (rm.routeNum && new RegExp(`\\bruta\\s*${rm.routeNum}\\b`).test(norm)) {
      return rm;
    }
  }

  // 2. Exact token match against driver's first name / tokens (including phonetic match: marianna == mariana, geovanni == geovany)
  for (const rm of routeMatchers) {
    for (const tk of rm.tokens) {
      if (tk.length < 4) continue;
      const tkPh = phoneticKey(tk);
      if (words.some(w => w === tk || phoneticKey(w) === tkPh)) {
        return rm;
      }
    }
  }

  // 3. Fuzzy / typo-tolerant match (handles transpositions like "goevanni" -> "geovany")
  let bestMatch: { rm: (typeof routeMatchers)[number]; dist: number } | null = null;
  for (const rm of routeMatchers) {
    for (const tk of rm.tokens) {
      if (tk.length < 4) continue;
      const tkPh = phoneticKey(tk);
      for (const w of words) {
        if (w.length < 4 || w === 'ruta' || w === 'diesel' || w === 'faltan' || w === 'sobran' || w === 'adelanto') continue;
        const wPh = phoneticKey(w);
        const maxDist = tkPh.length >= 6 ? 2 : 1;
        const d = levenshtein(wPh, tkPh);
        if (d <= maxDist && (!bestMatch || d < bestMatch.dist)) {
          bestMatch = { rm, dist: d };
        }
      }
    }
  }
  return bestMatch ? bestMatch.rm : null;
}

export async function getOdooVsContabilidadReport(
  semanaParam: string | number,
  yearParam?: number,
  fallbackRouteEmployees?: Record<string, string>,
  forceRefresh = false,
  filterRouteId?: number,
  filterRouteName?: string
): Promise<OdooVsContabilidadResponse> {
  const parsedWeek = typeof semanaParam === 'number'
    ? semanaParam
    : parseInt(String(semanaParam || '').replace(/\D/g, ''), 10);
  const semanaNum = Number.isFinite(parsedWeek) && parsedWeek >= 1 && parsedWeek <= 54 ? parsedWeek : 52;
  const year = yearParam && Number.isFinite(yearParam) ? yearParam : new Date().getFullYear();

  const cacheKey = `${year}_W${semanaNum}`;
  let fullReport: OdooVsContabilidadResponse | null = null;
  if (!forceRefresh) {
    const cached = reconciliationCache.get(cacheKey);
    if (cached && Date.now() - cached.timestamp < CACHE_TTL) {
      fullReport = cached.data;
    }
  }

  const applySingleRouteFilter = (base: OdooVsContabilidadResponse): OdooVsContabilidadResponse => {
    const hasIdFilter = typeof filterRouteId === 'number' && Number.isFinite(filterRouteId) && filterRouteId > 0;
    const normFilterName = filterRouteName ? normalizeText(filterRouteName) : '';
    if (!hasIdFilter && !normFilterName) return base;

    const matchedRoutes = base.routes.filter(r => {
      if (hasIdFilter && r.routeId === filterRouteId) return true;
      if (normFilterName && normalizeText(r.routeName) === normFilterName) return true;
      return false;
    });

    const r = matchedRoutes[0];
    return {
      ...base,
      routes: matchedRoutes,
      extraOdooRoutes: [],
      unmatchedContabEntries: [],
      banorteTransfers: [],
      totals: {
        rutasOdooVentaTotal: r ? r.odooVentaTotal : 0,
        rutasOdooEfectivo: r ? r.odooEfectivo : 0,
        rutasOdooCredito: r ? r.odooCredito : 0,
        rutasOdooTickets: r ? r.odooTickets : 0,
        rutasContabEfectivo: r ? r.contabEfectivo : 0,
        rutasDiffVsOdooEfectivo: r ? r.diffVsOdooEfectivo : 0,
        rutasDiffVsOdooVenta: r ? r.diffVsOdooVenta : 0,
        sobrantesTotales: r ? r.sobrantes : 0,
        faltantesTotales: r ? r.faltantes : 0,
        adelantosTotales: r ? r.adelantos : 0,
        dieselTotales: r ? r.dieselGastos : 0,
        extraOdooPosEfectivo: 0,
        extraOdooPosVenta: 0,
        odooSaleOrdersTotal: 0,
        odooSaleOrdersCount: 0,
        contabVentaDirectaEfectivo: 0,
        contabVentaDirectaBanorte: 0,
        diferenciaEnCalculoContab: 0,
        totalOdooEfectivoGlobal: r ? r.odooEfectivo : 0,
        totalOdooGlobal: r ? r.odooVentaTotal : 0,
        totalContabVentasGlobal: r ? r.contabEfectivo : 0,
        diffGlobal: r ? r.diffVsOdooEfectivo : 0,
        diffCreditoVsBanorte: 0,
        diffVentaDirecta: 0,
      },
    };
  };

  if (fullReport) {
    return applySingleRouteFilter(fullReport);
  }

  const { start, end } = getExcelWeekRange(year, semanaNum);
  const startStr = formatDateStr(start);
  const endStr = formatDateStr(end);
  const rangeLabel = `${pad(start.getDate())} ${MONTH_SHORT[start.getMonth()]} – ${pad(end.getDate())} ${MONTH_SHORT[end.getMonth()]} ${end.getFullYear()}`;

  // 1. Load route-to-driver assignments, Contabilidad (Google Sheets), Odoo POS orders, and Odoo Sale Orders in parallel
  const [assignments, movsRaw, posOrders, saleOrders] = await Promise.all([
    loadRouteAssignmentsFromGoogleSheet().catch(() => null),
    fetchGoogleSheetContabilidad().catch(() => loadLocalContabilidad()),
    executeKw(
      'pos.order',
      'search_read',
      [[
        ['date_order', '>=', toOdooUtcStart(start)],
        ['date_order', '<=', toOdooUtcEnd(end)],
        ['state', 'not in', ['draft', 'cancel']],
      ]],
      { fields: ['id', 'date_order', 'config_id', 'amount_total'], limit: 4000 }
    ),
    executeKw(
      'sale.order',
      'search_read',
      [[
        ['date_order', '>=', toOdooUtcStart(start)],
        ['date_order', '<=', toOdooUtcEnd(end)],
        ['state', 'in', ['sale', 'done']],
      ]],
      { fields: ['id', 'name', 'date_order', 'amount_total'], limit: 500 }
    ),
  ]);

  const posOrderIds = (posOrders || []).map((o: any) => o.id);
  const posPayments = posOrderIds.length > 0
    ? await executeKw(
        'pos.payment',
        'search_read',
        [[['pos_order_id', 'in', posOrderIds]]],
        { fields: ['pos_order_id', 'payment_method_id', 'amount'], limit: 6000 }
      )
    : [];

  // Build route list & driver matchers (Rutas autorizadas / activas en Asignacion_Rutas)
  const routeEmployees: Record<string, string> = {
    ...(fallbackRouteEmployees || {}),
    ...(assignments?.routeEmployees || {}),
  };

  const authorizedRoutes: Array<{ routeId: number; routeName: string; driverName: string }> = [];
  const seenRouteIds = new Set<number>();

  if (assignments?.routeList && assignments.routeList.length > 0) {
    for (const r of assignments.routeList) {
      if (r.isAuthorized === false) continue;
      if (seenRouteIds.has(r.id)) continue;
      seenRouteIds.add(r.id);
      const drv = r.empleadoNombre || routeEmployees[String(r.id)] || routeEmployees[r.name] || '';
      authorizedRoutes.push({ routeId: r.id, routeName: r.name, driverName: drv });
    }
  }

  // Fallback if sheet routeList wasn't available
  if (authorizedRoutes.length === 0) {
    const defaults = [
      { routeId: 1, routeName: 'Ruta 1' },
      { routeId: 2, routeName: 'Ruta 2' },
      { routeId: 3, routeName: 'Ruta 3' },
      { routeId: 5, routeName: 'Ruta 4' },
    ];
    for (const d of defaults) {
      authorizedRoutes.push({
        ...d,
        driverName: routeEmployees[String(d.routeId)] || routeEmployees[d.routeName] || '',
      });
    }
  }

  authorizedRoutes.sort((a, b) => {
    const na = parseInt(a.routeName.replace(/\D/g, ''), 10) || a.routeId;
    const nb = parseInt(b.routeName.replace(/\D/g, ''), 10) || b.routeId;
    return na - nb;
  });

  const routeMatchers = authorizedRoutes.map(r => {
    const normDriver = normalizeText(r.driverName);
    const tokens = normDriver.split(' ').filter(t => t.length >= 4);
    const routeNum = r.routeName.replace(/\D/g, '');
    return { ...r, tokens, routeNum };
  });

  // Build day slots for the week (Sunday..Saturday, we'll keep days that have data or Mon-Sat)
  const weekDates: Array<{ date: string; dayLabel: string; dow: number }> = [];
  for (let i = 0; i < 7; i++) {
    const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
    weekDates.push({
      date: formatDateStr(d),
      dayLabel: `${DAY_SHORT[d.getDay()]} ${pad(d.getDate())}`,
      dow: d.getDay(),
    });
  }

  // Accumulator per authorized route
  type DayAcc = {
    odooVentaTotal: number;
    odooEfectivo: number;
    odooCredito: number;
    odooTickets: number;
    contabEfectivo: number;
    sobrantes: number;
    faltantes: number;
    adelantos: number;
    dieselGastos: number;
    notas: string[];
  };
  const createDayAcc = (): DayAcc => ({
    odooVentaTotal: 0,
    odooEfectivo: 0,
    odooCredito: 0,
    odooTickets: 0,
    contabEfectivo: 0,
    sobrantes: 0,
    faltantes: 0,
    adelantos: 0,
    dieselGastos: 0,
    notas: [],
  });

  const routeAccMap = new Map<number, { meta: (typeof authorizedRoutes)[number]; byDay: Map<string, DayAcc> }>();
  for (const r of authorizedRoutes) {
    const byDay = new Map<string, DayAcc>();
    for (const wd of weekDates) byDay.set(wd.date, createDayAcc());
    routeAccMap.set(r.routeId, { meta: r, byDay });
  }

  // Extra Odoo POS routes (e.g., Ruta 5 or archived POS that had sales this week)
  const extraOdooMap = new Map<number, { routeName: string; odooVentaTotal: number; odooEfectivo: number; odooCredito: number; odooTickets: number }>();

  // Map order -> { configId, routeName, dateMx }
  const orderMeta = new Map<number, { configId: number; routeName: string; dateMx: string }>();

  for (const o of posOrders || []) {
    const cfgId = Array.isArray(o.config_id) ? Number(o.config_id[0]) : 0;
    const cfgName = Array.isArray(o.config_id) ? String(o.config_id[1]) : 'Otra POS';
    const dateMx = utcStrToMxDateStr(o.date_order || '');
    const amt = Number(o.amount_total || 0);
    orderMeta.set(o.id, { configId: cfgId, routeName: cfgName, dateMx });

    const rAcc = routeAccMap.get(cfgId);
    if (rAcc) {
      const dAcc = rAcc.byDay.get(dateMx) || createDayAcc();
      dAcc.odooVentaTotal += amt;
      dAcc.odooTickets += 1;
      rAcc.byDay.set(dateMx, dAcc);
    } else {
      const ex = extraOdooMap.get(cfgId) || { routeName: cfgName, odooVentaTotal: 0, odooEfectivo: 0, odooCredito: 0, odooTickets: 0 };
      ex.odooVentaTotal += amt;
      ex.odooTickets += 1;
      extraOdooMap.set(cfgId, ex);
    }
  }

  for (const p of posPayments || []) {
    const oid = Array.isArray(p.pos_order_id) ? Number(p.pos_order_id[0]) : 0;
    const om = orderMeta.get(oid);
    if (!om) continue;
    const pmName = Array.isArray(p.payment_method_id) ? String(p.payment_method_id[1]) : '';
    const amt = Number(p.amount || 0);
    const isCash = /efectivo/i.test(pmName);

    const rAcc = routeAccMap.get(om.configId);
    if (rAcc) {
      const dAcc = rAcc.byDay.get(om.dateMx);
      if (dAcc) {
        if (isCash) dAcc.odooEfectivo += amt;
        else dAcc.odooCredito += amt;
      }
    } else {
      const ex = extraOdooMap.get(om.configId);
      if (ex) {
        if (isCash) ex.odooEfectivo += amt;
        else ex.odooCredito += amt;
      }
    }
  }

  // 2. Process Contabilidad movements for this week
  const weekMovs: MovimientoContable[] = (movsRaw || []).filter(m => {
    const isEmpQueseria = (m.empresa || 'Quesería').toLowerCase() !== 'rancho';
    if (!isEmpQueseria) return false;
    return (m.año === year && m.semanaNum === semanaNum) || (m.fecha >= startStr && m.fecha <= endStr);
  });

  const unmatchedContabEntries: UnmatchedRouteEntry[] = [];
  const banorteTransfers: BanorteTransferItem[] = [];
  let contabVentaDirectaEfectivo = 0;
  let contabVentaDirectaBanorte = 0;
  let diferenciaEnCalculoContab = 0;

  for (const m of weekMovs) {
    const cta = normalizeText(m.cuentaMenor);
    const mot = String(m.motivo || '').trim();
    const fisc = normalizeText(m.cuentaFiscal);
    const monto = Math.abs(Number(m.monto) || 0);

    if (m.tipoMovimiento === 'Entrada' && cta === 'ruta') {
      const matched = matchDriverToRoute(mot, routeMatchers);
      if (matched) {
        const rAcc = routeAccMap.get(matched.routeId);
        if (rAcc) {
          const dAcc = rAcc.byDay.get(m.fecha) || createDayAcc();
          dAcc.contabEfectivo += monto;
          rAcc.byDay.set(m.fecha, dAcc);
        }
      } else {
        unmatchedContabEntries.push({
          fecha: m.fecha,
          monto: round2(monto),
          motivo: mot || '(sin motivo)',
          cuentaMenor: m.cuentaMenor,
        });
      }
    } else if (cta === 'diferencia en ruta') {
      const matched = matchDriverToRoute(mot, routeMatchers);
      if (matched) {
        const rAcc = routeAccMap.get(matched.routeId);
        if (rAcc) {
          const dAcc = rAcc.byDay.get(m.fecha) || createDayAcc();
          if (m.tipoMovimiento === 'Entrada') {
            dAcc.sobrantes += monto;
            if (mot) dAcc.notas.push(`Sobrante +$${monto}: ${mot}`);
          } else if (/adelanto|prestamo|préstamo/i.test(mot)) {
            dAcc.adelantos += monto;
            if (mot) dAcc.notas.push(`Adelanto $${monto}: ${mot}`);
          } else {
            dAcc.faltantes += monto;
            if (mot) dAcc.notas.push(`Faltante -$${monto}: ${mot}`);
          }
          rAcc.byDay.set(m.fecha, dAcc);
        }
      } else if (monto > 0) {
        unmatchedContabEntries.push({
          fecha: m.fecha,
          monto: round2(m.tipoMovimiento === 'Salida' ? -monto : monto),
          motivo: mot || '(sin motivo)',
          cuentaMenor: m.cuentaMenor,
        });
      }
    } else if (m.tipoMovimiento === 'Salida' && cta === 'gastos rutas') {
      const matched = matchDriverToRoute(mot, routeMatchers);
      if (matched) {
        const rAcc = routeAccMap.get(matched.routeId);
        if (rAcc) {
          const dAcc = rAcc.byDay.get(m.fecha) || createDayAcc();
          dAcc.dieselGastos += monto;
          if (mot) dAcc.notas.push(`Gasto $${monto}: ${mot}`);
          rAcc.byDay.set(m.fecha, dAcc);
        }
      }
    } else if (m.tipoMovimiento === 'Entrada' && cta === 'venta directa') {
      if (fisc.includes('banorte') || fisc.includes('banco') || fisc.includes('transfer')) {
        contabVentaDirectaBanorte += monto;
        banorteTransfers.push({
          fecha: m.fecha,
          monto: round2(monto),
          motivo: mot || 'Transferencia Banorte',
        });
      } else {
        contabVentaDirectaEfectivo += monto;
      }
    } else if (cta.includes('diferencia en calculo')) {
      diferenciaEnCalculoContab += m.tipoMovimiento === 'Salida' ? -monto : monto;
    }
  }

  // 3. Assemble per-route rows and subtotals
  const routes: RouteReconciliationRow[] = [];
  let rutasOdooVentaTotal = 0;
  let rutasOdooEfectivo = 0;
  let rutasOdooCredito = 0;
  let rutasOdooTickets = 0;
  let rutasContabEfectivo = 0;
  let sobrantesTotales = 0;
  let faltantesTotales = 0;
  let adelantosTotales = 0;
  let dieselTotales = 0;

  for (const r of authorizedRoutes) {
    const acc = routeAccMap.get(r.routeId)!;
    let rOdooVenta = 0, rOdooEfec = 0, rOdooCred = 0, rTickets = 0;
    let rContEfec = 0, rSobr = 0, rFalt = 0, rAdel = 0, rDiesel = 0;
    const days: DayReconciliationItem[] = [];

    for (const wd of weekDates) {
      const d = acc.byDay.get(wd.date) || createDayAcc();
      const hasAny =
        d.odooVentaTotal !== 0 ||
        d.contabEfectivo !== 0 ||
        d.sobrantes !== 0 ||
        d.faltantes !== 0 ||
        d.adelantos !== 0 ||
        d.dieselGastos !== 0;

      // Always show Mon-Sat (dow 1..6), and Sunday only if it has activity
      if (wd.dow === 0 && !hasAny) continue;

      rOdooVenta += d.odooVentaTotal;
      rOdooEfec += d.odooEfectivo;
      rOdooCred += d.odooCredito;
      rTickets += d.odooTickets;
      rContEfec += d.contabEfectivo;
      rSobr += d.sobrantes;
      rFalt += d.faltantes;
      rAdel += d.adelantos;
      rDiesel += d.dieselGastos;

      days.push({
        date: wd.date,
        dayLabel: wd.dayLabel,
        odooVentaTotal: round2(d.odooVentaTotal),
        odooEfectivo: round2(d.odooEfectivo),
        odooCredito: round2(d.odooCredito),
        odooTickets: d.odooTickets,
        contabEfectivo: round2(d.contabEfectivo),
        diffVsOdooEfectivo: round2(d.contabEfectivo - d.odooEfectivo),
        diffVsOdooVenta: round2(d.contabEfectivo - d.odooVentaTotal),
        sobrantes: round2(d.sobrantes),
        faltantes: round2(d.faltantes),
        adelantos: round2(d.adelantos),
        dieselGastos: round2(d.dieselGastos),
        notas: d.notas,
      });
    }

    rutasOdooVentaTotal += rOdooVenta;
    rutasOdooEfectivo += rOdooEfec;
    rutasOdooCredito += rOdooCred;
    rutasOdooTickets += rTickets;
    rutasContabEfectivo += rContEfec;
    sobrantesTotales += rSobr;
    faltantesTotales += rFalt;
    adelantosTotales += rAdel;
    dieselTotales += rDiesel;

    routes.push({
      routeId: r.routeId,
      routeName: r.routeName,
      driverName: r.driverName || 'Sin asignar',
      odooVentaTotal: round2(rOdooVenta),
      odooEfectivo: round2(rOdooEfec),
      odooCredito: round2(rOdooCred),
      odooTickets: rTickets,
      contabEfectivo: round2(rContEfec),
      diffVsOdooEfectivo: round2(rContEfec - rOdooEfec),
      diffVsOdooVenta: round2(rContEfec - rOdooVenta),
      sobrantes: round2(rSobr),
      faltantes: round2(rFalt),
      adelantos: round2(rAdel),
      dieselGastos: round2(rDiesel),
      days,
    });
  }

  const extraOdooRoutes = Array.from(extraOdooMap.values()).map(ex => ({
    routeName: ex.routeName,
    odooVentaTotal: round2(ex.odooVentaTotal),
    odooEfectivo: round2(ex.odooEfectivo),
    odooCredito: round2(ex.odooCredito),
    odooTickets: ex.odooTickets,
  }));

  const extraOdooPosEfectivo = extraOdooRoutes.reduce((a, b) => a + b.odooEfectivo, 0);
  const extraOdooPosVenta = extraOdooRoutes.reduce((a, b) => a + b.odooVentaTotal, 0);
  const odooSaleOrdersTotal = (saleOrders || []).reduce((a: number, s: any) => a + Number(s.amount_total || 0), 0);
  const odooSaleOrdersCount = (saleOrders || []).length;

  const unmatchedEntradaRuta = unmatchedContabEntries
    .filter(u => normalizeText(u.cuentaMenor) === 'ruta')
    .reduce((a, b) => a + b.monto, 0);

  const totalOdooEfectivoGlobal = rutasOdooEfectivo + extraOdooPosEfectivo;
  const totalOdooGlobal = rutasOdooVentaTotal + extraOdooPosVenta + odooSaleOrdersTotal;
  const totalContabVentasGlobal = rutasContabEfectivo + unmatchedEntradaRuta + contabVentaDirectaEfectivo + contabVentaDirectaBanorte;

  const response: OdooVsContabilidadResponse = {
    semana: `Semana ${semanaNum}`,
    semanaNum,
    year,
    range: {
      start: startStr,
      end: endStr,
      label: rangeLabel,
    },
    routes,
    extraOdooRoutes,
    unmatchedContabEntries,
    banorteTransfers: banorteTransfers.sort((a, b) => a.fecha.localeCompare(b.fecha)),
    totals: {
      rutasOdooVentaTotal: round2(rutasOdooVentaTotal),
      rutasOdooEfectivo: round2(rutasOdooEfectivo),
      rutasOdooCredito: round2(rutasOdooCredito),
      rutasOdooTickets,
      rutasContabEfectivo: round2(rutasContabEfectivo),
      rutasDiffVsOdooEfectivo: round2(rutasContabEfectivo - rutasOdooEfectivo),
      rutasDiffVsOdooVenta: round2(rutasContabEfectivo - rutasOdooVentaTotal),
      sobrantesTotales: round2(sobrantesTotales),
      faltantesTotales: round2(faltantesTotales),
      adelantosTotales: round2(adelantosTotales),
      dieselTotales: round2(dieselTotales),
      extraOdooPosEfectivo: round2(extraOdooPosEfectivo),
      extraOdooPosVenta: round2(extraOdooPosVenta),
      odooSaleOrdersTotal: round2(odooSaleOrdersTotal),
      odooSaleOrdersCount,
      contabVentaDirectaEfectivo: round2(contabVentaDirectaEfectivo),
      contabVentaDirectaBanorte: round2(contabVentaDirectaBanorte),
      diferenciaEnCalculoContab: round2(diferenciaEnCalculoContab),
      totalOdooEfectivoGlobal: round2(totalOdooEfectivoGlobal),
      totalOdooGlobal: round2(totalOdooGlobal),
      totalContabVentasGlobal: round2(totalContabVentasGlobal),
      diffGlobal: round2(totalContabVentasGlobal - totalOdooGlobal),
      diffCreditoVsBanorte: round2(contabVentaDirectaBanorte - rutasOdooCredito),
      diffVentaDirecta: round2(contabVentaDirectaEfectivo - odooSaleOrdersTotal),
    },
    generatedAt: new Date().toISOString(),
  };

  reconciliationCache.set(cacheKey, { data: response, timestamp: Date.now() });
  return applySingleRouteFilter(response);
}
