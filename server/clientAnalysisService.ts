import fs from 'fs';
import path from 'path';
import { executeKw } from './odoo.ts';
import { getGoogleAccessToken } from './googleCredentials.ts';
import { loadZonesFromGoogleSheet, normalizeZoneName } from './zonesSheetService.ts';

export const CLIENT_ANALYSIS_WINDOW_DAYS = 200;
const SPREADSHEET_ID = process.env.NEW_SPREADSHEET_ID || '1Qh14NXamdskjHWPQj2VaijhwBGPSvSaPl2d76fEvElE';
const ANALYSIS_SHEET_NAME = 'Analisis_Clientes_200d';
const ANALYSIS_SUMMARY_SHEET_NAME = 'Resumen_Analisis_Clientes';
const LOCAL_STORE_FILE = path.join(process.cwd(), 'client_analysis_200d.json');

export type ClientHealthStatusKey =
  | 'activo'
  | 'en_riesgo'
  | 'critico'
  | 'dormido'
  | 'sin_venta'
  | 'zona_apagada';

export type SalesHealthStatusKey =
  | 'activo'
  | 'en_riesgo'
  | 'critico'
  | 'dormido'
  | 'sin_venta';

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
  // Categoría final (incluye 'zona_apagada' cuando aplica)
  statusKey: ClientHealthStatusKey;
  statusLabel: string;
  // Categoría subyacente solo por ventas (útil incluso para clientes en Zona Apagada)
  salesStatusKey: SalesHealthStatusKey;
  salesStatusLabel: string;
  isDisabledZone: boolean;
  disabledZoneMatch: string | null;
  // Métricas en ventana de 200 días + histórico última compra
  lastSaleDate: string | null; // YYYY-MM-DD (histórica o dentro de 200d)
  daysSinceLastSale: number | null;
  salesVolume200d: number;
  ordersCount200d: number;
  avgTicket200d: number;
  firstSaleDate200d: string | null;
}

export interface ClientAnalysisSummary {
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
}

export interface ClientAnalysisPayload {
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
  summary: ClientAnalysisSummary;
  clients: ClientAnalysisItem[];
}

// Aliases conocidos para asegurar que zonas apagadas (ej. Guadalajara, Zacatecas) detecten
// municipios conurbados o variantes de texto en Odoo incluso si falta GPS.
const DISABLED_ZONE_ALIASES: Record<string, string[]> = {
  guadalajara: [
    'guadalajara',
    'zapopan',
    'tlaquepaque',
    'san pedro tlaquepaque',
    'tonala',
    'tlajomulco',
    'tlajomulco de zuniga',
    'el salto',
    'zmg',
    'zona metropolitana de guadalajara',
  ],
  zacatecas: [
    'zacatecas',
    'ojocaliente',
    'luis moya',
    'fresnillo',
    'jerez',
    'pinos',
    'trancoso',
    'villanueva',
  ],
  'zona metropolitana ags': [
    'zona metropolitana ags',
    'aguascalientes',
    'jesus maria ags',
    'pabellon de arteaga',
    'rincon de romos',
    'calvillo',
    'san francisco de los romo',
    'asientos',
    'cosio',
    'tepezala',
    'el llano',
  ],
};

const STATUS_META: Record<ClientHealthStatusKey, { label: string; order: number }> = {
  sin_venta: { label: 'Sin Venta (200d)', order: 1 },
  dormido: { label: 'Dormido (60-200d)', order: 2 },
  critico: { label: 'Crítico (30-59d)', order: 3 },
  en_riesgo: { label: 'En Riesgo (15-29d)', order: 4 },
  activo: { label: 'Activo (0-14d)', order: 5 },
  zona_apagada: { label: 'Zona Apagada', order: 6 },
};

const SALES_STATUS_LABELS: Record<SalesHealthStatusKey, string> = {
  activo: 'Activo (0-14d)',
  en_riesgo: 'En Riesgo (15-29d)',
  critico: 'Crítico (30-59d)',
  dormido: 'Dormido (60-200d)',
  sin_venta: 'Sin Venta (200d)',
};

const DAYS_ORDER = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];

let cachedAnalysis: ClientAnalysisPayload | null = null;
let lastSheetId: number | undefined = undefined;

