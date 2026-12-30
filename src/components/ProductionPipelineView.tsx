import React, { useState, useEffect, useMemo } from 'react';
import { apiFetch } from '../lib/api';
import { AppState } from '../types';
import { buildLecheLaEstrellaLot } from '../utils/milkLot';
import {
  RecipesConfigFile,
  validateCaptureAgainstRecipe,
  normalizeName,
  formatScaleDisplay
} from '../lib/recipeEngine';
import type { CalculatorPrefillPayload } from './RecipeCalculatorView';
import CostingCorrectionTab from './CostingCorrectionTab';
import {
  Milk,
  Flame,
  Snowflake,
  Sparkles,
  PackageCheck,
  Search,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  ArrowRight,
  Clock,
  Scale,
  Plus,
  Trash2,
  Boxes,
  GitBranch,
  Settings,
  Save,
  CloudUpload,
  Check,
  X,
  Calculator,
  ShieldAlert,
  Wrench
} from 'lucide-react';

interface ProductionPipelineViewProps {
  role: string;
  user?: any;
  state?: AppState;
  calculatorPrefill?: CalculatorPrefillPayload | null;
  onClearCalculatorPrefill?: () => void;
  onOpenCalculator?: () => void;
}

const STANDARD_INSUMOS_LIST = [
  'Leche en polvo', 'Cuajo', 'Sal refinada', 'C. Calcio', 'Ácido Cítrico',
  'Sorbato', 'Benzoato', 'Citrato', 'Natamicina', 'Estabilizante',
  'Núcleo', 'Grasa Vegetal', 'Sabino', 'Inagel', 'Dióxido', 'Agua purificada',
  'Mix yogurt', 'P. Titanium', 'Sabor', 'Fáxil', 'Azucar', 'Cultivo', 'Mermelada', 'Chipotle',
  'Chiltepín', 'Jalapeño', 'Habanero', 'Jamón', 'Cebolla', 'Colorante'
];

const RANCHO_PRESETS = ['Rancho La Estrella', 'Compra Externa (Otro Rancho)'];

