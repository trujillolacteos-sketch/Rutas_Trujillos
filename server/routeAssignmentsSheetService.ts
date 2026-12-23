import { getGoogleAccessToken } from './googleCredentials.ts';
import fs from 'fs';

const SPREADSHEET_ID = process.env.NEW_SPREADSHEET_ID || '1Qh14NXamdskjHWPQj2VaijhwBGPSvSaPl2d76fEvElE';
const SHEET_NAME = 'Asignacion_Rutas';

export const ALL_ROUTE_DAYS = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'] as const;

export const ASSIGNMENT_HEADERS = [
  'ID Ruta',
  'Nombre Ruta',
  'Chofer Asignado (RH)',
  'Sueldo Base ($)',
  'Estatus Ruta',
  'Última Modificación',
  'Modificado Por',
  'Autorizada',
  'Es de Reparto',
  'Días Activos'
];

function normalizeDayToken(raw: string): string | null {
  const clean = String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
  if (!clean) return null;
  if (clean.startsWith('lun')) return 'Lunes';
  if (clean.startsWith('mar')) return 'Martes';
  if (clean.startsWith('mie')) return 'Miércoles';
  if (clean.startsWith('jue')) return 'Jueves';
  if (clean.startsWith('vie')) return 'Viernes';
  if (clean.startsWith('sab')) return 'Sábado';
  return null;
}

export function normalizeActiveDaysList(raw: any): string[] | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (Array.isArray(raw)) {
    const matched = new Set<string>();
    for (const item of raw) {
      const canonical = normalizeDayToken(String(item || ''));
      if (canonical) matched.add(canonical);
    }
    return ALL_ROUTE_DAYS.filter((d) => matched.has(d));
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return undefined;
    const upper = trimmed.toUpperCase();
    if (upper === 'NINGUNO' || upper === 'NONE' || upper === '-' || upper === 'INACTIVA') {
      return [];
    }
    if (upper === 'TODOS' || upper === 'ALL') {
      return [...ALL_ROUTE_DAYS];
    }
    const parts = trimmed.split(/[,;|/]+/);
    const matched = new Set<string>();
    for (const p of parts) {
      const canonical = normalizeDayToken(p);
      if (canonical) matched.add(canonical);
    }
    return matched.size > 0 ? ALL_ROUTE_DAYS.filter((d) => matched.has(d)) : undefined;
  }
  return undefined;
}

/**
 * Sanitiza texto para evitar inyecciones de fórmulas en celdas de Google Sheets
 */
function sanitizeCell(val: any): string {
  if (val === null || val === undefined) return '';
  const str = String(val).trim();
  if (str.startsWith('+') || str.startsWith('=')) {
    return `'${str}`;
  }
  return str;
}

/**
 * Verifica o crea la pestaña 'Asignacion_Rutas' en Google Sheets con encabezados formateados.
 */
async function ensureSheetExists(token: string): Promise<{ exists: boolean; sheetId?: number }> {
  try {
    const metaRes = await fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${SPREADSHEET_ID}?fields=sheets.properties`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    const meta: any = await metaRes.json();
    const sheetObj = (meta.sheets || []).find((s: any) => s.properties?.title === SHEET_NAME);

    if (sheetObj) {
      return { exists: true, sheetId: sheetObj.properties?.sheetId };
    }

    console.log(`[routeAssignments] Creando pestaña '${SHEET_NAME}' en Google Sheets...`);
    const addRes = await fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${SPREADSHEET_ID}:batchUpdate`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          requests: [
            {
              addSheet: {
                properties: {
                  title: SHEET_NAME,
                  gridProperties: { rowCount: 50, columnCount: 10, frozenRowCount: 1 }
                }
              }
            }
          ]
        })
      }
    );

    if (!addRes.ok) {
      console.error('[routeAssignments] Error creando pestaña:', await addRes.text());
      return { exists: false };
    }

    const addData = await addRes.json();
    const newSheetId = addData?.replies?.[0]?.addSheet?.properties?.sheetId;

    // Escribir fila de encabezados
    await fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${SPREADSHEET_ID}/values/'${SHEET_NAME}'!A1:J1?valueInputOption=USER_ENTERED`,
      {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ values: [ASSIGNMENT_HEADERS] })
      }
    );

    // Formatear encabezados en verde esmeralda
    if (newSheetId !== undefined) {
      await fetch(
        `https://sheets.googleapis.com/v4/spreadsheets/${SPREADSHEET_ID}:batchUpdate`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json'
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
                    endColumnIndex: ASSIGNMENT_HEADERS.length
                  },
                  cell: {
                    userEnteredFormat: {
                      backgroundColor: { red: 0.05, green: 0.45, blue: 0.35 },
                      textFormat: { bold: true, foregroundColor: { red: 1, green: 1, blue: 1 } },
                      horizontalAlignment: 'CENTER'
                    }
                  },
                  fields: 'userEnteredFormat(backgroundColor,textFormat,horizontalAlignment)'
                }
              }
            ]
          })
        }
      ).catch(() => {});
    }

    return { exists: true, sheetId: newSheetId };
  } catch (err: any) {
    console.error('[routeAssignments] Error en ensureSheetExists:', err.message);
    return { exists: false };
  }
}