function formatMxDateTime(date: Date): string {
  return date.toLocaleString('es-MX', {
    timeZone: 'America/Mexico_City',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
}

function getMxDateYmd(date: Date): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Mexico_City',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const y = parts.find((p) => p.type === 'year')?.value || '2026';
  const m = parts.find((p) => p.type === 'month')?.value || '01';
  const d = parts.find((p) => p.type === 'day')?.value || '01';
  return `${y}-${m}-${d}`;
}

export function getNextSundayNoonMx(fromDate: Date = new Date()): string {
  // Calcula el próximo domingo a las 12:00 PM hora America/Mexico_City
  const mxNowStr = fromDate.toLocaleString('en-US', { timeZone: 'America/Mexico_City' });
  const mxNow = new Date(mxNowStr);
  const dayOfWeek = mxNow.getDay(); // 0 = domingo
  let daysUntilSunday = (7 - dayOfWeek) % 7;
  if (daysUntilSunday === 0 && mxNow.getHours() >= 12) {
    daysUntilSunday = 7;
  }
  const target = new Date(mxNow);
  target.setDate(mxNow.getDate() + daysUntilSunday);
  target.setHours(12, 0, 0, 0);

  const dd = String(target.getDate()).padStart(2, '0');
  const mm = String(target.getMonth() + 1).padStart(2, '0');
  const yyyy = target.getFullYear();
  return `Domingo ${dd}/${mm}/${yyyy} 12:00 PM (CDMX)`;
}

function parseOdooDate(dateStr?: string | null): Date | null {
  if (!dateStr || typeof dateStr !== 'string') return null;
  const clean = dateStr.trim();
  if (!clean) return null;
  // Odoo devuelve timestamps en UTC "YYYY-MM-DD HH:MM:SS"
  const iso = clean.includes('T') ? clean : clean.replace(' ', 'T') + 'Z';
  const d = new Date(iso);
  if (!Number.isNaN(d.getTime())) return d;
  const fallback = new Date(clean.slice(0, 10) + 'T12:00:00Z');
  return Number.isNaN(fallback.getTime()) ? null : fallback;
}

function classifySalesHealth(daysSinceLastSale: number | null, hasSaleIn200d: boolean): SalesHealthStatusKey {
  if (daysSinceLastSale === null || !hasSaleIn200d || daysSinceLastSale > CLIENT_ANALYSIS_WINDOW_DAYS) {
    return 'sin_venta';
  }
  if (daysSinceLastSale >= 60) return 'dormido';
  if (daysSinceLastSale >= 30) return 'critico';
  if (daysSinceLastSale >= 15) return 'en_riesgo';
  return 'activo';
}

function sanitizeSheetText(val: any): string {
  const s = String(val ?? '').trim();
  if (s.startsWith('+') || s.startsWith('=')) return `'${s}`;
  return s;
}

function detectDisabledZoneMatch(
  clientCity: string,
  odooCity: string,
  odooState: string,
  _address: string,
  lat: number,
  lng: number,
  disabledZonesNorm: Set<string>,
  disabledZonesDisplay: Map<string, string>
): { matched: boolean; zoneLabel: string | null } {
  if (disabledZonesNorm.size === 0) return { matched: false, zoneLabel: null };

  const normClientCity = normalizeZoneName(clientCity);
  const normOdooCity = normalizeZoneName(odooCity);
  const normOdooState = normalizeZoneName(odooState);

  // 1. Coincidencia directa por ciudad clasificada en la app (misma regla que ZonesView y algorithm.ts)
  if (normClientCity && disabledZonesNorm.has(normClientCity)) {
    return { matched: true, zoneLabel: disabledZonesDisplay.get(normClientCity) || clientCity };
  }

  // 2. Coincidencia directa por estado o municipio exacto de Odoo
  if (normOdooState && disabledZonesNorm.has(normOdooState)) {
    return { matched: true, zoneLabel: disabledZonesDisplay.get(normOdooState) || odooState };
  }
  if (normOdooCity && disabledZonesNorm.has(normOdooCity)) {
    return { matched: true, zoneLabel: disabledZonesDisplay.get(normOdooCity) || odooCity };
  }

  // 3. Coincidencia por municipios conurbados (solo por campo ciudad/municipio, nunca por nombre de calle/carretera)
  for (const dz of disabledZonesNorm) {
    const aliases = DISABLED_ZONE_ALIASES[dz] || [dz];
    for (const alias of aliases) {
      if (normClientCity === alias || normOdooCity === alias) {
        return { matched: true, zoneLabel: disabledZonesDisplay.get(dz) || dz };
      }
    }
  }

  // 4. Coincidencia geográfica estricta para Zacatecas / Guadalajara si tiene GPS válido
  if (lat && lng) {
    if (disabledZonesNorm.has('zacatecas') && lat >= 22.4 && lat <= 25.0 && lng >= -104.5 && lng <= -100.5) {
      return { matched: true, zoneLabel: disabledZonesDisplay.get('zacatecas') || 'Zacatecas' };
    }
    if (disabledZonesNorm.has('guadalajara') && lat >= 20.45 && lat <= 20.85 && lng >= -103.6 && lng <= -103.1) {
      return { matched: true, zoneLabel: disabledZonesDisplay.get('guadalajara') || 'Guadalajara' };
    }
  }

  return { matched: false, zoneLabel: null };
}

function toTitleCaseZone(z: string): string {
  const s = (z || '').trim();
  if (!s) return 'Sin Ubicación';
  const low = normalizeZoneName(s);
  if (low === 'zona metropolitana ags') return 'Zona Metropolitana AGS';
  if (low === 'guadalajara') return 'Guadalajara';
  if (low === 'zacatecas') return 'Zacatecas';
  if (low === 'san juan de los lagos') return 'San Juan de los Lagos';
  if (low === 'encarnacion de diaz') return 'Encarnación de Díaz';
  if (low === 'jalostotitlan') return 'Jalostotitlán';
  if (low === 'tepatitlan') return 'Tepatitlán';
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function buildAddress(client: any, partner: any): string {
  const parts: string[] = [];
  const pushClean = (val: any) => {
    if (typeof val !== 'string') return;
    const t = val.trim();
    if (!t || t.toLowerCase() === 'false') return;
    if (!parts.some((p) => p.toLowerCase() === t.toLowerCase())) {
      parts.push(t);
    }
  };
  if (partner) {
    pushClean(partner.street);
    pushClean(partner.street2);
    pushClean(partner.city);
  }
  if (parts.length === 0) {
    pushClean(client?.street);
    pushClean(client?.city);
  }
  return parts.length > 0 ? parts.join(', ') : 'Sin dirección registrada';
}

export function loadLocalClientAnalysis(): ClientAnalysisPayload | null {
  if (cachedAnalysis) return cachedAnalysis;
  try {
    if (fs.existsSync(LOCAL_STORE_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(LOCAL_STORE_FILE, 'utf8'));
      if (parsed && Array.isArray(parsed.clients)) {
        parsed.nextScheduledRunMx = getNextSundayNoonMx();
        cachedAnalysis = parsed;
        return parsed;
      }
    }
  } catch (err: any) {
    console.warn('[clientAnalysisService] No se pudo leer caché local:', err.message);
  }
  return null;
}

function saveLocalClientAnalysis(payload: ClientAnalysisPayload): void {
  cachedAnalysis = payload;
  try {
    fs.writeFileSync(LOCAL_STORE_FILE, JSON.stringify(payload, null, 2), 'utf8');
  } catch (err: any) {
    console.warn('[clientAnalysisService] No se pudo guardar caché local:', err.message);
  }
}

async function ensureSheetTab(
  token: string,
  title: string,
  headers: string[],
  rowCount = 1500
): Promise<{ exists: boolean; sheetId?: number }> {
  try {
    const metaRes = await fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${SPREADSHEET_ID}?fields=sheets.properties`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    const meta: any = await metaRes.json();
    const existing = (meta.sheets || []).find((s: any) => s.properties?.title === title);
    if (existing) {
      return { exists: true, sheetId: existing.properties?.sheetId };
    }

    const addRes = await fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${SPREADSHEET_ID}:batchUpdate`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          requests: [
            {
              addSheet: {
                properties: {
                  title,
                  gridProperties: {
                    rowCount,
                    columnCount: Math.max(headers.length + 2, 16),
                    frozenRowCount: 1,
                  },
                },
              },
            },
          ],
        }),
      }
    );
    if (!addRes.ok) {
      console.error(`[clientAnalysisService] Error creando pestaña ${title}:`, await addRes.text());
      return { exists: false };
    }
    const addData: any = await addRes.json();
    const newSheetId = addData?.replies?.[0]?.addSheet?.properties?.sheetId;

    // Formato de encabezado azul marino institucional
    if (newSheetId !== undefined) {
      await fetch(
        `https://sheets.googleapis.com/v4/spreadsheets/${SPREADSHEET_ID}:batchUpdate`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            requests: [
              {
                repeatCell: {
                  range: {
                    sheetId: newSheetId,
                    startRowIndex: 0,
                    endRowIndex: 1,
                    startColumnIndex: 0,
                    endColumnIndex: headers.length,
                  },
                  cell: {
                    userEnteredFormat: {
                      backgroundColor: { red: 0.12, green: 0.23, blue: 0.54 },
                      textFormat: { bold: true, foregroundColor: { red: 1, green: 1, blue: 1 } },
                      horizontalAlignment: 'CENTER',
                    },
                  },
                  fields: 'userEnteredFormat(backgroundColor,textFormat,horizontalAlignment)',
                },
              },
            ],
          }),
        }
      ).catch(() => {});
    }

    return { exists: true, sheetId: newSheetId };
  } catch (err: any) {
    console.error(`[clientAnalysisService] ensureSheetTab(${title}) error:`, err.message);
    return { exists: false };
  }
}

