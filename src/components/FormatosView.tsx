import React, { useEffect, useMemo, useState } from 'react';
import { apiFetch } from '../lib/api';
import {
  Download,
  FileText,
  FileSpreadsheet,
  FileImage,
  File,
  FolderOpen,
  Search,
  RefreshCw,
  ShieldAlert,
  CheckCircle2,
  Lock,
  AlertCircle,
} from 'lucide-react';

interface FormatoFileItem {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  modifiedTime: string;
  folderPath: string;
  extension: string;
  category: 'pdf' | 'excel' | 'word' | 'presentation' | 'image' | 'other';
  isGoogleNative: boolean;
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return 'Exportable';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatModifiedDate(iso: string): string {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleDateString('es-MX', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });
  } catch {
    return '—';
  }
}

function getCategoryStyle(category: FormatoFileItem['category']) {
  switch (category) {
    case 'pdf':
      return {
        label: 'PDF',
        bg: 'bg-rose-50',
        text: 'text-rose-700',
        border: 'border-rose-200',
        icon: FileText,
      };
    case 'excel':
      return {
        label: 'Excel',
        bg: 'bg-emerald-50',
        text: 'text-emerald-700',
        border: 'border-emerald-200',
        icon: FileSpreadsheet,
      };
    case 'word':
      return {
        label: 'Word',
        bg: 'bg-blue-50',
        text: 'text-blue-700',
        border: 'border-blue-200',
        icon: FileText,
      };
    case 'presentation':
      return {
        label: 'Presentación',
        bg: 'bg-amber-50',
        text: 'text-amber-700',
        border: 'border-amber-200',
        icon: FileText,
      };
    case 'image':
      return {
        label: 'Imagen',
        bg: 'bg-purple-50',
        text: 'text-purple-700',
        border: 'border-purple-200',
        icon: FileImage,
      };
    default:
      return {
        label: 'Archivo',
        bg: 'bg-slate-100',
        text: 'text-slate-700',
        border: 'border-slate-200',
        icon: File,
      };
  }
}

function formatFolderDisplayName(folderPath: string): string {
  if (!folderPath) return 'Formatos Generales';
  const cleaned = folderPath.replace(/^01_PDF_Listos_Para_Imprimir\s*\/\s*/i, '').trim();
  return cleaned.replace(/_/g, ' ');
}