export interface RouteAssignmentItem {
  routeId: string | number;
  routeName: string;
  empleadoNombre: string;
  salarioBase?: number;
  isDelivery?: boolean;
  isAuthorized?: boolean;
  activeDays?: string[];
}

export interface SheetRouteStatus {
  id: number | string;
  name: string;
  isAuthorized: boolean;
  isDelivery: boolean;
  activeDays?: string[];
}

// Cola secuencial de escritura para evitar condiciones de carrera al pulsar botones rápido en Ajustes
let _saveRouteAssignmentsQueue: Promise<any> = Promise.resolve();

/**
 * Guarda las asignaciones fijas de choferes a rutas en la pestaña 'Asignacion_Rutas' de Google Sheets.
 */
export async function saveRouteAssignmentsToGoogleSheet(
  assignments: RouteAssignmentItem[],
  modifiedBy: string = 'Gerencia / Admin'
): Promise<{ success: boolean; count: number; error?: string }> {
  const run = async (): Promise<{ success: boolean; count: number; error?: string }> => {
    try {
      const token = await getGoogleAccessToken();
      if (!token) {
        return { success: false, count: 0, error: 'Token de Google Sheets no disponible' };
      }

      await ensureSheetExists(token);

      const nowStr = new Date().toLocaleString('es-MX', { timeZone: 'America/Mexico_City' });

      const rows = assignments.map(a => {
        const isAuth = a.isAuthorized !== false;
        const isDeliv = a.isDelivery !== false;
        const normalizedDays = normalizeActiveDaysList(a.activeDays);
        const daysToWrite = normalizedDays !== undefined ? normalizedDays : [...ALL_ROUTE_DAYS];
        const daysCell = daysToWrite.length === 0 ? 'NINGUNO' : daysToWrite.join(', ');
        const estatus = (isAuth && isDeliv && daysToWrite.length > 0) ? 'Activa' : 'Deshabilitada';
        return [
          String(a.routeId),
          sanitizeCell(a.routeName),
          sanitizeCell(a.empleadoNombre || '-- Sin chofer asignado --'),
          a.salarioBase !== undefined ? Number(a.salarioBase) : 2200,
          estatus,
          nowStr,
          sanitizeCell(modifiedBy),
          isAuth ? 'Sí' : 'No',
          isDeliv ? 'Sí' : 'No',
          sanitizeCell(daysCell)
        ];
      });

      // 1. Limpiar datos previos
      await fetch(
        `https://sheets.googleapis.com/v4/spreadsheets/${SPREADSHEET_ID}/values/'${SHEET_NAME}'!A2:J50:clear`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json'
          }
        }
      ).catch(() => {});

      // 2. Reescribir encabezados
      await fetch(
        `https://sheets.googleapis.com/v4/spreadsheets/${SPREADSHEET_ID}/values/'${SHEET_NAME}'!A1:J1?valueInputOption=USER_ENTERED`,
        {
          method: 'PUT',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({ values: [ASSIGNMENT_HEADERS] })
        }
      );

      // 3. Escribir filas
      if (rows.length > 0) {
        const writeRes = await fetch(
          `https://sheets.googleapis.com/v4/spreadsheets/${SPREADSHEET_ID}/values/'${SHEET_NAME}'!A2:J${rows.length + 1}?valueInputOption=USER_ENTERED`,
          {
            method: 'PUT',
            headers: {
              Authorization: `Bearer ${token}`,
              'Content-Type': 'application/json'
            },
            body: JSON.stringify({ values: rows })
          }
        );

        if (!writeRes.ok) {
          const err = await writeRes.text();
          console.error('[routeAssignments] Error escribiendo en Google Sheets:', err);
          return { success: false, count: 0, error: err };
        }
      }

      console.log(`[routeAssignments] ✅ ${rows.length} asignaciones y estatus de rutas fijados y respaldados en Google Sheets.`);
      return { success: true, count: rows.length };
    } catch (err: any) {
      console.error('[routeAssignments] Error en saveRouteAssignmentsToGoogleSheet:', err.message);
      return { success: false, count: 0, error: err.message };
    }
  };

  const next = _saveRouteAssignmentsQueue.then(run, run);
  _saveRouteAssignmentsQueue = next.catch(() => {});
  return next;
}

