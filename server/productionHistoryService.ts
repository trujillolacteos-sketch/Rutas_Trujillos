import fs from 'fs';
import path from 'path';
import {
  loadLocalProduction,
  loadLocalPackaging
} from './productionService.ts';
import { loadLocalLineReports } from './productionLinesService.ts';
import { getPipelineState } from './productionPipelineService.ts';

interface CompactHistRecord {
  f: string;   // fecha YYYY-MM-DD
  m: string;   // anioMes YYYY-MM
  src: string; // fuente
  ln: string;  // linea oficial
  rid: string; // recipeId
  p: string;   // producto
  lt: string;  // lote
  ba: number;  // baseAmount
  bu: string;  // baseUnit ('lt' | 'kg')
  ob: number;  // obtainedAmount
  ou: string;  // outputUnit
  y100: number;
  ck: number;  // cleanMpCostPerKg
  co: number;  // originalCostPerKg
  cor: number; // 1 if corrected
  le: number;  // leche entera
  ld: number;  // leche descremada
  cn: number;  // crema natural
}

interface CompactHistoryFile {
  generatedAt: string;
  dateRange: { from: string; to: string };
  counts: {
    totalRecords: number;
    fromGoogleSheets2026: number;
    fromXlsm2025_2026: number;
    batchesWithCorrections: number;
    totalIndividualCorrections: number;
  };
  records: CompactHistRecord[];
}

const HISTORY_FILE = path.join(process.cwd(), 'server', 'productionHistoryClean.json');
let _cachedHistory: CompactHistoryFile | null = null;

export function loadCleanedProductionHistory(): CompactHistoryFile {
  if (_cachedHistory) return _cachedHistory;
  if (!fs.existsSync(HISTORY_FILE)) {
    return {
      generatedAt: '',
      dateRange: { from: '', to: '' },
      counts: {
        totalRecords: 0,
        fromGoogleSheets2026: 0,
        fromXlsm2025_2026: 0,
        batchesWithCorrections: 0,
        totalIndividualCorrections: 0
      },
      records: []
    };
  }
  const raw = fs.readFileSync(HISTORY_FILE, 'utf8');
  _cachedHistory = JSON.parse(raw) as CompactHistoryFile;
  return _cachedHistory;
}

