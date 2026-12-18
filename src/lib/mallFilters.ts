import { BUSINESS_VERTICALS, type BusinessVerticalId } from '../shared/businessVerticals.ts';

export const MALL_LABELS = {
  all: 'All',
  businessType: 'Business type',
  verifiedStores: 'Verified stores',
  promosAndOffers: 'Promos & Offers',
  mallTitle: 'Maze Mall',
  exploreDeals: 'Explore deals',
  more: '...',
} as const;

export const POPULAR_BUSINESS_VERTICAL_IDS: readonly BusinessVerticalId[] = [
  'Shopping',
  'Electronics',
  'Fashion',
  'Food',
] as const;

export interface BusinessVerticalOption {
  id: BusinessVerticalId;
  label: string;
  gridLabel: string;
}

export function getBusinessVerticalOptions(): BusinessVerticalOption[] {
  return BUSINESS_VERTICALS.map((v) => ({
    id: v.id,
    label: v.shortLabel || v.gridLabel || v.id,
    gridLabel: v.gridLabel,
  }));
}

export function getPopularBusinessVerticalOptions(): BusinessVerticalOption[] {
  const byId = new Map(getBusinessVerticalOptions().map((o) => [o.id, o]));
  return POPULAR_BUSINESS_VERTICAL_IDS.map((id) => byId.get(id)).filter(
    (o): o is BusinessVerticalOption => Boolean(o)
  );
}

export function filterBusinessVerticals(
  options: readonly BusinessVerticalOption[],
  query: string
): BusinessVerticalOption[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...options];
  return options.filter(
    (o) =>
      o.id.toLowerCase().includes(q) ||
      o.label.toLowerCase().includes(q) ||
      o.gridLabel.toLowerCase().includes(q)
  );
}

export type MallSortValue =
  | 'recommended'
  | 'lowest_price'
  | 'biggest_discount'
  | 'nearest_store';

export const MALL_SORT_OPTIONS: readonly { value: MallSortValue; label: string }[] = [
  { value: 'recommended', label: 'Recommended' },
  { value: 'lowest_price', label: 'Lowest Price' },
  { value: 'biggest_discount', label: 'Biggest Discount' },
  { value: 'nearest_store', label: 'Nearest Store' },
] as const;
