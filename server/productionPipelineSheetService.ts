import { getGoogleAccessToken } from './googleCredentials.ts';

const SPREADSHEET_ID = process.env.NEW_SPREADSHEET_ID || '1Qh14NXamdskjHWPQj2VaijhwBGPSvSaPl2d76fEvElE';
const SHEET_NAME = 'Trazabilidad_Lotes';

export const PIPELINE_HEADERS = [
  'ID',
  'Lote',
  'Fase',
  'Familia',
  'Subtipo / Especialidad',
  'Lote Padre',
  'Lote Raíz',
  'Fecha',
  'Rancho Origen',
  'Estatus',
  'Cantidad Inicial',
  'Saldo Disponible',
  'Unidad',
  'Costo Total ($)',
  'Costo Unitario ($)',
  'Odoo Sync',
  'Payload JSON'
];

async function ensurePipelineSheetExists(token: string): Promise<boolean> {
  try {
    const metaRes = await fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${SPREADSHEET_ID}?fields=sheets.properties`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    const meta: any = await metaRes.json();
    const exists = (meta.sheets || []).some((s: any) => s.properties?.title === SHEET_NAME);
    if (exists) return true;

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
                  gridProperties: { rowCount: 1500, columnCount: 20, frozenRowCount: 1 }
                }
              }
            }
          ]
        })
      }
    );
    if (!addRes.ok) return false;

    const addData: any = await addRes.json();
    const sheetId = addData?.replies?.[0]?.addSheet?.properties?.sheetId;

    await fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${SPREADSHEET_ID}/values/'${SHEET_NAME}'!A1:Q1?valueInputOption=USER_ENTERED`,
      {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ values: [PIPELINE_HEADERS] })
      }
    );

    if (sheetId !== undefined) {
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
                    sheetId,
                    startRowIndex: 0,
                    endRowIndex: 1,
                    startColumnIndex: 0,
                    endColumnIndex: PIPELINE_HEADERS.length
                  },
                  cell: {
                    userEnteredFormat: {
                      backgroundColor: { red: 0.12, green: 0.25, blue: 0.55 },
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

    return true;
  } catch (err: any) {
    console.warn('[productionPipelineSheet] ensurePipelineSheetExists error:', err.message);
    return false;
  }
}

export async function savePipelineLotsToGoogleSheet(lots: any[]): Promise<{ success: boolean; count: number; error?: string }> {
  try {
    const token = await getGoogleAccessToken();
    if (!token) return { success: false, count: 0, error: 'Token no disponible' };

    const ok = await ensurePipelineSheetExists(token);
    if (!ok) return { success: false, count: 0, error: 'No se pudo verificar pestaña Trazabilidad_Lotes' };

    // Guardar últimos 800 lotes para mantener la hoja ágil y liviana
    const slice = (lots || []).slice(0, 800);
    const rows = slice.map((lot) => [
      lot.id || '',
      lot.lote || '',
      lot.fase || '',
      lot.familia || '',
      lot.subtipo || lot.categoria || '',
      lot.parentLote || '',
      lot.rootLote || '',
      lot.fecha || '',
      lot.rancho || 'Rancho La Estrella',
      lot.estatus || '',
      lot.cantidadInicial ?? lot.kgTotal ?? 0,
      lot.saldoDisponible ?? 0,
      lot.unidad || 'kg',
      Number(lot.costoTotal || 0).toFixed(2),
      Number(lot.costoUnitario || 0).toFixed(4),
      lot.odooSynced ? 'SI' : (lot.fase === 'empaque' ? 'PENDIENTE' : 'N/A'),
      JSON.stringify(lot)
    ]);

    await fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${SPREADSHEET_ID}/values/'${SHEET_NAME}'!A2:Q1500:clear`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` }
      }
    ).catch(() => {});

    await fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${SPREADSHEET_ID}/values/'${SHEET_NAME}'!A1:Q1?valueInputOption=USER_ENTERED`,
      {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ values: [PIPELINE_HEADERS] })
      }
    );

    if (rows.length > 0) {
      const writeRes = await fetch(
        `https://sheets.googleapis.com/v4/spreadsheets/${SPREADSHEET_ID}/values/'${SHEET_NAME}'!A2:Q${rows.length + 1}?valueInputOption=USER_ENTERED`,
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
        return { success: false, count: 0, error: await writeRes.text() };
      }
    }

    return { success: true, count: rows.length };
  } catch (err: any) {
    console.warn('[productionPipelineSheet] Error guardando Trazabilidad_Lotes:', err.message);
    return { success: false, count: 0, error: err.message };
  }
}

export async function loadPipelineLotsFromGoogleSheet(): Promise<any[] | null> {
  try {
    const token = await getGoogleAccessToken();
    if (!token) return null;

    const res = await fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${SPREADSHEET_ID}/values/'${SHEET_NAME}'!A2:Q1500`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    if (!res.ok) return null;

    const data: any = await res.json();
    const rows = data.values || [];
    if (rows.length === 0) return [];

    const restored: any[] = [];
    for (const r of rows) {
      const jsonStr = r[16];
      if (jsonStr) {
        try {
          const parsed = JSON.parse(jsonStr);
          if (parsed && parsed.id && parsed.lote) {
            restored.push(parsed);
          }
        } catch {}
      }
    }
    return restored;
  } catch (err: any) {
    console.warn('[productionPipelineSheet] Error leyendo Trazabilidad_Lotes:', err.message);
    return null;
  }
}
