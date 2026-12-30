import React, { useMemo, useState } from 'react';
import { apiFetch } from '../lib/api';
import { isLecheLaEstrella, buildLecheLaEstrellaLot } from '../utils/milkLot';
import {
  FileText,
  Plus,
  Trash2,
  CheckCircle2,
  XCircle,
  RefreshCw,
  Search,
  Database,
  ExternalLink,
  AlertTriangle,
  Package,
  Truck,
  Save,
  X,
  ArrowRightLeft,
  Sparkles,
  Check
} from 'lucide-react';

export interface OdooCatalogProduct {
  odooProductId: number;
  productTmplId?: number;
  defaultCode: string;
  name: string;
  categoryName: string;
  uomName: string;
  uomPoName: string;
  standardPrice: number;
  listPrice: number;
  purchaseOk: boolean;
  saleOk: boolean;
  isStorable: boolean;
  stockWH: number;
  factorConversion: number;
  unidadBasePlanta: string;
  aliasRecetaAnterior: string;
  tipoPlanta: 'ingrediente' | 'empaque' | 'etiqueta' | 'producto_terminado' | 'otro';
}

export interface OdooSupplier {
  odooPartnerId: number;
  name: string;
  phone?: string;
  email?: string;
}

export interface OdooSupplierPrice {
  partnerId: number;
  productTmplId?: number;
  productId?: number;
  price: number;
}

export interface PurchaseQuotation {
  id: string;
  syncUuid: string;
  odooPoId?: number;
  folioOdoo?: string;
  folioApp: string;
  fecha: string;
  proveedor: string;
  odooPartnerId?: number;
  estado: 'BORRADOR' | 'ENVIADA' | 'APROBADA' | 'CONVERTIDA' | 'CANCELADA';
  odooState?: string;
  origen: 'APP' | 'ODOO';
  amountUntaxed: number;
  amountTax: number;
  amountTotal: number;
  notas?: string;
  creadoPor?: string;
  aprobadoPor?: string;
  updatedAt: string;
  lines: {
    id: string;
    odooLineId?: number;
    odooProductId?: number;
    itemNombre: string;
    cantidadCompra: number;
    unidadCompra: string;
    factorConversion: number;
    unidadBase: string;
    cantidadBase: number;
    precioUnitarioCompra: number;
    costoUnitarioBase: number;
    subtotal: number;
    notas?: string;
  }[];
}