export default function FormatosView({
  role,
  user,
}: {
  role: string;
  user?: { username: string; role: string } | null;
}) {
  const [items, setItems] = useState<FormatoFileItem[]>([]);
  const [folders, setFolders] = useState<string[]>([]);
  const [accessLabel, setAccessLabel] = useState<string>('');
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [selectedFolder, setSelectedFolder] = useState<string>('ALL');
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [downloadedId, setDownloadedId] = useState<string | null>(null);

  const isRouteOperator = role === 'operator' || user?.role === 'operator';

  const authHeaders = (): Record<string, string> => {
    const h: Record<string, string> = { 'X-User-Role': role };
    if (user?.username) h['X-Username'] = user.username;
    return h;
  };

  const fetchFormatos = async (forceRefresh = false) => {
    if (isRouteOperator) return;
    if (forceRefresh) setRefreshing(true);
    else setLoading(true);
    setError(null);
    try {
      const url = forceRefresh ? '/api/formatos?refresh=1' : '/api/formatos';
      const res = await apiFetch(url, {
        headers: authHeaders(),
        cache: 'no-store',
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'No se pudieron cargar los formatos.');
      }
      setItems(Array.isArray(data.items) ? data.items : []);
      setFolders(Array.isArray(data.folders) ? data.folders : []);
      setAccessLabel(data.accessLabel || '');
      setUpdatedAt(data.updatedAt || null);
    } catch (e: any) {
      setError(e?.message || 'Error de conexión al consultar formatos.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  useEffect(() => {
    setSelectedFolder('ALL');
    fetchFormatos(false);
  }, [role, user?.username]);

  const handleDownload = async (item: FormatoFileItem) => {
    if (downloadingId) return;
    setDownloadingId(item.id);
    setError(null);
    try {
      const res = await apiFetch(`/api/formatos/${encodeURIComponent(item.id)}/download`, {
        headers: authHeaders(),
        cache: 'no-store',
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || `Error al descargar (HTTP ${res.status})`);
      }

      const blob = await res.blob();
      const cd = res.headers.get('Content-Disposition') || '';
      let filename = item.name;
      const utf8Match = cd.match(/filename\*=UTF-8''([^;]+)/i);
      const asciiMatch = cd.match(/filename="([^"]+)"/i);
      if (utf8Match && utf8Match[1]) {
        filename = decodeURIComponent(utf8Match[1]);
      } else if (asciiMatch && asciiMatch[1]) {
        filename = asciiMatch[1];
      } else if (item.isGoogleNative && item.extension && !filename.toLowerCase().endsWith(`.${item.extension}`)) {
        filename = `${filename}.${item.extension}`;
      }

      const objectUrl = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = objectUrl;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      setTimeout(() => window.URL.revokeObjectURL(objectUrl), 1500);

      setDownloadedId(item.id);
      setTimeout(() => {
        setDownloadedId((prev) => (prev === item.id ? null : prev));
      }, 3000);
    } catch (e: any) {
      setError(e?.message || 'No se pudo descargar el archivo.');
    } finally {
      setDownloadingId(null);
    }
  };

  const folderOptions = useMemo(() => {
    const hasRoot = items.some((i) => !i.folderPath);
    const uniqueSubfolders = Array.from(
      new Set([...folders, ...items.map((i) => i.folderPath).filter(Boolean)])
    ).sort((a, b) => a.localeCompare(b, 'es'));
    return { hasRoot, uniqueSubfolders };
  }, [items, folders]);

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((item) => {
      if (item.category !== 'pdf' && item.extension !== 'pdf') return false;
      if (selectedFolder === 'ROOT' && item.folderPath) return false;
      if (selectedFolder !== 'ALL' && selectedFolder !== 'ROOT' && item.folderPath !== selectedFolder) {
        return false;
      }
      if (q) {
        const hay = `${item.name} ${item.folderPath} ${item.extension}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [items, search, selectedFolder]);

  const groupedByFolder = useMemo(() => {
    const map = new Map<string, FormatoFileItem[]>();
    filteredItems.forEach((item) => {
      const key = formatFolderDisplayName(item.folderPath);
      if (!map.has(key)) map.set(key, []);
      map.get(key)!.push(item);
    });
    return Array.from(map.entries());
  }, [filteredItems]);

  if (isRouteOperator) {
    return (
      <div className="bg-white rounded-3xl border border-rose-200 p-8 text-center max-w-lg mx-auto mt-10 shadow-sm">
        <div className="w-12 h-12 rounded-2xl bg-rose-50 text-rose-600 flex items-center justify-center mx-auto mb-3">
          <ShieldAlert className="w-6 h-6" />
        </div>
        <h2 className="text-lg font-bold text-slate-900">Acceso restringido</h2>
        <p className="text-sm text-slate-500 mt-1">
          El módulo de Formatos no está disponible para cuentas de ruta.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6 pb-10">
      {/* Header */}
      <header className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5 flex-wrap">
            <h2 className="text-2xl font-bold text-slate-900 tracking-tight">
              Formatos Disponibles
            </h2>
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold bg-rose-50 text-rose-700 border border-rose-200">
              <Lock className="w-3 h-3" />
              Solo PDF · Solo descarga
            </span>
            {accessLabel && (
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold bg-teal-50 text-teal-700 border border-teal-200">
                {accessLabel}
              </span>
            )}
          </div>
          <p className="text-slate-500 text-sm mt-1">
            Consulta y descarga formatos oficiales en PDF listos para imprimir (no editables).
          </p>
        </div>

        <button
          type="button"
          onClick={() => fetchFormatos(true)}
          disabled={refreshing || loading}
          className="inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-white hover:bg-slate-50 active:scale-[0.99] text-slate-700 border border-slate-200 rounded-xl text-xs font-bold shadow-sm transition-all disabled:opacity-50 self-start sm:self-auto"
        >
          <RefreshCw className={`w-4 h-4 text-teal-600 ${refreshing ? 'animate-spin' : ''}`} />
          <span>{refreshing ? 'Actualizando...' : 'Actualizar lista'}</span>
        </button>
      </header>

      {/* Search & Filters */}
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-4 space-y-3">
        <div className="flex flex-col md:flex-row gap-3">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar formato por nombre o carpeta..."
              className="w-full pl-10 pr-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm outline-none focus:ring-2 focus:ring-teal-500 focus:bg-white transition-all"
            />
          </div>

          <div className="flex items-center gap-2 text-xs font-bold text-slate-500 px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl shrink-0">
            <FileText className="w-4 h-4 text-rose-600" />
            <span>{filteredItems.length} {filteredItems.length === 1 ? 'PDF disponible' : 'PDFs disponibles'}</span>
          </div>
        </div>

        {/* Subfolders filter (shown only if there are subfolders) */}
        {folderOptions.uniqueSubfolders.length > 0 && (
          <div className="flex items-center gap-1.5 flex-wrap pt-1 border-t border-slate-100">
            <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider mr-1 flex items-center gap-1">
              <FolderOpen className="w-3.5 h-3.5" />
              Carpeta:
            </span>
            <button
              type="button"
              onClick={() => setSelectedFolder('ALL')}
              className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition-all ${
                selectedFolder === 'ALL'
                  ? 'bg-slate-800 text-white'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              Todas
            </button>
            {folderOptions.hasRoot && (
              <button
                type="button"
                onClick={() => setSelectedFolder('ROOT')}
                className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition-all ${
                  selectedFolder === 'ROOT'
                    ? 'bg-slate-800 text-white'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                Principal
              </button>
            )}
            {folderOptions.uniqueSubfolders.map((folder) => (
              <button
                key={folder}
                type="button"
                onClick={() => setSelectedFolder(folder)}
                className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition-all ${
                  selectedFolder === folder
                    ? 'bg-slate-800 text-white'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                {formatFolderDisplayName(folder)}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Error banner */}
      {error && (
        <div className="bg-rose-50 border border-rose-200 text-rose-800 px-4 py-3 rounded-2xl text-sm font-medium flex items-center gap-2.5">
          <AlertCircle className="w-5 h-5 text-rose-600 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Loading */}
      {loading ? (
        <div className="bg-white rounded-3xl border border-slate-100 p-12 flex flex-col items-center justify-center text-slate-400 gap-3 shadow-sm">
          <RefreshCw className="w-6 h-6 animate-spin text-teal-600" />
          <span className="text-sm font-medium">Cargando formatos disponibles...</span>
        </div>
      ) : groupedByFolder.length === 0 ? (
        <div className="bg-white rounded-3xl border border-slate-100 p-12 text-center shadow-sm">
          <div className="w-12 h-12 rounded-2xl bg-slate-100 text-slate-400 flex items-center justify-center mx-auto mb-3">
            <FolderOpen className="w-6 h-6" />
          </div>
          <h3 className="text-base font-bold text-slate-800">Sin formatos para mostrar</h3>
          <p className="text-sm text-slate-500 mt-1">
            {items.length === 0
              ? 'Aún no hay archivos en la carpeta oficial de Formatos.'
              : 'No se encontraron formatos con el filtro o búsqueda actual.'}
          </p>
        </div>
      ) : (
        <div className="space-y-6">
          {groupedByFolder.map(([folderLabel, folderItems]) => (
            <section key={folderLabel} className="space-y-3">
              <div className="flex items-center gap-2 px-1">
                <FolderOpen className="w-4 h-4 text-teal-600" />
                <h3 className="text-xs font-black uppercase tracking-wider text-slate-600">
                  {folderLabel}
                </h3>
                <span className="text-[11px] font-bold text-slate-400">
                  ({folderItems.length})
                </span>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                {folderItems.map((item) => {
                  const style = getCategoryStyle(item.category);
                  const IconComp = style.icon;
                  const isDownloading = downloadingId === item.id;
                  const isDone = downloadedId === item.id;

                  return (
                    <div
                      key={item.id}
                      className="bg-white rounded-2xl border border-slate-200/80 hover:border-teal-300 shadow-sm hover:shadow transition-all p-4 flex items-center justify-between gap-4"
                    >
                      <div className="flex items-start gap-3.5 min-w-0">
                        <div
                          className={`w-11 h-11 rounded-xl ${style.bg} ${style.text} border ${style.border} flex items-center justify-center shrink-0`}
                        >
                          <IconComp className="w-5 h-5" />
                        </div>

                        <div className="min-w-0">
                          <h4
                            className="text-sm font-bold text-slate-900 truncate"
                            title={item.name}
                          >
                            {item.name}
                          </h4>
                          <div className="flex items-center gap-2 flex-wrap mt-1 text-[11px] text-slate-500">
                            <span
                              className={`px-2 py-0.5 rounded-md font-bold uppercase ${style.bg} ${style.text} border ${style.border}`}
                            >
                              {item.extension || style.label}
                            </span>
                            <span>{formatBytes(item.size)}</span>
                            <span>•</span>
                            <span>Act. {formatModifiedDate(item.modifiedTime)}</span>
                          </div>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => handleDownload(item)}
                        disabled={Boolean(downloadingId)}
                        className={`inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl text-xs font-bold transition-all shrink-0 shadow-sm active:scale-95 disabled:opacity-60 ${
                          isDone
                            ? 'bg-emerald-600 text-white'
                            : 'bg-teal-600 hover:bg-teal-700 text-white'
                        }`}
                      >
                        {isDownloading ? (
                          <>
                            <RefreshCw className="w-4 h-4 animate-spin" />
                            <span>Bajando...</span>
                          </>
                        ) : isDone ? (
                          <>
                            <CheckCircle2 className="w-4 h-4" />
                            <span>Descargado</span>
                          </>
                        ) : (
                          <>
                            <Download className="w-4 h-4" />
                            <span>Descargar PDF</span>
                          </>
                        )}
                      </button>
                    </div>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      )}

      {updatedAt && (
        <p className="text-[11px] text-slate-400 text-right">
          Catálogo sincronizado: {new Date(updatedAt).toLocaleString('es-MX')} · Todos los archivos son únicamente descargables.
        </p>
      )}
    </div>
  );
}
