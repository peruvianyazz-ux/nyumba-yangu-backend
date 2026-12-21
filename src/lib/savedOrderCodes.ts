// Consumer-side list of shop-claim order codes, kept compactly on the device.
// One line per code: CODE|shop name|created ISO. Newest first, capped.

export interface SavedOrderCode {
  code: string;
  shop: string;
  createdAt: string;
}

export const SAVED_ORDER_CODES_KEY = 'maze_mall_order_codes_v1';
export const SAVED_ORDER_CODES_MAX = 40;

export function serializeOrderCodes(list: readonly SavedOrderCode[]): string {
  return list.map((c) => [c.code, c.shop.replace(/[|\n]/g, ' '), c.createdAt].join('|')).join('\n');
}

export function parseOrderCodes(raw: string | null | undefined): SavedOrderCode[] {
  if (!raw) return [];
  const out: SavedOrderCode[] = [];
  for (const line of raw.split('\n')) {
    const [code, shop, createdAt] = line.split('|');
    if (code && createdAt) out.push({ code, shop: shop ?? '', createdAt });
  }
  return out;
}

/** Adds new codes at the front, drops duplicates, and keeps only the newest SAVED_ORDER_CODES_MAX. */
export function mergeOrderCodes(existing: readonly SavedOrderCode[], added: readonly SavedOrderCode[]): SavedOrderCode[] {
  const seen = new Set<string>();
  const merged: SavedOrderCode[] = [];
  for (const c of [...added, ...existing]) {
    if (seen.has(c.code)) continue;
    seen.add(c.code);
    merged.push(c);
  }
  return merged.slice(0, SAVED_ORDER_CODES_MAX);
}

export function loadSavedOrderCodes(): SavedOrderCode[] {
  try {
    return parseOrderCodes(typeof localStorage === 'undefined' ? null : localStorage.getItem(SAVED_ORDER_CODES_KEY));
  } catch {
    return [];
  }
}

export function addSavedOrderCodes(added: readonly SavedOrderCode[]): SavedOrderCode[] {
  const next = mergeOrderCodes(loadSavedOrderCodes(), added);
  try {
    localStorage.setItem(SAVED_ORDER_CODES_KEY, serializeOrderCodes(next));
  } catch {
    /* storage full or unavailable: the codes stay visible for this session only */
  }
  return next;
}
