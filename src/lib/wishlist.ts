export const WISHLIST_STORAGE_KEY = 'maze_mall_wishlist_v1';
export const MAX_WISHLIST_ITEMS = 200;

export interface WishlistStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

let memoryWishlistFallback: string[] = [];

function normalizeWishlistIds(ids: unknown): string[] {
  if (!Array.isArray(ids)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of ids) {
    if (typeof item === 'string' && item.length > 0 && !seen.has(item)) {
      seen.add(item);
      out.push(item);
      if (out.length >= MAX_WISHLIST_ITEMS) break;
    }
  }
  return out;
}

function getDefaultStorage(): WishlistStorageLike | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage ?? null;
  } catch {
    return null;
  }
}

export function loadWishlistIds(storage: WishlistStorageLike | null = getDefaultStorage()): string[] {
  if (!storage) {
    return [...memoryWishlistFallback];
  }
  try {
    const raw = storage.getItem(WISHLIST_STORAGE_KEY);
    if (!raw) return [...memoryWishlistFallback];
    const parsed = JSON.parse(raw);
    const normalized = normalizeWishlistIds(parsed);
    memoryWishlistFallback = normalized;
    return normalized;
  } catch {
    return [...memoryWishlistFallback];
  }
}

export function saveWishlistIds(
  ids: string[],
  storage: WishlistStorageLike | null = getDefaultStorage()
): string[] {
  const normalized = normalizeWishlistIds(ids);
  memoryWishlistFallback = normalized;
  if (!storage) {
    return normalized;
  }
  try {
    storage.setItem(WISHLIST_STORAGE_KEY, JSON.stringify(normalized));
  } catch {
    // Storage unavailable or quota exceeded — in-memory fallback already updated.
  }
  return normalized;
}

export function toggleWishlistId(ids: string[], listingId: string): {
  next: string[];
  added: boolean;
} {
  const exists = ids.includes(listingId);
  const next = exists
    ? ids.filter((id) => id !== listingId)
    : normalizeWishlistIds([listingId, ...ids]);
  return { next, added: !exists };
}

export function resetWishlistMemoryFallback(): void {
  memoryWishlistFallback = [];
}
