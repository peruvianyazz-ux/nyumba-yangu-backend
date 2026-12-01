import { getStockAvailabilityBadge } from './summaryCore.ts';
import type {
  ExtraCatalogItem,
  MarketPriceEntry,
  Product,
  ShoppingItem,
  StockDisplayMode,
  VendorListing,
} from './types.ts';

export function normalizeBarcode(raw?: string | null): string {
  if (!raw || typeof raw !== 'string') return '';
  const digits = raw.replace(/[^0-9]/g, '');
  if (digits.length >= 8 && digits.length <= 14) {
    return digits;
  }
  return '';
}

const STOP_WORDS = new Set([
  'the',
  'and',
  'with',
  'for',
  'pack',
  'packet',
  'pcs',
  'piece',
  'pieces',
  'bag',
  'bottle',
  'jar',
  'tin',
  'box',
  'sachet',
  'carton',
  'fresh',
  'pure',
]);

function normalizeToken(token: string): string {
  let clean = token.toLowerCase().replace(/[^a-z0-9.]/g, '');
  if (!clean) return '';

  // Normalize mass/volume units like 1000g -> 1kg, 2000ml -> 2l, 1ltr -> 1l
  const gMatch = clean.match(/^(\d+(?:\.\d+)?)(?:g|gm|gms|gram|grams)$/);
  if (gMatch) {
    const val = Number(gMatch[1]);
    if (val >= 1000 && val % 1000 === 0) return `${val / 1000}kg`;
    return `${val}g`;
  }
  const kgMatch = clean.match(/^(\d+(?:\.\d+)?)(?:kg|kgs|kilo|kilos)$/);
  if (kgMatch) return `${Number(kgMatch[1])}kg`;

  const mlMatch = clean.match(/^(\d+(?:\.\d+)?)(?:ml|mls)$/);
  if (mlMatch) {
    const val = Number(mlMatch[1]);
    if (val >= 1000 && val % 1000 === 0) return `${val / 1000}l`;
    return `${val}ml`;
  }
  const lMatch = clean.match(/^(\d+(?:\.\d+)?)(?:l|lt|ltr|ltrs|litre|litres|liter|liters)$/);
  if (lMatch) return `${Number(lMatch[1])}l`;

  return clean;
}

export function buildCanonicalProductTokens(
  name: string,
  brand?: string | null,
  unit?: string | null
): string[] {
  const combined = [brand || '', name || '', unit || '']
    .join(' ')
    // Split stuck numbers+units like "2 kg" -> "2kg", "500 ml" -> "500ml"
    .replace(/(\d+(?:\.\d+)?)\s+(kg|kgs|kilo|kilos|g|gm|gms|grams?|ml|mls|l|lt|ltrs?|litres?|liters?)\b/gi, '$1$2')
    .replace(/[-_/(),]+/g, ' ');

  const rawTokens = combined.split(/\s+/).filter(Boolean);
  const seen = new Set<string>();
  const out: string[] = [];

  for (const raw of rawTokens) {
    const norm = normalizeToken(raw);
    if (!norm || STOP_WORDS.has(norm) || seen.has(norm)) continue;
    seen.add(norm);
    out.push(norm);
  }

  out.sort((a, b) => a.localeCompare(b));
  return out;
}

export function buildCanonicalProductKey(
  name: string,
  brand?: string | null,
  unit?: string | null
): string {
  return buildCanonicalProductTokens(name, brand, unit).join('|');
}

export function canonicalTokenScore(aTokens: string[], bTokens: string[]): number {
  if (aTokens.length === 0 || bTokens.length === 0) return 0;
  const aSet = new Set(aTokens);
  const bSet = new Set(bTokens);
  let matches = 0;
  for (const tok of aSet) {
    if (bSet.has(tok)) matches++;
  }
  if (matches === 0) return 0;
  // Jaccard blended with query recall so short names ("Beans 1kg") match detailed names ("Yellow Beans 1kg Bag")
  const union = new Set([...aSet, ...bSet]).size;
  const jaccard = matches / union;
  const recall = matches / Math.min(aSet.size, bSet.size);
  return jaccard * 0.45 + recall * 0.55;
}

