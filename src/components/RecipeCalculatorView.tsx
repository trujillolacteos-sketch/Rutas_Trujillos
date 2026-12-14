import React, { useState, useEffect, useMemo } from 'react';
import { apiFetch } from '../lib/api';
import {
  Calculator,
  Settings,
  Printer,
  ArrowRight,
  AlertTriangle,
  CheckCircle2,
  Plus,
  Trash2,
  Save,
  RefreshCw,
  Scale,
  Sparkles,
  Info,
  ShieldAlert,
  DollarSign,
  Sliders,
  FileSpreadsheet,
  ExternalLink
} from 'lucide-react';
import {
  RecipesConfigFile,
  RecipeDefinition,
  RecipeIngredientSpec,
  RecipeUnit,
  AlertParams,
  calculateRecipe
} from '../lib/recipeEngine';

export interface CalculatorPrefillPayload {
  recipeId: string;
  recipeName: string;
  familyId: RecipeDefinition['familyId'];
  baseAmount: number;
  baseUnit: 'lt' | 'kg';
  expectedOutput: number;
  customCremaNaturalPct?: number;
  ingredients: { nombre: string; cantidad: string; unit: RecipeUnit }[];
}

interface RecipeCalculatorViewProps {
  role: string;
  user?: { username?: string; role?: string };
  onSendToCapture?: (payload: CalculatorPrefillPayload) => void;
}

const LINE_GROUPS: { id: RecipeDefinition['familyId']; label: string }[] = [
  { id: 'calientes', label: 'Calientes' },
  { id: 'frios', label: 'Fríos' },
  { id: 'fundidos', label: 'Fundidos' },
  { id: 'crema', label: 'Crema' },
  { id: 'mantequilla', label: 'Mantequilla' },
  { id: 'jocoque', label: 'Jocoque' },
  { id: 'yogurt', label: 'Yogurt' },
  { id: 'descremado', label: 'Descremado' }
];

