export const MAX_PRODUCT_PHOTO_EDGE = 800;
export const MAX_PRODUCT_PHOTO_BYTES = 18_500;
export const MAX_PRODUCT_PHOTO_DATA_URL_CHARS = 28_000;

export function estimateBase64Bytes(dataUrl: string): number {
  const commaIdx = dataUrl.indexOf(',');
  const base64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
  const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((base64.length * 3) / 4) - padding);
}

export function sanitizeProductPhotoDataUrl(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  if (/^\/(r2|assets|api\/media)\//i.test(trimmed)) {
    return trimmed.slice(0, 1024);
  }
  if (/^https?:\/\/\S+$/i.test(trimmed)) {
    if (/\.svg(\?|$)/i.test(trimmed)) return undefined;
    return trimmed.slice(0, 1024);
  }
  if (!/^data:image\/(webp|jpeg|jpg|png|gif);base64,[A-Za-z0-9+/=]+$/i.test(trimmed)) {
    return undefined;
  }
  if (trimmed.length > MAX_PRODUCT_PHOTO_DATA_URL_CHARS) {
    return undefined;
  }
  return trimmed;
}

export function pickCompressedDimensionSteps(
  srcWidth: number,
  srcHeight: number,
  maxEdge = MAX_PRODUCT_PHOTO_EDGE
): Array<{ width: number; height: number; qualities: number[] }> {
  const safeW = Math.max(1, Math.round(srcWidth));
  const safeH = Math.max(1, Math.round(srcHeight));
  const edges = [maxEdge, 640, 480, 360, 280, 220, 160, 120].filter(
    (edge, idx, arr) => idx === 0 || edge < arr[idx - 1]
  );
  return edges.map((edge, idx) => {
    const scale = Math.min(1, edge / Math.max(safeW, safeH));
    return {
      width: Math.max(1, Math.round(safeW * scale)),
      height: Math.max(1, Math.round(safeH * scale)),
      qualities:
        idx === 0
          ? [0.85, 0.74, 0.6, 0.45]
          : idx <= 3
            ? [0.64, 0.5, 0.38]
            : [0.5, 0.36, 0.24, 0.16],
    };
  });
}

export function sanitizeCustomFields(
  raw: unknown,
  maxEntries = 14,
  maxValLen = 120
): Record<string, string> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const out: Record<string, string> = {};
  let count = 0;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (count >= maxEntries) break;
    const key = String(k || '').trim().slice(0, 48);
    const val = String(v ?? '').trim().slice(0, maxValLen);
    if (!key || !val) continue;
    out[key] = val;
    count += 1;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

interface DecodedImageSource {
  source: CanvasImageSource;
  width: number;
  height: number;
  cleanup: () => void;
}

export async function decodeImageSource(file: Blob): Promise<DecodedImageSource> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file);
      if (bitmap.width > 0 && bitmap.height > 0) {
        return {
          source: bitmap,
          width: bitmap.width,
          height: bitmap.height,
          cleanup: () => {
            try {
              bitmap.close();
            } catch {
              // ignore
            }
          },
        };
      }
      bitmap.close();
    } catch {
      // Fall back to HTMLImageElement decoding below
    }
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not decode selected product image.'));
      el.src = objectUrl;
    });
    return {
      source: img,
      width: img.naturalWidth || img.width || MAX_PRODUCT_PHOTO_EDGE,
      height: img.naturalHeight || img.height || MAX_PRODUCT_PHOTO_EDGE,
      cleanup: () => {
        URL.revokeObjectURL(objectUrl);
      },
    };
  } catch (err) {
    URL.revokeObjectURL(objectUrl);
    throw err;
  }
}

function renderCanvasForMime(
  ctx: CanvasRenderingContext2D,
  source: CanvasImageSource,
  width: number,
  height: number,
  mime: string
) {
  ctx.clearRect(0, 0, width, height);
  if (mime === 'image/jpeg') {
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, width, height);
  }
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, 0, 0, width, height);
}

