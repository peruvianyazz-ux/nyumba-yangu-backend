export const MAX_PRODUCT_PHOTO_EDGE = 720;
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
  if (/^\/(r2|assets)\//i.test(trimmed)) {
    return trimmed.slice(0, 512);
  }
  if (/^https?:\/\/\S+$/i.test(trimmed)) {
    if (/\.svg(\?|$)/i.test(trimmed)) return undefined;
    return trimmed.slice(0, 512);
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
  const edges = [maxEdge, 600, 480, 360].filter((edge, idx, arr) => idx === 0 || edge < arr[idx - 1]);
  return edges.map((edge, idx) => {
    const scale = Math.min(1, edge / Math.max(safeW, safeH));
    return {
      width: Math.max(1, Math.round(safeW * scale)),
      height: Math.max(1, Math.round(safeH * scale)),
      qualities: idx === 0 ? [0.84, 0.72, 0.58, 0.45] : [0.64, 0.5, 0.38],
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

export async function compressProductPhotoHd(
  file: Blob,
  opts?: { maxEdge?: number; maxBytes?: number }
): Promise<{ dataUrl: string; width: number; height: number; bytes: number; mime: string }> {
  const maxEdge = opts?.maxEdge ?? MAX_PRODUCT_PHOTO_EDGE;
  const maxBytes = opts?.maxBytes ?? MAX_PRODUCT_PHOTO_BYTES;

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not decode selected product image.'));
      el.src = objectUrl;
    });

    const steps = pickCompressedDimensionSteps(
      img.naturalWidth || img.width || maxEdge,
      img.naturalHeight || img.height || maxEdge,
      maxEdge
    );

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
      ctx.clearRect(0, 0, step.width, step.height);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, 0, 0, step.width, step.height);

      for (const mime of mimes) {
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
            return {
              dataUrl: url,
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

    return {
      dataUrl: bestDataUrl,
      width: bestWidth,
      height: bestHeight,
      bytes: bestBytes,
      mime: bestMime,
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