export default function OdooQuotationsAndSyncPanel({
  mode,
  catalogProducts,
  suppliers,
  supplierPrices,
  quotations,
  pendingLotPurchases,
  canApprove,
  authHeaders,
  onReloadAll
}: {
  mode: 'quotations' | 'odoo_catalog';
  catalogProducts: OdooCatalogProduct[];
  suppliers: OdooSupplier[];
  supplierPrices: OdooSupplierPrice[];
  quotations: PurchaseQuotation[];
  pendingLotPurchases: any[];
  canApprove: boolean;
  authHeaders: Record<string, string>;
  onReloadAll: () => Promise<void>;
}) {
  // === Estado Crear Cotización ===
  const [showNewForm, setShowNewForm] = useState(false);
  const [selectedSupplierId, setSelectedSupplierId] = useState<string>('');
  const [folioApp, setFolioApp] = useState('');
  const [notasCot, setNotasCot] = useState('');
  const [prodSearch, setProdSearch] = useState('');
  const [pickedProductId, setPickedProductId] = useState<number | null>(null);
  const [lineQty, setLineQty] = useState<string>('1');
  const [linePrice, setLinePrice] = useState<string>('');
  const [lineNotes, setLineNotes] = useState<string>('');
  const [draftLines, setDraftLines] = useState<
    {
      odooProductId: number;
      itemNombre: string;
      cantidadCompra: number;
      unidadCompra: string;
      factorConversion: number;
      unidadBase: string;
      precioUnitarioCompra: number;
      notas?: string;
    }[]
  >([]);
  const [savingCot, setSavingCot] = useState(false);

  // === Filtro Cotizaciones ===
  const [quotFilter, setQuotFilter] = useState<'ABIERTAS' | 'CONVERTIDA' | 'TODAS'>('ABIERTAS');
  const [quotSearch, setQuotSearch] = useState('');

  // === Modal Aprobar Cotización (con Lote de Origen) ===
  const [approvingQuot, setApprovingQuot] = useState<PurchaseQuotation | null>(null);
  const [approveLotes, setApproveLotes] = useState<Record<string, { loteOrigen: string; fechaCaducidad: string }>>({});
  const [approveReceiveWH, setApproveReceiveWH] = useState(true);
  const [approvingBusy, setApprovingBusy] = useState(false);

  // === Completar Lote de Compras llegadas de Odoo ===
  const [lotInputs, setLotInputs] = useState<Record<string, { lote: string; caducidad: string }>>({});
  const [savingLotId, setSavingLotId] = useState<string | null>(null);

  // === Catálogo Maestro Odoo (puente editable) ===
  const [catSearch, setCatSearch] = useState('');
  const [catTypeFilter, setCatTypeFilter] = useState<string>('all');
  const [editingMapId, setEditingMapId] = useState<number | null>(null);
  const [mapForm, setMapForm] = useState<{
    factorConversion: string;
    unidadBasePlanta: string;
    aliasRecetaAnterior: string;
    tipoPlanta: OdooCatalogProduct['tipoPlanta'];
  }>({ factorConversion: '1', unidadBasePlanta: 'kg', aliasRecetaAnterior: '', tipoPlanta: 'ingrediente' });
  const [savingMap, setSavingMap] = useState(false);

  const [toast, setToast] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const purchasableProducts = useMemo(
    () => catalogProducts.filter((p) => p.purchaseOk || p.saleOk),
    [catalogProducts]
  );

  const filteredPickerProducts = useMemo(() => {
    const q = prodSearch.trim().toLowerCase();
    const list = q
      ? purchasableProducts.filter(
          (p) =>
            p.name.toLowerCase().includes(q) ||
            (p.defaultCode || '').toLowerCase().includes(q) ||
            (p.aliasRecetaAnterior || '').toLowerCase().includes(q) ||
            (p.categoryName || '').toLowerCase().includes(q)
        )
      : purchasableProducts;
    return list.slice(0, 30);
  }, [purchasableProducts, prodSearch]);

  const handlePickProduct = (p: OdooCatalogProduct) => {
    setPickedProductId(p.odooProductId);
    setProdSearch(p.name);
    // Sugerir precio desde product.supplierinfo para el proveedor elegido o costo estándar
    const partnerIdNum = parseInt(selectedSupplierId, 10);
    const supPrice = partnerIdNum
      ? supplierPrices.find(
          (sp) =>
            sp.partnerId === partnerIdNum &&
            (sp.productId === p.odooProductId || (p.productTmplId && sp.productTmplId === p.productTmplId))
        )
      : null;
    const suggested = supPrice && supPrice.price > 0 ? supPrice.price : p.standardPrice;
    if (suggested > 0) setLinePrice(String(Number(suggested.toFixed(4))));
  };

  const handleAddDraftLine = () => {
    const prod = catalogProducts.find((p) => p.odooProductId === pickedProductId);
    const qty = parseFloat(lineQty) || 0;
    const price = parseFloat(linePrice) || 0;
    if (!prod || qty <= 0) {
      setToast({ type: 'error', text: 'Selecciona un producto del catálogo de Odoo y captura cantidad > 0.' });
      return;
    }
    setDraftLines((prev) => [
      ...prev,
      {
        odooProductId: prod.odooProductId,
        itemNombre: prod.name,
        cantidadCompra: qty,
        unidadCompra: prod.uomPoName || prod.uomName,
        factorConversion: prod.factorConversion || 1,
        unidadBase: prod.unidadBasePlanta || 'pz',
        precioUnitarioCompra: price,
        notas: lineNotes.trim() || undefined
      }
    ]);
    setPickedProductId(null);
    setProdSearch('');
    setLineQty('1');
    setLinePrice('');
    setLineNotes('');
  };

  const handleCreateQuotation = async (e: React.FormEvent) => {
    e.preventDefault();
    const supplier = suppliers.find((s) => String(s.odooPartnerId) === selectedSupplierId);
    if (!supplier) {
      setToast({ type: 'error', text: 'Selecciona un proveedor de Odoo.' });
      return;
    }
    if (draftLines.length === 0) {
      setToast({ type: 'error', text: 'Agrega al menos una línea de producto/insumo.' });
      return;
    }
    setSavingCot(true);
    setToast(null);
    try {
      const res = await apiFetch('/api/odoo-sync/quotations', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          proveedor: supplier.name,
          odooPartnerId: supplier.odooPartnerId,
          folioApp: folioApp.trim() || undefined,
          notas: notasCot.trim() || undefined,
          lines: draftLines
        })
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setToast({ type: 'error', text: data?.message || data?.error || 'No se pudo crear la cotización en Odoo.' });
        return;
      }
      setToast({ type: 'success', text: data.message });
      setDraftLines([]);
      setFolioApp('');
      setNotasCot('');
      setShowNewForm(false);
      await onReloadAll();
    } catch (err: any) {
      setToast({ type: 'error', text: err?.message || 'Error de conexión.' });
    } finally {
      setSavingCot(false);
    }
  };

  const openApproveModal = (q: PurchaseQuotation) => {
    setApprovingQuot(q);
    const init: Record<string, { loteOrigen: string; fechaCaducidad: string }> = {};
    const usedAuto: string[] = [];
    const todayIso = new Date().toISOString().slice(0, 10);
    q.lines.forEach((l) => {
      let autoLote = '';
      if (isLecheLaEstrella(l.itemNombre, q.proveedor)) {
        autoLote = buildLecheLaEstrellaLot(todayIso, usedAuto);
        usedAuto.push(autoLote);
      }
      init[l.id] = { loteOrigen: autoLote, fechaCaducidad: '' };
    });
    setApproveLotes(init);
    setApproveReceiveWH(true);
  };

  const handleConfirmApprove = async () => {
    if (!approvingQuot) return;
    setApprovingBusy(true);
    setToast(null);
    try {
      const res = await apiFetch(`/api/odoo-sync/quotations/${encodeURIComponent(approvingQuot.id)}/approve`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          receiveInWHStock: approveReceiveWH,
          lotesPorLinea: approveLotes
        })
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setToast({ type: 'error', text: data?.message || data?.error || 'Error aprobando cotización.' });
        return;
      }
      setToast({ type: 'success', text: data.message });
      setApprovingQuot(null);
      await onReloadAll();
    } catch (err: any) {
      setToast({ type: 'error', text: err?.message || 'Error de conexión.' });
    } finally {
      setApprovingBusy(false);
    }
  };

  const handleCancelQuotation = async (q: PurchaseQuotation) => {
    if (!window.confirm(`¿Cancelar la cotización ${q.folioOdoo || q.folioApp} en Odoo y la App?`)) return;
    setToast(null);
    try {
      const res = await apiFetch(`/api/odoo-sync/quotations/${encodeURIComponent(q.id)}/cancel`, {
        method: 'POST',
        headers: authHeaders
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setToast({ type: 'error', text: data?.message || data?.error || 'No se pudo cancelar.' });
        return;
      }
      setToast({ type: 'success', text: data.message });
      await onReloadAll();
    } catch (err: any) {
      setToast({ type: 'error', text: err?.message || 'Error de conexión.' });
    }
  };

  const handleCompleteLot = async (purchaseId: string) => {
    const inp = lotInputs[purchaseId];
    if (!inp?.lote?.trim()) {
      setToast({ type: 'error', text: 'Escribe el Lote de Origen del proveedor.' });
      return;
    }
    setSavingLotId(purchaseId);
    try {
      const res = await apiFetch(`/api/odoo-sync/purchases/${encodeURIComponent(purchaseId)}/complete-lot`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          loteOrigen: inp.lote.trim(),
          fechaCaducidad: inp.caducidad?.trim() || ''
        })
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setToast({ type: 'success', text: data.message });
        await onReloadAll();
      } else {
        setToast({ type: 'error', text: data?.message || 'Error guardando lote.' });
      }
    } finally {
      setSavingLotId(null);
    }
  };

  const handleSaveCatalogMap = async (odooProductId: number) => {
    setSavingMap(true);
    try {
      const res = await apiFetch('/api/odoo-sync/catalog/mapping', {
        method: 'PATCH',
        headers: authHeaders,
        body: JSON.stringify({
          odooProductId,
          factorConversion: parseFloat(mapForm.factorConversion) || 1,
          unidadBasePlanta: mapForm.unidadBasePlanta,
          aliasRecetaAnterior: mapForm.aliasRecetaAnterior,
          tipoPlanta: mapForm.tipoPlanta
        })
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setToast({ type: 'success', text: data.message });
        setEditingMapId(null);
        await onReloadAll();
      } else {
        setToast({ type: 'error', text: data?.message || data?.error || 'No se pudo guardar el mapeo.' });
      }
    } finally {
      setSavingMap(false);
    }
  };

  const visibleQuotations = useMemo(() => {
    const q = quotSearch.trim().toLowerCase();
    return quotations.filter((item) => {
      if (quotFilter === 'ABIERTAS' && !['BORRADOR', 'ENVIADA', 'APROBADA'].includes(item.estado)) return false;
      if (quotFilter === 'CONVERTIDA' && item.estado !== 'CONVERTIDA') return false;
      if (!q) return true;
      return (
        (item.folioOdoo || '').toLowerCase().includes(q) ||
        (item.folioApp || '').toLowerCase().includes(q) ||
        item.proveedor.toLowerCase().includes(q) ||
        item.lines.some((l) => l.itemNombre.toLowerCase().includes(q))
      );
    });
  }, [quotations, quotFilter, quotSearch]);

  const filteredCatalog = useMemo(() => {
    const q = catSearch.trim().toLowerCase();
    return catalogProducts.filter((p) => {
      if (catTypeFilter !== 'all' && p.tipoPlanta !== catTypeFilter) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        (p.defaultCode || '').toLowerCase().includes(q) ||
        (p.categoryName || '').toLowerCase().includes(q) ||
        (p.aliasRecetaAnterior || '').toLowerCase().includes(q) ||
        String(p.odooProductId).includes(q)
      );
    });
  }, [catalogProducts, catSearch, catTypeFilter]);

  const estadoBadge = (estado: PurchaseQuotation['estado']) => {
    switch (estado) {
      case 'BORRADOR':
        return 'bg-amber-100 text-amber-800 border-amber-200';
      case 'ENVIADA':
        return 'bg-blue-100 text-blue-800 border-blue-200';
      case 'APROBADA':
        return 'bg-indigo-100 text-indigo-800 border-indigo-200';
      case 'CONVERTIDA':
        return 'bg-emerald-100 text-emerald-800 border-emerald-200';
      default:
        return 'bg-slate-100 text-slate-600 border-slate-200';
    }
  };

  return (
    <div className="space-y-5">
      {toast && (
        <div
          className={`p-3.5 rounded-2xl border text-xs sm:text-sm font-bold flex items-center justify-between gap-2 ${
            toast.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          <div className="flex items-center gap-2">
            {toast.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
            )}
            <span>{toast.text}</span>
          </div>
          <button type="button" onClick={() => setToast(null)} className="p-1 hover:opacity-70">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* ============================================================== */}
      {/* MODO 1: COTIZACIONES DE COMPRA BIDIRECCIONALES (ODOO <-> APP)  */}
      {/* ============================================================== */}
      {mode === 'quotations' && (
        <div className="space-y-5">
          {/* Banner de Compras de Odoo pendientes de Lote de Recepción */}
          {pendingLotPurchases.length > 0 && (
            <div className="p-4 rounded-3xl bg-amber-50 border border-amber-300 space-y-3">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-2 font-black text-sm text-amber-950">
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                  <span>
                    {pendingLotPurchases.length} compra(s) traída(s) desde Odoo pendiente(s) de Lote de Origen
                  </span>
                </div>
                <span className="text-[11px] font-semibold text-amber-800">
                  Captura el lote físico al recibir en planta para trazabilidad
                </span>
              </div>
              <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                {pendingLotPurchases.slice(0, 8).map((p) => {
                  const val = lotInputs[p.id] || { lote: '', caducidad: '' };
                  return (
                    <div
                      key={p.id}
                      className="p-3 bg-white rounded-2xl border border-amber-200 flex flex-col md:flex-row md:items-center justify-between gap-2.5 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-mono font-black text-indigo-700 bg-indigo-50 px-2 py-0.5 rounded">
                            {p.folioOdoo || p.folio || 'Odoo'}
                          </span>
                          <span className="font-bold text-slate-900">{p.itemNombre}</span>
                          <span className="text-slate-500">
                            · {p.proveedor} ({p.fechaCompra}) · {p.totalUnidadesBase} {p.unidadBase}
                          </span>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                        <input
                          type="text"
                          value={val.lote}
                          onChange={(e) =>
                            setLotInputs((prev) => ({ ...prev, [p.id]: { ...val, lote: e.target.value } }))
                          }
                          placeholder="Lote proveedor *"
                          className="w-36 px-2.5 py-1.5 border border-amber-300 rounded-xl font-mono text-xs font-bold"
                        />
                        <input
                          type="date"
                          value={val.caducidad}
                          onChange={(e) =>
                            setLotInputs((prev) => ({ ...prev, [p.id]: { ...val, caducidad: e.target.value } }))
                          }
                          className="px-2 py-1.5 border border-slate-200 rounded-xl text-xs"
                        />
                        <button
                          type="button"
                          disabled={savingLotId === p.id}
                          onClick={() => handleCompleteLot(p.id)}
                          className="px-3 py-1.5 bg-amber-600 hover:bg-amber-700 text-white rounded-xl font-black text-xs disabled:opacity-50"
                        >
                          {savingLotId === p.id ? 'Guardando...' : 'Guardar Lote'}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Barra superior de Cotizaciones */}
          <div className="bg-white rounded-3xl border border-slate-200 shadow-sm p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-black text-slate-900 flex items-center gap-2">
                  <ArrowRightLeft className="w-5 h-5 text-indigo-600" />
                  Cotizaciones de Compra a Proveedores (Odoo ⇄ Sheets ⇄ App)
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Toda cotización capturada aquí se crea como RfQ en Odoo (<code>purchase.order</code>) y viceversa. Al aprobar, entra directo a <b>WH/Stock</b> y actualiza costos futuros sin tocar lotes ya costeados.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowNewForm((v) => !v)}
                className="px-4 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-black flex items-center gap-1.5 shadow-sm shrink-0"
              >
                <Plus className="w-4 h-4" />
                <span>{showNewForm ? 'Cerrar Formulario' : 'Nueva Cotización de Compra'}</span>
              </button>
            </div>

            {/* Formulario Nueva Cotización */}
            {showNewForm && (
              <form
                onSubmit={handleCreateQuotation}
                className="p-4 sm:p-5 rounded-2xl bg-indigo-50/60 border border-indigo-200 space-y-4"
              >
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Proveedor (Odoo) <span className="text-rose-600">*</span>
                    </label>
                    <select
                      required
                      value={selectedSupplierId}
                      onChange={(e) => setSelectedSupplierId(e.target.value)}
                      className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs font-bold"
                    >
                      <option value="">-- Selecciona proveedor de Odoo --</option>
                      {suppliers.map((s) => (
                        <option key={s.odooPartnerId} value={s.odooPartnerId}>
                          {s.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">Referencia / Folio (opcional)</label>
                    <input
                      type="text"
                      value={folioApp}
                      onChange={(e) => setFolioApp(e.target.value)}
                      placeholder="Ej. COT-DIC-01"
                      className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">Notas</label>
                    <input
                      type="text"
                      value={notasCot}
                      onChange={(e) => setNotasCot(e.target.value)}
                      placeholder="Condiciones, tiempo entrega..."
                      className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs"
                    />
                  </div>
                </div>

                {/* Selector de producto del Catálogo Maestro Odoo */}
                <div className="p-3.5 bg-white rounded-2xl border border-indigo-200 space-y-3">
                  <div className="text-xs font-black text-indigo-900">
                    Agregar producto / insumo (Catálogo Oficial de Odoo)
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-end">
                    <div className="md:col-span-5 relative">
                      <label className="block text-[11px] font-bold text-slate-600 mb-1">Buscar producto en Odoo</label>
                      <input
                        type="text"
                        value={prodSearch}
                        onChange={(e) => {
                          setProdSearch(e.target.value);
                          setPickedProductId(null);
                        }}
                        placeholder="Escribe nombre, SKU o alias..."
                        className="w-full px-3 py-2 border border-slate-300 rounded-xl text-xs font-semibold"
                      />
                      {prodSearch.trim().length > 0 && !pickedProductId && (
                        <div className="absolute z-30 left-0 right-0 mt-1 bg-white border border-slate-200 rounded-xl shadow-xl max-h-48 overflow-y-auto divide-y divide-slate-100">
                          {filteredPickerProducts.map((p) => (
                            <button
                              key={p.odooProductId}
                              type="button"
                              onClick={() => handlePickProduct(p)}
                              className="w-full text-left px-3 py-2 hover:bg-indigo-50 text-xs flex items-center justify-between gap-2"
                            >
                              <span className="font-bold text-slate-800 truncate">{p.name}</span>
                              <span className="text-[10px] font-mono text-slate-500 shrink-0">
                                #{p.odooProductId} · Stock WH: {p.stockWH} {p.uomName}
                              </span>
                            </button>
                          ))}
                          {filteredPickerProducts.length === 0 && (
                            <div className="p-3 text-xs text-slate-400 text-center">
                              Sin coincidencias en Odoo (créalo primero en Odoo y sincroniza).
                            </div>
                          )}
                        </div>
                      )}
                    </div>

                    <div className="md:col-span-2">
                      <label className="block text-[11px] font-bold text-slate-600 mb-1">Cantidad</label>
                      <input
                        type="number"
                        step="0.01"
                        value={lineQty}
                        onChange={(e) => setLineQty(e.target.value)}
                        className="w-full px-3 py-2 border border-slate-300 rounded-xl text-xs font-mono font-bold"
                      />
                    </div>

                    <div className="md:col-span-2">
                      <label className="block text-[11px] font-bold text-slate-600 mb-1">Precio Unit. ($)</label>
                      <input
                        type="number"
                        step="0.0001"
                        value={linePrice}
                        onChange={(e) => setLinePrice(e.target.value)}
                        placeholder="0.00"
                        className="w-full px-3 py-2 border border-slate-300 rounded-xl text-xs font-mono font-bold"
                      />
                    </div>

                    <div className="md:col-span-3">
                      <button
                        type="button"
                        onClick={handleAddDraftLine}
                        className="w-full py-2 px-3 bg-slate-900 hover:bg-black text-white rounded-xl text-xs font-black flex items-center justify-center gap-1"
                      >
                        <Plus className="w-3.5 h-3.5" /> Añadir Línea
                      </button>
                    </div>
                  </div>

                  {draftLines.length > 0 && (
                    <div className="border border-slate-200 rounded-xl overflow-hidden">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-slate-50 text-slate-500">
                          <tr>
                            <th className="px-3 py-2">Producto (Odoo)</th>
                            <th className="px-3 py-2 text-right">Cantidad</th>
                            <th className="px-3 py-2 text-right">Precio Unit.</th>
                            <th className="px-3 py-2 text-right">Subtotal</th>
                            <th className="px-3 py-2 text-center">Quitar</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {draftLines.map((ln, idx) => (
                            <tr key={idx}>
                              <td className="px-3 py-2 font-bold text-slate-800">
                                {ln.itemNombre}{' '}
                                <span className="text-[10px] font-mono text-indigo-600">#{ln.odooProductId}</span>
                              </td>
                              <td className="px-3 py-2 text-right font-mono">
                                {ln.cantidadCompra} {ln.unidadCompra}
                              </td>
                              <td className="px-3 py-2 text-right font-mono">
                                ${ln.precioUnitarioCompra.toFixed(2)}
                              </td>
                              <td className="px-3 py-2 text-right font-mono font-black">
                                ${(ln.cantidadCompra * ln.precioUnitarioCompra).toFixed(2)}
                              </td>
                              <td className="px-3 py-2 text-center">
                                <button
                                  type="button"
                                  onClick={() => setDraftLines((prev) => prev.filter((_, i) => i !== idx))}
                                  className="p-1 text-rose-500 hover:bg-rose-50 rounded"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>

                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowNewForm(false)}
                    className="px-4 py-2 rounded-xl bg-white border border-slate-300 text-xs font-bold text-slate-600"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    disabled={savingCot || draftLines.length === 0}
                    className="px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-black flex items-center gap-1.5 shadow-sm"
                  >
                    <Save className="w-4 h-4" />
                    <span>{savingCot ? 'Enviando a Odoo...' : 'Crear Cotización en Odoo + Sheets'}</span>
                  </button>
                </div>
              </form>
            )}

            {/* Filtros */}
            <div className="flex flex-col sm:flex-row gap-2">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={quotSearch}
                  onChange={(e) => setQuotSearch(e.target.value)}
                  placeholder="Buscar por folio Odoo (P00...), proveedor o producto..."
                  className="w-full pl-9 pr-3 py-2 border border-slate-300 rounded-xl text-xs"
                />
              </div>
              <div className="flex bg-slate-100 p-1 rounded-xl text-xs font-bold">
                {(['ABIERTAS', 'CONVERTIDA', 'TODAS'] as const).map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setQuotFilter(st)}
                    className={`px-3 py-1.5 rounded-lg ${
                      quotFilter === st ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-600'
                    }`}
                  >
                    {st === 'ABIERTAS' ? 'Abiertas (RfQ)' : st === 'CONVERTIDA' ? 'Convertidas' : 'Todas'}
                  </button>
                ))}
              </div>
            </div>

            {/* Listado de Cotizaciones */}
            <div className="space-y-3">
              {visibleQuotations.length === 0 ? (
                <div className="py-10 text-center text-xs text-slate-400 border border-dashed border-slate-200 rounded-2xl">
                  No hay cotizaciones con ese filtro. Pulsa <b>Sincronizar Odoo ⇄ Sheets</b> arriba para traer las más recientes o crea una nueva.
                </div>
              ) : (
                visibleQuotations.map((q) => {
                  const isOpen = ['BORRADOR', 'ENVIADA', 'APROBADA'].includes(q.estado);
                  return (
                    <div
                      key={q.id}
                      className="p-4 rounded-2xl border border-slate-200 hover:border-indigo-300 bg-white space-y-2.5 transition-colors"
                    >
                      <div className="flex flex-col md:flex-row md:items-center justify-between gap-2">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-mono font-black text-sm text-slate-900">
                            {q.folioOdoo || q.folioApp}
                          </span>
                          <span className={`text-[10px] font-black px-2 py-0.5 rounded-full border ${estadoBadge(q.estado)}`}>
                            {q.estado}
                          </span>
                          <span
                            className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                              q.origen === 'ODOO'
                                ? 'bg-purple-100 text-purple-800'
                                : 'bg-blue-100 text-blue-800'
                            }`}
                          >
                            Origen: {q.origen}
                          </span>
                          <span className="text-xs font-bold text-slate-700">· {q.proveedor}</span>
                          <span className="text-[11px] text-slate-400">({q.fecha})</span>
                        </div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-mono font-black text-sm text-emerald-700">
                            ${(q.amountTotal || 0).toLocaleString('es-MX', { minimumFractionDigits: 2 })}
                          </span>
                          {isOpen && canApprove && (
                            <>
                              <button
                                type="button"
                                onClick={() => openApproveModal(q)}
                                className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black flex items-center gap-1 shadow-2xs"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" /> Aprobar y Recibir WH/Stock
                              </button>
                              <button
                                type="button"
                                onClick={() => handleCancelQuotation(q)}
                                className="px-2.5 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-bold"
                              >
                                Cancelar
                              </button>
                            </>
                          )}
                        </div>
                      </div>

                      {q.lines.length > 0 && (
                        <div className="bg-slate-50 rounded-xl p-2.5 text-xs space-y-1">
                          {q.lines.map((ln) => (
                            <div key={ln.id} className="flex items-center justify-between gap-2 text-slate-700">
                              <span className="font-semibold truncate">
                                • {ln.itemNombre}{' '}
                                <span className="text-slate-400 font-normal">
                                  ({ln.cantidadCompra} {ln.unidadCompra}
                                  {ln.factorConversion > 1 ? ` = ${ln.cantidadBase} ${ln.unidadBase}` : ''})
                                </span>
                              </span>
                              <span className="font-mono font-bold shrink-0">
                                ${ln.precioUnitarioCompra.toFixed(2)} c/u → ${ln.subtotal.toFixed(2)}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}

      {/* ============================================================== */}
      {/* MODO 2: CATÁLOGO MAESTRO ODOO (DUEÑO ÚNICO + MAPEO PUENTE)     */}
      {/* ============================================================== */}
      {mode === 'odoo_catalog' && (
        <div className="bg-white rounded-3xl border border-slate-200 shadow-sm p-5 space-y-4">
          <div className="p-3.5 rounded-2xl bg-indigo-50 border border-indigo-200 text-xs text-indigo-950 flex items-start gap-2.5">
            <Database className="w-4 h-4 text-indigo-600 shrink-0 mt-0.5" />
            <div>
              <div className="font-black">Regla de Catálogo Maestro: Odoo es el único dueño del catálogo</div>
              <p className="text-indigo-800/90 mt-0.5">
                Los productos e insumos solo se crean o renombran en <b>Odoo</b>. Aquí ves las existencias reales de <b>WH/Stock (ID 8)</b> sincronizadas con Google Sheets (<code>Catalogo_Odoo_Maestro</code>). Si mientras migras tus recetas un insumo tenía otro nombre anterior o se compra en saco/cubeta, Gerencia puede definir su <b>Factor de Conversión</b> y <b>Alias de Receta Anterior</b> sin tocar Odoo.
              </p>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row gap-2">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={catSearch}
                onChange={(e) => setCatSearch(e.target.value)}
                placeholder="Buscar por nombre oficial de Odoo, SKU, categoría o alias..."
                className="w-full pl-9 pr-3 py-2 border border-slate-300 rounded-xl text-xs"
              />
            </div>
            <select
              value={catTypeFilter}
              onChange={(e) => setCatTypeFilter(e.target.value)}
              className="px-3 py-2 border border-slate-300 rounded-xl text-xs font-bold bg-white"
            >
              <option value="all">Todos ({catalogProducts.length})</option>
              <option value="ingrediente">Ingredientes / Insumos</option>
              <option value="empaque">Empaques</option>
              <option value="etiqueta">Etiquetas</option>
              <option value="producto_terminado">Productos Terminados</option>
            </select>
          </div>

          <div className="overflow-x-auto border border-slate-200 rounded-2xl">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="px-3 py-2.5">ID / Producto (Odoo)</th>
                  <th className="px-3 py-2.5">Categoría</th>
                  <th className="px-3 py-2.5 text-right">Stock WH/Stock</th>
                  <th className="px-3 py-2.5 text-right">Costo Estándar</th>
                  <th className="px-3 py-2.5">Puente Planta (Conv. / Alias)</th>
                  {canApprove && <th className="px-3 py-2.5 text-right">Mapeo</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredCatalog.slice(0, 120).map((p) => {
                  const isEditing = editingMapId === p.odooProductId;
                  return (
                    <tr key={p.odooProductId} className="hover:bg-slate-50/70">
                      <td className="px-3 py-2.5">
                        <div className="font-bold text-slate-900">{p.name}</div>
                        <div className="text-[10px] font-mono text-slate-500">
                          Odoo #{p.odooProductId}
                          {p.defaultCode ? ` · ${p.defaultCode}` : ''} · {p.uomName}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 text-slate-600">{p.categoryName || '-'}</td>
                      <td className="px-3 py-2.5 text-right font-mono font-black text-slate-900">
                        {p.stockWH.toLocaleString('es-MX', { maximumFractionDigits: 2 })} {p.uomName}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono font-bold text-emerald-700">
                        ${p.standardPrice.toFixed(2)}
                      </td>
                      <td className="px-3 py-2.5">
                        {isEditing ? (
                          <div className="flex flex-wrap gap-1.5 items-center">
                            <input
                              type="number"
                              step="0.01"
                              value={mapForm.factorConversion}
                              onChange={(e) => setMapForm({ ...mapForm, factorConversion: e.target.value })}
                              className="w-16 px-2 py-1 border border-indigo-300 rounded text-xs font-mono"
                              title="Factor de conversión (ej. 50 para saco 50 kg)"
                            />
                            <input
                              type="text"
                              value={mapForm.unidadBasePlanta}
                              onChange={(e) => setMapForm({ ...mapForm, unidadBasePlanta: e.target.value })}
                              className="w-14 px-2 py-1 border border-indigo-300 rounded text-xs"
                              placeholder="kg/lt/pz"
                            />
                            <input
                              type="text"
                              value={mapForm.aliasRecetaAnterior}
                              onChange={(e) => setMapForm({ ...mapForm, aliasRecetaAnterior: e.target.value })}
                              className="w-40 px-2 py-1 border border-indigo-300 rounded text-xs"
                              placeholder="Alias receta anterior..."
                            />
                          </div>
                        ) : (
                          <div className="space-y-0.5">
                            <div className="text-[11px] font-semibold text-slate-700">
                              1 {p.uomPoName} = <b>{p.factorConversion} {p.unidadBasePlanta}</b>
                            </div>
                            {p.aliasRecetaAnterior && (
                              <div className="text-[10px] text-indigo-700 font-semibold">
                                Alias: {p.aliasRecetaAnterior}
                              </div>
                            )}
                          </div>
                        )}
                      </td>
                      {canApprove && (
                        <td className="px-3 py-2.5 text-right whitespace-nowrap">
                          {isEditing ? (
                            <div className="inline-flex gap-1">
                              <button
                                type="button"
                                disabled={savingMap}
                                onClick={() => handleSaveCatalogMap(p.odooProductId)}
                                className="px-2.5 py-1 bg-emerald-600 text-white rounded-lg text-[11px] font-bold"
                              >
                                Guardar
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingMapId(null)}
                                className="px-2 py-1 bg-slate-100 text-slate-600 rounded-lg text-[11px] font-bold"
                              >
                                Cancelar
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => {
                                setEditingMapId(p.odooProductId);
                                setMapForm({
                                  factorConversion: String(p.factorConversion || 1),
                                  unidadBasePlanta: p.unidadBasePlanta || 'kg',
                                  aliasRecetaAnterior: p.aliasRecetaAnterior || '',
                                  tipoPlanta: p.tipoPlanta
                                });
                              }}
                              className="px-2.5 py-1 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 rounded-lg text-[11px] font-bold"
                            >
                              Ajustar Puente
                            </button>
                          )}
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Modal Aprobar Cotización y Recibir en WH/Stock */}
      {approvingQuot && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-xl w-full p-6 shadow-2xl border border-slate-200 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h4 className="text-base font-black text-slate-900">
                  Aprobar Cotización {approvingQuot.folioOdoo || approvingQuot.folioApp}
                </h4>
                <p className="text-xs text-slate-500">
                  Proveedor: <b>{approvingQuot.proveedor}</b> · Total: <b>${approvingQuot.amountTotal.toFixed(2)}</b>
                </p>
              </div>
              <button type="button" onClick={() => setApprovingQuot(null)} className="p-1 text-slate-400 hover:text-slate-700">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-2.5">
              <div className="text-xs font-bold text-slate-700">
                Lote de Origen y Caducidad por producto (trazabilidad de recepción):
              </div>
              {approvingQuot.lines.map((ln) => {
                const entry = approveLotes[ln.id] || { loteOrigen: '', fechaCaducidad: '' };
                return (
                  <div key={ln.id} className="p-3 rounded-2xl bg-slate-50 border border-slate-200 space-y-2">
                    <div className="text-xs font-bold text-slate-900">
                      {ln.itemNombre} ({ln.cantidadCompra} {ln.unidadCompra})
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <input
                        type="text"
                        value={entry.loteOrigen}
                        onChange={(e) =>
                          setApproveLotes((prev) => ({
                            ...prev,
                            [ln.id]: { ...entry, loteOrigen: e.target.value }
                          }))
                        }
                        placeholder="Lote de origen (opcional si llega después)"
                        className="px-3 py-1.5 bg-white border border-slate-300 rounded-xl text-xs font-mono"
                      />
                      <input
                        type="date"
                        value={entry.fechaCaducidad}
                        onChange={(e) =>
                          setApproveLotes((prev) => ({
                            ...prev,
                            [ln.id]: { ...entry, fechaCaducidad: e.target.value }
                          }))
                        }
                        className="px-3 py-1.5 bg-white border border-slate-300 rounded-xl text-xs"
                      />
                    </div>
                  </div>
                );
              })}
            </div>

            <label className="flex items-center gap-2.5 p-3 rounded-2xl bg-emerald-50 border border-emerald-200 text-xs font-bold text-emerald-900 cursor-pointer">
              <input
                type="checkbox"
                checked={approveReceiveWH}
                onChange={(e) => setApproveReceiveWH(e.target.checked)}
                className="w-4 h-4 rounded text-emerald-600"
              />
              <span>Validar entrada automática en almacén WH/Stock de Odoo al confirmar</span>
            </label>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setApprovingQuot(null)}
                disabled={approvingBusy}
                className="px-4 py-2 rounded-xl bg-slate-100 text-slate-700 text-xs font-bold"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleConfirmApprove}
                disabled={approvingBusy}
                className="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-black flex items-center gap-1.5"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>{approvingBusy ? 'Confirmando en Odoo...' : 'Confirmar Compra en Odoo + WH/Stock'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
