import {
  computeEffectivePublicUnits,
  getStockAvailabilityBadge,
  resolveVisibleListingPrice,
} from './summaryCore.ts';
import type {
  ExtraCatalogItem,
  MarketPriceEntry,
  Product,
  Purchase,
  ShoppingItem,
  ShoppingTrip,
  SponsoredAd,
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
  'unit',
  'units',
  'each',
  'item',
  'bag',
  'bottle',
  'jar',
  'tin',
  'box',
  'sachet',
  'carton',
  'fresh',
  'pure',
  'grade',
  'original',
  'standard',
  'local',
]);

// Kenyan multilingual / retail synonym normalization at token level
const TOKEN_ALIASES: Record<string, string> = {
  // Swahili & Kenyan everyday equivalents
  mchele: 'rice',
  basmat: 'basmati',
  maharagwe: 'bean',
  beans: 'bean',
  ndengu: 'ndengu',
  dengu: 'ndengu',
  sukari: 'sugar',
  chumvi: 'salt',
  maziwa: 'milk',
  waru: 'potato',
  potatoes: 'potato',
  tomatoes: 'tomato',
  onions: 'onion',
  eggs: 'egg',
  mayai: 'egg',
  carrots: 'carrot',
  bananas: 'banana',
  avocados: 'avocado',
  oranges: 'orange',
  mangoes: 'mango',
  lemons: 'lemon',
  apples: 'apple',
  hoho: 'capsicum',
  dhania: 'coriander',
  kales: 'sukuma',
  kale: 'sukuma',
  simsim: 'sesame',
  // Retail plurals & variants
  shoes: 'shoe',
  sneakers: 'sneaker',
  boots: 'boot',
  sandals: 'sandal',
  slippers: 'slipper',
  shirts: 'shirt',
  trousers: 'trouser',
  shorts: 'short',
  socks: 'sock',
  dresses: 'dress',
  plates: 'plate',
  cups: 'cup',
  mugs: 'mug',
  spoons: 'spoon',
  forks: 'fork',
  knives: 'knife',
  sufurias: 'sufuria',
  Flasks: 'flask',
  flasks: 'flask',
  beds: 'bed',
  mattresses: 'mattress',
  chairs: 'chair',
  tables: 'table',
  sofas: 'sofa',
  sheets: 'sheet',
  bedsheets: 'sheet',
  duvets: 'duvet',
  blankets: 'blanket',
  pillows: 'pillow',
  curtains: 'curtain',
  mirrors: 'mirror',
  tiles: 'tile',
  bricks: 'brick',
  blocks: 'block',
  pipes: 'pipe',
  nails: 'nail',
  screws: 'screw',
  bulbs: 'bulb',
  chargers: 'charger',
  cables: 'cable',
  books: 'book',
  notebooks: 'notebook',
  pens: 'pen',
  pencils: 'pencil',
  pencils_: 'pencil',
  tents: 'tent',
  fares: 'fare',
};

function applyPhraseNormalizations(rawText: string): string {
  return rawText
    // Unite common multi-word Kenyan variants before token splitting
    .replace(/\b(?:maize\s+meal|sifted\s+maize\s+flour|unga\s+wa\s+ugali)\b/gi, 'maize flour')
    .replace(/\b(?:wheat\s+baking\s+flour|all[\s-]+purpose\s+wheat\s+flour)\b/gi, 'wheat flour')
    .replace(/\b(?:green\s+grams?)\b/gi, 'ndengu')
    .replace(/\b(?:sukuma\s+wiki|collard\s+greens?)\b/gi, 'sukuma')
    .replace(/\b(?:bed\s+sheets?)\b/gi, 'sheet')
    .replace(/\b(?:cooking\s+gas|lpg\s+gas)\b/gi, 'lpg gas')
    .replace(/\b(?:boda\s+boda)\b/gi, 'boda')
    .replace(/\b(?:tuk\s+tuk)\b/gi, 'tuktuk')
    .replace(/\b(?:maba?ti\s+iron\s+sheets?|iron\s+sheets?)\b/gi, 'mabati');
}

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

  if (TOKEN_ALIASES[clean]) {
    clean = TOKEN_ALIASES[clean];
  }
  return clean;
}