function normalizeStr(s: string): string {
  return (s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

export default function ProductionPipelineView({
  role,
  user,
  calculatorPrefill,
  onClearCalculatorPrefill,
  onOpenCalculator
}: ProductionPipelineViewProps) {
  const isSupervisorOrAdmin = ['admin', 'gerencia', 'supervisor_produccion'].includes(role);
  const isGerenciaOrAdmin = ['admin', 'gerencia'].includes(role);
  const todayStr = new Date().toISOString().slice(0, 10);

  // Main tabs
  const [mainTab, setMainTab] = useState<'planta' | 'trazabilidad' | 'inventario' | 'costos'>('planta');
  const [recosteoTargetLot, setRecosteoTargetLot] = useState<string | null>(null);
  const [activePhase, setActivePhase] = useState<'recepcion_leche' | 'descremado' | 'base' | 'especializacion' | 'empaque'>('base');

  // Data from backend
  const [pipeline, setPipeline] = useState<any>(null);
  const [config, setConfig] = useState<any>({ categories: [], ingredients: [], skus: [] });
  const [ingredientLotsMap, setIngredientLotsMap] = useState<Record<string, { loteOrigen: string; proveedor: string; fechaCompra: string; fechaCaducidad?: string }[]>>({});
  const [odooCatalog, setOdooCatalog] = useState<any>({ products: [] });
  const [odooInventory, setOdooInventory] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error' | 'info'; text: string } | null>(null);

  // ==========================
  // PHASE 0: RECEPCIÓN LECHE / TERMO (LT-REC-03)
  // ==========================
  const [recFecha, setRecFecha] = useState(todayStr);
  const [recHora, setRecHora] = useState(new Date().toTimeString().slice(0, 5));
  const [recRanchoMode, setRecRanchoMode] = useState<'Rancho La Estrella' | 'otro'>('Rancho La Estrella');
  const [recOtroRancho, setRecOtroRancho] = useState('');
  const [recLoteOrigen, setRecLoteOrigen] = useState('');
  const [recLitros, setRecLitros] = useState('');
  const [recDestino, setRecDestino] = useState<'termo' | 'pasteurizado' | 'directo_tina'>('termo');
  const [recTermoNumero, setRecTermoNumero] = useState('Termo 1');
  const [recTempC, setRecTempC] = useState('3.8');
  const [recAlcohol, setRecAlcohol] = useState('Negativo');
  const [recAcidez, setRecAcidez] = useState('15');
  const [recDensidad, setRecDensidad] = useState('1.031');
  const [recGrasa, setRecGrasa] = useState('');
  const [recAntibioticos, setRecAntibioticos] = useState('Negativo');
  const [recNotas, setRecNotas] = useState('');

  // ==========================
  // PHASE 1: DESCREMADO STATE
  // ==========================
  const [descFecha, setDescFecha] = useState(todayStr);
  const [descTermoLotId, setDescTermoLotId] = useState('');
  const [descLoteOrigenLeche, setDescLoteOrigenLeche] = useState('');
  const [descRanchoMode, setDescRanchoMode] = useState<'Rancho La Estrella' | 'otro'>('Rancho La Estrella');
  const [descOtroRancho, setDescOtroRancho] = useState('');
  const [descEnteraLts, setDescEnteraLts] = useState('');
  const [descDescremadaLts, setDescDescremadaLts] = useState('');
  const [descCremaKg, setDescCremaKg] = useState('');
  const [descTermoIni, setDescTermoIni] = useState('');
  const [descTermoFin, setDescTermoFin] = useState('');
  const [descPhAntes, setDescPhAntes] = useState('');
  const [descPhDespues, setDescPhDespues] = useState('');
  const [descNotas, setDescNotas] = useState('');

  // ==========================
  // PHASE 2: BASE / PASTA STATE (7 LÍNEAS)
  // ==========================
  const [baseFecha, setBaseFecha] = useState(todayStr);
  const [baseFamilia, setBaseFamilia] = useState<string>('calientes');
  const [baseOrigenDescremado, setBaseOrigenDescremado] = useState<string>('');
  const [baseRamaDescremado, setBaseRamaDescremado] = useState<'crema' | 'leche_descremada'>('leche_descremada');
  const [baseCantPadre, setBaseCantPadre] = useState('');
  const [baseBotesCount, setBaseBotesCount] = useState<number>(1);
  const [baseKgPorBote, setBaseKgPorBote] = useState<string>('80');
  const [baseTermoLotId, setBaseTermoLotId] = useState('');
  const [baseLitrosTermo, setBaseLitrosTermo] = useState('');
  const [baseLoteOrigenLeche, setBaseLoteOrigenLeche] = useState('');
  const [baseRanchoMode, setBaseRanchoMode] = useState<'Rancho La Estrella' | 'otro'>('Rancho La Estrella');
  const [baseOtroRancho, setBaseOtroRancho] = useState('');
  const [baseLecheEnteraLts, setBaseLecheEnteraLts] = useState('');
  const [baseCantidadObtenida, setBaseCantidadObtenida] = useState('');
  const [baseSuero, setBaseSuero] = useState('');
  const [baseMerma, setBaseMerma] = useState('');
  const [baseAcidez, setBaseAcidez] = useState('');
  const [basePhAntes, setBasePhAntes] = useState('');
  const [basePhDespues, setBasePhDespues] = useState('');
  const [baseInsumos, setBaseInsumos] = useState<{ nombre: string; cantidad: string; loteOrigen: string; origen: string }[]>([
    { nombre: 'Cloruro de Calcio', cantidad: '', loteOrigen: '', origen: 'TASSA' },
    { nombre: 'Cuajo', cantidad: '', loteOrigen: '', origen: 'TASSA' },
    { nombre: 'Sal Refinada', cantidad: '', loteOrigen: '', origen: 'TASSA' }
  ]);
  const [baseNotas, setBaseNotas] = useState('');
  const [recipesConfig, setRecipesConfig] = useState<RecipesConfigFile | null>(null);
  const [baseRecipeId, setBaseRecipeId] = useState<string>('cheddar');
  const [baseCustomCremaPct, setBaseCustomCremaPct] = useState<number | undefined>(undefined);
  const [baseAlertReason, setBaseAlertReason] = useState('');
  const [descAlertReason, setDescAlertReason] = useState('');

  // Control Yogurt 5 Momentos (LT-PRO-04): Momento 1 (Base) + Modal M2/M3 (Fermentado/Frío 4°C)
  const [yogHoraRec, setYogHoraRec] = useState('');
  const [yogAcidezD, setYogAcidezD] = useState('');
  const [yogTempLlegada, setYogTempLlegada] = useState('');
  const [yogHora60, setYogHora60] = useState('');
  const [yogHora70, setYogHora70] = useState('');
  const [yogTempHomo, setYogTempHomo] = useState('73');
  const [yogRpmHomo, setYogRpmHomo] = useState('1800');
  const [yogHoraPastIni, setYogHoraPastIni] = useState('');
  const [yogHoraPastFin, setYogHoraPastFin] = useState('');
  const [yogTempPast, setYogTempPast] = useState('78');
  const [yogHora44, setYogHora44] = useState('');
  const [yogTempInoc, setYogTempInoc] = useState('44');

  const [yogModalLot, setYogModalLot] = useState<any>(null);
  const [yogModalReadings, setYogModalReadings] = useState<{ lapso: string; hora: string; tempC: string; ph: string; observacion: string }[]>([]);
  const [yogModalCorteFechaHora, setYogModalCorteFechaHora] = useState('');
  const [yogModalCortePh, setYogModalCortePh] = useState('');
  const [yogModalFrioEntrada, setYogModalFrioEntrada] = useState('');
  const [yogModalFrio4C, setYogModalFrio4C] = useState('');
  const [yogModalFrioTemp, setYogModalFrioTemp] = useState('');
  const [yogModalFinalKg, setYogModalFinalKg] = useState('');

  // Control Quesos Calientes (LT-PRO-03): Acidez inicial, 6 tomas temp. con fecha/hora, Etapas 1-3 + Modal
  const makeEmptyCalTomas = () =>
    Array.from({ length: 6 }, (_, i) => ({ toma: i + 1, fecha: todayStr, hora: '', tempC: '', etapa: '' }));
  const [calAcidezIni, setCalAcidezIni] = useState('');
  const [calTempIni, setCalTempIni] = useState('');
  const [calPhIni, setCalPhIni] = useState('');
  const [calProdIni, setCalProdIni] = useState('');
  const [calProdFin, setCalProdFin] = useState('');
  const [calPrensaIni, setCalPrensaIni] = useState('');
  const [calPrensaFin, setCalPrensaFin] = useState('');
  const [calReposoIni, setCalReposoIni] = useState('');
  const [calReposoFin, setCalReposoFin] = useState('');
  const [calTomas, setCalTomas] = useState<{ toma: number; fecha: string; hora: string; tempC: string; etapa: string }[]>(makeEmptyCalTomas);

  const [calModalLot, setCalModalLot] = useState<any>(null);
  const [calModalProdIni, setCalModalProdIni] = useState('');
  const [calModalProdFin, setCalModalProdFin] = useState('');
  const [calModalPrensaIni, setCalModalPrensaIni] = useState('');
  const [calModalPrensaFin, setCalModalPrensaFin] = useState('');
  const [calModalPesoPrensa, setCalModalPesoPrensa] = useState('');
  const [calModalReposoIni, setCalModalReposoIni] = useState('');
  const [calModalReposoFin, setCalModalReposoFin] = useState('');
  const [calModalTempCamara, setCalModalTempCamara] = useState('');
  const [calModalPesoReposo, setCalModalPesoReposo] = useState('');
  const [calModalTomas, setCalModalTomas] = useState<{ toma: number; fecha: string; hora: string; tempC: string; etapa: string }[]>(makeEmptyCalTomas);

  // Control Quesos Fundidos (LT-PRO-06): pH antes/hilado/después + registro constante de temperaturas + Modal
  const FUNDIDOS_DEFAULT_STAGES = [
    'Recepción / inicio',
    'Cuajado',
    'Cocción / agitado',
    'Acidif. / reposo',
    'Agua / fundido',
    'Pasta / hilado',
    'Enfriado / agua fría',
    'Cámara / salida'
  ];
  const makeEmptyFundTomas = () =>
    FUNDIDOS_DEFAULT_STAGES.slice(0, 6).map((etapa, i) => ({
      toma: i + 1,
      fecha: todayStr,
      hora: '',
      tempC: '',
      etapa
    }));
  const [fundPhHilado, setFundPhHilado] = useState('');
  const [fundTempFundido, setFundTempFundido] = useState('');
  const [fundTomas, setFundTomas] = useState<{ toma: number; fecha: string; hora: string; tempC: string; etapa: string }[]>(makeEmptyFundTomas);

  const [fundModalLot, setFundModalLot] = useState<any>(null);
  const [fundModalPhAntes, setFundModalPhAntes] = useState('');
  const [fundModalPhHilado, setFundModalPhHilado] = useState('');
  const [fundModalPhDespues, setFundModalPhDespues] = useState('');
  const [fundModalTempFundido, setFundModalTempFundido] = useState('');
  const [fundModalTomas, setFundModalTomas] = useState<{ toma: number; fecha: string; hora: string; tempC: string; etapa: string }[]>(makeEmptyFundTomas);

  // Etapa 4 Especialización (Maduración)
  const [espFechaHoraIni, setEspFechaHoraIni] = useState('');
  const [espFechaHoraFin, setEspFechaHoraFin] = useState('');
  const [espProcesoDif, setEspProcesoDif] = useState('');

  // ==========================
  // PHASE 3: ESPECIALIZACIÓN STATE
  // ==========================
  const [espParentId, setEspParentId] = useState('');
  const [espFecha, setEspFecha] = useState(todayStr);
  const [espSubtipoId, setEspSubtipoId] = useState('');
  const [espSabor, setEspSabor] = useState('');
  const [espCantAsignada, setEspCantAsignada] = useState('');
  const [espKgInicial, setEspKgInicial] = useState('');
  const [espInsumos, setEspInsumos] = useState<{ nombre: string; cantidad: string; loteOrigen: string; origen: string }[]>([]);
  const [espNotas, setEspNotas] = useState('');
  const [desueradoModalLot, setDesueradoModalLot] = useState<any>(null);
  const [desueradoNewKg, setDesueradoNewKg] = useState('');
  const [desueradoMermaKg, setDesueradoMermaKg] = useState('');
  const [desueradoNotas, setDesueradoNotas] = useState('');

  useEffect(() => {
    if (!desueradoModalLot) {
      setDesueradoMermaKg('');
      return;
    }
    const kgAntes = Number(desueradoModalLot.kgAntesDesuerado) || Number(desueradoModalLot.cantidadInicial) || 0;
    const kgActual = Number(desueradoModalLot.cantidadInicial) || 0;
    const mermaInit = Math.max(0, Number((kgAntes - kgActual).toFixed(3)));
    setDesueradoMermaKg(mermaInit > 0 ? String(mermaInit) : '');
  }, [desueradoModalLot]);

  // ==========================
  // PHASE 4: EMPAQUE + ODOO STATE
  // ==========================
  const [empParentId, setEmpParentId] = useState('');
  const [empFecha, setEmpFecha] = useState(todayStr);
  const [empRows, setEmpRows] = useState<{
    producto: string;
    odooId?: number;
    peso: number;
    piezas: string;
    empaques: string[];
    etiqueta: string;
    adicionales: string[];
  }[]>([]);
  const [empAdicionalesKg, setEmpAdicionalesKg] = useState<Record<string, string>>({});
  const [empAdicionalesLotes, setEmpAdicionalesLotes] = useState<Record<string, { loteOrigen: string; origen: string }>>({});
  const [empBolsaLote, setEmpBolsaLote] = useState('');
  const [empEtiquetaLote, setEmpEtiquetaLote] = useState('');
  const [empAutoSyncOdoo, setEmpAutoSyncOdoo] = useState(true);
  const [empShowAllSkus, setEmpShowAllSkus] = useState(false);
  const [empNotas, setEmpNotas] = useState('');

  // ==========================
  // TRACEABILITY & INVENTORY & COSTS STATE
  // ==========================
  const [traceQuery, setTraceQuery] = useState('');
  const [traceResults, setTraceResults] = useState<any[]>([]);
  const [invSearch, setInvSearch] = useState('');
  const [costSearch, setCostSearch] = useState('');
  const [editableIngredients, setEditableIngredients] = useState<any[]>([]);
  const [retryingLotId, setRetryingLotId] = useState<string | null>(null);

  const loadAllData = async () => {
    setLoading(true);
    try {
      const [pipeRes, cfgRes, catRes, lotsRes, recRes] = await Promise.all([
        apiFetch('/api/production/pipeline/state'),
        apiFetch('/api/production/config'),
        apiFetch('/api/production/odoo-catalog'),
        apiFetch('/api/production/ingredient-lots'),
        apiFetch('/api/production/recipes')
      ]);
      if (pipeRes.ok) setPipeline(await pipeRes.json());
      if (cfgRes.ok) {
        const c = await cfgRes.json();
        setConfig(c);
        setEditableIngredients(c.ingredients || []);
      }
      if (catRes.ok) setOdooCatalog(await catRes.json());
      if (lotsRes.ok) setIngredientLotsMap(await lotsRes.json());
      if (recRes.ok) {
        const recData = await recRes.json();
        if (recData?.recipes) {
          setRecipesConfig({
            version: recData.version || 1,
            updatedAt: recData.updatedAt || '',
            updatedBy: recData.updatedBy || '',
            alertParams: recData.alertParams,
            recipes: recData.recipes
          });
        }
      }
    } catch (e) {
      console.error('Error loading production pipeline:', e);
    } finally {
      setLoading(false);
    }
  };

  // Helper: obtener sugerencias de lotes comprados para un insumo
  const getLotSuggestionsFor = (ingName: string) => {
    if (!ingName) return [];
    if (ingredientLotsMap[ingName]) return ingredientLotsMap[ingName];
    const norm = normalizeStr(ingName);
    const key = Object.keys(ingredientLotsMap).find((k) => normalizeStr(k) === norm);
    return key ? ingredientLotsMap[key] : [];
  };

  // Cargar plantilla de ingredientes desde la receta de la familia seleccionada
  const applyFamilyRecipeTemplate = (famId: string) => {
    const fam = (pipeline?.families || []).find((f: any) => f.id === famId);
    if (fam?.insumosSugeridos?.length) {
      setBaseInsumos(
        fam.insumosSugeridos.slice(0, 6).map((s: any) => {
          const sug = getLotSuggestionsFor(s.nombre)[0];
          return {
            nombre: s.nombre,
            cantidad: '',
            loteOrigen: sug?.loteOrigen || '',
            origen: sug?.proveedor || s.origenDefault || ''
          };
        })
      );
    }
  };

  const loadOdooInventory = async () => {
    try {
      const res = await apiFetch('/api/production/inventory');
      if (res.ok) {
        const data = await res.json();
        setOdooInventory(Array.isArray(data) ? data : []);
      }
    } catch {}
  };

  useEffect(() => {
    loadAllData();
  }, []);

  useEffect(() => {
    if (mainTab === 'inventario' && odooInventory.length === 0) {
      loadOdooInventory();
    }
  }, [mainTab]);

  // Ingredient cost lookup
  const costMap = useMemo(() => {
    const m: Record<string, number> = {};
    (config.ingredients || []).forEach((ing: any) => {
      m[ing.name] = Number(ing.unitCost) || 0;
    });
    return m;
  }, [config.ingredients]);

  // Recetas disponibles para la línea seleccionada en Fase 2
  const baseRecipesForFamily = useMemo(() => {
    if (!recipesConfig) return [];
    return recipesConfig.recipes.filter((r) => r.familyId === baseFamilia);
  }, [recipesConfig, baseFamilia]);

  const activeBaseRecipe = useMemo(() => {
    if (!recipesConfig) return null;
    return (
      baseRecipesForFamily.find((r) => r.id === baseRecipeId) ||
      baseRecipesForFamily[0] ||
      null
    );
  }, [recipesConfig, baseRecipesForFamily, baseRecipeId]);

  useEffect(() => {
    if (baseRecipesForFamily.length > 0 && !baseRecipesForFamily.some((r) => r.id === baseRecipeId)) {
      setBaseRecipeId(baseRecipesForFamily[0].id);
      setBaseCustomCremaPct(undefined);
    }
  }, [baseRecipesForFamily, baseRecipeId]);

  // Recibir datos precargados desde la Calculadora de Recetas
  useEffect(() => {
    if (!calculatorPrefill) return;
    setMainTab('planta');
    if (calculatorPrefill.familyId === 'descremado') {
      setActivePhase('descremado');
      setDescEnteraLts(String(calculatorPrefill.baseAmount || ''));
      setDescCremaKg(String(calculatorPrefill.expectedOutput || ''));
      setFeedback({
        type: 'info',
        text: `Calculadora cargada en Descremado: ${calculatorPrefill.baseAmount} L (esperado ~${calculatorPrefill.expectedOutput} kg crema). Verifica pesos reales y lote de leche.`
      });
    } else {
      setActivePhase('base');
      setBaseFamilia(calculatorPrefill.familyId);
      setBaseRecipeId(calculatorPrefill.recipeId);
      setBaseCustomCremaPct(calculatorPrefill.customCremaNaturalPct);
      if (calculatorPrefill.familyId === 'crema' || calculatorPrefill.familyId === 'mantequilla') {
        setBaseRamaDescremado('crema');
        setBaseCantPadre(String(calculatorPrefill.baseAmount || ''));
      } else if (calculatorPrefill.recipeId === 'mozzarella' || calculatorPrefill.recipeId === 'pizzero') {
        setBaseRamaDescremado('leche_descremada');
        setBaseCantPadre(String(calculatorPrefill.baseAmount || ''));
        setBaseLecheEnteraLts(String(calculatorPrefill.baseAmount || ''));
      } else {
        setBaseOrigenDescremado('');
        setBaseLecheEnteraLts(String(calculatorPrefill.baseAmount || ''));
      }
      setBaseInsumos(
        calculatorPrefill.ingredients.map((item) => {
          const sug = getLotSuggestionsFor(item.nombre)[0];
          return {
            nombre: item.nombre,
            cantidad: item.cantidad,
            loteOrigen: sug?.loteOrigen || '',
            origen: sug?.proveedor || ''
          };
        })
      );
      if (calculatorPrefill.extraNotes) {
        setBaseNotas(calculatorPrefill.extraNotes);
        setBaseAlertReason(calculatorPrefill.extraNotes);
      }
      setFeedback({
        type: 'info',
        text: `Receta "${calculatorPrefill.recipeName}" precargada desde la Calculadora (${calculatorPrefill.baseAmount} ${calculatorPrefill.baseUnit}). Ajusta si pesaste diferente y captura los Lotes de Origen.`
      });
    }
    onClearCalculatorPrefill?.();
  }, [calculatorPrefill]);

  // Validación en vivo — Fase 1 Descremado
  const descremadoValidation = useMemo(() => {
    if (!recipesConfig) return null;
    const rec = recipesConfig.recipes.find((r) => r.id === 'descremado');
    if (!rec) return null;
    const baseAmt = Number(descEnteraLts) || 0;
    const obtAmt = Number(descCremaKg) || 0;
    if (baseAmt <= 0 || obtAmt <= 0) return null;
    return validateCaptureAgainstRecipe(
      rec,
      recipesConfig.alertParams,
      { baseAmount: baseAmt, obtainedAmount: obtAmt, ingredients: [] },
      costMap
    );
  }, [recipesConfig, descEnteraLts, descCremaKg, costMap]);

  // Validación en vivo — Fase 2 Base / Pasta
  const baseValidation = useMemo(() => {
    if (!recipesConfig || !activeBaseRecipe) return null;
    let baseAmt = 0;
    if (activeBaseRecipe.familyId === 'crema') {
      const cn = baseInsumos
        .filter((i) => normalizeName(i.nombre).includes('crema natural'))
        .reduce((s, i) => s + (Number(i.cantidad) || 0), 0);
      const sab = baseInsumos
        .filter((i) => normalizeName(i.nombre).includes('sabino'))
        .reduce((s, i) => s + (Number(i.cantidad) || 0), 0);
      baseAmt = cn + sab > 0 ? cn + sab : Number(baseCantPadre) || Number(baseCantidadObtenida) || 0;
    } else if (activeBaseRecipe.familyId === 'mantequilla') {
      baseAmt = Number(baseCantPadre) || Number(baseLecheEnteraLts) || 0;
    } else {
      baseAmt = baseOrigenDescremado
        ? Number(baseCantPadre) || 0
        : baseTermoLotId
          ? Number(baseLitrosTermo) || 0
          : Number(baseLecheEnteraLts) || 0;
    }
    if (baseAmt <= 0) return null;

    return validateCaptureAgainstRecipe(
      activeBaseRecipe,
      recipesConfig.alertParams,
      {
        baseAmount: baseAmt,
        obtainedAmount: Number(baseCantidadObtenida) || 0,
        ingredients: baseInsumos.map((i) => ({ nombre: i.nombre, cantidad: Number(i.cantidad) || 0 })),
        customCremaNaturalPct: baseCustomCremaPct
      },
      costMap
    );
  }, [
    recipesConfig,
    activeBaseRecipe,
    baseInsumos,
    baseOrigenDescremado,
    baseCantPadre,
    baseTermoLotId,
    baseLitrosTermo,
    baseLecheEnteraLts,
    baseCantidadObtenida,
    baseCustomCremaPct,
    costMap
  ]);

  const ingredientOptions = useMemo(() => {
    const set = new Set<string>(STANDARD_INSUMOS_LIST);
    (config.ingredients || []).forEach((i: any) => {
      if (i.isIngredient !== false && i.name) set.add(i.name);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [config.ingredients]);

  // Combined SKUs (Odoo + Config recipe elements)
  const mergedSkus = useMemo(() => {
    const cfgMap = new Map<string, any>();
    (config.skus || []).forEach((s: any) => {
      if (s.product) cfgMap.set(normalizeStr(s.product), s);
    });

    const out: any[] = [];
    const seen = new Set<string>();

    (odooCatalog.products || []).forEach((op: any) => {
      const norm = normalizeStr(op.name);
      if (seen.has(norm)) return;
      seen.add(norm);
      const cfg = cfgMap.get(norm);
      out.push({
        producto: op.name,
        odooId: op.odooId,
        category: cfg?.category || op.category || '',
        peso: Number(cfg?.peso || op.weight || 1),
        empaques: cfg?.empaques || [],
        etiqueta: cfg?.etiqueta || '',
        adicionales: cfg?.adicionales || []
      });
    });

    (config.skus || []).forEach((cs: any) => {
      const norm = normalizeStr(cs.product || '');
      if (!norm || seen.has(norm)) return;
      const catLow = (cs.category || '').toLowerCase();
      if (catLow.includes('abarrote') || catLow.includes('galleta') || catLow.includes('bebida')) return;
      seen.add(norm);
      out.push({
        producto: cs.product,
        odooId: undefined,
        category: cs.category || '',
        peso: Number(cs.peso || 1),
        empaques: cs.empaques || [],
        etiqueta: cs.etiqueta || '',
        adicionales: cs.adicionales || []
      });
    });

    return out.sort((a, b) => a.producto.localeCompare(b.producto));
  }, [odooCatalog.products, config.skus]);

  // Selected parent lots for Phase 3 & Phase 4
  const selectedEspParent = useMemo(() => {
    return (pipeline?.basesAbiertas || []).find((l: any) => l.id === espParentId) || null;
  }, [pipeline, espParentId]);

  const availableSubtypesForSelectedBase = useMemo(() => {
    if (!selectedEspParent || !pipeline?.families) return [];
    const fam = pipeline.families.find((f: any) => f.id === selectedEspParent.familia);
    if (!fam) return [];
    // Si es rama crema desde descremado, filtrar a cremas
    if (selectedEspParent.ramaDescremado === 'crema') {
      return fam.subtipos.filter((s: any) => s.id.includes('crema'));
    }
    return fam.subtipos;
  }, [selectedEspParent, pipeline]);

  const selectedEmpParent = useMemo(() => {
    const allReady = [
      ...(pipeline?.especializacionesAbiertas || []),
      ...(pipeline?.basesAbiertas || []).filter(
        (b: any) => b.ramaDescremado === 'crema' || b.familia === 'crema' || b.familia === 'mantequilla'
      )
    ];
    return allReady.find((l: any) => l.id === empParentId) || null;
  }, [pipeline, empParentId]);

  // Allowed SKUs for selected packaging lot
  const allowedSkusForEmp = useMemo(() => {
    if (!selectedEmpParent) return [];
    if (empShowAllSkus) return mergedSkus;

    const appCats = (selectedEmpParent.applicableCategories || [selectedEmpParent.categoria]).map(normalizeStr);
    const subNorm = normalizeStr(selectedEmpParent.subtipoNombre || '');
    const sabNorm = normalizeStr(selectedEmpParent.saborVariante || '');

    const filtered = mergedSkus.filter((sku) => {
      const sCat = normalizeStr(sku.category);
      const sName = normalizeStr(sku.producto);
      const catMatch = appCats.some((c: string) => c && (sCat === c || sCat.includes(c) || c.includes(sCat)));
      const subMatch = subNorm && (sName.includes(subNorm.split(' ')[0]) || sCat.includes(subNorm.split(' ')[0]));
      if (!catMatch && !subMatch) return false;
      if (sabNorm && sabNorm.length >= 3 && sName.includes('yogurt')) {
        return sName.includes(sabNorm) || sName.includes('natural');
      }
      return true;
    });

    return filtered.length > 0 ? filtered : mergedSkus;
  }, [selectedEmpParent, mergedSkus, empShowAllSkus]);

  // Auto-populate packaging table when selecting a lot in Phase 4
  useEffect(() => {
    if (!selectedEmpParent) {
      setEmpRows([]);
      return;
    }
    setEmpRows(
      allowedSkusForEmp.map((s) => ({
        producto: s.producto,
        odooId: s.odooId,
        peso: Number(s.peso) || 1,
        piezas: '',
        empaques: s.empaques || [],
        etiqueta: s.etiqueta || '',
        adicionales: s.adicionales || []
      }))
    );
    setEmpAdicionalesKg({});
  }, [selectedEmpParent?.id, empShowAllSkus]);

  // Live packaging summary
  const empLiveSummary = useMemo(() => {
    let totalPiezas = 0;
    let totalKg = 0;
    let totalCosto = 0;
    const costUnit = Number(selectedEmpParent?.costoUnitario) || 0;
    const activeRows = empRows.filter((r) => Number(r.piezas) > 0);

    activeRows.forEach((r) => {
      const pz = Number(r.piezas) || 0;
      const kg = pz * (Number(r.peso) || 0);
      totalPiezas += pz;
      totalKg += kg;
      let cEmp = 0;
      (r.empaques || []).forEach((e) => (cEmp += (costMap[e] || 0) * pz));
      const cEtiq = (costMap[r.etiqueta] || 0) * pz;
      totalCosto += kg * costUnit + cEmp + cEtiq;
    });

    Object.entries(empAdicionalesKg).forEach(([adName, val]) => {
      const kgAd = Number(val) || 0;
      if (kgAd > 0) totalCosto += kgAd * (costMap[adName] || 0);
    });

    const saldoDisp = Number(selectedEmpParent?.saldoDisponible) || 0;
    const pct = saldoDisp > 0 ? (totalKg / saldoDisp) * 100 : 0;
    return { totalPiezas, totalKg, totalCosto, pct, activeCount: activeRows.length };
  }, [empRows, empAdicionalesKg, selectedEmpParent, costMap]);

  // Unique additionals required by active packaging rows
  const activeAdicionalesNames = useMemo(() => {
    const set = new Set<string>();
    empRows.forEach((r) => {
      if (Number(r.piezas) > 0) {
        (r.adicionales || []).forEach((a) => a && set.add(a));
      }
    });
    return Array.from(set);
  }, [empRows]);

  // Alertas automáticas de Costo $0 en Producción (Fases 2, 3 y 4)
  const lookupCostUi = (name: string): number => {
    if (!name) return 0;
    if (costMap[name] !== undefined) return Number(costMap[name]) || 0;
    const low = name.trim().toLowerCase();
    const key = Object.keys(costMap).find((k) => k.trim().toLowerCase() === low);
    return key ? Number(costMap[key]) || 0 : 0;
  };

  const zeroCostBaseInsumos = useMemo(() => {
    return baseInsumos
      .filter((r) => {
        if (!r.nombre || Number(r.cantidad) <= 0) return false;
        if (r.nombre.toLowerCase().includes('agua purificada')) return false;
        return lookupCostUi(r.nombre) <= 0;
      })
      .map((r) => r.nombre);
  }, [baseInsumos, costMap]);

  const zeroCostEspInsumos = useMemo(() => {
    return espInsumos
      .filter((r) => r.nombre && Number(r.cantidad) > 0 && lookupCostUi(r.nombre) <= 0)
      .map((r) => r.nombre);
  }, [espInsumos, costMap]);

  const zeroCostEmpaqueAlerts = useMemo(() => {
    const issues: string[] = [];
    empRows.forEach((r) => {
      if (Number(r.piezas) <= 0) return;
      const emps = (r.empaques || []).filter(Boolean);
      if (emps.length === 0) {
        issues.push(`"${r.producto}" no tiene bolsa/envase asignado (empaque en $0).`);
      } else {
        emps.forEach((e) => {
          if (lookupCostUi(e) <= 0) issues.push(`Empaque "${e}" en "${r.producto}" tiene costo $0.`);
        });
      }
      if (!r.etiqueta) {
        issues.push(`"${r.producto}" no tiene etiqueta asignada (etiqueta en $0).`);
      } else if (lookupCostUi(r.etiqueta) <= 0) {
        issues.push(`Etiqueta "${r.etiqueta}" en "${r.producto}" tiene costo $0.`);
      }
      (r.adicionales || []).forEach((ad) => {
        if (ad && lookupCostUi(ad) <= 0) {
          issues.push(`Adicional "${ad}" en "${r.producto}" tiene costo $0.`);
        }
      });
    });
    return Array.from(new Set(issues));
  }, [empRows, costMap]);

  // ==========================
  // SUBMIT HANDLERS
  // ==========================
  const handleSaveRecepcionLeche = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setFeedback(null);
    try {
      const rancho = recRanchoMode === 'otro' ? recOtroRancho.trim() || 'Rancho Externo' : 'Rancho La Estrella';
      const res = await apiFetch('/api/production/pipeline/recepcion-leche', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fecha: recFecha,
          hora: recHora,
          rancho,
          operador: user?.username || 'Operador Plataforma',
          loteOrigen: recLoteOrigen.trim() || undefined,
          litrosRecibidos: Number(recLitros) || 0,
          destino: recDestino,
          termoNumero: recTermoNumero.trim() || undefined,
          pruebasPlataforma: {
            tempC: recTempC ? Number(recTempC) : undefined,
            alcohol72: recAlcohol,
            acidezD: recAcidez ? Number(recAcidez) : undefined,
            densidad: recDensidad ? Number(recDensidad) : undefined,
            grasaPct: recGrasa ? Number(recGrasa) : undefined,
            antibioticos: recAntibioticos,
            dictamen: 'Aceptado'
          },
          notas: recNotas
        })
      });
      const data = await res.json();
      if (data.success) {
        setFeedback({ type: 'success', text: data.message });
        setRecLoteOrigen('');
        setRecLitros('');
        setRecNotas('');
        await loadAllData();
      } else {
        setFeedback({ type: 'error', text: data.message || 'Error guardando recepción de leche.' });
      }
    } catch (err: any) {
      setFeedback({ type: 'error', text: err.message });
    } finally {
      setSaving(false);
    }
  };

  const handleSaveDescremado = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!descTermoLotId && !descLoteOrigenLeche.trim() && descRanchoMode !== 'Rancho La Estrella') {
      setFeedback({
        type: 'error',
        text: 'Trazabilidad obligatoria: selecciona un Termo (LT-REC-03) o captura el Lote de Origen de la leche.'
      });
      return;
    }
    if (
      descremadoValidation?.overallSeverity === 'critical' &&
      recipesConfig?.alertParams.requireReasonOnCritical &&
      !descAlertReason.trim()
    ) {
      setFeedback({
        type: 'error',
        text: 'Alerta Roja en rendimiento de descremado: corrige los litros/kg o escribe el motivo de la desviación antes de guardar.'
      });
      return;
    }
    setSaving(true);
    setFeedback(null);
    try {
      const rancho = descRanchoMode === 'otro' ? descOtroRancho.trim() || 'Rancho Externo' : 'Rancho La Estrella';
      const notasFinal = descAlertReason.trim()
        ? `${descNotas ? descNotas + ' | ' : ''}[ALERTA JUSTIFICADA: ${descAlertReason.trim()}]`
        : descNotas;
      const res = await apiFetch('/api/production/pipeline/descremado', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fecha: descFecha,
          rancho,
          operador: user?.username || 'Operador Planta',
          termoLotId: descTermoLotId || undefined,
          loteOrigenLeche: descTermoLotId ? undefined : descLoteOrigenLeche.trim(),
          lecheEnteraLitros: Number(descEnteraLts) || 0,
          lecheDescremadaLitros: Number(descDescremadaLts) || 0,
          cremaNaturalKg: Number(descCremaKg) || 0,
          termoInicial: descTermoIni ? Number(descTermoIni) : undefined,
          termoCierre: descTermoFin ? Number(descTermoFin) : undefined,
          phAntes: descPhAntes ? Number(descPhAntes) : undefined,
          phDespues: descPhDespues ? Number(descPhDespues) : undefined,
          notas: notasFinal
        })
      });
      const data = await res.json();
      if (data.success) {
        setFeedback({ type: 'success', text: data.message });
        setDescTermoLotId('');
        setDescLoteOrigenLeche('');
        setDescEnteraLts('');
        setDescDescremadaLts('');
        setDescCremaKg('');
        setDescPhAntes('');
        setDescPhDespues('');
        setDescNotas('');
        setDescAlertReason('');
        await loadAllData();
      } else {
        setFeedback({ type: 'error', text: data.message || 'Error guardando descremado.' });
      }
    } catch (err: any) {
      setFeedback({ type: 'error', text: err.message });
    } finally {
      setSaving(false);
    }
  };

  const handleSaveBase = async (e: React.FormEvent) => {
    e.preventDefault();
    const insumosActivos = baseInsumos.filter((i) => i.nombre && Number(i.cantidad) > 0);
    const missingLot = insumosActivos.find(
      (i) => !i.loteOrigen.trim() && !i.nombre.toLowerCase().includes('agua purificada')
    );
    if (missingLot) {
      setFeedback({
        type: 'error',
        text: `Trazabilidad obligatoria: captura el "Lote de Origen" para el insumo "${missingLot.nombre}".`
      });
      return;
    }
    if (
      !baseOrigenDescremado &&
      !baseTermoLotId &&
      Number(baseLecheEnteraLts) > 0 &&
      !baseLoteOrigenLeche.trim() &&
      baseRanchoMode !== 'Rancho La Estrella'
    ) {
      setFeedback({
        type: 'error',
        text: 'Trazabilidad obligatoria: selecciona un Termo o captura el Lote de Origen de la leche entera directa.'
      });
      return;
    }
    if (
      baseValidation?.overallSeverity === 'critical' &&
      recipesConfig?.alertParams.requireReasonOnCritical &&
      !baseAlertReason.trim()
    ) {
      setFeedback({
        type: 'error',
        text: `Hay ${baseValidation.criticalCount} alerta(s) roja(s) de posible error de unidad: usa el botón "Corregir" o escribe el motivo de la desviación antes de guardar.`
      });
      return;
    }
    setSaving(true);
    setFeedback(null);
    try {
      const rancho = baseRanchoMode === 'otro' ? baseOtroRancho.trim() || 'Rancho Externo' : 'Rancho La Estrella';
      const insumosClean = insumosActivos.map((i) => ({
        nombre: i.nombre,
        cantidad: Number(i.cantidad),
        loteOrigen:
          i.loteOrigen.trim() ||
          (i.nombre.toLowerCase().includes('agua purificada') ? 'FILTRO-PLANTA' : ''),
        origen: i.origen.trim() || undefined
      }));
      const notasFinal = baseAlertReason.trim()
        ? `${baseNotas ? baseNotas + ' | ' : ''}[ALERTA JUSTIFICADA (${activeBaseRecipe?.nombre || baseFamilia}): ${baseAlertReason.trim()}]`
        : baseNotas;

      const yogurtControlPayload =
        baseFamilia === 'yogurt'
          ? {
              horaRecepcion: yogHoraRec || undefined,
              acidezD: yogAcidezD ? Number(yogAcidezD) : undefined,
              tempLlegadaC: yogTempLlegada ? Number(yogTempLlegada) : undefined,
              hora60C: yogHora60 || undefined,
              hora70C: yogHora70 || undefined,
              tempHomogeneizacionC: yogTempHomo ? Number(yogTempHomo) : undefined,
              rpmHomogeneizacion: yogRpmHomo ? Number(yogRpmHomo) : undefined,
              horaPasteurizacionInicio: yogHoraPastIni || undefined,
              horaPasteurizacionFin: yogHoraPastFin || undefined,
              tempPasteurizacionC: yogTempPast ? Number(yogTempPast) : undefined,
              horaEnfriamiento44C: yogHora44 || undefined,
              tempInoculacionC: yogTempInoc ? Number(yogTempInoc) : undefined,
              lecturasFermentado: []
            }
          : undefined;

      const calientesControlPayload =
        baseFamilia === 'calientes'
          ? {
              acidezInicialD: calAcidezIni ? Number(calAcidezIni) : undefined,
              tempInicialC: calTempIni ? Number(calTempIni) : undefined,
              phInicial: calPhIni ? Number(calPhIni) : undefined,
              produccionInicio: calProdIni || undefined,
              produccionFin: calProdFin || undefined,
              prensaInicio: calPrensaIni || undefined,
              prensaFin: calPrensaFin || undefined,
              reposoInicio: calReposoIni || undefined,
              reposoFin: calReposoFin || undefined,
              tomasTemperatura: calTomas
                .filter((t) => t.hora.trim() || t.tempC.trim() || t.etapa.trim())
                .map((t) => ({
                  toma: t.toma,
                  fecha: t.fecha || undefined,
                  hora: t.hora || undefined,
                  tempC: t.tempC ? Number(t.tempC) : undefined,
                  etapa: t.etapa.trim() || undefined
                }))
            }
          : undefined;

      const fundidosControlPayload =
        baseFamilia === 'fundidos'
          ? {
              acidezInicialD: baseAcidez ? Number(baseAcidez) || undefined : undefined,
              phPuntoHilado: fundPhHilado ? Number(fundPhHilado) : undefined,
              tempFundidoC: fundTempFundido ? Number(fundTempFundido) : undefined,
              tomasTemperatura: fundTomas
                .filter((t) => t.hora.trim() || t.tempC.trim())
                .map((t, idx) => ({
                  toma: idx + 1,
                  fecha: t.fecha || undefined,
                  hora: t.hora || undefined,
                  tempC: t.tempC ? Number(t.tempC) : undefined,
                  etapa: t.etapa.trim() || undefined
                }))
            }
          : undefined;

      const res = await apiFetch('/api/production/pipeline/base', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fecha: baseFecha,
          familia: baseFamilia,
          rancho,
          operador: user?.username || 'Operador Planta',
          parentLotId: baseOrigenDescremado || undefined,
          ramaDescremado: baseOrigenDescremado ? baseRamaDescremado : undefined,
          cantidadConsumidaPadre: baseOrigenDescremado ? Number(baseCantPadre) || 0 : undefined,
          termoLotId: !baseOrigenDescremado && baseTermoLotId ? baseTermoLotId : undefined,
          litrosConsumidosTermo: !baseOrigenDescremado && baseTermoLotId ? Number(baseLitrosTermo) || 0 : undefined,
          loteOrigenLeche: !baseOrigenDescremado && !baseTermoLotId ? baseLoteOrigenLeche.trim() : undefined,
          lecheEnteraLitros: !baseOrigenDescremado && !baseTermoLotId ? Number(baseLecheEnteraLts) || 0 : 0,
          cantidadObtenida: Number(baseCantidadObtenida) || 0,
          sueroObtenido: Number(baseSuero) || 0,
          merma: Number(baseMerma) || 0,
          acidezNota:
            baseAcidez ||
            (baseFamilia === 'yogurt' && yogAcidezD
              ? `${yogAcidezD} °D`
              : baseFamilia === 'calientes' && calAcidezIni
              ? `Acidez inicial ${calAcidezIni} °D`
              : ''),
          phAntes: basePhAntes ? Number(basePhAntes) : undefined,
          phDespues: basePhDespues ? Number(basePhDespues) : undefined,
          yogurtControl: yogurtControlPayload,
          calientesControl: calientesControlPayload,
          fundidosControl: fundidosControlPayload,
          insumos: insumosClean,
          notas: notasFinal
        })
      });
      const data = await res.json();
      if (data.success) {
        setFeedback({ type: 'success', text: data.message });
        setBaseCantPadre('');
        setBaseTermoLotId('');
        setBaseLitrosTermo('');
        setBaseLoteOrigenLeche('');
        setBaseLecheEnteraLts('');
        setBaseCantidadObtenida('');
        setBaseSuero('');
        setBaseMerma('');
        setBaseAcidez('');
        setBasePhAntes('');
        setBasePhDespues('');
        setBaseNotas('');
        setBaseAlertReason('');
        setYogHoraRec('');
        setYogAcidezD('');
        setYogTempLlegada('');
        setYogHora60('');
        setYogHora70('');
        setYogTempHomo('73');
        setYogRpmHomo('1800');
        setYogHoraPastIni('');
        setYogHoraPastFin('');
        setYogHora44('');
        setCalAcidezIni('');
        setCalTempIni('');
        setCalPhIni('');
        setCalProdIni('');
        setCalProdFin('');
        setCalPrensaIni('');
        setCalPrensaFin('');
        setCalReposoIni('');
        setCalReposoFin('');
        setCalTomas(makeEmptyCalTomas());
        setFundPhHilado('');
        setFundTempFundido('');
        setFundTomas(makeEmptyFundTomas());
        await loadAllData();
      } else {
        setFeedback({ type: 'error', text: data.message || 'Error guardando lote base.' });
      }
    } catch (err: any) {
      setFeedback({ type: 'error', text: err.message });
    } finally {
      setSaving(false);
    }
  };

  const handleSaveEspecializacion = async (e: React.FormEvent) => {
    e.preventDefault();
    const insumosActivos = espInsumos.filter((i) => i.nombre && Number(i.cantidad) > 0);
    const missingLot = insumosActivos.find((i) => !i.loteOrigen.trim());
    if (missingLot) {
      setFeedback({
        type: 'error',
        text: `Trazabilidad obligatoria: captura el "Lote de Origen" para "${missingLot.nombre}".`
      });
      return;
    }
    setSaving(true);
    setFeedback(null);
    try {
      const insumosClean = insumosActivos.map((i) => ({
        nombre: i.nombre,
        cantidad: Number(i.cantidad),
        loteOrigen:
          i.loteOrigen.trim() ||
          (i.nombre.toLowerCase().includes('agua purificada') ? 'FILTRO-PLANTA' : ''),
        origen: i.origen.trim() || undefined
      }));

      const res = await apiFetch('/api/production/pipeline/especializacion', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          parentLotId: espParentId,
          fecha: espFecha,
          subtipoId: espSubtipoId,
          saborVariante: espSabor,
          operador: user?.username || 'Operador Planta',
          cantidadAsignada: Number(espCantAsignada) || 0,
          kgObtenidosInicial: Number(espKgInicial) > 0 ? Number(espKgInicial) : undefined,
          especializacionInicio: espFechaHoraIni || undefined,
          especializacionFin: espFechaHoraFin || undefined,
          procesoDiferenciador: espProcesoDif.trim() || undefined,
          insumosAdicionales: insumosClean,
          notas: espNotas
        })
      });
      const data = await res.json();
      if (data.success) {
        setFeedback({ type: 'success', text: data.message });
        setEspSabor('');
        setEspCantAsignada('');
        setEspKgInicial('');
        setEspFechaHoraIni('');
        setEspFechaHoraFin('');
        setEspProcesoDif('');
        setEspInsumos([]);
        setEspNotas('');
        await loadAllData();
      } else {
        setFeedback({ type: 'error', text: data.message || 'Error guardando especialización.' });
      }
    } catch (err: any) {
      setFeedback({ type: 'error', text: err.message });
    } finally {
      setSaving(false);
    }
  };

  const openCalientesControlModal = (lot: any) => {
    const cc = lot.calientesControl || {};
    const existing = Array.isArray(cc.tomasTemperatura) ? cc.tomasTemperatura : [];
    const sixTomas = Array.from({ length: 6 }, (_, i) => {
      const found = existing.find((t: any) => Number(t.toma) === i + 1) || existing[i];
      return {
        toma: i + 1,
        fecha: found?.fecha || todayStr,
        hora: found?.hora || '',
        tempC: found?.tempC !== undefined ? String(found.tempC) : '',
        etapa: found?.etapa || ''
      };
    });
    setCalModalLot(lot);
    setCalModalProdIni(cc.produccionInicio || '');
    setCalModalProdFin(cc.produccionFin || '');
    setCalModalPrensaIni(cc.prensaInicio || '');
    setCalModalPrensaFin(cc.prensaFin || '');
    setCalModalPesoPrensa(cc.pesoSalidaPrensaKg !== undefined ? String(cc.pesoSalidaPrensaKg) : '');
    setCalModalReposoIni(cc.reposoInicio || '');
    setCalModalReposoFin(cc.reposoFin || '');
    setCalModalTempCamara(cc.tempCamaraC !== undefined ? String(cc.tempCamaraC) : '');
    setCalModalPesoReposo(cc.pesoPostReposoKg !== undefined ? String(cc.pesoPostReposoKg) : String(lot.cantidadInicial || ''));
    setCalModalTomas(sixTomas);
  };

  const handleSaveCalientesControl = async () => {
    if (!calModalLot) return;
    setSaving(true);
    try {
      const tomasClean = calModalTomas
        .filter((t) => t.hora.trim() || t.tempC.trim() || t.etapa.trim())
        .map((t) => ({
          toma: t.toma,
          fecha: t.fecha || undefined,
          hora: t.hora || undefined,
          tempC: t.tempC ? Number(t.tempC) : undefined,
          etapa: t.etapa.trim() || undefined
        }));
      const res = await apiFetch('/api/production/pipeline/calientes-control', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          lotId: calModalLot.id,
          cantidadObtenida: Number(calModalPesoReposo) > 0 ? Number(calModalPesoReposo) : undefined,
          calientesControl: {
            ...(calModalLot.calientesControl || {}),
            produccionInicio: calModalProdIni || undefined,
            produccionFin: calModalProdFin || undefined,
            prensaInicio: calModalPrensaIni || undefined,
            prensaFin: calModalPrensaFin || undefined,
            pesoSalidaPrensaKg: calModalPesoPrensa ? Number(calModalPesoPrensa) : undefined,
            reposoInicio: calModalReposoIni || undefined,
            reposoFin: calModalReposoFin || undefined,
            tempCamaraC: calModalTempCamara ? Number(calModalTempCamara) : undefined,
            pesoPostReposoKg: calModalPesoReposo ? Number(calModalPesoReposo) : undefined,
            tomasTemperatura: tomasClean
          }
        })
      });
      const data = await res.json();
      if (data.success) {
        setFeedback({ type: 'success', text: data.message });
        setCalModalLot(null);
        await loadAllData();
      } else {
        setFeedback({ type: 'error', text: data.message || 'Error actualizando control de Quesos Calientes.' });
      }
    } catch (err: any) {
      setFeedback({ type: 'error', text: err.message });
    } finally {
      setSaving(false);
    }
  };

  const openFundidosControlModal = (lot: any) => {
    const fc = lot.fundidosControl || {};
    const existing = Array.isArray(fc.tomasTemperatura) ? fc.tomasTemperatura : [];
    const totalRows = Math.max(8, existing.length);
    const rows = Array.from({ length: totalRows }, (_, i) => {
      const found = existing[i];
      return {
        toma: i + 1,
        fecha: found?.fecha || lot.fecha || todayStr,
        hora: found?.hora || '',
        tempC: found?.tempC !== undefined ? String(found.tempC) : '',
        etapa: found?.etapa || FUNDIDOS_DEFAULT_STAGES[i] || `Toma #${i + 1}`
      };
    });
    setFundModalLot(lot);
    setFundModalPhAntes(lot.phAntes !== undefined ? String(lot.phAntes) : '');
    setFundModalPhHilado(fc.phPuntoHilado !== undefined ? String(fc.phPuntoHilado) : '');
    setFundModalPhDespues(lot.phDespues !== undefined ? String(lot.phDespues) : '');
    setFundModalTempFundido(fc.tempFundidoC !== undefined ? String(fc.tempFundidoC) : '');
    setFundModalTomas(rows);
  };

  const handleSaveFundidosControl = async () => {
    if (!fundModalLot) return;
    setSaving(true);
    try {
      const tomasClean = fundModalTomas
        .filter((t) => t.hora.trim() || t.tempC.trim())
        .map((t, idx) => ({
          toma: idx + 1,
          fecha: t.fecha || undefined,
          hora: t.hora || undefined,
          tempC: t.tempC ? Number(t.tempC) : undefined,
          etapa: t.etapa.trim() || undefined
        }));
      const res = await apiFetch('/api/production/pipeline/fundidos-control', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          lotId: fundModalLot.id,
          phAntes: fundModalPhAntes ? Number(fundModalPhAntes) : undefined,
          phDespues: fundModalPhDespues ? Number(fundModalPhDespues) : undefined,
          fundidosControl: {
            ...(fundModalLot.fundidosControl || {}),
            phPuntoHilado: fundModalPhHilado ? Number(fundModalPhHilado) : undefined,
            tempFundidoC: fundModalTempFundido ? Number(fundModalTempFundido) : undefined,
            tomasTemperatura: tomasClean
          }
        })
      });
      const data = await res.json();
      if (data.success) {
        setFeedback({ type: 'success', text: data.message });
        setFundModalLot(null);
        await loadAllData();
      } else {
        setFeedback({ type: 'error', text: data.message || 'Error actualizando control de Quesos Fundidos.' });
      }
    } catch (err: any) {
      setFeedback({ type: 'error', text: err.message });
    } finally {
      setSaving(false);
    }
  };

  const openYogurtControlModal = (lot: any) => {
    const yc = lot.yogurtControl || {};
    const existing = Array.isArray(yc.lecturasFermentado) ? yc.lecturasFermentado : [];
    setYogModalLot(lot);
    setYogModalReadings(
      existing.length > 0
        ? existing.map((r: any) => ({
            lapso: r.lapso || '',
            hora: r.hora || '',
            tempC: r.tempC !== undefined ? String(r.tempC) : '',
            ph: r.ph !== undefined ? String(r.ph) : '',
            observacion: r.observacion || ''
          }))
        : [{ lapso: '0 h', hora: '', tempC: '44', ph: '', observacion: '' }]
    );
    setYogModalCorteFechaHora(yc.fechaHoraCortePh || '');
    setYogModalCortePh(yc.phCorteFinal !== undefined ? String(yc.phCorteFinal) : '');
    setYogModalFrioEntrada(yc.fechaHoraEntradaFrio || '');
    setYogModalFrio4C(yc.fechaHora4C || '');
    setYogModalFrioTemp(yc.tempRefrigeracionC !== undefined ? String(yc.tempRefrigeracionC) : '');
    setYogModalFinalKg(String(lot.cantidadInicial || ''));
  };

  const handleSaveYogurtControl = async () => {
    if (!yogModalLot) return;
    setSaving(true);
    try {
      const lecturasClean = yogModalReadings
        .filter((r) => r.hora.trim() || r.ph.trim() || r.tempC.trim())
        .map((r) => ({
          lapso: r.lapso || '',
          hora: r.hora.trim(),
          tempC: r.tempC ? Number(r.tempC) : undefined,
          ph: r.ph ? Number(r.ph) : undefined,
          observacion: r.observacion.trim() || undefined
        }));
      const res = await apiFetch('/api/production/pipeline/yogurt-control', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          lotId: yogModalLot.id,
          cantidadObtenida: Number(yogModalFinalKg) > 0 ? Number(yogModalFinalKg) : undefined,
          yogurtControl: {
            ...(yogModalLot.yogurtControl || {}),
            lecturasFermentado: lecturasClean,
            fechaHoraCortePh: yogModalCorteFechaHora.trim() || undefined,
            phCorteFinal: yogModalCortePh ? Number(yogModalCortePh) : undefined,
            fechaHoraEntradaFrio: yogModalFrioEntrada.trim() || undefined,
            fechaHora4C: yogModalFrio4C.trim() || undefined,
            tempRefrigeracionC: yogModalFrioTemp ? Number(yogModalFrioTemp) : undefined
          }
        })
      });
      const data = await res.json();
      if (data.success) {
        setFeedback({ type: 'success', text: data.message });
        setYogModalLot(null);
        await loadAllData();
      } else {
        setFeedback({ type: 'error', text: data.message || 'Error actualizando control de Yogurt.' });
      }
    } catch (err: any) {
      setFeedback({ type: 'error', text: err.message });
    } finally {
      setSaving(false);
    }
  };

  const handleSaveDesuerado = async () => {
    if (!desueradoModalLot || !Number(desueradoNewKg) || Number(desueradoNewKg) <= 0) return;
    setSaving(true);
    try {
      const res = await apiFetch('/api/production/pipeline/desuerado', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          lotId: desueradoModalLot.id,
          kgPostDesuerado: Number(desueradoNewKg),
          mermaDesuerado: Number(desueradoMermaKg) || 0,
          notas: desueradoNotas
        })
      });
      const data = await res.json();
      if (data.success) {
        setFeedback({ type: 'success', text: data.message });
        setDesueradoModalLot(null);
        setDesueradoNewKg('');
        setDesueradoMermaKg('');
        setDesueradoNotas('');
        await loadAllData();
      } else {
        setFeedback({ type: 'error', text: data.message });
      }
    } finally {
      setSaving(false);
    }
  };

  const handleSaveEmpaque = async (e: React.FormEvent, dryRunOdoo = false) => {
    e.preventDefault();
    if (!selectedEmpParent) return;
    setSaving(true);
    setFeedback(null);
    try {
      const productosPayload = empRows
        .filter((r) => Number(r.piezas) > 0)
        .map((r) => ({
          producto: r.producto,
          odooId: r.odooId,
          display: r.producto,
          peso: r.peso,
          piezas: Number(r.piezas),
          empaques: r.empaques,
          etiqueta: r.etiqueta,
          adicionales: r.adicionales
        }));

      const adKgNum: Record<string, number> = {};
      const adLotesPayload: Record<string, { loteOrigen: string; origen?: string }> = {};
      for (const [k, v] of Object.entries(empAdicionalesKg)) {
        if (Number(v) > 0) {
          const lotStr = (empAdicionalesLotes[k]?.loteOrigen || '').trim();
          if (!lotStr) {
            setFeedback({
              type: 'error',
              text: `Trazabilidad obligatoria: captura el "Lote de Origen" del adicional "${k}".`
            });
            setSaving(false);
            return;
          }
          adKgNum[k] = Number(v);
          adLotesPayload[k] = { loteOrigen: lotStr, origen: empAdicionalesLotes[k]?.origen || undefined };
        }
      }

      const insumosEmpaqueLotes: { nombre: string; loteOrigen: string; origen?: string; cantidad?: number }[] = [];
      if (empBolsaLote.trim()) {
        insumosEmpaqueLotes.push({
          nombre: 'Bolsa / Envase Empaque',
          loteOrigen: empBolsaLote.trim(),
          cantidad: empLiveSummary.totalPiezas
        });
      }
      if (empEtiquetaLote.trim()) {
        insumosEmpaqueLotes.push({
          nombre: 'Etiqueta Comercial',
          loteOrigen: empEtiquetaLote.trim(),
          cantidad: empLiveSummary.totalPiezas
        });
      }

      const res = await apiFetch('/api/production/pipeline/empaque', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          parentLotId: selectedEmpParent.id,
          fechaEmpaque: empFecha,
          operador: user?.username || 'Operador Planta',
          productos: productosPayload,
          adicionalesKg: adKgNum,
          adicionalesLotes: adLotesPayload,
          insumosEmpaqueLotes,
          autoSyncOdoo: empAutoSyncOdoo,
          dryRunOdoo,
          notas: empNotas
        })
      });
      const data = await res.json();
      if (data.success) {
        setFeedback({ type: 'success', text: data.message });
        setEmpNotas('');
        setEmpBolsaLote('');
        setEmpEtiquetaLote('');
        setEmpAdicionalesLotes({});
        setEmpParentId('');
        await loadAllData();
      } else {
        setFeedback({ type: 'error', text: data.message || 'Error guardando empaque.' });
      }
    } catch (err: any) {
      setFeedback({ type: 'error', text: err.message });
    } finally {
      setSaving(false);
    }
  };

  const handleRetryOdoo = async (lotId: string) => {
    setRetryingLotId(lotId);
    setFeedback(null);
    try {
      const res = await apiFetch(`/api/production/pipeline/retry-odoo/${lotId}`, { method: 'POST' });
      const data = await res.json();
      setFeedback({ type: data.success ? 'success' : 'error', text: data.message });
      await loadAllData();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err.message });
    } finally {
      setRetryingLotId(null);
    }
  };

  const handleSearchTrace = async (qOverride?: string) => {
    const q = qOverride !== undefined ? qOverride : traceQuery;
    if (!q.trim()) {
      setTraceResults([]);
      return;
    }
    try {
      const res = await apiFetch(`/api/production/pipeline/trace?q=${encodeURIComponent(q.trim())}`);
      if (res.ok) setTraceResults(await res.json());
    } catch {}
  };

  const handleSaveMasterCosts = async () => {
    setSaving(true);
    setFeedback(null);
    try {
      const res = await apiFetch('/api/production/config/update-costs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ingredients: editableIngredients })
      });
      const data = await res.json();
      setFeedback({ type: data.success ? 'success' : 'error', text: data.message });
      if (data.success) await loadAllData();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err.message });
    } finally {
      setSaving(false);
    }
  };

  // Shortcuts from open lot cards to next phase
  const jumpFromTermoToDescremado = (lot: any) => {
    setDescTermoLotId(lot.id);
    setDescEnteraLts(String(lot.saldoDisponible || ''));
    setActivePhase('descremado');
  };

  const jumpFromTermoToBase = (lot: any) => {
    setBaseOrigenDescremado('');
    setBaseTermoLotId(lot.id);
    setBaseLitrosTermo(String(lot.saldoDisponible || ''));
    setActivePhase('base');
  };

  const applyCremaBotesMix = (cremaKgOverride?: number) => {
    const cremaKg = cremaKgOverride !== undefined ? cremaKgOverride : Number(baseCantPadre) || 0;
    if (cremaKg <= 0) return;
    const pctNatural =
      baseCustomCremaPct ??
      activeBaseRecipe?.defaultCremaNaturalPct ??
      (baseRecipeId === 'crema_bolsa' ? 40 : baseRecipeId === 'crema_pedido' ? 70 : 80);
    const safePct = Math.min(99, Math.max(5, Number(pctNatural) || 80));
    const totalMezclaKg = cremaKg / (safePct / 100);
    const sabinoKg = Math.max(0, totalMezclaKg - cremaKg);
    const dioxidoKg = totalMezclaKg * 0.001; // 0.1% = 1 g/kg

    setBaseCantidadObtenida(totalMezclaKg.toFixed(1));
    setBaseInsumos((prev) => {
      const findExisting = (kw: string) =>
        prev.find((i) => normalizeStr(i.nombre).includes(kw));
      const prevSab = findExisting('sabino');
      const prevDiox = findExisting('dioxido');
      const prevAgua = findExisting('agua');
      const extras = prev.filter((i) => {
        const n = normalizeStr(i.nombre);
        return n && !n.includes('sabino') && !n.includes('dioxido') && !n.includes('agua') && !n.includes('sorbato');
      });
      const sugSab = getLotSuggestionsFor('Sabino')[0];
      const sugDiox = getLotSuggestionsFor('Dióxido')[0];
      return [
        {
          nombre: prevSab?.nombre || 'Sabino',
          cantidad: sabinoKg > 0 ? sabinoKg.toFixed(2) : '',
          loteOrigen: prevSab?.loteOrigen || sugSab?.loteOrigen || '',
          origen: prevSab?.origen || sugSab?.proveedor || 'Proveedor grasa'
        },
        {
          nombre: prevDiox?.nombre || 'Dióxido',
          cantidad: dioxidoKg > 0 ? dioxidoKg.toFixed(3) : '',
          loteOrigen: prevDiox?.loteOrigen || sugDiox?.loteOrigen || '',
          origen: prevDiox?.origen || sugDiox?.proveedor || 'TASSA'
        },
        {
          nombre: prevAgua?.nombre || 'Agua purificada',
          cantidad: prevAgua?.cantidad || '',
          loteOrigen: prevAgua?.loteOrigen || '',
          origen: prevAgua?.origen || 'Planta / Filtro (opc.)'
        },
        ...extras
      ];
    });
  };

  const jumpFromDescremadoToBase = (
    lot: any,
    rama: 'crema' | 'leche_descremada',
    targetFamily?: string,
    targetRecipeId?: string
  ) => {
    setBaseTermoLotId('');
    setBaseOrigenDescremado(lot.id);
    setBaseRamaDescremado(rama);
    const fam = targetFamily || (rama === 'crema' ? 'crema' : 'fundidos');
    setBaseFamilia(fam);
    applyFamilyRecipeTemplate(fam);
    if (targetRecipeId) {
      setBaseRecipeId(targetRecipeId);
    }
    if (rama === 'crema') {
      const dispKg = Number(lot.saldoCremaNaturalKg) || 0;
      const kgBote = Number(baseKgPorBote) || 80;
      const defaultKg = fam === 'crema' && dispKg > 0 ? Math.min(kgBote, dispKg) : dispKg;
      setBaseBotesCount(1);
      setBaseCantPadre(defaultKg > 0 ? String(Number(defaultKg.toFixed(2))) : '');
    } else {
      setBaseCantPadre(String(lot.saldoLecheDescremadaLts || ''));
    }
    setActivePhase('base');
  };

  const jumpFromBaseToEsp = (lot: any) => {
    setEspParentId(lot.id);
    setEspCantAsignada(String(lot.saldoDisponible || ''));
    setEspSubtipoId('');
    setActivePhase('especializacion');
  };

  const jumpFromEspToEmp = (lot: any) => {
    setEmpParentId(lot.id);
    setActivePhase('empaque');
  };

  const counts = pipeline?.counts || {
    recepcionLeche: 0,
    litrosTermoTotal: 0,
    descremado: 0,
    base: 0,
    especializacion: 0,
    empaque: 0,
    pendientesOdoo: 0
  };

  return (
    <div className="space-y-5 pb-12">
      {/* Header Simplificado */}
      <div className="bg-white rounded-3xl border border-slate-200 p-5 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <div className="bg-indigo-600 p-3 rounded-2xl text-white shadow-md">
            <GitBranch className="w-6 h-6" />
          </div>
          <div>
            <h2 className="text-xl md:text-2xl font-black text-slate-900 tracking-tight">
              Centro Unificado de Producción
            </h2>
            <p className="text-xs md:text-sm text-slate-500">
              Trazabilidad de principio a fin (3 fases · 4 en Mozzarella) · Carga automática a Odoo <span className="font-bold text-indigo-700">WH/Stock</span>
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <button
            onClick={loadAllData}
            className="inline-flex items-center gap-1.5 px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Actualizar
          </button>
          {counts.pendientesOdoo > 0 && (
            <button
              onClick={() => setMainTab('trazabilidad')}
              className="inline-flex items-center gap-1.5 px-3 py-2 bg-amber-100 text-amber-800 border border-amber-200 rounded-xl text-xs font-bold"
            >
              <AlertTriangle className="w-3.5 h-3.5" />
              {counts.pendientesOdoo} pendiente(s) Odoo
            </button>
          )}
        </div>
      </div>

      {/* Main 4 Clean Tabs */}
      <div className="flex gap-2 overflow-x-auto pb-1">
        {[
          { id: 'planta', label: 'Proceso de Planta', icon: Sparkles },
          { id: 'trazabilidad', label: 'Historial de Producción', icon: GitBranch },
          { id: 'inventario', label: 'Inventario Odoo (WH/Stock)', icon: Boxes },
          ...(isSupervisorOrAdmin ? [{ id: 'costos', label: 'Costos de Insumos', icon: Settings }] : [])
        ].map((t) => {
          const Icon = t.icon;
          const active = mainTab === t.id;
          return (
            <button
              key={t.id}
              onClick={() => setMainTab(t.id as any)}
              className={`flex items-center gap-2 px-4 py-2.5 rounded-2xl text-xs sm:text-sm font-bold whitespace-nowrap transition-all ${
                active
                  ? 'bg-slate-900 text-white shadow-md'
                  : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-50'
              }`}
            >
              <Icon className="w-4 h-4" />
              {t.label}
            </button>
          );
        })}
      </div>

      {/* Feedback Banner */}
      {feedback && (
        <div
          className={`p-3.5 rounded-2xl border text-xs sm:text-sm font-bold flex items-center justify-between gap-3 ${
            feedback.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : feedback.type === 'error'
              ? 'bg-rose-50 border-rose-200 text-rose-800'
              : 'bg-blue-50 border-blue-200 text-blue-800'
          }`}
        >
          <div className="flex items-center gap-2">
            {feedback.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 shrink-0" />
            )}
            <span>{feedback.text}</span>
          </div>
          <button onClick={() => setFeedback(null)} className="p-1 hover:opacity-70">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* ================================================================ */}
      {/* TAB 1: PROCESO DE PLANTA (FLUJO GUIADO DE 4 FASES) */}
      {/* ================================================================ */}
      {mainTab === 'planta' && (
        <div className="space-y-5">
          {/* Barra Visual de Fases (Fase 0 Termo -> 1 Descremado -> 2 Base 7 Líneas -> 3 Especialización -> 4 Empaque) */}
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
            {[
              {
                id: 'recepcion_leche',
                step: 'Fase 0 · LT-REC-03',
                title: 'Leche / Termo',
                count: counts.litrosTermoTotal > 0 ? `${counts.litrosTermoTotal} L` : counts.recepcionLeche,
                sub: 'Recepción y saldo Termo (sin duplicar)',
                icon: Milk,
                color: 'teal'
              },
              {
                id: 'descremado',
                step: 'Fase 1 · LT-PRO-01',
                title: 'Descremado',
                count: counts.descremado,
                sub: 'Leche descremada + Crema',
                icon: Milk,
                color: 'sky'
              },
              {
                id: 'base',
                step: 'Fase 2 · 7 Líneas',
                title: 'Base / Pasta',
                count: counts.base,
                sub: 'Cal., Fríos, Fund., Joc., Crema, Mant., Yog.',
                icon: Flame,
                color: 'amber'
              },
              {
                id: 'especializacion',
                step: 'Fase 3 · Tipo / Sabor',
                title: 'Especialización',
                count: counts.especializacion,
                sub: 'Reposo 0–3 días y sabores',
                icon: Snowflake,
                color: 'indigo'
              },
              {
                id: 'empaque',
                step: 'Fase Final · Odoo WH/Stock',
                title: 'Empaque + Odoo',
                count: counts.especializacion,
                sub: 'Piezas + Lotes + Costo',
                icon: PackageCheck,
                color: 'emerald'
              }
            ].map((p) => {
              const Icon = p.icon;
              const isActive = activePhase === p.id;
              return (
                <button
                  key={p.id}
                  onClick={() => setActivePhase(p.id as any)}
                  className={`text-left p-3.5 rounded-2xl border-2 transition-all ${
                    isActive
                      ? 'bg-indigo-600 text-white border-indigo-600 shadow-lg scale-[1.01]'
                      : 'bg-white text-slate-800 border-slate-200 hover:border-indigo-300'
                  }`}
                >
                  <div className="flex items-center justify-between mb-1">
                    <span className={`text-[10px] font-bold uppercase tracking-wider ${isActive ? 'text-indigo-100' : 'text-slate-400'}`}>
                      {p.step}
                    </span>
                    <span
                      className={`text-xs font-black px-2 py-0.5 rounded-full ${
                        isActive ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-700'
                      }`}
                    >
                      {p.count}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 font-black text-sm">
                    <Icon className="w-4 h-4 shrink-0" />
                    <span>{p.title}</span>
                  </div>
                  <p className={`text-[10px] mt-1 truncate ${isActive ? 'text-indigo-100' : 'text-slate-500'}`}>
                    {p.sub}
                  </p>
                </button>
              );
            })}
          </div>

          {/* ---------------------------------------------------------- */}
          {/* FASE 0: RECEPCIÓN DE LECHE CRUDA Y TERMO (LT-REC-03) */}
          {/* ---------------------------------------------------------- */}
          {activePhase === 'recepcion_leche' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              <form onSubmit={handleSaveRecepcionLeche} className="lg:col-span-7 bg-white rounded-3xl border border-slate-200 p-5 shadow-sm space-y-4">
                <div className="border-b border-slate-100 pb-3">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="font-black text-slate-900 text-base">Recepción de Leche Cruda y Termo (LT-REC-03)</h3>
                    <span className="text-[10px] font-black bg-teal-50 text-teal-800 border border-teal-200 px-2.5 py-1 rounded-full">
                      Sin duplicar gastos
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 mt-1">
                    La leche que entra al <b>Termo</b> queda con saldo vivo para usarse hoy o al día siguiente en Descremado o Base; su costo se carga <b>una sola vez</b> al consumirse.
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-slate-600 mb-1">Fecha Recepción</label>
                    <input type="date" value={recFecha} onChange={(e) => setRecFecha(e.target.value)} required className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm" />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-600 mb-1">Hora</label>
                    <input type="time" value={recHora} onChange={(e) => setRecHora(e.target.value)} className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm" />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-600 mb-1">Rancho / Origen</label>
                    <select value={recRanchoMode} onChange={(e) => setRecRanchoMode(e.target.value as any)} className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm bg-white">
                      <option value="Rancho La Estrella">Rancho La Estrella (Tubería)</option>
                      <option value="otro">Otro Rancho / Pipa Externa</option>
                    </select>
                  </div>
                </div>

                {recRanchoMode === 'otro' && (
                  <div>
                    <label className="block text-xs font-bold text-slate-600 mb-1">Nombre del Rancho / Pipa Proveedora *</label>
                    <input type="text" required value={recOtroRancho} onChange={(e) => setRecOtroRancho(e.target.value)} placeholder="Ej. Rancho San José · Pipa 2" className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm" />
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-teal-50/70 p-3.5 rounded-2xl border border-teal-200">
                  <div>
                    <label className="block text-xs font-bold text-teal-900 mb-1">Litros Recibidos (L) *</label>
                    <input type="number" step="0.1" min="1" required value={recLitros} onChange={(e) => setRecLitros(e.target.value)} placeholder="Ej. 2500" className="w-full px-3 py-2 border border-teal-300 rounded-xl text-sm font-black bg-white" />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-teal-900 mb-1">Destino Inmediato *</label>
                    <select value={recDestino} onChange={(e) => setRecDestino(e.target.value as any)} className="w-full px-3 py-2 border border-teal-300 rounded-xl text-xs font-bold bg-white">
                      <option value="termo">Directo a Termo (hoy o día sig.)</option>
                      <option value="pasteurizado">Pasteurizado / Descremado hoy</option>
                      <option value="directo_tina">Directo a Tina de Queso</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">Termo / Silo N.º</label>
                    <input type="text" value={recTermoNumero} onChange={(e) => setRecTermoNumero(e.target.value)} placeholder="Termo 1" className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm bg-white" />
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-6 gap-2 bg-slate-50 p-3 rounded-2xl border border-slate-200">
                  <div>
                    <label className="block text-[10px] font-bold text-slate-600 mb-1">Temp °C (≤4)</label>
                    <input type="number" step="0.1" value={recTempC} onChange={(e) => setRecTempC(e.target.value)} className="w-full px-2 py-1.5 border border-slate-300 rounded-lg text-xs font-bold bg-white" />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-slate-600 mb-1">Alcohol 72%</label>
                    <select value={recAlcohol} onChange={(e) => setRecAlcohol(e.target.value)} className="w-full px-2 py-1.5 border border-slate-300 rounded-lg text-xs bg-white">
                      <option value="Negativo">Neg (-)</option>
                      <option value="Positivo">Pos (+)</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-slate-600 mb-1">Acidez °D</label>
                    <input type="number" step="0.1" value={recAcidez} onChange={(e) => setRecAcidez(e.target.value)} className="w-full px-2 py-1.5 border border-slate-300 rounded-lg text-xs bg-white" />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-slate-600 mb-1">Densidad</label>
                    <input type="number" step="0.001" value={recDensidad} onChange={(e) => setRecDensidad(e.target.value)} className="w-full px-2 py-1.5 border border-slate-300 rounded-lg text-xs bg-white" />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-slate-600 mb-1">Grasa %</label>
                    <input type="number" step="0.1" value={recGrasa} onChange={(e) => setRecGrasa(e.target.value)} placeholder="3.5" className="w-full px-2 py-1.5 border border-slate-300 rounded-lg text-xs bg-white" />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-slate-600 mb-1">Antibiótico</label>
                    <select value={recAntibioticos} onChange={(e) => setRecAntibioticos(e.target.value)} className="w-full px-2 py-1.5 border border-slate-300 rounded-lg text-xs bg-white">
                      <option value="Negativo">Neg (-)</option>
                      <option value="Positivo">Pos (+)</option>
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-slate-600 mb-1">
                      Lote Origen Leche ({recRanchoMode === 'Rancho La Estrella' ? `auto ${buildLecheLaEstrellaLot(recFecha)}` : 'opcional · auto LEC-DDMMAA'})
                    </label>
                    <input
                      type="text"
                      value={recLoteOrigen}
                      onChange={(e) => setRecLoteOrigen(e.target.value)}
                      placeholder={
                        recRanchoMode === 'Rancho La Estrella'
                          ? `Auto: ${buildLecheLaEstrellaLot(recFecha)} (dejar vacío)`
                          : 'Ej. LEC-101226-01 (o dejar vacío)'
                      }
                      className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-600 mb-1">Notas Plataforma (opcional)</label>
                    <input type="text" value={recNotas} onChange={(e) => setRecNotas(e.target.value)} placeholder="Observaciones de plataforma" className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm" />
                  </div>
                </div>

                <button type="submit" disabled={saving} className="w-full py-3 bg-teal-600 hover:bg-teal-700 text-white rounded-2xl font-black text-sm shadow-md transition-colors disabled:opacity-50">
                  {saving ? 'Guardando...' : 'Registrar Entrada de Leche / Termo (Fase 0)'}
                </button>
              </form>

              <div className="lg:col-span-5 bg-white rounded-3xl border border-slate-200 p-5 shadow-sm space-y-3">
                <div className="flex items-center justify-between">
                  <h4 className="font-black text-slate-800 text-sm">Leche Disponible en Termos ({counts.recepcionLeche})</h4>
                  <span className="text-xs font-black text-teal-800 bg-teal-50 border border-teal-200 px-2.5 py-0.5 rounded-full">
                    {counts.litrosTermoTotal} L totales
                  </span>
                </div>
                {(pipeline?.termosAbiertos || []).length === 0 ? (
                  <p className="text-xs text-slate-400 py-8 text-center">No hay leche almacenada en Termo con saldo abierto.</p>
                ) : (
                  <div className="space-y-3 max-h-[480px] overflow-y-auto pr-1">
                    {(pipeline?.termosAbiertos || []).map((lot: any) => (
                      <div key={lot.id} className="p-3.5 rounded-2xl border border-teal-200 bg-teal-50/40 space-y-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono font-black text-xs text-teal-900">{lot.lote}</span>
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-white border border-teal-200 text-teal-800">
                            {lot.termoNumero || 'Termo'} · {lot.diasReposo === 0 ? 'Hoy' : `Hace ${lot.diasReposo} día(s)`}
                          </span>
                        </div>
                        <div className="text-xs text-slate-700">
                          <b>{lot.rancho}</b> · {lot.fecha} {lot.horaInicio ? `(${lot.horaInicio})` : ''}
                        </div>
                        <div className="flex items-center justify-between text-xs bg-white p-2 rounded-xl border border-slate-100">
                          <span>Disponible: <b className="text-teal-700">{lot.saldoDisponible} L</b> / {lot.cantidadInicial} L</span>
                          <span className="text-[11px] text-slate-500">Temp: {lot.pruebasPlataforma?.tempC ?? '-'}°C</span>
                        </div>
                        <div className="flex gap-2">
                          <button type="button" onClick={() => jumpFromTermoToDescremado(lot)} className="flex-1 py-1.5 bg-sky-600 hover:bg-sky-700 text-white rounded-xl text-[11px] font-bold flex items-center justify-center gap-1">
                            A Descremado <ArrowRight className="w-3 h-3" />
                          </button>
                          <button type="button" onClick={() => jumpFromTermoToBase(lot)} className="flex-1 py-1.5 bg-amber-600 hover:bg-amber-700 text-white rounded-xl text-[11px] font-bold flex items-center justify-center gap-1">
                            Directo a Base <ArrowRight className="w-3 h-3" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* ---------------------------------------------------------- */}
          {/* FASE 1: DESCREMADO (LT-PRO-01 · CON SOPORTE TERMO) */}
          {/* ---------------------------------------------------------- */}
          {activePhase === 'descremado' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              <form onSubmit={handleSaveDescremado} className="lg:col-span-7 bg-white rounded-3xl border border-slate-200 p-5 shadow-sm space-y-4">
                <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                  <div>
                    <h3 className="font-black text-slate-900 text-base">Registrar Lote de Descremado y Pasteurizado (LT-PRO-01)</h3>
                    <p className="text-xs text-slate-500">
                      Jala leche de un <b>Termo almacenado (sin duplicar gasto)</b> o captura leche directa con su <b>Lote de Origen obligatorio</b>.
                    </p>
                  </div>
                </div>

                {(pipeline?.termosAbiertos || []).length > 0 && (
                  <div className="p-3 bg-teal-50/70 rounded-2xl border border-teal-200">
                    <label className="block text-xs font-bold text-teal-900 mb-1">
                      Usar Leche de Termo Almacenado (LT-REC-03 · Sin Duplicar Gasto)
                    </label>
                    <select
                      value={descTermoLotId}
                      onChange={(e) => {
                        setDescTermoLotId(e.target.value);
                        const t = (pipeline?.termosAbiertos || []).find((x: any) => x.id === e.target.value);
                        if (t) {
                          setDescEnteraLts(String(t.saldoDisponible || ''));
                        }
                      }}
                      className="w-full px-3 py-2 border border-teal-300 rounded-xl text-xs font-bold bg-white"
                    >
                      <option value="">-- Leche directa del día (sin Termo previo) --</option>
                      {(pipeline?.termosAbiertos || []).map((t: any) => (
                        <option key={t.id} value={t.id}>
                          {t.lote} · {t.termoNumero || 'Termo'} ({t.rancho} · {t.fecha}) · Disp: {t.saldoDisponible} L
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-slate-600 mb-1">Fecha</label>
                    <input
                      type="date"
                      value={descFecha}
                      onChange={(e) => setDescFecha(e.target.value)}
                      required
                      className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm"
                    />
                  </div>
                  {!descTermoLotId ? (
                    <div>
                      <label className="block text-xs font-bold text-rose-700 mb-1">
                        Lote de Origen Leche {descRanchoMode === 'Rancho La Estrella' ? '(Auto La Estrella)' : '*'}
                      </label>
                      <input
                        type="text"
                        required={descRanchoMode !== 'Rancho La Estrella'}
                        value={descLoteOrigenLeche}
                        onChange={(e) => setDescLoteOrigenLeche(e.target.value)}
                        placeholder={
                          descRanchoMode === 'Rancho La Estrella'
                            ? `Auto: ${buildLecheLaEstrellaLot(descFecha)}`
                            : 'Ej. LEC-101226-01 (obligatorio)'
                        }
                        className="w-full px-3 py-2 border border-amber-300 rounded-xl text-sm font-mono font-bold bg-amber-50/40"
                      />
                    </div>
                  ) : (
                    <div>
                      <label className="block text-xs font-bold text-teal-800 mb-1">Lote Heredado de Termo</label>
                      <div className="px-3 py-2 bg-teal-50 border border-teal-200 rounded-xl text-xs font-mono font-black text-teal-900">
                        {(pipeline?.termosAbiertos || []).find((x: any) => x.id === descTermoLotId)?.lote || 'Termo seleccionado'} (sin duplicar gasto)
                      </div>
                    </div>
                  )}
                </div>

                {!descTermoLotId && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-bold text-slate-600 mb-1">Rancho Origen</label>
                      <select
                        value={descRanchoMode}
                        onChange={(e) => setDescRanchoMode(e.target.value as any)}
                        className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm bg-white"
                      >
                        <option value="Rancho La Estrella">Rancho La Estrella (Tubería)</option>
                        <option value="otro">Otro Rancho (Compra Externa)</option>
                      </select>
                    </div>
                    {descRanchoMode === 'otro' && (
                      <div>
                        <label className="block text-xs font-bold text-slate-600 mb-1">Nombre del Rancho Proveedor</label>
                        <input
                          type="text"
                          value={descOtroRancho}
                          onChange={(e) => setDescOtroRancho(e.target.value)}
                          placeholder="Ej. Rancho San José"
                          required
                          className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm"
                        />
                      </div>
                    )}
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-sky-50/70 p-3.5 rounded-2xl border border-sky-100">
                  <div>
                    <label className="block text-xs font-bold text-sky-900 mb-1">Leche Entera (L)</label>
                    <input
                      type="number"
                      step="0.01"
                      required
                      value={descEnteraLts}
                      onChange={(e) => setDescEnteraLts(e.target.value)}
                      placeholder="Ej. 2000"
                      className="w-full px-3 py-2 border border-sky-200 rounded-xl text-sm font-bold bg-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-sky-900 mb-1">Lote Leche Descremada (L)</label>
                    <input
                      type="number"
                      step="0.01"
                      required
                      value={descDescremadaLts}
                      onChange={(e) => setDescDescremadaLts(e.target.value)}
                      placeholder="Ej. 1850"
                      className="w-full px-3 py-2 border border-sky-200 rounded-xl text-sm font-bold bg-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-amber-900 mb-1">Lote Crema Natural (Padre) · kg</label>
                    <input
                      type="number"
                      step="0.01"
                      required
                      value={descCremaKg}
                      onChange={(e) => setDescCremaKg(e.target.value)}
                      placeholder="Ej. 240"
                      className="w-full px-3 py-2 border border-amber-200 rounded-xl text-sm font-bold bg-white"
                    />
                    {Number(descCremaKg) > 0 && (
                      <div className="mt-1 text-[10px] font-bold text-amber-800">
                        ≈ {(Number(descCremaKg) / 80).toFixed(1)} botes / baches (~80 kg c/u)
                      </div>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-slate-600 mb-1">Termo Inicial (opc.)</label>
                    <input
                      type="number"
                      step="0.1"
                      value={descTermoIni}
                      onChange={(e) => setDescTermoIni(e.target.value)}
                      className="w-full px-3 py-2 border border-slate-200 rounded-xl text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-600 mb-1">Termo Cierre (opc.)</label>
                    <input
                      type="number"
                      step="0.1"
                      value={descTermoFin}
                      onChange={(e) => setDescTermoFin(e.target.value)}
                      className="w-full px-3 py-2 border border-slate-200 rounded-xl text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-sky-900 mb-1">pH antes proceso</label>
                    <input
                      type="number"
                      step="0.01"
                      value={descPhAntes}
                      onChange={(e) => setDescPhAntes(e.target.value)}
                      placeholder="Ej. 6.65"
                      className="w-full px-3 py-2 border border-sky-200 rounded-xl text-sm bg-sky-50/40 font-semibold"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-sky-900 mb-1">pH después proceso</label>
                    <input
                      type="number"
                      step="0.01"
                      value={descPhDespues}
                      onChange={(e) => setDescPhDespues(e.target.value)}
                      placeholder="Ej. 6.60"
                      className="w-full px-3 py-2 border border-sky-200 rounded-xl text-sm bg-sky-50/40 font-semibold"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-600 mb-1">Notas (opcional)</label>
                  <input
                    type="text"
                    value={descNotas}
                    onChange={(e) => setDescNotas(e.target.value)}
                    placeholder="Observaciones de acidez, temperatura, etc."
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl text-sm"
                  />
                </div>

                {descremadoValidation && descremadoValidation.alerts.length > 0 && (
                  <div
                    className={`p-3 rounded-2xl border text-xs space-y-2 ${
                      descremadoValidation.overallSeverity === 'critical'
                        ? 'bg-red-50 border-red-300 text-red-900'
                        : 'bg-amber-50 border-amber-300 text-amber-900'
                    }`}
                  >
                    <div className="font-bold flex items-center gap-1.5">
                      <ShieldAlert className="w-4 h-4 shrink-0" />
                      <span>
                        {descremadoValidation.overallSeverity === 'critical'
                          ? 'Alerta Crítica de Rendimiento en Descremado'
                          : 'Advertencia de Rendimiento en Descremado'}
                      </span>
                    </div>
                    {descremadoValidation.alerts.map((a) => (
                      <p key={a.id}>{a.message}</p>
                    ))}
                    {descremadoValidation.overallSeverity === 'critical' &&
                      recipesConfig?.alertParams.requireReasonOnCritical && (
                        <div>
                          <label className="block font-bold text-[11px] mb-1">
                            Motivo para autorizar desviación (si los datos son reales):
                          </label>
                          <input
                            type="text"
                            value={descAlertReason}
                            onChange={(e) => setDescAlertReason(e.target.value)}
                            placeholder="Ej. Leche con alto contenido graso / prueba especial..."
                            className="w-full px-2.5 py-1.5 rounded-lg border border-red-300 bg-white text-xs"
                          />
                        </div>
                      )}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={saving}
                  className="w-full py-3 bg-sky-600 hover:bg-sky-700 text-white rounded-2xl font-black text-sm shadow-md transition-colors disabled:opacity-50"
                >
                  {saving ? 'Guardando...' : 'Guardar Lote de Descremado (Fase 1)'}
                </button>
              </form>

              {/* Lotes de Descremado Abiertos */}
              <div className="lg:col-span-5 bg-white rounded-3xl border border-slate-200 p-5 shadow-sm space-y-3">
                <h4 className="font-black text-slate-800 text-sm">Lotes de Descremado Disponibles ({counts.descremado})</h4>
                {(pipeline?.descremadosAbiertos || []).length === 0 ? (
                  <p className="text-xs text-slate-400 py-8 text-center">No hay lotes de descremado con saldo abierto.</p>
                ) : (
                  <div className="space-y-3 max-h-[460px] overflow-y-auto pr-1">
                    {(pipeline?.descremadosAbiertos || []).map((lot: any) => (
                      <div key={lot.id} className="p-3.5 rounded-2xl border border-sky-200 bg-sky-50/40 space-y-2.5">
                        <div className="flex items-center justify-between">
                          <span className="font-mono font-black text-xs text-sky-900">{lot.lote}</span>
                          <span className="text-[11px] font-bold text-slate-500">{lot.fecha} · {lot.rancho}</span>
                        </div>
                        {lot.termoLote && (
                          <div className="text-[10px] font-bold text-teal-700">↳ Leche de Termo: {lot.termoLote}</div>
                        )}
                        <div className="grid grid-cols-2 gap-2 text-xs">
                          <div className="bg-white p-2 rounded-xl border border-slate-100">
                            <div className="text-[10px] text-slate-400 font-bold">Lote Leche Descremada</div>
                            <div className="font-black text-sky-700">{lot.saldoLecheDescremadaLts || 0} L</div>
                          </div>
                          <div className="bg-white p-2 rounded-xl border border-slate-100">
                            <div className="text-[10px] text-slate-400 font-bold">Lote Crema Natural (Padre)</div>
                            <div className="font-black text-amber-700">
                              {lot.saldoCremaNaturalKg || 0} kg
                              {(lot.saldoCremaNaturalKg || 0) > 0 && (
                                <span className="ml-1 text-[10px] font-bold text-amber-600">
                                  (≈ {((lot.saldoCremaNaturalKg || 0) / 80).toFixed(1)} botes)
                                </span>
                              )}
                            </div>
                          </div>
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {(lot.saldoLecheDescremadaLts || 0) > 0.5 && (
                            <button
                              type="button"
                              onClick={() => jumpFromDescremadoToBase(lot, 'leche_descremada', 'fundidos')}
                              className="w-full py-1.5 bg-orange-600 hover:bg-orange-700 text-white rounded-xl text-[11px] font-bold flex items-center justify-center gap-1"
                            >
                              Leche Descremada → Fundidos (Mozz.) <ArrowRight className="w-3 h-3" />
                            </button>
                          )}
                          {(lot.saldoCremaNaturalKg || 0) > 0.5 && (
                            <>
                              <button
                                type="button"
                                onClick={() => jumpFromDescremadoToBase(lot, 'crema', 'crema', 'crema_bolsa')}
                                className="flex-1 min-w-[115px] py-1.5 px-2 bg-amber-600 hover:bg-amber-700 text-white rounded-xl text-[11px] font-bold flex items-center justify-center gap-1"
                              >
                                Crema Bolsa (40/60) <ArrowRight className="w-3 h-3" />
                              </button>
                              <button
                                type="button"
                                onClick={() => jumpFromDescremadoToBase(lot, 'crema', 'crema', 'crema_natural')}
                                className="flex-1 min-w-[115px] py-1.5 px-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-[11px] font-bold flex items-center justify-center gap-1"
                              >
                                Crema Natural (80/20) <ArrowRight className="w-3 h-3" />
                              </button>
                              <button
                                type="button"
                                onClick={() => jumpFromDescremadoToBase(lot, 'crema', 'crema', 'crema_pedido')}
                                className="flex-1 min-w-[105px] py-1.5 px-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-[11px] font-bold flex items-center justify-center gap-1"
                              >
                                Crema Especial <ArrowRight className="w-3 h-3" />
                              </button>
                              <button
                                type="button"
                                onClick={() => jumpFromDescremadoToBase(lot, 'crema', 'mantequilla')}
                                className="flex-1 min-w-[100px] py-1.5 px-2 bg-yellow-600 hover:bg-yellow-700 text-white rounded-xl text-[11px] font-bold flex items-center justify-center gap-1"
                              >
                                Mantequilla <ArrowRight className="w-3 h-3" />
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* ---------------------------------------------------------- */}
          {/* FASE 2: BASE / PASTA (7 LÍNEAS OFICIALES + LOTE ORIGEN OBLIGATORIO) */}
          {/* ---------------------------------------------------------- */}
          {activePhase === 'base' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              <form onSubmit={handleSaveBase} className="lg:col-span-7 bg-white rounded-3xl border border-slate-200 p-5 shadow-sm space-y-4">
                <div className="border-b border-slate-100 pb-3 flex items-center justify-between flex-wrap gap-2">
                  <div>
                    <h3 className="font-black text-slate-900 text-base">Capturar Producción Base / Pasta (7 Líneas Oficiales)</h3>
                    <p className="text-xs text-slate-500">
                      Selecciona línea, origen de leche (<b>Termo día ant.</b>, <b>Descremado</b> o directa) y captura <b>Lote de Origen obligatorio</b> en cada insumo.
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {onOpenCalculator && (
                      <button
                        type="button"
                        onClick={onOpenCalculator}
                        className="text-[11px] font-bold px-2.5 py-1 bg-emerald-50 text-emerald-700 border border-emerald-200 rounded-lg hover:bg-emerald-100 flex items-center gap-1"
                      >
                        <Calculator className="w-3.5 h-3.5" />
                        Calculadora
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => applyFamilyRecipeTemplate(baseFamilia)}
                      className="text-[11px] font-bold px-2.5 py-1 bg-indigo-50 text-indigo-700 border border-indigo-200 rounded-lg hover:bg-indigo-100"
                    >
                      Cargar insumos de receta
                    </button>
                  </div>
                </div>

                {/* Selector visual de las 7 líneas exactas */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {[
                    { id: 'calientes', label: '1. Calientes', code: 'LT-PRO-03', sub: 'Cheddar, Manchego, Chihuahua' },
                    { id: 'frios', label: '2. Fríos', code: 'LT-PRO-05', sub: 'Panela, Fresco, Ranchero, Adobera' },
                    { id: 'fundidos', label: '3. Fundidos', code: 'LT-PRO-06', sub: 'Oaxaca, Mozzarella, Asadero, Pizz.' },
                    { id: 'jocoque', label: '4. Jocoques', code: 'LT-PRO-07', sub: 'Líquido y Seco / Sabores' },
                    { id: 'crema', label: '5. Crema', code: 'LT-PRO-02', sub: 'Natural y Bolsa' },
                    { id: 'mantequilla', label: '6. Mantequilla', code: 'LT-PRO-08', sub: 'Con Sal y Sin Sal' },
                    { id: 'yogurt', label: '7. Yogurt', code: 'LT-PRO-04', sub: 'Base 19 Sabores' }
                  ].map((f) => (
                    <button
                      type="button"
                      key={f.id}
                      onClick={() => {
                        setBaseFamilia(f.id);
                        applyFamilyRecipeTemplate(f.id);
                        if (f.id === 'crema' || f.id === 'mantequilla') {
                          setBaseRamaDescremado('crema');
                        } else if (f.id === 'fundidos') {
                          setBaseRamaDescremado('leche_descremada');
                        } else {
                          setBaseOrigenDescremado('');
                        }
                      }}
                      className={`p-2.5 rounded-xl border text-left transition-all ${
                        baseFamilia === f.id
                          ? 'bg-amber-50 border-amber-500 ring-2 ring-amber-200'
                          : 'bg-white border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="font-black text-xs text-slate-900">{f.label}</span>
                        <span className="text-[9px] font-mono font-bold text-slate-400">{f.code}</span>
                      </div>
                      <div className="text-[10px] text-slate-500 truncate mt-0.5">{f.sub}</div>
                    </button>
                  ))}
                </div>

                {/* Selector de Receta específica para validar Alertas */}
                {baseRecipesForFamily.length > 0 && (
                  <div className="p-2.5 rounded-2xl bg-emerald-50/70 border border-emerald-200 flex flex-wrap items-center justify-between gap-2">
                    <div className="text-[11px] font-bold text-emerald-900 flex items-center gap-1.5">
                      <ShieldAlert className="w-3.5 h-3.5 text-emerald-700" />
                      <span>Receta de referencia (alertas):</span>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {baseRecipesForFamily.map((rec) => (
                        <button
                          key={rec.id}
                          type="button"
                          onClick={() => {
                            setBaseRecipeId(rec.id);
                            setBaseCustomCremaPct(rec.defaultCremaNaturalPct);
                          }}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition ${
                            activeBaseRecipe?.id === rec.id
                              ? 'bg-emerald-600 text-white border-emerald-600'
                              : 'bg-white text-emerald-800 border-emerald-200 hover:bg-emerald-100'
                          }`}
                        >
                          {rec.nombre}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-slate-600 mb-1">Fecha Producción</label>
                    <input
                      type="date"
                      value={baseFecha}
                      onChange={(e) => setBaseFecha(e.target.value)}
                      required
                      className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm"
                    />
                  </div>

                  {(baseFamilia === 'crema' || baseFamilia === 'mantequilla' || baseFamilia === 'fundidos') && (pipeline?.descremadosAbiertos || []).length > 0 ? (
                    <div>
                      <label className="block text-xs font-bold text-sky-700 mb-1">
                        Vincular Lote de Descremado {baseFamilia === 'fundidos' ? '(Opcional · Mozzarella)' : '(Crema Natural)'}
                      </label>
                      <select
                        value={baseOrigenDescremado}
                        onChange={(e) => {
                          setBaseOrigenDescremado(e.target.value);
                          if (e.target.value) setBaseTermoLotId('');
                          const found = (pipeline?.descremadosAbiertos || []).find((d: any) => d.id === e.target.value);
                          if (found) {
                            const rama = baseFamilia === 'crema' || baseFamilia === 'mantequilla' ? 'crema' : 'leche_descremada';
                            setBaseRamaDescremado(rama);
                            if (rama === 'crema') {
                              const dispKg = Number(found.saldoCremaNaturalKg) || 0;
                              const defaultKg = baseFamilia === 'crema' && dispKg > 0 ? Math.min(80, dispKg) : dispKg;
                              setBaseCantPadre(defaultKg > 0 ? String(Number(defaultKg.toFixed(2))) : '');
                            } else {
                              setBaseCantPadre(String(found.saldoLecheDescremadaLts));
                            }
                          }
                        }}
                        className="w-full px-3 py-2 border border-sky-300 rounded-xl text-xs bg-sky-50/40 font-semibold"
                      >
                        <option value="">-- Sin descremado (usar Termo o Leche directa) --</option>
                        {(pipeline?.descremadosAbiertos || []).map((d: any) => (
                          <option key={d.id} value={d.id}>
                            {d.lote} ({d.rancho}) · Leche Desc: {d.saldoLecheDescremadaLts}L | Crema Padre: {d.saldoCremaNaturalKg}kg
                          </option>
                        ))}
                      </select>
                    </div>
                  ) : (
                    <div>
                      <label className="block text-xs font-bold text-teal-800 mb-1">
                        Leche de Termo Almacenado (LT-REC-03 · Sin duplicar gasto)
                      </label>
                      <select
                        value={baseTermoLotId}
                        onChange={(e) => {
                          setBaseTermoLotId(e.target.value);
                          const t = (pipeline?.termosAbiertos || []).find((x: any) => x.id === e.target.value);
                          if (t) {
                            setBaseLitrosTermo(String(t.saldoDisponible || ''));
                            setBaseLecheEnteraLts('');
                          }
                        }}
                        className="w-full px-3 py-2 border border-teal-300 rounded-xl text-xs bg-teal-50/40 font-semibold"
                      >
                        <option value="">-- Leche directa de hoy (sin Termo previo) --</option>
                        {(pipeline?.termosAbiertos || []).map((t: any) => (
                          <option key={t.id} value={t.id}>
                            {t.lote} · {t.termoNumero || 'Termo'} ({t.rancho} · {t.fecha}) · Disp: {t.saldoDisponible} L
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>

                {/* Si usa fundidos/crema/mantequilla sin descremado y hay termos abiertos, mostrar también selector Termo */}
                {!baseOrigenDescremado && (baseFamilia === 'crema' || baseFamilia === 'mantequilla' || baseFamilia === 'fundidos') && (pipeline?.termosAbiertos || []).length > 0 && (
                  <div className="p-2.5 bg-teal-50/60 rounded-xl border border-teal-200">
                    <label className="block text-[11px] font-bold text-teal-900 mb-1">
                      O usar Leche de Termo Almacenado (sin duplicar gasto):
                    </label>
                    <select
                      value={baseTermoLotId}
                      onChange={(e) => {
                        setBaseTermoLotId(e.target.value);
                        const t = (pipeline?.termosAbiertos || []).find((x: any) => x.id === e.target.value);
                        if (t) {
                          setBaseLitrosTermo(String(t.saldoDisponible || ''));
                          setBaseLecheEnteraLts('');
                        }
                      }}
                      className="w-full px-3 py-1.5 border border-teal-300 rounded-lg text-xs font-semibold bg-white"
                    >
                      <option value="">-- Sin Termo (leche directa) --</option>
                      {(pipeline?.termosAbiertos || []).map((t: any) => (
                        <option key={t.id} value={t.id}>
                          {t.lote} · {t.termoNumero || 'Termo'} ({t.rancho} · {t.fecha}) · Disp: {t.saldoDisponible} L
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {!baseOrigenDescremado && !baseTermoLotId && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-bold text-slate-600 mb-1">Rancho Origen</label>
                      <select
                        value={baseRanchoMode}
                        onChange={(e) => setBaseRanchoMode(e.target.value as any)}
                        className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm bg-white"
                      >
                        <option value="Rancho La Estrella">Rancho La Estrella (Tubería)</option>
                        <option value="otro">Otro Rancho (Compra Externa)</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-bold text-rose-700 mb-1">
                        Lote Origen Leche Directa {baseRanchoMode === 'Rancho La Estrella' ? '(Auto La Estrella)' : '*'}
                      </label>
                      <input
                        type="text"
                        value={baseLoteOrigenLeche}
                        onChange={(e) => setBaseLoteOrigenLeche(e.target.value)}
                        placeholder={
                          baseRanchoMode === 'Rancho La Estrella'
                            ? `Auto: ${buildLecheLaEstrellaLot(baseFecha)}`
                            : 'Obligatorio si usa leche directa'
                        }
                        className="w-full px-3 py-2 border border-amber-300 rounded-xl text-sm font-mono font-bold bg-amber-50/40"
                      />
                    </div>
                  </div>
                )}

                {!baseOrigenDescremado && !baseTermoLotId && baseRanchoMode === 'otro' && (
                  <div>
                    <label className="block text-xs font-bold text-slate-600 mb-1">Nombre del Rancho Proveedor</label>
                    <input
                      type="text"
                      value={baseOtroRancho}
                      onChange={(e) => setBaseOtroRancho(e.target.value)}
                      placeholder="Nombre del rancho"
                      required
                      className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm"
                    />
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-slate-50 p-3.5 rounded-2xl border border-slate-200">
                  {baseOrigenDescremado ? (
                    <div>
                      <label className="block text-xs font-bold text-sky-900 mb-1">
                        {baseRamaDescremado === 'crema'
                          ? 'Crema Natural (Padre) usada (kg)'
                          : 'Lote Leche Descremada (L)'}
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        required
                        value={baseCantPadre}
                        onChange={(e) => setBaseCantPadre(e.target.value)}
                        className="w-full px-3 py-2 border border-sky-300 rounded-xl text-sm font-bold bg-white"
                      />
                      {baseRamaDescremado === 'crema' && baseFamilia === 'crema' && (() => {
                        const selLot = (pipeline?.descremadosAbiertos || []).find((d: any) => d.id === baseOrigenDescremado);
                        const disp = Number(selLot?.saldoCremaNaturalKg) || 0;
                        const kgBote = Math.max(1, Number(baseKgPorBote) || 80);
                        const updateBotes = (nextBotes: number, nextKgBote = kgBote) => {
                          const clamped = Math.max(1, Math.min(30, nextBotes));
                          setBaseBotesCount(clamped);
                          const targetKg = disp > 0 ? Math.min(clamped * nextKgBote, disp) : clamped * nextKgBote;
                          setBaseCantPadre(String(Number(targetKg.toFixed(2))));
                        };
                        return (
                          <div className="mt-2 p-2 rounded-xl bg-amber-50 border border-amber-200 space-y-1.5">
                            <div className="flex items-center justify-between gap-1 text-[10px] font-bold text-amber-900">
                              <span>Baches / Botes (1 a 10+):</span>
                              {disp > 0 && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setBaseCantPadre(String(Number(disp.toFixed(2))));
                                    setBaseBotesCount(Math.max(1, Math.round(disp / kgBote)));
                                  }}
                                  className="px-1.5 py-0.5 rounded bg-slate-200 hover:bg-slate-300 text-slate-800"
                                >
                                  Todo ({Number(disp.toFixed(1))} kg)
                                </button>
                              )}
                            </div>
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => updateBotes(baseBotesCount - 1)}
                                className="w-6 h-6 rounded-lg bg-white border border-amber-300 hover:bg-amber-100 font-black text-amber-900 text-xs flex items-center justify-center"
                              >
                                −
                              </button>
                              <input
                                type="number"
                                min={1}
                                max={30}
                                value={baseBotesCount}
                                onChange={(e) => updateBotes(Number(e.target.value) || 1)}
                                className="w-11 px-1 py-0.5 text-center border border-amber-300 rounded-lg text-xs font-black bg-white"
                                title="Número de botes / baches"
                              />
                              <button
                                type="button"
                                onClick={() => updateBotes(baseBotesCount + 1)}
                                className="w-6 h-6 rounded-lg bg-white border border-amber-300 hover:bg-amber-100 font-black text-amber-900 text-xs flex items-center justify-center"
                              >
                                +
                              </button>
                              <span className="text-[10px] font-bold text-amber-800">×</span>
                              <input
                                type="number"
                                min={10}
                                max={200}
                                step="1"
                                value={baseKgPorBote}
                                onChange={(e) => {
                                  setBaseKgPorBote(e.target.value);
                                  const v = Number(e.target.value);
                                  if (v > 0) updateBotes(baseBotesCount, v);
                                }}
                                className="w-12 px-1 py-0.5 text-center border border-amber-300 rounded-lg text-xs font-bold bg-white"
                                title="Kg promedio por bote"
                              />
                              <span className="text-[10px] text-amber-800 font-semibold">kg</span>
                            </div>
                            <button
                              type="button"
                              onClick={() => applyCremaBotesMix()}
                              className="w-full py-1 px-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-[10px] font-black transition-colors"
                            >
                              Calcular mezcla ({activeBaseRecipe?.nombre || 'Crema'})
                            </button>
                          </div>
                        );
                      })()}
                    </div>
                  ) : baseTermoLotId ? (
                    <div>
                      <label className="block text-xs font-bold text-teal-900 mb-1">Litros tomados del Termo *</label>
                      <input
                        type="number"
                        step="0.01"
                        required
                        value={baseLitrosTermo}
                        onChange={(e) => setBaseLitrosTermo(e.target.value)}
                        className="w-full px-3 py-2 border border-teal-300 rounded-xl text-sm font-black bg-white"
                      />
                    </div>
                  ) : (
                    <div>
                      <label className="block text-xs font-bold text-slate-700 mb-1">Leche Entera (L)</label>
                      <input
                        type="number"
                        step="0.01"
                        value={baseLecheEnteraLts}
                        onChange={(e) => setBaseLecheEnteraLts(e.target.value)}
                        placeholder="Ej. 1500"
                        className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm font-bold bg-white"
                      />
                    </div>
                  )}
                  <div>
                    <label className="block text-xs font-bold text-emerald-900 mb-1">
                      {baseFamilia === 'yogurt' ? 'Base Yogurt Natural (Kg) *' : 'Base Obtenida (Kg) *'}
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      required
                      value={baseCantidadObtenida}
                      onChange={(e) => setBaseCantidadObtenida(e.target.value)}
                      placeholder="Ej. 220"
                      className="w-full px-3 py-2 border border-emerald-300 rounded-xl text-sm font-bold bg-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">Suero / Merma (opcional)</label>
                    <input
                      type="number"
                      step="0.1"
                      value={baseSuero}
                      onChange={(e) => setBaseSuero(e.target.value)}
                      placeholder="Suero L"
                      className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm bg-white"
                    />
                  </div>
                </div>

                {/* Control de pH y Acidez Inicial en Quesos Fríos (LT-PRO-05 Rev. 02) */}
                {baseFamilia === 'frios' && (
                  <div className="p-3 rounded-2xl bg-sky-50/80 border border-sky-200 space-y-2">
                    <div className="text-[11px] font-black text-sky-950">
                      Quesos Fríos (Panela · Fresco · Ranchero · Adobera Natural / Saborizada) — Control de pH (LT-PRO-05)
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <div>
                        <label className="block text-[10px] font-bold text-slate-700 mb-0.5">Acidez inicial (°D)</label>
                        <input
                          type="text"
                          value={baseAcidez}
                          onChange={(e) => setBaseAcidez(e.target.value)}
                          placeholder="Ej. 16.5 °D"
                          className="w-full px-2.5 py-1.5 border border-sky-200 rounded-xl text-xs bg-white"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold text-sky-950 mb-0.5">pH antes del proceso</label>
                        <input
                          type="number"
                          step="0.01"
                          value={basePhAntes}
                          onChange={(e) => setBasePhAntes(e.target.value)}
                          placeholder="Ej. 6.65"
                          className="w-full px-2.5 py-1.5 border border-sky-300 rounded-xl text-xs bg-white font-semibold"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold text-sky-950 mb-0.5">pH después del proceso</label>
                        <input
                          type="number"
                          step="0.01"
                          value={basePhDespues}
                          onChange={(e) => setBasePhDespues(e.target.value)}
                          placeholder="Ej. 6.50"
                          className="w-full px-2.5 py-1.5 border border-sky-300 rounded-xl text-xs bg-white font-semibold"
                        />
                      </div>
                    </div>
                  </div>
                )}

                {/* Control de pH (antes/hilado/después) y Registro Constante de Temperaturas en Quesos Fundidos (LT-PRO-06 Rev. 02) */}
                {baseFamilia === 'fundidos' && (
                  <div className="p-3.5 rounded-2xl bg-rose-50/70 border border-rose-200 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-1">
                      <span className="text-xs font-black text-rose-950">
                        Quesos Fundidos · pH Antes / Hilado / Después y Registro Constante de Temperaturas (LT-PRO-06)
                      </span>
                      <span className="text-[10px] font-bold text-rose-700">
                        Oaxaca · Mozzarella · Asadero · Pizzero
                      </span>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                      <div>
                        <label className="block text-[10px] font-bold text-slate-700 mb-0.5">Acidez inicial (°D)</label>
                        <input
                          type="number"
                          step="0.1"
                          value={baseAcidez}
                          onChange={(e) => setBaseAcidez(e.target.value)}
                          placeholder="Ej. 16.5"
                          className="w-full px-2 py-1.5 border border-rose-200 rounded-lg text-xs bg-white"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold text-rose-950 mb-0.5">pH antes del proceso</label>
                        <input
                          type="number"
                          step="0.01"
                          value={basePhAntes}
                          onChange={(e) => setBasePhAntes(e.target.value)}
                          placeholder="Ej. 6.65"
                          className="w-full px-2 py-1.5 border border-rose-300 rounded-lg text-xs bg-white font-bold"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold text-rose-900 mb-0.5">pH punto hilado</label>
                        <input
                          type="number"
                          step="0.01"
                          value={fundPhHilado}
                          onChange={(e) => setFundPhHilado(e.target.value)}
                          placeholder="5.1–5.3"
                          className="w-full px-2 py-1.5 border border-rose-300 rounded-lg text-xs bg-white font-bold"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold text-rose-950 mb-0.5">pH después proceso</label>
                        <input
                          type="number"
                          step="0.01"
                          value={basePhDespues}
                          onChange={(e) => setBasePhDespues(e.target.value)}
                          placeholder="Ej. 5.20"
                          className="w-full px-2 py-1.5 border border-rose-300 rounded-lg text-xs bg-white font-bold"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold text-slate-700 mb-0.5">Temp. fundido (°C)</label>
                        <input
                          type="number"
                          step="0.1"
                          value={fundTempFundido}
                          onChange={(e) => setFundTempFundido(e.target.value)}
                          placeholder="Ej. 78"
                          className="w-full px-2 py-1.5 border border-rose-200 rounded-lg text-xs bg-white font-semibold"
                        />
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[10px] font-black text-rose-950">
                          Registro Constante de Temperaturas (puedes seguir agregando lecturas después desde la tarjeta del lote):
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setFundTomas((prev) => [
                              ...prev,
                              {
                                toma: prev.length + 1,
                                fecha: baseFecha || todayStr,
                                hora: '',
                                tempC: '',
                                etapa: FUNDIDOS_DEFAULT_STAGES[prev.length] || `Toma #${prev.length + 1}`
                              }
                            ])
                          }
                          className="px-2 py-0.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[10px] font-bold flex items-center gap-0.5 shrink-0"
                        >
                          <Plus className="w-3 h-3" /> Toma
                        </button>
                      </div>
                      <div className="space-y-1">
                        {fundTomas.map((t, idx) => (
                          <div key={idx} className="grid grid-cols-12 gap-1 items-center">
                            <span className="col-span-1 text-[10px] font-black text-rose-900 text-center">#{idx + 1}</span>
                            <input
                              type="time"
                              value={t.hora}
                              onChange={(e) => {
                                const next = [...fundTomas];
                                next[idx] = { ...next[idx], hora: e.target.value };
                                setFundTomas(next);
                              }}
                              className="col-span-3 px-1.5 py-1 border border-rose-200 rounded-lg text-[11px] bg-white"
                            />
                            <input
                              type="number"
                              step="0.1"
                              value={t.tempC}
                              onChange={(e) => {
                                const next = [...fundTomas];
                                next[idx] = { ...next[idx], tempC: e.target.value };
                                setFundTomas(next);
                              }}
                              placeholder="°C"
                              className="col-span-2 px-1.5 py-1 border border-rose-300 rounded-lg text-xs font-bold bg-white"
                            />
                            <input
                              type="text"
                              value={t.etapa}
                              onChange={(e) => {
                                const next = [...fundTomas];
                                next[idx] = { ...next[idx], etapa: e.target.value };
                                setFundTomas(next);
                              }}
                              placeholder="Etapa / Punto"
                              className="col-span-5 px-1.5 py-1 border border-rose-200 rounded-lg text-[11px] bg-white"
                            />
                            <button
                              type="button"
                              onClick={() => setFundTomas(fundTomas.filter((_, i) => i !== idx))}
                              className="col-span-1 p-1 text-rose-500 hover:bg-rose-100 rounded-lg flex justify-center"
                              title="Quitar toma"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                )}

                {/* Nota operativa línea Crema (LT-PRO-02 Rev. 05) + Control de pH antes y después */}
                {baseFamilia === 'crema' && (
                  <div className="p-3 rounded-2xl bg-amber-50/80 border border-amber-200 space-y-2">
                    <div className="text-[11px] text-amber-950 flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="font-black text-amber-900">Regla LT-PRO-02:</span>
                      <span>
                        Divide el <b>Lote Crema Natural (Padre)</b> por botes (~80 kg). <b>Sin sorbato</b> · <b>Agua purificada</b> es opcional (solo si queda muy gruesa) · <b>Etiqueta y empaques</b> se calculan automáticamente en el costo final de <b>Fase Empaque</b>.
                      </span>
                    </div>
                    <div className="grid grid-cols-2 gap-2.5 pt-1">
                      <div>
                        <label className="block text-[11px] font-bold text-amber-950 mb-0.5">pH antes del proceso</label>
                        <input
                          type="number"
                          step="0.01"
                          value={basePhAntes}
                          onChange={(e) => setBasePhAntes(e.target.value)}
                          placeholder="Ej. 6.60"
                          className="w-full px-2.5 py-1.5 border border-amber-300 rounded-xl text-xs bg-white font-semibold"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-bold text-amber-950 mb-0.5">pH después del proceso</label>
                        <input
                          type="number"
                          step="0.01"
                          value={basePhDespues}
                          onChange={(e) => setBasePhDespues(e.target.value)}
                          placeholder="Ej. 6.55"
                          className="w-full px-2.5 py-1.5 border border-amber-300 rounded-xl text-xs bg-white font-semibold"
                        />
                      </div>
                    </div>
                  </div>
                )}

                {/* Insumos de formulación CON LOTE DE ORIGEN OBLIGATORIO */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between flex-wrap gap-1">
                    <label className="text-xs font-bold text-slate-700">
                      Insumos de Formulación — <span className="text-rose-700">Lote de Origen Obligatorio (*)</span>
                    </label>
                    <button
                      type="button"
                      onClick={() => setBaseInsumos([...baseInsumos, { nombre: '', cantidad: '', loteOrigen: '', origen: '' }])}
                      className="text-xs font-bold text-indigo-600 hover:text-indigo-800 flex items-center gap-1"
                    >
                      <Plus className="w-3.5 h-3.5" /> Agregar insumo
                    </button>
                  </div>
                  {baseInsumos.map((row, idx) => {
                    const lotSugs = getLotSuggestionsFor(row.nombre);
                    const listId = `base-lots-${idx}`;
                    const rowAlert = row.nombre ? baseValidation?.byIngredient?.[normalizeName(row.nombre)] : undefined;
                    const rowBorderClass =
                      rowAlert?.severity === 'critical'
                        ? 'border-red-400 bg-red-50/60'
                        : rowAlert?.severity === 'warning'
                          ? 'border-amber-400 bg-amber-50/50'
                          : rowAlert?.severity === 'ok'
                            ? 'border-emerald-300 bg-emerald-50/30'
                            : 'border-slate-200 bg-slate-50/70';
                    return (
                      <div key={idx} className={`grid grid-cols-12 gap-1.5 items-center p-2 rounded-xl border ${rowBorderClass}`}>
                        <select
                          value={row.nombre}
                          onChange={(e) => {
                            const next = [...baseInsumos];
                            const chosen = e.target.value;
                            const firstSug = getLotSuggestionsFor(chosen)[0];
                            next[idx] = {
                              ...next[idx],
                              nombre: chosen,
                              loteOrigen: firstSug?.loteOrigen || next[idx].loteOrigen,
                              origen: firstSug?.proveedor || next[idx].origen
                            };
                            setBaseInsumos(next);
                          }}
                          className="col-span-4 px-2 py-1.5 border border-slate-200 rounded-lg text-xs bg-white font-semibold"
                        >
                          <option value="">-- Insumo --</option>
                          {ingredientOptions.map((opt) => (
                            <option key={opt} value={opt}>
                              {opt} {costMap[opt] ? `($${costMap[opt].toFixed(2)})` : ''}
                            </option>
                          ))}
                        </select>
                        <input
                          type="text"
                          placeholder="Origen / Prov."
                          value={row.origen}
                          onChange={(e) => {
                            const next = [...baseInsumos];
                            next[idx].origen = e.target.value;
                            setBaseInsumos(next);
                          }}
                          className="col-span-2 px-2 py-1.5 border border-slate-200 rounded-lg text-xs bg-white"
                        />
                        <div className="col-span-3">
                          <input
                            type="text"
                            list={listId}
                            placeholder="Lote Origen *"
                            value={row.loteOrigen}
                            onChange={(e) => {
                              const next = [...baseInsumos];
                              next[idx].loteOrigen = e.target.value;
                              setBaseInsumos(next);
                            }}
                            className={`w-full px-2 py-1.5 border rounded-lg text-xs font-mono font-bold ${
                              Number(row.cantidad) > 0 && !row.loteOrigen.trim()
                                ? 'border-rose-400 bg-rose-50'
                                : 'border-amber-300 bg-amber-50/40'
                            }`}
                          />
                          <datalist id={listId}>
                            {lotSugs.map((s, si) => (
                              <option key={si} value={s.loteOrigen}>
                                {s.proveedor} · {s.fechaCompra}
                              </option>
                            ))}
                          </datalist>
                        </div>
                        <input
                          type="number"
                          step="0.001"
                          placeholder="Cant."
                          value={row.cantidad}
                          onChange={(e) => {
                            const next = [...baseInsumos];
                            next[idx].cantidad = e.target.value;
                            setBaseInsumos(next);
                          }}
                          className="col-span-2 px-2 py-1.5 border border-slate-200 rounded-lg text-xs font-bold bg-white"
                        />
                        <button
                          type="button"
                          onClick={() => setBaseInsumos(baseInsumos.filter((_, i) => i !== idx))}
                          className="col-span-1 p-1.5 text-rose-500 hover:bg-rose-50 rounded-lg flex justify-center"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    );
                  })}
                </div>

                {/* Alerta Costo $0 en Insumos de Formulación (Fase 2) */}
                {zeroCostBaseInsumos.length > 0 && (
                  <div className="p-3 rounded-2xl bg-amber-50 border border-amber-300 text-xs text-amber-950 flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                    <div>
                      <span className="font-black">Alerta de Costo $0:</span>{' '}
                      Los siguientes insumos usados tienen costo unitario en <b>$0.00</b>:{' '}
                      <b>{zeroCostBaseInsumos.join(', ')}</b>. Puedes continuar, pero recuerda capturar su costo en <b>Costos de Insumos</b> para no distorsionar el costo real del lote.
                    </div>
                  </div>
                )}

                {/* Panel Quesos Calientes (LT-PRO-03): Acidez inicial, 6 tomas temp. y Etapas 1-3 */}
                {baseFamilia === 'calientes' && (
                  <div className="p-3.5 rounded-2xl bg-orange-50/70 border border-orange-200 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-1">
                      <span className="text-xs font-black text-orange-950">
                        Quesos Calientes · Acidez Inicial, 6 Tomas de Temp. y Etapas 1–3 (LT-PRO-03)
                      </span>
                      <span className="text-[10px] font-bold text-orange-700">
                        Sin empaques en producción · Con fecha por procesos de varios días
                      </span>
                    </div>

                    <div className="grid grid-cols-3 gap-2">
                      <div>
                        <label className="block text-[10px] font-bold text-orange-950 mb-0.5">Acidez inicial (°D) *</label>
                        <input
                          type="number"
                          step="0.1"
                          value={calAcidezIni}
                          onChange={(e) => setCalAcidezIni(e.target.value)}
                          placeholder="Ej. 16.5"
                          className="w-full px-2 py-1.5 border border-orange-300 rounded-lg text-xs bg-white font-bold"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold text-slate-600 mb-0.5">Temp. inicial (°C)</label>
                        <input
                          type="number"
                          step="0.1"
                          value={calTempIni}
                          onChange={(e) => setCalTempIni(e.target.value)}
                          placeholder="Ej. 32"
                          className="w-full px-2 py-1.5 border border-orange-200 rounded-lg text-xs bg-white"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold text-slate-600 mb-0.5">pH inicial</label>
                        <input
                          type="number"
                          step="0.01"
                          value={calPhIni}
                          onChange={(e) => setCalPhIni(e.target.value)}
                          placeholder="Ej. 6.65"
                          className="w-full px-2 py-1.5 border border-orange-200 rounded-lg text-xs bg-white"
                        />
                      </div>
                    </div>

                    {/* Líneas de tiempo: 1. Producción, 2. Prensa, 3. Reposo */}
                    <div className="space-y-1.5">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <div>
                          <label className="block text-[10px] font-bold text-orange-900 mb-0.5">1. Producción — Inicio (Fecha y Hora)</label>
                          <input
                            type="datetime-local"
                            value={calProdIni}
                            onChange={(e) => setCalProdIni(e.target.value)}
                            className="w-full px-2 py-1.5 border border-orange-200 rounded-lg text-xs bg-white"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] font-bold text-orange-900 mb-0.5">1. Producción — Fin (Fecha y Hora)</label>
                          <input
                            type="datetime-local"
                            value={calProdFin}
                            onChange={(e) => setCalProdFin(e.target.value)}
                            className="w-full px-2 py-1.5 border border-orange-200 rounded-lg text-xs bg-white"
                          />
                        </div>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <div>
                          <label className="block text-[10px] font-bold text-amber-900 mb-0.5">2. Prensa — Inicio (Fecha y Hora)</label>
                          <input
                            type="datetime-local"
                            value={calPrensaIni}
                            onChange={(e) => setCalPrensaIni(e.target.value)}
                            className="w-full px-2 py-1.5 border border-amber-200 rounded-lg text-xs bg-white"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] font-bold text-amber-900 mb-0.5">2. Prensa — Fin (Fecha y Hora)</label>
                          <input
                            type="datetime-local"
                            value={calPrensaFin}
                            onChange={(e) => setCalPrensaFin(e.target.value)}
                            className="w-full px-2 py-1.5 border border-amber-200 rounded-lg text-xs bg-white"
                          />
                        </div>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <div>
                          <label className="block text-[10px] font-bold text-sky-900 mb-0.5">3. Reposo — Inicio (Fecha y Hora)</label>
                          <input
                            type="datetime-local"
                            value={calReposoIni}
                            onChange={(e) => setCalReposoIni(e.target.value)}
                            className="w-full px-2 py-1.5 border border-sky-200 rounded-lg text-xs bg-white"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] font-bold text-sky-900 mb-0.5">3. Reposo — Fin (Fecha y Hora)</label>
                          <input
                            type="datetime-local"
                            value={calReposoFin}
                            onChange={(e) => setCalReposoFin(e.target.value)}
                            className="w-full px-2 py-1.5 border border-sky-200 rounded-lg text-xs bg-white"
                          />
                        </div>
                      </div>
                    </div>

                    {/* 6 Tomas de Temperatura con Fecha y Hora */}
                    <div className="space-y-1">
                      <div className="text-[10px] font-black text-orange-950">
                        Monitoreo de Temperatura (6 tomas con Fecha y Hora — puedes completar el resto después en la tarjeta del lote):
                      </div>
                      <div className="space-y-1">
                        {calTomas.map((t, idx) => (
                          <div key={t.toma} className="grid grid-cols-12 gap-1 items-center">
                            <span className="col-span-1 text-[10px] font-black text-orange-900 text-center">#{t.toma}</span>
                            <input
                              type="date"
                              value={t.fecha}
                              onChange={(e) => {
                                const next = [...calTomas];
                                next[idx] = { ...next[idx], fecha: e.target.value };
                                setCalTomas(next);
                              }}
                              className="col-span-3 px-1.5 py-1 border border-orange-200 rounded-lg text-[11px] bg-white"
                            />
                            <input
                              type="time"
                              value={t.hora}
                              onChange={(e) => {
                                const next = [...calTomas];
                                next[idx] = { ...next[idx], hora: e.target.value };
                                setCalTomas(next);
                              }}
                              className="col-span-3 px-1.5 py-1 border border-orange-200 rounded-lg text-[11px] bg-white"
                            />
                            <input
                              type="number"
                              step="0.1"
                              value={t.tempC}
                              onChange={(e) => {
                                const next = [...calTomas];
                                next[idx] = { ...next[idx], tempC: e.target.value };
                                setCalTomas(next);
                              }}
                              placeholder="°C"
                              className="col-span-2 px-1.5 py-1 border border-orange-300 rounded-lg text-xs font-bold bg-white"
                            />
                            <input
                              type="text"
                              value={t.etapa}
                              onChange={(e) => {
                                const next = [...calTomas];
                                next[idx] = { ...next[idx], etapa: e.target.value };
                                setCalTomas(next);
                              }}
                              placeholder="Etapa / Obs."
                              className="col-span-3 px-1.5 py-1 border border-orange-200 rounded-lg text-[11px] bg-white"
                            />
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                )}

                {baseFamilia === 'yogurt' && (
                  <div className="p-3.5 rounded-2xl bg-purple-50/70 border border-purple-200 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-1">
                      <span className="text-xs font-black text-purple-950">
                        Momento 1 · Control Térmico y Proceso Yogurt (LT-PRO-04)
                      </span>
                      <span className="text-[10px] font-bold text-purple-700">
                        Solo Leche en polvo, Mix yogurt, Cultivo y Natamicina
                      </span>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                      <div>
                        <label className="block text-[10px] font-bold text-slate-600 mb-0.5">Hora recepción</label>
                        <input
                          type="time"
                          value={yogHoraRec}
                          onChange={(e) => setYogHoraRec(e.target.value)}
                          className="w-full px-2 py-1.5 border border-purple-200 rounded-lg text-xs bg-white"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold text-slate-600 mb-0.5">Acidez (°D)</label>
                        <input
                          type="number"
                          step="0.1"
                          value={yogAcidezD}
                          onChange={(e) => setYogAcidezD(e.target.value)}
                          placeholder="Ej. 16"
                          className="w-full px-2 py-1.5 border border-purple-200 rounded-lg text-xs bg-white"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold text-slate-600 mb-0.5">Temp. llegada (°C)</label>
                        <input
                          type="number"
                          step="0.1"
                          value={yogTempLlegada}
                          onChange={(e) => setYogTempLlegada(e.target.value)}
                          placeholder="Ej. 6"
                          className="w-full px-2 py-1.5 border border-purple-200 rounded-lg text-xs bg-white"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold text-purple-900 mb-0.5">Calent./Mezcla 60 °C</label>
                        <input
                          type="time"
                          value={yogHora60}
                          onChange={(e) => setYogHora60(e.target.value)}
                          className="w-full px-2 py-1.5 border border-purple-300 rounded-lg text-xs bg-white font-semibold"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold text-purple-900 mb-0.5">Calent./Mezcla 73 °C</label>
                        <input
                          type="time"
                          value={yogHora70}
                          onChange={(e) => setYogHora70(e.target.value)}
                          className="w-full px-2 py-1.5 border border-purple-300 rounded-lg text-xs bg-white font-semibold"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      <div>
                        <label className="block text-[10px] font-bold text-purple-900 mb-0.5">Homog. Temp (°C · obj 73)</label>
                        <input
                          type="number"
                          step="0.1"
                          value={yogTempHomo}
                          onChange={(e) => setYogTempHomo(e.target.value)}
                          className="w-full px-2 py-1.5 border border-purple-200 rounded-lg text-xs bg-white font-bold"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold text-purple-900 mb-0.5">Homog. RPM (obj 1,800)</label>
                        <input
                          type="number"
                          value={yogRpmHomo}
                          onChange={(e) => setYogRpmHomo(e.target.value)}
                          placeholder="Obj. 1800 RPM"
                          className="w-full px-2 py-1.5 border border-purple-200 rounded-lg text-xs bg-white font-bold"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold text-rose-800 mb-0.5">Past. 78 °C (5m) Inicio</label>
                        <input
                          type="time"
                          value={yogHoraPastIni}
                          onChange={(e) => setYogHoraPastIni(e.target.value)}
                          className="w-full px-2 py-1.5 border border-rose-200 rounded-lg text-xs bg-white"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold text-rose-800 mb-0.5">Past. 78 °C Fin / Temp</label>
                        <div className="flex gap-1">
                          <input
                            type="time"
                            value={yogHoraPastFin}
                            onChange={(e) => setYogHoraPastFin(e.target.value)}
                            className="w-3/5 px-1.5 py-1.5 border border-rose-200 rounded-lg text-[11px] bg-white"
                          />
                          <input
                            type="number"
                            step="0.1"
                            value={yogTempPast}
                            onChange={(e) => setYogTempPast(e.target.value)}
                            title="Temp pasteurización °C"
                            className="w-2/5 px-1.5 py-1.5 border border-rose-200 rounded-lg text-xs bg-white font-bold text-center"
                          />
                        </div>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                      <div>
                        <label className="block text-[10px] font-bold text-sky-900 mb-0.5">Hora Enfriamiento 44 °C</label>
                        <input
                          type="time"
                          value={yogHora44}
                          onChange={(e) => setYogHora44(e.target.value)}
                          className="w-full px-2 py-1.5 border border-sky-200 rounded-lg text-xs bg-white"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold text-sky-900 mb-0.5">Temp. Inoculación (°C)</label>
                        <input
                          type="number"
                          step="0.1"
                          value={yogTempInoc}
                          onChange={(e) => setYogTempInoc(e.target.value)}
                          className="w-full px-2 py-1.5 border border-sky-200 rounded-lg text-xs bg-white font-bold"
                        />
                      </div>
                      <div className="col-span-2 sm:col-span-1 flex items-end">
                        <div className="text-[10px] text-purple-800 bg-white/80 border border-purple-200 rounded-lg px-2 py-1.5 leading-tight w-full">
                          Al guardar, registra <b>M2 Fermentado (c/2h)</b> y <b>M3 Frío ≤4°C</b> en la tarjeta del lote →
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                <div>
                  <label className="block text-xs font-bold text-slate-600 mb-1">Notas (opcional)</label>
                  <input
                    type="text"
                    value={baseNotas}
                    onChange={(e) => setBaseNotas(e.target.value)}
                    placeholder="Observaciones del lote base"
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl text-sm"
                  />
                </div>

                {/* SEMÁFORO DE ALERTAS DE CAPTURA (ESTANDARIZACIÓN) */}
                {baseValidation && (
                  <div
                    className={`p-3.5 rounded-2xl border space-y-2.5 text-xs ${
                      baseValidation.overallSeverity === 'critical'
                        ? 'bg-red-50 border-red-300 text-red-900'
                        : baseValidation.overallSeverity === 'warning'
                          ? 'bg-amber-50 border-amber-300 text-amber-900'
                          : 'bg-emerald-50 border-emerald-200 text-emerald-900'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="font-black flex items-center gap-1.5">
                        {baseValidation.overallSeverity === 'critical' ? (
                          <>
                            <ShieldAlert className="w-4 h-4 text-red-600 shrink-0" />
                            <span>🔴 {baseValidation.criticalCount} Alerta(s) Crítica(s) — Posible Error de Unidad ({baseValidation.recipeName})</span>
                          </>
                        ) : baseValidation.overallSeverity === 'warning' ? (
                          <>
                            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                            <span>🟡 {baseValidation.warningCount} Advertencia(s) respecto a receta estándar ({baseValidation.recipeName})</span>
                          </>
                        ) : (
                          <>
                            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                            <span>🟢 Captura dentro de estándar ({baseValidation.recipeName})</span>
                          </>
                        )}
                      </div>
                    </div>

                    {baseValidation.alerts.length > 0 && (
                      <div className="space-y-1.5">
                        {baseValidation.alerts.map((al) => (
                          <div
                            key={al.id}
                            className={`p-2 rounded-xl border flex flex-col sm:flex-row sm:items-center justify-between gap-2 ${
                              al.severity === 'critical'
                                ? 'bg-white/90 border-red-200 text-red-900'
                                : 'bg-white/80 border-amber-200 text-amber-900'
                            }`}
                          >
                            <span>{al.message}</span>
                            {al.kind !== 'yield_out_of_range' && al.ingredientName && al.suggestedCorrection !== undefined && (
                              <button
                                type="button"
                                onClick={() => {
                                  if (al.kind === 'missing_required') {
                                    const sug = getLotSuggestionsFor(al.ingredientName!)[0];
                                    setBaseInsumos((prev) => [
                                      ...prev,
                                      {
                                        nombre: al.ingredientName!,
                                        cantidad: String(al.suggestedCorrection),
                                        loteOrigen: sug?.loteOrigen || '',
                                        origen: sug?.proveedor || ''
                                      }
                                    ]);
                                  } else {
                                    setBaseInsumos((prev) =>
                                      prev.map((r) =>
                                        normalizeName(r.nombre) === normalizeName(al.ingredientName!)
                                          ? { ...r, cantidad: String(al.suggestedCorrection) }
                                          : r
                                      )
                                    );
                                  }
                                }}
                                className={`px-2.5 py-1 rounded-lg font-bold text-[11px] shrink-0 transition ${
                                  al.severity === 'critical'
                                    ? 'bg-red-600 hover:bg-red-700 text-white'
                                    : 'bg-amber-600 hover:bg-amber-700 text-white'
                                }`}
                              >
                                {al.kind === 'missing_required'
                                  ? `+ Agregar ${al.suggestedCorrection} ${al.unit || ''}`
                                  : `✓ Corregir a ${al.suggestedCorrection} ${al.unit || ''}`}
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    )}

                    {baseValidation.overallSeverity === 'critical' &&
                      recipesConfig?.alertParams.requireReasonOnCritical && (
                        <div className="pt-1 border-t border-red-200">
                          <label className="block font-bold text-[11px] text-red-900 mb-1">
                            Si el valor capturado realmente es correcto, escribe el motivo para auditoría de Gerencia:
                          </label>
                          <input
                            type="text"
                            value={baseAlertReason}
                            onChange={(e) => setBaseAlertReason(e.target.value)}
                            placeholder="Ej. Pedido especial autorizado / ajuste de acidez de la leche..."
                            className="w-full px-3 py-1.5 rounded-lg border border-red-300 bg-white text-xs text-slate-900"
                          />
                        </div>
                      )}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={saving}
                  className="w-full py-3 bg-amber-600 hover:bg-amber-700 text-white rounded-2xl font-black text-sm shadow-md transition-colors disabled:opacity-50"
                >
                  {saving ? 'Guardando...' : 'Guardar Lote Base'}
                </button>
              </form>

              {/* Lotes Base Abiertos */}
              <div className="lg:col-span-5 bg-white rounded-3xl border border-slate-200 p-5 shadow-sm space-y-3">
                <h4 className="font-black text-slate-800 text-sm">Lotes Base en Reposo / Disponibles ({counts.base})</h4>
                {(pipeline?.basesAbiertas || []).length === 0 ? (
                  <p className="text-xs text-slate-400 py-8 text-center">No hay lotes base abiertos todavía.</p>
                ) : (
                  <div className="space-y-3 max-h-[540px] overflow-y-auto pr-1">
                    {(pipeline?.basesAbiertas || []).map((lot: any) => (
                      <div key={lot.id} className="p-3.5 rounded-2xl border border-amber-200 bg-amber-50/40 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono font-black text-xs text-amber-900">{lot.lote}</span>
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-white border border-amber-200 text-amber-800 flex items-center gap-1">
                            <Clock className="w-3 h-3" />
                            {lot.diasReposo === 0 ? 'Hoy' : `${lot.diasReposo} d reposo`}
                          </span>
                        </div>
                        <div className="text-xs font-bold text-slate-800">
                          {lot.familiaNombre} · <span className="text-slate-500 font-normal">{lot.rancho}</span>
                        </div>
                        {lot.parentLote && (
                          <div className="text-[10px] text-sky-700 font-semibold">
                            ↳ Proviene de {lot.parentLote}
                          </div>
                        )}
                        <div className="flex items-center justify-between text-xs bg-white p-2 rounded-xl border border-slate-100">
                          <span>Disp: <b className="text-emerald-700">{lot.saldoDisponible} {lot.unidad}</b> / {lot.cantidadInicial}</span>
                          <span className="font-bold text-slate-700">${Number(lot.costoUnitario || 0).toFixed(2)}/{lot.unidad}</span>
                        </div>
                        {lot.familia === 'calientes' && (
                          <div className="space-y-1.5">
                            <div className="flex flex-wrap gap-1 text-[10px] font-bold">
                              <span className="px-2 py-0.5 rounded-full bg-orange-100 text-orange-900">
                                Temp.: {(lot.calientesControl?.tomasTemperatura || []).length}/6 tomas
                              </span>
                              {lot.calientesControl?.acidezInicialD !== undefined && (
                                <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-900">
                                  Acidez: {lot.calientesControl.acidezInicialD} °D
                                </span>
                              )}
                              <span
                                className={`px-2 py-0.5 rounded-full ${
                                  lot.calientesControl?.prensaFin ? 'bg-emerald-100 text-emerald-900' : 'bg-slate-100 text-slate-600'
                                }`}
                              >
                                Prensa: {lot.calientesControl?.prensaFin ? 'OK' : 'Pend.'}
                              </span>
                              <span
                                className={`px-2 py-0.5 rounded-full ${
                                  lot.calientesControl?.reposoFin ? 'bg-sky-100 text-sky-900' : 'bg-slate-100 text-slate-600'
                                }`}
                              >
                                Reposo: {lot.calientesControl?.reposoFin ? 'OK' : 'Pend.'}
                              </span>
                            </div>
                            <button
                              type="button"
                              onClick={() => openCalientesControlModal(lot)}
                              className="w-full py-1.5 bg-orange-600 hover:bg-orange-700 text-white rounded-xl text-[11px] font-bold"
                            >
                              Tiempos / 6 Temp. / Prensa / Reposo
                            </button>
                          </div>
                        )}
                        {lot.familia === 'fundidos' && (
                          <div className="space-y-1.5">
                            <div className="flex flex-wrap gap-1 text-[10px] font-bold">
                              <span className="px-2 py-0.5 rounded-full bg-rose-100 text-rose-900">
                                Temp.: {(lot.fundidosControl?.tomasTemperatura || []).length} tomas
                              </span>
                              <span
                                className={`px-2 py-0.5 rounded-full ${
                                  lot.phAntes !== undefined ? 'bg-amber-100 text-amber-900' : 'bg-slate-100 text-slate-600'
                                }`}
                              >
                                pH ini: {lot.phAntes !== undefined ? lot.phAntes : 'Pend.'}
                              </span>
                              {lot.fundidosControl?.phPuntoHilado !== undefined && (
                                <span className="px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-900">
                                  Hilado: {lot.fundidosControl.phPuntoHilado}
                                </span>
                              )}
                              <span
                                className={`px-2 py-0.5 rounded-full ${
                                  lot.phDespues !== undefined ? 'bg-emerald-100 text-emerald-900' : 'bg-slate-100 text-slate-600'
                                }`}
                              >
                                pH fin: {lot.phDespues !== undefined ? lot.phDespues : 'Pend.'}
                              </span>
                            </div>
                            <button
                              type="button"
                              onClick={() => openFundidosControlModal(lot)}
                              className="w-full py-1.5 bg-rose-600 hover:bg-rose-700 text-white rounded-xl text-[11px] font-bold"
                            >
                              Registrar Temperaturas / pH Fundidos
                            </button>
                          </div>
                        )}
                        {lot.familia === 'yogurt' && (
                          <div className="space-y-1.5">
                            <div className="flex flex-wrap gap-1 text-[10px] font-bold">
                              <span className="px-2 py-0.5 rounded-full bg-purple-100 text-purple-900">
                                M2 Fermentado: {(lot.yogurtControl?.lecturasFermentado || []).length} lect.
                                {lot.yogurtControl?.phCorteFinal ? ` · pH ${lot.yogurtControl.phCorteFinal}` : ''}
                              </span>
                              <span
                                className={`px-2 py-0.5 rounded-full ${
                                  lot.yogurtControl?.tempRefrigeracionC !== undefined && lot.yogurtControl.tempRefrigeracionC <= 4.5
                                    ? 'bg-sky-100 text-sky-900'
                                    : 'bg-slate-100 text-slate-600'
                                }`}
                              >
                                M3 Frío:{' '}
                                {lot.yogurtControl?.tempRefrigeracionC !== undefined
                                  ? `${lot.yogurtControl.tempRefrigeracionC} °C`
                                  : 'Pendiente ≤4 °C'}
                              </span>
                            </div>
                            <button
                              type="button"
                              onClick={() => openYogurtControlModal(lot)}
                              className="w-full py-1.5 bg-purple-600 hover:bg-purple-700 text-white rounded-xl text-[11px] font-bold"
                            >
                              M2 Fermentado (c/2h) · M3 Frío 4 °C
                            </button>
                          </div>
                        )}
                        <button
                          type="button"
                          onClick={() => jumpFromBaseToEsp(lot)}
                          className="w-full py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold flex items-center justify-center gap-1.5"
                        >
                          {lot.familia === 'yogurt' ? 'M4 Especializar por Sabor' : 'Separar a Especialización / Sabor'}{' '}
                          <ArrowRight className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* ---------------------------------------------------------- */}
          {/* FASE 3: ESPECIALIZACIÓN (TIPO DE QUESO / SABOR + DESUERADO 1–3 DÍAS) */}
          {/* ---------------------------------------------------------- */}
          {activePhase === 'especializacion' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              <form onSubmit={handleSaveEspecializacion} className="lg:col-span-7 bg-white rounded-3xl border border-slate-200 p-5 shadow-sm space-y-4">
                <div className="border-b border-slate-100 pb-3">
                  <h3 className="font-black text-slate-900 text-base">Diferenciación por Tipo de Queso / Sabor</h3>
                  <p className="text-xs text-slate-500">
                    Divide un lote Base en uno o varios tipos/sabores (ej. Cheddar natural + Cheddar jalapeño/habanero, o Yogurt fresa + durazno).
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-bold text-slate-700 mb-1">1. Selecciona el Lote Base Origen *</label>
                    <select
                      value={espParentId}
                      onChange={(e) => {
                        setEspParentId(e.target.value);
                        setEspSubtipoId('');
                        const f = (pipeline?.basesAbiertas || []).find((b: any) => b.id === e.target.value);
                        if (f) setEspCantAsignada(String(f.saldoDisponible));
                      }}
                      required
                      className="w-full px-3 py-2.5 border border-indigo-300 rounded-xl text-sm bg-indigo-50/40 font-semibold"
                    >
                      <option value="">-- Elegir lote base disponible --</option>
                      {(pipeline?.basesAbiertas || []).map((b: any) => (
                        <option key={b.id} value={b.id}>
                          {b.lote} · {b.familiaNombre} ({b.rancho}) · Disp: {b.saldoDisponible} {b.unidad} · ${Number(b.costoUnitario || 0).toFixed(2)}/{b.unidad}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-600 mb-1">Fecha Especialización</label>
                    <input
                      type="date"
                      value={espFecha}
                      onChange={(e) => setEspFecha(e.target.value)}
                      required
                      className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-600 mb-1">2. Tipo / Especialidad *</label>
                    <select
                      value={espSubtipoId}
                      onChange={(e) => setEspSubtipoId(e.target.value)}
                      required
                      disabled={!selectedEspParent}
                      className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm bg-white disabled:bg-slate-100"
                    >
                      <option value="">-- Elegir tipo / queso --</option>
                      {availableSubtypesForSelectedBase.map((s: any) => (
                        <option key={s.id} value={s.id}>
                          {s.nombre} {s.desueradoDiasSugerido ? `(Desuerado ~${s.desueradoDiasSugerido}d)` : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {selectedEspParent?.familia === 'frios' && (
                  <div className="p-3 rounded-2xl bg-sky-50/70 border border-sky-200 space-y-1.5">
                    <div className="text-xs font-black text-sky-950">
                      Variante rápida Quesos Fríos / Adobera (sin duplicado Morral · incluye Chiltepín):
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {['Natural', 'De Fundir', 'Chipotle', 'Jalapeño y Jamón', 'Chiltepín'].map((v) => (
                        <button
                          key={v}
                          type="button"
                          onClick={() => setEspSabor(v)}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition ${
                            espSabor === v
                              ? 'bg-sky-600 text-white border-sky-600'
                              : 'bg-white text-sky-900 border-sky-200 hover:bg-sky-100'
                          }`}
                        >
                          {v}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {selectedEspParent?.familia === 'calientes' && (
                  <div className="p-3 rounded-2xl bg-orange-50/70 border border-orange-200 space-y-2">
                    <div className="text-xs font-black text-orange-950">
                      Etapa 4 · Especialización / Maduración (Quesos Calientes · LT-PRO-03)
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <div>
                        <label className="block text-[10px] font-bold text-orange-900 mb-0.5">Fecha y Hora Inicio</label>
                        <input
                          type="datetime-local"
                          value={espFechaHoraIni}
                          onChange={(e) => setEspFechaHoraIni(e.target.value)}
                          className="w-full px-2 py-1.5 border border-orange-200 rounded-lg text-xs bg-white"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold text-orange-900 mb-0.5">Fecha y Hora Fin</label>
                        <input
                          type="datetime-local"
                          value={espFechaHoraFin}
                          onChange={(e) => setEspFechaHoraFin(e.target.value)}
                          className="w-full px-2 py-1.5 border border-orange-200 rounded-lg text-xs bg-white"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold text-orange-900 mb-0.5">Proceso diferenciador</label>
                        <input
                          type="text"
                          value={espProcesoDif}
                          onChange={(e) => setEspProcesoDif(e.target.value)}
                          placeholder="Ej. Maduración 15d / Barra / Rallado / Jalapeño"
                          className="w-full px-2 py-1.5 border border-orange-200 rounded-lg text-xs bg-white"
                        />
                      </div>
                    </div>
                  </div>
                )}

                {zeroCostEspInsumos.length > 0 && (
                  <div className="p-3 rounded-2xl bg-amber-50 border border-amber-300 text-xs text-amber-950 flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                    <div>
                      <span className="font-black">Alerta de Costo $0:</span>{' '}
                      Adicional(es) con costo en <b>$0.00</b>: <b>{zeroCostEspInsumos.join(', ')}</b>. Actualiza su costo en <b>Costos de Insumos</b> para evitar subcosteo.
                    </div>
                  </div>
                )}

                {selectedEspParent?.familia === 'yogurt' && (
                  <div className="px-3.5 py-2.5 rounded-2xl bg-purple-50 border border-purple-200 text-xs text-purple-950 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className="font-black">Momento 4 · Especializar Yogurt:</span> Recibidos de M1–M3:{' '}
                      <b>{selectedEspParent.cantidadInicial} kg</b> · Saldo disponible:{' '}
                      <b className="text-emerald-700">{selectedEspParent.saldoDisponible} kg</b>
                    </div>
                    {(() => {
                      const baseKg = Number(espCantAsignada) || 0;
                      const mermKg = espInsumos.reduce((s, r) => s + (Number(r.cantidad) || 0), 0);
                      const obtKg = Number(espKgInicial) || 0;
                      if (baseKg <= 0 || obtKg <= 0) return null;
                      const teorico = baseKg + mermKg;
                      const merma1 = Math.max(0, Number((teorico - obtKg).toFixed(3)));
                      const mermaPct = teorico > 0 ? (merma1 / teorico) * 100 : 0;
                      return (
                        <span className="px-2.5 py-1 rounded-lg bg-amber-100 border border-amber-300 text-amber-950 font-black text-[11px]">
                          1ª Merma Fase: {merma1.toFixed(2)} kg ({mermaPct.toFixed(1)}%)
                        </span>
                      );
                    })()}
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-indigo-50/50 p-3.5 rounded-2xl border border-indigo-100">
                  <div>
                    <label className="block text-xs font-bold text-indigo-900 mb-1">
                      {selectedEspParent?.familia === 'yogurt'
                        ? 'Yogurt Base separado (kg) *'
                        : `Cantidad asignada (${selectedEspParent?.unidad || 'kg'}) *`}
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      required
                      value={espCantAsignada}
                      onChange={(e) => setEspCantAsignada(e.target.value)}
                      className="w-full px-3 py-2 border border-indigo-200 rounded-xl text-sm font-bold bg-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">Sabor / Variante (opcional)</label>
                    <input
                      type="text"
                      value={espSabor}
                      onChange={(e) => setEspSabor(e.target.value)}
                      placeholder={selectedEspParent?.familia === 'yogurt' ? 'Ej. Fresa / Durazno / Natural' : 'Ej. Jalapeño y Habanero / Natural'}
                      className="w-full px-3 py-2 border border-slate-200 rounded-xl text-sm bg-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      {selectedEspParent?.familia === 'yogurt' ? 'Obtenido por sabor (kg) · mide 1ª merma' : 'Peso resultante (opcional)'}
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      value={espKgInicial}
                      onChange={(e) => setEspKgInicial(e.target.value)}
                      placeholder={selectedEspParent?.familia === 'yogurt' ? 'Peso real tras mezclar' : 'Igual a asignado'}
                      className="w-full px-3 py-2 border border-slate-200 rounded-xl text-sm bg-white"
                    />
                  </div>
                </div>

                {/* Insumos / mermeladas / chiles de la especialización CON LOTE DE ORIGEN OBLIGATORIO */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between flex-wrap gap-1">
                    <label className="text-xs font-bold text-slate-700">
                      Mermeladas / Chiles / Adicionales — <span className="text-rose-700">Lote de Origen Obligatorio (*)</span>
                    </label>
                    <button
                      type="button"
                      onClick={() => setEspInsumos([...espInsumos, { nombre: '', cantidad: '', loteOrigen: '', origen: '' }])}
                      className="text-xs font-bold text-indigo-600 hover:text-indigo-800 flex items-center gap-1"
                    >
                      <Plus className="w-3.5 h-3.5" /> Agregar adicional
                    </button>
                  </div>
                  {espInsumos.map((row, idx) => {
                    const lotSugs = getLotSuggestionsFor(row.nombre);
                    const listId = `esp-lots-${idx}`;
                    return (
                      <div key={idx} className="grid grid-cols-12 gap-1.5 items-center bg-slate-50/70 p-2 rounded-xl border border-slate-200">
                        <select
                          value={row.nombre}
                          onChange={(e) => {
                            const next = [...espInsumos];
                            const chosen = e.target.value;
                            const firstSug = getLotSuggestionsFor(chosen)[0];
                            next[idx] = {
                              ...next[idx],
                              nombre: chosen,
                              loteOrigen: firstSug?.loteOrigen || next[idx].loteOrigen,
                              origen: firstSug?.proveedor || next[idx].origen
                            };
                            setEspInsumos(next);
                          }}
                          className="col-span-4 px-2 py-1.5 border border-slate-200 rounded-lg text-xs bg-white font-semibold"
                        >
                          <option value="">-- Adicional --</option>
                          {ingredientOptions.map((opt) => (
                            <option key={opt} value={opt}>
                              {opt} {costMap[opt] ? `($${costMap[opt].toFixed(2)})` : ''}
                            </option>
                          ))}
                        </select>
                        <input
                          type="text"
                          placeholder="Origen / Prov."
                          value={row.origen}
                          onChange={(e) => {
                            const next = [...espInsumos];
                            next[idx].origen = e.target.value;
                            setEspInsumos(next);
                          }}
                          className="col-span-2 px-2 py-1.5 border border-slate-200 rounded-lg text-xs bg-white"
                        />
                        <div className="col-span-3">
                          <input
                            type="text"
                            list={listId}
                            placeholder="Lote Origen *"
                            value={row.loteOrigen}
                            onChange={(e) => {
                              const next = [...espInsumos];
                              next[idx].loteOrigen = e.target.value;
                              setEspInsumos(next);
                            }}
                            className={`w-full px-2 py-1.5 border rounded-lg text-xs font-mono font-bold ${
                              Number(row.cantidad) > 0 && !row.loteOrigen.trim()
                                ? 'border-rose-400 bg-rose-50'
                                : 'border-amber-300 bg-amber-50/40'
                            }`}
                          />
                          <datalist id={listId}>
                            {lotSugs.map((s, si) => (
                              <option key={si} value={s.loteOrigen}>
                                {s.proveedor} · {s.fechaCompra}
                              </option>
                            ))}
                          </datalist>
                        </div>
                        <input
                          type="number"
                          step="0.01"
                          placeholder="Kg/L"
                          value={row.cantidad}
                          onChange={(e) => {
                            const next = [...espInsumos];
                            next[idx].cantidad = e.target.value;
                            setEspInsumos(next);
                          }}
                          className="col-span-2 px-2 py-1.5 border border-slate-200 rounded-lg text-xs font-bold bg-white"
                        />
                        <button
                          type="button"
                          onClick={() => setEspInsumos(espInsumos.filter((_, i) => i !== idx))}
                          className="col-span-1 p-1.5 text-rose-500 hover:bg-rose-50 rounded-lg flex justify-center"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    );
                  })}
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-600 mb-1">Notas (opcional)</label>
                  <input
                    type="text"
                    value={espNotas}
                    onChange={(e) => setEspNotas(e.target.value)}
                    placeholder="Ej. Pasa a cámara fría 2 días para desuerado"
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl text-sm"
                  />
                </div>

                <button
                  type="submit"
                  disabled={saving || !espParentId || !espSubtipoId}
                  className="w-full py-3 bg-indigo-600 hover:bg-indigo-700 text-white rounded-2xl font-black text-sm shadow-md transition-colors disabled:opacity-50"
                >
                  {saving ? 'Guardando...' : 'Crear Sub-Lote Especializado'}
                </button>
              </form>

              {/* Sub-lotes en Desuerado / Listos para Empaque */}
              <div className="lg:col-span-5 bg-white rounded-3xl border border-slate-200 p-5 shadow-sm space-y-3">
                <h4 className="font-black text-slate-800 text-sm">En Desuerado / Listos para Empacar ({counts.especializacion})</h4>
                {(pipeline?.especializacionesAbiertas || []).length === 0 ? (
                  <p className="text-xs text-slate-400 py-8 text-center">No hay sub-lotes abiertos esperando empaque.</p>
                ) : (
                  <div className="space-y-3 max-h-[540px] overflow-y-auto pr-1">
                    {(pipeline?.especializacionesAbiertas || []).map((lot: any) => (
                      <div key={lot.id} className="p-3.5 rounded-2xl border border-indigo-200 bg-indigo-50/40 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono font-black text-xs text-indigo-900">{lot.lote}</span>
                          <span
                            className={`text-[10px] font-bold px-2 py-0.5 rounded-full flex items-center gap-1 ${
                              lot.diasReposo >= 3
                                ? 'bg-amber-100 text-amber-800'
                                : 'bg-white border border-indigo-200 text-indigo-800'
                            }`}
                          >
                            <Clock className="w-3 h-3" />
                            {lot.diasReposo === 0 ? 'Hoy' : `${lot.diasReposo} d desuerado`}
                          </span>
                        </div>
                        <div className="text-xs font-black text-slate-900">
                          {lot.subtipoNombre} {lot.saborVariante ? `· ${lot.saborVariante}` : ''}
                        </div>
                        <div className="text-[10px] text-slate-500">
                          Base: <b>{lot.parentLote}</b> · Origen: <b>{lot.rootLote}</b> ({lot.rancho})
                        </div>
                        <div className="flex items-center justify-between text-xs bg-white p-2 rounded-xl border border-slate-100">
                          <span>
                            Disp: <b className="text-emerald-700">{lot.saldoDisponible} {lot.unidad}</b>
                            {lot.kgPostDesuerado ? ' (post-desuerado)' : ''}
                          </span>
                          <span className="font-bold text-slate-700">${Number(lot.costoUnitario || 0).toFixed(2)}/{lot.unidad}</span>
                        </div>
                        <div className="flex gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setDesueradoModalLot(lot);
                              setDesueradoNewKg(String(lot.saldoDisponible));
                            }}
                            className="px-3 py-2 bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 rounded-xl text-[11px] font-bold flex items-center gap-1"
                            title="Registrar peso real tras desuerado de 1–3 días"
                          >
                            <Scale className="w-3.5 h-3.5" /> Peso Desuerado
                          </button>
                          <button
                            type="button"
                            onClick={() => jumpFromEspToEmp(lot)}
                            className="flex-1 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold flex items-center justify-center gap-1"
                          >
                            Empacar + Odoo <ArrowRight className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* ---------------------------------------------------------- */}
          {/* FASE 4: EMPAQUE + CARGA AUTOMÁTICA A ODOO WH/STOCK */}
          {/* ---------------------------------------------------------- */}
          {activePhase === 'empaque' && (
            <form onSubmit={(e) => handleSaveEmpaque(e, false)} className="bg-white rounded-3xl border border-slate-200 p-5 shadow-sm space-y-5">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 border-b border-slate-100 pb-3">
                <div>
                  <h3 className="font-black text-slate-900 text-base">Empaque Final y Carga Automática a Odoo (WH/Stock)</h3>
                  <p className="text-xs text-slate-500">
                    Captura las piezas por presentación. El sistema calcula costo real/pz, descuenta bolsas/etiquetas y carga inventario + costo promedio a Odoo.
                  </p>
                </div>
                <label className="inline-flex items-center gap-2 bg-emerald-50 border border-emerald-200 px-3 py-2 rounded-xl cursor-pointer">
                  <input
                    type="checkbox"
                    checked={empAutoSyncOdoo}
                    onChange={(e) => setEmpAutoSyncOdoo(e.target.checked)}
                    className="rounded text-emerald-600"
                  />
                  <span className="text-xs font-bold text-emerald-900 flex items-center gap-1">
                    <CloudUpload className="w-4 h-4" /> Cargar automático a Odoo WH/Stock
                  </span>
                </label>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div className="md:col-span-2">
                  <label className="block text-xs font-bold text-slate-700 mb-1">Lote a Empacar *</label>
                  <select
                    value={empParentId}
                    onChange={(e) => setEmpParentId(e.target.value)}
                    required
                    className="w-full px-3 py-2.5 border border-emerald-300 rounded-xl text-sm bg-emerald-50/40 font-semibold"
                  >
                    <option value="">-- Selecciona un sub-lote listo para empacar --</option>
                    {(pipeline?.especializacionesAbiertas || []).map((l: any) => (
                      <option key={l.id} value={l.id}>
                        {l.lote} · {l.subtipoNombre} {l.saborVariante ? `(${l.saborVariante})` : ''} · Disp: {l.saldoDisponible} {l.unidad} · ${Number(l.costoUnitario || 0).toFixed(2)}/{l.unidad}
                      </option>
                    ))}
                    {(pipeline?.basesAbiertas || [])
                      .filter((b: any) => b.ramaDescremado === 'crema' || b.familia === 'crema' || b.familia === 'mantequilla')
                      .map((l: any) => (
                        <option key={l.id} value={l.id}>
                          [Base] {l.lote} · {l.familiaNombre} · Disp: {l.saldoDisponible} {l.unidad} · ${Number(l.costoUnitario || 0).toFixed(2)}/{l.unidad}
                        </option>
                      ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-600 mb-1">Fecha Empaque</label>
                  <input
                    type="date"
                    value={empFecha}
                    onChange={(e) => setEmpFecha(e.target.value)}
                    required
                    className="w-full px-3 py-2.5 border border-slate-300 rounded-xl text-sm"
                  />
                </div>
              </div>

              {selectedEmpParent && (
                <>
                  {/* Trazabilidad heredada + Métricas en vivo */}
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-3 bg-slate-50 p-3.5 rounded-2xl border border-slate-200 text-xs">
                    <div>
                      <div className="text-[10px] text-slate-400 font-bold uppercase">Cadena Origen</div>
                      <div className="font-mono font-bold text-slate-800 truncate">{selectedEmpParent.rootLote}</div>
                      <div className="text-[10px] text-slate-500">{selectedEmpParent.rancho}</div>
                    </div>
                    <div>
                      <div className="text-[10px] text-slate-400 font-bold uppercase">Saldo Disponible</div>
                      <div className="text-base font-black text-emerald-700">
                        {selectedEmpParent.saldoDisponible} {selectedEmpParent.unidad}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] text-slate-400 font-bold uppercase">Capturado ahora</div>
                      <div className="text-base font-black text-indigo-700">
                        {empLiveSummary.totalPiezas} pz · {empLiveSummary.totalKg.toFixed(2)} kg
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] text-slate-400 font-bold uppercase">Aprovechamiento</div>
                      <div className="text-base font-black text-slate-900">{empLiveSummary.pct.toFixed(1)}%</div>
                    </div>
                  </div>

                  {/* Tabla de SKUs permitidos */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-slate-700">
                        Presentaciones permitidas ({empRows.length} SKUs)
                      </span>
                      <button
                        type="button"
                        onClick={() => setEmpShowAllSkus(!empShowAllSkus)}
                        className="text-xs font-bold text-indigo-600 hover:underline"
                      >
                        {empShowAllSkus ? 'Mostrar solo de esta categoría' : 'Mostrar todos los SKUs lácteos'}
                      </button>
                    </div>

                    <div className="overflow-x-auto border border-slate-200 rounded-2xl max-h-[380px]">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-slate-50 sticky top-0 border-b border-slate-200 text-slate-600">
                          <tr>
                            <th className="px-3 py-2.5">Producto (SKU Odoo)</th>
                            <th className="px-3 py-2.5 text-center">Peso (kg)</th>
                            <th className="px-3 py-2.5 text-center">Piezas *</th>
                            <th className="px-3 py-2.5 text-right">Kg Total</th>
                            <th className="px-3 py-2.5 text-right">Costo Est./Pz</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {empRows.map((row, idx) => {
                            const pz = Number(row.piezas) || 0;
                            const kg = pz * row.peso;
                            const cUnit = Number(selectedEmpParent.costoUnitario) || 0;
                            const cEmp = (row.empaques || []).reduce((s, e) => s + (costMap[e] || 0), 0);
                            const cEtiq = costMap[row.etiqueta] || 0;
                            const estPzCost = row.peso * cUnit + cEmp + cEtiq;
                            return (
                              <tr key={`${row.producto}-${idx}`} className={pz > 0 ? 'bg-emerald-50/40' : ''}>
                                <td className="px-3 py-2 font-semibold text-slate-800">
                                  <div>{row.producto}</div>
                                  <div className="text-[10px] text-slate-400">
                                    {row.odooId ? `Odoo #${row.odooId}` : 'Sin vínculo Odoo'}
                                    {row.empaques.length > 0 ? ` · ${row.empaques.join(', ')}` : ''}
                                  </div>
                                </td>
                                <td className="px-3 py-2 text-center font-mono">{row.peso}</td>
                                <td className="px-3 py-2 text-center">
                                  <input
                                    type="number"
                                    min="0"
                                    step="1"
                                    value={row.piezas}
                                    onChange={(e) => {
                                      const next = [...empRows];
                                      next[idx].piezas = e.target.value;
                                      setEmpRows(next);
                                    }}
                                    placeholder="0"
                                    className="w-20 px-2 py-1.5 border border-slate-300 rounded-lg text-center font-black bg-white"
                                  />
                                </td>
                                <td className="px-3 py-2 text-right font-mono font-bold text-slate-700">
                                  {kg > 0 ? kg.toFixed(2) : '-'}
                                </td>
                                <td className="px-3 py-2 text-right font-mono font-bold text-emerald-700">
                                  {pz > 0 ? `$${estPzCost.toFixed(2)}` : '-'}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  {/* Alerta de Costo $0 en Empaque / Etiquetas / Adicionales */}
                  {zeroCostEmpaqueAlerts.length > 0 && (
                    <div className="p-3.5 bg-amber-50 border border-amber-300 rounded-2xl text-xs text-amber-950 space-y-1">
                      <div className="font-black flex items-center gap-1.5 text-amber-900">
                        <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                        <span>Alerta de Costo $0 en Empaque / Etiqueta ({zeroCostEmpaqueAlerts.length})</span>
                      </div>
                      <ul className="list-disc pl-5 space-y-0.5 text-[11px]">
                        {zeroCostEmpaqueAlerts.map((msg, i) => (
                          <li key={i}>{msg}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {/* Adicionales requeridos por SKUs con sabor + Lote de Origen Obligatorio */}
                  {activeAdicionalesNames.length > 0 && (
                    <div className="p-3.5 bg-amber-50 border border-amber-200 rounded-2xl space-y-2.5">
                      <div className="text-xs font-bold text-amber-900">
                        Adicionales de Empaque (prorrateo automático por kg · <span className="text-rose-700">Lote de Origen Obligatorio *</span>):
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        {activeAdicionalesNames.map((adName, aIdx) => {
                          const lotSugs = getLotSuggestionsFor(adName);
                          const dlId = `emp-ad-lots-${aIdx}`;
                          return (
                            <div key={adName} className="bg-white p-2.5 rounded-xl border border-amber-200 grid grid-cols-2 gap-2">
                              <div>
                                <label className="block text-[11px] font-bold text-amber-900 mb-1">
                                  {adName} (kg)
                                </label>
                                <input
                                  type="number"
                                  step="0.01"
                                  value={empAdicionalesKg[adName] || ''}
                                  onChange={(e) => setEmpAdicionalesKg({ ...empAdicionalesKg, [adName]: e.target.value })}
                                  placeholder="0.00"
                                  className="w-full px-2.5 py-1.5 border border-amber-300 rounded-lg text-xs font-bold bg-white"
                                />
                              </div>
                              <div>
                                <label className="block text-[11px] font-bold text-rose-700 mb-1">
                                  Lote Origen *
                                </label>
                                <input
                                  type="text"
                                  list={dlId}
                                  value={empAdicionalesLotes[adName]?.loteOrigen || ''}
                                  onChange={(e) =>
                                    setEmpAdicionalesLotes({
                                      ...empAdicionalesLotes,
                                      [adName]: {
                                        loteOrigen: e.target.value,
                                        origen: empAdicionalesLotes[adName]?.origen || lotSugs[0]?.proveedor || ''
                                      }
                                    })
                                  }
                                  placeholder="Lote del envase"
                                  className="w-full px-2.5 py-1.5 border border-amber-300 rounded-lg text-xs font-mono font-bold bg-amber-50/40"
                                />
                                <datalist id={dlId}>
                                  {lotSugs.map((s, si) => (
                                    <option key={si} value={s.loteOrigen}>
                                      {s.proveedor} · {s.fechaCompra}
                                    </option>
                                  ))}
                                </datalist>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Trazabilidad de Material de Empaque (LT-EMP-01 / 02 / 03) */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3.5 bg-slate-50 border border-slate-200 rounded-2xl">
                    <div>
                      <label className="block text-xs font-bold text-slate-700 mb-1">Lote Origen Bolsa / Envase (LT-EMP)</label>
                      <input
                        type="text"
                        value={empBolsaLote}
                        onChange={(e) => setEmpBolsaLote(e.target.value)}
                        placeholder="Ej. BOL-260410-B"
                        className="w-full px-3 py-2 border border-slate-300 rounded-xl text-xs font-mono bg-white"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-bold text-slate-700 mb-1">Lote Origen Etiqueta Comercial</label>
                      <input
                        type="text"
                        value={empEtiquetaLote}
                        onChange={(e) => setEmpEtiquetaLote(e.target.value)}
                        placeholder="Ej. ETIQ-260322-A"
                        className="w-full px-3 py-2 border border-slate-300 rounded-xl text-xs font-mono bg-white"
                      />
                    </div>
                  </div>

                  <div className="flex flex-col sm:flex-row gap-3">
                    <button
                      type="submit"
                      disabled={saving || empLiveSummary.totalPiezas <= 0}
                      className="flex-1 py-3.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-2xl font-black text-sm shadow-md transition-colors disabled:opacity-50 flex items-center justify-center gap-2"
                    >
                      <PackageCheck className="w-5 h-5" />
                      {saving
                        ? 'Guardando y sincronizando con Odoo...'
                        : empAutoSyncOdoo
                        ? `Guardar Empaque y Cargar ${empLiveSummary.totalPiezas} pz a Odoo WH/Stock`
                        : `Guardar Empaque (${empLiveSummary.totalPiezas} pz)`}
                    </button>
                  </div>
                </>
              )}
            </form>
          )}
        </div>
      )}

      {/* ================================================================ */}
      {/* TAB 2: HISTORIAL DE PRODUCCIÓN, LOTES CAPTURADOS Y RECOSTEO */}
      {/* ================================================================ */}
      {mainTab === 'trazabilidad' && (
        <div className="space-y-4">
          {/* Lotes Capturados + Recosteo Individual (solo afecta a ese lote y sus hijos) */}
          <CostingCorrectionTab
            user={user}
            role={role}
            canEdit={isGerenciaOrAdmin}
            openLotQuery={recosteoTargetLot}
            onOpenLotHandled={() => setRecosteoTargetLot(null)}
            onSaved={loadAllData}
          />

          <div className="bg-white rounded-3xl border border-slate-200 p-5 shadow-sm space-y-3">
            <h3 className="font-black text-slate-900 text-base">Buscador de Trazabilidad Completa (Origen ↔ Producto Final)</h3>
            <div className="flex gap-2">
              <input
                type="text"
                value={traceQuery}
                onChange={(e) => setTraceQuery(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && handleSearchTrace()}
                placeholder="Buscar por Lote (LEC, DESC, BCALI, EMP...), Lote de Origen de Insumo/Proveedor (Recall), Rancho, Queso o Sabor..."
                className="flex-1 px-4 py-2.5 border border-slate-300 rounded-2xl text-sm"
              />
              <button
                onClick={() => handleSearchTrace()}
                className="px-5 py-2.5 bg-slate-900 hover:bg-black text-white rounded-2xl text-xs font-bold flex items-center gap-2"
              >
                <Search className="w-4 h-4" /> Rastrear
              </button>
            </div>

            {traceResults.length > 0 && (
              <div className="space-y-3 pt-2">
                {traceResults.map((tree: any, idx: number) => (
                  <div key={idx} className="p-4 rounded-2xl border border-indigo-200 bg-indigo-50/30 space-y-3">
                    <div className="flex items-center justify-between flex-wrap gap-2">
                      <span className="font-mono font-black text-sm text-indigo-900">
                        🌱 Origen Raíz: {tree.rootLot?.lote} ({tree.rootLot?.rancho} · {tree.rootLot?.fecha})
                      </span>
                      <span className="text-xs font-bold text-slate-500">
                        {(tree.recepcionLeche || []).length} Termo · {(tree.descremado || []).length} Descremado · {tree.bases.length} Base · {tree.especializaciones.length} Esp. · {tree.empaques.length} Empaque(s)
                      </span>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-4 gap-2 text-xs">
                      <div className="bg-white p-3 rounded-xl border border-slate-200">
                        <div className="text-[10px] font-bold uppercase text-teal-700 mb-1">Termo / Descremado</div>
                        {[...(tree.recepcionLeche || []), ...(tree.descremado || [])].length === 0 ? (
                          <div className="text-[11px] text-slate-400">Entrada directa en Base</div>
                        ) : (
                          [...(tree.recepcionLeche || []), ...(tree.descremado || [])].map((r: any) => (
                            <div key={r.id} className="py-1 border-b border-slate-100 last:border-0">
                              <div className="flex items-center justify-between gap-1">
                                <span><b className="font-mono">{r.lote}</b> · {r.familiaNombre} ({r.cantidadInicial} {r.unidad})</span>
                                {isGerenciaOrAdmin && (
                                  <button
                                    type="button"
                                    onClick={() => setRecosteoTargetLot(r.id)}
                                    className="px-1.5 py-0.5 bg-amber-100 hover:bg-amber-200 text-amber-900 rounded text-[10px] font-bold shrink-0"
                                  >
                                    Recostear
                                  </button>
                                )}
                              </div>
                              {r.termoNumero && <div className="text-[10px] text-teal-700">{r.termoNumero}</div>}
                            </div>
                          ))
                        )}
                      </div>
                      <div className="bg-white p-3 rounded-xl border border-slate-200">
                        <div className="text-[10px] font-bold uppercase text-amber-600 mb-1">Base / Pasta + Lotes Insumos</div>
                        {tree.bases.map((b: any) => (
                          <div key={b.id} className="py-1 border-b border-slate-100 last:border-0 space-y-1">
                            <div className="flex items-center justify-between gap-1">
                              <span><b className="font-mono">{b.lote}</b> · {b.familiaNombre} ({b.cantidadInicial} {b.unidad})</span>
                              {isGerenciaOrAdmin && (
                                <button
                                  type="button"
                                  onClick={() => setRecosteoTargetLot(b.id)}
                                  className="px-1.5 py-0.5 bg-amber-100 hover:bg-amber-200 text-amber-900 rounded text-[10px] font-bold shrink-0"
                                >
                                  Recostear
                                </button>
                              )}
                            </div>
                            {(b.registrosInsumos || []).filter((i: any) => i.loteOrigen).length > 0 && (
                              <div className="flex flex-wrap gap-1">
                                {(b.registrosInsumos || []).filter((i: any) => i.loteOrigen).map((ins: any, ii: number) => (
                                  <span key={ii} className="text-[10px] bg-amber-50 border border-amber-200 text-amber-900 px-1.5 py-0.5 rounded font-mono">
                                    {ins.nombre}: <b>{ins.loteOrigen}</b>
                                  </span>
                                ))}
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                      <div className="bg-white p-3 rounded-xl border border-slate-200">
                        <div className="text-[10px] font-bold uppercase text-indigo-600 mb-1">Especialización / Desuerado</div>
                        {tree.especializaciones.map((e: any) => (
                          <div key={e.id} className="py-1 border-b border-slate-100 last:border-0 space-y-1">
                            <div className="flex items-center justify-between gap-1">
                              <span><b className="font-mono">{e.lote}</b> · {e.subtipoNombre} {e.saborVariante} ({e.cantidadInicial} {e.unidad})</span>
                              {isGerenciaOrAdmin && (
                                <button
                                  type="button"
                                  onClick={() => setRecosteoTargetLot(e.id)}
                                  className="px-1.5 py-0.5 bg-amber-100 hover:bg-amber-200 text-amber-900 rounded text-[10px] font-bold shrink-0"
                                >
                                  Recostear
                                </button>
                              )}
                            </div>
                            {(e.registrosInsumos || []).filter((i: any) => i.loteOrigen).map((ins: any, ii: number) => (
                              <span key={ii} className="inline-block mr-1 text-[10px] bg-indigo-50 border border-indigo-200 text-indigo-900 px-1.5 py-0.5 rounded font-mono">
                                {ins.nombre}: <b>{ins.loteOrigen}</b>
                              </span>
                            ))}
                          </div>
                        ))}
                      </div>
                      <div className="bg-white p-3 rounded-xl border border-slate-200">
                        <div className="text-[10px] font-bold uppercase text-emerald-600 mb-1">Empaques + Odoo WH/Stock</div>
                        {tree.empaques.map((emp: any) => (
                          <div key={emp.id} className="py-1 border-b border-slate-100 last:border-0 space-y-1">
                            <div className="flex items-center justify-between gap-1">
                              <b className="font-mono">{emp.lote}</b>
                              <div className="flex items-center gap-1">
                                {isGerenciaOrAdmin && (
                                  <button
                                    type="button"
                                    onClick={() => setRecosteoTargetLot(emp.id)}
                                    className="px-1.5 py-0.5 bg-amber-100 hover:bg-amber-200 text-amber-900 rounded text-[10px] font-bold"
                                  >
                                    Recostear
                                  </button>
                                )}
                                <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${emp.odooSynced ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}`}>
                                  {emp.odooSynced ? 'Odoo OK' : 'Pendiente'}
                                </span>
                              </div>
                            </div>
                            {(emp.itemsEmpaque || []).map((it: any, ii: number) => (
                              <div key={ii} className="text-[11px] text-slate-600">
                                • {it.piezas} pz {it.producto} (${Number(it.costoPieza || 0).toFixed(2)}/pz)
                              </div>
                            ))}
                            {(emp.registrosInsumos || []).filter((i: any) => i.loteOrigen).map((ins: any, ii: number) => (
                              <span key={ii} className="inline-block mr-1 text-[10px] bg-emerald-50 border border-emerald-200 text-emerald-900 px-1.5 py-0.5 rounded font-mono">
                                {ins.nombre}: <b>{ins.loteOrigen}</b>
                              </span>
                            ))}
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Historial de Empaques Recientes y Estatus Odoo */}
          <div className="bg-white rounded-3xl border border-slate-200 p-5 shadow-sm space-y-3">
            <h3 className="font-black text-slate-900 text-base">Últimos Empaques y Sincronización Odoo (WH/Stock)</h3>
            {(pipeline?.empaquesRecientes || []).length === 0 ? (
              <p className="text-xs text-slate-400 py-6 text-center">Aún no hay empaques registrados en el nuevo flujo unificado.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <tr>
                      <th className="px-3 py-2.5">Lote Empaque</th>
                      <th className="px-3 py-2.5">Cadena Origen</th>
                      <th className="px-3 py-2.5">Productos</th>
                      <th className="px-3 py-2.5 text-right">Kg / Pz</th>
                      <th className="px-3 py-2.5 text-center">Odoo WH/Stock</th>
                      {isGerenciaOrAdmin && <th className="px-3 py-2.5 text-right">Recosteo</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(pipeline?.empaquesRecientes || []).map((emp: any) => (
                      <tr key={emp.id}>
                        <td className="px-3 py-2.5">
                          <div className="font-mono font-black text-slate-900">{emp.lote}</div>
                          <div className="text-[10px] text-slate-400">{emp.fecha}</div>
                        </td>
                        <td className="px-3 py-2.5 text-[11px] text-slate-600">
                          <div>Raíz: <b className="font-mono">{emp.rootLote}</b></div>
                          <div>{emp.rancho}</div>
                        </td>
                        <td className="px-3 py-2.5">
                          {(emp.itemsEmpaque || []).map((it: any, i: number) => (
                            <div key={i} className="text-[11px]">
                              <b>{it.piezas} pz</b> {it.producto} <span className="text-emerald-700 font-mono">(${Number(it.costoPieza || 0).toFixed(2)})</span>
                            </div>
                          ))}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono font-bold">
                          {Number(emp.cantidadInicial || 0).toFixed(1)} kg · {emp.piezasTotales || 0} pz
                        </td>
                        <td className="px-3 py-2.5 text-center">
                          {emp.odooSynced ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 bg-emerald-100 text-emerald-800 rounded-full text-[11px] font-bold">
                              <Check className="w-3 h-3" /> Cargado
                            </span>
                          ) : (
                            <button
                              onClick={() => handleRetryOdoo(emp.id)}
                              disabled={retryingLotId === emp.id}
                              className="inline-flex items-center gap-1 px-2.5 py-1 bg-amber-100 hover:bg-amber-200 text-amber-900 rounded-full text-[11px] font-bold"
                            >
                              <CloudUpload className="w-3 h-3" />
                              {retryingLotId === emp.id ? 'Cargando...' : 'Cargar a Odoo'}
                            </button>
                          )}
                        </td>
                        {isGerenciaOrAdmin && (
                          <td className="px-3 py-2.5 text-right">
                            <button
                              type="button"
                              onClick={() => setRecosteoTargetLot(emp.id)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 bg-amber-600 hover:bg-amber-700 text-white rounded-xl text-[11px] font-bold"
                            >
                              <Wrench className="w-3 h-3" /> Recostear
                            </button>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ================================================================ */}
      {/* TAB 3: INVENTARIO EN VIVO ODOO WH/STOCK */}
      {/* ================================================================ */}
      {mainTab === 'inventario' && (
        <div className="bg-white rounded-3xl border border-slate-200 p-5 shadow-sm space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="font-black text-slate-900 text-base">Inventario en Vivo · Odoo WH/Stock</h3>
              <p className="text-xs text-slate-500">Existencias reales en almacén principal de planta.</p>
            </div>
            <div className="flex gap-2">
              <input
                type="text"
                value={invSearch}
                onChange={(e) => setInvSearch(e.target.value)}
                placeholder="Filtrar producto..."
                className="px-3 py-2 border border-slate-300 rounded-xl text-xs"
              />
              <button
                onClick={loadOdooInventory}
                className="px-3 py-2 bg-slate-900 text-white rounded-xl text-xs font-bold flex items-center gap-1"
              >
                <RefreshCw className="w-3.5 h-3.5" /> Actualizar
              </button>
            </div>
          </div>

          <div className="overflow-x-auto max-h-[520px] border border-slate-200 rounded-2xl">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 sticky top-0 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="px-3 py-2.5">Producto</th>
                  <th className="px-3 py-2.5">Categoría</th>
                  <th className="px-3 py-2.5">Ubicación</th>
                  <th className="px-3 py-2.5 text-right">Existencia (Pz)</th>
                  <th className="px-3 py-2.5 text-right">Disponible</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {odooInventory
                  .filter((item) => {
                    const q = invSearch.trim().toLowerCase();
                    if (!q) return true;
                    return (item.producto || '').toLowerCase().includes(q) || (item.ubicacion || '').toLowerCase().includes(q);
                  })
                  .slice(0, 200)
                  .map((item, idx) => (
                    <tr key={`${item.productId}-${item.locationId}-${idx}`}>
                      <td className="px-3 py-2 font-semibold text-slate-800">{item.producto}</td>
                      <td className="px-3 py-2 text-slate-500">{item.categoria}</td>
                      <td className="px-3 py-2">
                        <span className={`px-2 py-0.5 rounded-md text-[10px] font-bold ${item.ubicacion === 'WH/Stock' ? 'bg-indigo-100 text-indigo-800' : 'bg-slate-100 text-slate-600'}`}>
                          {item.ubicacion}
                        </span>
                      </td>
                      <td className="px-3 py-2 text-right font-mono font-bold">{item.cantidadFisica}</td>
                      <td className="px-3 py-2 text-right font-mono font-bold text-emerald-700">{item.disponible}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ================================================================ */}
      {/* TAB 4: COSTOS DE INSUMOS (SOLO GERENCIA / SUPERVISIÓN) */}
      {/* ================================================================ */}
      {mainTab === 'costos' && isSupervisorOrAdmin && (
        <div className="bg-white rounded-3xl border border-slate-200 p-5 shadow-sm space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="font-black text-slate-900 text-base">Catálogo Maestro de Costos (Google Sheets · Costos)</h3>
              <p className="text-xs text-slate-500">Actualiza costos unitarios de materias primas, empaques y etiquetas.</p>
            </div>
            <div className="flex gap-2">
              <input
                type="text"
                value={costSearch}
                onChange={(e) => setCostSearch(e.target.value)}
                placeholder="Buscar insumo..."
                className="px-3 py-2 border border-slate-300 rounded-xl text-xs"
              />
              <button
                onClick={handleSaveMasterCosts}
                disabled={saving}
                className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold flex items-center gap-1.5"
              >
                <Save className="w-3.5 h-3.5" /> Guardar Costos
              </button>
            </div>
          </div>

          <div className="overflow-x-auto max-h-[480px] border border-slate-200 rounded-2xl">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 sticky top-0 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="px-3 py-2.5">Insumo / Empaque</th>
                  <th className="px-3 py-2.5">Proveedor</th>
                  <th className="px-3 py-2.5 text-right">Costo Unitario ($)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {editableIngredients
                  .map((ing, origIdx) => ({ ing, origIdx }))
                  .filter(({ ing }) => !costSearch.trim() || (ing.name || '').toLowerCase().includes(costSearch.toLowerCase()))
                  .map(({ ing, origIdx }) => (
                    <tr key={`${ing.name}-${origIdx}`}>
                      <td className="px-3 py-2 font-semibold text-slate-800">{ing.name}</td>
                      <td className="px-3 py-2 text-slate-500">{ing.provider || '-'}</td>
                      <td className="px-3 py-2 text-right">
                        <input
                          type="number"
                          step="0.0001"
                          value={ing.unitCost ?? 0}
                          onChange={(e) => {
                            const next = [...editableIngredients];
                            next[origIdx] = { ...next[origIdx], unitCost: parseFloat(e.target.value) || 0 };
                            setEditableIngredients(next);
                          }}
                          className="w-28 px-2 py-1 border border-slate-300 rounded-lg text-right font-mono font-bold"
                        />
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Recosteo movido dentro de la pestaña Historial de Producción */}

      {/* Modal: Actualizar Peso Post-Desuerado (1–3 días) */}
      {desueradoModalLot && (() => {
        const kgAntes = Number(desueradoModalLot.kgAntesDesuerado) || Number(desueradoModalLot.cantidadInicial) || 0;
        const costoTot = Number(desueradoModalLot.costoTotal) || 0;
        const costoUnitPrev = Number(desueradoModalLot.costoUnitario) || 0;
        const finalNum = parseFloat(desueradoNewKg) || 0;
        const mermaNum = Math.max(0, Number((kgAntes - finalNum).toFixed(3)));
        const mermaPct = kgAntes > 0 ? (mermaNum / kgAntes) * 100 : 0;
        const costoUnitNuevo = finalNum > 0 ? costoTot / finalNum : 0;
        const highMerma = kgAntes > 0 && finalNum > 0 && mermaPct > 35;

        return (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <h4 className="font-black text-slate-900">Desuerado / Peso Real Post-Desuerado</h4>
              <button onClick={() => setDesueradoModalLot(null)} className="p-1 text-slate-400 hover:text-slate-700">
                <X className="w-5 h-5" />
              </button>
            </div>
            <p className="text-xs text-slate-600">
              Lote <b className="font-mono">{desueradoModalLot.lote}</b> ({desueradoModalLot.subtipoNombre || desueradoModalLot.familiaNombre}). Peso antes de desuerar: <b>{kgAntes.toFixed(2)} {desueradoModalLot.unidad}</b>. Al actualizar, el costo/{desueradoModalLot.unidad} y cualquier <b>empaque ligado</b> se recalculan automáticamente.
            </p>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-bold text-amber-800 mb-1">
                  Merma / Perdidos ({desueradoModalLot.unidad})
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={desueradoMermaKg}
                  placeholder="Ej. 3"
                  onChange={(e) => {
                    const v = e.target.value;
                    setDesueradoMermaKg(v);
                    const m = Math.max(0, parseFloat(v) || 0);
                    if (kgAntes > 0) {
                      setDesueradoNewKg(String(Math.max(0, Number((kgAntes - m).toFixed(3)))));
                    }
                  }}
                  className="w-full px-3 py-2.5 border border-amber-300 bg-amber-50/40 rounded-xl text-sm font-black font-mono text-amber-950"
                />
                <span className="text-[10px] text-amber-700 block mt-0.5">Suero perdido (se resta)</span>
              </div>

              <div>
                <label className="block text-xs font-bold text-indigo-800 mb-1">
                  Peso Final que Quedó ({desueradoModalLot.unidad})
                </label>
                <input
                  type="number"
                  step="0.01"
                  value={desueradoNewKg}
                  onChange={(e) => {
                    const v = e.target.value;
                    setDesueradoNewKg(v);
                    const f = parseFloat(v);
                    if (!Number.isNaN(f) && kgAntes > 0) {
                      setDesueradoMermaKg(String(Math.max(0, Number((kgAntes - f).toFixed(3)))));
                    }
                  }}
                  className="w-full px-3 py-2.5 border border-indigo-300 rounded-xl text-sm font-black font-mono text-indigo-950"
                />
                <span className="text-[10px] text-indigo-700 block mt-0.5">Queso real resultante</span>
              </div>
            </div>

            {finalNum > 0 && (
              <div className={`p-3 rounded-2xl border text-xs ${highMerma ? 'bg-rose-50 border-rose-300 text-rose-900' : 'bg-indigo-50 border-indigo-200 text-indigo-950'}`}>
                <div className="flex items-center justify-between font-bold">
                  <span>Nuevo costo real por {desueradoModalLot.unidad}:</span>
                  <span className="font-mono font-black text-sm">
                    ${costoUnitPrev.toFixed(2)} → ${costoUnitNuevo.toFixed(2)}/{desueradoModalLot.unidad}
                  </span>
                </div>
                <div className="text-[11px] mt-1 opacity-85">
                  Merma aplicada: <b>{mermaNum.toFixed(2)} {desueradoModalLot.unidad}</b> ({mermaPct.toFixed(1)}%) · Impacta automáticamente el costo base y $/pieza del empacado.
                </div>
                {highMerma && finalNum < kgAntes * 0.5 && (
                  <button
                    type="button"
                    onClick={() => {
                      setDesueradoMermaKg(String(finalNum));
                      setDesueradoNewKg(String(Number(Math.max(0.01, kgAntes - finalNum).toFixed(3))));
                    }}
                    className="mt-2 w-full py-1.5 px-2.5 bg-rose-600 hover:bg-rose-700 text-white rounded-xl text-[11px] font-black"
                  >
                    ¿Quisiste decir {finalNum} {desueradoModalLot.unidad} de merma? Corregir a {(kgAntes - finalNum).toFixed(2)} {desueradoModalLot.unidad} finales
                  </button>
                )}
              </div>
            )}

            <div>
              <label className="block text-xs font-bold text-slate-600 mb-1">Observaciones (opcional)</label>
              <input
                type="text"
                value={desueradoNotas}
                onChange={(e) => setDesueradoNotas(e.target.value)}
                placeholder="Ej. 2 días de desuerado en cámara"
                className="w-full px-3 py-2 border border-slate-200 rounded-xl text-sm"
              />
            </div>
            <div className="flex gap-2 pt-2">
              <button
                type="button"
                onClick={() => setDesueradoModalLot(null)}
                className="flex-1 py-2.5 bg-slate-100 text-slate-700 rounded-xl text-xs font-bold"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleSaveDesuerado}
                disabled={saving || finalNum <= 0}
                className="flex-1 py-2.5 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white rounded-xl text-xs font-bold"
              >
                {saving ? 'Guardando...' : 'Actualizar Peso y Empaque'}
              </button>
            </div>
          </div>
        </div>
        );
      })()}

      {/* Modal: Control Quesos Calientes — 6 Tomas Temp. con Fecha/Hora + Etapas 1–3 (LT-PRO-03) */}
      {calModalLot && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-2xl w-full max-h-[90vh] overflow-y-auto p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h4 className="font-black text-slate-900">Quesos Calientes · 6 Tomas Temp., Prensa y Reposo (LT-PRO-03)</h4>
                <p className="text-xs text-slate-500">
                  Lote <b className="font-mono text-orange-900">{calModalLot.lote}</b> · Registra las 6 tomas de temperatura con fecha/hora y los tiempos reales de Prensa y Reposo.
                </p>
              </div>
              <button onClick={() => setCalModalLot(null)} className="p-1 text-slate-400 hover:text-slate-700">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-3.5 rounded-2xl bg-orange-50/70 border border-orange-200 space-y-2">
              <div className="text-xs font-black text-orange-950">Monitoreo de Temperatura (6 tomas con Fecha y Hora)</div>
              <div className="space-y-1.5">
                {calModalTomas.map((t, idx) => (
                  <div key={t.toma} className="grid grid-cols-12 gap-1.5 items-center">
                    <span className="col-span-1 text-xs font-black text-orange-900 text-center">#{t.toma}</span>
                    <input
                      type="date"
                      value={t.fecha}
                      onChange={(e) => {
                        const next = [...calModalTomas];
                        next[idx] = { ...next[idx], fecha: e.target.value };
                        setCalModalTomas(next);
                      }}
                      className="col-span-3 px-2 py-1 border border-orange-200 rounded-lg text-xs bg-white"
                    />
                    <input
                      type="time"
                      value={t.hora}
                      onChange={(e) => {
                        const next = [...calModalTomas];
                        next[idx] = { ...next[idx], hora: e.target.value };
                        setCalModalTomas(next);
                      }}
                      className="col-span-2 px-1.5 py-1 border border-orange-200 rounded-lg text-xs bg-white"
                    />
                    <input
                      type="number"
                      step="0.1"
                      value={t.tempC}
                      onChange={(e) => {
                        const next = [...calModalTomas];
                        next[idx] = { ...next[idx], tempC: e.target.value };
                        setCalModalTomas(next);
                      }}
                      placeholder="°C"
                      className="col-span-2 px-2 py-1 border border-orange-300 rounded-lg text-xs font-bold bg-white"
                    />
                    <input
                      type="text"
                      value={t.etapa}
                      onChange={(e) => {
                        const next = [...calModalTomas];
                        next[idx] = { ...next[idx], etapa: e.target.value };
                        setCalModalTomas(next);
                      }}
                      placeholder="Etapa / Obs."
                      className="col-span-4 px-2 py-1 border border-orange-200 rounded-lg text-xs bg-white"
                    />
                  </div>
                ))}
              </div>
            </div>

            <div className="p-3.5 rounded-2xl bg-amber-50/70 border border-amber-200 space-y-2">
              <div className="text-xs font-black text-amber-950">Etapas 1, 2 y 3 · Fechas y Horas de Inicio / Fin</div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div>
                  <label className="block text-[10px] font-bold text-slate-700 mb-0.5">1. Producción Inicio</label>
                  <input type="datetime-local" value={calModalProdIni} onChange={(e) => setCalModalProdIni(e.target.value)} className="w-full px-2 py-1.5 border border-amber-200 rounded-lg text-xs bg-white" />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-slate-700 mb-0.5">1. Producción Fin</label>
                  <input type="datetime-local" value={calModalProdFin} onChange={(e) => setCalModalProdFin(e.target.value)} className="w-full px-2 py-1.5 border border-amber-200 rounded-lg text-xs bg-white" />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-amber-900 mb-0.5">2. Prensa Inicio</label>
                  <input type="datetime-local" value={calModalPrensaIni} onChange={(e) => setCalModalPrensaIni(e.target.value)} className="w-full px-2 py-1.5 border border-amber-200 rounded-lg text-xs bg-white" />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-amber-900 mb-0.5">2. Prensa Fin</label>
                  <input type="datetime-local" value={calModalPrensaFin} onChange={(e) => setCalModalPrensaFin(e.target.value)} className="w-full px-2 py-1.5 border border-amber-200 rounded-lg text-xs bg-white" />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-sky-900 mb-0.5">3. Reposo Inicio</label>
                  <input type="datetime-local" value={calModalReposoIni} onChange={(e) => setCalModalReposoIni(e.target.value)} className="w-full px-2 py-1.5 border border-sky-200 rounded-lg text-xs bg-white" />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-sky-900 mb-0.5">3. Reposo Fin</label>
                  <input type="datetime-local" value={calModalReposoFin} onChange={(e) => setCalModalReposoFin(e.target.value)} className="w-full px-2 py-1.5 border border-sky-200 rounded-lg text-xs bg-white" />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-slate-700 mb-0.5">Peso salida prensa (kg)</label>
                  <input type="number" step="0.01" value={calModalPesoPrensa} onChange={(e) => setCalModalPesoPrensa(e.target.value)} className="w-full px-2 py-1.5 border border-amber-200 rounded-lg text-xs bg-white" />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-emerald-900 mb-0.5">Peso post-reposo (kg · actualiza saldo)</label>
                  <input type="number" step="0.01" value={calModalPesoReposo} onChange={(e) => setCalModalPesoReposo(e.target.value)} className="w-full px-2 py-1.5 border border-emerald-300 rounded-lg text-xs font-black bg-white" />
                </div>
              </div>
            </div>

            <div className="flex gap-2 pt-1">
              <button
                type="button"
                onClick={() => setCalModalLot(null)}
                className="flex-1 py-2.5 bg-slate-100 text-slate-700 rounded-xl text-xs font-bold"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleSaveCalientesControl}
                disabled={saving}
                className="flex-1 py-2.5 bg-orange-600 hover:bg-orange-700 disabled:opacity-50 text-white rounded-xl text-xs font-black"
              >
                {saving ? 'Guardando...' : 'Guardar Control Quesos Calientes'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Control Quesos Fundidos — pH Antes/Hilado/Después y Registro Constante de Temperaturas (LT-PRO-06) */}
      {fundModalLot && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-2xl w-full max-h-[90vh] overflow-y-auto p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h4 className="font-black text-slate-900">Quesos Fundidos · pH y Registro Constante de Temperaturas (LT-PRO-06)</h4>
                <p className="text-xs text-slate-500">
                  Lote <b className="font-mono text-rose-900">{fundModalLot.lote}</b> · Actualiza pH antes/después del proceso y agrega lecturas de temperatura en curso.
                </p>
              </div>
              <button onClick={() => setFundModalLot(null)} className="p-1 text-slate-400 hover:text-slate-700">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-3.5 rounded-2xl bg-rose-50/70 border border-rose-200 grid grid-cols-2 sm:grid-cols-4 gap-2">
              <div>
                <label className="block text-[10px] font-bold text-rose-950 mb-0.5">pH antes del proceso</label>
                <input
                  type="number"
                  step="0.01"
                  value={fundModalPhAntes}
                  onChange={(e) => setFundModalPhAntes(e.target.value)}
                  placeholder="Ej. 6.65"
                  className="w-full px-2 py-1.5 border border-rose-300 rounded-lg text-xs font-bold bg-white"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold text-rose-900 mb-0.5">pH punto hilado (5.1–5.3)</label>
                <input
                  type="number"
                  step="0.01"
                  value={fundModalPhHilado}
                  onChange={(e) => setFundModalPhHilado(e.target.value)}
                  placeholder="Ej. 5.20"
                  className="w-full px-2 py-1.5 border border-rose-300 rounded-lg text-xs font-bold bg-white"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold text-rose-950 mb-0.5">pH después del proceso</label>
                <input
                  type="number"
                  step="0.01"
                  value={fundModalPhDespues}
                  onChange={(e) => setFundModalPhDespues(e.target.value)}
                  placeholder="Ej. 5.20"
                  className="w-full px-2 py-1.5 border border-rose-300 rounded-lg text-xs font-bold bg-white"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold text-slate-700 mb-0.5">Temp. fundido (°C)</label>
                <input
                  type="number"
                  step="0.1"
                  value={fundModalTempFundido}
                  onChange={(e) => setFundModalTempFundido(e.target.value)}
                  placeholder="Ej. 78"
                  className="w-full px-2 py-1.5 border border-rose-200 rounded-lg text-xs font-bold bg-white"
                />
              </div>
            </div>

            <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-black text-slate-800">Tomas Continuas de Temperatura</span>
                <button
                  type="button"
                  onClick={() =>
                    setFundModalTomas((prev) => [
                      ...prev,
                      {
                        toma: prev.length + 1,
                        fecha: fundModalLot.fecha || todayStr,
                        hora: '',
                        tempC: '',
                        etapa: FUNDIDOS_DEFAULT_STAGES[prev.length] || `Toma #${prev.length + 1}`
                      }
                    ])
                  }
                  className="px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-bold flex items-center gap-1"
                >
                  <Plus className="w-3 h-3" /> + Agregar toma
                </button>
              </div>
              <div className="space-y-1.5 max-h-60 overflow-y-auto pr-1">
                {fundModalTomas.map((t, idx) => (
                  <div key={idx} className="grid grid-cols-12 gap-1.5 items-center">
                    <span className="col-span-1 text-xs font-black text-rose-900 text-center">#{idx + 1}</span>
                    <input
                      type="time"
                      value={t.hora}
                      onChange={(e) => {
                        const next = [...fundModalTomas];
                        next[idx] = { ...next[idx], hora: e.target.value };
                        setFundModalTomas(next);
                      }}
                      className="col-span-3 px-2 py-1 border border-slate-300 rounded-lg text-xs bg-white"
                    />
                    <input
                      type="number"
                      step="0.1"
                      value={t.tempC}
                      onChange={(e) => {
                        const next = [...fundModalTomas];
                        next[idx] = { ...next[idx], tempC: e.target.value };
                        setFundModalTomas(next);
                      }}
                      placeholder="°C"
                      className="col-span-2 px-2 py-1 border border-rose-300 rounded-lg text-xs font-bold bg-white"
                    />
                    <input
                      type="text"
                      value={t.etapa}
                      onChange={(e) => {
                        const next = [...fundModalTomas];
                        next[idx] = { ...next[idx], etapa: e.target.value };
                        setFundModalTomas(next);
                      }}
                      placeholder="Etapa / Punto"
                      className="col-span-5 px-2 py-1 border border-slate-300 rounded-lg text-xs bg-white"
                    />
                    <button
                      type="button"
                      onClick={() => setFundModalTomas(fundModalTomas.filter((_, i) => i !== idx))}
                      className="col-span-1 p-1 text-rose-500 hover:bg-rose-50 rounded-lg flex justify-center"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            </div>

            <div className="flex gap-2 pt-1">
              <button
                type="button"
                onClick={() => setFundModalLot(null)}
                className="flex-1 py-2.5 bg-slate-100 text-slate-700 rounded-xl text-xs font-bold"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleSaveFundidosControl}
                disabled={saving}
                className="flex-1 py-2.5 bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white rounded-xl text-xs font-black"
              >
                {saving ? 'Guardando...' : 'Guardar Control Fundidos'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Control Yogurt — Momento 2 (Fermentado c/2h hasta 24h) y Momento 3 (Refrigerar ≤ 4 °C) */}
      {yogModalLot && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-2xl w-full max-h-[90vh] overflow-y-auto p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h4 className="font-black text-slate-900">Yogurt · Momento 2 (Fermentado) y Momento 3 (Frío ≤ 4 °C)</h4>
                <p className="text-xs text-slate-500">
                  Lote <b className="font-mono text-purple-900">{yogModalLot.lote}</b> · Registra pH y temperatura cada 2 horas (hasta 24 h) y el enfriamiento a 4 °C.
                </p>
              </div>
              <button onClick={() => setYogModalLot(null)} className="p-1 text-slate-400 hover:text-slate-700">
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Momento 2: Lecturas cada 2 horas */}
            <div className="p-3.5 rounded-2xl bg-purple-50/70 border border-purple-200 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-black text-purple-950">Momento 2 · Lecturas de Fermentado (cada 2 h)</span>
                <button
                  type="button"
                  onClick={() => {
                    const nextHrs = yogModalReadings.length * 2;
                    setYogModalReadings([
                      ...yogModalReadings,
                      { lapso: `${nextHrs} h`, hora: '', tempC: '', ph: '', observacion: '' }
                    ]);
                  }}
                  className="px-2.5 py-1 rounded-lg bg-purple-600 hover:bg-purple-700 text-white text-[11px] font-bold flex items-center gap-1"
                >
                  <Plus className="w-3 h-3" /> + Lectura (+2 h)
                </button>
              </div>
              <div className="space-y-1.5 max-h-52 overflow-y-auto pr-1">
                {yogModalReadings.map((r, idx) => (
                  <div key={idx} className="grid grid-cols-12 gap-1.5 items-center">
                    <input
                      type="text"
                      value={r.lapso}
                      onChange={(e) => {
                        const next = [...yogModalReadings];
                        next[idx].lapso = e.target.value;
                        setYogModalReadings(next);
                      }}
                      placeholder="2 h"
                      className="col-span-2 px-2 py-1 border border-purple-200 rounded-lg text-xs font-bold bg-white text-center"
                    />
                    <input
                      type="time"
                      value={r.hora}
                      onChange={(e) => {
                        const next = [...yogModalReadings];
                        next[idx].hora = e.target.value;
                        setYogModalReadings(next);
                      }}
                      className="col-span-2 px-1.5 py-1 border border-purple-200 rounded-lg text-xs bg-white"
                    />
                    <input
                      type="number"
                      step="0.1"
                      value={r.tempC}
                      onChange={(e) => {
                        const next = [...yogModalReadings];
                        next[idx].tempC = e.target.value;
                        setYogModalReadings(next);
                      }}
                      placeholder="°C"
                      className="col-span-2 px-2 py-1 border border-purple-200 rounded-lg text-xs bg-white"
                    />
                    <input
                      type="number"
                      step="0.01"
                      value={r.ph}
                      onChange={(e) => {
                        const next = [...yogModalReadings];
                        next[idx].ph = e.target.value;
                        setYogModalReadings(next);
                      }}
                      placeholder="pH"
                      className="col-span-2 px-2 py-1 border border-purple-300 rounded-lg text-xs font-bold bg-white"
                    />
                    <input
                      type="text"
                      value={r.observacion}
                      onChange={(e) => {
                        const next = [...yogModalReadings];
                        next[idx].observacion = e.target.value;
                        setYogModalReadings(next);
                      }}
                      placeholder="Obs."
                      className="col-span-3 px-2 py-1 border border-purple-200 rounded-lg text-xs bg-white"
                    />
                    <button
                      type="button"
                      onClick={() => setYogModalReadings(yogModalReadings.filter((_, i) => i !== idx))}
                      className="col-span-1 p-1 text-rose-500 hover:bg-rose-50 rounded-lg flex justify-center"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
              <div className="grid grid-cols-2 gap-2 pt-1">
                <div>
                  <label className="block text-[10px] font-bold text-purple-900 mb-0.5">Día y Hora corte pH objetivo</label>
                  <input
                    type="datetime-local"
                    value={yogModalCorteFechaHora}
                    onChange={(e) => setYogModalCorteFechaHora(e.target.value)}
                    className="w-full px-2 py-1.5 border border-purple-200 rounded-lg text-xs bg-white"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-purple-900 mb-0.5">pH final de corte</label>
                  <input
                    type="number"
                    step="0.01"
                    value={yogModalCortePh}
                    onChange={(e) => setYogModalCortePh(e.target.value)}
                    placeholder="Ej. 4.50"
                    className="w-full px-2 py-1.5 border border-purple-300 rounded-lg text-xs font-bold bg-white"
                  />
                </div>
              </div>
            </div>

            {/* Momento 3: Refrigerar a ≤ 4 °C */}
            <div className="p-3.5 rounded-2xl bg-sky-50/70 border border-sky-200 space-y-2.5">
              <div className="text-xs font-black text-sky-950">Momento 3 · Refrigeración (Bajar a ≤ 4 °C)</div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div>
                  <label className="block text-[10px] font-bold text-sky-900 mb-0.5">Día y Hora entrada a frío</label>
                  <input
                    type="datetime-local"
                    value={yogModalFrioEntrada}
                    onChange={(e) => setYogModalFrioEntrada(e.target.value)}
                    className="w-full px-2 py-1.5 border border-sky-200 rounded-lg text-xs bg-white"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-sky-900 mb-0.5">Día y Hora al llegar a ≤ 4 °C</label>
                  <input
                    type="datetime-local"
                    value={yogModalFrio4C}
                    onChange={(e) => setYogModalFrio4C(e.target.value)}
                    className="w-full px-2 py-1.5 border border-sky-300 rounded-lg text-xs font-bold bg-white"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-sky-900 mb-0.5">Temperatura real alcanzada (°C)</label>
                  <input
                    type="number"
                    step="0.1"
                    value={yogModalFrioTemp}
                    onChange={(e) => setYogModalFrioTemp(e.target.value)}
                    placeholder="Ej. 3.8"
                    className="w-full px-2 py-1.5 border border-sky-300 rounded-lg text-xs font-bold bg-white"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-emerald-900 mb-0.5">Kg Yogurt Natural recibidos para M4</label>
                  <input
                    type="number"
                    step="0.01"
                    value={yogModalFinalKg}
                    onChange={(e) => setYogModalFinalKg(e.target.value)}
                    className="w-full px-2 py-1.5 border border-emerald-300 rounded-lg text-xs font-black bg-white"
                  />
                </div>
              </div>
            </div>

            <div className="flex gap-2 pt-1">
              <button
                type="button"
                onClick={() => setYogModalLot(null)}
                className="flex-1 py-2.5 bg-slate-100 text-slate-700 rounded-xl text-xs font-bold"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleSaveYogurtControl}
                disabled={saving}
                className="flex-1 py-2.5 bg-purple-600 hover:bg-purple-700 disabled:opacity-50 text-white rounded-xl text-xs font-black"
              >
                {saving ? 'Guardando...' : 'Guardar Control M2 y M3'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
