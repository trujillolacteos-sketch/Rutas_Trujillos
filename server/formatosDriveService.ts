import { getGoogleAccessToken } from './googleCredentials.ts';
import { loadLocalClientAnalysis, refreshClientAnalysis200d } from './clientAnalysisService.ts';
import { generateClientAnalysisPdfBuffer } from './clientAnalysisPdfService.ts';

export const FORMATOS_DRIVE_FOLDER_ID =
  process.env.FORMATOS_DRIVE_FOLDER_ID || '1s1yiQiogQjQ3pYAHBkBoptDwF15QYyEO';

export const DEPURACION_CLIENTES_DRIVE_FILE_ID = '197yNi8L_iEIJCLf_XTNrwfYnn5Vi39TR';

function isDepuracionClientesFormato(item: Pick<FormatoFileItem, 'id' | 'name'>): boolean {
  if (item.id === DEPURACION_CLIENTES_DRIVE_FILE_ID) return true;
  const n = normalizeMatch(item.name);
  return n.includes('depuracion') && n.includes('clientes') && n.endsWith('.pdf');
}

export function invalidateFormatosCache(): void {
  _cache = null;
}

const DRIVE_READONLY_SCOPES = ['https://www.googleapis.com/auth/drive.readonly'];

export type FormatoArea = 'clientes' | 'recepcion' | 'planta' | 'capacitacion' | 'general';

export interface FormatoFileItem {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  modifiedTime: string;
  folderPath: string;
  extension: string;
  category: 'pdf' | 'excel' | 'word' | 'presentation' | 'image' | 'other';
  area: FormatoArea;
  isGoogleNative: boolean;
}

