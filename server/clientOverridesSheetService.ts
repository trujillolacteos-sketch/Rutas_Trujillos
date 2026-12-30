import { getGoogleAccessToken } from './googleCredentials.ts';

const SPREADSHEET_ID = process.env.NEW_SPREADSHEET_ID || '1Qh14NXamdskjHWPQj2VaijhwBGPSvSaPl2d76fEvElE';
const SHEET_NAME = 'Clientes_Sobre_Pedido';

export const CLIENT_OVERRIDES_HEADERS = [
  'ID Cliente',
  'Nombre Cliente',
  'Modalidad',
  'Activo',
  'Ruta Fija',
  'Días Manuales',
  'Tipo Comisión',
  'Actualizado Por',
  'Última Actualización',
  'Datos JSON'
];

async function ensureClientOverridesSheetExists(token: string): Promise<{ exists: boolean; sheetId?: number }> {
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

    console.log(`[clientOverridesSheet] Creando pestaña '${SHEET_NAME}' en Google Sheets...`);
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
                  gridProperties: { rowCount: 500, columnCount: CLIENT_OVERRIDES_HEADERS.length, frozenRowCount: 1 }
                }
              }
            }
          ]
        })
      }
    );

    if (!addRes.ok) {
      console.error('[clientOverridesSheet] Error creando pestaña:', await addRes.text());
      return { exists: false };
    }

    const addData = await addRes.json();
    const newSheetId = addData?.replies?.[0]?.addSheet?.properties?.sheetId;

    await fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${SPREADSHEET_ID}/values/'${SHEET_NAME}'!A1:J1?valueInputOption=USER_ENTERED`,
      {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ values: [CLIENT_OVERRIDES_HEADERS] })
      }
    );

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
                    endColumnIndex: CLIENT_OVERRIDES_HEADERS.length
                  },
                  cell: {
                    userEnteredFormat: {
                      backgroundColor: { red: 0.17, green: 0.32, blue: 0.20 },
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
    console.error('[clientOverridesSheet] Error verificando pestaña:', err?.message || err);
    return { exists: false };
  }
}

/**
 * Determina si un override de cliente contiene cambios manuales relevantes que deben persistirse
 * permanentemente en Google Sheets (Sobre Pedido, inactivo manual, días manuales, ruta fija, tipo comisión).
 */
function isPersistableClientOverride(ov: any): boolean {
  if (!ov || typeof ov !== 'object') return false;
  return Boolean(
    ov.onDemand === true ||
    ov.isActive === false ||
    ov.manualDayOverride === true ||
    (ov.permanentRouteId !== undefined && ov.permanentRouteId !== null && ov.permanentRouteId !== '') ||
    (ov.assignedRouteId !== undefined && ov.assignedRouteId !== null && ov.assignedRouteId !== '') ||
    (ov.clientType && String(ov.clientType).trim() !== '')
  );
}

/**
 * Respalda en Google Sheets (pestaña Clientes_Sobre_Pedido) todos los clientes "Sobre Pedido"
 * y overrides manuales vigentes para que NUNCA se pierdan en reinicios, despliegues ni recálculos.
 */
export async function saveClientOverridesToGoogleSheet(
  state: any
): Promise<{ success: boolean; count: number; onDemandCount: number; error?: string }> {
  try {
    const token = await getGoogleAccessToken();
    if (!token) {
      return { success: false, count: 0, onDemandCount: 0, error: 'Token de Google Sheets no disponible.' };
    }

    const check = await ensureClientOverridesSheetExists(token);
    if (!check.exists) {
      return { success: false, count: 0, onDemandCount: 0, error: 'No se pudo verificar la pestaña Clientes_Sobre_Pedido.' };
    }

    const clientsById = new Map<string, any>();
    (state?.clients || []).forEach((c: any) => {
      if (c && c.id !== undefined) clientsById.set(String(c.id), c);
    });

    const routeNameById = new Map<string, string>();
    (state?.routes || []).forEach((r: any) => {
      if (r && r.id !== undefined) routeNameById.set(String(r.id), r.name || `Ruta ${r.id}`);
    });

    const overrides = state?.clientOverrides || {};
    const rows: any[][] = [];
    let onDemandCount = 0;

    // También incluir clientes marcados con c.onDemand === true aunque faltaran en clientOverrides
    const allIds = new Set<string>(Object.keys(overrides));
    (state?.clients || []).forEach((c: any) => {
      if (c?.onDemand === true) allIds.add(String(c.id));
    });

    const sortedIds = Array.from(allIds).sort((a, b) => Number(a) - Number(b));

    for (const idKey of sortedIds) {
      const client = clientsById.get(idKey);
      const rawOv = overrides[idKey] || {};
      const mergedOv: any = {
        ...rawOv,
        ...(client?.onDemand === true && rawOv.onDemand === undefined
          ? {
              onDemand: true,
              onDemandUpdatedBy: client.onDemandUpdatedBy || 'Sistema',
              onDemandUpdatedAt: client.onDemandUpdatedAt || new Date().toISOString()
            }
          : {})
      };

      if (!isPersistableClientOverride(mergedOv)) continue;
      if (mergedOv.onDemand === true) onDemandCount++;

      const modalidad = mergedOv.onDemand === true ? 'SOBRE PEDIDO' : 'REGULAR (OVERRIDE)';
      const activoStr = mergedOv.isActive === false ? 'INACTIVO' : 'ACTIVO';
      const rId = mergedOv.permanentRouteId ?? mergedOv.assignedRouteId;
      const rutaStr = rId ? (routeNameById.get(String(rId)) || `Ruta ${rId}`) : 'Automático';
      const diasManuales =
        mergedOv.manualDayOverride === true
          ? (Array.isArray(mergedOv.permanentDays) && mergedOv.permanentDays.length > 0
              ? mergedOv.permanentDays.join(', ')
              : Array.isArray(mergedOv.assignedDays) && mergedOv.assignedDays.length > 0
              ? mergedOv.assignedDays.join(', ')
              : mergedOv.permanentDay || mergedOv.assignedDay || '')
          : '';
      const tipoCom = mergedOv.clientType || '';
      const updatedBy = mergedOv.onDemandUpdatedBy || '';
      const updatedAt = mergedOv.onDemandUpdatedAt || new Date().toISOString();

      rows.push([
        Number(idKey) || idKey,
        client?.name || mergedOv.clientName || `Cliente #${idKey}`,
        modalidad,
        activoStr,
        rutaStr,
        diasManuales,
        tipoCom,
        updatedBy,
        updatedAt,
        JSON.stringify(mergedOv)
      ]);
    }

    // Limpiar rango previo y reescribir encabezados + filas actuales
    await fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${SPREADSHEET_ID}/values/'${SHEET_NAME}'!A2:J2000:clear`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` }
      }
    );

    const payloadRows = [CLIENT_OVERRIDES_HEADERS, ...rows];
    const putRes = await fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${SPREADSHEET_ID}/values/'${SHEET_NAME}'!A1:J${payloadRows.length}?valueInputOption=USER_ENTERED`,
      {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ values: payloadRows })
      }
    );

    if (!putRes.ok) {
      const errTxt = await putRes.text();
      console.error('[clientOverridesSheet] Error escribiendo datos:', errTxt);
      return { success: false, count: 0, onDemandCount: 0, error: errTxt };
    }

    console.log(`[clientOverridesSheet] ✅ Respaldados ${rows.length} overrides de clientes (${onDemandCount} Sobre Pedido) en Google Sheets.`);
    return { success: true, count: rows.length, onDemandCount };
  } catch (err: any) {
    console.error('[clientOverridesSheet] Error guardando:', err?.message || err);
    return { success: false, count: 0, onDemandCount: 0, error: err?.message || 'Error guardando en Sheets' };
  }
}

/**
 * Carga desde Google Sheets (pestaña Clientes_Sobre_Pedido) los clientes "Sobre Pedido"
 * y overrides manuales persistidos.
 */
export async function loadClientOverridesFromGoogleSheet(): Promise<{
  overrides: Record<string, any>;
  onDemandIds: number[];
  count: number;
} | null> {
  try {
    const token = await getGoogleAccessToken();
    if (!token) return null;

    const res = await fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${SPREADSHEET_ID}/values/'${SHEET_NAME}'!A2:J2000`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    if (!res.ok) return null;

    const data: any = await res.json();
    const values: any[][] = Array.isArray(data?.values) ? data.values : [];
    const overrides: Record<string, any> = {};
    const onDemandIds: number[] = [];

    for (const row of values) {
      const idNum = parseInt(String(row[0] || '').trim(), 10);
      if (isNaN(idNum) || idNum <= 0) continue;

      const modalidad = String(row[2] || '').trim().toUpperCase();
      const activoStr = String(row[3] || '').trim().toUpperCase();
      const tipoCom = String(row[6] || '').trim();
      const updatedBy = String(row[7] || '').trim();
      const updatedAt = String(row[8] || '').trim();
      const rawJson = String(row[9] || '').trim();

      let parsed: any = {};
      if (rawJson) {
        try {
          parsed = JSON.parse(rawJson);
        } catch {
          parsed = {};
        }
      }

      const isOnDemand = parsed.onDemand === true || modalidad.includes('SOBRE PEDIDO');
      if (isOnDemand) {
        parsed.onDemand = true;
        parsed.onDemandUpdatedBy = parsed.onDemandUpdatedBy || updatedBy || 'Sistema';
        parsed.onDemandUpdatedAt = parsed.onDemandUpdatedAt || updatedAt || new Date().toISOString();
        parsed.assignedRouteId = null;
        parsed.permanentRouteId = null;
        parsed.assignedDay = null;
        parsed.permanentDay = null;
        parsed.assignedDays = null;
        parsed.permanentDays = null;
        onDemandIds.push(idNum);
      }
      if (activoStr === 'INACTIVO') {
        parsed.isActive = false;
      }
      if (tipoCom && !parsed.clientType) {
        parsed.clientType = tipoCom;
      }

      overrides[String(idNum)] = parsed;
    }

    return {
      overrides,
      onDemandIds,
      count: Object.keys(overrides).length
    };
  } catch (err: any) {
    console.warn('[clientOverridesSheet] Aviso leyendo Clientes_Sobre_Pedido:', err?.message || err);
    return null;
  }
}
