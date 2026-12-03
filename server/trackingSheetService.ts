import { getGoogleAccessToken } from './googleCredentials.ts';

const SPREADSHEET_ID = process.env.NEW_SPREADSHEET_ID || '1Qh14NXamdskjHWPQj2VaijhwBGPSvSaPl2d76fEvElE';
const SHEET_NAME = 'Historial_GPS';

const HEADERS = [
  'ID Evento',
  'ID Ruta',
  'Ruta',
  'Fecha y Hora (ISO)',
  'Fecha Local',
  'Hora Local',
  'Tipo de Evento',
  'Latitud',
  'Longitud',
  'Duración (seg)',
  'Notas / Motivo',
  'Fecha Registro',
  'ID Cliente',
  'Cliente',
  'Motivo',
  'Lat Cliente',
  'Lng Cliente',
  'Distancia (m)'
];

let headersSyncedThisRun = false;

/**
 * Verifica si la pestaña 'Historial_GPS' existe en Google Sheets; si no, la crea con sus encabezados A1:R1.
 * Si ya existe, asegura una vez por ejecución que los encabezados extendidos (M1:R1) estén presentes.
 */
async function ensureTrackingSheetExists(token: string): Promise<boolean> {
  try {
    const metaRes = await fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${SPREADSHEET_ID}?fields=sheets.properties`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    const meta: any = await metaRes.json();
    const titles = (meta.sheets || []).map((s: any) => s.properties?.title);

    if (!titles.includes(SHEET_NAME)) {
      console.log(`[trackingSheetService] Creando pestaña '${SHEET_NAME}' en Google Sheets...`);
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
                    gridProperties: { frozenRowCount: 1 }
                  }
                }
              }
            ]
          })
        }
      );

      if (!addRes.ok) {
        console.error('[trackingSheetService] Error al crear pestaña:', await addRes.text());
        return false;
      }
      headersSyncedThisRun = false;
    }

    if (!headersSyncedThisRun) {
      await fetch(
        `https://sheets.googleapis.com/v4/spreadsheets/${SPREADSHEET_ID}/values/${encodeURIComponent(SHEET_NAME)}!A1:R1?valueInputOption=USER_ENTERED`,
        {
          method: 'PUT',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({
            range: `${SHEET_NAME}!A1:R1`,
            majorDimension: 'ROWS',
            values: [HEADERS]
          })
        }
      );
      headersSyncedThisRun = true;
    }
    return true;
  } catch (err: any) {
    console.error('[trackingSheetService] Error en ensureTrackingSheetExists:', err.message);
    return false;
  }
}

/**
 * Guarda uno o varios logs de tracking en la pestaña 'Historial_GPS' de Google Sheets (incluyendo auditoría de omisiones).
 */
