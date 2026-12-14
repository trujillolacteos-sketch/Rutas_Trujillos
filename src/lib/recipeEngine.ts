export type RecipeUnit = 'kg' | 'lt' | 'pz';

export interface AlertParams {
  warningTolerancePct: number;        // e.g. 20 -> ±20% warning
  criticalFactorHigh: number;         // e.g. 3.0 -> >3x expected triggers critical red
  criticalFactorLow: number;          // e.g. 0.25 -> <0.25x expected triggers critical red
  cultivoMaxFactorHigh: number;       // e.g. 2.0 -> >2x pz for cultures
  yieldAlertEnabled: boolean;         // Warn if yield outside P15-P85
  missingRequiredAlertEnabled: boolean; // Warn if mandatory ingredient omitted
  requireReasonOnCritical: boolean;   // Require correction or explicit reason on red alert
}

export interface RecipeIngredientSpec {
  name: string;                       // Matches ingredient name in productionConfig.json
  aliases?: string[];                 // Alternative spellings used in capture forms
  per100Base: number;                 // Quantity per 100 L milk or per 100 kg base
  unit: RecipeUnit;                   // 'kg' | 'lt' | 'pz'
  required: boolean;                  // Triggers yellow warning if missing
  optionalGroup?: 'leche_polvo' | 'mantequilla_excedente' | 'pasta' | 'sal_mantequilla' | 'color_mantequilla' | 'saborizante' | 'conservador_opcional';
  minPer100?: number;                 // Optional custom normal low (P15)
  maxPer100?: number;                 // Optional custom normal high (P85)
  notes?: string;
}

export interface RecipeDefinition {
  id: string;
  nombre: string;
  familyId: 'descremado' | 'calientes' | 'frios' | 'fundidos' | 'crema' | 'mantequilla' | 'jocoque' | 'yogurt';
  lineaLabel: string;
  formatoCodigo?: string;
  configCategories: string[];
  baseIngredientName: string;         // 'leche entera' | 'Leche descremada' | 'Crema natural' | 'Mezcla crema'
  baseUnit: 'lt' | 'kg';
  baseLabel: string;                  // e.g. 'Litros de leche entera'
  defaultBatchSize: number;           // Typical batch size for calculator default
  yieldPer100Base: number;            // Expected kg (or lt) per 100 units of base
  yieldMinPer100: number;             // P15 normal low
  yieldMaxPer100: number;             // P85 normal high
  outputUnit: 'kg' | 'lt';
  salPctOfCurd?: number;              // e.g. 1.4 for Fresco, 1.8 for Chihuahua
  isIndustryBase?: boolean;           // True for Jocoque / Yogurt until calibrated in plant
  supportsLechePolvo1Pct?: boolean;   // Toggle +1% Leche en Polvo for special orders
  supportsMantequillaExcedente?: boolean; // Mozzarella / Pizzero surplus butter swap
  supportsPastaReproceso?: boolean;
  supportsCustomCreamRatio?: boolean; // Crema a pedido cotizador
  defaultCremaNaturalPct?: number;    // 80 for Crema Natural, 40 for Crema Bolsa, 70 for Pedido
  supportsSalColorToggle?: boolean;   // Mantequilla con/sin sal & color
  saborizantesSugeridos?: { name: string; per100Base: number; unit: RecipeUnit }[];
  notes?: string;
  ingredients: RecipeIngredientSpec[];
  alertOverrides?: Partial<Pick<AlertParams, 'warningTolerancePct' | 'criticalFactorHigh' | 'criticalFactorLow'>>;
}

export interface RecipesConfigFile {
  version: number;
  updatedAt: string;
  updatedBy?: string;
  alertParams: AlertParams;
  recipes: RecipeDefinition[];
}

export interface CalculatorOptions {
  mode: 'by_base' | 'by_target_output';
  amount: number;                     // Base L/kg OR Target kg/L output
  includeLechePolvo?: boolean;
  mantequillaExcedenteKg?: number;    // Surplus butter kg to subtract from Grasa vegetal
  pastaReprocesoKg?: number;
  customCremaNaturalPct?: number;     // 0..100 for Crema a pedido
  cremaDioxidoPctOverride?: number;   // Optional override
  mantequillaConSal?: boolean;
  mantequillaConColor?: boolean;
  curdWeightKg?: number;              // Optional actual weighed curd for exact salt
  selectedSaborizantes?: string[];
  marginPct?: number;                 // For Crema a pedido quote
}

