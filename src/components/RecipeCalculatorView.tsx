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
  ExternalLink,
  Layers,
  Package,
  X
} from 'lucide-react';
import {
  RecipesConfigFile,
  RecipeDefinition,
  RecipeIngredientSpec,
  RecipeUnit,
  AlertParams,
  calculateRecipe,
  formatScaleDisplay,
  lookupUnitCost,
  normalizeName,
  roundQty
} from '../lib/recipeEngine';

export interface CalculatorPrefillPayload {
  recipeId: string;
  recipeName: string;
  familyId: RecipeDefinition['familyId'];
  baseAmount: number;
  baseUnit: 'lt' | 'kg';
  expectedOutput: number;
  customCremaNaturalPct?: number;
  extraNotes?: string;
  ingredients: { nombre: string; cantidad: string; unit: RecipeUnit }[];
}

interface ExtraIngredientEntry {
  id: string;
  name: string;
  quantity: number;
  unit: RecipeUnit;
  reasonPreset: string;
  reasonDetail: string;
  fatSwapMode?: 'none' | '100' | '80'; // Only applicable when adding Mantequilla to Mozzarella/Pizzero
}

interface SelectedBatchPlan {
  recipeId: string;
  mode: 'by_base' | 'by_target_output';
  amountInput: string;
  customCremaNaturalPct: number;
  marginPct: string;
  extras: ExtraIngredientEntry[];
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

const JUSTIFICATION_PRESETS = [
  'Aprovechamiento de excedente / evitar merma',
  'Requerimiento específico de cliente (pedido especial)',
  'Ajuste técnico por calidad de leche (acidez / sólidos)',
  'Saborización / variante de producto',
  'Otro (especificar)'
];

function getPresetsForRecipe(recipe: RecipeDefinition): number[] {
  if (recipe.familyId === 'crema') return [85, 170, 255, 340, 510];
  if (recipe.familyId === 'mantequilla') return [150, 200, 300, 500];
  if (recipe.id === 'mozzarella' || recipe.id === 'pizzero' || recipe.id === 'descremado') {
    return [1000, 2000, 3000, 4000, 5000];
  }
  return [100, 200, 300, 500, 1000];
}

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

  // Multi-product planner state (strictly single-category / single-process at a time)
  const [filterLine, setFilterLine] = useState<RecipeDefinition['familyId']>('calientes');
  const [availableWholeMilkL, setAvailableWholeMilkL] = useState<string>('');
  const [selectedPlans, setSelectedPlans] = useState<SelectedBatchPlan[]>([
    {
      recipeId: 'cheddar',
      mode: 'by_base',
      amountInput: '500',
      customCremaNaturalPct: 70,
      marginPct: '25',
      extras: []
    }
  ]);

  // Inline "Agregar ingrediente extra" form state (per recipeId)
  const [addingExtraFor, setAddingExtraFor] = useState<string | null>(null);
  const [extraForm, setExtraForm] = useState<{
    name: string;
    quantity: string;
    unit: RecipeUnit;
    reasonPreset: string;
    reasonDetail: string;
    fatSwapMode: 'none' | '100' | '80';
  }>({
    name: '',
    quantity: '',
    unit: 'kg',
    reasonPreset: JUSTIFICATION_PRESETS[0],
    reasonDetail: '',
    fatSwapMode: '100'
  });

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

  const catalogIngredientNames = useMemo(() => {
    const names = new Set<string>(Object.keys(costMap));
    [
      'Mantequilla (ingrediente)',
      'Leche en Polvo',
      'Pasta',
      'Sal Refinada',
      'Color',
      'Jalapeño',
      'Habanero',
      'Chipotle',
      'Jamón',
      'Nitrato',
      'Nissin',
      'Especies Finas Hierbas',
      'Mermelada Fresa',
      'Mermelada durazno',
      'Mermelada Mango',
      'Mermelada Zarzamora'
    ].forEach((n) => names.add(n));
    return Array.from(names)
      .filter((n) => !/^etiqueta|^bolsa|^tapa|^vaso|^cubeta/i.test(n))
      .sort((a, b) => a.localeCompare(b));
  }, [costMap]);

  const recipesById = useMemo(() => {
    const m: Record<string, RecipeDefinition> = {};
    (config?.recipes || []).forEach((r) => {
      m[r.id] = r;
    });
    return m;
  }, [config]);

  const visibleRecipes = useMemo(() => {
    if (!config) return [];
    return config.recipes.filter((r) => r.familyId === filterLine);
  }, [config, filterLine]);

  // Al cambiar de categoría/proceso, limpiar todas las selecciones de otras categorías
  const handleSelectCategory = (catId: RecipeDefinition['familyId']) => {
    if (catId === filterLine) return;
    setFilterLine(catId);
    setAddingExtraFor(null);
    setAvailableWholeMilkL('');
    const list = (config?.recipes || []).filter((r) => r.familyId === catId);
    if (list.length > 0) {
      const first = list[0];
      setSelectedPlans([
        {
          recipeId: first.id,
          mode: 'by_base',
          amountInput: String(first.defaultBatchSize || 100),
          customCremaNaturalPct: first.defaultCremaNaturalPct ?? 70,
          marginPct: '25',
          extras: []
        }
      ]);
    } else {
      setSelectedPlans([]);
    }
  };

  const toggleProductInPlan = (recipe: RecipeDefinition) => {
    if (recipe.familyId !== filterLine) return;
    setSelectedPlans((prev) => {
      // Garantizar que solo existan selecciones de la categoría activa
      const sameCategory = prev.filter((p) => recipesById[p.recipeId]?.familyId === filterLine);
      const exists = sameCategory.some((p) => p.recipeId === recipe.id);
      if (exists) {
        if (sameCategory.length === 1) return sameCategory; // Mantener al menos 1 seleccionado
        return sameCategory.filter((p) => p.recipeId !== recipe.id);
      }
      return [
        ...sameCategory,
        {
          recipeId: recipe.id,
          mode: 'by_base',
          amountInput: String(recipe.defaultBatchSize || 100),
          customCremaNaturalPct: recipe.defaultCremaNaturalPct ?? 70,
          marginPct: '25',
          extras: []
        }
      ];
    });
  };

  const updatePlan = (recipeId: string, patch: Partial<SelectedBatchPlan>) => {
    setSelectedPlans((prev) => prev.map((p) => (p.recipeId === recipeId ? { ...p, ...patch } : p)));
  };

  const removePlan = (recipeId: string) => {
    setSelectedPlans((prev) => (prev.length > 1 ? prev.filter((p) => p.recipeId !== recipeId) : prev));
  };

  const openAddExtra = (recipeId: string) => {
    setAddingExtraFor(recipeId);
    setExtraForm({
      name: '',
      quantity: '',
      unit: 'kg',
      reasonPreset: JUSTIFICATION_PRESETS[0],
      reasonDetail: '',
      fatSwapMode: '100'
    });
  };