async function sha256FromDataUrl(dataUrl: string): Promise<string> {
  try {
    const resp = await fetch(dataUrl);
    const blob = await resp.blob();
    return sha256HexOfBlob(blob);
  } catch {
    const comma = dataUrl.indexOf(',');
    const raw = comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl;
    return sha256HexOfBlob(new Blob([raw]));
  }
}

export async function compressProductPhotoHd(
  file: Blob,
  opts?: { maxEdge?: number; maxBytes?: number }
): Promise<{
  dataUrl: string;
  sha256: string;
  width: number;
  height: number;
  bytes: number;
  mime: string;
}> {
  const maxEdge = opts?.maxEdge ?? MAX_PRODUCT_PHOTO_EDGE;
  const maxBytes = opts?.maxBytes ?? MAX_PRODUCT_PHOTO_BYTES;

  const decoded = await decodeImageSource(file);
  try {
    const steps = pickCompressedDimensionSteps(decoded.width, decoded.height, maxEdge);

    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Browser image compression context unavailable.');
    }

    let bestDataUrl = '';
    let bestBytes = Number.POSITIVE_INFINITY;
    let bestWidth = steps[0].width;
    let bestHeight = steps[0].height;
    let bestMime = 'image/webp';

    const mimes = ['image/webp', 'image/jpeg'];
    for (const step of steps) {
      canvas.width = step.width;
      canvas.height = step.height;

      for (const mime of mimes) {
        renderCanvasForMime(ctx, decoded.source, step.width, step.height, mime);
        for (const q of step.qualities) {
          const url = canvas.toDataURL(mime, q);
          if (!url.startsWith(`data:${mime}`)) continue;
          const bytes = estimateBase64Bytes(url);
          if (bytes < bestBytes) {
            bestDataUrl = url;
            bestBytes = bytes;
            bestWidth = step.width;
            bestHeight = step.height;
            bestMime = mime;
          }
          if (bytes <= maxBytes && url.length <= MAX_PRODUCT_PHOTO_DATA_URL_CHARS) {
            const sha256 = await sha256FromDataUrl(url);
            return {
              dataUrl: url,
              sha256,
              width: step.width,
              height: step.height,
              bytes,
              mime,
            };
          }
        }
      }
    }

    if (!bestDataUrl || bestDataUrl.length > MAX_PRODUCT_PHOTO_DATA_URL_CHARS) {
      throw new Error('Photo could not be compressed below sync limit.');
    }

    const sha256 = await sha256FromDataUrl(bestDataUrl);
    return {
      dataUrl: bestDataUrl,
      sha256,
      width: bestWidth,
      height: bestHeight,
      bytes: bestBytes,
      mime: bestMime,
    };
  } finally {
    decoded.cleanup();
  }
}