export interface StoreOfferComparison {
  listing: VendorListing;
  matchType: 'exact_barcode' | 'canonical_match';
  stockLabel: string;
  stockTone: 'ok' | 'warn' | 'err';
  inStock: boolean;
  displayMode: StockDisplayMode;
}

export interface CrowdPriceComparison {
  entry: MarketPriceEntry;
  matchType: 'exact_barcode' | 'canonical_match';
}

export interface ProductComparisonResult {
  canonicalHeader: {
    title: string;
    brand: string;
    unit: string;
    barcode: string;
    department: string;
    canonicalKey: string;
    lowestVendorPrice: number | null;
    inStockStoreCount: number;
  };
  storeOffers: StoreOfferComparison[];
  crowdOffers: CrowdPriceComparison[];
  catalogMatches: ExtraCatalogItem[];
}

export function formatVendorStockStatus(
  listing: Pick<VendorListing, 'units_remaining' | 'initial_stock' | 'stock_display_mode'>
): { label: string; tone: 'ok' | 'warn' | 'err'; inStock: boolean; mode: StockDisplayMode } {
  const remaining = Math.max(0, Number(listing.units_remaining) || 0);
  const mode: StockDisplayMode = listing.stock_display_mode === 'exact' ? 'exact' : 'relative';
  const badge = getStockAvailabilityBadge(remaining, listing.initial_stock, mode);

  if (mode === 'exact') {
    return {
      label: remaining > 0 ? `Stock left: ${remaining}` : 'Out of Stock',
      tone: remaining <= 0 ? 'err' : remaining <= 5 ? 'warn' : 'ok',
      inStock: remaining > 0,
      mode,
    };
  }

  const tone: 'ok' | 'warn' | 'err' =
    badge.tier === 'out' || badge.tier === 'critical'
      ? 'err'
      : badge.tier === 'moderate'
      ? 'warn'
      : 'ok';

  return {
    label: badge.label,
    tone,
    inStock: remaining > 0,
    mode,
  };
}