export async function syncClientAnalysisToGoogleSheet(
  payload: ClientAnalysisPayload
): Promise<{ success: boolean; sheetUrl: string; sheetId?: number; error?: string }> {
  try {
    const token = await getGoogleAccessToken();
    if (!token) {
      return { success: false, sheetUrl: payload.sheetUrl, error: 'Token de Google no disponible' };
    }

    const detailHeaders = [
      'ID Odoo',
      'Cliente',
      'Categoría (200d)',
      'Estatus Ventas',
      'Zona Apagada',
      'Ciudad / Zona',
      'Estado Odoo',
      'Dirección',
      'Teléfono',
      'Ruta Activa',
      'L',
      'M',
      'Mi',
      'J',
      'V',
      'S',
      'Última Venta',
      'Días Sin Venta',
      'Pedidos (200d)',
      'Ventas 200d ($)',
      'Ticket Promedio ($)',
      'GPS',
      'Corte Análisis',
    ];

    const detailTab = await ensureSheetTab(token, ANALYSIS_SHEET_NAME, detailHeaders, 1500);
    if (!detailTab.exists) {
      return { success: false, sheetUrl: payload.sheetUrl, error: 'No se pudo crear pestaña Analisis_Clientes_200d' };
    }
    lastSheetId = detailTab.sheetId;

    const detailRows = payload.clients.map((c) => [
      c.id,
      sanitizeSheetText(c.name),
      c.statusLabel,
      c.salesStatusLabel,
      c.isDisabledZone ? `SÍ (${c.disabledZoneMatch || c.city})` : 'NO',
      sanitizeSheetText(c.city),
      sanitizeSheetText(c.odooState),
      sanitizeSheetText(c.address),
      sanitizeSheetText(c.phone),
      sanitizeSheetText(c.routeName),
      c.scheduledDays.includes('Lunes') ? '✓' : '',
      c.scheduledDays.includes('Martes') ? '✓' : '',
      c.scheduledDays.includes('Miércoles') ? '✓' : '',
      c.scheduledDays.includes('Jueves') ? '✓' : '',
      c.scheduledDays.includes('Viernes') ? '✓' : '',
      c.scheduledDays.includes('Sábado') ? '✓' : '',
      c.lastSaleDate || 'Sin compras',
      c.daysSinceLastSale !== null ? c.daysSinceLastSale : 'N/A',
      c.ordersCount200d,
      Math.round(c.salesVolume200d * 100) / 100,
      Math.round(c.avgTicket200d * 100) / 100,
      c.hasGps ? 'OK' : 'SIN GPS',
      payload.generatedAtMx,
    ]);

    await fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${SPREADSHEET_ID}/values/'${ANALYSIS_SHEET_NAME}'!A1:W2000:clear`,
      { method: 'POST', headers: { Authorization: `Bearer ${token}` } }
    ).catch(() => {});

    const writeDetail = await fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${SPREADSHEET_ID}/values/'${ANALYSIS_SHEET_NAME}'!A1?valueInputOption=USER_ENTERED`,
      {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ values: [detailHeaders, ...detailRows] }),
      }
    );
    if (!writeDetail.ok) {
      throw new Error(`Error escribiendo ${ANALYSIS_SHEET_NAME}: ${await writeDetail.text()}`);
    }

    // Pestaña de resumen ejecutivo
    const summaryHeaders = [
      'Sección / Dimensión',
      'Grupo',
      'Activo (0-14d)',
      'En Riesgo (15-29d)',
      'Crítico (30-59d)',
      'Dormido (60-200d)',
      'Sin Venta (200d)',
      'Zona Apagada',
      'Total Clientes',
      'Ventas 200d ($)',
    ];
    const sumTab = await ensureSheetTab(token, ANALYSIS_SUMMARY_SHEET_NAME, summaryHeaders, 200);
    if (sumTab.exists) {
      const sumRows: any[][] = [
        [
          'METADATOS',
          `Ventana: ${payload.windowDays} días (${payload.windowStartDate} a ${payload.windowEndDate}) | Corte: ${payload.generatedAtMx} | Zonas Apagadas: ${payload.disabledZones.join(', ') || 'Ninguna'} | Auto: ${payload.scheduleLabel}`,
          '',
          '',
          '',
          '',
          '',
          '',
          payload.summary.totalClients,
          Math.round(payload.summary.salesVolume200dTotal * 100) / 100,
        ],
        [
          'TOTAL GENERAL',
          'Todos los clientes',
          payload.summary.byStatus.activo,
          payload.summary.byStatus.en_riesgo,
          payload.summary.byStatus.critico,
          payload.summary.byStatus.dormido,
          payload.summary.byStatus.sin_venta,
          payload.summary.byStatus.zona_apagada,
          payload.summary.totalClients,
          Math.round(payload.summary.salesVolume200dTotal * 100) / 100,
        ],
      ];

      for (const r of payload.summary.byRoute) {
        sumRows.push([
          'POR RUTA',
          r.routeName,
          r.activo,
          r.en_riesgo,
          r.critico,
          r.dormido,
          r.sin_venta,
          r.zona_apagada,
          r.total,
          Math.round(r.salesVolume200d * 100) / 100,
        ]);
      }

      for (const z of payload.summary.byZone) {
        sumRows.push([
          z.isDisabledZone ? 'ZONA APAGADA' : 'ZONA ACTIVA',
          z.zone,
          z.activo,
          z.en_riesgo,
          z.critico,
          z.dormido,
          z.sin_venta,
          z.zona_apagada,
          z.total,
          Math.round(z.salesVolume200d * 100) / 100,
        ]);
      }

      await fetch(
        `https://sheets.googleapis.com/v4/spreadsheets/${SPREADSHEET_ID}/values/'${ANALYSIS_SUMMARY_SHEET_NAME}'!A1:J200:clear`,
        { method: 'POST', headers: { Authorization: `Bearer ${token}` } }
      ).catch(() => {});

      await fetch(
        `https://sheets.googleapis.com/v4/spreadsheets/${SPREADSHEET_ID}/values/'${ANALYSIS_SUMMARY_SHEET_NAME}'!A1?valueInputOption=USER_ENTERED`,
        {
          method: 'PUT',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ values: [summaryHeaders, ...sumRows] }),
        }
      ).catch(() => {});
    }

    const sheetUrl =
      detailTab.sheetId !== undefined
        ? `https://docs.google.com/spreadsheets/d/${SPREADSHEET_ID}/edit#gid=${detailTab.sheetId}`
        : `https://docs.google.com/spreadsheets/d/${SPREADSHEET_ID}/edit`;

    console.log(
      `[clientAnalysisService] ✅ ${payload.clients.length} clientes sincronizados a ${ANALYSIS_SHEET_NAME} en Google Sheets.`
    );
    return { success: true, sheetUrl, sheetId: detailTab.sheetId };
  } catch (err: any) {
    console.error('[clientAnalysisService] Error sincronizando a Google Sheets:', err.message);
    return { success: false, sheetUrl: payload.sheetUrl, error: err.message };
  }
}

