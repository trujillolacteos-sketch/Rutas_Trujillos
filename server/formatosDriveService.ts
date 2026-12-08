import { getGoogleAccessToken } from './googleCredentials.ts';

export const FORMATOS_DRIVE_FOLDER_ID =
  process.env.FORMATOS_DRIVE_FOLDER_ID || '1s1yiQiogQjQ3pYAHBkBoptDwF15QYyEO';

const DRIVE_READONLY_SCOPES = ['https://www.googleapis.com/auth/drive.readonly'];

export interface FormatoFileItem {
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
        foldersSet.add(subPath);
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
          foldersSet.add(subPath);
          await listFolderRecursive(token, f.shortcutDetails.targetId, subPath, depth + 1, items, foldersSet);
          continue;
        }
        effectiveId = f.shortcutDetails.targetId;
        effectiveMime = f.shortcutDetails.targetMimeType || f.mimeType;
      }

      // Ignorar Google Forms u otros tipos no descargables
      if (
        effectiveMime.startsWith('application/vnd.google-apps.') &&
        !GOOGLE_EXPORT_MAP[effectiveMime]
      ) {
        continue;
      }

      const { extension, category, isGoogleNative } = detectCategory(effectiveMime, f.name);
      items.push({
        id: effectiveId,
        name: f.name,
        mimeType: effectiveMime,
        size: Number(f.size || 0),
        modifiedTime: f.modifiedTime || '',
        folderPath: currentPath,
        extension,
        category,
        isGoogleNative,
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
 * Descarga de forma segura un archivo perteneciente exclusivamente a la carpeta Formatos.
 * Devuelve el binario listo para enviarse como Content-Disposition: attachment (solo descarga).
 */
export async function downloadFormatoFile(fileId: string): Promise<{
  buffer: Buffer;
  contentType: string;
  filename: string;
}> {
  const cleanId = String(fileId || '').trim();
  if (!cleanId || !/^[a-zA-Z0-9_-]{10,100}$/.test(cleanId)) {
    throw Object.assign(new Error('Identificador de formato inválido.'), { statusCode: 400 });
  }

  // Asegurar que el fileId pertenezca estrictamente a la carpeta Formatos
  if (!_cache || !_cache.byId.has(cleanId)) {
    await listFormatosFiles(true);
  }
  const item = _cache?.byId.get(cleanId);
  if (!item) {
    throw Object.assign(new Error('Formato no encontrado dentro de la carpeta autorizada.'), { statusCode: 404 });
  }

  const token = await getGoogleAccessToken(DRIVE_READONLY_SCOPES);
  const exportSpec = GOOGLE_EXPORT_MAP[item.mimeType];

  let downloadUrl: string;
  let contentType: string;
  let filename: string;

  if (exportSpec) {
    downloadUrl = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(cleanId)}/export?mimeType=${encodeURIComponent(exportSpec.exportMime)}&supportsAllDrives=true`;
    contentType = exportSpec.exportMime;
    filename = sanitizeDownloadFilename(item.name, exportSpec.ext);
  } else {
    downloadUrl = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(cleanId)}?alt=media&supportsAllDrives=true`;
    contentType = item.mimeType || 'application/octet-stream';
    filename = sanitizeDownloadFilename(item.name, item.extension);
  }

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