function normalizeCategoryLabel(raw: string): string {
  const s = (raw || '').trim();
  const clean = s
    .replace(/^All\s*\/\s*Quesos\s*\/\s*/i, 'Queso ')
    .replace(/^All\s*\/\s*/i, '')
    .replace(/^All\//i, 'Queso ')
    .trim();
  return clean || 'Sin Categoría';
}

function inferLineFromCategory(cat: string): { lineId: string; lineNombre: string } {
  const c = (cat || '').toLowerCase();
  if (c.includes('descrem')) return { lineId: 'descremado', lineNombre: 'Fase 1 · Descremado' };
  if (c.includes('cheddar') || c.includes('manchego') || c.includes('chihuahua') || c.includes('caliente')) {
    return { lineId: 'calientes', lineNombre: '1. Calientes' };
  }
  if (c.includes('panela') || c.includes('fresco') || c.includes('ranchero') || c.includes('adobera') || c.includes('frio') || c.includes('frío')) {
    return { lineId: 'frios', lineNombre: '2. Fríos' };
  }
  if (c.includes('mozzarella') || c.includes('asadero') || c.includes('oaxaca') || c.includes('pizzero') || c.includes('fundido')) {
    return { lineId: 'fundidos', lineNombre: '3. Fundidos' };
  }
  if (c.includes('crema')) return { lineId: 'crema', lineNombre: '4. Crema' };
  if (c.includes('mantequilla')) return { lineId: 'mantequilla', lineNombre: '5. Mantequilla' };
  if (c.includes('jocoque')) return { lineId: 'jocoque', lineNombre: '6. Jocoque' };
  if (c.includes('yogurt')) return { lineId: 'yogurt', lineNombre: '7. Yogurt' };
  return { lineId: 'otros', lineNombre: 'Otras Líneas' };
}

function lineIdFromName(ln: string): string {
  const l = (ln || '').toLowerCase();
  if (l.includes('descrem')) return 'descremado';
  if (l.includes('calient')) return 'calientes';
  if (l.includes('frí') || l.includes('fri')) return 'frios';
  if (l.includes('fundid')) return 'fundidos';
  if (l.includes('crema')) return 'crema';
  if (l.includes('mantequ')) return 'mantequilla';
  if (l.includes('jocoque')) return 'jocoque';
  if (l.includes('yogurt')) return 'yogurt';
  return 'otros';
}

interface UnifiedBatch {
  fecha: string;
  anioMes: string;
  lote: string;
  categoria: string;
  lineId: string;
  lineNombre: string;
  isDescremado: boolean;
  isMilkBased: boolean;
  milkLiters: number;
  lecheEntera: number;
  lecheDescremada: number;
  cremaNatural: number;
  kgProduced: number;
  costoTotal: number;
  costoPorKg: number;
  suero: number;
  merma: number;
  sourceKind: 'live' | 'historical';
  sourceLabel: string;
  corrected: boolean;
}

export function getUnifiedProductionKPIs(options?: {
  startDate?: string;
  endDate?: string;
  categoria?: string;
  lineId?: string;
  source?: 'all' | 'historical' | 'live';
}): any {
  const sourceMode = options?.source || 'all';
  const start = options?.startDate || '';
  const end = options?.endDate || '';
  const selectedCat = options?.categoria || 'all';
  const selectedLine = options?.lineId || 'all';

  const histFile = loadCleanedProductionHistory();
  const prods = loadLocalProduction();
  const packs = loadLocalPackaging();
  const lineReports = loadLocalLineReports();

  // Also inspect pipeline state (Fase 1 Descremado & Fase 2 Base lots captured in the new pipeline)
  let pipelineLots: any[] = [];
  try {
    const pState = getPipelineState();
    pipelineLots = pState?.lots || [];
  } catch {}

  const unified: UnifiedBatch[] = [];
  const seenLots = new Set<string>();

  // 1. LIVE PRODUCTION BATCHES (always take priority if same lot)
  if (sourceMode === 'all' || sourceMode === 'live') {
    for (const b of prods) {
      const loteKey = String(b.lote || '').trim().toLowerCase();
      if (loteKey) seenLots.add(loteKey);
      let le = 0, ld = 0, cn = 0;
      (b.registrosInsumos || []).forEach((r) => {
        const n = (r.nombre || '').toLowerCase();
        if (n.includes('descremada')) ld += Number(r.cantidad) || 0;
        else if (n.includes('leche') && !n.includes('polvo')) le += Number(r.cantidad) || 0;
        if (n === 'crema natural') cn += Number(r.cantidad) || 0;
      });
      const milk = le + ld || Number(b.lecheLitros) || 0;
      const cat = normalizeCategoryLabel(b.categoria);
      const ln = inferLineFromCategory(cat);
      const kg = Number(b.kgTotal) || 0;
      const cost = Number(b.costoTotal) || 0;
      const fecha = (b.fechaProduccion || '').slice(0, 10);
      unified.push({
        fecha,
        anioMes: fecha.slice(0, 7),
        lote: b.lote || 'S/L',
        categoria: cat,
        lineId: ln.lineId,
        lineNombre: ln.lineNombre,
        isDescremado: ln.lineId === 'descremado',
        isMilkBased: milk > 0 && ln.lineId !== 'crema' && ln.lineId !== 'mantequilla',
        milkLiters: milk,
        lecheEntera: le || (ld === 0 ? milk : 0),
        lecheDescremada: ld,
        cremaNatural: cn || Number(b.cremaNatural) || 0,
        kgProduced: kg,
        costoTotal: cost,
        costoPorKg: Number(b.costoPorKg) || (kg > 0 ? cost / kg : 0),
        suero: Number(b.sueroObtenido) || 0,
        merma: 0,
        sourceKind: 'live',
        sourceLabel: 'App Actual',
        corrected: false
      });
    }

    // Pipeline lots (descremado & base) not already in prods
    for (const lot of pipelineLots) {
      if (lot.fase !== 'descremado' && lot.fase !== 'base') continue;
      const loteKey = String(lot.lote || '').trim().toLowerCase();
      if (loteKey && seenLots.has(loteKey)) continue;
      if (loteKey) seenLots.add(loteKey);
      const fecha = (lot.fecha || '').slice(0, 10);
      const isDesc = lot.fase === 'descremado';
      const cat = isDesc
        ? 'Descremado de Leche'
        : normalizeCategoryLabel(lot.subtipo || lot.familiaNombre || lot.familia || 'Producción Base');
      const ln = isDesc
        ? { lineId: 'descremado', lineNombre: 'Fase 1 · Descremado' }
        : inferLineFromCategory(lot.familia || cat);
      const le = Number(lot.lecheEnteraLitros || lot.litrosConsumidosTermo || 0);
      const ld = lot.ramaDescremado === 'leche_descremada' ? Number(lot.cantidadConsumidaPadre || 0) : 0;
      const milk = le + ld;
      const cn = isDesc
        ? Number(lot.cremaNaturalKg || 0)
        : lot.ramaDescremado === 'crema'
          ? Number(lot.cantidadConsumidaPadre || 0)
          : 0;
      const kg = isDesc ? cn : Number(lot.cantidadInicial || 0);
      const costTot = Number(lot.costoTotal || 0);
      unified.push({
        fecha,
        anioMes: fecha.slice(0, 7),
        lote: lot.lote || lot.id,
        categoria: cat,
        lineId: ln.lineId,
        lineNombre: ln.lineNombre,
        isDescremado: isDesc,
        isMilkBased: !isDesc && milk > 0 && ln.lineId !== 'crema' && ln.lineId !== 'mantequilla',
        milkLiters: milk,
        lecheEntera: le,
        lecheDescremada: ld,
        cremaNatural: cn,
        kgProduced: kg,
        costoTotal: costTot,
        costoPorKg: Number(lot.costoUnitario || 0) || (kg > 0 ? costTot / kg : 0),
        suero: Number(lot.sueroObtenido || 0),
        merma: Number(lot.merma || 0),
        sourceKind: 'live',
        sourceLabel: 'App Actual (Pipeline)',
        corrected: false
      });
    }
  }

  const liveBatchesCount = unified.length;

  // 2. HISTORICAL CLEANED BATCHES (May 2025 - Dec 2026)
  if (sourceMode === 'all' || sourceMode === 'historical') {
    for (const r of histFile.records || []) {
      const loteKey = String(r.lt || '').trim().toLowerCase();
      if (loteKey && seenLots.has(loteKey)) continue;
      const isDesc = r.rid === 'descremado';
      const lineId = lineIdFromName(r.ln);
      const isMilkBased = !isDesc && r.bu === 'lt';
      const milk = r.bu === 'lt' ? Number(r.ba) || 0 : 0;
      const kg = Number(r.ob) || 0;
      const ckg = Number(r.ck) || 0;
      const costTot = kg * ckg;
      unified.push({
        fecha: r.f,
        anioMes: r.m,
        lote: r.lt,
        categoria: r.p,
        lineId,
        lineNombre: r.ln,
        isDescremado: isDesc,
        isMilkBased,
        milkLiters: milk,
        lecheEntera: Number(r.le) || (isDesc ? milk : 0),
        lecheDescremada: Number(r.ld) || 0,
        cremaNatural: isDesc ? kg : Number(r.cn) || 0,
        kgProduced: kg,
        costoTotal: costTot,
        costoPorKg: ckg,
        suero: 0,
        merma: 0,
        sourceKind: 'historical',
        sourceLabel: r.cor ? 'Histórico Corregido' : 'Histórico',
        corrected: r.cor === 1
      });
    }
  }

  // Collect full sorted category list (before category filter so dropdown always stays populated)
  const allCategoriesSet = new Set<string>();
  for (const u of unified) {
    if (!u.isDescremado) allCategoriesSet.add(u.categoria);
  }
  const allCategories = Array.from(allCategoriesSet).sort((a, b) => a.localeCompare(b));

  const inDateRange = (fecha?: string) => {
    if (!fecha) return true;
    if (start && fecha < start) return false;
    if (end && fecha > end) return false;
    return true;
  };

  const filtered = unified.filter((u) => {
    if (!inDateRange(u.fecha)) return false;
    if (selectedCat && selectedCat !== 'all' && u.categoria !== selectedCat) return false;
    if (selectedLine && selectedLine !== 'all' && u.lineId !== selectedLine) return false;
    return true;
  });

  const filteredPacks =
    sourceMode === 'historical'
      ? []
      : packs.filter((p) => {
          if (!inDateRange(p.fechaEmpaque)) return false;
          if (selectedCat && selectedCat !== 'all' && normalizeCategoryLabel(p.categoria) !== selectedCat) return false;
          return true;
        });

  const filteredLegacyLines =
    sourceMode === 'historical'
      ? []
      : lineReports.filter((l) => {
          if (!inDateRange(l.fecha)) return false;
          if (selectedLine && selectedLine !== 'all' && l.lineId !== selectedLine) return false;
          return true;
        });

  // Aggregations
  let totalKgProduced = 0;
  let totalMilkLiters = 0;
  let milkBasedKgProduced = 0;
  let totalProductionCost = 0;
  let totalCremaRecoveredKg = 0;
  let totalSueroLiters = 0;
  let totalMermaFromBatches = 0;
  let finishedBatchesCount = 0;
  let correctedInFilter = 0;

  const byCategory: Record<string, any> = {};
  const byLine: Record<string, any> = {};
  const dailyMap: Record<string, any> = {};
  const monthlyMap: Record<string, any> = {};

  for (const u of filtered) {
    if (u.corrected) correctedInFilter++;
    totalSueroLiters += u.suero;
    totalMermaFromBatches += u.merma;

    // By Line (includes Fase 1 Descremado + all 7 official lines)
    if (!byLine[u.lineId]) {
      byLine[u.lineId] = {
        lineId: u.lineId,
        lineNombre: u.lineNombre,
        reportesCount: 0,
        lecheEntera: 0,
        lecheDescremada: 0,
        kgObtenidos: 0,
        suero: 0,
        crema: 0,
        merma: 0,
        sobrante: 0
      };
    }
    byLine[u.lineId].reportesCount += 1;
    byLine[u.lineId].lecheEntera += u.lecheEntera;
    byLine[u.lineId].lecheDescremada += u.lecheDescremada;
    byLine[u.lineId].kgObtenidos += u.kgProduced;
    byLine[u.lineId].suero += u.suero;
    byLine[u.lineId].crema += u.cremaNatural;
    byLine[u.lineId].merma += u.merma;

    if (u.isDescremado) {
      totalCremaRecoveredKg += u.kgProduced;
      continue; // Descremado is an intermediate phase; don't double-count in finished cheese/cream volume
    }

    finishedBatchesCount++;
    totalKgProduced += u.kgProduced;
    totalProductionCost += u.costoTotal;
    if (u.isMilkBased) {
      totalMilkLiters += u.milkLiters;
      milkBasedKgProduced += u.kgProduced;
    }

    // By Category
    if (!byCategory[u.categoria]) {
      byCategory[u.categoria] = {
        categoria: u.categoria,
        lotes: 0,
        kgProduced: 0,
        milkLiters: 0,
        totalCost: 0,
        kgPackaged: 0,
        mermaKg: 0,
        yieldLtPerKg: 0,
        packagingYield: 0,
        avgCostPerKg: 0
      };
    }
    byCategory[u.categoria].lotes += 1;
    byCategory[u.categoria].kgProduced += u.kgProduced;
    byCategory[u.categoria].milkLiters += u.milkLiters;
    byCategory[u.categoria].totalCost += u.costoTotal;

    // Daily trend
    if (u.fecha) {
      if (!dailyMap[u.fecha]) {
        dailyMap[u.fecha] = { fecha: u.fecha, kgProduced: 0, milkLiters: 0, milkKg: 0, kgPackaged: 0, costo: 0 };
      }
      dailyMap[u.fecha].kgProduced += u.kgProduced;
      dailyMap[u.fecha].milkLiters += u.milkLiters;
      if (u.isMilkBased) dailyMap[u.fecha].milkKg += u.kgProduced;
      dailyMap[u.fecha].costo += u.costoTotal;
    }

    // Monthly trend
    if (u.anioMes) {
      if (!monthlyMap[u.anioMes]) {
        monthlyMap[u.anioMes] = { fecha: u.anioMes, kgProduced: 0, milkLiters: 0, milkKg: 0, kgPackaged: 0, costo: 0, lotes: 0 };
      }
      monthlyMap[u.anioMes].kgProduced += u.kgProduced;
      monthlyMap[u.anioMes].milkLiters += u.milkLiters;
      if (u.isMilkBased) monthlyMap[u.anioMes].milkKg += u.kgProduced;
      monthlyMap[u.anioMes].costo += u.costoTotal;
      monthlyMap[u.anioMes].lotes += 1;
    }
  }

  // Merge packaging metrics (live app)
  let totalKgPackaged = 0;
  let totalMermaKg = totalMermaFromBatches;
  let totalPiecesPackaged = 0;

  for (const p of filteredPacks) {
    const kgPack = Number(p.kgCapturados) || 0;
    const loteKg = Number(p.loteKgTotal) || kgPack;
    totalKgPackaged += kgPack;
    const merma = Math.max(0, loteKg - kgPack);
    totalMermaKg += merma;
    (p.items || []).forEach((i) => {
      totalPiecesPackaged += Number(i.piezas) || 0;
    });
    const cat = normalizeCategoryLabel(p.categoria);
    if (byCategory[cat]) {
      byCategory[cat].kgPackaged += kgPack;
      byCategory[cat].mermaKg += merma;
    }
    const f = (p.fechaEmpaque || '').slice(0, 10);
    if (f && dailyMap[f]) dailyMap[f].kgPackaged += kgPack;
    const m = f.slice(0, 7);
    if (m && monthlyMap[m]) monthlyMap[m].kgPackaged += kgPack;
  }

  // Include legacy line reports suero/crema if any
  for (const l of filteredLegacyLines) {
    totalSueroLiters += Number(l.sueroObtenido) || 0;
    totalCremaRecoveredKg += Number(l.cremaNatural) || 0;
  }

  // Finalize Category metrics
  const byCategoryArr = Object.values(byCategory)
    .map((c: any) => ({
      ...c,
      yieldLtPerKg: c.kgProduced > 0 && c.milkLiters > 0 ? Number((c.milkLiters / c.kgProduced).toFixed(2)) : 0,
      packagingYield: c.kgProduced > 0 ? Number(((c.kgPackaged / c.kgProduced) * 100).toFixed(1)) : 0,
      avgCostPerKg: c.kgProduced > 0 ? Number((c.totalCost / c.kgProduced).toFixed(2)) : 0,
      kgProduced: Number(c.kgProduced.toFixed(2)),
      milkLiters: Number(c.milkLiters.toFixed(2)),
      kgPackaged: Number(c.kgPackaged.toFixed(2)),
      mermaKg: Number(c.mermaKg.toFixed(2)),
      totalCost: Number(c.totalCost.toFixed(2))
    }))
    .sort((a: any, b: any) => b.kgProduced - a.kgProduced);

  // Finalize Line metrics sorted by official line order
  const lineOrder = ['descremado', 'calientes', 'frios', 'fundidos', 'crema', 'mantequilla', 'jocoque', 'yogurt', 'otros'];
  const byLineArr = Object.values(byLine)
    .map((l: any) => ({
      ...l,
      lecheEntera: Number(l.lecheEntera.toFixed(1)),
      lecheDescremada: Number(l.lecheDescremada.toFixed(1)),
      kgObtenidos: Number(l.kgObtenidos.toFixed(1)),
      suero: Number(l.suero.toFixed(1)),
      crema: Number(l.crema.toFixed(1)),
      merma: Number(l.merma.toFixed(1)),
      sobrante: Number(l.sobrante.toFixed(1))
    }))
    .sort((a: any, b: any) => lineOrder.indexOf(a.lineId) - lineOrder.indexOf(b.lineId));

  const dailyTrend = Object.values(dailyMap)
    .sort((a: any, b: any) => a.fecha.localeCompare(b.fecha))
    .map((d: any) => ({
      fecha: d.fecha,
      kgProduced: Number(d.kgProduced.toFixed(2)),
      milkLiters: Number(d.milkLiters.toFixed(2)),
      yieldLtPerKg: d.milkKg > 0 ? Number((d.milkLiters / d.milkKg).toFixed(2)) : 0,
      kgPackaged: Number(d.kgPackaged.toFixed(2)),
      costo: Number(d.costo.toFixed(2))
    }));

  const monthlyTrend = Object.values(monthlyMap)
    .sort((a: any, b: any) => a.fecha.localeCompare(b.fecha))
    .map((d: any) => ({
      fecha: d.fecha,
      kgProduced: Number(d.kgProduced.toFixed(2)),
      milkLiters: Number(d.milkLiters.toFixed(2)),
      yieldLtPerKg: d.milkKg > 0 ? Number((d.milkLiters / d.milkKg).toFixed(2)) : 0,
      kgPackaged: Number(d.kgPackaged.toFixed(2)),
      costo: Number(d.costo.toFixed(2)),
      lotes: d.lotes
    }));

  // Most recent 50 batches (newest first)
  const recentBatches = filtered
    .filter((u) => !u.isDescremado)
    .sort((a, b) => b.fecha.localeCompare(a.fecha) || b.lote.localeCompare(a.lote))
    .slice(0, 50)
    .map((u) => {
      const pack = filteredPacks.find((p) => p.lote === u.lote);
      return {
        lote: u.lote,
        categoria: u.categoria,
        fechaProduccion: u.fecha,
        kgTotal: Number(u.kgProduced.toFixed(2)),
        milkLiters: Number(u.milkLiters.toFixed(2)),
        yieldLtPerKg: u.isMilkBased && u.kgProduced > 0 ? Number((u.milkLiters / u.kgProduced).toFixed(2)) : 0,
        costoPorKg: Number(u.costoPorKg.toFixed(2)),
        costoTotal: Number(u.costoTotal.toFixed(2)),
        kgPackaged: pack ? pack.kgCapturados : null,
        packYield: pack ? Number(pack.aprovechamientoTotal.toFixed(1)) : null,
        status: pack ? 'Empacado' : u.sourceLabel,
        sourceKind: u.sourceKind,
        corrected: u.corrected
      };
    });

  const globalYieldLtPerKg = milkBasedKgProduced > 0 ? Number((totalMilkLiters / milkBasedKgProduced).toFixed(2)) : 0;
  const globalPackagingYield = totalKgProduced > 0 ? Number(((totalKgPackaged / totalKgProduced) * 100).toFixed(1)) : 0;
  const globalWastePercentage = totalKgProduced > 0 ? Number(((totalMermaKg / totalKgProduced) * 100).toFixed(1)) : 0;
  const avgCostPerKg = totalKgProduced > 0 ? Number((totalProductionCost / totalKgProduced).toFixed(2)) : 0;

  return {
    summary: {
      totalKgProduced: Number(totalKgProduced.toFixed(2)),
      totalMilkLiters: Number(totalMilkLiters.toFixed(2)),
      globalYieldLtPerKg,
      totalBatches: finishedBatchesCount,
      totalKgPackaged: Number(totalKgPackaged.toFixed(2)),
      totalPiecesPackaged,
      globalPackagingYield,
      totalMermaKg: Number(totalMermaKg.toFixed(2)),
      globalWastePercentage,
      totalProductionCost: Number(totalProductionCost.toFixed(2)),
      avgCostPerKg,
      totalSueroLiters: Number(totalSueroLiters.toFixed(2)),
      totalCremaKg: Number(totalCremaRecoveredKg.toFixed(2)),
      linesTotalMilkEntera: Number(byLineArr.reduce((a: number, l: any) => a + l.lecheEntera, 0).toFixed(1)),
      linesTotalMilkDescremada: Number(byLineArr.reduce((a: number, l: any) => a + l.lecheDescremada, 0).toFixed(1)),
      linesTotalKgObtained: Number(byLineArr.reduce((a: number, l: any) => a + l.kgObtenidos, 0).toFixed(1))
    },
    byCategory: byCategoryArr,
    byLine: byLineArr,
    dailyTrend,
    monthlyTrend,
    recentBatches,
    allCategories,
    historicalMeta: {
      totalHistoricalBatches: histFile.counts.totalRecords,
      correctedBatchesInFilter: correctedInFilter,
      dateFrom: histFile.dateRange.from,
      dateTo: histFile.dateRange.to,
      liveBatchesCount,
      source: sourceMode
    }
  };
}