/**
 * Carga las asignaciones fijas de choferes y estatus de rutas desde la pestaña 'Asignacion_Rutas' de Google Sheets.
 */
export async function loadRouteAssignmentsFromGoogleSheet(): Promise<{
  routeEmployees: Record<string, string>;
  baseSalaries: Record<string, number>;
  routeStatuses: Record<string, { isAuthorized: boolean; isDelivery: boolean; activeDays?: string[] }>;
  routeList: SheetRouteStatus[];
} | null> {
  try {
    const token = await getGoogleAccessToken();
    if (!token) return null;

    const res = await fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${SPREADSHEET_ID}/values/'${SHEET_NAME}'!A2:J50`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    if (!res.ok) return null;

    const data: any = await res.json();
    const rows = data.values || [];
    if (rows.length === 0) return null;

    const routeEmployees: Record<string, string> = {};
    const baseSalaries: Record<string, number> = {};
    const routeStatuses: Record<string, { isAuthorized: boolean; isDelivery: boolean; activeDays?: string[] }> = {};
    const routeList: SheetRouteStatus[] = [];

    const parseYesNo = (val: string): boolean | null => {
      const s = (val || '').trim().toLowerCase();
      if (!s) return null;
      if (['sí', 'si', 'true', '1', 'activa', 'activo', 'yes'].includes(s)) return true;
      if (['no', 'false', '0', 'deshabilitada', 'inactiva', 'inactivo'].includes(s)) return false;
      return null;
    };

    for (const r of rows) {
      const routeId = (r[0] || '').trim();
      const routeName = (r[1] || '').trim();
      let empNombre = (r[2] || '').trim();
      const salBase = parseFloat(r[3]);
      const estatusStr = (r[4] || '').trim().toLowerCase();
      const authParsed = parseYesNo(r[7] || '');
      const delivParsed = parseYesNo(r[8] || '');
      const activeDaysParsed = normalizeActiveDaysList(r[9] || '');

      if (empNombre === '-- Sin chofer asignado --' || empNombre === 'Sin chofer') {
        empNombre = '';
      }

      if (routeId) {
        const numId = routeId.replace(/\D/g, '');
        if (empNombre) {
          routeEmployees[routeId] = empNombre;
          if (routeName) routeEmployees[routeName] = empNombre;
          if (numId) {
            routeEmployees[numId] = empNombre;
            if (!routeName) routeEmployees[`Ruta ${numId}`] = empNombre;
          }
        }
        if (!isNaN(salBase) && salBase > 0) {
          baseSalaries[routeId] = salBase;
          if (routeName) baseSalaries[routeName] = salBase;
          if (numId) {
            baseSalaries[numId] = salBase;
            if (!routeName) baseSalaries[`Ruta ${numId}`] = salBase;
          }
        }

        // Restaurar estatus exacto (Autorizada / Es de Reparto / Días Activos) sin confundir IDs con nombres
        if (authParsed !== null || delivParsed !== null || estatusStr || activeDaysParsed !== undefined) {
          const fallbackActive = estatusStr !== 'deshabilitada' && estatusStr !== 'inactiva';
          const statusObj: { isAuthorized: boolean; isDelivery: boolean; activeDays?: string[] } = {
            isAuthorized: authParsed !== null ? authParsed : fallbackActive,
            isDelivery: delivParsed !== null ? delivParsed : fallbackActive,
            ...(activeDaysParsed !== undefined ? { activeDays: activeDaysParsed } : {})
          };
          routeStatuses[routeId] = statusObj;
          if (routeName) {
            routeStatuses[routeName] = statusObj;
            routeStatuses[routeName.toLowerCase()] = statusObj;
          }
          const numericId = Number(routeId);
          routeList.push({
            id: Number.isFinite(numericId) && String(numericId) === routeId ? numericId : routeId,
            name: routeName || `Ruta ${routeId}`,
            isAuthorized: statusObj.isAuthorized,
            isDelivery: statusObj.isDelivery,
            ...(activeDaysParsed !== undefined ? { activeDays: activeDaysParsed } : {})
          });
        }
      }
    }

    console.log(`[routeAssignments] Se recuperaron ${Object.keys(routeEmployees).length} asignaciones y ${routeList.length} estatus de rutas desde Google Sheets.`);
    return { routeEmployees, baseSalaries, routeStatuses, routeList };
  } catch (err: any) {
    console.error('[routeAssignments] Error leyendo Asignacion_Rutas de Google Sheets:', err.message);
    return null;
  }
}
