import fs from 'fs';
import path from 'path';
import { getProductionConfig } from './productionService.ts';
import {
  RecipesConfigFile,
  RecipeDefinition,
  AlertParams,
  CalculatorOptions,
  calculateRecipe,
  validateCaptureAgainstRecipe
} from '../src/lib/recipeEngine.ts';

const RECIPES_CONFIG_FILE = path.join(process.cwd(), 'server', 'recipesConfig.json');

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

  // Sanitize alertParams bounds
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
    recipes: next.recipes.map((r: RecipeDefinition) => ({
      ...r,
      yieldPer100Base: Math.max(0.1, Number(r.yieldPer100Base) || 10),
      yieldMinPer100: Math.max(0.1, Number(r.yieldMinPer100) || 5),
      yieldMaxPer100: Math.max(0.1, Number(r.yieldMaxPer100) || 20),
      defaultBatchSize: Math.max(1, Number(r.defaultBatchSize) || 100),
      ingredients: (r.ingredients || []).map((ing) => ({
        ...ing,
        name: String(ing.name || '').trim(),
        per100Base: Math.max(0, Number(ing.per100Base) || 0),
        unit: ing.unit === 'lt' || ing.unit === 'pz' ? ing.unit : 'kg',
        required: Boolean(ing.required)
      })).filter((ing) => ing.name.length > 0)
    }))
  };

  fs.writeFileSync(RECIPES_CONFIG_FILE, JSON.stringify(sanitized, null, 2), 'utf8');
  return sanitized;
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
    costMap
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
