export interface Note2ImageItem {
  id: string;
  name: string;
  dataUrl: string;
  mediaId?: number;
}

export interface Note2RawMediaEntry {
  id: string;
  name: string;
  dataUrl?: string;
  mediaId?: number;
}

export interface ParsedNote2 {
  text: string;
  images: Note2ImageItem[];
  isStructured: boolean;
}

export interface ParsedNote2Raw {
  text: string;
  entries: Note2RawMediaEntry[];
  isStructured: boolean;
}

const NOTE2_MARKER_KEY = '_meridianNote2' as const;
const SAFE_RASTER_DATA_URL_RE = /^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i;
const ALLOWED_IMAGE_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/gif',
]);

export const MAX_NOTE2_IMAGES = 10;
const MAX_RAW_IMAGE_BYTES = 12 * 1024 * 1024;
const MAX_IMAGE_DIMENSION = 1024;
const SMALL_IMAGE_PASSTHROUGH_BYTES = 80 * 1024;

export function isValidNote2ImageDataUrl(url: unknown): url is string {
  return typeof url === 'string' && SAFE_RASTER_DATA_URL_RE.test(url.trim());
}

/**
 * Computes a deterministic 128-bit content hash + string length for deduplicating
 * identical image dataUrls into tblMediaAssets.
 */
export function computeImageContentHash(dataUrl: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  let h3 = 0x243f6a88;
  let h4 = 0xb7e15162;

  for (let i = 0; i < dataUrl.length; i++) {
    const c = dataUrl.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ ((c + i) & 0xffff), 0x85ebca6b) >>> 0;
    h3 = (Math.imul(h3, 33) ^ c) >>> 0;
    h4 = Math.imul((h4 + c) ^ (i >>> 3), 0xc2b2ae35) >>> 0;
  }

  const hex = (n: number) => n.toString(16).padStart(8, '0');
  return `m_${dataUrl.length}_${hex(h1)}${hex(h2)}${hex(h3)}${hex(h4)}`;
}

export function extractMimeFromDataUrl(dataUrl: string): string {
  const match = /^data:(image\/[a-z0-9.+-]+);base64,/i.exec(dataUrl.trim());
  return match ? match[1].toLowerCase() : 'image/jpeg';
}

export function estimateDataUrlByteSize(dataUrl: string): number {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx < 0) return dataUrl.length;
  const b64Len = dataUrl.length - commaIdx - 1;
  return Math.max(0, Math.floor((b64Len * 3) / 4));
}

export function parseNote2Raw(raw: string | null | undefined): ParsedNote2Raw {
  const str = typeof raw === 'string' ? raw : '';
  const trimmed = str.trim();

  if (trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed) as Record<string, unknown>;
      if (parsed && parsed[NOTE2_MARKER_KEY] === 1 && Array.isArray(parsed.images)) {
        const text = typeof parsed.text === 'string' ? parsed.text : '';
        const entries: Note2RawMediaEntry[] = [];
        for (let i = 0; i < parsed.images.length; i++) {
          const item = parsed.images[i] as Record<string, unknown> | null;
          if (!item) continue;

          const validDataUrl = isValidNote2ImageDataUrl(item.dataUrl)
            ? item.dataUrl.trim()
            : undefined;
          const validMediaId =
            typeof item.mediaId === 'number' &&
            Number.isInteger(item.mediaId) &&
            item.mediaId > 0
              ? item.mediaId
              : undefined;

          if (!validDataUrl && validMediaId === undefined) continue;

          const id =
            typeof item.id === 'string' && item.id.trim()
              ? item.id.trim()
              : `img_${i + 1}`;
          const name =
            typeof item.name === 'string' && item.name.trim()
              ? item.name.trim().slice(0, 120)
              : `image_${i + 1}.jpg`;

          entries.push({
            id,
            name,
            ...(validDataUrl ? { dataUrl: validDataUrl } : {}),
            ...(validMediaId !== undefined ? { mediaId: validMediaId } : {}),
          });
        }
        return { text, entries, isStructured: true };
      }
    } catch {
      // Fall back to legacy plain-text Note2
    }
  }

  return { text: str, entries: [], isStructured: false };
}

