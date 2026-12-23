import React, { useEffect, useMemo, useState } from 'react';
import { apiFetch } from '../lib/api';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ClipboardList,
  CloudDownload,
  Edit3,
  History,
  LifeBuoy,
  Lock,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Sparkles,
  Trash2,
  Wrench,
  X
} from 'lucide-react';

interface CostingAlert {
  severity: 'error' | 'warning' | 'info';
  code: string;
  message: string;
}

interface InsumoRow {
  nombre: string;
  cantidad: number;
  costoUnitario: number;
  costoTotal: number;
  loteOrigen?: string;
  origen?: string;
}

interface PackItemRow {
  producto: string;
  display?: string;
  peso: number;
  piezas: number;
  kg: number;
  costoBase: number;
  costoAdicional: number;
  costoEmpaque: number;
  costoEtiqueta: number;
  costoTotal: number;
  costoPieza: number;
  aprovechamientoLinea: number;
}

interface CostingCorrectionAuditEntry {
  id: string;
  fechaCorreccion: string;
  usuario: string;
  source: 'pipeline' | 'legacy_production' | 'legacy_packaging';
  lotId: string;
  lote: string;
  fase: string;
  motivo: string;
  cantidadAnterior: number;
  cantidadNueva: number;
  costoTotalAnterior: number;
  costoTotalNuevo: number;
  costoUnitarioAnterior: number;
  costoUnitarioNuevo: number;
  hijosRecalculados: { lotId: string; lote: string; fase: string; costoUnitarioAnterior: number; costoUnitarioNuevo: number }[];
  odooCostosActualizados?: { producto: string; costoAnterior: number; costoNuevo: number; status: string }[];
  reabierto?: boolean;
  sheetsUpdated?: boolean;
}

interface CostingRecordSummary {
  id: string;
  lote: string;
  source: 'pipeline' | 'legacy_production' | 'legacy_packaging';
  fase: string;
  estatus?: string;
  familiaNombre: string;
  subtipoNombre?: string;
  saborVariante?: string;
  categoria: string;
  fecha: string;
  rancho?: string;
  operador?: string;
  unidad: 'kg' | 'lt';
  cantidadInicial: number;
  saldoDisponible?: number;
  kgAntesDesuerado?: number;
  kgPostDesuerado?: number;
  merma?: number;
  fechaDesuerado?: string;
  lecheEnteraLitros?: number;
  lecheDescremadaLitros?: number;
  cremaNaturalKg?: number;
  costoTotal: number;
  costoUnitario: number;
  ajusteCrema: number;
  parentLotId?: string;
  parentLote?: string;
  parentCostoUnitario?: number;
  registrosInsumos: InsumoRow[];
  itemsEmpaque?: PackItemRow[];
  adicionalesKg?: Record<string, number>;
  odooSynced?: boolean;
  childrenCount: number;
  childrenPreview: { id: string; lote: string; fase: string; costoUnitario: number; odooSynced?: boolean }[];
  alerts: CostingAlert[];
  correctionsCount: number;
  lastCorrection?: CostingCorrectionAuditEntry;
}

interface MasterIngredient {
  name: string;
  unitCost: number;
  provider?: string;
}

interface CostingCorrectionTabProps {
  user?: { username?: string; email?: string; role?: string } | null;
  role?: string;
  canEdit?: boolean;
  openLotQuery?: string | null;
  onOpenLotHandled?: () => void;
  modalOnly?: boolean;
  onSaved?: () => void;
}

const QUICK_REASONS = [
  'Precio de leche actualizado (rescate y recálculo)',
  'Costo de ingrediente desactualizado',
  'Falta de captura de ingrediente o cantidad',
  'Error de gramaje (capturado en gramos en vez de kg)',
  'Cantidad obtenida (kg/lt) mal capturada',
  'Ajuste de costo de empaque / etiqueta'
];

const QUICK_ADD_INGREDIENTS = [
  'Leche entera',
  'Cloruro de Calcio',
  'Cuajo',
  'Sal Refinada',
  'Leche en Polvo',
  'Crema natural',
  'Sorbato',
  'Natamicina'
];

const FASE_LABELS: Record<string, { label: string; color: string }> = {
  recepcion_leche: { label: 'Termo / Leche', color: 'bg-teal-100 text-teal-800' },
  descremado: { label: 'Descremado', color: 'bg-cyan-100 text-cyan-800' },
  base: { label: 'Base / Pasta', color: 'bg-amber-100 text-amber-800' },
  especializacion: { label: 'Especialización', color: 'bg-indigo-100 text-indigo-800' },
  empaque: { label: 'Empaque', color: 'bg-emerald-100 text-emerald-800' },
  produccion_directa: { label: 'Producción Directa', color: 'bg-violet-100 text-violet-800' },
  empaque_directo: { label: 'Empaque Directo', color: 'bg-sky-100 text-sky-800' }
};