export function buildCanonicalProductTokens(
  name: string,
  brand?: string | null,
  unit?: string | null
): string[] {
  const combined = applyPhraseNormalizations([brand || '', name || '', unit || ''].join(' '))
    // Split stuck numbers+units like "2 kg" -> "2kg", "500 ml" -> "500ml"
    .replace(/(\d+(?:\.\d+)?)\s+(kg|kgs|kilo|kilos|g|gm|gms|grams?|ml|mls|l|lt|ltrs?|litres?|liters?)\b/gi, '$1$2')
    .replace(/[-_/(),.:·]+/g, ' ');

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

const KNOWN_CANONICAL_TITLES: ReadonlyArray<{ tokens: string[]; title: string }> = [
  { tokens: ['pishori', 'rice'], title: 'Pishori Rice' },
  { tokens: ['mwea', 'pishori', 'rice'], title: 'Mwea Pishori Rice' },
  { tokens: ['basmati', 'rice'], title: 'Basmati Rice' },
  { tokens: ['flour', 'maize'], title: 'Maize Flour (Unga)' },
  { tokens: ['flour', 'wheat'], title: 'Wheat Flour' },
  { tokens: ['cooking', 'oil'], title: 'Cooking Oil' },
  { tokens: ['brown', 'sugar'], title: 'Brown Cane Sugar' },
  { tokens: ['sugar', 'white'], title: 'White Sugar' },
  { tokens: ['bean', 'yellow'], title: 'Yellow Beans' },
  { tokens: ['bean', 'rosecoco'], title: 'Rosecoco Beans' },
  { tokens: ['ndengu'], title: 'Green Grams (Ndengu)' },
  { tokens: ['fresh', 'milk'], title: 'Fresh Milk' },
  { tokens: ['cement', '50kg'], title: 'Portland Cement 50kg' },
];

function toTitleCase(input: string): string {
  return input
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => (/^\d+(kg|g|ml|l|gb|tb|mm|cm|m)$/i.test(w) ? w.toLowerCase() : w[0].toUpperCase() + w.slice(1).toLowerCase()))
    .join(' ');
}

export function suggestCanonicalTitle(
  name: string,
  brand?: string | null,
  unit?: string | null
): {
  canonicalKey: string;
  baseKey: string;
  suggestedTitle: string;
} {
  const canonicalKey = buildCanonicalProductKey(name, brand, unit);
  const nameOnlyTokens = buildCanonicalProductTokens(name, null, null);
  const baseKey = nameOnlyTokens.join('|');
  for (const preset of KNOWN_CANONICAL_TITLES) {
    if (preset.tokens.every((t) => nameOnlyTokens.includes(t))) {
      return {
        canonicalKey,
        baseKey,
        suggestedTitle: preset.title,
      };
    }
  }
  return {
    canonicalKey,
    baseKey,
    suggestedTitle: toTitleCase(name || ''),
  };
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
    specs?: string;
    lowestVendorPrice: number | null;
    inStockStoreCount: number;
  };
  storeOffers: StoreOfferComparison[];
  crowdOffers: CrowdPriceComparison[];
  catalogMatches: ExtraCatalogItem[];
}

