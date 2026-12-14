import { getGoogleAccessToken } from './googleCredentials.ts';
import type { RecipesConfigFile } from '../src/lib/recipeEngine.ts';
import { formatScaleDisplay } from '../src/lib/recipeEngine.ts';

const SPREADSHEET_ID = process.env.NEW_SPREADSHEET_ID || '1Qh14NXamdskjHWPQj2VaijhwBGPSvSaPl2d76fEvElE';
export const RECIPES_SHEET_NAME = 'Recetas_Estandar';
export const ALERTS_SHEET_NAME = 'Parametros_Alertas';

export const RECIPES_SPREADSHEET_URL = `https://docs.google.com/spreadsheets/d/${SPREADSHEET_ID}/edit`;

const RECIPES_HEADERS = [
  'Línea',
  'Receta ID',
  'Producto',
  'Formato',
  'Base (100 u.)',
  'Rendimiento Estándar / 100',
  'Rend. Mín (P15)',
  'Rend. Máx (P85)',
  'Unidad Salida',
  'Insumo',
  'Dosis / 100 Base',
  'Unidad',
  'Equiv. Báscula (100 u.)',
  'Obligatorio',
  'Mín / 100',
  'Máx / 100',
  'Notas',
  'Última Actualización',
  'Actualizado Por'
];

const ALERTS_HEADERS = [
  'Parámetro',
  'Valor Actual',
  'Descripción',
  'Versión',
  'Última Actualización',
  'Actualizado Por',
  'Backup JSON (No editar)'
];