export function parseNote2Value(raw: string | null | undefined): ParsedNote2 {
  const parsedRaw = parseNote2Raw(raw);
  if (!parsedRaw.isStructured) {
    return { text: parsedRaw.text, images: [], isStructured: false };
  }
  const images: Note2ImageItem[] = [];
  for (const entry of parsedRaw.entries) {
    if (!entry.dataUrl) continue;
    images.push({
      id: entry.id,
      name: entry.name,
      dataUrl: entry.dataUrl,
      ...(entry.mediaId !== undefined ? { mediaId: entry.mediaId } : {}),
    });
  }
  return { text: parsedRaw.text, images, isStructured: true };
}

export function serializeNote2Value(text: string, images: Note2ImageItem[]): string {
  const cleanText = text.trim();
  const validImages = images.filter((img) => isValidNote2ImageDataUrl(img.dataUrl));

  if (validImages.length === 0) {
    return cleanText;
  }

  return JSON.stringify({
    [NOTE2_MARKER_KEY]: 1,
    text: cleanText,
    images: validImages.map((img) => ({
      id: img.id,
      name: img.name.slice(0, 120),
      dataUrl: img.dataUrl,
      ...(img.mediaId !== undefined && img.mediaId > 0 ? { mediaId: img.mediaId } : {}),
    })),
  });
}

export function serializeNote2MediaRefs(
  text: string,
  refs: Array<{ id: string; name: string; mediaId: number }>
): string {
  const cleanText = text.trim();
  const validRefs = refs.filter((r) => Number.isInteger(r.mediaId) && r.mediaId > 0);
  if (validRefs.length === 0) {
    return cleanText;
  }
  return JSON.stringify({
    [NOTE2_MARKER_KEY]: 1,
    text: cleanText,
    images: validRefs.map((r) => ({
      id: r.id,
      name: r.name.slice(0, 120),
      mediaId: r.mediaId,
    })),
  });
}

export function hydrateNote2FromMediaMap(
  raw: string | null | undefined,
  mediaMap: Map<number, string>
): string {
  const parsed = parseNote2Raw(raw);
  if (!parsed.isStructured || parsed.entries.length === 0) {
    return typeof raw === 'string' ? raw : '';
  }

  let changed = false;
  const hydratedImages: Note2ImageItem[] = [];
  for (const entry of parsed.entries) {
    if (entry.dataUrl) {
      hydratedImages.push({
        id: entry.id,
        name: entry.name,
        dataUrl: entry.dataUrl,
        ...(entry.mediaId !== undefined ? { mediaId: entry.mediaId } : {}),
      });
    } else if (entry.mediaId !== undefined) {
      const resolvedUrl = mediaMap.get(entry.mediaId);
      if (resolvedUrl && isValidNote2ImageDataUrl(resolvedUrl)) {
        changed = true;
        hydratedImages.push({
          id: entry.id,
          name: entry.name,
          dataUrl: resolvedUrl,
          mediaId: entry.mediaId,
        });
      }
    }
  }

  if (!changed && hydratedImages.length === parsed.entries.length) {
    return typeof raw === 'string' ? raw : '';
  }
  return serializeNote2Value(parsed.text, hydratedImages);
}

export function getNote2PlainTextSummary(raw: string | null | undefined): string {
  const parsed = parseNote2Raw(raw);
  const cleanText = parsed.text.trim();
  if (parsed.entries.length === 0) {
    return cleanText;
  }
  const imgTag = `[${parsed.entries.length} image${parsed.entries.length === 1 ? '' : 's'}]`;
  return cleanText ? `${cleanText} ${imgTag}` : imgTag;
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error(`Unable to read "${file.name}".`));
      }
    };
    reader.onerror = () => reject(new Error(`Unable to read "${file.name}".`));
    reader.readAsDataURL(file);
  });
}