export function formatVendorStockStatus(
  listing: Pick<VendorListing, 'units_remaining' | 'initial_stock' | 'stock_display_mode' | 'safety_buffer'>
): { label: string; tone: 'ok' | 'warn' | 'err'; inStock: boolean; mode: StockDisplayMode } {
  const remaining = computeEffectivePublicUnits(Number(listing.units_remaining) || 0, listing.safety_buffer);
  const mode: StockDisplayMode = listing.stock_display_mode === 'exact' ? 'exact' : 'relative';
  const badge = getStockAvailabilityBadge(Number(listing.units_remaining) || 0, listing.initial_stock, mode, {
    safetyBuffer: listing.safety_buffer,
  });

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
  canonicalKey?: string | null;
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
  const targetCanonicalKey =
    (params.canonicalKey || '').trim() ||
    buildCanonicalProductKey(seedTitle, seedBrand, seedUnit);

  // 2. Match vendor listings across exact barcode, canonical_key, and normalized tokens
  const matchedOffers: StoreOfferComparison[] = [];
  const seenVendorListingIds = new Set<string>();

  for (const listing of params.vendorListings) {
    if (seenVendorListingIds.has(listing.id)) continue;
    const listingBarcode = normalizeBarcode(listing.barcode);
    const isExactBarcode = Boolean(cleanBarcode && listingBarcode && listingBarcode === cleanBarcode);

    let isCanonical = false;
    if (!isExactBarcode) {
      const listingKey =
        listing.canonical_key || buildCanonicalProductKey(listing.product, listing.brand, listing.unit);
      if (targetCanonicalKey && listingKey && listingKey === targetCanonicalKey) {
        isCanonical = true;
      } else if (searchTokens.length > 0) {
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

  // Sort strictly cheapest first (in-stock tie-breaker when same price, then exact barcode)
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
    if (targetCanonicalKey && item.canonical_key && item.canonical_key === targetCanonicalKey) return true;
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

  const specSummary =
    exactListing?.specs ||
    matchedOffers.find((o) => o.listing.specs)?.listing.specs ||
    exactCatalog?.specs ||
    catalogMatches.find((c) => c.specs)?.specs;

  return {
    canonicalHeader: {
      title: seedTitle,
      brand: seedBrand,
      unit: seedUnit,
      barcode: cleanBarcode || exactListing?.barcode || exactCatalog?.barcode || '',
      department:
        exactListing?.category || exactCatalog?.department || hhProduct?.category || 'Shopping',
      canonicalKey: targetCanonicalKey,
      ...(specSummary ? { specs: specSummary } : {}),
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
    const exactVendor = item.vendor_listing_id
      ? vendorListings.find((v) => v.id === item.vendor_listing_id)
      : undefined;

    if (exactVendor) {
      const effectiveExact = computeEffectivePublicUnits(exactVendor.units_remaining, exactVendor.safety_buffer);
      if (effectiveExact <= 0) {
        outOfStockCount++;
        estTotalKes += Math.max(0, Number(item.est_price) || exactVendor.price) * qty;
      } else {
        estTotalKes += (Number(exactVendor.price) || Number(item.est_price) || 0) * qty;
        const status = formatVendorStockStatus(exactVendor);
        if (status.tone === 'warn' || status.tone === 'err') {
          lowStockCount++;
        }
        matchedInStock++;
      }
      continue;
    }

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

    const available = matchingVendors.filter(
      (v) => computeEffectivePublicUnits(v.units_remaining, v.safety_buffer) > 0
    );
    if (available.length === 0) {
      outOfStockCount++;
      estTotalKes += Math.max(0, Number(item.est_price) || matchingVendors[0].price) * qty;
      continue;
    }

    // If user explicitly added from a store/listing with a price, prefer that store price unless cheapest matches
    const preferredNorm = (item.preferred_shop || '').trim().toLowerCase();
    const preferredMatch = preferredNorm
      ? available.find((v) => v.shop_name.toLowerCase() === preferredNorm)
      : undefined;

    available.sort((a, b) => a.price - b.price);
    const best = preferredMatch || available[0];
    const resolvedUnitPrice =
      preferredMatch || !(Number(item.est_price) > 0 && preferredNorm)
        ? Number(best.price) || Number(item.est_price) || 0
        : Number(item.est_price);
    estTotalKes += resolvedUnitPrice * qty;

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

export interface TripBudgetBreakdown {
  readiness: TripStockReadiness;
  itemsEstKes: number;
  oneWayFareKes: number;
  effectiveFareKes: number;
  roundTrip: boolean;
  totalCashNeededKes: number;
  routeSummary: string;
}

export function computeTripBudgetBreakdown(
  trip: ShoppingTrip,
  tripItems: ShoppingItem[],
  vendorListings: VendorListing[]
): TripBudgetBreakdown {
  const readiness = computeTripStockReadiness(tripItems, vendorListings);
  const itemsEstKes = Math.round(readiness.estTotalKes);
  const oneWayFareKes = Math.max(0, Math.round(Number(trip.est_fare_kes || 0)));
  const roundTrip = trip.round_trip !== false;
  const effectiveFareKes = oneWayFareKes > 0 ? (roundTrip ? oneWayFareKes * 2 : oneWayFareKes) : 0;
  const totalCashNeededKes = itemsEstKes + effectiveFareKes;

  const fromLabel = [trip.origin_town, trip.origin_county].filter(Boolean).join(', ');
  const toLabel = [trip.destination_town, trip.destination_county].filter(Boolean).join(', ');
  const routeSummary =
    fromLabel && toLabel
      ? `${fromLabel} -> ${toLabel}`
      : toLabel
      ? `Destination: ${toLabel}`
      : fromLabel
      ? `From: ${fromLabel}`
      : '';

  return {
    readiness,
    itemsEstKes,
    oneWayFareKes,
    effectiveFareKes,
    roundTrip,
    totalCashNeededKes,
    routeSummary,
  };
}

export interface TripCompletionItemInput {
  item: ShoppingItem;
  bought: boolean;
  qty?: number;
  unitPrice?: number;
  store?: string;
}

export interface TripCompletionResult {
  loggedPurchases: Purchase[];
  remainingShoppingItems: ShoppingItem[];
  itemsSubtotalKes: number;
}

export function buildPurchasesFromTripCompletion(params: {
  trip: ShoppingTrip;
  entries: TripCompletionItemInput[];
  allShoppingItems: ShoppingItem[];
  boughtDate: string;
  fallbackStore: string;
  username: string;
  includeFareEntry?: boolean;
  fareAmountKes?: number;
  idFactory?: () => string;
}): TripCompletionResult {
  const makeUid =
    params.idFactory ||
    (() => Math.random().toString(36).slice(2, 12));
  const boughtItemIds = new Set<string>();
  const loggedPurchases: Purchase[] = [];
  let itemsSubtotalKes = 0;

  for (const row of params.entries) {
    if (!row.bought) continue;
    boughtItemIds.add(row.item.id);
    const qty = Math.max(0.01, Number(row.qty ?? row.item.qty ?? 1) || 1);
    const unitPrice = Math.max(0, Number(row.unitPrice ?? row.item.est_price ?? 0) || 0);
    const store =
      (row.store ?? row.item.preferred_shop ?? params.fallbackStore ?? '').trim() ||
      params.trip.destination_town ||
      params.trip.title;
    itemsSubtotalKes += qty * unitPrice;

    loggedPurchases.push({
      id: makeUid(),
      product: row.item.product,
      ...(row.item.brand ? { brand: row.item.brand } : {}),
      bought: params.boughtDate,
      qty,
      unit: row.item.unit || 'unit(s)',
      unit_price: unitPrice,
      store,
      depleted: '',
      note: `Trip: ${params.trip.title}`,
      by: params.username,
      ...(row.item.image_url ? { image_url: row.item.image_url } : {}),
    });
  }

  const fareKes = Math.max(0, Math.round(Number(params.fareAmountKes || 0) || 0));
  if (params.includeFareEntry && fareKes > 0) {
    const routeLabel = [
      [params.trip.origin_town, params.trip.origin_county].filter(Boolean).join(', '),
      [params.trip.destination_town, params.trip.destination_county].filter(Boolean).join(', '),
    ]
      .filter(Boolean)
      .join(' -> ');
    loggedPurchases.push({
      id: makeUid(),
      product: `Trip Transport Fare${routeLabel ? ` (${routeLabel})` : ''}`,
      bought: params.boughtDate,
      qty: 1,
      unit: 'trip',
      unit_price: fareKes,
      store: params.trip.transport_mode ? params.trip.transport_mode.toUpperCase() : 'Transport',
      depleted: '',
      note: `Auto-logged fare for trip: ${params.trip.title}`,
      by: params.username,
    });
  }

  const remainingShoppingItems = params.allShoppingItems.filter(
    (item) => !boughtItemIds.has(item.id)
  );

  return {
    loggedPurchases,
    remainingShoppingItems,
    itemsSubtotalKes: Math.round(itemsSubtotalKes),
  };
}

export interface DirectoryEntryInput {
  id: string;
  name: string;
  department: string;
  brand: string;
  unit: string;
  specs?: string;
  barcode?: string;
  canonical_key?: string;
  ref_price: number | null;
  store_hint: string;
  is_new?: boolean;
  image_url?: string;
}

export interface VerifiedDirectoryRow extends DirectoryEntryInput {
  verifiedPrice: number | null;
  priceSource: 'vendor_verified' | 'crowd_verified' | 'unverified_ref';
  verifiedShopName: string | null;
  verifiedUpdated: string | null;
  verifiedCount: number;
  barcodeVerified: boolean;
  hasInStockVendor: boolean;
}

function normalizeText(raw?: string | null): string {
  return String(raw || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/**
 * Dynamically upgrades unverified Kenyan Market Directory reference items with live
 * verified prices whenever businesses log products/SKUs, scan barcodes, or shoppers
 * log crowd-verified prices.
 */
export function mergeDirectoryWithVerifiedPrices(params: {
  rows: DirectoryEntryInput[];
  vendorListings: VendorListing[];
  marketPrices: MarketPriceEntry[];
  consumerLocation?: { county?: string; town?: string; lat?: number; lng?: number } | null;
  activeAds?: SponsoredAd[];
}): VerifiedDirectoryRow[] {
  const { rows, vendorListings, marketPrices, consumerLocation, activeAds } = params;

  const vendorsByBarcode = new Map<string, VendorListing[]>();
  const vendorsByCanonKey = new Map<string, VendorListing[]>();
  const vendorsByName = new Map<string, VendorListing[]>();

  for (const v of vendorListings) {
    const bc = normalizeBarcode(v.barcode);
    if (bc) {
      const list = vendorsByBarcode.get(bc) || [];
      list.push(v);
      vendorsByBarcode.set(bc, list);
    }
    const cKey = (v.canonical_key || '').trim() || buildCanonicalProductKey(v.product, v.brand, v.unit);
    if (cKey) {
      const list = vendorsByCanonKey.get(cKey) || [];
      list.push(v);
      vendorsByCanonKey.set(cKey, list);
    }
    const nameKey = normalizeText(v.product);
    if (nameKey) {
      const list = vendorsByName.get(nameKey) || [];
      list.push(v);
      vendorsByName.set(nameKey, list);
    }
  }

  const crowdByBarcode = new Map<string, MarketPriceEntry[]>();
  const crowdByCanonKey = new Map<string, MarketPriceEntry[]>();
  const crowdByName = new Map<string, MarketPriceEntry[]>();

  for (const m of marketPrices) {
    const bc = normalizeBarcode(m.barcode);
    if (bc) {
      const list = crowdByBarcode.get(bc) || [];
      list.push(m);
      crowdByBarcode.set(bc, list);
    }
    const cKey = buildCanonicalProductKey(m.product, m.brand, m.unit);
    if (cKey) {
      const list = crowdByCanonKey.get(cKey) || [];
      list.push(m);
      crowdByCanonKey.set(cKey, list);
    }
    const nameKey = normalizeText(m.product);
    if (nameKey) {
      const list = crowdByName.get(nameKey) || [];
      list.push(m);
      crowdByName.set(nameKey, list);
    }
  }

  return rows.map((row) => {
    const bc = normalizeBarcode(row.barcode);
    const cKey = (row.canonical_key || '').trim() || buildCanonicalProductKey(row.name, row.brand, row.unit);
    const nameKey = normalizeText(row.name);

    const matchedVendorsMap = new Map<string, VendorListing>();
    const addV = (arr?: VendorListing[]) => {
      if (!arr) return;
      for (const v of arr) matchedVendorsMap.set(v.id, v);
    };
    if (bc) addV(vendorsByBarcode.get(bc));
    if (cKey) addV(vendorsByCanonKey.get(cKey));
    if (nameKey) addV(vendorsByName.get(nameKey));

    const matchedCrowdMap = new Map<string, MarketPriceEntry>();
    const addC = (arr?: MarketPriceEntry[]) => {
      if (!arr) return;
      for (const m of arr) matchedCrowdMap.set(m.id, m);
    };
    if (bc) addC(crowdByBarcode.get(bc));
    if (cKey) addC(crowdByCanonKey.get(cKey));
    if (nameKey) addC(crowdByName.get(nameKey));

    const matchedVendors = Array.from(matchedVendorsMap.values());
    const matchedCrowd = Array.from(matchedCrowdMap.values()).sort((a, b) =>
      (b.date || '').localeCompare(a.date || '')
    );

    const visibleVendorOffers = matchedVendors
      .map((v) => {
        const vis = resolveVisibleListingPrice(v, consumerLocation, activeAds);
        const effUnits = computeEffectivePublicUnits(v.units_remaining, v.safety_buffer);
        return { listing: v, vis, effUnits };
      })
      .filter((x) => x.vis.visible && x.vis.displayPrice !== null);

    const inStockVisible = visibleVendorOffers
      .filter((x) => x.effUnits > 0)
      .sort((a, b) => (a.vis.displayPrice ?? 0) - (b.vis.displayPrice ?? 0));
    const bestVendor =
      inStockVisible[0] ||
      visibleVendorOffers.sort((a, b) => (a.vis.displayPrice ?? 0) - (b.vis.displayPrice ?? 0))[0];

    const barcodeVerified = Boolean(
      (bc && matchedVendors.some((v) => normalizeBarcode(v.barcode) === bc)) ||
        (bc && matchedCrowd.some((m) => normalizeBarcode(m.barcode) === bc)) ||
        matchedVendors.some((v) => Boolean(normalizeBarcode(v.barcode))) ||
        matchedCrowd.some((m) => Boolean(normalizeBarcode(m.barcode)))
    );

    const verifiedCount = matchedVendors.length + matchedCrowd.length;
    const hasInStockVendor = matchedVendors.some(
      (v) => computeEffectivePublicUnits(v.units_remaining, v.safety_buffer) > 0
    );

    if (bestVendor && bestVendor.vis.displayPrice !== null) {
      return {
        ...row,
        verifiedPrice: bestVendor.vis.displayPrice,
        priceSource: 'vendor_verified',
        verifiedShopName: bestVendor.listing.shop_name,
        verifiedUpdated: bestVendor.listing.updated || null,
        verifiedCount,
        barcodeVerified,
        hasInStockVendor,
      };
    }

    if (matchedCrowd.length > 0 && Number.isFinite(matchedCrowd[0].price)) {
      return {
        ...row,
        verifiedPrice: matchedCrowd[0].price,
        priceSource: 'crowd_verified',
        verifiedShopName: matchedCrowd[0].store,
        verifiedUpdated: matchedCrowd[0].date || null,
        verifiedCount,
        barcodeVerified,
        hasInStockVendor,
      };
    }

    return {
      ...row,
      verifiedPrice: null,
      priceSource: 'unverified_ref',
      verifiedShopName: null,
      verifiedUpdated: null,
      verifiedCount: 0,
      barcodeVerified: false,
      hasInStockVendor: false,
    };
  });
}