export async function sha256HexOfBlob(blob: Blob): Promise<string> {
  const buf = await blob.arrayBuffer();
  if (typeof crypto !== 'undefined' && crypto.subtle?.digest) {
    const hash = await crypto.subtle.digest('SHA-256', buf);
    return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join('');
  }
  const view = new Uint8Array(buf);
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < view.length; i += 1) {
    h1 = Math.imul(h1 ^ view[i], 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ view[i], 0x85ebca6b) >>> 0;
  }
  return `${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
}

export const MAX_R2_MEDIA_WEBP_BYTES = 80 * 1024;
export const MAX_INLINE_PRODUCT_WEBP_BYTES = 15 * 1024;
export const MAX_INLINE_BANNER_WEBP_BYTES = 35 * 1024;

/**
 * Client-side WebP compression (<80KB, max 800x800 product / 1200x400 banner,
 * or strict <=15KB 300x300 / <=35KB 600x200 for no-card D1_INLINE_WEBP default).
 */
export async function compressToWebpUnderLimit(
  file: Blob,
  opts?: { kind?: 'product' | 'banner'; maxBytes?: number; maxWidth?: number; maxHeight?: number }
): Promise<{
  blob: Blob;
  dataUrl: string;
  sha256: string;
  width: number;
  height: number;
  bytes: number;
  mime: string;
}> {
  const kind = opts?.kind || 'product';
  const maxBytes = opts?.maxBytes ?? MAX_R2_MEDIA_WEBP_BYTES;
  const maxW = opts?.maxWidth ?? (kind === 'banner' ? 1200 : 800);
  const maxH = opts?.maxHeight ?? (kind === 'banner' ? 400 : 800);

  const decoded = await decodeImageSource(file);
  try {
    const natW = Math.max(1, decoded.width || maxW);
    const natH = Math.max(1, decoded.height || maxH);
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Image compression context unavailable.');

    const scaleSteps = [1, 0.85, 0.72, 0.58, 0.45, 0.35, 0.25, 0.18];
    const qualitySteps = [0.82, 0.72, 0.6, 0.48, 0.36, 0.28, 0.2];
    let bestUrl = '';
    let bestBytes = Number.POSITIVE_INFINITY;
    let bestW = maxW;
    let bestH = maxH;
    let bestMime = 'image/webp';

    for (const factor of scaleSteps) {
      const baseScale = Math.min(1, maxW / natW, maxH / natH) * factor;
      const targetW = Math.max(32, Math.round(natW * baseScale));
      const targetH = Math.max(32, Math.round(natH * baseScale));
      canvas.width = targetW;
      canvas.height = targetH;

      for (const mime of ['image/webp', 'image/jpeg']) {
        renderCanvasForMime(ctx, decoded.source, targetW, targetH, mime);
        for (const q of qualitySteps) {
          const url = canvas.toDataURL(mime, q);
          if (!url.startsWith(`data:${mime}`)) continue;
          const bytes = estimateBase64Bytes(url);
          if (bytes < bestBytes) {
            bestUrl = url;
            bestBytes = bytes;
            bestW = targetW;
            bestH = targetH;
            bestMime = mime;
          }
          if (bytes <= maxBytes) {
            const resp = await fetch(url);
            const blob = await resp.blob();
            const sha256 = await sha256HexOfBlob(blob);
            return {
              blob,
              dataUrl: url,
              sha256,
              width: targetW,
              height: targetH,
              bytes: blob.size || bytes,
              mime,
            };
          }
        }
      }
    }

    if (!bestUrl || bestBytes > maxBytes + 4096) {
      throw new Error(`Image could not be compressed under ${Math.round(maxBytes / 1024)}KB WebP target.`);
    }
    const resp = await fetch(bestUrl);
    const blob = await resp.blob();
    const sha256 = await sha256HexOfBlob(blob);
    return {
      blob,
      dataUrl: bestUrl,
      sha256,
      width: bestW,
      height: bestH,
      bytes: blob.size || bestBytes,
      mime: bestMime,
    };
  } finally {
    decoded.cleanup();
  }
}

export async function compressInlineWebpProduct(file: Blob) {
  return compressToWebpUnderLimit(file, {
    kind: 'product',
    maxWidth: 300,
    maxHeight: 300,
    maxBytes: MAX_INLINE_PRODUCT_WEBP_BYTES,
  });
}

export async function compressInlineWebpBanner(file: Blob) {
  return compressToWebpUnderLimit(file, {
    kind: 'banner',
    maxWidth: 600,
    maxHeight: 200,
    maxBytes: MAX_INLINE_BANNER_WEBP_BYTES,
  });
}

export async function compressMediaForStorageMode(
  file: Blob,
  kind: 'product' | 'banner',
  storageMode?: 'd1_inline_webp' | 'cloudflare_r2'
) {
  if (storageMode === 'cloudflare_r2') {
    return compressToWebpUnderLimit(file, {
      kind,
      maxBytes: MAX_R2_MEDIA_WEBP_BYTES,
    });
  }
  return kind === 'banner'
    ? compressInlineWebpBanner(file)
    : compressInlineWebpProduct(file);
}