async function getSheetMap(token: string): Promise<Record<string, number>> {
  const metaRes = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${SPREADSHEET_ID}?fields=sheets.properties`,
    { headers: { Authorization: `Bearer ${token}` } }
  );
  if (!metaRes.ok) {
    const txt = await metaRes.text();
    throw new Error(`No se pudo consultar metadatos del Google Sheet: ${metaRes.status} ${txt}`);
  }
  const meta: any = await metaRes.json();
  const map: Record<string, number> = {};
  for (const s of meta.sheets || []) {
    if (s.properties?.title !== undefined && s.properties?.sheetId !== undefined) {
      map[s.properties.title] = s.properties.sheetId;
    }
  }
  return map;
}

async function ensureSheetExists(
  token: string,
  sheetMap: Record<string, number>,
  title: string,
  colCount: number,
  headerBg: { red: number; green: number; blue: number }
): Promise<number> {
  if (sheetMap[title] !== undefined) return sheetMap[title];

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
                title,
                gridProperties: { rowCount: 400, columnCount: colCount, frozenRowCount: 1 }
              }
            }
          }
        ]
      })
    }
  );
  if (!addRes.ok) {
    const txt = await addRes.text();
    throw new Error(`No se pudo crear pestaña ${title}: ${addRes.status} ${txt}`);
  }
  const addData: any = await addRes.json();
  const sheetId = addData?.replies?.[0]?.addSheet?.properties?.sheetId;
  sheetMap[title] = sheetId;

  // Format header row nicely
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
                  endColumnIndex: colCount
                },
                cell: {
                  userEnteredFormat: {
                    backgroundColor: headerBg,
                    textFormat: { bold: true, foregroundColor: { red: 1, green: 1, blue: 1 } },
                    horizontalAlignment: 'CENTER',
                    verticalAlignment: 'MIDDLE'
                  }
                },
                fields: 'userEnteredFormat(backgroundColor,textFormat,horizontalAlignment,verticalAlignment)'
              }
            },
            {
              autoResizeDimensions: {
                dimensions: {
                  sheetId,
                  dimension: 'COLUMNS',
                  startIndex: 0,
                  endIndex: Math.min(colCount, 18)
                }
              }
            }
          ]
        })
      }
    ).catch(() => {});
  }

  return sheetId;
}

export async function syncRecipesToGoogleSheet(
  cfg: RecipesConfigFile
): Promise<{ success: boolean; rowsWritten: number; sheetUrl: string; error?: string }> {
  try {
    const token = await getGoogleAccessToken();
    if (!token) {
      return { success: false, rowsWritten: 0, sheetUrl: RECIPES_SPREADSHEET_URL, error: 'Token de Google no disponible' };
    }

    const sheetMap = await getSheetMap(token);
    const recSheetId = await ensureSheetExists(
      token,
      sheetMap,
      RECIPES_SHEET_NAME,
      RECIPES_HEADERS.length,
      { red: 0.05, green: 0.45, blue: 0.30 } // Emerald green header
    );
    const alertSheetId = await ensureSheetExists(
      token,
      sheetMap,
      ALERTS_SHEET_NAME,
      ALERTS_HEADERS.length,
      { red: 0.72, green: 0.36, blue: 0.05 } // Amber header
    );

    const updatedAtDisplay = cfg.updatedAt
      ? new Date(cfg.updatedAt).toLocaleString('es-MX', { timeZone: 'America/Mexico_City' })
      : new Date().toLocaleString('es-MX', { timeZone: 'America/Mexico_City' });
    const updatedBy = cfg.updatedBy || 'Sistema';

    // 1. Build Recetas_Estandar rows
    const recipeRows: any[][] = [RECIPES_HEADERS];
    for (const r of cfg.recipes || []) {
      const baseDesc = `100 ${r.baseUnit} ${r.baseIngredientName}`;
      if (!r.ingredients || r.ingredients.length === 0) {
        recipeRows.push([
          r.lineaLabel,
          r.id,
          r.nombre,
          r.formatoCodigo || '',
          baseDesc,
          r.yieldPer100Base,
          r.yieldMinPer100,
          r.yieldMaxPer100,
          r.outputUnit,
          '(Solo rendimiento base)',
          '',
          '',
          '',
          'SÍ',
          '',
          '',
          r.notes || '',
          updatedAtDisplay,
          updatedBy
        ]);
        continue;
      }
      for (const ing of r.ingredients) {
        recipeRows.push([
          r.lineaLabel,
          r.id,
          r.nombre,
          r.formatoCodigo || '',
          baseDesc,
          r.yieldPer100Base,
          r.yieldMinPer100,
          r.yieldMaxPer100,
          r.outputUnit,
          ing.name,
          ing.per100Base,
          ing.unit,
          ing.per100Base > 0 ? formatScaleDisplay(ing.per100Base, ing.unit) : 'Opcional / Variable',
          ing.required ? 'SÍ' : 'OPCIONAL',
          ing.minPer100 ?? '',
          ing.maxPer100 ?? '',
          ing.notes || r.notes || '',
          updatedAtDisplay,
          updatedBy
        ]);
      }
    }

    // Clear & write Recetas_Estandar
    await fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${SPREADSHEET_ID}/values/'${RECIPES_SHEET_NAME}'!A1:S500:clear`,
      { method: 'POST', headers: { Authorization: `Bearer ${token}` } }
    );
    const putRec = await fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${SPREADSHEET_ID}/values/'${RECIPES_SHEET_NAME}'!A1:S${recipeRows.length}?valueInputOption=USER_ENTERED`,
      {
        method: 'PUT',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ values: recipeRows })
      }
    );
    if (!putRec.ok) {
      const txt = await putRec.text();
      return { success: false, rowsWritten: 0, sheetUrl: RECIPES_SPREADSHEET_URL, error: `Error escribiendo ${RECIPES_SHEET_NAME}: ${txt}` };
    }

    // 2. Build Parametros_Alertas rows (readable table + full JSON snapshot in G2 for Render persistence)
    const ap = cfg.alertParams;
    const jsonSnapshot = JSON.stringify(cfg);
    const alertRows: any[][] = [
      ALERTS_HEADERS,
      ['Tolerancia Advertencia Amarilla (±%)', ap.warningTolerancePct, 'Desviación respecto a dosis estándar que muestra aviso amarillo', cfg.version, updatedAtDisplay, updatedBy, jsonSnapshot],
      ['Factor Crítico Rojo Alto (×)', ap.criticalFactorHigh, 'Multiplicador sobre la dosis esperada que dispara alerta roja por error de unidad (ej. 10x / 1000x)', '', '', '', ''],
      ['Factor Crítico Rojo Bajo (×)', ap.criticalFactorLow, 'Fracción bajo la dosis esperada que dispara alerta roja por sub-captura', '', '', '', ''],
      ['Límite Crítico Cultivos por pz (×)', ap.cultivoMaxFactorHigh, 'Multiplicador máximo en cultivos medidos por pieza (pz)', '', '', '', ''],
      ['Alertar Rendimiento fuera de P15–P85', ap.yieldAlertEnabled ? 'ACTIVADO' : 'DESACTIVADO', 'Muestra alerta si kg/L obtenidos salen del rango histórico normal', '', '', '', ''],
      ['Alertar Insumo Obligatorio Faltante', ap.missingRequiredAlertEnabled ? 'ACTIVADO' : 'DESACTIVADO', 'Muestra aviso amarillo si falta capturar un insumo obligatorio de la receta', '', '', '', ''],
      ['Exigir Motivo ante Alerta Roja', ap.requireReasonOnCritical ? 'ACTIVADO' : 'DESACTIVADO', 'Impide guardar con alerta roja hasta corregir o escribir motivo para auditoría de Gerencia', '', '', '', '']
    ];

    await fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${SPREADSHEET_ID}/values/'${ALERTS_SHEET_NAME}'!A1:G50:clear`,
      { method: 'POST', headers: { Authorization: `Bearer ${token}` } }
    );
    await fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${SPREADSHEET_ID}/values/'${ALERTS_SHEET_NAME}'!A1:G${alertRows.length}?valueInputOption=USER_ENTERED`,
      {
        method: 'PUT',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ values: alertRows })
      }
    );

    // Auto-resize columns on Recetas_Estandar for readability
    await fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${SPREADSHEET_ID}:batchUpdate`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          requests: [
            {
              autoResizeDimensions: {
                dimensions: { sheetId: recSheetId, dimension: 'COLUMNS', startIndex: 0, endIndex: 16 }
              }
            },
            {
              autoResizeDimensions: {
                dimensions: { sheetId: alertSheetId, dimension: 'COLUMNS', startIndex: 0, endIndex: 6 }
              }
            }
          ]
        })
      }
    ).catch(() => {});

    const sheetUrl = `https://docs.google.com/spreadsheets/d/${SPREADSHEET_ID}/edit#gid=${recSheetId}`;
    console.log(`[RecipesSheet] Sincronizadas ${recipeRows.length - 1} filas de recetas y parámetros de alertas en Google Sheets.`);
    return { success: true, rowsWritten: recipeRows.length - 1, sheetUrl };
  } catch (err: any) {
    console.warn('[RecipesSheet] syncRecipesToGoogleSheet error:', err?.message || err);
    return { success: false, rowsWritten: 0, sheetUrl: RECIPES_SPREADSHEET_URL, error: err?.message || String(err) };
  }
}

export async function loadRecipesFromGoogleSheet(): Promise<RecipesConfigFile | null> {
  try {
    const token = await getGoogleAccessToken();
    if (!token) return null;
    const res = await fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${SPREADSHEET_ID}/values/'${ALERTS_SHEET_NAME}'!G2:G2`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    if (!res.ok) return null;
    const data: any = await res.json();
    const rawJson = data?.values?.[0]?.[0];
    if (!rawJson || typeof rawJson !== 'string') return null;
    const parsed = JSON.parse(rawJson) as RecipesConfigFile;
    if (!parsed || !Array.isArray(parsed.recipes) || !parsed.alertParams) return null;
    return parsed;
  } catch (err: any) {
    console.warn('[RecipesSheet] loadRecipesFromGoogleSheet error:', err?.message || err);
    return null;
  }
}