function compressRasterDataUrl(file: File, rawDataUrl: string): Promise<string> {
  if (file.type === 'image/gif' && file.size <= 512 * 1024 && isValidNote2ImageDataUrl(rawDataUrl)) {
    return Promise.resolve(rawDataUrl);
  }
  if (file.size <= SMALL_IMAGE_PASSTHROUGH_BYTES && isValidNote2ImageDataUrl(rawDataUrl)) {
    return Promise.resolve(rawDataUrl);
  }

  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      try {
        const srcW = img.naturalWidth || img.width;
        const srcH = img.naturalHeight || img.height;
        if (!srcW || !srcH) {
          reject(new Error(`"${file.name}" has invalid image dimensions.`));
          return;
        }
        const scale = Math.min(1, MAX_IMAGE_DIMENSION / Math.max(srcW, srcH));
        const targetW = Math.max(1, Math.round(srcW * scale));
        const targetH = Math.max(1, Math.round(srcH * scale));

        const canvas = document.createElement('canvas');
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          if (isValidNote2ImageDataUrl(rawDataUrl)) {
            resolve(rawDataUrl);
            return;
          }
          reject(new Error(`Unable to process "${file.name}".`));
          return;
        }
        ctx.drawImage(img, 0, 0, targetW, targetH);

        const targetMime = file.type === 'image/png' ? 'image/webp' : 'image/jpeg';
        let compressed = canvas.toDataURL(targetMime, 0.78);
        if (!isValidNote2ImageDataUrl(compressed)) {
          compressed = canvas.toDataURL('image/jpeg', 0.78);
        }
        if (!isValidNote2ImageDataUrl(compressed)) {
          reject(new Error(`"${file.name}" could not be encoded safely.`));
          return;
        }
        resolve(compressed);
      } catch {
        reject(new Error(`Failed to process image "${file.name}".`));
      }
    };
    img.onerror = () => reject(new Error(`"${file.name}" could not be decoded as an image.`));
    img.src = rawDataUrl;
  });
}

function generateImageId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `img_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

export function extractImageFilesFromClipboard(clipboardData: DataTransfer | null): File[] {
  if (!clipboardData) return [];
  const extracted: File[] = [];
  const stamp = new Date().toISOString().slice(11, 19).replace(/:/g, '');

  if (clipboardData.items && clipboardData.items.length > 0) {
    for (let i = 0; i < clipboardData.items.length; i++) {
      const item = clipboardData.items[i];
      if (item.kind === 'file' && item.type.toLowerCase().startsWith('image/')) {
        const rawFile = item.getAsFile();
        if (!rawFile) continue;
        const ext =
          rawFile.type === 'image/png'
            ? 'png'
            : rawFile.type === 'image/webp'
              ? 'webp'
              : rawFile.type === 'image/gif'
                ? 'gif'
                : 'jpg';
        const hasGenericName = !rawFile.name || /^image\.(png|jpe?g|webp|gif)$/i.test(rawFile.name);
        const fileName = hasGenericName
          ? `pasted_image_${stamp}_${extracted.length + 1}.${ext}`
          : rawFile.name;
        extracted.push(
          hasGenericName
            ? new File([rawFile], fileName, { type: rawFile.type })
            : rawFile
        );
      }
    }
  }

  if (extracted.length === 0 && clipboardData.files && clipboardData.files.length > 0) {
    for (let i = 0; i < clipboardData.files.length; i++) {
      const f = clipboardData.files[i];
      if (f.type.toLowerCase().startsWith('image/')) {
        extracted.push(f);
      }
    }
  }

  return extracted;
}

export async function processDroppedImageFiles(
  fileList: FileList | File[],
  existingCount: number
): Promise<{ items: Note2ImageItem[]; warnings: string[] }> {
  const files = Array.from(fileList);
  const warnings: string[] = [];
  const items: Note2ImageItem[] = [];

  let remainingSlots = Math.max(0, MAX_NOTE2_IMAGES - existingCount);
  if (remainingSlots === 0) {
    warnings.push(`Maximum of ${MAX_NOTE2_IMAGES} images per transaction reached.`);
    return { items, warnings };
  }

  for (const file of files) {
    if (remainingSlots <= 0) {
      warnings.push(`Skipped extra images beyond the ${MAX_NOTE2_IMAGES}-image limit.`);
      break;
    }

    const mime = (file.type || '').toLowerCase();
    if (!ALLOWED_IMAGE_MIME_TYPES.has(mime)) {
      warnings.push(`Skipped "${file.name}" (only PNG, JPG, WebP, and GIF images are supported).`);
      continue;
    }

    if (file.size > MAX_RAW_IMAGE_BYTES) {
      warnings.push(`Skipped "${file.name}" (exceeds 12 MB raw file limit).`);
      continue;
    }

    try {
      const rawDataUrl = await readFileAsDataUrl(file);
      const dataUrl = await compressRasterDataUrl(file, rawDataUrl);
      items.push({
        id: generateImageId(),
        name: file.name || 'image.jpg',
        dataUrl,
      });
      remainingSlots -= 1;
    } catch (err) {
      warnings.push(err instanceof Error ? err.message : `Failed to attach "${file.name}".`);
    }
  }

  return { items, warnings };
}