export interface CalculatedLineItem {
  name: string;
  quantity: number;                   // In system unit (kg / lt / pz)
  unit: RecipeUnit;
  scaleDisplay: string;               // Human scale reading e.g. "150 g", "1 kg 200 g", "70 mL", "1 pz"
  required: boolean;
  unitCost: number;
  estimatedCost: number;
  isAdjusted?: boolean;
  note?: string;
}

export interface CalculationResult {
  recipeId: string;
  recipeName: string;
  baseAmount: number;
  baseUnit: 'lt' | 'kg';
  expectedOutput: number;
  outputMin: number;
  outputMax: number;
  outputUnit: 'kg' | 'lt';
  items: CalculatedLineItem[];
  totalEstimatedCost: number;
  estimatedCostPerUnit: number;
  suggestedSalePricePerUnit?: number;
  curdSaltGrams?: number;
  warnings: string[];
}

export type AlertSeverity = 'ok' | 'warning' | 'critical';

export interface CaptureAlert {
  id: string;
  severity: AlertSeverity;
  kind: 'ingredient_ratio' | 'unit_error' | 'missing_required' | 'yield_out_of_range';
  ingredientName?: string;
  capturedValue?: number;
  expectedValue?: number;
  unit?: string;
  factor?: number;
  suggestedCorrection?: number;
  costImpactMxn?: number;
  message: string;
}

export interface ValidationResult {
  recipeId: string;
  recipeName: string;
  overallSeverity: AlertSeverity;
  criticalCount: number;
  warningCount: number;
  okCount: number;
  alerts: CaptureAlert[];
  byIngredient: Record<string, CaptureAlert>;
}