function normStr(s: string): string {
  return (s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function fmtMoney(n: number): string {
  return `$${(Number(n) || 0).toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export default function CostingCorrectionTab({
  user,
  role,
  canEdit = true,
  openLotQuery,
  onOpenLotHandled,
  modalOnly = false,
  onSaved
}: CostingCorrectionTabProps) {
  const effectiveRole = role || user?.role || '';
  const buildAuthHeaders = (json = false): Record<string, string> => {
    const h: Record<string, string> = {};
    if (json) h['Content-Type'] = 'application/json';
    if (user?.username) h['X-Username'] = user.username;
    else if (user?.email) h['X-Username'] = user.email;
    if (effectiveRole) h['X-User-Role'] = effectiveRole;
    return h;
  };
  const [records, setRecords] = useState<CostingRecordSummary[]>([]);
  const [masterIngredients, setMasterIngredients] = useState<MasterIngredient[]>([]);
  const [auditLog, setAuditLog] = useState<CostingCorrectionAuditEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [syncingSheets, setSyncingSheets] = useState(false);
  const [rescuingLotId, setRescuingLotId] = useState<string | null>(null);
  const [rescueInput, setRescueInput] = useState('');
  const [viewMode, setViewMode] = useState<'lotes' | 'bitacora'>('lotes');

  // Filters
  const [search, setSearch] = useState('');
  const [onlyAlerts, setOnlyAlerts] = useState(false);
  const [phaseFilter, setPhaseFilter] = useState<string>('all');

  // Editor modal state
  const [editing, setEditing] = useState<CostingRecordSummary | null>(null);
  const [editQty, setEditQty] = useState<string>('');
  const [editKgAntesDesuerado, setEditKgAntesDesuerado] = useState<string>('');
  const [editMermaDesuerado, setEditMermaDesuerado] = useState<string>('0');
  const [packMermaKg, setPackMermaKg] = useState<string>('');
  const [editSaldoDisp, setEditSaldoDisp] = useState<string>('');
  const [reopenLot, setReopenLot] = useState<boolean>(false);
  const [editDescLts, setEditDescLts] = useState<string>('');
  const [editCremaKg, setEditCremaKg] = useState<string>('');
  const [editAjusteCrema, setEditAjusteCrema] = useState<string>('');
  const [editInsumos, setEditInsumos] = useState<
    { nombre: string; cantidad: string; costoUnitario: string; loteOrigen: string; origen: string }[]
  >([]);
  const [editPackItems, setEditPackItems] = useState<
    {
      producto: string;
      display: string;
      peso: string;
      piezas: string;
      costoBase: string;
      costoAdicional: string;
      costoEmpaque: string;
      costoEtiqueta: string;
    }[]
  >([]);
  const [motivo, setMotivo] = useState('');
  const [cascadeChildren, setCascadeChildren] = useState(true);
  const [updateOdooCost, setUpdateOdooCost] = useState(false);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const masterCostEntries = useMemo(
    () =>
      masterIngredients.map((i) => ({
        raw: i.name,
        norm: normStr(i.name),
        val: Number(i.unitCost) || 0
      })),
    [masterIngredients]
  );

  const lookupMasterCost = (name: string): number | null => {
    const target = normStr(name);
    if (!target) return null;

    const exact = masterCostEntries.find((e) => e.norm === target && e.val > 0);
    if (exact) return exact.val;

    const stripped = normStr(name.replace(/\([^)]*\)/g, ''));
    if (stripped && stripped !== target) {
      const byStripped = masterCostEntries.find((e) => e.norm === stripped && e.val > 0);
      if (byStripped) return byStripped.val;
    }

    if (
      target === 'leche cruda recibida' ||
      target.startsWith('leche entera') ||
      target === 'leche cruda' ||
      target === 'leche pipa'
    ) {
      const milk =
        masterCostEntries.find((e) => e.norm === 'leche entera' && e.val > 0) ||
        masterCostEntries.find((e) => e.norm === 'leche pipa' && e.val > 0);
      if (milk) return milk.val;
    }

    if (target.startsWith('crema natural')) {
      const crema =
        masterCostEntries.find((e) => e.norm === 'crema natural' && e.val > 0) ||
        masterCostEntries.find((e) => e.norm === 'crema natural compra' && e.val > 0);
      if (crema) return crema.val;
    }

    return null;
  };

  const loadData = async (): Promise<CostingRecordSummary[]> => {
    setLoading(true);
    try {
      const headers = buildAuthHeaders(false);
      const requests: Promise<Response>[] = [
        apiFetch('/api/production/costing-corrections/list', { headers })
      ];
      if (canEdit) {
        requests.push(apiFetch('/api/production/costing-corrections/audit', { headers }));
      }
      const [listRes, auditRes] = await Promise.all(requests);
      let nextRecords: CostingRecordSummary[] = [];
      if (listRes && listRes.ok) {
        const data = await listRes.json();
        nextRecords = Array.isArray(data.records) ? data.records : [];
        setRecords(nextRecords);
        setMasterIngredients(Array.isArray(data.masterIngredients) ? data.masterIngredients : []);
      }
      if (auditRes && auditRes.ok) {
        const aData = await auditRes.json();
        setAuditLog(Array.isArray(aData) ? aData : []);
      }
      return nextRecords;
    } catch (err) {
      console.error('Error cargando lotes para recosteo:', err);
      return [];
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, [canEdit]);

  // Permitir abrir directamente el modal de recosteo desde un lote externo (Trazabilidad, Empaques o KPIs)
  useEffect(() => {
    const q = (openLotQuery || '').trim();
    if (!q || !canEdit) return;
    const findAndOpen = async () => {
      const list = records.length > 0 ? records : await loadData();
      const qNorm = normStr(q);
      const match =
        list.find((r) => r.id === q || normStr(r.lote) === qNorm) ||
        list.find((r) => normStr(r.lote).includes(qNorm));
      if (match) {
        openEditor(match);
      } else {
        setFeedback({
          type: 'error',
          text: `No se encontró el lote "${q}" en los lotes capturados editables.`
        });
      }
      onOpenLotHandled?.();
    };
    findAndOpen();
  }, [openLotQuery, canEdit]);

  const handleSyncFromSheets = async () => {
    setSyncingSheets(true);
    setFeedback(null);
    try {
      const res = await apiFetch('/api/production/costing-corrections/sync-sheets', {
        method: 'POST',
        headers: buildAuthHeaders(true)
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ type: 'error', text: data.message || data.error || 'Error sincronizando con Google Sheets.' });
      } else {
        setFeedback({ type: 'success', text: data.message });
        await loadData();
        onSaved?.();
      }
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Error de conexión con Google Sheets.' });
    } finally {
      setSyncingSheets(false);
    }
  };

  const handleQuickRescueRecalculate = async (lotQuery: string, source?: CostingRecordSummary['source']) => {
    const q = (lotQuery || '').trim();
    if (!q) {
      setFeedback({ type: 'error', text: 'Escribe o selecciona el código del lote que deseas rescatar y recalcular.' });
      return;
    }
    setRescuingLotId(q);
    setFeedback(null);
    try {
      const res = await apiFetch('/api/production/costing-corrections/rescue-recalculate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          lotQuery: q,
          source,
          usuario: user?.username || user?.email || user?.role || 'Gerencia / Admin',
          motivo: 'Rescate y recálculo con precios vigentes de Google Sheets / Catálogo de Costos',
          syncFromSheetsFirst: true,
          cascadeChildren: true
        })
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setFeedback({ type: 'error', text: data.message || data.error || 'No se pudo rescatar y recalcular el lote.' });
      } else {
        setFeedback({ type: 'success', text: data.message });
        setRescueInput('');
        await loadData();
        onSaved?.();
      }
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Error de conexión al rescatar el lote.' });
    } finally {
      setRescuingLotId(null);
    }
  };

  const handleRescueAndOpenManualEditor = async () => {
    const q = rescueInput.trim();
    if (!q) {
      setFeedback({ type: 'error', text: 'Escribe el código del lote que deseas rescatar para editar.' });
      return;
    }
    setSyncingSheets(true);
    setFeedback(null);
    try {
      await apiFetch('/api/production/costing-corrections/sync-sheets', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' }
      }).catch(() => {});
      const freshList = await loadData();
      const qNorm = normStr(q);
      const match =
        freshList.find((r) => normStr(r.lote) === qNorm || r.id === q) ||
        freshList.find((r) => normStr(r.lote).includes(qNorm) || normStr(r.categoria).includes(qNorm));
      if (!match) {
        setFeedback({ type: 'error', text: `No se encontró ningún lote coincidente con "${q}" (revisado en local y Google Sheets).` });
      } else {
        openEditor(match);
      }
    } finally {
      setSyncingSheets(false);
    }
  };

  const openEditor = (rec: CostingRecordSummary) => {
    setFeedback(null);
    setEditing(rec);
    const kgFinalInit = rec.cantidadInicial ?? 0;
    const kgAntesInit =
      rec.kgAntesDesuerado && rec.kgAntesDesuerado > 0
        ? rec.kgAntesDesuerado
        : kgFinalInit;
    const mermaInit =
      rec.merma !== undefined && rec.merma >= 0
        ? rec.merma
        : Math.max(0, Number((kgAntesInit - kgFinalInit).toFixed(3)));
    setEditQty(String(kgFinalInit));
    setEditKgAntesDesuerado(String(kgAntesInit));
    setEditMermaDesuerado(String(mermaInit));
    setPackMermaKg('');
    setEditSaldoDisp(String(rec.saldoDisponible ?? rec.cantidadInicial ?? 0));
    setReopenLot(false);
    setEditDescLts(String(rec.lecheDescremadaLitros ?? 0));
    setEditCremaKg(String(rec.cremaNaturalKg ?? 0));
    setEditAjusteCrema(String(rec.ajusteCrema ?? 0));
    setEditInsumos(
      (rec.registrosInsumos || []).map((ins) => ({
        nombre: ins.nombre || '',
        cantidad: String(ins.cantidad ?? 0),
        costoUnitario: String(ins.costoUnitario ?? 0),
        loteOrigen: ins.loteOrigen || '',
        origen: ins.origen || ''
      }))
    );
    setEditPackItems(
      (rec.itemsEmpaque || []).map((it) => ({
        producto: it.producto || '',
        display: it.display || it.producto || '',
        peso: String(it.peso ?? 0),
        piezas: String(it.piezas ?? 0),
        costoBase: String(Number(it.costoBase || 0).toFixed(4)),
        costoAdicional: String(Number(it.costoAdicional || 0).toFixed(4)),
        costoEmpaque: String(Number(it.costoEmpaque || 0).toFixed(4)),
        costoEtiqueta: String(Number(it.costoEtiqueta || 0).toFixed(4))
      }))
    );
    setMotivo('');
    setCascadeChildren(true);
    setUpdateOdooCost(false);
  };

  const isPackMode = editing && (editing.fase === 'empaque' || editing.fase === 'empaque_directo');

  const livePreview = useMemo(() => {
    if (!editing) return null;

    if (isPackMode) {
      let kgTot = 0;
      let costTot = 0;
      editPackItems.forEach((it) => {
        const peso = parseFloat(it.peso) || 0;
        const piezas = parseFloat(it.piezas) || 0;
        kgTot += peso * piezas;
        costTot +=
          (parseFloat(it.costoBase) || 0) +
          (parseFloat(it.costoAdicional) || 0) +
          (parseFloat(it.costoEmpaque) || 0) +
          (parseFloat(it.costoEtiqueta) || 0);
      });
      const unitCost = kgTot > 0 ? costTot / kgTot : 0;
      return {
        qty: kgTot,
        costoTotal: costTot,
        costoUnitario: unitCost
      };
    }

    const qty = parseFloat(editQty) || 0;
    const ajuste = Math.max(0, parseFloat(editAjusteCrema) || 0);
    const sumInsumos = editInsumos.reduce((acc, row) => {
      const c = parseFloat(row.cantidad) || 0;
      const u = parseFloat(row.costoUnitario) || 0;
      return acc + c * u;
    }, 0);

    if (editing.fase === 'descremado') {
      const descLts = parseFloat(editDescLts) || 0;
      const neto = Math.max(0, sumInsumos - ajuste);
      return {
        qty,
        costoTotal: sumInsumos,
        costoUnitario: descLts > 0 ? neto / descLts : 0
      };
    }

    if (editing.fase === 'especializacion') {
      const kgAntes =
        parseFloat(editKgAntesDesuerado) ||
        editing.kgAntesDesuerado ||
        editing.cantidadInicial ||
        qty ||
        0;
      const baseHeredado = (editing.parentCostoUnitario || 0) * kgAntes;
      const tot = baseHeredado + sumInsumos;
      return {
        qty,
        costoTotal: tot,
        costoUnitario: qty > 0 ? tot / qty : 0
      };
    }

    if (editing.source === 'legacy_production') {
      const tot = Math.max(0, sumInsumos - ajuste);
      return {
        qty,
        costoTotal: tot,
        costoUnitario: qty > 0 ? tot / qty : 0
      };
    }

    return {
      qty,
      costoTotal: sumInsumos,
      costoUnitario: qty > 0 ? sumInsumos / qty : 0
    };
  }, [editing, isPackMode, editQty, editKgAntesDesuerado, editDescLts, editAjusteCrema, editInsumos, editPackItems]);

  const supportsDesuerado = Boolean(
    editing &&
      !isPackMode &&
      (editing.fase === 'base' || editing.fase === 'especializacion' || editing.source === 'legacy_production')
  );

  const handleChangeKgAntesDesuerado = (val: string) => {
    setEditKgAntesDesuerado(val);
    const antes = parseFloat(val);
    const merma = Math.max(0, parseFloat(editMermaDesuerado) || 0);
    if (!Number.isNaN(antes) && antes > 0) {
      const nextFinal = Math.max(0, Number((antes - merma).toFixed(3)));
      setEditQty(String(nextFinal));
    }
  };

  const handleChangeMermaDesuerado = (val: string) => {
    setEditMermaDesuerado(val);
    const antes = parseFloat(editKgAntesDesuerado) || editing?.kgAntesDesuerado || editing?.cantidadInicial || 0;
    const merma = Math.max(0, parseFloat(val) || 0);
    if (antes > 0) {
      const nextFinal = Math.max(0, Number((antes - merma).toFixed(3)));
      setEditQty(String(nextFinal));
    }
    if (!motivo.trim() && merma > 0) {
      setMotivo(`Ajuste por desuerización (${merma} ${editing?.unidad || 'kg'} de merma)`);
    }
  };

  const handleChangeFinalQty = (val: string) => {
    setEditQty(val);
    if (!supportsDesuerado) return;
    const finalNum = parseFloat(val);
    const antes = parseFloat(editKgAntesDesuerado) || 0;
    if (!Number.isNaN(finalNum) && finalNum >= 0) {
      if (antes > 0 && finalNum <= antes) {
        setEditMermaDesuerado(String(Number((antes - finalNum).toFixed(3))));
      } else if (finalNum > antes) {
        setEditKgAntesDesuerado(String(finalNum));
        setEditMermaDesuerado('0');
      }
    }
  };

  const handleApplyPackDesuerizacion = () => {
    const mermaKg = parseFloat(packMermaKg) || 0;
    if (mermaKg <= 0) return;
    const kgEmpTot = editPackItems.reduce(
      (s, it) => s + (parseFloat(it.peso) || 0) * (parseFloat(it.piezas) || 0),
      0
    );
    if (kgEmpTot <= 0) return;
    const currentBaseTot = editPackItems.reduce((s, it) => s + (parseFloat(it.costoBase) || 0), 0);
    const refUnitBase =
      editing?.parentCostoUnitario && editing.parentCostoUnitario > 0
        ? editing.parentCostoUnitario
        : currentBaseTot / kgEmpTot;
    if (refUnitBase <= 0) return;

    // El costo total de la pasta (kg empacados + kg perdidos por desuerado) se absorbe proporcionalmente en los kg empacados
    const effectiveUnitBase = (refUnitBase * (kgEmpTot + mermaKg)) / kgEmpTot;
    setEditPackItems((prev) =>
      prev.map((it) => {
        const kg = (parseFloat(it.peso) || 0) * (parseFloat(it.piezas) || 0);
        return {
          ...it,
          costoBase: (kg * effectiveUnitBase).toFixed(4)
        };
      })
    );
    if (!motivo.trim()) {
      setMotivo(`Ajuste de costo de empacado por desuerización (${mermaKg} kg de merma)`);
    }
  };

  const handleSyncCatalogPrices = () => {
    let updatedCount = 0;
    const next = editInsumos.map((row) => {
      const catPrice = lookupMasterCost(row.nombre);
      if (catPrice !== null && catPrice > 0) {
        if (Math.abs((parseFloat(row.costoUnitario) || 0) - catPrice) > 0.0001) {
          updatedCount++;
        }
        return { ...row, costoUnitario: String(catPrice) };
      }
      return row;
    });
    setEditInsumos(next);
    if (!motivo.trim() && updatedCount > 0) {
      setMotivo('Sincronización de costos de ingredientes con el Catálogo Maestro vigente');
    }
  };

  const handleQuickAddIngredient = (ingName: string) => {
    const catPrice = lookupMasterCost(ingName) ?? 0;
    setEditInsumos((prev) => [
      ...prev,
      {
        nombre: ingName,
        cantidad: '',
        costoUnitario: String(catPrice),
        loteOrigen: '',
        origen: ''
      }
    ]);
    if (!motivo.trim()) {
      setMotivo(`Captura de ingrediente faltante (${ingName})`);
    }
  };

  const handleRecalcPackBaseFromParent = () => {
    if (!editing || !editing.parentCostoUnitario) return;
    const pCost = editing.parentCostoUnitario;
    setEditPackItems((prev) =>
      prev.map((it) => {
        const kg = (parseFloat(it.peso) || 0) * (parseFloat(it.piezas) || 0);
        return { ...it, costoBase: (kg * pCost).toFixed(4) };
      })
    );
  };

  const handleSaveCorrection = async () => {
    if (!editing) return;
    if (!motivo.trim()) {
      setFeedback({ type: 'error', text: 'Indica el motivo de la corrección antes de guardar.' });
      return;
    }

    setSaving(true);
    setFeedback(null);
    try {
      const body: any = {
        source: editing.source,
        lotId: editing.id,
        motivo: motivo.trim(),
        usuario: user?.username || user?.email || user?.role || 'Gerencia / Admin',
        cascadeChildren,
        updateOdooCost
      };

      if (isPackMode) {
        body.itemsEmpaque = editPackItems.map((it) => ({
          producto: it.producto,
          display: it.display || it.producto,
          peso: parseFloat(it.peso) || 0,
          piezas: parseFloat(it.piezas) || 0,
          costoBase: parseFloat(it.costoBase) || 0,
          costoAdicional: parseFloat(it.costoAdicional) || 0,
          costoEmpaque: parseFloat(it.costoEmpaque) || 0,
          costoEtiqueta: parseFloat(it.costoEtiqueta) || 0
        }));
      } else {
        body.cantidadInicial = parseFloat(editQty) || 0;
        body.ajusteCrema = parseFloat(editAjusteCrema) || 0;
        if (supportsDesuerado) {
          const antesNum = parseFloat(editKgAntesDesuerado);
          const mermaNum = parseFloat(editMermaDesuerado);
          if (!Number.isNaN(antesNum) && antesNum > 0) {
            body.kgAntesDesuerado = antesNum;
          }
          if (!Number.isNaN(mermaNum) && mermaNum >= 0) {
            body.mermaDesuerado = mermaNum;
          }
        }
        if (editing.source === 'pipeline' && reopenLot) {
          body.reopenLot = true;
          const sNum = parseFloat(editSaldoDisp);
          if (!Number.isNaN(sNum) && sNum >= 0) {
            body.saldoDisponible = sNum;
          }
        }
        if (editing.fase === 'descremado') {
          body.lecheDescremadaLitros = parseFloat(editDescLts) || 0;
          body.cremaNaturalKg = parseFloat(editCremaKg) || 0;
        }
        body.registrosInsumos = editInsumos
          .filter((r) => r.nombre.trim().length > 0 && (parseFloat(r.cantidad) || 0) > 0)
          .map((r) => ({
            nombre: r.nombre.trim(),
            cantidad: parseFloat(r.cantidad) || 0,
            costoUnitario: parseFloat(r.costoUnitario) || 0,
            loteOrigen: r.loteOrigen.trim() || undefined,
            origen: r.origen.trim() || undefined
          }));
      }

      const res = await apiFetch('/api/production/costing-corrections/apply', {
        method: 'POST',
        headers: buildAuthHeaders(true),
        body: JSON.stringify(body)
      });
      const data = await res.json();

      if (!res.ok || !data.success) {
        setFeedback({ type: 'error', text: data.message || data.error || 'No se pudo guardar la corrección.' });
      } else {
        setFeedback({ type: 'success', text: data.message });
        setEditing(null);
        await loadData();
        onSaved?.();
      }
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Error de conexión al guardar la corrección.' });
    } finally {
      setSaving(false);
    }
  };

  const alertRecordsCount = useMemo(
    () => records.filter((r) => r.alerts.some((a) => a.severity === 'error' || a.severity === 'warning')).length,
    [records]
  );

  const filteredRecords = useMemo(() => {
    const q = search.trim().toLowerCase();
    return records.filter((r) => {
      if (onlyAlerts && !r.alerts.some((a) => a.severity === 'error' || a.severity === 'warning')) {
        return false;
      }
      if (phaseFilter !== 'all' && r.fase !== phaseFilter) {
        return false;
      }
      if (!q) return true;
      return (
        r.lote.toLowerCase().includes(q) ||
        (r.categoria || '').toLowerCase().includes(q) ||
        (r.familiaNombre || '').toLowerCase().includes(q) ||
        (r.subtipoNombre || '').toLowerCase().includes(q) ||
        (r.fecha || '').includes(q) ||
        (r.registrosInsumos || []).some((ins) => (ins.nombre || '').toLowerCase().includes(q)) ||
        (r.itemsEmpaque || []).some((it) => (it.producto || '').toLowerCase().includes(q))
      );
    });
  }, [records, search, onlyAlerts, phaseFilter]);

  const hasOdooImpact = useMemo(() => {
    if (!editing) return false;
    if (editing.odooSynced) return true;
    return cascadeChildren && editing.childrenPreview.some((c) => c.odooSynced);
  }, [editing, cascadeChildren]);

  return (
    <div className={modalOnly ? '' : 'space-y-4'}>
      {!modalOnly && (
      <div className="bg-white rounded-3xl border border-slate-200 p-5 shadow-sm space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="bg-amber-100 text-amber-700 p-2.5 rounded-2xl shrink-0">
              <Wrench className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="font-black text-slate-900 text-base">
                  Lotes Capturados de Producción y Recosteo
                </h3>
                {canEdit && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-900 text-amber-300 text-[10px] font-bold">
                    <Lock className="w-3 h-3" /> Recosteo: Solo Gerencia / Admin
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                {canEdit
                  ? 'Haz clic en Recostear en cualquier lote capturado para ver y ajustar los costos por insumo que usó ese lote. El cambio aplica únicamente a ese lote y sus lotes hijos (no altera el catálogo global ni otros lotes).'
                  : 'Consulta de lotes capturados de producción, costos unitarios y trazabilidad de hijos.'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {canEdit && (
              <button
                type="button"
                onClick={handleSyncFromSheets}
                disabled={syncingSheets}
                className="px-3 py-2 bg-emerald-50 hover:bg-emerald-100 disabled:opacity-60 text-emerald-800 border border-emerald-200 rounded-xl text-xs font-bold flex items-center gap-1.5"
                title="Sincroniza lotes faltantes desde Trazabilidad_Lotes en Google Sheets"
              >
                <CloudDownload className={`w-3.5 h-3.5 ${syncingSheets ? 'animate-bounce' : ''}`} />
                {syncingSheets ? 'Sincronizando...' : 'Traer Lotes de Sheets'}
              </button>
            )}

            <div className="flex bg-slate-100 p-1 rounded-xl text-xs font-bold">
              <button
                onClick={() => setViewMode('lotes')}
                className={`px-3 py-1.5 rounded-lg flex items-center gap-1.5 transition-all ${
                  viewMode === 'lotes' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                }`}
              >
                <ClipboardList className="w-3.5 h-3.5" /> Lotes ({records.length})
              </button>
              {canEdit && (
                <button
                  onClick={() => setViewMode('bitacora')}
                  className={`px-3 py-1.5 rounded-lg flex items-center gap-1.5 transition-all ${
                    viewMode === 'bitacora' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                  }`}
                >
                  <History className="w-3.5 h-3.5" /> Bitácora ({auditLog.length})
                </button>
              )}
            </div>

            <button
              onClick={() => loadData()}
              disabled={loading}
              className="px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold flex items-center gap-1.5"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Recargar
            </button>
          </div>
        </div>

        {/* Resumen rápido */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200">
            <div className="text-[11px] font-bold uppercase text-slate-500">Lotes Capturados</div>
            <div className="text-2xl font-black text-slate-900 mt-0.5">{records.length}</div>
            <div className="text-[11px] text-slate-500">Termo, descremado, bases, especializaciones y empaques</div>
          </div>

          <button
            type="button"
            onClick={() => {
              setViewMode('lotes');
              setOnlyAlerts((v) => !v);
            }}
            className={`p-3.5 rounded-2xl border text-left transition-all ${
              alertRecordsCount > 0
                ? 'bg-rose-50 border-rose-200 hover:bg-rose-100/70'
                : 'bg-emerald-50 border-emerald-200'
            }`}
          >
            <div className="text-[11px] font-bold uppercase text-rose-700 flex items-center justify-between">
              <span>Lotes con Revisión Sugerida</span>
              {onlyAlerts && <span className="text-[10px] bg-rose-600 text-white px-2 py-0.5 rounded-full">Filtro activo</span>}
            </div>
            <div className={`text-2xl font-black mt-0.5 ${alertRecordsCount > 0 ? 'text-rose-700' : 'text-emerald-700'}`}>
              {alertRecordsCount}
            </div>
            <div className="text-[11px] text-slate-600">
              Insumos en $0, precio distinto al catálogo o gramaje atípico
            </div>
          </button>

          <div className="p-3.5 rounded-2xl bg-indigo-50 border border-indigo-200">
            <div className="text-[11px] font-bold uppercase text-indigo-700">Recosteos Auditados</div>
            <div className="text-2xl font-black text-indigo-900 mt-0.5">{auditLog.length}</div>
            <div className="text-[11px] text-indigo-700/80">
              {auditLog[0]
                ? `Último: ${auditLog[0].lote} (${auditLog[0].fechaCorreccion.slice(0, 10)})`
                : 'Sin recosteos registrados aún'}
            </div>
          </div>
        </div>

        {/* Feedback */}
        {feedback && (
          <div
            className={`p-3.5 rounded-2xl border text-xs sm:text-sm font-bold flex items-center justify-between gap-2 ${
              feedback.type === 'success'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-rose-50 border-rose-200 text-rose-800'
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

        {/* VISTA 1: LISTADO DE LOTES */}
        {viewMode === 'lotes' && (
          <div className="space-y-3">
            <div className="flex flex-col sm:flex-row gap-2">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Buscar por lote, queso (ej. Adobera), fecha o ingrediente (ej. Leche entera)..."
                  className="w-full pl-9 pr-3 py-2 border border-slate-300 rounded-xl text-xs"
                />
              </div>

              <select
                value={phaseFilter}
                onChange={(e) => setPhaseFilter(e.target.value)}
                className="px-3 py-2 border border-slate-300 rounded-xl text-xs font-semibold bg-white"
              >
                <option value="all">Todas las fases</option>
                <option value="recepcion_leche">Termo / Leche</option>
                <option value="descremado">Descremado</option>
                <option value="base">Base / Pasta</option>
                <option value="especializacion">Especialización</option>
                <option value="empaque">Empaque</option>
                <option value="produccion_directa">Producción Directa</option>
                <option value="empaque_directo">Empaque Directo</option>
              </select>

              <button
                type="button"
                onClick={() => setOnlyAlerts((v) => !v)}
                className={`px-3 py-2 rounded-xl text-xs font-bold border flex items-center gap-1.5 transition-all ${
                  onlyAlerts
                    ? 'bg-rose-600 text-white border-rose-600'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                }`}
              >
                <AlertTriangle className="w-3.5 h-3.5" />
                Solo con alerta ({alertRecordsCount})
              </button>
            </div>

            {loading ? (
              <div className="py-12 text-center text-xs text-slate-400">Cargando lotes y analizando costeos...</div>
            ) : filteredRecords.length === 0 ? (
              <div className="py-10 text-center text-xs text-slate-400 border border-dashed border-slate-200 rounded-2xl">
                No se encontraron lotes con los filtros actuales. Si el lote fue recién capturado en otro dispositivo, haz clic en <b>Traer Costos y Lotes de Sheets</b>.
              </div>
            ) : (
              <div className="overflow-x-auto border border-slate-200 rounded-2xl">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <tr>
                      <th className="px-3 py-2.5">Lote / Fecha</th>
                      <th className="px-3 py-2.5">Fase / Producto</th>
                      <th className="px-3 py-2.5 text-right">Cantidad</th>
                      <th className="px-3 py-2.5 text-right">Costo Total</th>
                      <th className="px-3 py-2.5 text-right">Costo Unit.</th>
                      <th className="px-3 py-2.5">Diagnóstico</th>
                      {canEdit && <th className="px-3 py-2.5 text-right">Recosteo</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredRecords.map((rec) => {
                      const phaseMeta = FASE_LABELS[rec.fase] || { label: rec.fase, color: 'bg-slate-100 text-slate-700' };
                      const hasError = rec.alerts.some((a) => a.severity === 'error');
                      const hasWarn = rec.alerts.some((a) => a.severity === 'warning');
                      return (
                        <tr
                          key={`${rec.source}-${rec.id}`}
                          className={`hover:bg-slate-50/80 ${hasError ? 'bg-rose-50/40' : hasWarn ? 'bg-amber-50/30' : ''}`}
                        >
                          <td className="px-3 py-2.5">
                            <div className="font-mono font-black text-slate-900">{rec.lote}</div>
                            <div className="text-[10px] text-slate-400 flex items-center gap-1.5">
                              <span>{rec.fecha || '-'}</span>
                              {rec.estatus && (
                                <span className="px-1.5 py-0.2 rounded bg-slate-100 text-slate-600 font-semibold">
                                  {rec.estatus}
                                </span>
                              )}
                            </div>
                            {rec.correctionsCount > 0 && (
                              <span className="inline-block mt-0.5 text-[10px] bg-indigo-100 text-indigo-800 px-1.5 py-0.5 rounded font-bold">
                                Recosteado ×{rec.correctionsCount}
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-2.5">
                            <span className={`inline-block text-[10px] font-bold px-2 py-0.5 rounded-full ${phaseMeta.color}`}>
                              {phaseMeta.label}
                            </span>
                            <div className="font-semibold text-slate-800 mt-0.5">
                              {rec.subtipoNombre || rec.categoria || rec.familiaNombre}
                              {rec.saborVariante ? ` · ${rec.saborVariante}` : ''}
                            </div>
                            <div className="text-[10px] text-slate-500 mt-0.5">
                              {(rec.registrosInsumos || []).length > 0
                                ? `${rec.registrosInsumos.length} insumo(s) capturado(s)`
                                : (rec.itemsEmpaque || []).length > 0
                                ? `${rec.itemsEmpaque!.length} presentación(es) empacada(s)`
                                : 'Sin insumos'}
                              {rec.childrenCount > 0 && (
                                <span className="ml-1.5 text-indigo-700 font-bold">
                                  · {rec.childrenCount} lote(s) hijo(s)
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono font-bold text-slate-700">
                            {rec.cantidadInicial.toLocaleString('es-MX', { maximumFractionDigits: 2 })} {rec.unidad}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono font-semibold text-slate-700">
                            {fmtMoney(rec.costoTotal)}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono font-black text-slate-900">
                            {fmtMoney(rec.costoUnitario)}/{rec.unidad}
                          </td>
                          <td className="px-3 py-2.5 max-w-[260px]">
                            {rec.alerts.length === 0 ? (
                              <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700">
                                <CheckCircle2 className="w-3.5 h-3.5" /> Sin anomalías
                              </span>
                            ) : (
                              <div className="space-y-1">
                                {rec.alerts.slice(0, 2).map((al, i) => (
                                  <div
                                    key={i}
                                    className={`text-[10px] font-semibold px-2 py-0.5 rounded-md ${
                                      al.severity === 'error'
                                        ? 'bg-rose-100 text-rose-800'
                                        : al.severity === 'warning'
                                        ? 'bg-amber-100 text-amber-800'
                                        : 'bg-blue-50 text-blue-700'
                                    }`}
                                  >
                                    {al.message}
                                  </div>
                                ))}
                                {rec.alerts.length > 2 && (
                                  <div className="text-[10px] text-slate-400">+{rec.alerts.length - 2} aviso(s) más</div>
                                )}
                              </div>
                            )}
                          </td>
                          {canEdit && (
                            <td className="px-3 py-2.5 text-right whitespace-nowrap">
                              <button
                                type="button"
                                onClick={() => openEditor(rec)}
                                title="Ver y recostear los costos por insumo de este lote y sus lotes hijos"
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-amber-600 hover:bg-amber-700 text-white rounded-xl text-[11px] font-black transition-colors shadow-sm"
                              >
                                <Wrench className="w-3.5 h-3.5" />
                                Recostear
                              </button>
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* VISTA 2: BITÁCORA DE RECOSTEOS */}
        {viewMode === 'bitacora' && canEdit && (
          <div className="space-y-3">
            {auditLog.length === 0 ? (
              <div className="py-10 text-center text-xs text-slate-400 border border-dashed border-slate-200 rounded-2xl">
                Todavía no se han aplicado correcciones de costeo.
              </div>
            ) : (
              <div className="space-y-2.5">
                {auditLog.map((entry) => (
                  <div key={entry.id} className="p-4 rounded-2xl border border-slate-200 bg-slate-50/70 space-y-2 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-black text-slate-900">{entry.lote}</span>
                        <span className="px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-800 text-[10px] font-bold">
                          {FASE_LABELS[entry.fase]?.label || entry.fase}
                        </span>
                        {entry.reabierto && (
                          <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[10px] font-bold">
                            Lote reabierto
                          </span>
                        )}
                        {entry.sheetsUpdated && (
                          <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-bold">
                            Sheets actualizado
                          </span>
                        )}
                      </div>
                      <span className="text-[11px] text-slate-500">
                        {entry.fechaCorreccion.replace('T', ' ').slice(0, 16)} · Por <b>{entry.usuario}</b>
                      </span>
                    </div>

                    <div className="text-slate-700">
                      <b>Motivo:</b> {entry.motivo}
                    </div>

                    <div className="flex flex-wrap items-center gap-4 text-[11px] bg-white p-2.5 rounded-xl border border-slate-200">
                      <div>
                        <span className="text-slate-500">Costo Total: </span>
                        <span className="line-through text-slate-400 font-mono">{fmtMoney(entry.costoTotalAnterior)}</span>
                        <ArrowRight className="w-3 h-3 inline mx-1 text-slate-400" />
                        <span className="font-mono font-black text-emerald-700">{fmtMoney(entry.costoTotalNuevo)}</span>
                      </div>
                      <div>
                        <span className="text-slate-500">Costo Unitario: </span>
                        <span className="line-through text-slate-400 font-mono">{fmtMoney(entry.costoUnitarioAnterior)}</span>
                        <ArrowRight className="w-3 h-3 inline mx-1 text-slate-400" />
                        <span className="font-mono font-black text-indigo-700">{fmtMoney(entry.costoUnitarioNuevo)}</span>
                      </div>
                      <div>
                        <span className="text-slate-500">Cantidad: </span>
                        <span className="font-mono">
                          {entry.cantidadAnterior} → <b>{entry.cantidadNueva}</b>
                        </span>
                      </div>
                    </div>

                    {entry.hijosRecalculados.length > 0 && (
                      <div className="text-[11px] text-indigo-800">
                        <b>Cascada ({entry.hijosRecalculados.length}):</b>{' '}
                        {entry.hijosRecalculados
                          .map((h) => `${h.lote} (${fmtMoney(h.costoUnitarioAnterior)} → ${fmtMoney(h.costoUnitarioNuevo)})`)
                          .join(' · ')}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
      )}

      {/* ================================================================ */}
      {/* MODAL DE RECOSTEO INDIVIDUAL DEL LOTE (SOLO ESE LOTE Y SUS HIJOS) */}
      {/* ================================================================ */}
      {editing && livePreview && (
        <div className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5 overflow-y-auto">
          <div className="bg-white rounded-3xl max-w-4xl w-full max-h-[92vh] flex flex-col shadow-2xl border border-slate-200 overflow-hidden my-auto">
            {/* Header Modal */}
            <div className="px-6 py-4 bg-slate-900 text-white flex items-center justify-between gap-3">
              <div>
                <div className="text-[10px] uppercase tracking-wider font-bold text-amber-300">
                  Recosteo Individual de Lote · {FASE_LABELS[editing.fase]?.label || editing.fase}
                </div>
                <h4 className="text-lg font-black flex items-center gap-2 flex-wrap">
                  <span className="font-mono">{editing.lote}</span>
                  <span className="text-sm font-medium text-slate-300">
                    · {editing.subtipoNombre || editing.categoria || editing.familiaNombre} ({editing.fecha})
                  </span>
                </h4>
              </div>
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="p-2 rounded-xl bg-white/10 hover:bg-white/20 text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Cuerpo scrollable */}
            <div className="p-5 sm:p-6 overflow-y-auto space-y-5 text-xs">
              {/* Banner explícito de alcance */}
              <div className="p-3.5 rounded-2xl bg-indigo-50 border border-indigo-200 text-indigo-950 flex items-start gap-2.5">
                <Lock className="w-4 h-4 text-indigo-600 shrink-0 mt-0.5" />
                <div>
                  <div className="font-black text-xs">
                    Alcance exclusivo de este recosteo: Lote <span className="font-mono">{editing.lote}</span>
                    {editing.childrenCount > 0 ? ` + ${editing.childrenCount} lote(s) hijo(s)` : ''}
                  </div>
                  <p className="text-[11px] text-indigo-800/90 mt-0.5">
                    Abajo aparecen exactamente los costos por insumo que usó este lote. Al guardar, <b>solo se modifican y propagan los costos de este lote y sus lotes hijos vinculados</b>; el Catálogo Maestro y los demás lotes permanecen intactos.
                  </p>
                </div>
              </div>
              {editing.alerts.length > 0 && (
                <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-200 space-y-1">
                  <div className="font-black text-amber-900 flex items-center gap-1.5">
                    <AlertTriangle className="w-4 h-4 text-amber-600" />
                    Hallazgos detectados en este lote:
                  </div>
                  {editing.alerts.map((al, i) => (
                    <div key={i} className="text-amber-900/90 pl-5">
                      • {al.message}
                    </div>
                  ))}
                </div>
              )}

              {/* Comparativa Antes vs Después en vivo */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200">
                  <div className="text-[10px] font-bold uppercase text-slate-500">Cantidad Obtenida</div>
                  <div className="flex items-center gap-2 mt-1 font-mono text-sm">
                    <span className="text-slate-400 line-through">
                      {editing.cantidadInicial.toFixed(2)} {editing.unidad}
                    </span>
                    <ArrowRight className="w-3.5 h-3.5 text-slate-400" />
                    <span className="font-black text-slate-900">
                      {livePreview.qty.toFixed(2)} {editing.unidad}
                    </span>
                  </div>
                </div>

                <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200">
                  <div className="text-[10px] font-bold uppercase text-slate-500">Costo Total del Lote</div>
                  <div className="flex items-center gap-2 mt-1 font-mono text-sm">
                    <span className="text-slate-400 line-through">{fmtMoney(editing.costoTotal)}</span>
                    <ArrowRight className="w-3.5 h-3.5 text-slate-400" />
                    <span className="font-black text-emerald-700">{fmtMoney(livePreview.costoTotal)}</span>
                  </div>
                </div>

                <div className="p-3.5 rounded-2xl bg-indigo-50 border border-indigo-200">
                  <div className="text-[10px] font-bold uppercase text-indigo-700">
                    Nuevo Costo Unitario ({editing.fase === 'descremado' ? '$/lt descremada' : `$/${editing.unidad}`})
                  </div>
                  <div className="flex items-center gap-2 mt-1 font-mono text-sm">
                    <span className="text-indigo-400 line-through">{fmtMoney(editing.costoUnitario)}</span>
                    <ArrowRight className="w-3.5 h-3.5 text-indigo-400" />
                    <span className="font-black text-indigo-900 text-base">{fmtMoney(livePreview.costoUnitario)}</span>
                  </div>
                </div>
              </div>

              {/* MODO A: PRODUCCIÓN / BASE / DESCREMADO / ESPECIALIZACIÓN */}
              {!isPackMode && (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-slate-50 p-4 rounded-2xl border border-slate-200">
                    {supportsDesuerado ? (
                      <>
                        <div>
                          <label className="block font-bold text-slate-700 mb-1">
                            Peso Antes de Desuerado ({editing.unidad})
                          </label>
                          <input
                            type="number"
                            step="0.01"
                            value={editKgAntesDesuerado}
                            onChange={(e) => handleChangeKgAntesDesuerado(e.target.value)}
                            className="w-full px-3 py-2 border border-slate-300 rounded-xl font-mono font-bold bg-white"
                          />
                          <p className="text-[10px] text-slate-500 mt-1">
                            Peso original del lote antes de perder suero.
                          </p>
                        </div>

                        <div>
                          <label className="block font-bold text-amber-800 mb-1">
                            Merma / Desuerización ({editing.unidad} perdidos)
                          </label>
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            value={editMermaDesuerado}
                            onChange={(e) => handleChangeMermaDesuerado(e.target.value)}
                            placeholder="Ej. 3"
                            className="w-full px-3 py-2 border border-amber-300 rounded-xl font-mono font-black bg-amber-50/40 text-amber-950"
                          />
                          <p className="text-[10px] text-amber-700 mt-1">
                            Escribe aquí los {editing.unidad} de suero perdidos (se restan solos).
                          </p>
                        </div>

                        <div>
                          <label className="block font-bold text-indigo-800 mb-1">
                            Peso Final Real que Quedó ({editing.unidad})
                          </label>
                          <input
                            type="number"
                            step="0.01"
                            value={editQty}
                            onChange={(e) => handleChangeFinalQty(e.target.value)}
                            className="w-full px-3 py-2 border border-indigo-300 rounded-xl font-mono font-black bg-white text-indigo-950"
                          />
                          <p className="text-[10px] text-indigo-700 mt-1">
                            Costo total ÷ peso final = costo/{editing.unidad} real.
                          </p>
                        </div>
                      </>
                    ) : (
                      <div>
                        <label className="block font-bold text-slate-700 mb-1">
                          {editing.fase === 'descremado'
                            ? 'Leche Entera Procesada (L)'
                            : `Cantidad Obtenida (${editing.unidad})`}
                        </label>
                        <input
                          type="number"
                          step="0.01"
                          value={editQty}
                          onChange={(e) => setEditQty(e.target.value)}
                          className="w-full px-3 py-2 border border-slate-300 rounded-xl font-mono font-bold bg-white"
                        />
                      </div>
                    )}

                    {/* Alerta de protección si la merma supera el 35% (evita capturar merma en Peso Final por error) */}
                    {supportsDesuerado && (() => {
                      const antes = parseFloat(editKgAntesDesuerado) || 0;
                      const finalN = parseFloat(editQty) || 0;
                      const mermaN = parseFloat(editMermaDesuerado) || 0;
                      const pct = antes > 0 ? (mermaN / antes) * 100 : 0;
                      if (antes <= 0 || pct <= 35) return null;
                      const suggestedFinal = Number(Math.max(0.01, antes - finalN).toFixed(2));
                      return (
                        <div className="sm:col-span-3 p-3.5 rounded-2xl bg-rose-50 border border-rose-300 text-rose-900 space-y-2">
                          <div className="flex items-start gap-2 font-black text-xs">
                            <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                            <span>
                              Merma inusualmente alta ({mermaN.toFixed(2)} {editing.unidad} = {pct.toFixed(1)}% del lote). El costo unitario sube a {fmtMoney(livePreview.costoUnitario)}/{editing.unidad}.
                            </span>
                          </div>
                          <p className="text-[11px] text-rose-800 pl-6">
                            Verifica que no hayas escrito los {editing.unidad} perdidos por desuerado en <b>Peso Final Real</b>. Si en realidad se perdieron <b>{finalN.toFixed(2)} {editing.unidad}</b> de suero y quedaron <b>{suggestedFinal} {editing.unidad}</b> de queso, corrígelo con un clic:
                          </p>
                          {finalN > 0 && finalN < antes * 0.5 && (
                            <div className="pl-6">
                              <button
                                type="button"
                                onClick={() => handleChangeMermaDesuerado(String(finalN))}
                                className="px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-black shadow-2xs"
                              >
                                Corregir ahora: Merma = {finalN.toFixed(2)} {editing.unidad} → Peso Final = {suggestedFinal} {editing.unidad}
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })()}

                    {supportsDesuerado && editing.childrenCount > 0 && cascadeChildren && (
                      <div className="sm:col-span-3 p-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-[11px] flex items-center gap-2">
                        <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                        <span>
                          <b>Impacto automático en Empaque:</b> al guardar, el nuevo costo ({fmtMoney(livePreview.costoUnitario)}/{editing.unidad}) recalculará en cascada el Costo Base y el $/Pieza de los <b>{editing.childrenCount} lote(s) hijo(s)</b> vinculados.
                        </span>
                      </div>
                    )}

                    {editing.fase === 'descremado' && (
                      <>
                        <div>
                          <label className="block font-bold text-slate-700 mb-1">Leche Descremada Obtenida (L)</label>
                          <input
                            type="number"
                            step="0.01"
                            value={editDescLts}
                            onChange={(e) => setEditDescLts(e.target.value)}
                            className="w-full px-3 py-2 border border-slate-300 rounded-xl font-mono font-bold bg-white"
                          />
                        </div>
                        <div>
                          <label className="block font-bold text-slate-700 mb-1">Crema Natural Obtenida (Kg)</label>
                          <input
                            type="number"
                            step="0.01"
                            value={editCremaKg}
                            onChange={(e) => setEditCremaKg(e.target.value)}
                            className="w-full px-3 py-2 border border-slate-300 rounded-xl font-mono font-bold bg-white"
                          />
                        </div>
                      </>
                    )}

                    {(editing.fase === 'descremado' || editing.source === 'legacy_production' || editing.ajusteCrema > 0) && (
                      <div>
                        <label className="block font-bold text-slate-700 mb-1">Ajuste Crema ($)</label>
                        <input
                          type="number"
                          step="0.01"
                          value={editAjusteCrema}
                          onChange={(e) => setEditAjusteCrema(e.target.value)}
                          className="w-full px-3 py-2 border border-slate-300 rounded-xl font-mono font-bold bg-white"
                        />
                      </div>
                    )}

                    {editing.fase === 'especializacion' && editing.parentLote && (
                      <div className="sm:col-span-2 flex items-center bg-white px-3.5 py-2 rounded-xl border border-indigo-100 text-indigo-900">
                        <div>
                          <div className="text-[10px] font-bold uppercase text-indigo-600">Costo heredado del Lote Base</div>
                          <div>
                            Lote padre <b className="font-mono">{editing.parentLote}</b> a{' '}
                            <b className="font-mono">{fmtMoney(editing.parentCostoUnitario || 0)}/{editing.unidad}</b>.
                            Los insumos de abajo son los adicionales propios de esta especialización.
                          </div>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Tabla editable de insumos */}
                  <div className="space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h5 className="font-black text-slate-900 text-sm">Costos por Insumo usados en este Lote</h5>
                        <p className="text-[11px] text-slate-500">
                          Edita únicamente los costos unitarios o cantidades de este lote (incluye <b className="font-mono">÷1000</b> / <b className="font-mono">×1000</b> por si hubo error de gramaje). No afecta el Catálogo Maestro.
                        </p>
                      </div>
                      <div className="flex gap-2 flex-wrap">
                        <button
                          type="button"
                          onClick={handleSyncCatalogPrices}
                          className="px-3 py-1.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-800 border border-indigo-200 rounded-xl font-bold flex items-center gap-1.5"
                        >
                          <Sparkles className="w-3.5 h-3.5" />
                          Sincronizar precios con Catálogo
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setEditInsumos((prev) => [
                              ...prev,
                              { nombre: '', cantidad: '', costoUnitario: '0', loteOrigen: '', origen: '' }
                            ])
                          }
                          className="px-3 py-1.5 bg-slate-900 hover:bg-black text-white rounded-xl font-bold flex items-center gap-1"
                        >
                          <Plus className="w-3.5 h-3.5" /> Agregar Insumo
                        </button>
                      </div>
                    </div>

                    {/* Botones rápidos para agregar ingredientes que faltaron por capturar */}
                    <div className="flex flex-wrap items-center gap-1.5 bg-slate-50 p-2.5 rounded-xl border border-slate-200">
                      <span className="text-[10px] font-bold uppercase text-slate-500 mr-1">Agregar rápido si faltó:</span>
                      {QUICK_ADD_INGREDIENTS.map((ingName) => (
                        <button
                          key={ingName}
                          type="button"
                          onClick={() => handleQuickAddIngredient(ingName)}
                          className="px-2 py-1 bg-white hover:bg-indigo-50 text-slate-700 hover:text-indigo-800 border border-slate-200 rounded-lg text-[10px] font-bold transition-colors"
                        >
                          + {ingName}
                        </button>
                      ))}
                    </div>

                    <datalist id="costing-master-ingredients">
                      {masterIngredients.map((mi) => (
                        <option key={mi.name} value={mi.name} />
                      ))}
                    </datalist>

                    <div className="overflow-x-auto border border-slate-200 rounded-2xl">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                          <tr>
                            <th className="px-2.5 py-2">Ingrediente / Insumo</th>
                            <th className="px-2.5 py-2 text-right">Cantidad (kg/lt)</th>
                            <th className="px-2.5 py-2 text-right">Costo Unit. ($)</th>
                            <th className="px-2.5 py-2 text-right">Subtotal</th>
                            <th className="px-2.5 py-2">Lote Origen</th>
                            <th className="px-2.5 py-2 text-center">Quitar</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {editInsumos.length === 0 ? (
                            <tr>
                              <td colSpan={6} className="px-3 py-5 text-center text-slate-400">
                                Sin insumos registrados. Usa los botones de arriba para capturar los ingredientes faltantes.
                              </td>
                            </tr>
                          ) : (
                            editInsumos.map((row, idx) => {
                              const qtyNum = parseFloat(row.cantidad) || 0;
                              const cuNum = parseFloat(row.costoUnitario) || 0;
                              const subtotal = qtyNum * cuNum;
                              const catCost = lookupMasterCost(row.nombre);
                              const hasDiffCat = catCost !== null && catCost > 0 && Math.abs(catCost - cuNum) > 0.01;
                              return (
                                <tr key={idx} className={cuNum <= 0 && qtyNum > 0 ? 'bg-rose-50/50' : ''}>
                                  <td className="px-2.5 py-2 min-w-[180px]">
                                    <input
                                      type="text"
                                      list="costing-master-ingredients"
                                      value={row.nombre}
                                      onChange={(e) => {
                                        const val = e.target.value;
                                        const autoPrice = lookupMasterCost(val);
                                        setEditInsumos((prev) => {
                                          const next = [...prev];
                                          next[idx] = {
                                            ...next[idx],
                                            nombre: val,
                                            costoUnitario:
                                              autoPrice !== null && (parseFloat(next[idx].costoUnitario) || 0) === 0
                                                ? String(autoPrice)
                                                : next[idx].costoUnitario
                                          };
                                          return next;
                                        });
                                      }}
                                      placeholder="Nombre del insumo..."
                                      className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg font-semibold"
                                    />
                                  </td>
                                  <td className="px-2.5 py-2 text-right whitespace-nowrap">
                                    <div className="inline-flex items-center gap-1">
                                      <input
                                        type="number"
                                        step="0.0001"
                                        value={row.cantidad}
                                        onChange={(e) => {
                                          const v = e.target.value;
                                          setEditInsumos((prev) => {
                                            const next = [...prev];
                                            next[idx] = { ...next[idx], cantidad: v };
                                            return next;
                                          });
                                        }}
                                        className="w-24 px-2 py-1.5 border border-slate-300 rounded-lg text-right font-mono font-bold"
                                      />
                                      <button
                                        type="button"
                                        title="Dividir entre 1,000 (corregir gramos a kilogramos)"
                                        onClick={() => {
                                          const current = parseFloat(row.cantidad) || 0;
                                          if (current <= 0) return;
                                          setEditInsumos((prev) => {
                                            const next = [...prev];
                                            next[idx] = { ...next[idx], cantidad: String(Number((current / 1000).toFixed(6))) };
                                            return next;
                                          });
                                          if (!motivo.trim()) {
                                            setMotivo(`Corrección de gramaje en ${row.nombre} (g → kg)`);
                                          }
                                        }}
                                        className="px-1.5 py-1.5 text-[10px] font-mono font-bold bg-amber-100 hover:bg-amber-200 text-amber-900 rounded-lg"
                                      >
                                        ÷1000
                                      </button>
                                      <button
                                        type="button"
                                        title="Multiplicar por 1,000 (kg → g o corrección de punto decimal)"
                                        onClick={() => {
                                          const current = parseFloat(row.cantidad) || 0;
                                          if (current <= 0) return;
                                          setEditInsumos((prev) => {
                                            const next = [...prev];
                                            next[idx] = { ...next[idx], cantidad: String(Number((current * 1000).toFixed(4))) };
                                            return next;
                                          });
                                        }}
                                        className="px-1.5 py-1.5 text-[10px] font-mono font-bold bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg"
                                      >
                                        ×1000
                                      </button>
                                    </div>
                                  </td>
                                  <td className="px-2.5 py-2 text-right">
                                    <input
                                      type="number"
                                      step="0.0001"
                                      value={row.costoUnitario}
                                      onChange={(e) => {
                                        const v = e.target.value;
                                        setEditInsumos((prev) => {
                                          const next = [...prev];
                                          next[idx] = { ...next[idx], costoUnitario: v };
                                          return next;
                                        });
                                      }}
                                      className={`w-24 px-2 py-1.5 border rounded-lg text-right font-mono font-bold ${
                                        cuNum <= 0 ? 'border-rose-400 bg-rose-50' : 'border-slate-300'
                                      }`}
                                    />
                                    {hasDiffCat && (
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setEditInsumos((prev) => {
                                            const next = [...prev];
                                            next[idx] = { ...next[idx], costoUnitario: String(catCost) };
                                            return next;
                                          });
                                        }}
                                        className="block ml-auto mt-0.5 text-[10px] text-indigo-700 hover:underline font-semibold"
                                      >
                                        Usar catálogo ({fmtMoney(catCost!)})
                                      </button>
                                    )}
                                  </td>
                                  <td className="px-2.5 py-2 text-right font-mono font-black text-slate-800 whitespace-nowrap">
                                    {fmtMoney(subtotal)}
                                  </td>
                                  <td className="px-2.5 py-2">
                                    <input
                                      type="text"
                                      value={row.loteOrigen}
                                      onChange={(e) => {
                                        const v = e.target.value;
                                        setEditInsumos((prev) => {
                                          const next = [...prev];
                                          next[idx] = { ...next[idx], loteOrigen: v };
                                          return next;
                                        });
                                      }}
                                      placeholder="Opcional"
                                      className="w-24 px-2 py-1.5 border border-slate-200 rounded-lg font-mono text-[11px]"
                                    />
                                  </td>
                                  <td className="px-2.5 py-2 text-center">
                                    <button
                                      type="button"
                                      onClick={() => setEditInsumos((prev) => prev.filter((_, i) => i !== idx))}
                                      className="p-1.5 text-rose-500 hover:bg-rose-50 rounded-lg"
                                      title="Eliminar insumo"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  </td>
                                </tr>
                              );
                            })
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </>
              )}

              {/* MODO B: EMPAQUE */}
              {isPackMode && (
                <div className="space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h5 className="font-black text-slate-900 text-sm">Presentaciones Empacadas</h5>
                      <p className="text-[11px] text-slate-500">
                        Ajusta piezas, peso, desuerización o componentes de costo (base, adicional, empaque, etiqueta).
                      </p>
                    </div>
                    {editing.parentCostoUnitario && editing.parentCostoUnitario > 0 && (
                      <button
                        type="button"
                        onClick={handleRecalcPackBaseFromParent}
                        className="px-3 py-1.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-800 border border-indigo-200 rounded-xl font-bold flex items-center gap-1.5"
                      >
                        <Sparkles className="w-3.5 h-3.5" />
                        Recalcular Base desde Padre ({fmtMoney(editing.parentCostoUnitario)}/kg)
                      </button>
                    )}
                  </div>

                  {/* Calculadora de Merma por Desuerización directa en Empaque */}
                  <div className="p-3 rounded-2xl bg-amber-50 border border-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                    <div className="text-[11px] text-amber-950">
                      <div className="font-black">Aplicar merma por desuerización al costo del empacado</div>
                      <div className="text-amber-800/90">
                        Absorbe los kg de suero perdidos proporcionalmente en el <b>Costo Base</b> y <b>$/Pieza</b> de las presentaciones empacadas (sin perder piezas).
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        value={packMermaKg}
                        onChange={(e) => setPackMermaKg(e.target.value)}
                        placeholder="Kg merma (ej. 3)"
                        className="w-32 px-2.5 py-1.5 bg-white border border-amber-300 rounded-xl font-mono font-bold text-xs text-right"
                      />
                      <button
                        type="button"
                        onClick={handleApplyPackDesuerizacion}
                        disabled={!(parseFloat(packMermaKg) > 0)}
                        className="px-3 py-1.5 bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white rounded-xl text-xs font-black whitespace-nowrap"
                      >
                        Prorratear al Empaque
                      </button>
                    </div>
                  </div>

                  <div className="overflow-x-auto border border-slate-200 rounded-2xl">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                        <tr>
                          <th className="px-2.5 py-2">Producto</th>
                          <th className="px-2 py-2 text-right">Peso (kg)</th>
                          <th className="px-2 py-2 text-right">Piezas</th>
                          <th className="px-2 py-2 text-right">Costo Base</th>
                          <th className="px-2 py-2 text-right">Empaque</th>
                          <th className="px-2 py-2 text-right">Etiqueta</th>
                          <th className="px-2 py-2 text-right">Adicional</th>
                          <th className="px-2 py-2 text-right">$/Pieza</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {editPackItems.map((it, idx) => {
                          const pz = parseFloat(it.piezas) || 0;
                          const tot =
                            (parseFloat(it.costoBase) || 0) +
                            (parseFloat(it.costoEmpaque) || 0) +
                            (parseFloat(it.costoEtiqueta) || 0) +
                            (parseFloat(it.costoAdicional) || 0);
                          const cPz = pz > 0 ? tot / pz : 0;
                          const updateField = (field: keyof typeof it, val: string) => {
                            setEditPackItems((prev) => {
                              const next = [...prev];
                              next[idx] = { ...next[idx], [field]: val };
                              return next;
                            });
                          };
                          return (
                            <tr key={idx}>
                              <td className="px-2.5 py-2 font-semibold text-slate-800 min-w-[160px]">{it.producto}</td>
                              <td className="px-2 py-2 text-right">
                                <input
                                  type="number"
                                  step="0.001"
                                  value={it.peso}
                                  onChange={(e) => updateField('peso', e.target.value)}
                                  className="w-16 px-1.5 py-1 border border-slate-300 rounded-lg text-right font-mono"
                                />
                              </td>
                              <td className="px-2 py-2 text-right">
                                <input
                                  type="number"
                                  step="1"
                                  value={it.piezas}
                                  onChange={(e) => updateField('piezas', e.target.value)}
                                  className="w-16 px-1.5 py-1 border border-slate-300 rounded-lg text-right font-mono font-bold"
                                />
                              </td>
                              <td className="px-2 py-2 text-right">
                                <input
                                  type="number"
                                  step="0.01"
                                  value={it.costoBase}
                                  onChange={(e) => updateField('costoBase', e.target.value)}
                                  className="w-20 px-1.5 py-1 border border-slate-300 rounded-lg text-right font-mono"
                                />
                              </td>
                              <td className="px-2 py-2 text-right">
                                <input
                                  type="number"
                                  step="0.01"
                                  value={it.costoEmpaque}
                                  onChange={(e) => updateField('costoEmpaque', e.target.value)}
                                  className="w-20 px-1.5 py-1 border border-slate-300 rounded-lg text-right font-mono"
                                />
                              </td>
                              <td className="px-2 py-2 text-right">
                                <input
                                  type="number"
                                  step="0.01"
                                  value={it.costoEtiqueta}
                                  onChange={(e) => updateField('costoEtiqueta', e.target.value)}
                                  className="w-20 px-1.5 py-1 border border-slate-300 rounded-lg text-right font-mono"
                                />
                              </td>
                              <td className="px-2 py-2 text-right">
                                <input
                                  type="number"
                                  step="0.01"
                                  value={it.costoAdicional}
                                  onChange={(e) => updateField('costoAdicional', e.target.value)}
                                  className="w-20 px-1.5 py-1 border border-slate-300 rounded-lg text-right font-mono"
                                />
                              </td>
                              <td className="px-2 py-2 text-right font-mono font-black text-emerald-700 whitespace-nowrap">
                                {fmtMoney(cPz)}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* Opciones de propagación y rescate de estatus */}
              <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-2.5">
                {!isPackMode && editing.source === 'pipeline' && (
                  <div className="space-y-2">
                    <label className="flex items-start gap-2.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={reopenLot}
                        onChange={(e) => setReopenLot(e.target.checked)}
                        className="mt-0.5 rounded"
                      />
                      <div>
                        <div className="font-bold text-amber-900">
                          Rescatar / Reabrir este lote en Proceso de Planta (ajustar saldo disponible)
                        </div>
                        <div className="text-[11px] text-slate-500">
                          Útil si el lote se cerró o agotó por falta de captura y necesitas volver a verlo activo en planta.
                        </div>
                      </div>
                    </label>
                    {reopenLot && (
                      <div className="pl-6 flex items-center gap-2">
                        <span className="text-[11px] font-bold text-slate-700">Saldo disponible ({editing.unidad}):</span>
                        <input
                          type="number"
                          step="0.01"
                          value={editSaldoDisp}
                          onChange={(e) => setEditSaldoDisp(e.target.value)}
                          className="w-28 px-2.5 py-1 bg-white border border-amber-300 rounded-lg font-mono font-bold text-right"
                        />
                      </div>
                    )}
                  </div>
                )}

                {!isPackMode && editing.childrenCount > 0 && (
                  <label className="flex items-start gap-2.5 cursor-pointer pt-1 border-t border-slate-200 first:border-t-0 first:pt-0">
                    <input
                      type="checkbox"
                      checked={cascadeChildren}
                      onChange={(e) => setCascadeChildren(e.target.checked)}
                      className="mt-0.5 rounded"
                    />
                    <div>
                      <div className="font-bold text-slate-800">
                        Recalcular automáticamente {editing.childrenCount} lote(s) hijo(s) en cascada (Recomendado)
                      </div>
                      <div className="text-[11px] text-slate-500">
                        Lotes vinculados:{' '}
                        {editing.childrenPreview.map((c) => `${c.lote} (${FASE_LABELS[c.fase]?.label || c.fase})`).join(', ')}
                      </div>
                    </div>
                  </label>
                )}

                {hasOdooImpact && (
                  <label className="flex items-start gap-2.5 cursor-pointer pt-1 border-t border-slate-200">
                    <input
                      type="checkbox"
                      checked={updateOdooCost}
                      onChange={(e) => setUpdateOdooCost(e.target.checked)}
                      className="mt-0.5 rounded"
                    />
                    <div>
                      <div className="font-bold text-indigo-900">
                        Actualizar también el costo estándar (standard_price) en Odoo
                      </div>
                      <div className="text-[11px] text-slate-500">
                        Solo actualiza el costo unitario del producto en Odoo — no crea movimientos de inventario duplicados.
                      </div>
                    </div>
                  </label>
                )}
              </div>

              {/* Motivo obligatorio */}
              <div className="space-y-2">
                <label className="block font-black text-slate-800">
                  Motivo de la corrección <span className="text-rose-600">*</span>
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {QUICK_REASONS.map((r) => (
                    <button
                      key={r}
                      type="button"
                      onClick={() => setMotivo(r)}
                      className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border transition-colors ${
                        motivo === r
                          ? 'bg-indigo-600 text-white border-indigo-600'
                          : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      {r}
                    </button>
                  ))}
                </div>
                <input
                  type="text"
                  value={motivo}
                  onChange={(e) => setMotivo(e.target.value)}
                  placeholder="Describe brevemente qué estaba equivocado y cómo se corrigió..."
                  className="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl text-xs font-medium"
                />
              </div>
            </div>

            {/* Footer Modal */}
            <div className="px-6 py-4 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditing(null)}
                disabled={saving}
                className="px-4 py-2.5 bg-white border border-slate-300 hover:bg-slate-100 text-slate-700 rounded-xl text-xs font-bold"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleSaveCorrection}
                disabled={saving || !motivo.trim()}
                className="px-5 py-2.5 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white rounded-xl text-xs font-black flex items-center gap-1.5 shadow-sm"
              >
                <Save className="w-4 h-4" />
                {saving ? 'Aplicando recosteo...' : 'Guardar Recosteo (Solo Lote e Hijos)'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