export function compareCatalogAndVendorPrices(params: {
  barcode?: string | null;
  queryName?: string | null;
  brand?: string | null;
  unit?: string | null;
  vendorListings: VendorListing[];
  marketPrices: MarketPriceEntry[];
  extraCatalog?: ExtraCatalogItem[];
  householdProducts?: Product[];
}): ProductComparisonResult {
  const cleanBarcode = normalizeBarcode(params.barcode);
  const queryTitle = (params.queryName || '').trim();
  const queryTokens = buildCanonicalProductTokens(queryTitle, params.brand, params.unit);

  // 1. Identify canonical product metadata if we only have barcode or catalog item
  const exactListing = cleanBarcode
    ? params.vendorListings.find((v) => normalizeBarcode(v.barcode) === cleanBarcode)
    : undefined;
  const exactCatalog = cleanBarcode
    ? (params.extraCatalog || []).find((c) => normalizeBarcode(c.barcode) === cleanBarcode)
    : undefined;
  const exactMarket = cleanBarcode
    ? params.marketPrices.find((m) => normalizeBarcode(m.barcode) === cleanBarcode)
    : undefined;

  const seedTitle =
    queryTitle ||
    exactListing?.product ||
    exactCatalog?.name ||
    exactMarket?.product ||
    (cleanBarcode ? `Barcode ${cleanBarcode}` : 'Product Lookup');
  const seedBrand =
    (params.brand || exactListing?.brand || exactCatalog?.brand || exactMarket?.brand || '').trim();
  const seedUnit =
    (params.unit || exactListing?.unit || exactCatalog?.unit || exactMarket?.unit || 'unit(s)').trim();

  const searchTokens =
    queryTokens.length > 0
      ? queryTokens
      : buildCanonicalProductTokens(seedTitle, seedBrand, seedUnit);

  // 2. Match vendor listings across exact barcode and canonical normalized names
  const matchedOffers: StoreOfferComparison[] = [];
  const seenVendorListingIds = new Set<string>();

  for (const listing of params.vendorListings) {
    if (seenVendorListingIds.has(listing.id)) continue;
    const listingBarcode = normalizeBarcode(listing.barcode);
    const isExactBarcode = Boolean(cleanBarcode && listingBarcode && listingBarcode === cleanBarcode);

    let isCanonical = false;
    if (!isExactBarcode && searchTokens.length > 0) {
      const listingTokens = buildCanonicalProductTokens(listing.product, listing.brand, listing.unit);
      const score = canonicalTokenScore(searchTokens, listingTokens);
      if (score >= 0.62) {
        isCanonical = true;
      } else if (
        listing.product.toLowerCase().includes(seedTitle.toLowerCase()) &&
        seedTitle.length >= 4
      ) {
        isCanonical = true;
      }
    }

    if (isExactBarcode || isCanonical) {
      seenVendorListingIds.add(listing.id);
      const stockStatus = formatVendorStockStatus(listing);
      matchedOffers.push({
        listing,
        matchType: isExactBarcode ? 'exact_barcode' : 'canonical_match',
        stockLabel: stockStatus.label,
        stockTone: stockStatus.tone,
        inStock: stockStatus.inStock,
        displayMode: stockStatus.mode,
      });
    }
  }

  // Sort strictly cheapest first (exact barcode tie-breaker, then in-stock first)
  matchedOffers.sort((a, b) => {
    if (a.listing.price !== b.listing.price) return a.listing.price - b.listing.price;
    if (a.matchType !== b.matchType) return a.matchType === 'exact_barcode' ? -1 : 1;
    if (a.inStock !== b.inStock) return a.inStock ? -1 : 1;
    return a.listing.shop_name.localeCompare(b.listing.shop_name);
  });

  // 3. Match crowd-sourced market prices
  const crowdOffers: CrowdPriceComparison[] = [];
  for (const entry of params.marketPrices) {
    const entryBarcode = normalizeBarcode(entry.barcode);
    const isExactBarcode = Boolean(cleanBarcode && entryBarcode && entryBarcode === cleanBarcode);
    let isCanonical = false;
    if (!isExactBarcode && searchTokens.length > 0) {
      const entryTokens = buildCanonicalProductTokens(entry.product, entry.brand, String(entry.unit || ''));
      if (canonicalTokenScore(searchTokens, entryTokens) >= 0.62) {
        isCanonical = true;
      }
    }
    if (isExactBarcode || isCanonical) {
      crowdOffers.push({
        entry,
        matchType: isExactBarcode ? 'exact_barcode' : 'canonical_match',
      });
    }
  }
  crowdOffers.sort((a, b) => a.entry.price - b.entry.price);

  // 4. Match reference catalog items
  const catalogMatches = (params.extraCatalog || []).filter((item) => {
    const itemBarcode = normalizeBarcode(item.barcode);
    if (cleanBarcode && itemBarcode && itemBarcode === cleanBarcode) return true;
    if (searchTokens.length === 0) return false;
    const itemTokens = buildCanonicalProductTokens(item.name, item.brand, item.unit);
    return canonicalTokenScore(searchTokens, itemTokens) >= 0.62;
  });

  const inStockOffers = matchedOffers.filter((o) => o.inStock);
  const lowestVendorPrice =
    inStockOffers.length > 0
      ? inStockOffers[0].listing.price
      : matchedOffers.length > 0
        ? matchedOffers[0].listing.price
        : null;

  const hhProduct = (params.householdProducts || []).find((p) => {
    const tokens = buildCanonicalProductTokens(p.name, p.brand);
    return searchTokens.length > 0 && canonicalTokenScore(searchTokens, tokens) >= 0.65;
  });

  return {
    canonicalHeader: {
      title: seedTitle,
      brand: seedBrand,
      unit: seedUnit,
      barcode: cleanBarcode || exactListing?.barcode || exactCatalog?.barcode || '',
      department:
        exactListing?.category || exactCatalog?.department || hhProduct?.category || 'Groceries',
      canonicalKey: buildCanonicalProductKey(seedTitle, seedBrand, seedUnit),
      lowestVendorPrice,
      inStockStoreCount: inStockOffers.length,
    },
    storeOffers: matchedOffers,
    crowdOffers,
    catalogMatches,
  };
}

