export type StockLevel = 'in' | 'low' | 'out';

export const LOW_STOCK_THRESHOLD = 5;

/** Pure stock classifier: <=0 is out, <=threshold is low, otherwise in. Non-finite counts are treated as out. */
export function stockLevel(quantity: number | null | undefined, lowThreshold: number = LOW_STOCK_THRESHOLD): StockLevel {
  const q = Number(quantity);
  if (!Number.isFinite(q) || q <= 0) return 'out';
  return q <= lowThreshold ? 'low' : 'in';
}

export const STOCK_LEVEL_LABEL: Record<StockLevel, string> = {
  in: 'In stock',
  low: 'Low stock',
  out: 'Out of stock',
};

export const STOCK_LEVEL_COLOR_VAR: Record<StockLevel, string> = {
  in: 'var(--maze-stock-in, #16A34A)',
  low: 'var(--maze-stock-low, #F59E0B)',
  out: 'var(--maze-stock-out, #DC2626)',
};
