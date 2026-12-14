import fs from 'fs';
import path from 'path';
import { getProductionConfig } from './productionService.ts';
import {
  syncRecipesToGoogleSheet,
  loadRecipesFromGoogleSheet,
  RECIPES_SPREADSHEET_URL
} from './recipesSheetService.ts';
import type {
  RecipesConfigFile,
  RecipeDefinition,
  AlertParams,
  CalculatorOptions
} from '../src/lib/recipeEngine.ts';
import {
  calculateRecipe,
  validateCaptureAgainstRecipe
} from '../src/lib/recipeEngine.ts';

const RECIPES_CONFIG_FILE = path.join(process.cwd(), 'server', 'recipesConfig.json');
let _lastSheetUrl = RECIPES_SPREADSHEET_URL;

export function loadRecipesConfig(): RecipesConfigFile {
  if (!fs.existsSync(RECIPES_CONFIG_FILE)) {
    throw new Error('No se encontró server/recipesConfig.json');
  }
  const raw = fs.readFileSync(RECIPES_CONFIG_FILE, 'utf8');
  return JSON.parse(raw) as RecipesConfigFile;
}

export function saveRecipesConfig(next: RecipesConfigFile, updatedBy: string): RecipesConfigFile {
  if (!next || !Array.isArray(next.recipes) || !next.alertParams) {
    throw new Error('Estructura de recetas o parámetros de alerta inválida.');
  }

  const ap: AlertParams = {
    warningTolerancePct: Math.min(100, Math.max(5, Number(next.alertParams.warningTolerancePct) || 20)),
    criticalFactorHigh: Math.min(20, Math.max(1.5, Number(next.alertParams.criticalFactorHigh) || 3)),
    criticalFactorLow: Math.min(0.8, Math.max(0.01, Number(next.alertParams.criticalFactorLow) || 0.25)),
    cultivoMaxFactorHigh: Math.min(10, Math.max(1.2, Number(next.alertParams.cultivoMaxFactorHigh) || 2)),
    yieldAlertEnabled: next.alertParams.yieldAlertEnabled !== false,
    missingRequiredAlertEnabled: next.alertParams.missingRequiredAlertEnabled !== false,
    requireReasonOnCritical: next.alertParams.requireReasonOnCritical !== false
  };

  const sanitized: RecipesConfigFile = {
    version: (Number(next.version) || 1) + 1,
    updatedAt: new Date().toISOString(),
    updatedBy,
    alertParams: ap,
    recipes: next.recipes
      .map((r: RecipeDefinition) => ({
        ...r,
        yieldPer100Base: Math.max(0.1, Number(r.yieldPer100Base) || 10),
        yieldMinPer100: Math.max(0.1, Number(r.yieldMinPer100) || 5),
        yieldMaxPer100: Math.max(0.1, Number(r.yieldMaxPer100) || 20),
        defaultBatchSize: Math.max(1, Number(r.defaultBatchSize) || 100),
        ingredients: (r.ingredients || [])
          .map((ing) => ({
            ...ing,
            name: String(ing.name || '').trim(),
            per100Base: Math.max(0, Number(ing.per100Base) || 0),
            unit: ing.unit === 'lt' || ing.unit === 'pz' ? ing.unit : 'kg',
            required: Boolean(ing.required)
          }))
          .filter((ing) => ing.name.length > 0)
      }))
  };

  fs.writeFileSync(RECIPES_CONFIG_FILE, JSON.stringify(sanitized, null, 2), 'utf8');
  return sanitized;
}

export async function saveRecipesConfigAndSync(next: RecipesConfigFile, updatedBy: string) {
  const saved = saveRecipesConfig(next, updatedBy);
  const sheetSync = await syncRecipesToGoogleSheet(saved);
  if (sheetSync.success && sheetSync.sheetUrl) {
    _lastSheetUrl = sheetSync.sheetUrl;
  }
  return { saved, sheetSync };
}

export async function forceSyncRecipesToSheet() {
  const cfg = loadRecipesConfig();
  const sheetSync = await syncRecipesToGoogleSheet(cfg);
  if (sheetSync.success && sheetSync.sheetUrl) {
    _lastSheetUrl = sheetSync.sheetUrl;
  }
  return sheetSync;
}

export async function initRecipesOnStartup(): Promise<void> {
  try {
    const localCfg = loadRecipesConfig();
    const remoteCfg = await loadRecipesFromGoogleSheet();
    if (remoteCfg && (Number(remoteCfg.version) || 0) >= (Number(localCfg.version) || 0)) {
      fs.writeFileSync(RECIPES_CONFIG_FILE, JSON.stringify(remoteCfg, null, 2), 'utf8');
      console.log(`[Recipes] Cargadas ${remoteCfg.recipes.length} recetas estándar (v${remoteCfg.version}) desde Google Sheets.`);
    } else {
      const res = await syncRecipesToGoogleSheet(localCfg);
      if (res.success) {
        _lastSheetUrl = res.sheetUrl;
        console.log(`[Recipes] Sembradas ${res.rowsWritten} filas en Google Sheets (Recetas_Estandar y Parametros_Alertas).`);
      }
    }
  } catch (err: any) {
    console.warn('[Recipes] initRecipesOnStartup warning:', err?.message || err);
  }
}

export function buildIngredientCostMap(): Record<string, number> {
  const cfg = getProductionConfig();
  const map: Record<string, number> = {};
  for (const ing of cfg.ingredients || []) {
    if (ing?.name) {
      map[ing.name] = Number(ing.unitCost) || 0;
    }
  }
  return map;
}

export function getRecipesPayload() {
  const cfg = loadRecipesConfig();
  const costMap = buildIngredientCostMap();
  return {
    ...cfg,
    costMap,
    sheetUrl: _lastSheetUrl
  };
}

export function calculateRecipeById(recipeId: string, options: CalculatorOptions) {
  const cfg = loadRecipesConfig();
  const recipe = cfg.recipes.find((r) => r.id === recipeId);
  if (!recipe) {
    throw new Error(`Receta no encontrada: ${recipeId}`);
  }
  const costMap = buildIngredientCostMap();
  return calculateRecipe(recipe, options, costMap);
}

export function validateCaptureById(
  recipeId: string,
  input: {
    baseAmount: number;
    obtainedAmount?: number;
    ingredients: { nombre: string; cantidad: number }[];
    customCremaNaturalPct?: number;
  }
) {
  const cfg = loadRecipesConfig();
  const recipe = cfg.recipes.find((r) => r.id === recipeId);
  if (!recipe) {
    throw new Error(`Receta no encontrada: ${recipeId}`);
  }
  const costMap = buildIngredientCostMap();
  return validateCaptureAgainstRecipe(recipe, cfg.alertParams, input, costMap);
}