  const confirmAddExtra = (recipe: RecipeDefinition) => {
    const qty = Number(extraForm.quantity);
    if (!extraForm.name.trim() || !Number.isFinite(qty) || qty <= 0) {
      setError('Selecciona un insumo e indica una cantidad mayor a 0.');
      return;
    }
    if (extraForm.reasonPreset === 'Otro (especificar)' && !extraForm.reasonDetail.trim()) {
      setError('Escribe la justificación para agregar este ingrediente extra.');
      return;
    }
    setError(null);
    const isButterSwapCandidate =
      recipe.supportsMantequillaExcedente && normalizeName(extraForm.name).includes('mantequilla');
    const newEntry: ExtraIngredientEntry = {
      id: `ext_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: extraForm.name.trim(),
      quantity: qty,
      unit: extraForm.unit,
      reasonPreset: extraForm.reasonPreset,
      reasonDetail: extraForm.reasonDetail.trim(),
      fatSwapMode: isButterSwapCandidate ? extraForm.fatSwapMode : 'none'
    };
    setSelectedPlans((prev) =>
      prev.map((p) => (p.recipeId === recipe.id ? { ...p, extras: [...p.extras, newEntry] } : p))
    );
    setAddingExtraFor(null);
  };

  const removeExtra = (recipeId: string, extraId: string) => {
    setSelectedPlans((prev) =>
      prev.map((p) =>
        p.recipeId === recipeId ? { ...p, extras: p.extras.filter((e) => e.id !== extraId) } : p
      )
    );
  };

  // Compute detailed results for EVERY selected product (base recipe + justified extras)
  const computedPlans = useMemo(() => {
    return selectedPlans
      .map((plan) => {
        const recipe = recipesById[plan.recipeId];
        if (!recipe) return null;

        // Check if any Mantequilla extra requests fat swap against Grasa vegetal
        let butterSwapReductionKg = 0;
        for (const ext of plan.extras) {
          if (recipe.supportsMantequillaExcedente && normalizeName(ext.name).includes('mantequilla')) {
            if (ext.fatSwapMode === '100') butterSwapReductionKg += ext.quantity;
            else if (ext.fatSwapMode === '80') butterSwapReductionKg += roundQty(ext.quantity * 0.8, 'kg');
          }
        }

        // Base calculation (clean standard formula, NO special switches)
        const baseRes = calculateRecipe(
          recipe,
          {
            mode: plan.mode,
            amount: Number(plan.amountInput) || 0,
            includeLechePolvo: false,
            mantequillaExcedenteKg: 0,
            pastaReprocesoKg: 0,
            customCremaNaturalPct: plan.customCremaNaturalPct,
            mantequillaConSal: false,
            mantequillaConColor: false,
            marginPct: recipe.supportsCustomCreamRatio ? Number(plan.marginPct) || 0 : undefined
          },
          costMap
        );

        // Apply optional Grasa vegetal reduction if user chose swap on Mantequilla extra
        const mergedItems = baseRes.items.map((it) => {
          const copy = { ...it, isExtra: false as boolean, extraId: undefined as string | undefined, justification: '' };
          if (recipe.salPctOfCurd && normalizeName(it.name).includes('sal refinada')) {
            copy.note = `Ref. piso: ${recipe.salPctOfCurd}% sobre peso real de cuajada`;
          }
          if (butterSwapReductionKg > 0 && normalizeName(it.name) === normalizeName('Grasa vegetal')) {
            const orig = it.quantity;
            const adj = roundQty(Math.max(0, orig - butterSwapReductionKg), 'kg');
            copy.quantity = adj;
            copy.scaleDisplay = formatScaleDisplay(adj, 'kg');
            copy.estimatedCost = Math.round(adj * it.unitCost * 100) / 100;
            copy.isAdjusted = true;
            copy.note = `Descuento automático (-${roundQty(butterSwapReductionKg, 'kg')} kg de ${orig} kg base por Mantequilla excedente)`;
          }
          return copy;
        });

        // Append all justified extra ingredients
        let extraOutputBonus = 0;
        const warnings = [...baseRes.warnings];
        for (const ext of plan.extras) {
          const uc = lookupUnitCost(ext.name, costMap);
          const estCost = Math.round(ext.quantity * uc * 100) / 100;
          const justText = ext.reasonDetail
            ? `${ext.reasonPreset}: ${ext.reasonDetail}`
            : ext.reasonPreset;
          if (normalizeName(ext.name) === 'pasta') {
            extraOutputBonus += ext.quantity;
          }
          mergedItems.push({
            name: ext.name,
            quantity: ext.quantity,
            unit: ext.unit,
            scaleDisplay: formatScaleDisplay(ext.quantity, ext.unit),
            required: false,
            unitCost: uc,
            estimatedCost: estCost,
            isAdjusted: true,
            isExtra: true,
            extraId: ext.id,
            justification: justText,
            note: `EXTRA · ${justText}`
          });
        }

        const expectedOutput = Math.round((baseRes.expectedOutput + extraOutputBonus) * 100) / 100;
        const outputMin = Math.round((baseRes.outputMin + extraOutputBonus) * 100) / 100;
        const outputMax = Math.round((baseRes.outputMax + extraOutputBonus) * 100) / 100;
        const totalEstimatedCost = Math.round(mergedItems.reduce((s, it) => s + it.estimatedCost, 0) * 100) / 100;
        const estimatedCostPerUnit =
          expectedOutput > 0 ? Math.round((totalEstimatedCost / expectedOutput) * 100) / 100 : 0;
        const margin = recipe.supportsCustomCreamRatio ? Number(plan.marginPct) || 0 : 0;
        const suggestedSalePricePerUnit =
          margin > 0 && estimatedCostPerUnit > 0
            ? Math.round(estimatedCostPerUnit * (1 + margin / 100) * 100) / 100
            : undefined;

        return {
          plan,
          recipe,
          result: {
            ...baseRes,
            expectedOutput,
            outputMin,
            outputMax,
            items: mergedItems,
            totalEstimatedCost,
            estimatedCostPerUnit,
            suggestedSalePricePerUnit,
            warnings
          }
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);
  }, [selectedPlans, recipesById, costMap]);

  // Consolidated Warehouse Requisition (when 2+ products selected)
  const consolidatedWarehouse = useMemo(() => {
    const map = new Map<
      string,
      { name: string; unit: RecipeUnit; totalQty: number; totalCost: number; usedIn: string[]; hasExtras: boolean }
    >();
    let grandTotalCost = 0;

    for (const entry of computedPlans) {
      for (const it of entry.result.items) {
        if (it.quantity <= 0) continue;
        const key = `${normalizeName(it.name)}|${it.unit}`;
        if (!map.has(key)) {
          map.set(key, {
            name: it.name,
            unit: it.unit,
            totalQty: 0,
            totalCost: 0,
            usedIn: [],
            hasExtras: false
          });
        }
        const cur = map.get(key)!;
        cur.totalQty += it.quantity;
        cur.totalCost += it.estimatedCost;
        if (!cur.usedIn.includes(entry.recipe.nombre)) cur.usedIn.push(entry.recipe.nombre);
        if (it.isExtra) cur.hasExtras = true;
        grandTotalCost += it.estimatedCost;
      }
    }

    const items = Array.from(map.values()).map((it) => {
      const q = roundQty(it.totalQty, it.unit);
      return {
        ...it,
        totalQty: q,
        practicalPieces: it.unit === 'pz' ? Math.ceil(q) : undefined,
        scaleDisplay: formatScaleDisplay(q, it.unit),
        totalCost: Math.round(it.totalCost * 100) / 100
      };
    });

    return { items, grandTotalCost: Math.round(grandTotalCost * 100) / 100 };
  }, [computedPlans]);

  // Mass Balance for the active category (Leche for cheeses/yogurt/jocoque/descremado, Crema natural for crema/mantequilla)
  const isCreamBaseCategory = filterLine === 'crema' || filterLine === 'mantequilla';
  const massBalance = useMemo(() => {
    let assignedBase = 0;
    let skimMilkGeneratedL = 0;
    let creamGeneratedKg = 0;

    for (const entry of computedPlans) {
      const { recipe, result } = entry;
      if (recipe.id === 'descremado') {
        assignedBase += result.baseAmount;
        creamGeneratedKg += result.expectedOutput;
        skimMilkGeneratedL += Math.round(result.baseAmount * 0.945 * 10) / 10;
      } else if (recipe.familyId === 'crema') {
        const cnItem = result.items.find((i) => normalizeName(i.name) === 'crema natural');
        assignedBase += cnItem ? cnItem.quantity : 0;
      } else {
        assignedBase += result.baseAmount;
      }
    }

    const avail = Number(availableWholeMilkL) || 0;
    const unit = isCreamBaseCategory ? 'kg' : 'L';
    return {
      availWhole: avail,
      unit,
      label: isCreamBaseCategory ? 'Crema natural disponible' : 'Leche disponible',
      wholeMilkUsedL: Math.round(assignedBase * 10) / 10,
      wholeMilkRemainingL: avail > 0 ? Math.round((avail - assignedBase) * 10) / 10 : 0,
      hasDescremado: filterLine === 'descremado' && (skimMilkGeneratedL > 0 || creamGeneratedKg > 0),
      skimMilkGeneratedL: Math.round(skimMilkGeneratedL * 10) / 10,
      creamGeneratedKg: Math.round(creamGeneratedKg * 10) / 10
    };
  }, [computedPlans, availableWholeMilkL, filterLine, isCreamBaseCategory]);

  // ============================================================================
  // INSTITUTIONAL PRINT (1 PAGE PER PRODUCT + CONSOLIDATED REQUISITION IF 2+)
  // ============================================================================
  const printInstitutionalPages = (entriesToPrint: typeof computedPlans, includeConsolidated: boolean) => {
    if (!entriesToPrint.length) return;
    const win = window.open('', '_blank', 'width=920,height=1050');
    if (!win) return;

    const esc = (s: any) =>
      String(s ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');

    const logoUrl = `${window.location.origin}/logo-trujillos.png`;
    const todayFormatted = new Date().toLocaleDateString('es-MX', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric'
    });

    const pagesHtml: string[] = [];

    // Optional Page 1: Consolidated Warehouse Requisition (when printing 2+ products)
    if (includeConsolidated && entriesToPrint.length > 1) {
      const consRows = consolidatedWarehouse.items
        .map(
          (it) => `
          <tr>
            <td class="label-cell">${esc(it.name)}${it.hasExtras ? ' <span class="opt-tag">INCL. EXTRA</span>' : ''}</td>
            <td style="font-size:6.8pt;color:var(--lt-muted);">${esc(it.usedIn.join(', '))}</td>
            <td class="text-right mono-val">${esc(it.totalQty)} <span class="unit">${esc(it.unit)}</span></td>
            <td class="text-right scale-val">${esc(it.scaleDisplay)}${it.practicalPieces ? ` <div class="ing-note">Sug. bodega: ${it.practicalPieces} pz entera(s)</div>` : ''}</td>
            <td class="input-cell"></td>
            <td class="input-cell"></td>
          </tr>`
        )
        .join('');

      const productsSummary = entriesToPrint
        .map((e) => `${e.recipe.nombre} (${e.result.baseAmount} ${e.result.baseUnit} → ~${e.result.expectedOutput} ${e.result.outputUnit})`)
        .join(' · ');

      pagesHtml.push(`
        <div class="page-carta">
          <div>
            <header class="doc-header">
              <div class="doc-header__logo"><img class="lt-logo" src="${logoUrl}" alt="Lácteos Trujillos" /></div>
              <div class="doc-header__title">
                <div class="doc-header__kicker">Control de Producción · Almacén de Insumos y Trazabilidad</div>
                <div class="doc-header__main">Requisición Consolidada de Insumos del Turno</div>
                <div class="doc-header__sub">${entriesToPrint.length} Productos Programados</div>
              </div>
              <div class="doc-header__meta">
                <div class="meta-row"><span class="meta-label">Código:</span><span class="meta-val">LT-PRO-REQ</span></div>
                <div class="meta-row"><span class="meta-label">Versión:</span><span class="meta-val">02 · 2026</span></div>
                <div class="meta-row"><span class="meta-label">Formato:</span><span class="meta-val">Carta</span></div>
                <div class="meta-row"><span class="meta-label">Folio:</span><span class="meta-val folio-val">N.º _______</span></div>
              </div>
            </header>

            <div class="meta-strip" style="grid-template-columns: 0.9fr 0.7fr 1.2fr 1fr;">
              <div class="meta-strip__cell"><span class="meta-strip__label">Fecha:</span><span class="meta-strip__val">${esc(todayFormatted)}</span></div>
              <div class="meta-strip__cell"><span class="meta-strip__label">Turno:</span><span class="meta-strip__line"></span></div>
              <div class="meta-strip__cell"><span class="meta-strip__label">Solicitó:</span><span class="meta-strip__line"></span></div>
              <div class="meta-strip__cell"><span class="meta-strip__label">Surtió Bodega:</span><span class="meta-strip__line"></span></div>
            </div>

            <div class="check-strip">
              <div class="check-group">
                <span class="check-group__title">Productos incluidos:</span>
                <span style="font-weight:600;color:var(--lt-text);font-size:7pt;">${esc(productsSummary)}</span>
              </div>
            </div>

            <div class="form-block">
              <div class="section-bar">
                <span>Resumen Total de Insumos a Surtir de Almacén (Suma del Turno)</span>
                <span class="section-bar__hint">Surtir en bodega y anotar Lote de Origen entregado para trazabilidad</span>
              </div>
              <table class="lt-table">
                <colgroup>
                  <col style="width:24%"/><col style="width:22%"/><col style="width:12%"/><col style="width:16%"/><col style="width:16%"/><col style="width:10%"/>
                </colgroup>
                <thead>
                  <tr>
                    <th class="text-left">Insumo / Ingrediente</th>
                    <th class="text-left">Productos que lo usan</th>
                    <th>Total Sistema</th>
                    <th>Total Báscula</th>
                    <th>Lote Origen <span class="req-tag">(OBLIG.)</span></th>
                    <th>Surtido ✓</th>
                  </tr>
                </thead>
                <tbody>${consRows}</tbody>
              </table>
            </div>
          </div>

          <div>
            <div class="signatures">
              <div class="sig-box"><div class="sig-line">Solicitó · Producción</div><div class="sig-sub">Nombre y firma</div></div>
              <div class="sig-box"><div class="sig-line">Surtió · Almacén Insumos</div><div class="sig-sub">Nombre y firma</div></div>
              <div class="sig-box"><div class="sig-line">Autorizó · Supervisión</div><div class="sig-sub">Nombre y firma</div></div>
            </div>
            <div class="doc-footer">
              <span>Lácteos Trujillos · Requisición Consolidada de Producción · Trazabilidad Obligatoria</span>
              <span>LT-PRO-REQ · Rev. 02 · Pág. 1 de ${entriesToPrint.length + 1}</span>
            </div>
          </div>
        </div>
      `);
    }

    // Individual Institutional Hoja de Tina per product
    entriesToPrint.forEach((entry, idx) => {
      const { recipe, plan, result } = entry;
      const docCode = recipe.formatoCodigo || 'LT-PRO-00';
      const isDense = result.items.length >= 10;
      const pageNum = includeConsolidated && entriesToPrint.length > 1 ? idx + 2 : idx + 1;
      const totalPages = includeConsolidated && entriesToPrint.length > 1 ? entriesToPrint.length + 1 : entriesToPrint.length;

      const pills: string[] = [`Receta Estándar v${config?.version || 1}`];
      if (recipe.supportsCustomCreamRatio) {
        pills.push(`Proporción pedido: ${plan.customCremaNaturalPct}% Crema Nat. / ${100 - plan.customCremaNaturalPct}% Sabino`);
      }
      if (plan.extras.length > 0) {
        pills.push(`${plan.extras.length} ajuste(s) justificado(s)`);
      }

      const rowsHtml = result.items
        .map(
          (it) => `
          <tr>
            <td class="label-cell">
              ${esc(it.name)}
              ${it.isExtra ? '<span class="extra-tag">EXTRA</span>' : !it.required ? '<span class="opt-tag">OPC.</span>' : ''}
              ${it.note ? `<div class="ing-note">${esc(it.note)}</div>` : ''}
            </td>
            <td class="text-right mono-val">${esc(it.quantity)} <span class="unit">${esc(it.unit)}</span></td>
            <td class="text-right scale-val">${esc(it.scaleDisplay)}</td>
            <td class="input-cell"></td>
            <td class="input-cell"></td>
            <td class="input-cell"></td>
          </tr>`
        )
        .join('');

      const extraBlankRows = [1, 2]
        .map(
          () => `
          <tr>
            <td class="label-cell" style="color:var(--lt-muted);font-weight:500;">Otro insumo / ajuste:</td>
            <td class="input-cell"></td>
            <td class="input-cell"></td>
            <td class="input-cell"></td>
            <td class="input-cell"></td>
            <td class="input-cell"></td>
          </tr>`
        )
        .join('');

      const justificationsBlock =
        plan.extras.length > 0
          ? `<div class="just-box">
               <div class="just-box__title">Justificaciones de Ingredientes Extra / Ajustes Autorizados en Este Lote:</div>
               ${plan.extras
                 .map(
                   (e) =>
                     `<div>• <strong>${esc(e.name)} (${esc(e.quantity)} ${esc(e.unit)}):</strong> ${esc(
                       e.reasonDetail ? `${e.reasonPreset} — ${e.reasonDetail}` : e.reasonPreset
                     )}</div>`
                 )
                 .join('')}
             </div>`
          : '';

      pagesHtml.push(`
        <div class="page-carta ${isDense ? 'dense' : ''}">
          <div>
            <header class="doc-header">
              <div class="doc-header__logo"><img class="lt-logo" src="${logoUrl}" alt="Lácteos Trujillos" /></div>
              <div class="doc-header__title">
                <div class="doc-header__kicker">Control de Producción · Trazabilidad Obligatoria de Lote Origen</div>
                <div class="doc-header__main">Hoja de Pesado y Dosificación en Tina</div>
                <div class="doc-header__sub">${esc(recipe.lineaLabel)} · ${esc(recipe.nombre)}</div>
              </div>
              <div class="doc-header__meta">
                <div class="meta-row"><span class="meta-label">Código:</span><span class="meta-val">${esc(docCode)}</span></div>
                <div class="meta-row"><span class="meta-label">Versión:</span><span class="meta-val">02 · 2026</span></div>
                <div class="meta-row"><span class="meta-label">Formato:</span><span class="meta-val">Carta</span></div>
                <div class="meta-row"><span class="meta-label">Folio:</span><span class="meta-val folio-val">N.º _______</span></div>
              </div>
            </header>

            <div class="meta-strip" style="grid-template-columns: 0.95fr 0.7fr 1.25fr 0.85fr;">
              <div class="meta-strip__cell"><span class="meta-strip__label">Fecha:</span><span class="meta-strip__val">${esc(todayFormatted)}</span></div>
              <div class="meta-strip__cell"><span class="meta-strip__label">Turno:</span><span class="meta-strip__line"></span></div>
              <div class="meta-strip__cell"><span class="meta-strip__label">Operador:</span><span class="meta-strip__line"></span></div>
              <div class="meta-strip__cell"><span class="meta-strip__label">Tina N.º:</span><span class="meta-strip__line"></span></div>
            </div>

            <div class="meta-strip meta-strip--trace" style="grid-template-columns: 1fr 1fr;">
              <div class="meta-strip__cell"><span class="meta-strip__label">Lote Padre (Leche / Termo / Crema) (*):</span><span class="meta-strip__line"></span></div>
              <div class="meta-strip__cell"><span class="meta-strip__label">Lote Hijo (Producción Asignado):</span><span class="meta-strip__line"></span></div>
            </div>

            <div class="check-strip">
              <div class="check-group">
                <span class="check-group__title">Origen Base:</span>
                <span class="cb-item"><span class="cb-box"></span>Rancho / Pipa hoy</span>
                <span class="cb-item"><span class="cb-box"></span>Termo (día ant.)</span>
                <span class="cb-item"><span class="cb-box"></span>Descremado (LT-PRO-01)</span>
              </div>
              <div class="check-group">${pills.map((b) => `<span class="opt-pill">${esc(b)}</span>`).join('')}</div>
            </div>

            <div class="form-block">
              <div class="section-bar">
                <span>1. Parámetros de Tina, Control de Proceso y Rendimiento Esperado</span>
                <span class="section-bar__hint">Valores calculados · Completar datos reales al cierre</span>
              </div>
              <table class="lt-table">
                <colgroup><col style="width:21%"/><col style="width:12.3%"/><col style="width:21%"/><col style="width:12.3%"/><col style="width:21%"/><col style="width:12.4%"/></colgroup>
                <tbody>
                  <tr>
                    <td class="label-cell">Materia Prima Base</td>
                    <td class="prefill-cell">${esc(result.baseAmount.toLocaleString('es-MX'))} ${esc(result.baseUnit)}</td>
                    <td class="label-cell">Rendimiento Esperado</td>
                    <td class="prefill-cell">${esc(result.expectedOutput.toLocaleString('es-MX'))} ${esc(result.outputUnit)}</td>
                    <td class="label-cell">Rango Normal (P15–P85)</td>
                    <td class="prefill-cell">${esc(result.outputMin)}–${esc(result.outputMax)} ${esc(result.outputUnit)}</td>
                  </tr>
                  <tr>
                    <td class="label-cell">Hora inicio <span class="unit">(hh:mm)</span></td><td class="input-cell"></td>
                    <td class="label-cell">Hora fin proceso <span class="unit">(hh:mm)</span></td><td class="input-cell"></td>
                    <td class="label-cell">Temp. proceso <span class="unit">(°C)</span></td><td class="input-cell"></td>
                  </tr>
                  <tr>
                    <td class="label-cell">pH / Acidez final</td><td class="input-cell"></td>
                    <td class="label-cell">Obtenido Real <span class="unit">(${esc(result.outputUnit)})</span></td><td class="input-cell"></td>
                    <td class="label-cell">Suero / Merma <span class="unit">(L / kg)</span></td><td class="input-cell"></td>
                  </tr>
                </tbody>
              </table>
            </div>

            <div class="form-block">
              <div class="section-bar">
                <span>2. Dosificación de Insumos y Trazabilidad Obligatoria por Lote de Origen</span>
                <span class="section-bar__hint">Verificar unidad en báscula (g / mL / pz) · Registrar Lote de Origen en cada insumo</span>
              </div>
              <table class="lt-table">
                <colgroup>
                  <col style="width:28%"/><col style="width:13%"/><col style="width:15%"/><col style="width:18%"/><col style="width:14%"/><col style="width:12%"/>
                </colgroup>
                <thead>
                  <tr>
                    <th class="text-left">Insumo / Ingrediente</th>
                    <th>Captura Sistema</th>
                    <th>Pesar en Báscula</th>
                    <th>Lote Origen <span class="req-tag">(OBLIG.)</span></th>
                    <th>Proveedor</th>
                    <th>Peso Real</th>
                  </tr>
                </thead>
                <tbody>
                  ${rowsHtml}
                  ${extraBlankRows}
                </tbody>
              </table>
            </div>

            ${justificationsBlock}

            <div class="obs-box">
              <div class="obs-box__label">Observaciones / Control de Acidez, Salado, Textura o Desviaciones:</div>
              <div class="obs-line"></div>
              <div class="obs-line"></div>
            </div>
          </div>

          <div>
            <div class="signatures">
              <div class="sig-box"><div class="sig-line">Elaboró · Operador de Línea</div><div class="sig-sub">Nombre y firma</div></div>
              <div class="sig-box"><div class="sig-line">Recibió · Cámara / Empaque</div><div class="sig-sub">Nombre y firma</div></div>
              <div class="sig-box"><div class="sig-line">Revisó · Supervisor / Calidad</div><div class="sig-sub">Nombre y firma</div></div>
            </div>
            <div class="doc-footer">
              <span>Lácteos Trujillos · ${esc(recipe.lineaLabel)} (${esc(recipe.nombre)}) · Trazabilidad Obligatoria</span>
              <span>${esc(docCode)} · Rev. 02 · Pág. ${pageNum} de ${totalPages}</span>
            </div>
          </div>
        </div>
      `);
    });

    win.document.write(`<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8" />
  <title>Hojas de Tina Institucionales — Lácteos Trujillos</title>
  <style>
    :root {
      --lt-primary: #1B4332;
      --lt-secondary: #3A6B35;
      --lt-tint: #EBF1EC;
      --lt-tint-alt: #F7FAF7;
      --lt-tint-warm: #F5F3EA;
      --lt-border-strong: #1B4332;
      --lt-border: #9BB0A0;
      --lt-border-light: #CBD6CE;
      --lt-text: #18221C;
      --lt-muted: #516357;
      --lt-white: #FFFFFF;
    }
    @page { size: letter portrait; margin: 0; }
    * { box-sizing: border-box; margin: 0; padding: 0; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
    html, body {
      background: #e2e8f0;
      color: var(--lt-text);
      font-family: 'Segoe UI', Calibri, 'Helvetica Neue', Arial, sans-serif;
      font-size: 8.6pt;
      line-height: 1.24;
      font-variant-numeric: tabular-nums;
    }
    .toolbar { max-width: 8.5in; margin: 12px auto 0 auto; display: flex; justify-content: flex-end; gap: 8px; }
    .toolbar button { background: var(--lt-primary); color: #fff; border: none; padding: 7px 14px; border-radius: 6px; font-size: 12px; font-weight: 700; cursor: pointer; }
    .toolbar button.sec { background: #475569; }
    .page-carta {
      width: 8.5in;
      min-height: 11in;
      margin: 10px auto 20px auto;
      background: var(--lt-white);
      padding: 0.45in 0.42in 0.30in 0.42in;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      box-shadow: 0 8px 24px rgba(15, 23, 42, 0.14);
      page-break-after: always;
    }
    .page-carta:last-child { page-break-after: auto; }
    @media print {
      html, body { background: var(--lt-white); }
      .toolbar { display: none !important; }
      .page-carta { margin: 0; box-shadow: none; height: 11in; overflow: hidden; }
    }
    .doc-header { display: grid; grid-template-columns: 1.65in 1fr 1.65in; border: 1.2px solid var(--lt-border-strong); border-top: 3.5px solid var(--lt-primary); margin-bottom: 5px; background: var(--lt-white); }
    .doc-header__logo { display: flex; align-items: center; justify-content: center; padding: 4px 8px; border-right: 1px solid var(--lt-border-strong); }
    .doc-header__logo img { max-width: 100%; max-height: 54px; object-fit: contain; }
    .doc-header__title { display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center; padding: 4px 10px; border-right: 1px solid var(--lt-border-strong); }
    .doc-header__kicker { font-size: 6.3pt; font-weight: 700; letter-spacing: 0.09em; text-transform: uppercase; color: var(--lt-secondary); margin-bottom: 2px; }
    .doc-header__main { font-size: 10.6pt; font-weight: 800; letter-spacing: 0.03em; text-transform: uppercase; color: var(--lt-primary); line-height: 1.12; }
    .doc-header__sub { font-size: 8.4pt; font-weight: 700; text-transform: uppercase; color: var(--lt-text); margin-top: 2px; letter-spacing: 0.03em; }
    .doc-header__meta { display: flex; flex-direction: column; justify-content: center; font-size: 7pt; }
    .meta-row { display: grid; grid-template-columns: 54px 1fr; border-bottom: 0.6px solid var(--lt-border-light); padding: 2px 6px; }
    .meta-row:last-child { border-bottom: none; }
    .meta-label { font-weight: 700; color: var(--lt-primary); }
    .meta-val { text-align: right; font-weight: 600; color: var(--lt-text); }
    .folio-val { color: #8B2635; font-weight: 800; letter-spacing: 0.05em; }
    .meta-strip { display: grid; border: 1px solid var(--lt-border-strong); margin-bottom: 5px; background: var(--lt-tint-alt); }
    .meta-strip--trace { background: var(--lt-tint-warm); }
    .meta-strip__cell { display: flex; align-items: center; gap: 5px; padding: 3.5px 7px; border-right: 0.8px solid var(--lt-border); font-size: 7.7pt; }
    .meta-strip__cell:last-child { border-right: none; }
    .meta-strip__label { font-weight: 700; color: var(--lt-primary); white-space: nowrap; text-transform: uppercase; font-size: 6.8pt; letter-spacing: 0.02em; }
    .meta-strip__val { font-weight: 700; color: var(--lt-text); }
    .meta-strip__line { flex: 1; border-bottom: 0.8px solid var(--lt-border); min-height: 11px; }
    .check-strip { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px; border: 1px solid var(--lt-border-strong); background: var(--lt-tint); padding: 3.5px 8px; margin-bottom: 5px; font-size: 7.4pt; }
    .check-group { display: flex; align-items: center; gap: 9px; flex-wrap: wrap; }
    .check-group__title { font-weight: 800; color: var(--lt-primary); text-transform: uppercase; font-size: 6.8pt; letter-spacing: 0.03em; }
    .cb-item { display: inline-flex; align-items: center; gap: 4px; font-weight: 600; }
    .cb-box { display: inline-block; width: 10px; height: 10px; border: 1px solid var(--lt-primary); background: var(--lt-white); flex-shrink: 0; }
    .opt-pill { display: inline-block; background: var(--lt-white); border: 0.8px solid var(--lt-primary); color: var(--lt-primary); padding: 1px 6px; font-size: 6.8pt; font-weight: 700; }
    .form-block { margin-bottom: 5px; }
    .section-bar { background: var(--lt-primary); color: var(--lt-white); font-size: 7.4pt; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; padding: 3.2px 7px; display: flex; justify-content: space-between; align-items: center; }
    .section-bar__hint { font-size: 6.5pt; font-weight: 500; text-transform: none; opacity: 0.92; }
    table.lt-table { width: 100%; border-collapse: collapse; border: 1px solid var(--lt-border-strong); table-layout: fixed; }
    table.lt-table th, table.lt-table td { border: 0.65px solid var(--lt-border); padding: 2.5px 5px; vertical-align: middle; }
    table.lt-table thead th { background: var(--lt-tint); color: var(--lt-primary); font-size: 6.7pt; font-weight: 800; text-transform: uppercase; text-align: center; padding: 3.5px 4px; border-bottom: 1px solid var(--lt-border-strong); }
    table.lt-table th.text-left { text-align: left; }
    table.lt-table td.label-cell { background: var(--lt-tint-alt); font-weight: 700; color: var(--lt-text); font-size: 7.5pt; }
    .dense table.lt-table td.label-cell { font-size: 7pt; padding: 1.8px 4px; }
    table.lt-table td.prefill-cell { background: var(--lt-white); font-weight: 800; color: var(--lt-primary); font-size: 8pt; text-align: center; }
    table.lt-table td.input-cell { background: var(--lt-white); height: 20px; }
    .dense table.lt-table td.input-cell { height: 16.5px; }
    table.lt-table td.text-right { text-align: right; }
    table.lt-table td.mono-val { font-family: Consolas, 'Courier New', monospace; font-weight: 700; font-size: 7.6pt; background: var(--lt-white); }
    table.lt-table td.scale-val { font-weight: 800; color: var(--lt-primary); background: var(--lt-tint); font-size: 8.2pt; }
    .dense table.lt-table td.scale-val { font-size: 7.5pt; }
    .unit { color: var(--lt-muted); font-size: 6.5pt; font-weight: 600; }
    .req-tag { color: #9B1C1C; font-weight: 800; font-size: 6.3pt; }
    .opt-tag { display: inline-block; margin-left: 4px; padding: 0 3px; font-size: 5.8pt; font-weight: 700; color: var(--lt-secondary); border: 0.6px solid var(--lt-border); background: var(--lt-white); }
    .extra-tag { display: inline-block; margin-left: 4px; padding: 0 4px; font-size: 5.8pt; font-weight: 800; color: #92400E; border: 0.6px solid #D97706; background: #FEF3C7; }
    .ing-note { font-size: 6.1pt; font-weight: 400; color: var(--lt-muted); margin-top: 1px; }
    .just-box { border: 1px solid #D97706; background: #FFFBEB; padding: 4px 7px; margin-bottom: 5px; font-size: 7pt; color: #78350F; line-height: 1.35; }
    .just-box__title { font-weight: 800; text-transform: uppercase; font-size: 6.5pt; margin-bottom: 2px; color: #92400E; }
    .obs-box { border: 1px solid var(--lt-border-strong); padding: 3.5px 7px 5px 7px; margin-bottom: 5px; }
    .obs-box__label { font-size: 6.8pt; font-weight: 700; color: var(--lt-primary); text-transform: uppercase; letter-spacing: 0.04em; margin-bottom: 3px; }
    .obs-line { border-bottom: 0.6px dotted var(--lt-border); height: 13px; }
    .signatures { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 18px; margin-top: 4px; }
    .sig-box { text-align: center; padding-top: 16px; }
    .sig-line { border-top: 0.9px solid var(--lt-primary); padding-top: 2.5px; font-size: 7pt; font-weight: 700; color: var(--lt-primary); text-transform: uppercase; letter-spacing: 0.03em; }
    .sig-sub { font-size: 6.3pt; color: var(--lt-muted); }
    .doc-footer { display: flex; justify-content: space-between; align-items: center; font-size: 6.3pt; color: var(--lt-muted); border-top: 0.6px solid var(--lt-border-light); padding-top: 3px; margin-top: 4px; }
  </style>
</head>
<body>
  <div class="toolbar">
    <button type="button" onclick="window.print()">Imprimir (${pagesHtml.length} hoja${pagesHtml.length === 1 ? '' : 's'} Carta)</button>
    <button type="button" class="sec" onclick="window.close()">Cerrar</button>
  </div>
  ${pagesHtml.join('\n')}
  <script>
    window.addEventListener('load', function () {
      var imgs = Array.from(document.querySelectorAll('img.lt-logo'));
      var pending = imgs.filter(function(i){ return !i.complete; }).length;
      if (pending === 0) { setTimeout(function () { window.print(); }, 180); return; }
      var done = function() { pending--; if (pending <= 0) setTimeout(function () { window.print(); }, 180); };
      imgs.forEach(function(i){ if (!i.complete) { i.onload = done; i.onerror = done; } });
    });
  </script>
</body>
</html>`);
    win.document.close();
  };

  const handleSendSingleToProduction = (entry: (typeof computedPlans)[number]) => {
    if (!onSendToCapture) return;
    const { recipe, plan, result } = entry;
    const baseNorm = recipe.baseIngredientName.toLowerCase();
    const insumoRows = result.items
      .filter((it) => {
        if (recipe.familyId === 'crema') return true;
        return it.name.toLowerCase() !== baseNorm || it.isExtra;
      })
      .map((it) => ({
        nombre: it.name,
        cantidad: String(it.quantity),
        unit: it.unit
      }));

    const extraNotes =
      plan.extras.length > 0
        ? plan.extras
            .map(
              (e) =>
                `[EXTRA CALCULADORA: ${e.name} ${e.quantity} ${e.unit} — ${
                  e.reasonDetail ? `${e.reasonPreset}: ${e.reasonDetail}` : e.reasonPreset
                }]`
            )
            .join(' | ')
        : undefined;

    onSendToCapture({
      recipeId: recipe.id,
      recipeName: recipe.nombre,
      familyId: recipe.familyId,
      baseAmount: result.baseAmount,
      baseUnit: result.baseUnit,
      expectedOutput: result.expectedOutput,
      customCremaNaturalPct: recipe.supportsCustomCreamRatio ? plan.customCremaNaturalPct : undefined,
      extraNotes,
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
        headers: {
          'Content-Type': 'application/json',
          'X-Username': user?.username || '',
          'X-User-Role': effectiveRole
        },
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
      if (data.sheetSync?.success) {
        setFeedback(
          `Recetas y parámetros de alerta guardados y sincronizados en Google Sheets (${data.sheetSync.rowsWritten} filas en Recetas_Estandar + Parametros_Alertas).`
        );
      } else {
        setError(
          `Se guardó localmente, pero falló la sincronización con Google Sheets: ${data.sheetSync?.error || 'Error desconocido'}`
        );
      }
      setTimeout(() => setFeedback(null), 7000);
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
      const res = await apiFetch('/api/production/recipes/sync-sheets', {
        method: 'POST',
        headers: {
          'X-Username': user?.username || '',
          'X-User-Role': effectiveRole
        }
      });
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
            <h1 className="text-xl font-bold text-slate-900">Calculadora de Recetas y Planeación de Base</h1>
            <p className="text-sm text-slate-500">
              Selecciona uno o varios productos al mismo tiempo para planear la materia prima del turno, consolidar bodega y agregar ajustes justificados.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {activeModeView === 'calculator' && computedPlans.length > 0 && (
            <button
              onClick={() => printInstitutionalPages(computedPlans, computedPlans.length > 1)}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border border-emerald-700 bg-[#1B4332] text-white hover:bg-emerald-900 text-sm font-semibold transition shadow-sm"
            >
              <Printer className="w-4 h-4" />
              {computedPlans.length > 1
                ? `Imprimir Paquete (${computedPlans.length + 1} hojas)`
                : 'Imprimir Hoja Tina'}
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
                  if (computedPlans[0]) setEditorRecipeId(computedPlans[0].recipe.id);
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
        <div className="bg-red-50 border border-red-200 text-red-700 rounded-xl px-4 py-3 text-sm flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
          <button onClick={() => setError(null)} className="p-1 hover:bg-red-100 rounded">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}
      {feedback && (
        <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-xl px-4 py-3 text-sm flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{feedback}</span>
        </div>
      )}

      {/* ================================================================ */}
      {/* MODO 1: CALCULADORA MULTI-PRODUCTO                               */}
      {/* ================================================================ */}
      {activeModeView === 'calculator' && config && (
        <div className="space-y-5">
          {/* SELECTOR MULTI-PRODUCTO + BALANCE DE LECHE DEL TURNO */}
          <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-4 space-y-4">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div>
                <div className="text-xs font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                  <Layers className="w-3.5 h-3.5 text-emerald-600" />
                  1. Elige la categoría (proceso) y selecciona uno o más productos ({selectedPlans.length} seleccionado{selectedPlans.length === 1 ? '' : 's'})
                </div>
                <p className="text-xs text-slate-500 mt-0.5">
                  La selección múltiple aplica dentro del mismo proceso. Al cambiar de categoría se limpian las selecciones anteriores.
                </p>
              </div>

              {/* Balance opcional de materia prima disponible */}
              <div className="flex items-center gap-2 bg-sky-50 border border-sky-200 rounded-xl px-3 py-2">
                <label className="text-xs font-bold text-sky-900 whitespace-nowrap">
                  {massBalance.label} (opc.):
                </label>
                <input
                  type="number"
                  min="0"
                  step="50"
                  placeholder={isCreamBaseCategory ? 'Ej. 200' : 'Ej. 2000'}
                  value={availableWholeMilkL}
                  onChange={(e) => setAvailableWholeMilkL(e.target.value)}
                  className="w-24 px-2 py-1 rounded-lg border border-sky-300 bg-white text-sm font-bold text-right text-slate-900"
                />
                <span className="text-xs font-bold text-sky-800">{massBalance.unit}</span>
              </div>
            </div>

            {/* Selector exclusivo de Categoría / Proceso */}
            <div className="flex flex-wrap gap-1.5">
              {LINE_GROUPS.map((g) => (
                <button
                  key={g.id}
                  onClick={() => handleSelectCategory(g.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition ${
                    filterLine === g.id
                      ? 'bg-slate-900 text-white border-slate-900 shadow-sm'
                      : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  {g.label}
                </button>
              ))}
            </div>

            {/* Pills multi-selección de productos */}
            <div className="flex flex-wrap gap-2 pt-2 border-t border-slate-100">
              {visibleRecipes.map((r) => {
                const isSelected = selectedPlans.some((p) => p.recipeId === r.id);
                return (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => toggleProductInPlan(r)}
                    className={`px-3 py-2 rounded-xl text-xs font-semibold border transition flex items-center gap-1.5 ${
                      isSelected
                        ? 'bg-emerald-600 text-white border-emerald-600 shadow-sm'
                        : 'bg-white text-slate-700 border-slate-200 hover:border-emerald-400 hover:bg-emerald-50/40'
                    }`}
                  >
                    <span className={`w-4 h-4 rounded flex items-center justify-center text-[10px] font-bold ${isSelected ? 'bg-white text-emerald-700' : 'bg-slate-100 text-slate-400'}`}>
                      {isSelected ? '✓' : '+'}
                    </span>
                    <span>{r.nombre}</span>
                    {r.isIndustryBase && (
                      <span className={`text-[9px] px-1 rounded ${isSelected ? 'bg-emerald-700 text-emerald-100' : 'bg-amber-100 text-amber-800'}`}>
                        Base ind.
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            {/* BARRAS DE BALANCE DE MASA (Leche disponible y/o Subproductos de Descremado) */}
            {(massBalance.availWhole > 0 || massBalance.hasDescremado) && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-2 border-t border-slate-100">
                {massBalance.availWhole > 0 && (
                  <div
                    className={`p-3 rounded-xl border text-xs ${
                      massBalance.wholeMilkRemainingL < 0
                        ? 'bg-red-50 border-red-200 text-red-900'
                        : massBalance.wholeMilkRemainingL === 0
                          ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                          : 'bg-sky-50 border-sky-200 text-sky-900'
                    }`}
                  >
                    <div className="flex justify-between font-bold mb-1">
                      <span>Balance {massBalance.label}</span>
                      <span>
                        Asignados: {massBalance.wholeMilkUsedL.toLocaleString('es-MX')} {massBalance.unit} / {massBalance.availWhole.toLocaleString('es-MX')} {massBalance.unit}
                      </span>
                    </div>
                    <div className="w-full h-2 bg-white/80 rounded-full overflow-hidden border border-slate-200">
                      <div
                        className={`h-full transition-all ${
                          massBalance.wholeMilkRemainingL < 0
                            ? 'bg-red-500'
                            : massBalance.wholeMilkRemainingL === 0
                              ? 'bg-emerald-500'
                              : 'bg-sky-500'
                        }`}
                        style={{
                          width: `${Math.min(100, (massBalance.wholeMilkUsedL / massBalance.availWhole) * 100)}%`
                        }}
                      />
                    </div>
                    <div className="mt-1 font-semibold">
                      {massBalance.wholeMilkRemainingL > 0
                        ? `Saldo libre sin asignar: ${massBalance.wholeMilkRemainingL.toLocaleString('es-MX')} ${massBalance.unit}`
                        : massBalance.wholeMilkRemainingL === 0
                          ? `✓ 100% asignado con exactitud.`
                          : `⚠️ Te excediste por ${Math.abs(massBalance.wholeMilkRemainingL).toLocaleString('es-MX')} ${massBalance.unit} respecto a lo disponible.`}
                    </div>
                  </div>
                )}

                {massBalance.hasDescremado && (
                  <div className="p-3 rounded-xl border bg-amber-50/70 border-amber-200 text-amber-900 text-xs space-y-1">
                    <div className="font-bold">Subproductos Estimados del Descremado</div>
                    <div>
                      Leche descremada generada (para Fundidos/Mozzarella): <strong>{massBalance.skimMilkGeneratedL.toLocaleString('es-MX')} L</strong>
                    </div>
                    <div>
                      Crema natural generada (para Crema/Mantequilla): <strong>{massBalance.creamGeneratedKg.toLocaleString('es-MX')} kg</strong>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* ============================================================== */}
          {/* BLOQUE A: REQUISICIÓN CONSOLIDADA DE ALMACÉN (CUANDO HAY 2+)    */}
          {/* ============================================================== */}
          {computedPlans.length > 1 && (
            <div className="bg-white rounded-2xl border-2 border-emerald-200 shadow-sm overflow-hidden">
              <div className="px-4 py-3 bg-emerald-50 border-b border-emerald-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Package className="w-5 h-5 text-emerald-700" />
                  <div>
                    <h2 className="text-sm font-bold text-emerald-950">
                      Requisición Consolidada de Almacén ({computedPlans.length} productos del turno)
                    </h2>
                    <p className="text-xs text-emerald-800">
                      Suma total de insumos a surtir de bodega en una sola entrega.
                    </p>
                  </div>
                </div>
                <div className="text-right">
                  <div className="text-[10px] font-bold uppercase text-emerald-700">Costo Est. MP Total del Turno</div>
                  <div className="text-lg font-extrabold text-emerald-950">
                    ${consolidatedWarehouse.grandTotalCost.toLocaleString('es-MX', { minimumFractionDigits: 2 })}
                  </div>
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase text-[10px]">
                      <th className="text-left px-4 py-2 font-bold">Insumo</th>
                      <th className="text-left px-3 py-2 font-bold">Usado en</th>
                      <th className="text-right px-3 py-2 font-bold">Total Sistema</th>
                      <th className="text-right px-3 py-2 font-bold">Total Báscula / Bodega</th>
                      <th className="text-right px-4 py-2 font-bold">Costo Est.</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {consolidatedWarehouse.items.map((it, idx) => (
                      <tr key={idx} className="hover:bg-slate-50/70">
                        <td className="px-4 py-2 font-bold text-slate-800">
                          {it.name}
                          {it.hasExtras && (
                            <span className="ml-1.5 text-[10px] px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 font-semibold">
                              Incl. Extra
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2 text-slate-500">{it.usedIn.join(', ')}</td>
                        <td className="px-3 py-2 text-right font-mono font-bold text-slate-700">
                          {it.totalQty} <span className="text-slate-400">{it.unit}</span>
                        </td>
                        <td className="px-3 py-2 text-right">
                          <span className="inline-block px-2 py-0.5 rounded-lg bg-emerald-50 text-emerald-900 font-bold border border-emerald-200">
                            {it.scaleDisplay}
                          </span>
                          {it.practicalPieces !== undefined && it.practicalPieces > it.totalQty && (
                            <div className="text-[10px] text-amber-700 font-semibold mt-0.5">
                              Bodega: sacar {it.practicalPieces} pz entera(s)
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-2 text-right font-semibold text-slate-600">
                          ${it.totalCost.toLocaleString('es-MX', { minimumFractionDigits: 2 })}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* ============================================================== */}
          {/* BLOQUE B: DESGLOSE INDIVIDUAL POR CADA PRODUCTO SELECCIONADO    */}
          {/* ============================================================== */}
          <div className="space-y-5">
            {computedPlans.map((entry) => {
              const { recipe, plan, result } = entry;
              const presets = getPresetsForRecipe(recipe);
              const isAddingHere = addingExtraFor === recipe.id;
              const showButterSwapOption =
                recipe.supportsMantequillaExcedente && normalizeName(extraForm.name).includes('mantequilla');

              return (
                <div
                  key={recipe.id}
                  className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden"
                >
                  {/* Card Top Bar */}
                  <div className="px-5 py-3.5 bg-slate-50 border-b border-slate-200 flex flex-col md:flex-row md:items-center justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-[11px] font-bold uppercase px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-800">
                          {recipe.lineaLabel}
                        </span>
                        {recipe.formatoCodigo && (
                          <span className="text-[11px] font-mono font-bold text-slate-500">
                            {recipe.formatoCodigo}
                          </span>
                        )}
                        {recipe.isIndustryBase && (
                          <span className="text-[11px] font-bold px-2 py-0.5 rounded-md bg-amber-100 text-amber-800">
                            Base Industrial (editable)
                          </span>
                        )}
                      </div>
                      <h2 className="text-lg font-extrabold text-slate-900 mt-1">{recipe.nombre}</h2>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => printInstitutionalPages([entry], false)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 text-xs font-semibold transition"
                      >
                        <Printer className="w-3.5 h-3.5" />
                        Hoja Tina
                      </button>
                      {onSendToCapture && (
                        <button
                          type="button"
                          onClick={() => handleSendSingleToProduction(entry)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold shadow-sm transition"
                        >
                          <span>Pasar a Captura</span>
                          <ArrowRight className="w-3.5 h-3.5" />
                        </button>
                      )}
                      {selectedPlans.length > 1 && (
                        <button
                          type="button"
                          onClick={() => removePlan(recipe.id)}
                          className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 transition"
                          title="Quitar producto de la lista"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="p-5 space-y-4">
                    {/* Input Row + KPIs */}
                    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
                      <div className="lg:col-span-5 space-y-3">
                        <div className="grid grid-cols-2 gap-1.5">
                          <button
                            type="button"
                            onClick={() => updatePlan(recipe.id, { mode: 'by_base' })}
                            className={`px-2.5 py-1.5 rounded-xl border text-xs font-semibold transition ${
                              plan.mode === 'by_base'
                                ? 'bg-emerald-50 border-emerald-500 text-emerald-800'
                                : 'bg-white border-slate-200 text-slate-600'
                            }`}
                          >
                            Por materia prima ({recipe.baseUnit})
                          </button>
                          <button
                            type="button"
                            onClick={() => updatePlan(recipe.id, { mode: 'by_target_output' })}
                            className={`px-2.5 py-1.5 rounded-xl border text-xs font-semibold transition ${
                              plan.mode === 'by_target_output'
                                ? 'bg-emerald-50 border-emerald-500 text-emerald-800'
                                : 'bg-white border-slate-200 text-slate-600'
                            }`}
                          >
                            Por meta ({recipe.outputUnit})
                          </button>
                        </div>

                        <div>
                          <label className="block text-xs font-semibold text-slate-700 mb-1">
                            {plan.mode === 'by_base'
                              ? recipe.baseLabel
                              : `Meta de ${recipe.nombre} (${recipe.outputUnit})`}
                          </label>
                          <div className="flex items-center gap-2">
                            <input
                              type="number"
                              min="0"
                              step="any"
                              value={plan.amountInput}
                              onChange={(e) => updatePlan(recipe.id, { amountInput: e.target.value })}
                              className="w-full px-3 py-2 rounded-xl border border-slate-300 text-base font-bold text-slate-900 focus:ring-2 focus:ring-emerald-500 outline-none"
                            />
                            <span className="px-3 py-2 rounded-xl bg-slate-100 text-slate-700 font-bold text-xs uppercase">
                              {plan.mode === 'by_base' ? recipe.baseUnit : recipe.outputUnit}
                            </span>
                          </div>
                          {plan.mode === 'by_base' && (
                            <div className="flex flex-wrap gap-1 mt-1.5">
                              {presets.map((p) => (
                                <button
                                  key={p}
                                  type="button"
                                  onClick={() => updatePlan(recipe.id, { amountInput: String(p) })}
                                  className="px-2 py-0.5 rounded-md bg-slate-100 hover:bg-emerald-100 hover:text-emerald-800 text-[11px] font-medium text-slate-600 transition"
                                >
                                  {p.toLocaleString('es-MX')} {recipe.baseUnit}
                                </button>
                              ))}
                            </div>
                          )}
                        </div>

                        {/* Crema a Pedido: proporción del cliente y margen (es parte esencial del producto) */}
                        {recipe.supportsCustomCreamRatio && (
                          <div className="p-3 rounded-xl bg-indigo-50 border border-indigo-200 space-y-2">
                            <div className="flex items-center justify-between text-xs font-bold text-indigo-900">
                              <span className="flex items-center gap-1">
                                <Sliders className="w-3.5 h-3.5" /> Proporción cliente:
                              </span>
                              <span>
                                {plan.customCremaNaturalPct}% Crema Nat. / {100 - plan.customCremaNaturalPct}% Sabino
                              </span>
                            </div>
                            <input
                              type="range"
                              min="0"
                              max="100"
                              step="2.5"
                              value={plan.customCremaNaturalPct}
                              onChange={(e) =>
                                updatePlan(recipe.id, { customCremaNaturalPct: Number(e.target.value) })
                              }
                              className="w-full accent-indigo-600"
                            />
                            <div className="flex items-center justify-between pt-1 border-t border-indigo-200 text-xs">
                              <span className="font-semibold text-indigo-900">Margen cotización (%):</span>
                              <input
                                type="number"
                                min="0"
                                max="200"
                                value={plan.marginPct}
                                onChange={(e) => updatePlan(recipe.id, { marginPct: e.target.value })}
                                className="w-20 px-2 py-0.5 rounded border border-indigo-300 bg-white text-right font-bold"
                              />
                            </div>
                          </div>
                        )}
                      </div>

                      {/* KPIs del producto */}
                      <div className={`lg:col-span-7 grid grid-cols-1 ${result.suggestedSalePricePerUnit ? 'sm:grid-cols-3' : 'sm:grid-cols-2'} gap-3`}>
                        <div className="p-3.5 rounded-xl bg-emerald-50/70 border border-emerald-200">
                          <div className="text-[10px] font-bold uppercase text-emerald-700">Rendimiento Esperado</div>
                          <div className="text-2xl font-extrabold text-emerald-900 mt-0.5">
                            {result.expectedOutput.toLocaleString('es-MX')} {result.outputUnit}
                          </div>
                          <div className="text-[11px] text-emerald-800">
                            Rango normal (P15–P85): {result.outputMin} – {result.outputMax} {result.outputUnit}
                          </div>
                        </div>

                        <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                          <div className="text-[10px] font-bold uppercase text-slate-500">Costo Est. MP / {result.outputUnit}</div>
                          <div className="text-2xl font-extrabold text-slate-900 mt-0.5">
                            ${result.estimatedCostPerUnit.toLocaleString('es-MX', { minimumFractionDigits: 2 })}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            Total MP: ${result.totalEstimatedCost.toLocaleString('es-MX', { minimumFractionDigits: 2 })}
                          </div>
                        </div>

                        {result.suggestedSalePricePerUnit && (
                          <div className="p-3.5 rounded-xl bg-indigo-600 text-white">
                            <div className="text-[10px] font-bold uppercase text-indigo-100 flex items-center gap-1">
                              <DollarSign className="w-3 h-3" /> Cotización ({plan.marginPct}%)
                            </div>
                            <div className="text-2xl font-extrabold mt-0.5">
                              ${result.suggestedSalePricePerUnit.toLocaleString('es-MX', { minimumFractionDigits: 2 })}/kg
                            </div>
                            <div className="text-[11px] text-indigo-100">
                              Total: ${(result.suggestedSalePricePerUnit * result.expectedOutput).toLocaleString('es-MX', { maximumFractionDigits: 0 })}
                            </div>
                          </div>
                        )}
                      </div>
                    </div>

                    {/* DESGLOSE DE INGREDIENTES + BOTÓN AGREGAR CON JUSTIFICACIÓN */}
                    <div className="border border-slate-200 rounded-xl overflow-hidden">
                      <div className="px-3.5 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800">
                          <Scale className="w-4 h-4 text-emerald-600" />
                          <span>Desglose de Ingredientes Base</span>
                        </div>
                        <button
                          type="button"
                          onClick={() => (isAddingHere ? setAddingExtraFor(null) : openAddExtra(recipe.id))}
                          className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300 text-xs font-bold transition"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          {isAddingHere ? 'Cancelar' : 'Agregar ingrediente / ajuste'}
                        </button>
                      </div>

                      {/* FORMULARIO INLINE: AGREGAR INGREDIENTE CON JUSTIFICACIÓN OBLIGATORIA */}
                      {isAddingHere && (
                        <div className="p-3.5 bg-amber-50/80 border-b border-amber-200 space-y-3">
                          <div className="text-xs font-bold text-amber-950 flex items-center gap-1.5">
                            <Info className="w-4 h-4 text-amber-700" />
                            Agregar ingrediente extra a {recipe.nombre} (requiere justificación)
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                            <div className="sm:col-span-5">
                              <label className="block text-[11px] font-bold text-amber-900 mb-0.5">Insumo *</label>
                              <select
                                value={extraForm.name}
                                onChange={(e) => setExtraForm({ ...extraForm, name: e.target.value })}
                                className="w-full px-2.5 py-1.5 rounded-lg border border-amber-300 bg-white text-xs font-semibold"
                              >
                                <option value="">-- Seleccionar insumo --</option>
                                {catalogIngredientNames.map((n) => (
                                  <option key={n} value={n}>
                                    {n}
                                  </option>
                                ))}
                              </select>
                            </div>
                            <div className="sm:col-span-3">
                              <label className="block text-[11px] font-bold text-amber-900 mb-0.5">Cantidad *</label>
                              <input
                                type="number"
                                min="0"
                                step="any"
                                placeholder="Ej. 40"
                                value={extraForm.quantity}
                                onChange={(e) => setExtraForm({ ...extraForm, quantity: e.target.value })}
                                className="w-full px-2.5 py-1.5 rounded-lg border border-amber-300 bg-white text-xs font-bold"
                              />
                            </div>
                            <div className="sm:col-span-2">
                              <label className="block text-[11px] font-bold text-amber-900 mb-0.5">Unidad</label>
                              <select
                                value={extraForm.unit}
                                onChange={(e) => setExtraForm({ ...extraForm, unit: e.target.value as RecipeUnit })}
                                className="w-full px-2 py-1.5 rounded-lg border border-amber-300 bg-white text-xs font-bold"
                              >
                                <option value="kg">kg</option>
                                <option value="lt">lt</option>
                                <option value="pz">pz</option>
                              </select>
                            </div>
                            <div className="sm:col-span-2 flex items-end">
                              <button
                                type="button"
                                onClick={() => confirmAddExtra(recipe)}
                                className="w-full py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold shadow-sm transition"
                              >
                                + Agregar
                              </button>
                            </div>
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            <div>
                              <label className="block text-[11px] font-bold text-amber-900 mb-0.5">Justificación *</label>
                              <select
                                value={extraForm.reasonPreset}
                                onChange={(e) => setExtraForm({ ...extraForm, reasonPreset: e.target.value })}
                                className="w-full px-2.5 py-1.5 rounded-lg border border-amber-300 bg-white text-xs font-medium"
                              >
                                {JUSTIFICATION_PRESETS.map((p) => (
                                  <option key={p} value={p}>
                                    {p}
                                  </option>
                                ))}
                              </select>
                            </div>
                            <div>
                              <label className="block text-[11px] font-bold text-amber-900 mb-0.5">
                                Detalle {extraForm.reasonPreset === 'Otro (especificar)' ? '*' : '(opcional)'}
                              </label>
                              <input
                                type="text"
                                placeholder="Ej. Mantequilla excedente del descremado para evitar merma"
                                value={extraForm.reasonDetail}
                                onChange={(e) => setExtraForm({ ...extraForm, reasonDetail: e.target.value })}
                                className="w-full px-2.5 py-1.5 rounded-lg border border-amber-300 bg-white text-xs"
                              />
                            </div>
                          </div>

                          {/* Sugerencia inteligente solo cuando agregan Mantequilla a Mozzarella/Pizzero */}
                          {showButterSwapOption && (
                            <div className="p-2.5 rounded-lg bg-white border border-amber-300 flex flex-wrap items-center justify-between gap-2 text-xs">
                              <span className="font-semibold text-amber-950">
                                ¿Descontar esta mantequilla de la Grasa Vegetal del lote?
                              </span>
                              <div className="flex flex-wrap gap-1.5">
                                {[
                                  { v: '100', l: 'Descontar 1:1' },
                                  { v: '80', l: 'Descontar 80% (grasa real)' },
                                  { v: 'none', l: 'No descontar' }
                                ].map((opt) => (
                                  <button
                                    key={opt.v}
                                    type="button"
                                    onClick={() => setExtraForm({ ...extraForm, fatSwapMode: opt.v as any })}
                                    className={`px-2.5 py-1 rounded-md text-[11px] font-bold border ${
                                      extraForm.fatSwapMode === opt.v
                                        ? 'bg-emerald-600 text-white border-emerald-600'
                                        : 'bg-slate-50 text-slate-700 border-slate-300'
                                    }`}
                                  >
                                    {opt.l}
                                  </button>
                                ))}
                              </div>
                            </div>
                          )}
                        </div>
                      )}

                      <div className="overflow-x-auto">
                        <table className="w-full text-sm">
                          <thead>
                            <tr className="bg-slate-50/70 text-[11px] uppercase text-slate-500 border-b border-slate-200">
                              <th className="text-left px-4 py-2 font-bold">Insumo</th>
                              <th className="text-right px-3 py-2 font-bold">Captura Sistema</th>
                              <th className="text-right px-3 py-2 font-bold">Pesar en Báscula</th>
                              <th className="text-right px-4 py-2 font-bold">Costo Est.</th>
                              <th className="w-8"></th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {result.items.map((it, idx) => (
                              <tr
                                key={idx}
                                className={
                                  it.isExtra
                                    ? 'bg-amber-50/70'
                                    : it.isAdjusted
                                      ? 'bg-emerald-50/30'
                                      : 'hover:bg-slate-50/60'
                                }
                              >
                                <td className="px-4 py-2">
                                  <div className="font-semibold text-slate-800 flex items-center gap-1.5 flex-wrap">
                                    <span>{it.name}</span>
                                    {it.isExtra && (
                                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-200 text-amber-900 font-bold">
                                        EXTRA JUSTIFICADO
                                      </span>
                                    )}
                                  </div>
                                  {it.note && <div className="text-[11px] text-slate-500">{it.note}</div>}
                                </td>
                                <td className="px-3 py-2 text-right font-mono text-slate-700 font-semibold">
                                  {it.quantity} <span className="text-xs text-slate-500">{it.unit}</span>
                                </td>
                                <td className="px-3 py-2 text-right">
                                  <span className="inline-block px-2.5 py-0.5 rounded-lg bg-emerald-50 text-emerald-900 font-bold text-xs border border-emerald-200">
                                    {it.scaleDisplay}
                                  </span>
                                </td>
                                <td className="px-4 py-2 text-right text-xs font-medium text-slate-600">
                                  ${it.estimatedCost.toLocaleString('es-MX', { minimumFractionDigits: 2 })}
                                </td>
                                <td className="px-2 py-2 text-right">
                                  {it.isExtra && it.extraId && (
                                    <button
                                      type="button"
                                      onClick={() => removeExtra(recipe.id, it.extraId!)}
                                      className="p-1 text-red-500 hover:bg-red-50 rounded"
                                      title="Quitar ingrediente extra"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  )}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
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