export default function RecipeCalculatorView({
  role,
  user,
  onSendToCapture
}: RecipeCalculatorViewProps) {
  const effectiveRole = (role || user?.role || '').toLowerCase();
  const canEditRecipesAndAlerts = effectiveRole === 'admin' || effectiveRole === 'gerencia';

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const [config, setConfig] = useState<RecipesConfigFile | null>(null);
  const [costMap, setCostMap] = useState<Record<string, number>>({});
  const [sheetUrl, setSheetUrl] = useState<string>('');
  const [syncingSheet, setSyncingSheet] = useState(false);
  const [activeModeView, setActiveModeView] = useState<'calculator' | 'editor'>('calculator');

  // Calculator selection & options
  const [selectedFamily, setSelectedFamily] = useState<RecipeDefinition['familyId']>('calientes');
  const [selectedRecipeId, setSelectedRecipeId] = useState<string>('cheddar');
  const [calcMode, setCalcMode] = useState<'by_base' | 'by_target_output'>('by_base');
  const [amountInput, setAmountInput] = useState<string>('500');

  // Contextual switches
  const [includeLechePolvo, setIncludeLechePolvo] = useState(false);
  const [mantequillaExcedenteKg, setMantequillaExcedenteKg] = useState<string>('0');
  const [pastaReprocesoKg, setPastaReprocesoKg] = useState<string>('0');
  const [customCremaNaturalPct, setCustomCremaNaturalPct] = useState<number>(70);
  const [marginPct, setMarginPct] = useState<string>('25');
  const [mantequillaConSal, setMantequillaConSal] = useState(true);
  const [mantequillaConColor, setMantequillaConColor] = useState(true);
  const [curdWeightKg, setCurdWeightKg] = useState<string>('');
  const [selectedSaborizantes, setSelectedSaborizantes] = useState<string[]>([]);

  // Editor draft (Admin / Gerencia only)
  const [draftAlertParams, setDraftAlertParams] = useState<AlertParams | null>(null);
  const [draftRecipes, setDraftRecipes] = useState<RecipeDefinition[]>([]);
  const [editorRecipeId, setEditorRecipeId] = useState<string>('cheddar');

  const loadRecipes = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch('/api/production/recipes');
      if (!res.ok) throw new Error('No se pudieron cargar las recetas estándar.');
      const data = await res.json();
      const loadedCfg: RecipesConfigFile = {
        version: data.version || 1,
        updatedAt: data.updatedAt || '',
        updatedBy: data.updatedBy || '',
        alertParams: data.alertParams,
        recipes: data.recipes || []
      };
      setConfig(loadedCfg);
      setCostMap(data.costMap || {});
      if (data.sheetUrl) setSheetUrl(data.sheetUrl);
      setDraftAlertParams(JSON.parse(JSON.stringify(loadedCfg.alertParams)));
      setDraftRecipes(JSON.parse(JSON.stringify(loadedCfg.recipes)));
    } catch (e: any) {
      setError(e?.message || 'Error al cargar recetas.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadRecipes();
  }, []);

  const recipesInFamily = useMemo(() => {
    if (!config) return [];
    return config.recipes.filter((r) => r.familyId === selectedFamily);
  }, [config, selectedFamily]);

  const activeRecipe = useMemo(() => {
    if (!config) return null;
    return config.recipes.find((r) => r.id === selectedRecipeId) || recipesInFamily[0] || config.recipes[0] || null;
  }, [config, selectedRecipeId, recipesInFamily]);

  const handleSelectFamily = (famId: RecipeDefinition['familyId']) => {
    setSelectedFamily(famId);
    const list = (config?.recipes || []).filter((r) => r.familyId === famId);
    if (list.length > 0) {
      handleSelectRecipe(list[0]);
    }
  };

  const handleSelectRecipe = (recipe: RecipeDefinition) => {
    setSelectedRecipeId(recipe.id);
    setCalcMode('by_base');
    setAmountInput(String(recipe.defaultBatchSize || 100));
    setIncludeLechePolvo(false);
    setMantequillaExcedenteKg('0');
    setPastaReprocesoKg('0');
    setCurdWeightKg('');
    setSelectedSaborizantes([]);
    if (recipe.defaultCremaNaturalPct !== undefined) {
      setCustomCremaNaturalPct(recipe.defaultCremaNaturalPct);
    }
  };

  const calcResult = useMemo(() => {
    if (!activeRecipe) return null;
    return calculateRecipe(
      activeRecipe,
      {
        mode: calcMode,
        amount: Number(amountInput) || 0,
        includeLechePolvo,
        mantequillaExcedenteKg: Number(mantequillaExcedenteKg) || 0,
        pastaReprocesoKg: Number(pastaReprocesoKg) || 0,
        customCremaNaturalPct,
        mantequillaConSal,
        mantequillaConColor,
        curdWeightKg: Number(curdWeightKg) || 0,
        selectedSaborizantes,
        marginPct: activeRecipe.supportsCustomCreamRatio ? Number(marginPct) || 0 : undefined
      },
      costMap
    );
  }, [
    activeRecipe,
    calcMode,
    amountInput,
    includeLechePolvo,
    mantequillaExcedenteKg,
    pastaReprocesoKg,
    customCremaNaturalPct,
    mantequillaConSal,
    mantequillaConColor,
    curdWeightKg,
    selectedSaborizantes,
    marginPct,
    costMap
  ]);

  const handlePrintSheet = () => {
    if (!activeRecipe || !calcResult) return;
    const win = window.open('', '_blank', 'width=840,height=960');
    if (!win) return;
    const rowsHtml = calcResult.items
      .map(
        (it) => `
        <tr>
          <td style="padding:8px;border:1px solid #cbd5e1;font-weight:600;">${it.name}${it.note ? `<div style="font-size:11px;color:#64748b;font-weight:400;">${it.note}</div>` : ''}</td>
          <td style="padding:8px;border:1px solid #cbd5e1;text-align:right;font-family:monospace;">${it.quantity} ${it.unit}</td>
          <td style="padding:8px;border:1px solid #cbd5e1;text-align:right;font-weight:700;font-size:15px;">${it.scaleDisplay}</td>
          <td style="padding:8px;border:1px solid #cbd5e1;width:150px;"></td>
          <td style="padding:8px;border:1px solid #cbd5e1;width:100px;"></td>
        </tr>`
      )
      .join('');
    win.document.write(`
      <!doctype html>
      <html>
        <head>
          <meta charset="utf-8" />
          <title>Hoja de Pesado - ${activeRecipe.nombre}</title>
          <style>
            body { font-family: Arial, sans-serif; color: #0f172a; padding: 24px; }
            h1 { margin: 0 0 4px 0; font-size: 20px; }
            .sub { color: #475569; font-size: 13px; margin-bottom: 16px; }
            .meta { display: flex; gap: 16px; margin-bottom: 16px; }
            .box { flex: 1; border: 1px solid #cbd5e1; border-radius: 6px; padding: 10px; }
            .lbl { font-size: 11px; text-transform: uppercase; color: #64748b; }
            .val { font-size: 16px; font-weight: 700; margin-top: 2px; }
            table { width: 100%; border-collapse: collapse; margin-top: 12px; font-size: 13px; }
            th { background: #f1f5f9; padding: 8px; border: 1px solid #cbd5e1; text-align: left; }
            .sign { margin-top: 32px; display: flex; justify-content: space-between; font-size: 12px; }
            .line { border-top: 1px solid #334155; width: 220px; text-align: center; padding-top: 6px; }
          </style>
        </head>
        <body>
          <h1>Lácteos Trujillos — Hoja de Pesado de Tina</h1>
          <div class="sub">${activeRecipe.lineaLabel} · <strong>${activeRecipe.nombre}</strong> ${activeRecipe.formatoCodigo ? `(${activeRecipe.formatoCodigo})` : ''} · Fecha: ${new Date().toLocaleDateString('es-MX')}</div>
          <div class="meta">
            <div class="box"><div class="lbl">Materia Prima Base</div><div class="val">${calcResult.baseAmount} ${calcResult.baseUnit}</div></div>
            <div class="box"><div class="lbl">Rendimiento Esperado</div><div class="val">${calcResult.expectedOutput} ${calcResult.outputUnit}</div></div>
            <div class="box"><div class="lbl">Rango Normal (P15–P85)</div><div class="val">${calcResult.outputMin} – ${calcResult.outputMax} ${calcResult.outputUnit}</div></div>
            <div class="box"><div class="lbl">Lote Asignado</div><div class="val">________________</div></div>
          </div>
          <table>
            <thead>
              <tr>
                <th>Insumo</th>
                <th style="text-align:right;">Captura Sistema</th>
                <th style="text-align:right;">Pesar en Báscula</th>
                <th>Lote Origen (Oblig.)</th>
                <th>Peso Real</th>
              </tr>
            </thead>
            <tbody>${rowsHtml}</tbody>
          </table>
          <div class="sign">
            <div class="line">Operador de Producción</div>
            <div class="line">Supervisión / Calidad</div>
          </div>
          <script>window.onload = () => window.print();</script>
        </body>
      </html>
    `);
    win.document.close();
  };

  const handleSendToProduction = () => {
    if (!activeRecipe || !calcResult || !onSendToCapture) return;
    // Exclude base milk/cream line from ingredients list (handled by milk/cream field in pipeline)
    const baseNorm = activeRecipe.baseIngredientName.toLowerCase();
    const insumoRows = calcResult.items
      .filter((it) => {
        if (activeRecipe.familyId === 'crema') {
          return true; // Crema needs Crema natural, Sabino and Dioxido in capture
        }
        return it.name.toLowerCase() !== baseNorm;
      })
      .map((it) => ({
        nombre: it.name,
        cantidad: String(it.quantity),
        unit: it.unit
      }));

    onSendToCapture({
      recipeId: activeRecipe.id,
      recipeName: activeRecipe.nombre,
      familyId: activeRecipe.familyId,
      baseAmount: calcResult.baseAmount,
      baseUnit: calcResult.baseUnit,
      expectedOutput: calcResult.expectedOutput,
      customCremaNaturalPct: activeRecipe.supportsCustomCreamRatio ? customCremaNaturalPct : undefined,
      ingredients: insumoRows
    });
  };

  // ==========================================
  // ADMIN / GERENCIA EDITOR HELPERS
  // ==========================================
  const editingRecipe = useMemo(
    () => draftRecipes.find((r) => r.id === editorRecipeId) || draftRecipes[0] || null,
    [draftRecipes, editorRecipeId]
  );

  const updateEditingRecipe = (updater: (r: RecipeDefinition) => RecipeDefinition) => {
    setDraftRecipes((prev) => prev.map((r) => (r.id === editorRecipeId ? updater(r) : r)));
  };

  const handleSaveConfig = async () => {
    if (!canEditRecipesAndAlerts || !draftAlertParams || !config) return;
    setSaving(true);
    setError(null);
    setFeedback(null);
    try {
      const payload: RecipesConfigFile = {
        ...config,
        alertParams: draftAlertParams,
        recipes: draftRecipes
      };
      const res = await apiFetch('/api/production/recipes', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.message || 'No se pudo guardar la configuración.');
      }
      const saved: RecipesConfigFile = {
        version: data.version,
        updatedAt: data.updatedAt,
        updatedBy: data.updatedBy,
        alertParams: data.alertParams,
        recipes: data.recipes
      };
      setConfig(saved);
      if (data.costMap) setCostMap(data.costMap);
      if (data.sheetUrl) setSheetUrl(data.sheetUrl);
      setDraftAlertParams(JSON.parse(JSON.stringify(saved.alertParams)));
      setDraftRecipes(JSON.parse(JSON.stringify(saved.recipes)));
      const sheetMsg = data.sheetSync?.success
        ? ` y sincronizado en Google Sheets (${data.sheetSync.rowsWritten} filas en Recetas_Estandar + Parametros_Alertas)`
        : ' (localmente; pendiente sincronización con Google Sheets)';
      setFeedback(`Recetas estándar y parámetros de alerta guardados${sheetMsg}.`);
      setTimeout(() => setFeedback(null), 6000);
    } catch (e: any) {
      setError(e?.message || 'Error al guardar cambios.');
    } finally {
      setSaving(false);
    }
  };

  const handleManualSyncSheet = async () => {
    if (!canEditRecipesAndAlerts) return;
    setSyncingSheet(true);
    setError(null);
    setFeedback(null);
    try {
      const res = await apiFetch('/api/production/recipes/sync-sheets', { method: 'POST' });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.sheetSync?.error || data.message || 'No se pudo sincronizar con Google Sheets.');
      }
      if (data.sheetSync?.sheetUrl) setSheetUrl(data.sheetSync.sheetUrl);
      setFeedback(`Google Sheets actualizado: ${data.sheetSync.rowsWritten} filas en "Recetas_Estandar" y "Parametros_Alertas".`);
      setTimeout(() => setFeedback(null), 6000);
    } catch (e: any) {
      setError(e?.message || 'Error al sincronizar con Google Sheets.');
    } finally {
      setSyncingSheet(false);
    }
  };

  const presets = useMemo(() => {
    if (!activeRecipe) return [];
    if (activeRecipe.familyId === 'crema') return [85, 170, 255, 340, 510];
    if (activeRecipe.familyId === 'mantequilla') return [150, 200, 300, 500];
    if (activeRecipe.id === 'mozzarella' || activeRecipe.id === 'pizzero' || activeRecipe.id === 'descremado') {
      return [1000, 2000, 3000, 4000, 5000];
    }
    return [100, 200, 300, 500, 1000];
  }, [activeRecipe]);

  if (loading) {
    return (
      <div className="p-8 flex items-center justify-center gap-3 text-slate-500">
        <RefreshCw className="w-5 h-5 animate-spin text-emerald-600" />
        <span>Cargando recetas estándar y parámetros de alerta...</span>
      </div>
    );
  }

  return (
    <div className="max-w-7xl mx-auto space-y-5 pb-12">
      {/* HEADER */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-11 h-11 rounded-xl bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
            <Calculator className="w-6 h-6" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-slate-900">Calculadora de Recetas y Dosificación</h1>
            <p className="text-sm text-slate-500">
              Calcula ingredientes exactos en doble unidad (sistema + báscula), cotiza Crema a Pedido y prellena la captura de producción sin alterar el costeo.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {activeModeView === 'calculator' && calcResult && (
            <button
              onClick={handlePrintSheet}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 text-sm font-medium transition"
            >
              <Printer className="w-4 h-4" />
              Imprimir Hoja Tina
            </button>
          )}
          {canEditRecipesAndAlerts && sheetUrl && (
            <a
              href={sheetUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100 text-xs font-semibold transition"
            >
              <FileSpreadsheet className="w-4 h-4" />
              <span>Hoja Recetas (Sheets)</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          )}
          {canEditRecipesAndAlerts && activeModeView === 'editor' && (
            <button
              onClick={handleManualSyncSheet}
              disabled={syncingSheet}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 text-xs font-semibold transition disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${syncingSheet ? 'animate-spin' : ''}`} />
              {syncingSheet ? 'Sincronizando...' : 'Sincronizar Sheet'}
            </button>
          )}
          {canEditRecipesAndAlerts && (
            <button
              onClick={() => {
                if (activeModeView === 'calculator') {
                  if (activeRecipe) setEditorRecipeId(activeRecipe.id);
                  setActiveModeView('editor');
                } else {
                  setActiveModeView('calculator');
                }
              }}
              className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-sm font-semibold transition ${
                activeModeView === 'editor'
                  ? 'bg-slate-800 text-white hover:bg-slate-900'
                  : 'bg-amber-50 border border-amber-300 text-amber-800 hover:bg-amber-100'
              }`}
            >
              <Settings className="w-4 h-4" />
              {activeModeView === 'editor' ? 'Volver a Calculadora' : 'Editar Recetas y Alertas'}
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className="bg-red-50 border border-red-200 text-red-700 rounded-xl px-4 py-3 text-sm flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}
      {feedback && (
        <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-xl px-4 py-3 text-sm flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{feedback}</span>
        </div>
      )}

      {/* ================================================================ */}
      {/* MODO 1: CALCULADORA DE RECETAS                                   */}
      {/* ================================================================ */}
      {activeModeView === 'calculator' && activeRecipe && calcResult && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* LEFT: SELECTORS & OPTIONS */}
          <div className="lg:col-span-5 space-y-4">
            {/* Selector de Línea */}
            <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-4 space-y-3">
              <div className="text-xs font-bold uppercase tracking-wider text-slate-500">1. Línea de Producción</div>
              <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-2 gap-2">
                {LINE_GROUPS.map((g) => (
                  <button
                    key={g.id}
                    onClick={() => handleSelectFamily(g.id)}
                    className={`px-3 py-2 rounded-xl text-xs font-semibold text-left border transition ${
                      selectedFamily === g.id
                        ? 'bg-emerald-600 text-white border-emerald-600 shadow-sm'
                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    {g.label}
                  </button>
                ))}
              </div>

              {/* Selector de Producto dentro de la línea */}
              <div className="pt-2 border-t border-slate-100">
                <div className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-2">2. Producto / Receta</div>
                <div className="flex flex-wrap gap-2">
                  {recipesInFamily.map((r) => (
                    <button
                      key={r.id}
                      onClick={() => handleSelectRecipe(r)}
                      className={`px-3 py-2 rounded-xl text-xs font-semibold border transition ${
                        activeRecipe.id === r.id
                          ? 'bg-slate-900 text-white border-slate-900'
                          : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      {r.nombre}
                    </button>
                  ))}
                </div>
              </div>

              {activeRecipe.isIndustryBase && (
                <div className="bg-amber-50 border border-amber-200 rounded-xl p-2.5 text-xs text-amber-800 flex items-start gap-2">
                  <Info className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>
                    <strong>Base industrial de referencia:</strong> receta inicial basada en estándar lácteo. Gerencia/Admin puede ajustarla en cuanto definan su fórmula definitiva.
                  </span>
                </div>
              )}

              {activeRecipe.notes && !activeRecipe.isIndustryBase && (
                <p className="text-xs text-slate-500 bg-slate-50 rounded-xl p-2.5 border border-slate-100">
                  {activeRecipe.notes}
                </p>
              )}
            </div>

            {/* Modo y Cantidad */}
            <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-4 space-y-4">
              <div className="text-xs font-bold uppercase tracking-wider text-slate-500">3. Cantidad a Calcular</div>

              <div className="grid grid-cols-2 gap-2">
                <button
                  onClick={() => setCalcMode('by_base')}
                  className={`p-2.5 rounded-xl border text-xs font-semibold text-left transition ${
                    calcMode === 'by_base'
                      ? 'bg-emerald-50 border-emerald-500 text-emerald-800'
                      : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  <div>Tengo materia prima</div>
                  <div className="text-[11px] font-normal opacity-80">
                    Por {activeRecipe.baseUnit === 'lt' ? 'litros de leche' : 'kg base'}
                  </div>
                </button>
                <button
                  onClick={() => setCalcMode('by_target_output')}
                  className={`p-2.5 rounded-xl border text-xs font-semibold text-left transition ${
                    calcMode === 'by_target_output'
                      ? 'bg-emerald-50 border-emerald-500 text-emerald-800'
                      : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  <div>Quiero producir meta</div>
                  <div className="text-[11px] font-normal opacity-80">
                    Por {activeRecipe.outputUnit} terminados
                  </div>
                </button>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  {calcMode === 'by_base'
                    ? activeRecipe.baseLabel
                    : `Meta de ${activeRecipe.nombre} (${activeRecipe.outputUnit})`}
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={amountInput}
                    onChange={(e) => setAmountInput(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-lg font-bold text-slate-900 focus:ring-2 focus:ring-emerald-500 outline-none"
                  />
                  <span className="px-3 py-2.5 rounded-xl bg-slate-100 text-slate-700 font-bold text-sm uppercase">
                    {calcMode === 'by_base' ? activeRecipe.baseUnit : activeRecipe.outputUnit}
                  </span>
                </div>
                {calcMode === 'by_base' && presets.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 mt-2">
                    {presets.map((p) => (
                      <button
                        key={p}
                        type="button"
                        onClick={() => setAmountInput(String(p))}
                        className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-emerald-100 hover:text-emerald-800 text-xs font-medium text-slate-700 transition"
                      >
                        {p.toLocaleString('es-MX')} {activeRecipe.baseUnit}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* OPCIONES CONTEXTUALES */}
              <div className="pt-3 border-t border-slate-100 space-y-3">
                <div className="text-xs font-bold uppercase tracking-wider text-slate-500">4. Opciones de este Lote</div>

                {/* Leche en Polvo +1% opcional */}
                {activeRecipe.supportsLechePolvo1Pct && (
                  <label className="flex items-start gap-2.5 p-2.5 rounded-xl bg-slate-50 border border-slate-200 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={includeLechePolvo}
                      onChange={(e) => setIncludeLechePolvo(e.target.checked)}
                      className="mt-0.5 rounded text-emerald-600"
                    />
                    <div className="text-xs">
                      <div className="font-semibold text-slate-800">Pedido especial: agregar +1% Leche en Polvo</div>
                      <div className="text-slate-500">Opcional (1 kg por cada 100 L de leche) para características específicas.</div>
                    </div>
                  </label>
                )}

                {/* Excedente de Mantequilla en Mozzarella / Pizzero */}
                {activeRecipe.supportsMantequillaExcedente && (
                  <div className="p-3 rounded-xl bg-amber-50/70 border border-amber-200 space-y-2">
                    <div className="text-xs font-semibold text-amber-900">
                      Excedente de Mantequilla (devolver grasa del descremado)
                    </div>
                    <p className="text-[11px] text-amber-800">
                      Solo cuando haya excedente: ingresa los kg de mantequilla disponibles y se descontarán automáticamente de la Grasa Vegetal.
                    </p>
                    <div className="flex items-center gap-2">
                      <input
                        type="number"
                        min="0"
                        step="0.5"
                        value={mantequillaExcedenteKg}
                        onChange={(e) => setMantequillaExcedenteKg(e.target.value)}
                        className="w-28 px-2.5 py-1.5 rounded-lg border border-amber-300 bg-white text-sm font-bold text-slate-900"
                      />
                      <span className="text-xs font-medium text-amber-900">kg de mantequilla excedente</span>
                    </div>
                  </div>
                )}

                {/* Pasta de reproceso */}
                {activeRecipe.supportsPastaReproceso && (
                  <div className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-slate-50 border border-slate-200">
                    <span className="text-xs font-semibold text-slate-700">Pasta de reproceso disponible (opcional):</span>
                    <div className="flex items-center gap-1.5">
                      <input
                        type="number"
                        min="0"
                        step="1"
                        value={pastaReprocesoKg}
                        onChange={(e) => setPastaReprocesoKg(e.target.value)}
                        className="w-20 px-2 py-1 rounded-lg border border-slate-300 text-sm font-bold text-right"
                      />
                      <span className="text-xs text-slate-500">kg</span>
                    </div>
                  </div>
                )}

                {/* Cotizador de Crema a Pedido */}
                {activeRecipe.supportsCustomCreamRatio && (
                  <div className="p-3.5 rounded-xl bg-indigo-50 border border-indigo-200 space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-indigo-900 flex items-center gap-1.5">
                        <Sliders className="w-3.5 h-3.5" />
                        Proporción a Pedido del Cliente
                      </span>
                      <span className="text-xs font-bold text-indigo-700">
                        {customCremaNaturalPct}% Crema Nat. / {100 - customCremaNaturalPct}% Sabino
                      </span>
                    </div>
                    <input
                      type="range"
                      min="0"
                      max="100"
                      step="2.5"
                      value={customCremaNaturalPct}
                      onChange={(e) => setCustomCremaNaturalPct(Number(e.target.value))}
                      className="w-full accent-indigo-600"
                    />
                    <div className="flex flex-wrap gap-1.5">
                      {[90, 87.5, 80, 70, 60, 50, 40].map((pct) => (
                        <button
                          key={pct}
                          type="button"
                          onClick={() => setCustomCremaNaturalPct(pct)}
                          className={`px-2 py-1 rounded-lg text-[11px] font-semibold border ${
                            customCremaNaturalPct === pct
                              ? 'bg-indigo-600 text-white border-indigo-600'
                              : 'bg-white text-indigo-800 border-indigo-200 hover:bg-indigo-100'
                          }`}
                        >
                          {pct}/{100 - pct}
                        </button>
                      ))}
                    </div>
                    <div className="flex items-center justify-between pt-2 border-t border-indigo-200">
                      <span className="text-xs font-semibold text-indigo-900">Margen deseado para cotizar (%):</span>
                      <div className="flex items-center gap-1.5">
                        <input
                          type="number"
                          min="0"
                          max="200"
                          value={marginPct}
                          onChange={(e) => setMarginPct(e.target.value)}
                          className="w-20 px-2 py-1 rounded-lg border border-indigo-300 bg-white text-sm font-bold text-right"
                        />
                        <span className="text-xs font-bold text-indigo-800">%</span>
                      </div>
                    </div>
                  </div>
                )}

                {/* Mantequilla Sal y Color */}
                {activeRecipe.supportsSalColorToggle && (
                  <div className="grid grid-cols-2 gap-2">
                    <label className="flex items-center gap-2 p-2.5 rounded-xl bg-slate-50 border border-slate-200 cursor-pointer text-xs font-semibold text-slate-700">
                      <input
                        type="checkbox"
                        checked={mantequillaConSal}
                        onChange={(e) => setMantequillaConSal(e.target.checked)}
                        className="rounded text-emerald-600"
                      />
                      Con Sal (1.5%)
                    </label>
                    <label className="flex items-center gap-2 p-2.5 rounded-xl bg-slate-50 border border-slate-200 cursor-pointer text-xs font-semibold text-slate-700">
                      <input
                        type="checkbox"
                        checked={mantequillaConColor}
                        onChange={(e) => setMantequillaConColor(e.target.checked)}
                        className="rounded text-emerald-600"
                      />
                      Con Color
                    </label>
                  </div>
                )}

                {/* Ajuste de Sal por peso real de cuajada */}
                {activeRecipe.salPctOfCurd && (
                  <div className="p-2.5 rounded-xl bg-sky-50 border border-sky-200 flex items-center justify-between gap-2">
                    <div className="text-xs">
                      <div className="font-semibold text-sky-900">Ajuste exacto de Sal ({activeRecipe.salPctOfCurd}% cuajada)</div>
                      <div className="text-[11px] text-sky-700">Opcional: si ya pesaste la cuajada, anota los kg aquí.</div>
                    </div>
                    <div className="flex items-center gap-1">
                      <input
                        type="number"
                        min="0"
                        step="0.5"
                        placeholder="kg"
                        value={curdWeightKg}
                        onChange={(e) => setCurdWeightKg(e.target.value)}
                        className="w-20 px-2 py-1 rounded-lg border border-sky-300 bg-white text-sm font-bold text-right"
                      />
                      <span className="text-xs text-sky-800">kg</span>
                    </div>
                  </div>
                )}

                {/* Saborizantes opcionales */}
                {activeRecipe.saborizantesSugeridos && activeRecipe.saborizantesSugeridos.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="text-xs font-semibold text-slate-700">Saborizantes / Variantes (opcionales):</div>
                    <div className="flex flex-wrap gap-1.5">
                      {activeRecipe.saborizantesSugeridos.map((s) => {
                        const checked = selectedSaborizantes.includes(s.name);
                        return (
                          <button
                            key={s.name}
                            type="button"
                            onClick={() =>
                              setSelectedSaborizantes((prev) =>
                                prev.includes(s.name) ? prev.filter((x) => x !== s.name) : [...prev, s.name]
                              )
                            }
                            className={`px-2.5 py-1 rounded-lg text-xs font-medium border transition ${
                              checked
                                ? 'bg-purple-600 text-white border-purple-600'
                                : 'bg-white text-slate-700 border-slate-200 hover:bg-purple-50'
                            }`}
                          >
                            {checked ? '✓ ' : '+ '}
                            {s.name}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* RIGHT: RESULTS & DOSAGE TABLE */}
          <div className="lg:col-span-7 space-y-4">
            {/* KPI CARDS */}
            <div className={`grid grid-cols-1 ${calcResult.suggestedSalePricePerUnit ? 'sm:grid-cols-4' : 'sm:grid-cols-3'} gap-3`}>
              <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm">
                <div className="text-[11px] font-bold uppercase text-slate-500">Rendimiento Esperado</div>
                <div className="text-2xl font-extrabold text-emerald-700 mt-1">
                  {calcResult.expectedOutput.toLocaleString('es-MX')} {calcResult.outputUnit}
                </div>
                <div className="text-xs text-slate-500 mt-0.5">
                  Rango normal: {calcResult.outputMin} – {calcResult.outputMax} {calcResult.outputUnit}
                </div>
              </div>

              <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm">
                <div className="text-[11px] font-bold uppercase text-slate-500">Costo Est. MP / {calcResult.outputUnit}</div>
                <div className="text-2xl font-extrabold text-slate-900 mt-1">
                  ${calcResult.estimatedCostPerUnit.toLocaleString('es-MX', { minimumFractionDigits: 2 })}
                </div>
                <div className="text-xs text-slate-500 mt-0.5">
                  Total MP: ${calcResult.totalEstimatedCost.toLocaleString('es-MX', { minimumFractionDigits: 2 })}
                </div>
              </div>

              <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm">
                <div className="text-[11px] font-bold uppercase text-slate-500">Base Calculada</div>
                <div className="text-2xl font-extrabold text-slate-800 mt-1">
                  {calcResult.baseAmount.toLocaleString('es-MX')} {calcResult.baseUnit}
                </div>
                <div className="text-xs text-slate-500 mt-0.5">
                  {activeRecipe.formatoCodigo || activeRecipe.lineaLabel}
                </div>
              </div>

              {calcResult.suggestedSalePricePerUnit && (
                <div className="bg-indigo-600 rounded-2xl p-4 shadow-sm text-white">
                  <div className="text-[11px] font-bold uppercase text-indigo-100 flex items-center gap-1">
                    <DollarSign className="w-3.5 h-3.5" /> Cotización ({marginPct}%)
                  </div>
                  <div className="text-2xl font-extrabold mt-1">
                    ${calcResult.suggestedSalePricePerUnit.toLocaleString('es-MX', { minimumFractionDigits: 2 })}/kg
                  </div>
                  <div className="text-xs text-indigo-100 mt-0.5">
                    Pedido: ${(calcResult.suggestedSalePricePerUnit * calcResult.expectedOutput).toLocaleString('es-MX', { maximumFractionDigits: 0 })}
                  </div>
                </div>
              )}
            </div>

            {calcResult.warnings.length > 0 && (
              <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 space-y-1">
                {calcResult.warnings.map((w, i) => (
                  <div key={i} className="text-xs text-amber-800 flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{w}</span>
                  </div>
                ))}
              </div>
            )}

            {/* DOSAGE TABLE */}
            <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
              <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Scale className="w-4 h-4 text-emerald-600" />
                  <h2 className="text-sm font-bold text-slate-800">
                    Desglose de Ingredientes — {activeRecipe.nombre}
                  </h2>
                </div>
                <span className="text-[11px] font-semibold text-slate-500">Doble unidad anti-errores</span>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="bg-slate-50/70 text-[11px] uppercase text-slate-500 border-b border-slate-200">
                      <th className="text-left px-4 py-2.5 font-bold">Insumo</th>
                      <th className="text-right px-3 py-2.5 font-bold">Captura Sistema</th>
                      <th className="text-right px-3 py-2.5 font-bold">Pesar en Báscula</th>
                      <th className="text-right px-4 py-2.5 font-bold">Costo Est.</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {calcResult.items.map((it, idx) => (
                      <tr key={idx} className={it.isAdjusted ? 'bg-amber-50/40' : 'hover:bg-slate-50/60'}>
                        <td className="px-4 py-2.5">
                          <div className="font-semibold text-slate-800 flex items-center gap-1.5">
                            <span>{it.name}</span>
                            {!it.required && (
                              <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 font-medium">
                                Opcional
                              </span>
                            )}
                          </div>
                          {it.note && <div className="text-[11px] text-slate-500">{it.note}</div>}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono text-slate-700 font-semibold">
                          {it.quantity} <span className="text-xs text-slate-500">{it.unit}</span>
                        </td>
                        <td className="px-3 py-2.5 text-right">
                          <span className="inline-block px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-900 font-bold text-xs border border-emerald-200">
                            {it.scaleDisplay}
                          </span>
                        </td>
                        <td className="px-4 py-2.5 text-right text-xs font-medium text-slate-600">
                          ${it.estimatedCost.toLocaleString('es-MX', { minimumFractionDigits: 2 })}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {onSendToCapture && (
                <div className="p-4 bg-slate-50 border-t border-slate-200 flex flex-col sm:flex-row items-center justify-between gap-3">
                  <div className="text-xs text-slate-600 flex items-center gap-1.5">
                    <Sparkles className="w-4 h-4 text-emerald-600 shrink-0" />
                    <span>Prellena automáticamente los insumos y activa el semáforo de alertas en Captura de Producción.</span>
                  </div>
                  <button
                    onClick={handleSendToProduction}
                    className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-sm shadow-sm transition shrink-0"
                  >
                    <span>Pasar a Captura de Producción</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ================================================================ */}
      {/* MODO 2: EDITOR DE RECETAS Y PARÁMETROS DE ALERTA (ADMIN/GERENCIA) */}
      {/* ================================================================ */}
      {activeModeView === 'editor' && canEditRecipesAndAlerts && draftAlertParams && editingRecipe && (
        <div className="space-y-5">
          {/* PANEL A: PARÁMETROS GLOBALES DE ALERTA */}
          <div className="bg-white rounded-2xl border border-amber-200 shadow-sm p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <ShieldAlert className="w-5 h-5 text-amber-600" />
                <div>
                  <h2 className="text-base font-bold text-slate-900">Parámetros Globales del Semáforo de Alertas</h2>
                  <p className="text-xs text-slate-500">Solo Gerencia y Admin pueden ajustar estos umbrales. No modifican ninguna fórmula de costeo.</p>
                </div>
              </div>
              <button
                onClick={handleSaveConfig}
                disabled={saving}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-sm font-semibold shadow-sm transition"
              >
                <Save className="w-4 h-4" />
                {saving ? 'Guardando...' : 'Guardar Recetas y Alertas'}
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="p-3 rounded-xl bg-amber-50/60 border border-amber-200">
                <label className="block text-xs font-bold text-amber-900">🟡 Tolerancia Advertencia (±%)</label>
                <input
                  type="number"
                  min="5"
                  max="100"
                  value={draftAlertParams.warningTolerancePct}
                  onChange={(e) =>
                    setDraftAlertParams({ ...draftAlertParams, warningTolerancePct: Number(e.target.value) || 20 })
                  }
                  className="mt-1.5 w-full px-3 py-1.5 rounded-lg border border-amber-300 bg-white font-bold text-sm"
                />
                <p className="text-[11px] text-amber-800 mt-1">Desviaciones mayores a ±{draftAlertParams.warningTolerancePct}% muestran aviso amarillo.</p>
              </div>

              <div className="p-3 rounded-xl bg-red-50/60 border border-red-200">
                <label className="block text-xs font-bold text-red-900">🔴 Alerta Roja Alta (factor ×)</label>
                <input
                  type="number"
                  min="1.5"
                  max="20"
                  step="0.5"
                  value={draftAlertParams.criticalFactorHigh}
                  onChange={(e) =>
                    setDraftAlertParams({ ...draftAlertParams, criticalFactorHigh: Number(e.target.value) || 3 })
                  }
                  className="mt-1.5 w-full px-3 py-1.5 rounded-lg border border-red-300 bg-white font-bold text-sm"
                />
                <p className="text-[11px] text-red-800 mt-1">Si capturan &ge;{draftAlertParams.criticalFactorHigh}× la dosis, sugiere corrección de unidad.</p>
              </div>

              <div className="p-3 rounded-xl bg-red-50/60 border border-red-200">
                <label className="block text-xs font-bold text-red-900">🔴 Alerta Roja Baja (factor ×)</label>
                <input
                  type="number"
                  min="0.01"
                  max="0.8"
                  step="0.05"
                  value={draftAlertParams.criticalFactorLow}
                  onChange={(e) =>
                    setDraftAlertParams({ ...draftAlertParams, criticalFactorLow: Number(e.target.value) || 0.25 })
                  }
                  className="mt-1.5 w-full px-3 py-1.5 rounded-lg border border-red-300 bg-white font-bold text-sm"
                />
                <p className="text-[11px] text-red-800 mt-1">Detecta sub-capturas (&le;{draftAlertParams.criticalFactorLow}× de lo esperado).</p>
              </div>

              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                <label className="block text-xs font-bold text-slate-800">🔴 Límite Cultivos por pz (×)</label>
                <input
                  type="number"
                  min="1.2"
                  max="10"
                  step="0.2"
                  value={draftAlertParams.cultivoMaxFactorHigh}
                  onChange={(e) =>
                    setDraftAlertParams({ ...draftAlertParams, cultivoMaxFactorHigh: Number(e.target.value) || 2 })
                  }
                  className="mt-1.5 w-full px-3 py-1.5 rounded-lg border border-slate-300 bg-white font-bold text-sm"
                />
                <p className="text-[11px] text-slate-600 mt-1">Tope crítico para cultivos capturados por pieza.</p>
              </div>
            </div>

            <div className="flex flex-wrap gap-4 pt-1">
              <label className="flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={draftAlertParams.yieldAlertEnabled}
                  onChange={(e) => setDraftAlertParams({ ...draftAlertParams, yieldAlertEnabled: e.target.checked })}
                  className="rounded text-emerald-600"
                />
                Alertar rendimiento fuera de rango (P15–P85)
              </label>
              <label className="flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={draftAlertParams.missingRequiredAlertEnabled}
                  onChange={(e) =>
                    setDraftAlertParams({ ...draftAlertParams, missingRequiredAlertEnabled: e.target.checked })
                  }
                  className="rounded text-emerald-600"
                />
                Alertar si falta un insumo obligatorio de la receta
              </label>
              <label className="flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={draftAlertParams.requireReasonOnCritical}
                  onChange={(e) =>
                    setDraftAlertParams({ ...draftAlertParams, requireReasonOnCritical: e.target.checked })
                  }
                  className="rounded text-emerald-600"
                />
                Exigir motivo escrito para guardar con Alerta Roja
              </label>
            </div>
          </div>

          {/* PANEL B: EDITOR DE RECETAS */}
          <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-5 space-y-4">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-slate-900">Editor de Recetas Estándar (por 100 L / 100 kg)</h2>
                <p className="text-xs text-slate-500">
                  Última actualización: {config?.updatedAt ? new Date(config.updatedAt).toLocaleString('es-MX') : 'Inicial'} ({config?.updatedBy || 'Sistema'})
                </p>
              </div>
              <select
                value={editorRecipeId}
                onChange={(e) => setEditorRecipeId(e.target.value)}
                className="px-3 py-2 rounded-xl border border-slate-300 bg-white text-sm font-bold text-slate-800"
              >
                {draftRecipes.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.lineaLabel} — {r.nombre}
                  </option>
                ))}
              </select>
            </div>

            {/* Metadata & yield params */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-slate-50 p-3.5 rounded-xl border border-slate-200">
              <div>
                <label className="block text-[11px] font-bold text-slate-600">Rendimiento estándar / 100</label>
                <input
                  type="number"
                  step="0.1"
                  value={editingRecipe.yieldPer100Base}
                  onChange={(e) =>
                    updateEditingRecipe((r) => ({ ...r, yieldPer100Base: Number(e.target.value) || 0 }))
                  }
                  className="mt-1 w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-sm font-bold"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-600">Rendimiento Mín (P15)</label>
                <input
                  type="number"
                  step="0.1"
                  value={editingRecipe.yieldMinPer100}
                  onChange={(e) =>
                    updateEditingRecipe((r) => ({ ...r, yieldMinPer100: Number(e.target.value) || 0 }))
                  }
                  className="mt-1 w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-sm font-bold"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-600">Rendimiento Máx (P85)</label>
                <input
                  type="number"
                  step="0.1"
                  value={editingRecipe.yieldMaxPer100}
                  onChange={(e) =>
                    updateEditingRecipe((r) => ({ ...r, yieldMaxPer100: Number(e.target.value) || 0 }))
                  }
                  className="mt-1 w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-sm font-bold"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-600">Lote sugerido ({editingRecipe.baseUnit})</label>
                <input
                  type="number"
                  step="1"
                  value={editingRecipe.defaultBatchSize}
                  onChange={(e) =>
                    updateEditingRecipe((r) => ({ ...r, defaultBatchSize: Number(e.target.value) || 100 }))
                  }
                  className="mt-1 w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-sm font-bold"
                />
              </div>
            </div>

            {/* Ingredientes de la receta */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <div className="text-xs font-bold uppercase tracking-wider text-slate-500">
                  Ingredientes por cada 100 {editingRecipe.baseUnit} de base
                </div>
                <button
                  type="button"
                  onClick={() =>
                    updateEditingRecipe((r) => ({
                      ...r,
                      ingredients: [
                        ...r.ingredients,
                        { name: '', per100Base: 0, unit: 'kg', required: true }
                      ]
                    }))
                  }
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200 hover:bg-emerald-100 text-xs font-semibold"
                >
                  <Plus className="w-3.5 h-3.5" /> Agregar Insumo
                </button>
              </div>

              <div className="overflow-x-auto border border-slate-200 rounded-xl">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                      <th className="text-left px-3 py-2 font-bold">Insumo</th>
                      <th className="text-right px-2 py-2 font-bold">Dosis / 100</th>
                      <th className="text-center px-2 py-2 font-bold">Unidad</th>
                      <th className="text-right px-2 py-2 font-bold">Mín / 100</th>
                      <th className="text-right px-2 py-2 font-bold">Máx / 100</th>
                      <th className="text-center px-2 py-2 font-bold">Oblig.</th>
                      <th className="px-2 py-2"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {editingRecipe.ingredients.map((ing: RecipeIngredientSpec, idx: number) => (
                      <tr key={idx}>
                        <td className="px-3 py-2">
                          <input
                            type="text"
                            value={ing.name}
                            onChange={(e) =>
                              updateEditingRecipe((r) => {
                                const next = [...r.ingredients];
                                next[idx] = { ...next[idx], name: e.target.value };
                                return { ...r, ingredients: next };
                              })
                            }
                            placeholder="Nombre del insumo..."
                            className="w-full px-2 py-1 rounded border border-slate-300 font-semibold"
                          />
                        </td>
                        <td className="px-2 py-2">
                          <input
                            type="number"
                            step="any"
                            value={ing.per100Base}
                            onChange={(e) =>
                              updateEditingRecipe((r) => {
                                const next = [...r.ingredients];
                                next[idx] = { ...next[idx], per100Base: Number(e.target.value) || 0 };
                                return { ...r, ingredients: next };
                              })
                            }
                            className="w-24 px-2 py-1 rounded border border-slate-300 text-right font-mono font-bold"
                          />
                        </td>
                        <td className="px-2 py-2 text-center">
                          <select
                            value={ing.unit}
                            onChange={(e) =>
                              updateEditingRecipe((r) => {
                                const next = [...r.ingredients];
                                next[idx] = { ...next[idx], unit: e.target.value as RecipeUnit };
                                return { ...r, ingredients: next };
                              })
                            }
                            className="px-2 py-1 rounded border border-slate-300 bg-white font-semibold"
                          >
                            <option value="kg">kg</option>
                            <option value="lt">lt</option>
                            <option value="pz">pz</option>
                          </select>
                        </td>
                        <td className="px-2 py-2">
                          <input
                            type="number"
                            step="any"
                            placeholder="auto"
                            value={ing.minPer100 ?? ''}
                            onChange={(e) =>
                              updateEditingRecipe((r) => {
                                const next = [...r.ingredients];
                                next[idx] = {
                                  ...next[idx],
                                  minPer100: e.target.value === '' ? undefined : Number(e.target.value)
                                };
                                return { ...r, ingredients: next };
                              })
                            }
                            className="w-20 px-2 py-1 rounded border border-slate-200 text-right font-mono"
                          />
                        </td>
                        <td className="px-2 py-2">
                          <input
                            type="number"
                            step="any"
                            placeholder="auto"
                            value={ing.maxPer100 ?? ''}
                            onChange={(e) =>
                              updateEditingRecipe((r) => {
                                const next = [...r.ingredients];
                                next[idx] = {
                                  ...next[idx],
                                  maxPer100: e.target.value === '' ? undefined : Number(e.target.value)
                                };
                                return { ...r, ingredients: next };
                              })
                            }
                            className="w-20 px-2 py-1 rounded border border-slate-200 text-right font-mono"
                          />
                        </td>
                        <td className="px-2 py-2 text-center">
                          <input
                            type="checkbox"
                            checked={ing.required}
                            onChange={(e) =>
                              updateEditingRecipe((r) => {
                                const next = [...r.ingredients];
                                next[idx] = { ...next[idx], required: e.target.checked };
                                return { ...r, ingredients: next };
                              })
                            }
                            className="rounded text-emerald-600"
                          />
                        </td>
                        <td className="px-2 py-2 text-right">
                          <button
                            type="button"
                            onClick={() =>
                              updateEditingRecipe((r) => ({
                                ...r,
                                ingredients: r.ingredients.filter((_, i) => i !== idx)
                              }))
                            }
                            className="p-1 text-red-500 hover:bg-red-50 rounded"
                            title="Quitar insumo"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="flex justify-end pt-2">
              <button
                onClick={handleSaveConfig}
                disabled={saving}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-sm font-semibold shadow-sm transition"
              >
                <Save className="w-4 h-4" />
                {saving ? 'Guardando...' : 'Guardar Cambios'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
