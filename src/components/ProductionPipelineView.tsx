import React, { useState, useEffect, useMemo } from 'react';
import { apiFetch } from '../lib/api';
import { AppState } from '../types';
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
  X
} from 'lucide-react';

interface ProductionPipelineViewProps {
  role: string;
  user?: any;
  state?: AppState;
}

const STANDARD_INSUMOS_LIST = [
  'Leche en polvo', 'Cuajo', 'Sal refinada', 'C. Calcio', 'Ácido Cítrico',
  'Sorbato', 'Benzoato', 'Citrato', 'Natamicina', 'Estabilizante',
  'Núcleo', 'Grasa Vegetal', 'Inagel', 'Dióxido', 'P. Titanium',
  'Sabor', 'Fáxil', 'Azucar', 'Cultivo', 'Mermelada', 'Chipotle',
  'Jalapeño', 'Habanero', 'Jamón', 'Cebolla', 'Colorante'
];

const RANCHO_PRESETS = ['Rancho La Estrella', 'Compra Externa (Otro Rancho)'];

function normalizeStr(s: string): string {
  return (s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

export default function ProductionPipelineView({ role, user }: ProductionPipelineViewProps) {
  const isSupervisorOrAdmin = ['admin', 'gerencia', 'supervisor_produccion'].includes(role);
  const todayStr = new Date().toISOString().slice(0, 10);

  // Main tabs
  const [mainTab, setMainTab] = useState<'planta' | 'trazabilidad' | 'inventario' | 'costos'>('planta');
  const [activePhase, setActivePhase] = useState<'descremado' | 'base' | 'especializacion' | 'empaque'>('base');

  // Data from backend
  const [pipeline, setPipeline] = useState<any>(null);
  const [config, setConfig] = useState<any>({ categories: [], ingredients: [], skus: [] });
  const [odooCatalog, setOdooCatalog] = useState<any>({ products: [] });
  const [odooInventory, setOdooInventory] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error' | 'info'; text: string } | null>(null);

  // ==========================
  // PHASE 1: DESCREMADO STATE
  // ==========================
  const [descFecha, setDescFecha] = useState(todayStr);
  const [descRanchoMode, setDescRanchoMode] = useState<'Rancho La Estrella' | 'otro'>('Rancho La Estrella');
  const [descOtroRancho, setDescOtroRancho] = useState('');
  const [descEnteraLts, setDescEnteraLts] = useState('');
  const [descDescremadaLts, setDescDescremadaLts] = useState('');
  const [descCremaKg, setDescCremaKg] = useState('');
  const [descTermoIni, setDescTermoIni] = useState('');
  const [descTermoFin, setDescTermoFin] = useState('');
  const [descNotas, setDescNotas] = useState('');

  // ==========================
  // PHASE 2: BASE / PASTA STATE
  // ==========================
  const [baseFecha, setBaseFecha] = useState(todayStr);
  const [baseFamilia, setBaseFamilia] = useState<string>('frios');
  const [baseOrigenDescremado, setBaseOrigenDescremado] = useState<string>('');
  const [baseRamaDescremado, setBaseRamaDescremado] = useState<'crema' | 'leche_descremada'>('leche_descremada');
  const [baseCantPadre, setBaseCantPadre] = useState('');
  const [baseRanchoMode, setBaseRanchoMode] = useState<'Rancho La Estrella' | 'otro'>('Rancho La Estrella');
  const [baseOtroRancho, setBaseOtroRancho] = useState('');
  const [baseLecheEnteraLts, setBaseLecheEnteraLts] = useState('');
  const [baseCantidadObtenida, setBaseCantidadObtenida] = useState('');
  const [baseSuero, setBaseSuero] = useState('');
  const [baseMerma, setBaseMerma] = useState('');
  const [baseAcidez, setBaseAcidez] = useState('');
  const [baseInsumos, setBaseInsumos] = useState<{ nombre: string; cantidad: string }[]>([
    { nombre: 'Sal refinada', cantidad: '' },
    { nombre: 'Cuajo', cantidad: '' }
  ]);
  const [baseNotas, setBaseNotas] = useState('');

  // ==========================
  // PHASE 3: ESPECIALIZACIÓN STATE
  // ==========================
  const [espParentId, setEspParentId] = useState('');
  const [espFecha, setEspFecha] = useState(todayStr);
  const [espSubtipoId, setEspSubtipoId] = useState('');
  const [espSabor, setEspSabor] = useState('');
  const [espCantAsignada, setEspCantAsignada] = useState('');
  const [espKgInicial, setEspKgInicial] = useState('');
  const [espInsumos, setEspInsumos] = useState<{ nombre: string; cantidad: string }[]>([]);
  const [espNotas, setEspNotas] = useState('');
  const [desueradoModalLot, setDesueradoModalLot] = useState<any>(null);
  const [desueradoNewKg, setDesueradoNewKg] = useState('');
  const [desueradoNotas, setDesueradoNotas] = useState('');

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
      const [pipeRes, cfgRes, catRes] = await Promise.all([
        apiFetch('/api/production/pipeline/state'),
        apiFetch('/api/production/config'),
        apiFetch('/api/production/odoo-catalog')
      ]);
      if (pipeRes.ok) setPipeline(await pipeRes.json());
      if (cfgRes.ok) {
        const c = await cfgRes.json();
        setConfig(c);
        setEditableIngredients(c.ingredients || []);
      }
      if (catRes.ok) setOdooCatalog(await catRes.json());
    } catch (e) {
      console.error('Error loading production pipeline:', e);
    } finally {
      setLoading(false);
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
      ...(pipeline?.basesAbiertas || []).filter((b: any) => b.ramaDescremado === 'crema')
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

  // ==========================
  // SUBMIT HANDLERS
  // ==========================
  const handleSaveDescremado = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setFeedback(null);
    try {
      const rancho = descRanchoMode === 'otro' ? descOtroRancho.trim() || 'Rancho Externo' : 'Rancho La Estrella';
      const res = await apiFetch('/api/production/pipeline/descremado', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fecha: descFecha,
          rancho,
          operador: user?.username || 'Operador Planta',
          lecheEnteraLitros: Number(descEnteraLts) || 0,
          lecheDescremadaLitros: Number(descDescremadaLts) || 0,
          cremaNaturalKg: Number(descCremaKg) || 0,
          termoInicial: descTermoIni ? Number(descTermoIni) : undefined,
          termoCierre: descTermoFin ? Number(descTermoFin) : undefined,
          notas: descNotas
        })
      });
      const data = await res.json();
      if (data.success) {
        setFeedback({ type: 'success', text: data.message });
        setDescEnteraLts('');
        setDescDescremadaLts('');
        setDescCremaKg('');
        setDescNotas('');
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
    setSaving(true);
    setFeedback(null);
    try {
      const rancho = baseRanchoMode === 'otro' ? baseOtroRancho.trim() || 'Rancho Externo' : 'Rancho La Estrella';
      const insumosClean = baseInsumos
        .filter((i) => i.nombre && Number(i.cantidad) > 0)
        .map((i) => ({ nombre: i.nombre, cantidad: Number(i.cantidad) }));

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
          lecheEnteraLitros: !baseOrigenDescremado ? Number(baseLecheEnteraLts) || 0 : 0,
          cantidadObtenida: Number(baseCantidadObtenida) || 0,
          sueroObtenido: Number(baseSuero) || 0,
          merma: Number(baseMerma) || 0,
          acidezNota: baseAcidez,
          insumos: insumosClean,
          notas: baseNotas
        })
      });
      const data = await res.json();
      if (data.success) {
        setFeedback({ type: 'success', text: data.message });
        setBaseCantPadre('');
        setBaseLecheEnteraLts('');
        setBaseCantidadObtenida('');
        setBaseSuero('');
        setBaseMerma('');
        setBaseAcidez('');
        setBaseNotas('');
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
    setSaving(true);
    setFeedback(null);
    try {
      const insumosClean = espInsumos
        .filter((i) => i.nombre && Number(i.cantidad) > 0)
        .map((i) => ({ nombre: i.nombre, cantidad: Number(i.cantidad) }));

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

  const handleSaveDesuerado = async () => {
    if (!desueradoModalLot || !Number(desueradoNewKg)) return;
    setSaving(true);
    try {
      const res = await apiFetch('/api/production/pipeline/desuerado', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          lotId: desueradoModalLot.id,
          kgPostDesuerado: Number(desueradoNewKg),
          notas: desueradoNotas
        })
      });
      const data = await res.json();
      if (data.success) {
        setFeedback({ type: 'success', text: data.message });
        setDesueradoModalLot(null);
        setDesueradoNewKg('');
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
      Object.entries(empAdicionalesKg).forEach(([k, v]) => {
        if (Number(v) > 0) adKgNum[k] = Number(v);
      });

      const res = await apiFetch('/api/production/pipeline/empaque', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          parentLotId: selectedEmpParent.id,
          fechaEmpaque: empFecha,
          operador: user?.username || 'Operador Planta',
          productos: productosPayload,
          adicionalesKg: adKgNum,
          autoSyncOdoo: empAutoSyncOdoo,
          dryRunOdoo,
          notas: empNotas
        })
      });
      const data = await res.json();
      if (data.success) {
        setFeedback({ type: 'success', text: data.message });
        setEmpNotas('');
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
  const jumpFromDescremadoToBase = (lot: any, rama: 'crema' | 'leche_descremada') => {
    setBaseOrigenDescremado(lot.id);
    setBaseRamaDescremado(rama);
    setBaseFamilia(rama === 'crema' ? 'descremado' : 'calientes');
    setBaseCantPadre(String(rama === 'crema' ? lot.saldoCremaNaturalKg || '' : lot.saldoLecheDescremadaLts || ''));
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

  const counts = pipeline?.counts || { descremado: 0, base: 0, especializacion: 0, empaque: 0, pendientesOdoo: 0 };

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
          { id: 'trazabilidad', label: 'Trazabilidad e Historial', icon: GitBranch },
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
          {/* Barra Visual de Fases */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            {[
              {
                id: 'descremado',
                step: 'Fase 1 (Solo Mozzarella / Crema)',
                title: 'Descremado',
                count: counts.descremado,
                sub: 'Leche descremada + Crema',
                icon: Milk,
                color: 'sky'
              },
              {
                id: 'base',
                step: 'Fase 1 · Base (2 en Mozz)',
                title: 'Base / Pasta',
                count: counts.base,
                sub: 'Fríos, Calientes, Yogurt, Jocoque, Mant.',
                icon: Flame,
                color: 'amber'
              },
              {
                id: 'especializacion',
                step: 'Fase 2 · Tipo / Sabor / Desuerado',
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
                sub: 'Piezas + Costo promedio',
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
                  className={`text-left p-4 rounded-2xl border-2 transition-all ${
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
                  <div className="flex items-center gap-2 font-black text-sm md:text-base">
                    <Icon className="w-4 h-4 shrink-0" />
                    <span>{p.title}</span>
                  </div>
                  <p className={`text-[11px] mt-1 truncate ${isActive ? 'text-indigo-100' : 'text-slate-500'}`}>
                    {p.sub}
                  </p>
                </button>
              );
            })}
          </div>

          {/* ---------------------------------------------------------- */}
          {/* FASE 1: DESCREMADO (SOLO RAMA MOZZARELLA & CREMA) */}
          {/* ---------------------------------------------------------- */}
          {activePhase === 'descremado' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              <form onSubmit={handleSaveDescremado} className="lg:col-span-7 bg-white rounded-3xl border border-slate-200 p-5 shadow-sm space-y-4">
                <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                  <div>
                    <h3 className="font-black text-slate-900 text-base">Registrar Lote de Descremado</h3>
                    <p className="text-xs text-slate-500">
                      Inicio de trazabilidad para <b>Crema</b> y <b>Mozzarella</b> (Rancho La Estrella entra por tubería).
                    </p>
                  </div>
                </div>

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
                    <label className="block text-xs font-bold text-sky-900 mb-1">Leche Descremada (L)</label>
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
                    <label className="block text-xs font-bold text-amber-900 mb-1">Crema Natural (kg)</label>
                    <input
                      type="number"
                      step="0.01"
                      required
                      value={descCremaKg}
                      onChange={(e) => setDescCremaKg(e.target.value)}
                      placeholder="Ej. 135"
                      className="w-full px-3 py-2 border border-amber-200 rounded-xl text-sm font-bold bg-white"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-slate-600 mb-1">Termo Inicial (opcional)</label>
                    <input
                      type="number"
                      step="0.1"
                      value={descTermoIni}
                      onChange={(e) => setDescTermoIni(e.target.value)}
                      className="w-full px-3 py-2 border border-slate-200 rounded-xl text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-600 mb-1">Termo Cierre (opcional)</label>
                    <input
                      type="number"
                      step="0.1"
                      value={descTermoFin}
                      onChange={(e) => setDescTermoFin(e.target.value)}
                      className="w-full px-3 py-2 border border-slate-200 rounded-xl text-sm"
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
                        <div className="grid grid-cols-2 gap-2 text-xs">
                          <div className="bg-white p-2 rounded-xl border border-slate-100">
                            <div className="text-[10px] text-slate-400 font-bold">Leche Descremada</div>
                            <div className="font-black text-sky-700">{lot.saldoLecheDescremadaLts || 0} L</div>
                          </div>
                          <div className="bg-white p-2 rounded-xl border border-slate-100">
                            <div className="text-[10px] text-slate-400 font-bold">Crema Natural</div>
                            <div className="font-black text-amber-700">{lot.saldoCremaNaturalKg || 0} kg</div>
                          </div>
                        </div>
                        <div className="flex gap-2">
                          {(lot.saldoLecheDescremadaLts || 0) > 0.5 && (
                            <button
                              type="button"
                              onClick={() => jumpFromDescremadoToBase(lot, 'leche_descremada')}
                              className="flex-1 py-1.5 bg-orange-600 hover:bg-orange-700 text-white rounded-xl text-[11px] font-bold flex items-center justify-center gap-1"
                            >
                              A Mozzarella/Calientes <ArrowRight className="w-3 h-3" />
                            </button>
                          )}
                          {(lot.saldoCremaNaturalKg || 0) > 0.5 && (
                            <button
                              type="button"
                              onClick={() => jumpFromDescremadoToBase(lot, 'crema')}
                              className="flex-1 py-1.5 bg-amber-600 hover:bg-amber-700 text-white rounded-xl text-[11px] font-bold flex items-center justify-center gap-1"
                            >
                              A Crema <ArrowRight className="w-3 h-3" />
                            </button>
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
          {/* FASE 2: BASE / PASTA (6 FAMILIAS OFICIALES) */}
          {/* ---------------------------------------------------------- */}
          {activePhase === 'base' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              <form onSubmit={handleSaveBase} className="lg:col-span-7 bg-white rounded-3xl border border-slate-200 p-5 shadow-sm space-y-4">
                <div className="border-b border-slate-100 pb-3">
                  <h3 className="font-black text-slate-900 text-base">Capturar Producción Base / Pasta</h3>
                  <p className="text-xs text-slate-500">
                    Elige la familia del diagrama. Para <b>Crema</b> o <b>Mozzarella</b> puedes jalar directo un lote de <b>Descremado</b>.
                  </p>
                </div>

                {/* Selector visual de las 6 familias */}
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {[
                    { id: 'frios', label: 'Fríos', sub: 'Fresco, Ranchero, Adobera, Panela, Pizzero' },
                    { id: 'calientes', label: 'Calientes', sub: 'Cheddar, Asadero, Chih., Manch., Oax., Pizz., Mozz.' },
                    { id: 'descremado', label: 'Crema (Descrem.)', sub: 'Crema Natural / Bolsa' },
                    { id: 'yogurt', label: 'Yogurt', sub: 'Base reposo acidez' },
                    { id: 'jocoque', label: 'Jocoque', sub: 'Líquido / Seco' },
                    { id: 'mantequilla', label: 'Mantequilla', sub: 'Con / Sin Sal' }
                  ].map((f) => (
                    <button
                      type="button"
                      key={f.id}
                      onClick={() => {
                        setBaseFamilia(f.id);
                        if (f.id === 'descremado') {
                          setBaseRamaDescremado('crema');
                        } else if (f.id !== 'calientes') {
                          setBaseOrigenDescremado('');
                        }
                      }}
                      className={`p-2.5 rounded-xl border text-left transition-all ${
                        baseFamilia === f.id
                          ? 'bg-amber-50 border-amber-500 ring-2 ring-amber-200'
                          : 'bg-white border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      <div className="font-black text-xs text-slate-900">{f.label}</div>
                      <div className="text-[10px] text-slate-500 truncate">{f.sub}</div>
                    </button>
                  ))}
                </div>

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

                  {(baseFamilia === 'descremado' || baseFamilia === 'calientes') && (pipeline?.descremadosAbiertos || []).length > 0 ? (
                    <div>
                      <label className="block text-xs font-bold text-sky-700 mb-1">
                        Vincular Lote de Descremado {baseFamilia === 'calientes' ? '(Opcional · Mozzarella)' : '(Crema)'}
                      </label>
                      <select
                        value={baseOrigenDescremado}
                        onChange={(e) => {
                          setBaseOrigenDescremado(e.target.value);
                          const found = (pipeline?.descremadosAbiertos || []).find((d: any) => d.id === e.target.value);
                          if (found) {
                            const rama = baseFamilia === 'descremado' ? 'crema' : 'leche_descremada';
                            setBaseRamaDescremado(rama);
                            setBaseCantPadre(String(rama === 'crema' ? found.saldoCremaNaturalKg : found.saldoLecheDescremadaLts));
                          }
                        }}
                        className="w-full px-3 py-2 border border-sky-300 rounded-xl text-sm bg-sky-50/40 font-semibold"
                      >
                        <option value="">-- Sin descremado (Leche entera directa) --</option>
                        {(pipeline?.descremadosAbiertos || []).map((d: any) => (
                          <option key={d.id} value={d.id}>
                            {d.lote} ({d.rancho}) · Desc: {d.saldoLecheDescremadaLts}L | Crema: {d.saldoCremaNaturalKg}kg
                          </option>
                        ))}
                      </select>
                    </div>
                  ) : (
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
                  )}
                </div>

                {!baseOrigenDescremado && baseRanchoMode === 'otro' && (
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
                        {baseRamaDescremado === 'crema' ? 'Crema usada (kg)' : 'Leche descremada (L)'}
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        required
                        value={baseCantPadre}
                        onChange={(e) => setBaseCantPadre(e.target.value)}
                        className="w-full px-3 py-2 border border-sky-300 rounded-xl text-sm font-bold bg-white"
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
                      Base Obtenida ({baseFamilia === 'yogurt' ? 'Litros' : 'Kg'}) *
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

                {/* Insumos de formulación */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-bold text-slate-700">Insumos de Formulación (se descuentan automáticamente del inventario)</label>
                    <button
                      type="button"
                      onClick={() => setBaseInsumos([...baseInsumos, { nombre: '', cantidad: '' }])}
                      className="text-xs font-bold text-indigo-600 hover:text-indigo-800 flex items-center gap-1"
                    >
                      <Plus className="w-3.5 h-3.5" /> Agregar insumo
                    </button>
                  </div>
                  {baseInsumos.map((row, idx) => (
                    <div key={idx} className="flex gap-2 items-center">
                      <select
                        value={row.nombre}
                        onChange={(e) => {
                          const next = [...baseInsumos];
                          next[idx].nombre = e.target.value;
                          setBaseInsumos(next);
                        }}
                        className="flex-1 px-3 py-2 border border-slate-200 rounded-xl text-xs bg-white"
                      >
                        <option value="">-- Seleccionar insumo --</option>
                        {ingredientOptions.map((opt) => (
                          <option key={opt} value={opt}>
                            {opt} {costMap[opt] ? `($${costMap[opt].toFixed(2)})` : ''}
                          </option>
                        ))}
                      </select>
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
                        className="w-24 px-2.5 py-2 border border-slate-200 rounded-xl text-xs font-bold"
                      />
                      <button
                        type="button"
                        onClick={() => setBaseInsumos(baseInsumos.filter((_, i) => i !== idx))}
                        className="p-2 text-rose-500 hover:bg-rose-50 rounded-xl"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>

                {baseFamilia === 'yogurt' && (
                  <div>
                    <label className="block text-xs font-bold text-slate-600 mb-1">Punto de Acidez / Temperatura de Reposo</label>
                    <input
                      type="text"
                      value={baseAcidez}
                      onChange={(e) => setBaseAcidez(e.target.value)}
                      placeholder="Ej. pH 4.5 / 42°C · Reposo nocturno"
                      className="w-full px-3 py-2 border border-slate-200 rounded-xl text-sm"
                    />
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
                        <button
                          type="button"
                          onClick={() => jumpFromBaseToEsp(lot)}
                          className="w-full py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold flex items-center justify-center gap-1.5"
                        >
                          Separar a Especialización / Sabor <ArrowRight className="w-3.5 h-3.5" />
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

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-indigo-50/50 p-3.5 rounded-2xl border border-indigo-100">
                  <div>
                    <label className="block text-xs font-bold text-indigo-900 mb-1">
                      Cantidad asignada ({selectedEspParent?.unidad || 'kg'}) *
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
                      placeholder="Ej. Jalapeño y Habanero / Natural"
                      className="w-full px-3 py-2 border border-slate-200 rounded-xl text-sm bg-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">Peso resultante (opcional)</label>
                    <input
                      type="number"
                      step="0.01"
                      value={espKgInicial}
                      onChange={(e) => setEspKgInicial(e.target.value)}
                      placeholder="Igual a asignado"
                      className="w-full px-3 py-2 border border-slate-200 rounded-xl text-sm bg-white"
                    />
                  </div>
                </div>

                {/* Insumos / mermeladas / chiles de la especialización */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-bold text-slate-700">Mermeladas / Chiles / Adicionales de esta especialidad</label>
                    <button
                      type="button"
                      onClick={() => setEspInsumos([...espInsumos, { nombre: '', cantidad: '' }])}
                      className="text-xs font-bold text-indigo-600 hover:text-indigo-800 flex items-center gap-1"
                    >
                      <Plus className="w-3.5 h-3.5" /> Agregar adicional
                    </button>
                  </div>
                  {espInsumos.map((row, idx) => (
                    <div key={idx} className="flex gap-2 items-center">
                      <select
                        value={row.nombre}
                        onChange={(e) => {
                          const next = [...espInsumos];
                          next[idx].nombre = e.target.value;
                          setEspInsumos(next);
                        }}
                        className="flex-1 px-3 py-2 border border-slate-200 rounded-xl text-xs bg-white"
                      >
                        <option value="">-- Seleccionar adicional --</option>
                        {ingredientOptions.map((opt) => (
                          <option key={opt} value={opt}>
                            {opt} {costMap[opt] ? `($${costMap[opt].toFixed(2)})` : ''}
                          </option>
                        ))}
                      </select>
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
                        className="w-24 px-2.5 py-2 border border-slate-200 rounded-xl text-xs font-bold"
                      />
                      <button
                        type="button"
                        onClick={() => setEspInsumos(espInsumos.filter((_, i) => i !== idx))}
                        className="p-2 text-rose-500 hover:bg-rose-50 rounded-xl"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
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

                  {/* Adicionales requeridos por SKUs con sabor */}
                  {activeAdicionalesNames.length > 0 && (
                    <div className="p-3.5 bg-amber-50 border border-amber-200 rounded-2xl space-y-2">
                      <div className="text-xs font-bold text-amber-900">Adicionales de Empaque (prorrateo automático por kg):</div>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        {activeAdicionalesNames.map((adName) => (
                          <div key={adName}>
                            <label className="block text-[11px] font-bold text-amber-800 mb-1">
                              {adName} (kg)
                            </label>
                            <input
                              type="number"
                              step="0.01"
                              value={empAdicionalesKg[adName] || ''}
                              onChange={(e) => setEmpAdicionalesKg({ ...empAdicionalesKg, [adName]: e.target.value })}
                              placeholder="0.00"
                              className="w-full px-2.5 py-1.5 border border-amber-300 rounded-xl text-xs font-bold bg-white"
                            />
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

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
      {/* TAB 2: TRAZABILIDAD E HISTORIAL COMPLETO */}
      {/* ================================================================ */}
      {mainTab === 'trazabilidad' && (
        <div className="space-y-4">
          <div className="bg-white rounded-3xl border border-slate-200 p-5 shadow-sm space-y-3">
            <h3 className="font-black text-slate-900 text-base">Buscador de Trazabilidad Completa (Origen ↔ Producto Final)</h3>
            <div className="flex gap-2">
              <input
                type="text"
                value={traceQuery}
                onChange={(e) => setTraceQuery(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && handleSearchTrace()}
                placeholder="Buscar por código de lote (DESC, BFRIO, EMOZZ, EMP...), Rancho, Queso o Sabor..."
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
                        🌱 Origen: {tree.rootLot?.lote} ({tree.rootLot?.rancho} · {tree.rootLot?.fecha})
                      </span>
                      <span className="text-xs font-bold text-slate-500">
                        {tree.bases.length} Base · {tree.especializaciones.length} Especialización · {tree.empaques.length} Empaque(s)
                      </span>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-2 text-xs">
                      <div className="bg-white p-3 rounded-xl border border-slate-200">
                        <div className="text-[10px] font-bold uppercase text-amber-600 mb-1">Base / Pasta</div>
                        {tree.bases.map((b: any) => (
                          <div key={b.id} className="py-1 border-b border-slate-100 last:border-0">
                            <b className="font-mono">{b.lote}</b> · {b.familiaNombre} ({b.cantidadInicial} {b.unidad})
                          </div>
                        ))}
                      </div>
                      <div className="bg-white p-3 rounded-xl border border-slate-200">
                        <div className="text-[10px] font-bold uppercase text-indigo-600 mb-1">Especialización / Desuerado</div>
                        {tree.especializaciones.map((e: any) => (
                          <div key={e.id} className="py-1 border-b border-slate-100 last:border-0">
                            <b className="font-mono">{e.lote}</b> · {e.subtipoNombre} {e.saborVariante} ({e.cantidadInicial} {e.unidad})
                          </div>
                        ))}
                      </div>
                      <div className="bg-white p-3 rounded-xl border border-slate-200">
                        <div className="text-[10px] font-bold uppercase text-emerald-600 mb-1">Empaques + Odoo WH/Stock</div>
                        {tree.empaques.map((emp: any) => (
                          <div key={emp.id} className="py-1 border-b border-slate-100 last:border-0 space-y-1">
                            <div className="flex items-center justify-between">
                              <b className="font-mono">{emp.lote}</b>
                              <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${emp.odooSynced ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}`}>
                                {emp.odooSynced ? 'Odoo OK' : 'Pendiente'}
                              </span>
                            </div>
                            {(emp.itemsEmpaque || []).map((it: any, ii: number) => (
                              <div key={ii} className="text-[11px] text-slate-600">
                                • {it.piezas} pz {it.producto} (${Number(it.costoPieza || 0).toFixed(2)}/pz)
                              </div>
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

      {/* Modal: Actualizar Peso Post-Desuerado (1–3 días) */}
      {desueradoModalLot && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <h4 className="font-black text-slate-900">Peso Real Post-Desuerado</h4>
              <button onClick={() => setDesueradoModalLot(null)} className="p-1 text-slate-400 hover:text-slate-700">
                <X className="w-5 h-5" />
              </button>
            </div>
            <p className="text-xs text-slate-600">
              Lote <b className="font-mono">{desueradoModalLot.lote}</b> ({desueradoModalLot.subtipoNombre}). Peso anterior: <b>{desueradoModalLot.cantidadInicial} {desueradoModalLot.unidad}</b>. Al actualizar, el costo/kg se recalcula automáticamente al peso real antes de empacar.
            </p>
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">Peso Real Actual ({desueradoModalLot.unidad})</label>
              <input
                type="number"
                step="0.01"
                value={desueradoNewKg}
                onChange={(e) => setDesueradoNewKg(e.target.value)}
                className="w-full px-3 py-2.5 border border-indigo-300 rounded-xl text-sm font-black"
              />
            </div>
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
                disabled={saving}
                className="flex-1 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold"
              >
                {saving ? 'Guardando...' : 'Actualizar Peso'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