export interface TripStockReadiness {
  totalItems: number;
  matchedInStock: number;
  lowStockCount: number;
  outOfStockCount: number;
  unmatchedCount: number;
  estTotalKes: number;
  label: string;
  tone: 'ok' | 'warn' | 'err' | 'neutral';
}

export function computeTripStockReadiness(
  tripItems: ShoppingItem[],
  vendorListings: VendorListing[]
): TripStockReadiness {
  const totalItems = tripItems.length;
  if (totalItems === 0) {
    return {
      totalItems: 0,
      matchedInStock: 0,
      lowStockCount: 0,
      outOfStockCount: 0,
      unmatchedCount: 0,
      estTotalKes: 0,
      label: 'Empty list — add items to check local stock',
      tone: 'neutral',
    };
  }

  let matchedInStock = 0;
  let lowStockCount = 0;
  let outOfStockCount = 0;
  let unmatchedCount = 0;
  let estTotalKes = 0;

  for (const item of tripItems) {
    const qty = Math.max(1, Number(item.qty) || 1);
    const itemTokens = buildCanonicalProductTokens(item.product, item.brand, item.unit);

    const matchingVendors = vendorListings.filter((v) => {
      const vTokens = buildCanonicalProductTokens(v.product, v.brand, v.unit);
      if (canonicalTokenScore(itemTokens, vTokens) >= 0.58) return true;
      return (
        item.product.trim().length >= 3 &&
        v.product.toLowerCase().includes(item.product.trim().toLowerCase())
      );
    });

    if (matchingVendors.length === 0) {
      unmatchedCount++;
      estTotalKes += Math.max(0, Number(item.est_price) || 0) * qty;
      continue;
    }

    const available = matchingVendors.filter((v) => Number(v.units_remaining) > 0);
    if (available.length === 0) {
      outOfStockCount++;
      estTotalKes += Math.max(0, Number(item.est_price) || matchingVendors[0].price) * qty;
      continue;
    }

    // Pick cheapest available store
    available.sort((a, b) => a.price - b.price);
    const best = available[0];
    estTotalKes += (Number(best.price) || Number(item.est_price) || 0) * qty;

    const status = formatVendorStockStatus(best);
    if (status.tone === 'warn' || status.tone === 'err') {
      lowStockCount++;
      matchedInStock++;
    } else {
      matchedInStock++;
    }
  }

  if (matchedInStock === 0 && outOfStockCount > 0) {
    return {
      totalItems,
      matchedInStock,
      lowStockCount,
      outOfStockCount,
      unmatchedCount,
      estTotalKes,
      label: `${outOfStockCount}/${totalItems} Out of Stock Nearby`,
      tone: 'err',
    };
  }

  if (matchedInStock === 0) {
    return {
      totalItems,
      matchedInStock,
      lowStockCount,
      outOfStockCount,
      unmatchedCount,
      estTotalKes,
      label: `${totalItems} item${totalItems === 1 ? '' : 's'} · No local store stock match yet`,
      tone: 'neutral',
    };
  }

  if (outOfStockCount > 0 || lowStockCount > 0) {
    const warnParts: string[] = [];
    if (lowStockCount > 0) warnParts.push(`${lowStockCount} Low Stock`);
    if (outOfStockCount > 0) warnParts.push(`${outOfStockCount} Out of Stock`);
    return {
      totalItems,
      matchedInStock,
      lowStockCount,
      outOfStockCount,
      unmatchedCount,
      estTotalKes,
      label: `${matchedInStock}/${totalItems} In Stock · ${warnParts.join(', ')}`,
      tone: outOfStockCount > 0 ? 'err' : 'warn',
    };
  }

  return {
    totalItems,
    matchedInStock,
    lowStockCount,
    outOfStockCount,
    unmatchedCount,
    estTotalKes,
    label: `${matchedInStock}/${totalItems} Items In Stock Nearby`,
    tone: 'ok',
  };
}