export async function appendTrackingLogsToSheet(logs: any[]): Promise<boolean> {
  if (!logs || logs.length === 0) return true;
  try {
    const token = await getGoogleAccessToken();
    if (!token) {
      console.warn('[trackingSheetService] No se obtuvo token de Google Sheets');
      return false;
    }

    const sheetReady = await ensureTrackingSheetExists(token);
    if (!sheetReady) return false;

    const rows = logs.map(log => {
      const d = log.timestamp ? new Date(log.timestamp) : new Date();
      const fechaLocal = isNaN(d.getTime()) ? '' : d.toLocaleDateString('es-MX', { timeZone: 'America/Mexico_City' });
      const horaLocal = isNaN(d.getTime()) ? '' : d.toLocaleTimeString('es-MX', { timeZone: 'America/Mexico_City' });
      const rName = log.routeId ? `Ruta ${log.routeId}` : 'Ruta';

      return [
        log.id || '',
        log.routeId || '',
        rName,
        log.timestamp || new Date().toISOString(),
        fechaLocal,
        horaLocal,
        log.type || 'evento',
        log.lat !== undefined ? log.lat : '',
        log.lng !== undefined ? log.lng : '',
        log.duration || 0,
        log.notes || log.reason || '',
        new Date().toISOString(),
        log.clientId !== undefined && log.clientId !== null ? log.clientId : '',
        log.clientName || '',
        log.reason || '',
        log.clientLat !== undefined && log.clientLat !== null ? log.clientLat : '',
        log.clientLng !== undefined && log.clientLng !== null ? log.clientLng : '',
        typeof log.distanceToClient === 'number' && Number.isFinite(log.distanceToClient) ? log.distanceToClient : ''
      ];
    });

    const res = await fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${SPREADSHEET_ID}/values/${encodeURIComponent(SHEET_NAME)}!A1:append?valueInputOption=USER_ENTERED`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          range: `${SHEET_NAME}!A1`,
          majorDimension: 'ROWS',
          values: rows
        })
      }
    );

    if (!res.ok) {
      console.error('[trackingSheetService] Error en appendTrackingLogsToSheet:', await res.text());
      return false;
    }

    console.log(`[trackingSheetService] ${rows.length} logs guardados exitosamente en Google Sheets (${SHEET_NAME})`);
    return true;
  } catch (err: any) {
    console.error('[trackingSheetService] Error al guardar logs en Google Sheets:', err.message);
    return false;
  }
}

/**
 * Carga los logs históricos de tracking desde Google Sheets para restaurar el estado en caso de reinicio de servidor.
 * Restaura los campos de auditoría de omisiones (M:R) y recupera automáticamente motivo y cliente desde Notas en filas anteriores.
 */
export async function loadTrackingLogsFromSheet(limit = 1000): Promise<any[]> {
  try {
    const token = await getGoogleAccessToken();
    if (!token) return [];

    const res = await fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${SPREADSHEET_ID}/values/${encodeURIComponent(SHEET_NAME)}!A2:R`,
      { headers: { Authorization: `Bearer ${token}` } }
    );

    if (!res.ok) return [];
    const data: any = await res.json();
    const rows = data.values || [];

    const logs = rows.map((r: any[]) => {
      const type = r[6] || r[3] || 'evento';
      const notes = r[10] || r[7] || '';
      const parsedClientId = r[12] !== undefined && r[12] !== '' ? parseInt(String(r[12]), 10) : undefined;
      let clientName: string | undefined = r[13] ? String(r[13]).trim() : undefined;
      let reason: string | undefined = r[14] ? String(r[14]).trim() : undefined;
      const parsedClientLat = r[15] !== undefined && r[15] !== '' ? parseFloat(String(r[15])) : undefined;
      const parsedClientLng = r[16] !== undefined && r[16] !== '' ? parseFloat(String(r[16])) : undefined;
      const parsedDist = r[17] !== undefined && r[17] !== '' ? Number(r[17]) : undefined;

      // Recuperación retrocompatible para omisiones guardadas antes de extender columnas M:R
      if (type === 'omision' && notes && (!clientName || !reason)) {
        const match = String(notes).match(/Cliente omitido\s*\(([^)]+)\)\s*:\s*(.+)/i);
        if (match) {
          if (!reason) reason = match[1].trim();
          if (!clientName) clientName = match[2].trim();
        }
      }

      const logObj: any = {
        id: r[0] || Math.random().toString(36).substr(2, 9),
        routeId: parseInt(r[1], 10) || r[1] || 1,
        timestamp: r[3] || r[2] || new Date().toISOString(),
        type,
        lat: parseFloat(r[7] || r[4]) || 0,
        lng: parseFloat(r[8] || r[5]) || 0,
        duration: parseInt(r[9] || r[6], 10) || 0,
        notes
      };

      if (parsedClientId !== undefined && !isNaN(parsedClientId)) logObj.clientId = parsedClientId;
      if (clientName) logObj.clientName = clientName;
      if (reason) logObj.reason = reason;
      if (parsedClientLat !== undefined && !isNaN(parsedClientLat)) logObj.clientLat = parsedClientLat;
      if (parsedClientLng !== undefined && !isNaN(parsedClientLng)) logObj.clientLng = parsedClientLng;
      if (parsedDist !== undefined && Number.isFinite(parsedDist)) logObj.distanceToClient = Math.round(parsedDist);

      return logObj;
    });

    // Retornar los más recientes limitados
    return logs.slice(-limit);
  } catch (err: any) {
    console.error('[trackingSheetService] Error al cargar logs desde Google Sheets:', err.message);
    return [];
  }
}