export function normalizeName(s: string): string {
  return String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function ingredientMatches(capturedName: string, spec: Pick<RecipeIngredientSpec, 'name' | 'aliases'>): boolean {
  const nCap = normalizeName(capturedName);
  if (!nCap) return false;
  const candidates = [spec.name, ...(spec.aliases || [])].map(normalizeName);
  return candidates.some((c) => c === nCap || (c.length >= 4 && (nCap.includes(c) || c.includes(nCap))));
}

export function roundQty(val: number, unit: RecipeUnit): number {
  if (!Number.isFinite(val) || val <= 0) return 0;
  if (unit === 'pz') return Math.round(val * 100) / 100;
  if (val >= 10) return Math.round(val * 100) / 100;
  if (val >= 1) return Math.round(val * 1000) / 1000;
  return Math.round(val * 10000) / 10000;
}

export function formatScaleDisplay(qty: number, unit: RecipeUnit): string {
  if (!Number.isFinite(qty) || qty <= 0) return '0';
  if (unit === 'pz') {
    const rounded = Math.round(qty * 100) / 100;
    return `${rounded} ${rounded === 1 ? 'pz (sobre)' : 'pzs (sobres)'}`;
  }
  if (unit === 'lt') {
    if (qty < 1) {
      return `${Math.round(qty * 1000)} mL`;
    }
    const whole = Math.floor(qty);
    const ml = Math.round((qty - whole) * 1000);
    if (ml === 0) return `${whole.toLocaleString('es-MX')} L`;
    return `${whole.toLocaleString('es-MX')} L ${ml} mL`;
  }
  // kg
  if (qty < 1) {
    const g = qty * 1000;
    return g >= 10 ? `${Math.round(g)} g` : `${Math.round(g * 10) / 10} g`;
  }
  const whole = Math.floor(qty);
  const g = Math.round((qty - whole) * 1000);
  if (g === 0) return `${whole.toLocaleString('es-MX')} kg`;
  return `${whole.toLocaleString('es-MX')} kg ${g} g`;
}

export function lookupUnitCost(name: string, costMap: Record<string, number>): number {
  if (!costMap) return 0;
  if (typeof costMap[name] === 'number') return costMap[name];
  const norm = normalizeName(name);
  for (const [k, v] of Object.entries(costMap)) {
    if (normalizeName(k) === norm) return Number(v) || 0;
  }
  return 0;
}

export function calculateRecipe(
  recipe: RecipeDefinition,
  options: CalculatorOptions,
  costMap: Record<string, number> = {}
): CalculationResult {
  const warnings: string[] = [];
  const rawAmount = Math.max(0, Number(options.amount) || 0);
  const baseAmount =
    options.mode === 'by_target_output'
      ? recipe.yieldPer100Base > 0
        ? (rawAmount / recipe.yieldPer100Base) * 100
        : rawAmount
      : rawAmount;

  const factor = baseAmount / 100;
  const items: CalculatedLineItem[] = [];

  // Special handling for Crema (Natural 80/20, Bolsa 40/60, A Pedido custom %)
  if (recipe.familyId === 'crema') {
    const cnPct = recipe.supportsCustomCreamRatio
      ? Math.min(100, Math.max(0, Number(options.customCremaNaturalPct ?? recipe.defaultCremaNaturalPct ?? 70)))
      : Number(recipe.defaultCremaNaturalPct ?? 80);
    const sabPct = Math.max(0, 100 - cnPct);

    const cnQty = roundQty((baseAmount * cnPct) / 100, 'kg');
    const sabQty = roundQty((baseAmount * sabPct) / 100, 'kg');
    const dioxSpec = recipe.ingredients.find((i) => normalizeName(i.name).includes('dioxido'));
    const dioxPer100 = options.cremaDioxidoPctOverride !== undefined
      ? options.cremaDioxidoPctOverride
      : (dioxSpec?.per100Base ?? 0.1);
    const dioxQty = roundQty(factor * dioxPer100, 'kg');

    const pushItem = (name: string, qty: number, unit: RecipeUnit, required: boolean, note?: string) => {
      if (qty <= 0) return;
      const uc = lookupUnitCost(name, costMap);
      items.push({
        name,
        quantity: qty,
        unit,
        scaleDisplay: formatScaleDisplay(qty, unit),
        required,
        unitCost: uc,
        estimatedCost: Math.round(qty * uc * 100) / 100,
        note
      });
    };

    pushItem('Crema natural', cnQty, 'kg', true, `${cnPct.toFixed(1)}% de la mezcla`);
    pushItem('Sabino (grasa)', sabQty, 'kg', sabPct > 0, `${sabPct.toFixed(1)}% de la mezcla`);
    pushItem('Dioxido', dioxQty, 'kg', true, `${dioxPer100}% (${dioxPer100 * 10} g/kg)`);

    // Any extra custom ingredients configured by Gerencia on this cream recipe
    for (const spec of recipe.ingredients) {
      const n = normalizeName(spec.name);
      if (n.includes('crema natural') || n.includes('sabino') || n.includes('dioxido')) continue;
      if (!spec.required && spec.per100Base <= 0) continue;
      const qty = roundQty(factor * spec.per100Base, spec.unit);
      pushItem(spec.name, qty, spec.unit, spec.required, spec.notes);
    }

    const expectedOutput = Math.round((cnQty + sabQty + dioxQty) * 100) / 100;
    const totalEstimatedCost = Math.round(items.reduce((s, it) => s + it.estimatedCost, 0) * 100) / 100;
    const estimatedCostPerUnit = expectedOutput > 0 ? Math.round((totalEstimatedCost / expectedOutput) * 100) / 100 : 0;
    const margin = Number(options.marginPct || 0);
    const suggestedSalePricePerUnit =
      margin > 0 && estimatedCostPerUnit > 0
        ? Math.round(estimatedCostPerUnit * (1 + margin / 100) * 100) / 100
        : undefined;

    return {
      recipeId: recipe.id,
      recipeName: recipe.nombre,
      baseAmount: Math.round(baseAmount * 100) / 100,
      baseUnit: 'kg',
      expectedOutput,
      outputMin: Math.round(expectedOutput * 0.97 * 100) / 100,
      outputMax: Math.round(expectedOutput * 1.03 * 100) / 100,
      outputUnit: 'kg',
      items,
      totalEstimatedCost,
      estimatedCostPerUnit,
      suggestedSalePricePerUnit,
      warnings
    };
  }

  // Standard Dairy Recipes (Descremado, Calientes, Fríos, Fundidos, Mantequilla, Jocoque, Yogurt)
  // 1. Add base dairy ingredient first
  const baseUnitCost = lookupUnitCost(recipe.baseIngredientName, costMap);
  const roundedBase = roundQty(baseAmount, recipe.baseUnit);
  items.push({
    name: recipe.baseIngredientName,
    quantity: roundedBase,
    unit: recipe.baseUnit,
    scaleDisplay: formatScaleDisplay(roundedBase, recipe.baseUnit),
    required: true,
    unitCost: baseUnitCost,
    estimatedCost: Math.round(roundedBase * baseUnitCost * 100) / 100,
    note: 'Materia prima base'
  });

  const mantequillaSwapKg = recipe.supportsMantequillaExcedente ? Math.max(0, Number(options.mantequillaExcedenteKg) || 0) : 0;
  const pastaKg = recipe.supportsPastaReproceso ? Math.max(0, Number(options.pastaReprocesoKg) || 0) : 0;
  const curdWeightKg = Math.max(0, Number(options.curdWeightKg) || 0);
  let curdSaltGrams: number | undefined;

  for (const spec of recipe.ingredients) {
    // Handle optional groups
    if (spec.optionalGroup === 'leche_polvo' && !options.includeLechePolvo) continue;
    if (spec.optionalGroup === 'mantequilla_excedente') continue; // Handled below if >0
    if (spec.optionalGroup === 'pasta') continue; // Handled below if >0
    if (spec.optionalGroup === 'sal_mantequilla' && options.mantequillaConSal === false) continue;
    if (spec.optionalGroup === 'color_mantequilla' && options.mantequillaConColor === false) continue;
    if (spec.optionalGroup === 'conservador_opcional' && !spec.required) continue;

    let qty = factor * spec.per100Base;
    let isAdjusted = false;
    let note = spec.notes;

    // Swap surplus butter against Grasa vegetal in Mozzarella / Pizzero
    if (mantequillaSwapKg > 0 && normalizeName(spec.name) === normalizeName('Grasa vegetal')) {
      const original = qty;
      qty = Math.max(0, qty - mantequillaSwapKg);
      isAdjusted = true;
      note = `Ajustado por excedente de mantequilla (-${mantequillaSwapKg} kg de ${roundQty(original, 'kg')} kg base)`;
      if (mantequillaSwapKg > original) {
        warnings.push(`El excedente de mantequilla (${mantequillaSwapKg} kg) supera la grasa vegetal estándar (${roundQty(original, 'kg')} kg).`);
      }
    }

    // Optional exact salt override when curd weight is provided
    if (curdWeightKg > 0 && recipe.salPctOfCurd && normalizeName(spec.name).includes('sal refinada')) {
      qty = (curdWeightKg * recipe.salPctOfCurd) / 100;
      curdSaltGrams = Math.round(qty * 1000);
      isAdjusted = true;
      note = `Calculado al ${recipe.salPctOfCurd}% exacto de ${curdWeightKg} kg de cuajada`;
    }

    const rQty = roundQty(qty, spec.unit);
    const uc = lookupUnitCost(spec.name, costMap);
    if (spec.unit === 'pz' && uc > 1500) {
      warnings.push(`Revisa el costo unitario de ${spec.name} ($${uc.toLocaleString('es-MX')}): parece estar por caja/kg en lugar de por pieza (pz).`);
    }

    items.push({
      name: spec.name,
      quantity: rQty,
      unit: spec.unit,
      scaleDisplay: formatScaleDisplay(rQty, spec.unit),
      required: spec.required,
      unitCost: uc,
      estimatedCost: Math.round(rQty * uc * 100) / 100,
      isAdjusted,
      note
    });
  }

  // Add surplus butter line if activated
  if (mantequillaSwapKg > 0) {
    const uc = lookupUnitCost('Mantequilla (ingrediente)', costMap);
    const rQty = roundQty(mantequillaSwapKg, 'kg');
    items.push({
      name: 'Mantequilla (ingrediente)',
      quantity: rQty,
      unit: 'kg',
      scaleDisplay: formatScaleDisplay(rQty, 'kg'),
      required: false,
      unitCost: uc,
      estimatedCost: Math.round(rQty * uc * 100) / 100,
      isAdjusted: true,
      note: 'Excedente de grasa devuelto al lote'
    });
  }

  // Add rework pasta line if activated
  if (pastaKg > 0) {
    const uc = lookupUnitCost('Pasta', costMap);
    const rQty = roundQty(pastaKg, 'kg');
    items.push({
      name: 'Pasta',
      quantity: rQty,
      unit: 'kg',
      scaleDisplay: formatScaleDisplay(rQty, 'kg'),
      required: false,
      unitCost: uc,
      estimatedCost: Math.round(rQty * uc * 100) / 100,
      isAdjusted: true,
      note: 'Reproceso incorporado'
    });
  }

  // Add selected flavorings
  if (options.selectedSaborizantes && options.selectedSaborizantes.length > 0 && recipe.saborizantesSugeridos) {
    for (const sabName of options.selectedSaborizantes) {
      const sSpec = recipe.saborizantesSugeridos.find((s) => s.name === sabName);
      if (!sSpec) continue;
      const rQty = roundQty(factor * sSpec.per100Base, sSpec.unit);
      const uc = lookupUnitCost(sSpec.name, costMap);
      items.push({
        name: sSpec.name,
        quantity: rQty,
        unit: sSpec.unit,
        scaleDisplay: formatScaleDisplay(rQty, sSpec.unit),
        required: false,
        unitCost: uc,
        estimatedCost: Math.round(rQty * uc * 100) / 100,
        note: 'Saborizante / variante seleccionada'
      });
    }
  }

  const expectedOutput = Math.round((factor * recipe.yieldPer100Base + pastaKg) * 100) / 100;
  const outputMin = Math.round((factor * recipe.yieldMinPer100 + pastaKg) * 100) / 100;
  const outputMax = Math.round((factor * recipe.yieldMaxPer100 + pastaKg) * 100) / 100;
  const totalEstimatedCost = Math.round(items.reduce((s, it) => s + it.estimatedCost, 0) * 100) / 100;
  const estimatedCostPerUnit = expectedOutput > 0 ? Math.round((totalEstimatedCost / expectedOutput) * 100) / 100 : 0;

  return {
    recipeId: recipe.id,
    recipeName: recipe.nombre,
    baseAmount: roundedBase,
    baseUnit: recipe.baseUnit,
    expectedOutput,
    outputMin,
    outputMax,
    outputUnit: recipe.outputUnit,
    items,
    totalEstimatedCost,
    estimatedCostPerUnit,
    curdSaltGrams,
    warnings
  };
}

function detectUnitSuggestion(captured: number, expected: number, unit: RecipeUnit): number | undefined {
  if (expected <= 0 || captured <= 0) return undefined;
  const ratio = captured / expected;
  // Captured grams/mL instead of kg/L (approx 1000x)
  if (ratio >= 300 && ratio <= 3000) return roundQty(captured / 1000, unit);
  // Missing one zero after decimal (approx 10x)
  if (ratio >= 5 && ratio <= 20) return roundQty(captured / 10, unit);
  // Captured 100x too high
  if (ratio >= 50 && ratio < 300) return roundQty(captured / 100, unit);
  // Under-captured by 100x-1000x (e.g. 0.1 instead of 100)
  if (ratio <= 0.02) return roundQty(expected, unit);
  return roundQty(expected, unit);
}

export function validateCaptureAgainstRecipe(
  recipe: RecipeDefinition,
  globalAlertParams: AlertParams,
  input: {
    baseAmount: number;
    obtainedAmount?: number;
    ingredients: { nombre: string; cantidad: number }[];
    customCremaNaturalPct?: number;
  },
  costMap: Record<string, number> = {}
): ValidationResult {
  const params: AlertParams = {
    ...globalAlertParams,
    ...(recipe.alertOverrides || {})
  };

  const alerts: CaptureAlert[] = [];
  const byIngredient: Record<string, CaptureAlert> = {};
  const baseAmount = Number(input.baseAmount) || 0;

  if (baseAmount <= 0) {
    return {
      recipeId: recipe.id,
      recipeName: recipe.nombre,
      overallSeverity: 'ok',
      criticalCount: 0,
      warningCount: 0,
      okCount: 0,
      alerts: [],
      byIngredient: {}
    };
  }

  const factor = baseAmount / 100;
  const capturedList = (input.ingredients || []).filter((i) => i.nombre && Number(i.cantidad) > 0);

  // Detect surplus butter present (for Mozzarella/Pizzero total fat check)
  const capturedButter = capturedList.find((i) => normalizeName(i.nombre).includes('mantequilla'));
  const butterKg = capturedButter ? Number(capturedButter.cantidad) : 0;

  let okCount = 0;

  for (const spec of recipe.ingredients) {
    // Skip optional groups unless user actually entered them
    const matched = capturedList.find((c) => ingredientMatches(c.nombre, spec));
    let expected = factor * spec.per100Base;

    // Crema special ratio override
    if (recipe.familyId === 'crema' && recipe.supportsCustomCreamRatio && typeof input.customCremaNaturalPct === 'number') {
      if (normalizeName(spec.name).includes('crema natural')) expected = (baseAmount * input.customCremaNaturalPct) / 100;
      if (normalizeName(spec.name).includes('sabino')) expected = (baseAmount * (100 - input.customCremaNaturalPct)) / 100;
    }

    // Mozzarella / Pizzero: reduce expected Grasa vegetal by surplus butter
    if (recipe.supportsMantequillaExcedente && butterKg > 0 && normalizeName(spec.name) === normalizeName('Grasa vegetal')) {
      expected = Math.max(0, expected - butterKg);
    }

    if (!matched) {
      if (spec.required && params.missingRequiredAlertEnabled && expected > 0) {
        const alert: CaptureAlert = {
          id: `missing_${normalizeName(spec.name)}`,
          severity: 'warning',
          kind: 'missing_required',
          ingredientName: spec.name,
          capturedValue: 0,
          expectedValue: roundQty(expected, spec.unit),
          unit: spec.unit,
          suggestedCorrection: roundQty(expected, spec.unit),
          message: `Falta capturar ${spec.name} (estándar: ${roundQty(expected, spec.unit)} ${spec.unit} / ${formatScaleDisplay(expected, spec.unit)}).`
        };
        alerts.push(alert);
        byIngredient[normalizeName(spec.name)] = alert;
      }
      continue;
    }

    const captured = Number(matched.cantidad) || 0;
    if (expected <= 0) {
      okCount++;
      continue;
    }

    const ratio = captured / expected;
    const minOk = spec.minPer100 ? factor * spec.minPer100 : expected * (1 - params.warningTolerancePct / 100);
    const maxOk = spec.maxPer100 ? factor * spec.maxPer100 : expected * (1 + params.warningTolerancePct / 100);
    const highCrit = spec.unit === 'pz' ? params.cultivoMaxFactorHigh : params.criticalFactorHigh;
    const lowCrit = params.criticalFactorLow;

    const unitCost = lookupUnitCost(spec.name, costMap);
    const costImpactMxn = unitCost > 0 ? Math.round((captured - expected) * unitCost) : undefined;

    if (ratio >= highCrit || ratio <= lowCrit) {
      const suggestion = detectUnitSuggestion(captured, expected, spec.unit);
      const isUnitJump = ratio >= 5 || ratio <= 0.05;
      const alert: CaptureAlert = {
        id: `crit_${normalizeName(spec.name)}`,
        severity: 'critical',
        kind: isUnitJump ? 'unit_error' : 'ingredient_ratio',
        ingredientName: matched.nombre,
        capturedValue: captured,
        expectedValue: roundQty(expected, spec.unit),
        unit: spec.unit,
        factor: Math.round(ratio * 10) / 10,
        suggestedCorrection: suggestion,
        costImpactMxn,
        message:
          ratio >= highCrit
            ? `Posible error de unidad en ${matched.nombre}: capturaste ${captured} ${spec.unit} (${Math.round(ratio * 10) / 10}× arriba del estándar ${roundQty(expected, spec.unit)} ${spec.unit} / ${formatScaleDisplay(expected, spec.unit)}).${costImpactMxn && costImpactMxn > 50 ? ` Impacto estimado: +$${costImpactMxn.toLocaleString('es-MX')}.` : ''}`
            : `Posible sub-captura en ${matched.nombre}: capturaste ${captured} ${spec.unit}, pero el estándar para ${baseAmount} ${recipe.baseUnit} es ${roundQty(expected, spec.unit)} ${spec.unit} (${formatScaleDisplay(expected, spec.unit)}).`
      };
      alerts.push(alert);
      byIngredient[normalizeName(matched.nombre)] = alert;
    } else if (captured < minOk || captured > maxOk) {
      const pctDiff = Math.round((ratio - 1) * 100);
      const sign = pctDiff > 0 ? '+' : '';
      const alert: CaptureAlert = {
        id: `warn_${normalizeName(spec.name)}`,
        severity: 'warning',
        kind: 'ingredient_ratio',
        ingredientName: matched.nombre,
        capturedValue: captured,
        expectedValue: roundQty(expected, spec.unit),
        unit: spec.unit,
        factor: Math.round(ratio * 100) / 100,
        suggestedCorrection: roundQty(expected, spec.unit),
        costImpactMxn,
        message: `${matched.nombre}: ${captured} ${spec.unit} (${sign}${pctDiff}% respecto al estándar ${roundQty(expected, spec.unit)} ${spec.unit} / ${formatScaleDisplay(expected, spec.unit)}).`
      };
      alerts.push(alert);
      byIngredient[normalizeName(matched.nombre)] = alert;
    } else {
      okCount++;
      byIngredient[normalizeName(matched.nombre)] = {
        id: `ok_${normalizeName(spec.name)}`,
        severity: 'ok',
        kind: 'ingredient_ratio',
        ingredientName: matched.nombre,
        capturedValue: captured,
        expectedValue: roundQty(expected, spec.unit),
        unit: spec.unit,
        message: `Dentro de estándar (${formatScaleDisplay(expected, spec.unit)})`
      };
    }
  }

  // Validate output yield if obtainedAmount is entered
  const obtained = Number(input.obtainedAmount) || 0;
  if (params.yieldAlertEnabled && obtained > 0 && recipe.yieldPer100Base > 0) {
    const actualPer100 = (obtained / baseAmount) * 100;
    const expectedOutput = roundQty(factor * recipe.yieldPer100Base, recipe.outputUnit);
    const minOut = roundQty(factor * recipe.yieldMinPer100, recipe.outputUnit);
    const maxOut = roundQty(factor * recipe.yieldMaxPer100, recipe.outputUnit);

    if (actualPer100 > recipe.yieldMaxPer100 * 1.8 || actualPer100 < recipe.yieldMinPer100 * 0.45) {
      alerts.push({
        id: 'yield_critical',
        severity: 'critical',
        kind: 'yield_out_of_range',
        capturedValue: obtained,
        expectedValue: expectedOutput,
        unit: recipe.outputUnit,
        message: `Rendimiento extremo (${actualPer100.toFixed(1)} ${recipe.outputUnit}/100 ${recipe.baseUnit}): capturaste ${obtained} ${recipe.outputUnit} cuando lo normal es ${minOut}–${maxOut} ${recipe.outputUnit}. Verifica litros de entrada o peso obtenido.`
      });
    } else if (actualPer100 < recipe.yieldMinPer100 || actualPer100 > recipe.yieldMaxPer100) {
      alerts.push({
        id: 'yield_warning',
        severity: 'warning',
        kind: 'yield_out_of_range',
        capturedValue: obtained,
        expectedValue: expectedOutput,
        unit: recipe.outputUnit,
        message: `Rendimiento fuera de rango habitual (${actualPer100.toFixed(1)} ${recipe.outputUnit}/100 ${recipe.baseUnit}; rango normal ${recipe.yieldMinPer100}–${recipe.yieldMaxPer100}). Esperado: ~${expectedOutput} ${recipe.outputUnit}.`
      });
    } else {
      okCount++;
    }
  }

  const criticalCount = alerts.filter((a) => a.severity === 'critical').length;
  const warningCount = alerts.filter((a) => a.severity === 'warning').length;
  const overallSeverity: AlertSeverity =
    criticalCount > 0 ? 'critical' : warningCount > 0 ? 'warning' : 'ok';

  return {
    recipeId: recipe.id,
    recipeName: recipe.nombre,
    overallSeverity,
    criticalCount,
    warningCount,
    okCount,
    alerts,
    byIngredient
  };
}