export async function refreshClientAnalysis200d(options: {
  state: any;
  trigger?: string;
  syncToSheet?: boolean;
}): Promise<ClientAnalysisPayload> {
  const { state, trigger = 'manual', syncToSheet = true } = options;
  const now = new Date();
  const windowStart = new Date(now.getTime() - CLIENT_ANALYSIS_WINDOW_DAYS * 86400000);
  const windowStartYmd = getMxDateYmd(windowStart);
  const windowEndYmd = getMxDateYmd(now);
  const odooCutoff = `${windowStartYmd} 00:00:00`;

  // 1. Obtener zonas apagadas (estado actual + respaldo de Google Sheets si está vacío)
  let rawDisabledZones: string[] = Array.isArray(state?.disabledZones) ? [...state.disabledZones] : [];
  if (rawDisabledZones.length === 0) {
    try {
      const sheetZones = await loadZonesFromGoogleSheet();
      if (sheetZones && Array.isArray(sheetZones.disabledZones)) {
        rawDisabledZones = sheetZones.disabledZones;
      }
    } catch {
      // continuar con las zonas locales
    }
  }

  const disabledZonesNorm = new Set<string>();
  const disabledZonesDisplay = new Map<string, string>();
  for (const z of rawDisabledZones) {
    const norm = normalizeZoneName(String(z || ''));
    if (!norm) continue;
    disabledZonesNorm.add(norm);
    if (!disabledZonesDisplay.has(norm)) {
      disabledZonesDisplay.set(norm, toTitleCaseZone(String(z)));
    }
  }

  // 2. Consultar Odoo en paralelo:
  //    a) res.partner (para dirección, teléfono, ciudad/estado real de Odoo)
  //    b) pos.order read_group últimos 200 días (monto, pedidos, última y primera fecha en ventana)
  //    c) pos.order read_group histórico (última fecha de compra histórica para distinguir >200d vs nunca)
  const [odooPartners, sales200dGroups, lastSaleAllGroups] = await Promise.all([
    executeKw(
      'res.partner',
      'search_read',
      [[['active', '=', true]]],
      {
        fields: ['id', 'name', 'street', 'street2', 'city', 'state_id', 'phone', 'mobile', 'partner_latitude', 'partner_longitude', 'customer_rank'],
        limit: 3000,
      }
    ),
    executeKw(
      'pos.order',
      'read_group',
      [[['partner_id', '!=', false], ['state', 'not in', ['draft', 'cancel']], ['date_order', '>=', odooCutoff]]],
      {
        fields: ['partner_id', 'amount_total:sum', 'date_order:max'],
        groupby: ['partner_id'],
        lazy: false,
      }
    ),
    executeKw(
      'pos.order',
      'read_group',
      [[['partner_id', '!=', false], ['state', 'not in', ['draft', 'cancel']]]],
      {
        fields: ['partner_id', 'date_order:max'],
        groupby: ['partner_id'],
        lazy: false,
      }
    ),
  ]);

  const partnerById = new Map<number, any>();
  for (const p of odooPartners || []) {
    if (p && p.id) partnerById.set(Number(p.id), p);
  }

  const sales200dByPartner = new Map<
    number,
    { amount: number; count: number; maxDate: string | null; minDate: string | null }
  >();
  for (const g of sales200dGroups || []) {
    const pid = Array.isArray(g.partner_id) ? Number(g.partner_id[0]) : 0;
    if (!pid) continue;
    sales200dByPartner.set(pid, {
      amount: Number(g.amount_total) || 0,
      count: Number(g.partner_id_count ?? g.__count ?? 0) || 0,
      maxDate: typeof g.date_order === 'string' ? g.date_order : null,
      minDate: typeof g['date_order:min'] === 'string' ? g['date_order:min'] : null,
    });
  }

  const lastSaleHistByPartner = new Map<number, string>();
  for (const g of lastSaleAllGroups || []) {
    const pid = Array.isArray(g.partner_id) ? Number(g.partner_id[0]) : 0;
    if (!pid || typeof g.date_order !== 'string') continue;
    lastSaleHistByPartner.set(pid, g.date_order);
  }

  // 3. Mapear rutas activas (solo isDelivery && isAuthorized) y días programados actuales
  const routes: any[] = Array.isArray(state?.routes) ? state.routes : [];
  const activeRouteById = new Map<number, string>();
  const allRouteById = new Map<number, string>();
  for (const r of routes) {
    if (!r || r.id === undefined) continue;
    allRouteById.set(Number(r.id), String(r.name || `Ruta ${r.id}`));
    if (r.isAuthorized !== false && r.isDelivery !== false) {
      activeRouteById.set(Number(r.id), String(r.name || `Ruta ${r.id}`));
    }
  }

  const visits: any[] = Array.isArray(state?.visits) ? state.visits : [];
  const clientActiveRoute = new Map<number, { routeId: number; routeName: string }>();
  const clientDaysMap = new Map<number, Set<string>>();

  for (const v of visits) {
    const cid = Number(v?.clientId);
    const rid = Number(v?.routeId);
    if (!cid) continue;
    if (activeRouteById.has(rid)) {
      clientActiveRoute.set(cid, { routeId: rid, routeName: activeRouteById.get(rid)! });
      if (v.day) {
        if (!clientDaysMap.has(cid)) clientDaysMap.set(cid, new Set());
        clientDaysMap.get(cid)!.add(String(v.day));
      }
    }
  }

  // 4. Construir listado base de clientes (usar state.clients; si está vacío, usar res.partner con customer_rank > 0)
  const stateClients: any[] = Array.isArray(state?.clients) ? state.clients : [];
  const clientOverrides: Record<string, any> = state?.clientOverrides || {};

  const sourceClients: any[] =
    stateClients.length > 0
      ? stateClients
      : (odooPartners || [])
          .filter((p: any) => Number(p.customer_rank) > 0 || sales200dByPartner.has(Number(p.id)))
          .map((p: any) => ({
            id: p.id,
            name: p.name,
            city: typeof p.city === 'string' && p.city ? p.city : 'Sin Ubicación',
            street: typeof p.street === 'string' ? p.street : '',
            lat: Number(p.partner_latitude) || 0,
            lng: Number(p.partner_longitude) || 0,
          }));

  const items: ClientAnalysisItem[] = [];

  for (const c of sourceClients) {
    const cid = Number(c.id);
    if (!cid) continue;
    const partner = partnerById.get(cid);
    const override = clientOverrides[cid] || clientOverrides[String(cid)] || {};

    const name = String(c.name || partner?.name || `Cliente #${cid}`).trim();
    const lat = Number(c.lat ?? partner?.partner_latitude ?? 0) || 0;
    const lng = Number(c.lng ?? partner?.partner_longitude ?? 0) || 0;
    const hasGps = lat !== 0 && lng !== 0;

    const odooCity = typeof partner?.city === 'string' && partner.city ? partner.city.trim() : '';
    const odooState =
      Array.isArray(partner?.state_id) && partner.state_id.length > 1
        ? String(partner.state_id[1]).replace(/\s*\(MX\)/i, '').trim()
        : '';
    const city = String(c.city || odooCity || 'Sin Ubicación').trim();
    const address = buildAddress(c, partner);
    const phone =
      (typeof partner?.mobile === 'string' && partner.mobile.trim()) ||
      (typeof partner?.phone === 'string' && partner.phone.trim()) ||
      '';

    // Detección de Zona Apagada
    const dzCheck = detectDisabledZoneMatch(
      city,
      odooCity,
      odooState,
      address,
      lat,
      lng,
      disabledZonesNorm,
      disabledZonesDisplay
    );

    // Ruta y días programados
    const visitRoute = clientActiveRoute.get(cid);
    const assignedRouteId =
      visitRoute?.routeId ??
      (override.permanentRouteId && activeRouteById.has(Number(override.permanentRouteId))
        ? Number(override.permanentRouteId)
        : override.assignedRouteId && activeRouteById.has(Number(override.assignedRouteId))
        ? Number(override.assignedRouteId)
        : c.permanentRouteId && activeRouteById.has(Number(c.permanentRouteId))
        ? Number(c.permanentRouteId)
        : c.assignedRouteId && activeRouteById.has(Number(c.assignedRouteId))
        ? Number(c.assignedRouteId)
        : null);

    const routeName = dzCheck.matched
      ? `Zona Apagada (${dzCheck.zoneLabel || city})`
      : visitRoute?.routeName || (assignedRouteId ? activeRouteById.get(assignedRouteId) || `Ruta ${assignedRouteId}` : 'Sin Ruta');

    const daysSet = new Set<string>(clientDaysMap.get(cid) || []);
    if (daysSet.size === 0) {
      const fallbackDays =
        override.permanentDays ||
        override.assignedDays ||
        c.permanentDays ||
        c.assignedDays ||
        (override.permanentDay ? [override.permanentDay] : override.assignedDay ? [override.assignedDay] : c.assignedDay ? [c.assignedDay] : []);
      if (Array.isArray(fallbackDays)) {
        fallbackDays.forEach((d: string) => {
          if (DAYS_ORDER.includes(d)) daysSet.add(d);
        });
      }
    }
    const scheduledDays = Array.from(daysSet).sort((a, b) => DAYS_ORDER.indexOf(a) - DAYS_ORDER.indexOf(b));

    // Métricas de ventas 200 días + histórico última compra
    const s200 = sales200dByPartner.get(cid);
    const rawLastSale = s200?.maxDate || lastSaleHistByPartner.get(cid) || null;
    const lastSaleDt = parseOdooDate(rawLastSale);
    const daysSinceLastSale = lastSaleDt
      ? Math.max(0, Math.floor((now.getTime() - lastSaleDt.getTime()) / 86400000))
      : null;
    const lastSaleDate = lastSaleDt ? getMxDateYmd(lastSaleDt) : null;

    const salesVolume200d = Math.round(((s200?.amount || 0) * 100)) / 100;
    const ordersCount200d = s200?.count || 0;
    const avgTicket200d = ordersCount200d > 0 ? Math.round((salesVolume200d / ordersCount200d) * 100) / 100 : 0;
    const firstSaleDt200 = parseOdooDate(s200?.minDate);
    const firstSaleDate200d = firstSaleDt200 ? getMxDateYmd(firstSaleDt200) : null;

    const salesStatusKey = classifySalesHealth(daysSinceLastSale, ordersCount200d > 0);
    const salesStatusLabel = SALES_STATUS_LABELS[salesStatusKey];

    const statusKey: ClientHealthStatusKey = dzCheck.matched ? 'zona_apagada' : salesStatusKey;
    const statusLabel = dzCheck.matched ? 'Zona Apagada' : STATUS_META[statusKey].label;

    items.push({
      id: cid,
      name,
      city,
      odooCity,
      odooState,
      address,
      phone,
      routeId: dzCheck.matched ? null : assignedRouteId,
      routeName,
      scheduledDays,
      hasGps,
      lat,
      lng,
      statusKey,
      statusLabel,
      salesStatusKey,
      salesStatusLabel,
      isDisabledZone: dzCheck.matched,
      disabledZoneMatch: dzCheck.zoneLabel,
      lastSaleDate,
      daysSinceLastSale,
      salesVolume200d,
      ordersCount200d,
      avgTicket200d,
      firstSaleDate200d,
    });
  }

  // Ordenar: urgentes primero (Sin Venta -> Dormido -> Crítico -> En Riesgo -> Activo -> Zona Apagada), luego más días sin venta / nombre
  items.sort((a, b) => {
    const oa = STATUS_META[a.statusKey].order;
    const ob = STATUS_META[b.statusKey].order;
    if (oa !== ob) return oa - ob;
    const da = a.daysSinceLastSale ?? 999999;
    const db = b.daysSinceLastSale ?? 999999;
    if (da !== db) return db - da;
    return a.name.localeCompare(b.name, 'es');
  });

  // 5. Calcular agregados / resumen
  const byStatus = {
    activo: 0,
    en_riesgo: 0,
    critico: 0,
    dormido: 0,
    sin_venta: 0,
    zona_apagada: 0,
  };

  let salesVolume200dTotal = 0;
  let ordersCount200dTotal = 0;

  const routeAggMap = new Map<
    string,
    {
      routeName: string;
      total: number;
      activo: number;
      en_riesgo: number;
      critico: number;
      dormido: number;
      sin_venta: number;
      zona_apagada: number;
      salesVolume200d: number;
    }
  >();

  const zoneAggMap = new Map<
    string,
    {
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
    }
  >();

  const dzBreakdownMap = new Map<
    string,
    {
      zone: string;
      total: number;
      activo: number;
      en_riesgo: number;
      critico: number;
      dormido: number;
      sin_venta: number;
      salesVolume200d: number;
    }
  >();

  for (const item of items) {
    byStatus[item.statusKey] += 1;
    salesVolume200dTotal += item.salesVolume200d;
    ordersCount200dTotal += item.ordersCount200d;

    const rKey = item.isDisabledZone ? 'Zona Apagada' : item.routeName;
    if (!routeAggMap.has(rKey)) {
      routeAggMap.set(rKey, {
        routeName: rKey,
        total: 0,
        activo: 0,
        en_riesgo: 0,
        critico: 0,
        dormido: 0,
        sin_venta: 0,
        zona_apagada: 0,
        salesVolume200d: 0,
      });
    }
    const rAgg = routeAggMap.get(rKey)!;
    rAgg.total += 1;
    rAgg[item.statusKey] += 1;
    rAgg.salesVolume200d += item.salesVolume200d;

    const zLabel = item.isDisabledZone ? item.disabledZoneMatch || toTitleCaseZone(item.city) : toTitleCaseZone(item.city);
    if (!zoneAggMap.has(zLabel)) {
      zoneAggMap.set(zLabel, {
        zone: zLabel,
        isDisabledZone: item.isDisabledZone,
        total: 0,
        activo: 0,
        en_riesgo: 0,
        critico: 0,
        dormido: 0,
        sin_venta: 0,
        zona_apagada: 0,
        salesVolume200d: 0,
      });
    }
    const zAgg = zoneAggMap.get(zLabel)!;
    zAgg.total += 1;
    zAgg[item.statusKey] += 1;
    zAgg.salesVolume200d += item.salesVolume200d;
    if (item.isDisabledZone) zAgg.isDisabledZone = true;

    if (item.isDisabledZone) {
      if (!dzBreakdownMap.has(zLabel)) {
        dzBreakdownMap.set(zLabel, {
          zone: zLabel,
          total: 0,
          activo: 0,
          en_riesgo: 0,
          critico: 0,
          dormido: 0,
          sin_venta: 0,
          salesVolume200d: 0,
        });
      }
      const dAgg = dzBreakdownMap.get(zLabel)!;
      dAgg.total += 1;
      dAgg[item.salesStatusKey] += 1;
      dAgg.salesVolume200d += item.salesVolume200d;
    }
  }

  const byRoute = Array.from(routeAggMap.values()).sort((a, b) => {
    const order = (name: string) => {
      if (name === 'Sin Ruta') return 98;
      if (name === 'Zona Apagada') return 99;
      const m = name.match(/\d+/);
      return m ? parseInt(m[0], 10) : 50;
    };
    return order(a.routeName) - order(b.routeName);
  });

  const byZone = Array.from(zoneAggMap.values()).sort((a, b) => {
    if (a.isDisabledZone !== b.isDisabledZone) return a.isDisabledZone ? 1 : -1;
    return b.total - a.total;
  });

  const disabledZonesBreakdown = Array.from(dzBreakdownMap.values()).sort((a, b) => b.total - a.total);

  const defaultSheetUrl =
    lastSheetId !== undefined
      ? `https://docs.google.com/spreadsheets/d/${SPREADSHEET_ID}/edit#gid=${lastSheetId}`
      : `https://docs.google.com/spreadsheets/d/${SPREADSHEET_ID}/edit`;

  const payload: ClientAnalysisPayload = {
    generatedAt: now.toISOString(),
    generatedAtMx: formatMxDateTime(now),
    windowDays: CLIENT_ANALYSIS_WINDOW_DAYS,
    windowStartDate: windowStartYmd,
    windowEndDate: windowEndYmd,
    trigger,
    scheduleCron: '0 12 * * 0',
    scheduleLabel: 'Domingos 12:00 PM (Hora México)',
    nextScheduledRunMx: getNextSundayNoonMx(now),
    disabledZones: Array.from(disabledZonesDisplay.values()).sort(),
    sheetUrl: defaultSheetUrl,
    summary: {
      totalClients: items.length,
      activeZoneClients: items.length - byStatus.zona_apagada,
      disabledZoneClients: byStatus.zona_apagada,
      salesVolume200dTotal: Math.round(salesVolume200dTotal * 100) / 100,
      ordersCount200dTotal,
      byStatus,
      disabledZonesBreakdown,
      byRoute,
      byZone,
    },
    clients: items,
  };

  if (syncToSheet) {
    const sheetRes = await syncClientAnalysisToGoogleSheet(payload);
    if (sheetRes.sheetUrl) {
      payload.sheetUrl = sheetRes.sheetUrl;
    }
  }

  saveLocalClientAnalysis(payload);
  return payload;
}