function normalizeMatch(str: string): string {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

export function classifyFormatoArea(folderPath: string, name: string): FormatoArea {
  const f = normalizeMatch(folderPath);
  const n = normalizeMatch(name);

  if (
    f.includes('cliente') ||
    f.includes('depuracion') ||
    f.includes('ruta') ||
    n.includes('depuracion') ||
    n.includes('clientes')
  ) {
    return 'clientes';
  }

  if (
    f.includes('01_recepcion') ||
    f.includes('recepcion') ||
    f.includes('compras') ||
    /^lt-rec-/i.test(n) ||
    n.includes('recepcion')
  ) {
    return 'recepcion';
  }

  if (
    f.includes('02_almacenamiento') ||
    f.includes('almacenamiento') ||
    f.includes('peps') ||
    f.includes('03_produccion') ||
    f.includes('produccion') ||
    f.includes('04_empaque') ||
    f.includes('empaque') ||
    f.includes('05_limpieza') ||
    f.includes('limpieza') ||
    f.includes('poes') ||
    f.includes('06_mantenimiento') ||
    f.includes('mantenimiento') ||
    f.includes('calibracion') ||
    f.includes('08_calidad') ||
    f.includes('calidad') ||
    f.includes('trazabilidad') ||
    /^lt-(alm|pro|emp|lim|mto|cal)-/i.test(n)
  ) {
    return 'planta';
  }

  if (
    f.includes('07_capacitacion') ||
    f.includes('capacitacion') ||
    f.includes('bpm') ||
    /^lt-cap-/i.test(n)
  ) {
    return 'capacitacion';
  }

  return 'general';
}

export function getRoleAccessPolicy(rawRole: string): {
  allowed: boolean;
  allowedAreas: FormatoArea[] | 'ALL';
  accessLabel: string;
} {
  const role = normalizeMatch(rawRole);

  if (!role || role === 'operator' || role === 'ruta') {
    return { allowed: false, allowedAreas: [], accessLabel: 'Sin acceso' };
  }

  if (role === 'admin' || role === 'gerencia') {
    return { allowed: true, allowedAreas: 'ALL', accessLabel: 'Todos los formatos' };
  }

  if (role === 'supervisor_produccion') {
    return {
      allowed: true,
      allowedAreas: ['recepcion', 'planta'],
      accessLabel: 'Recepción y Operación de Planta',
    };
  }

  if (role === 'compras') {
    return {
      allowed: true,
      allowedAreas: ['recepcion'],
      accessLabel: 'Recepción e Insumos',
    };
  }

  if (role === 'produccion' || role === 'produccion_linea') {
    return {
      allowed: true,
      allowedAreas: ['planta'],
      accessLabel: 'Operación de Planta',
    };
  }

  if (role === 'supervisor_rutas' || role === 'supervisor') {
    return {
      allowed: true,
      allowedAreas: ['clientes'],
      accessLabel: 'Revisión de Clientes',
    };
  }

  if (role === 'rh' || role === 'recursos_humanos' || role === 'auxiliar_contable') {
    return {
      allowed: true,
      allowedAreas: ['recepcion', 'planta', 'capacitacion', 'general'],
      accessLabel: 'Formatos Administrativos y Planta (sin clientes)',
    };
  }

  return { allowed: false, allowedAreas: [], accessLabel: 'Sin acceso' };
}

export function isItemAllowedForRole(item: FormatoFileItem, rawRole: string): boolean {
  const policy = getRoleAccessPolicy(rawRole);
  if (!policy.allowed) return false;
  if (policy.allowedAreas === 'ALL') return true;
  return policy.allowedAreas.includes(item.area);
}

interface CacheEntry {
  items: FormatoFileItem[];
  folders: string[];
  byId: Map<string, FormatoFileItem>;
  fetchedAt: number;
}

const CACHE_TTL_MS = 60 * 1000; // 1 minuto para reflejar archivos nuevos casi al instante
let _cache: CacheEntry | null = null;

const GOOGLE_EXPORT_MAP: Record<
  string,
  { exportMime: string; ext: string; category: FormatoFileItem['category'] }
> = {
  'application/vnd.google-apps.document': {
    exportMime: 'application/pdf',
    ext: 'pdf',
    category: 'pdf',
  },
  'application/vnd.google-apps.spreadsheet': {
    exportMime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    ext: 'xlsx',
    category: 'excel',
  },
  'application/vnd.google-apps.presentation': {
    exportMime: 'application/pdf',
    ext: 'pdf',
    category: 'presentation',
  },
  'application/vnd.google-apps.drawing': {
    exportMime: 'application/pdf',
    ext: 'pdf',
    category: 'image',
  },
};

function detectCategory(mimeType: string, name: string): {
  extension: string;
  category: FormatoFileItem['category'];
  isGoogleNative: boolean;
} {
  if (GOOGLE_EXPORT_MAP[mimeType]) {
    return {
      extension: GOOGLE_EXPORT_MAP[mimeType].ext,
      category: GOOGLE_EXPORT_MAP[mimeType].category,
      isGoogleNative: true,
    };
  }

  const lowerName = (name || '').toLowerCase();
  const dotIdx = lowerName.lastIndexOf('.');
  const ext = dotIdx > 0 ? lowerName.slice(dotIdx + 1) : '';

  if (mimeType === 'application/pdf' || ext === 'pdf') {
    return { extension: 'pdf', category: 'pdf', isGoogleNative: false };
  }
  if (
    mimeType.includes('spreadsheet') ||
    mimeType.includes('excel') ||
    ['xlsx', 'xls', 'csv'].includes(ext)
  ) {
    return { extension: ext || 'xlsx', category: 'excel', isGoogleNative: false };
  }
  if (
    mimeType.includes('wordprocessing') ||
    mimeType.includes('msword') ||
    ['docx', 'doc'].includes(ext)
  ) {
    return { extension: ext || 'docx', category: 'word', isGoogleNative: false };
  }
  if (
    mimeType.includes('presentation') ||
    mimeType.includes('powerpoint') ||
    ['pptx', 'ppt'].includes(ext)
  ) {
    return { extension: ext || 'pptx', category: 'presentation', isGoogleNative: false };
  }
  if (mimeType.startsWith('image/') || ['png', 'jpg', 'jpeg', 'webp'].includes(ext)) {
    return { extension: ext || 'png', category: 'image', isGoogleNative: false };
  }
  return { extension: ext || 'file', category: 'other', isGoogleNative: false };
}

function sanitizeDownloadFilename(name: string, fallbackExt: string): string {
  const cleaned = (name || 'formato')
    .replace(/[\\/:*?"<>|\r\n]+/g, '_')
    .trim();
  if (!cleaned) return `formato.${fallbackExt || 'bin'}`;
  const hasExt = /\.[a-z0-9]{2,5}$/i.test(cleaned);
  if (!hasExt && fallbackExt && fallbackExt !== 'file') {
    return `${cleaned}.${fallbackExt}`;
  }
  return cleaned;
}

async function listFolderRecursive(
  token: string,
  folderId: string,
  currentPath: string,
  depth: number,
  items: FormatoFileItem[],
  foldersSet: Set<string>
): Promise<void> {
  if (depth > 4) return;

  let pageToken: string | undefined;
  do {
    const q = encodeURIComponent(`'${folderId}' in parents and trashed = false`);
    const fields = encodeURIComponent(
      'nextPageToken,files(id,name,mimeType,size,modifiedTime,shortcutDetails)'
    );
    const url =
      `https://www.googleapis.com/drive/v3/files?q=${q}&fields=${fields}` +
      `&orderBy=folder,name&pageSize=100&supportsAllDrives=true&includeItemsFromAllDrives=true` +
      (pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : '');

    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${token}` },
    });

    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`Error consultando carpeta de Formatos en Google Drive (HTTP ${res.status}): ${errText.slice(0, 200)}`);
    }

    const data: any = await res.json();
    const files: any[] = Array.isArray(data.files) ? data.files : [];

    for (const f of files) {
      if (f.mimeType === 'application/vnd.google-apps.folder') {
        const subPath = currentPath ? `${currentPath} / ${f.name}` : f.name;
        await listFolderRecursive(token, f.id, subPath, depth + 1, items, foldersSet);
        continue;
      }

      // Resolver accesos directos a archivos dentro de Formatos
      let effectiveId = f.id;
      let effectiveMime = f.mimeType;
      if (
        f.mimeType === 'application/vnd.google-apps.shortcut' &&
        f.shortcutDetails?.targetId
      ) {
        if (f.shortcutDetails.targetMimeType === 'application/vnd.google-apps.folder') {
          const subPath = currentPath ? `${currentPath} / ${f.name}` : f.name;
          await listFolderRecursive(token, f.shortcutDetails.targetId, subPath, depth + 1, items, foldersSet);
          continue;
        }
        effectiveId = f.shortcutDetails.targetId;
        effectiveMime = f.shortcutDetails.targetMimeType || f.mimeType;
      }

      // Excluir estrictamente cualquier archivo que NO sea PDF (para evitar formatos editables como Excel/Word)
      const lowerName = String(f.name || '').toLowerCase();
      const isPdf = effectiveMime === 'application/pdf' || lowerName.endsWith('.pdf');
      if (!isPdf) {
        continue;
      }

      if (currentPath) {
        foldersSet.add(currentPath);
      }

      items.push({
        id: effectiveId,
        name: f.name,
        mimeType: 'application/pdf',
        size: Number(f.size || 0),
        modifiedTime: f.modifiedTime || '',
        folderPath: currentPath,
        extension: 'pdf',
        category: 'pdf',
        area: classifyFormatoArea(currentPath, f.name),
        isGoogleNative: false,
      });
    }

    pageToken = data.nextPageToken;
  } while (pageToken);
}

/**
 * Lista los formatos disponibles dentro de la carpeta oficial de Formatos (solo lectura).
 */
export async function listFormatosFiles(forceRefresh = false): Promise<{
  items: FormatoFileItem[];
  folders: string[];
  updatedAt: string;
}> {
  if (!forceRefresh && _cache && Date.now() - _cache.fetchedAt < CACHE_TTL_MS) {
    return {
      items: _cache.items,
      folders: _cache.folders,
      updatedAt: new Date(_cache.fetchedAt).toISOString(),
    };
  }

  const token = await getGoogleAccessToken(DRIVE_READONLY_SCOPES);
  const items: FormatoFileItem[] = [];
  const foldersSet = new Set<string>();

  await listFolderRecursive(token, FORMATOS_DRIVE_FOLDER_ID, '', 0, items, foldersSet);

  // Reflejar la fecha más reciente del Análisis de Clientes 200d en el formato dinámico de Depuración
  const latestAnalysis = loadLocalClientAnalysis();
  if (latestAnalysis?.generatedAt) {
    for (const item of items) {
      if (isDepuracionClientesFormato(item)) {
        const analysisTime = new Date(latestAnalysis.generatedAt).getTime();
        const driveTime = item.modifiedTime ? new Date(item.modifiedTime).getTime() : 0;
        if (analysisTime > driveTime) {
          item.modifiedTime = latestAnalysis.generatedAt;
        }
      }
    }
  }

  items.sort((a, b) => {
    if (a.folderPath !== b.folderPath) return a.folderPath.localeCompare(b.folderPath, 'es');
    return a.name.localeCompare(b.name, 'es');
  });

  const byId = new Map<string, FormatoFileItem>();
  items.forEach((item) => byId.set(item.id, item));

  const now = Date.now();
  _cache = {
    items,
    folders: Array.from(foldersSet).sort((a, b) => a.localeCompare(b, 'es')),
    byId,
    fetchedAt: now,
  };

  return {
    items: _cache.items,
    folders: _cache.folders,
    updatedAt: new Date(now).toISOString(),
  };
}

/**
 * Lista los formatos PDF disponibles filtrados estrictamente por el rol del usuario (solo lectura).
 */
export async function listFormatosFilesForRole(
  role: string,
  forceRefresh = false
): Promise<{
  items: FormatoFileItem[];
  folders: string[];
  updatedAt: string;
  accessLabel: string;
}> {
  const policy = getRoleAccessPolicy(role);
  if (!policy.allowed) {
    throw Object.assign(
      new Error('Acceso restringido: tu perfil no tiene permiso para consultar Formatos.'),
      { statusCode: 403 }
    );
  }

  const all = await listFormatosFiles(forceRefresh);
  const filteredItems = all.items.filter((item) => isItemAllowedForRole(item, role));
  const filteredFolders = Array.from(
    new Set(filteredItems.map((i) => i.folderPath).filter(Boolean))
  ).sort((a, b) => a.localeCompare(b, 'es'));

  return {
    items: filteredItems,
    folders: filteredFolders,
    updatedAt: all.updatedAt,
    accessLabel: policy.accessLabel,
  };
}

/**
 * Descarga de forma segura un archivo PDF perteneciente exclusivamente a la carpeta Formatos
 * y autorizado para el rol del solicitante.
 */
export async function downloadFormatoFile(
  fileId: string,
  role?: string
): Promise<{
  buffer: Buffer;
  contentType: string;
  filename: string;
}> {
  const cleanId = String(fileId || '').trim();
  if (!cleanId || !/^[a-zA-Z0-9_-]{10,100}$/.test(cleanId)) {
    throw Object.assign(new Error('Identificador de formato inválido.'), { statusCode: 400 });
  }

  if (role !== undefined) {
    const policy = getRoleAccessPolicy(role);
    if (!policy.allowed) {
      throw Object.assign(
        new Error('Acceso restringido: tu perfil no tiene permiso para descargar Formatos.'),
        { statusCode: 403 }
      );
    }
  }

  // Asegurar que el fileId pertenezca estrictamente a la carpeta Formatos
  if (!_cache || !_cache.byId.has(cleanId)) {
    await listFormatosFiles(true);
  }
  const item = _cache?.byId.get(cleanId);
  if (!item) {
    throw Object.assign(new Error('Formato PDF no encontrado dentro de la carpeta autorizada.'), { statusCode: 404 });
  }
  if (item.mimeType !== 'application/pdf' && item.extension !== 'pdf') {
    throw Object.assign(new Error('Solo se permite la descarga de formatos en PDF.'), { statusCode: 403 });
  }
  if (role !== undefined && !isItemAllowedForRole(item, role)) {
    throw Object.assign(
      new Error('Acceso restringido: este formato no está autorizado para tu rol.'),
      { statusCode: 403 }
    );
  }

  // Formato dinámico auto-actualizable (Domingos 12:00 PM / 200 días + Zonas Apagadas):
  // Siempre entrega el PDF recién generado con el corte más reciente del Análisis de Clientes.
  if (isDepuracionClientesFormato(item)) {
    try {
      const analysis = loadLocalClientAnalysis();
      if (analysis) {
        const pdfBuffer = await generateClientAnalysisPdfBuffer(analysis);
        return {
          buffer: pdfBuffer,
          contentType: 'application/pdf',
          filename: sanitizeDownloadFilename(item.name, 'pdf'),
        };
      }
    } catch (pdfErr: any) {
      console.warn('[formatosDriveService] Aviso generando PDF dinámico de Depuración, usando respaldo Drive:', pdfErr.message);
    }
  }

  const token = await getGoogleAccessToken(DRIVE_READONLY_SCOPES);
  const downloadUrl = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(cleanId)}?alt=media&supportsAllDrives=true`;
  const contentType = 'application/pdf';
  const filename = sanitizeDownloadFilename(item.name, 'pdf');

  const res = await fetch(downloadUrl, {
    headers: { Authorization: `Bearer ${token}` },
  });

  if (!res.ok) {
    const errText = await res.text();
    throw Object.assign(
      new Error(`No se pudo descargar el formato desde Google Drive (HTTP ${res.status}): ${errText.slice(0, 200)}`),
      { statusCode: 502 }
    );
  }

  const arrayBuffer = await res.arrayBuffer();
  return {
    buffer: Buffer.from(arrayBuffer),
    contentType,
    filename,
  };
}
