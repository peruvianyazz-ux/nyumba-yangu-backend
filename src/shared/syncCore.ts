import { DEFAULT_PRODUCTS, defaultProductDicts } from './catalog.ts';
import { sanitizeProductPhotoDataUrl } from '../lib/imageCompression.ts';
import type {
  AdTierId,
  AdTierSpec,
  BusinessTypeSkuMatrix,
  HouseholdData,
  MarketPriceEntry,
  PlatformPricingConfig,
  Policies,
  Product,
  SponsoredAd,
  SubscriptionTierId,
  SubscriptionTierSpec,
  SyncChange,
  SyncConflict,
} from './types.ts';

export const LISTS: Record<
  'products' | 'purchases' | 'subscriptions' | 'plans' | 'shopping_items' | 'trips',
  string
> = {
  products: 'name',
  purchases: 'id',
  subscriptions: 'id',
  plans: 'id',
  shopping_items: 'id',
  trips: 'id',
};

export const SEP = '\x1f';
export const UNITS = ['ml', 'L', 'kg', 'unit(s)'] as const;
export const SUBSCRIPTION_FREQUENCIES = [
  'Weekly',
  'Biweekly',
  'Monthly',
  'Quarterly',
  'Yearly',
] as const;
export const MARKET_MAX_ENTRIES = 250;
export const MAX_ADS = 30;
export const APP_VERSION = '2.0.0';
export const DEFAULT_DOWNLOAD_URL = 'https://peruvianyazz-ux.github.io/maze-releases/';
export const GITHUB_RELEASES_URL = 'https://github.com/peruvianyazz-ux/maze-releases/releases';

export function resolveLiveDownloadUrl(raw?: unknown): string {
  const cleaned = cleanHttpUrl(raw);
  if (!cleaned) return DEFAULT_DOWNLOAD_URL;
  try {
    const u = new URL(cleaned);
    if (u.hostname.toLowerCase() === 'maze-releases.vercel.app') {
      return DEFAULT_DOWNLOAD_URL;
    }
  } catch {
    return DEFAULT_DOWNLOAD_URL;
  }
  return cleaned;
}

export function isBuiltinReleasePortalUrl(raw?: unknown): boolean {
  const resolved = resolveLiveDownloadUrl(raw).replace(/\/+$/, '').toLowerCase();
  const def = DEFAULT_DOWNLOAD_URL.replace(/\/+$/, '').toLowerCase();
  return (
    resolved === def ||
    resolved === GITHUB_RELEASES_URL.toLowerCase() ||
    resolved === `${GITHUB_RELEASES_URL.toLowerCase()}/latest`
  );
}

export const SUPPORT_EMAIL = 'mazeverif@gmail.com';
export const SUPPORT_PHONE = '0702 708 683';
export const SUPPORT_WA_URL = 'https://wa.me/254702708683';
export const COMPANY_NAME = 'Maze Technologies';
export const COMPANY_ADDRESS = 'P.O. Box 00100, Nairobi, Kenya';
export const COPYRIGHT_NOTICE = '© 2026 Maze Technologies. All rights reserved.';

export const CATEGORIES = [
  'All',
  'Pantry & Kitchen',
  'Cleaning & Laundry',
  'Bath & Personal Care',
  'Home & Essentials',
  'Beddings',
  'Electronics',
  'Clothes',
  'Tools',
  'Utilities',
  'Medicine',
  'Subscriptions',
  'Miscellaneous',
] as const;

export const CADENCES = [
  'Weekly',
  'Weekly/Biweekly',
  'Biweekly',
  'Monthly',
  'Quarterly',
  'Yearly',
  'As Needed',
] as const;

export const CADENCE_DAYS: Record<string, number> = {
  Weekly: 7,
  'Weekly/Biweekly': 10,
  Biweekly: 14,
  Monthly: 30,
  Quarterly: 90,
  Yearly: 365,
};

export const DEFAULT_HABITS: string[] = [
  'Checked pantry & shelves before shopping',
  'Bought only needed items (avoided impulse buys)',
  'Compared unit prices (Ksh per kg/L)',
  'Kept receipt & logged daily spend',
  'Checked for bulk discounts on staples',
  'Reviewed & paid due subscriptions',
  'Tracked expiry & depleted items',
  'Followed planned shopping list strictly',
  'Logged community or market prices observed',
  'Stayed within weekly/monthly budget',
];

export const NO_DEPLETE_CATEGORIES = new Set<string>([
  'Miscellaneous',
  'Beddings',
  'Electronics',
  'Clothes',
  'Tools',
  'Subscriptions',
]);
export const NO_DEPLETE_NAMES = /\b(fares?|exercise\s*books?|stationery|stationary)\b/i;

const DEFAULT_MAP = new Map<string, Product>(
  DEFAULT_PRODUCTS.map(([name, category, cadence]) => [
    name.toLowerCase(),
    { name, category, cadence },
  ])
);

export function emptyHouseholdData(): HouseholdData {
  return {
    products: defaultProductDicts(),
    habits: [...DEFAULT_HABITS],
    custom_categories: [],
    custom_cadences: [],
    months: {},
    purchases: [],
    subscriptions: [],
    plans: [],
    shopping_items: [],
    trips: [],
  };
}

export function cloneValue<T>(value: T): T {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((item) => cloneValue(item)) as T;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (v !== undefined) {
      out[k] = cloneValue(v);
    }
  }
  return out as T;
}

export function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== typeof b) return false;
  if (typeof a !== 'object') return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i += 1) {
      if (!deepEqual(a[i], b[i])) return false;
    }
    return true;
  }
  const objA = a as Record<string, unknown>;
  const objB = b as Record<string, unknown>;
  const keysA = Object.keys(objA).filter((k) => objA[k] !== undefined);
  const keysB = Object.keys(objB).filter((k) => objB[k] !== undefined);
  if (keysA.length !== keysB.length) return false;
  for (const key of keysA) {
    if (!Object.prototype.hasOwnProperty.call(objB, key)) return false;
    if (!deepEqual(objA[key], objB[key])) return false;
  }
  return true;
}

function isUnmodifiedDefaultProduct(p: Product): boolean {
  const def = DEFAULT_MAP.get(String(p.name || '').toLowerCase());
  if (!def) return false;
  const brand = String(p.brand || '').trim();
  const thumb = String(p.image_url || '').trim();
  return !brand && !thumb && def.name === p.name && def.category === p.category && def.cadence === p.cadence;
}

export function stripStaticProducts(data: HouseholdData): HouseholdData {
  return {
    ...data,
    products: (data.products || []).filter((p) => !isUnmodifiedDefaultProduct(p)),
  };
}

export function withStaticProducts(data: Partial<HouseholdData> | null | undefined): HouseholdData {
  const src = data || {};
  const existing = Array.isArray(src.products) ? src.products.map((p) => cloneValue(p)) : [];
  const have = new Set(existing.map((p) => String(p.name || '').toLowerCase()));
  const restored = DEFAULT_PRODUCTS.filter(([name]) => !have.has(name.toLowerCase())).map(
    ([name, category, cadence]) => ({ name, category, cadence })
  );
  const existingHabits = Array.isArray(src.habits) ? [...src.habits] : [...DEFAULT_HABITS];
  // Ensure Subscriptions habit is present for upgraded accounts if using defaults
  if (
    Array.isArray(src.habits) &&
    src.habits.length === 5 &&
    !existingHabits.some((h) => /subscription/i.test(h))
  ) {
    for (const dh of DEFAULT_HABITS) {
      if (!existingHabits.includes(dh)) existingHabits.push(dh);
    }
  }
  return {
    products: [...existing, ...restored],
    habits: existingHabits,
    custom_categories: Array.isArray(src.custom_categories) ? [...src.custom_categories] : [],
    custom_cadences: Array.isArray(src.custom_cadences) ? [...src.custom_cadences] : [],
    months: src.months && typeof src.months === 'object' ? cloneValue(src.months) : {},
    purchases: Array.isArray(src.purchases) ? src.purchases.map((p) => cloneValue(p)) : [],
    subscriptions: Array.isArray(src.subscriptions)
      ? src.subscriptions.map((s) => cloneValue(s))
      : [],
    plans: Array.isArray(src.plans) ? src.plans.map((p) => cloneValue(p)) : [],
    shopping_items: Array.isArray(src.shopping_items)
      ? src.shopping_items.map((i) => cloneValue(i))
      : [],
    trips: Array.isArray(src.trips) ? src.trips.map((t) => cloneValue(t)) : [],
  };
}

type FlatKey = string; // `${kind}\x00${key}`
type FlatRecords = Map<FlatKey, { kind: SyncChange['kind']; key: string; value: unknown }>;

function makeFlatKey(kind: SyncChange['kind'], key: string): FlatKey {
  return `${kind}\x00${key}`;
}

export function flatten(data: HouseholdData): FlatRecords {
  const records: FlatRecords = new Map();
  const listFields: Array<
    ['products' | 'purchases' | 'subscriptions' | 'plans' | 'shopping_items' | 'trips', string]
  > = [
    ['products', 'name'],
    ['purchases', 'id'],
    ['subscriptions', 'id'],
    ['plans', 'id'],
    ['shopping_items', 'id'],
    ['trips', 'id'],
  ];

  for (const [kind, field] of listFields) {
    const items = (data[kind] || []) as unknown as Array<Record<string, unknown>>;
    for (const item of items) {
      const rawKey = String(item[field] ?? '');
      const key = kind === 'products' ? rawKey.toLowerCase() : rawKey;
      records.set(makeFlatKey(kind, key), { kind, key, value: item });
    }
  }

  for (const habit of data.habits || []) {
    records.set(makeFlatKey('habits', habit), { kind: 'habits', key: habit, value: habit });
  }

  for (const cat of data.custom_categories || []) {
    records.set(makeFlatKey('custom_categories', cat), {
      kind: 'custom_categories',
      key: cat,
      value: cat,
    });
  }

  for (const cad of data.custom_cadences || []) {
    records.set(makeFlatKey('custom_cadences', cad), {
      kind: 'custom_cadences',
      key: cad,
      value: cad,
    });
  }

  for (const [month, record] of Object.entries(data.months || {})) {
    const habitDays = record?.habit_days || {};
    for (const [habit, days] of Object.entries(habitDays)) {
      for (const day of days || []) {
        const key = [month, habit, String(day)].join(SEP);
        records.set(makeFlatKey('habit_day', key), { kind: 'habit_day', key, value: true });
      }
    }
    for (const [name, value] of Object.entries(record || {})) {
      if (name !== 'habit_days') {
        const key = [month, name].join(SEP);
        records.set(makeFlatKey('month_field', key), { kind: 'month_field', key, value });
      }
    }
  }

  return records;
}

export function unflatten(records: FlatRecords, template?: Partial<HouseholdData>): HouseholdData {
  const data: HouseholdData = {
    products: [],
    habits: [],
    custom_categories: [],
    custom_cadences: [],
    months: {},
    purchases: [],
    subscriptions: [],
    plans: [],
    shopping_items: [],
    trips: [],
  };

  if (template) {
    for (const [k, v] of Object.entries(template)) {
      if (
        k !== 'products' &&
        k !== 'purchases' &&
        k !== 'subscriptions' &&
        k !== 'plans' &&
        k !== 'shopping_items' &&
        k !== 'trips' &&
        k !== 'habits' &&
        k !== 'custom_categories' &&
        k !== 'custom_cadences' &&
        k !== 'months'
      ) {
        (data as unknown as Record<string, unknown>)[k] = cloneValue(v);
      }
    }
  }

  for (const { kind, key, value } of records.values()) {
    const cloned = cloneValue(value);
    if (kind === 'products') {
      data.products.push(cloned as Product);
    } else if (kind === 'purchases') {
      data.purchases.push(cloned as HouseholdData['purchases'][number]);
    } else if (kind === 'subscriptions') {
      data.subscriptions!.push(cloned as NonNullable<HouseholdData['subscriptions']>[number]);
    } else if (kind === 'plans') {
      data.plans!.push(cloned as NonNullable<HouseholdData['plans']>[number]);
    } else if (kind === 'shopping_items') {
      data.shopping_items.push(cloned as HouseholdData['shopping_items'][number]);
    } else if (kind === 'trips') {
      data.trips.push(cloned as HouseholdData['trips'][number]);
    } else if (kind === 'habits') {
      data.habits.push(cloned as string);
    } else if (kind === 'custom_categories') {
      data.custom_categories!.push(cloned as string);
    } else if (kind === 'custom_cadences') {
      data.custom_cadences!.push(cloned as string);
    } else {
      const parts = key.split(SEP);
      const monthName = parts[0] || '';
      if (!data.months[monthName]) {
        data.months[monthName] = { habit_days: {} };
      }
      if (kind === 'habit_day') {
        const habit = parts[1] || '';
        const dayNum = Number.parseInt(parts[2] || '0', 10);
        if (!data.months[monthName].habit_days[habit]) {
          data.months[monthName].habit_days[habit] = [];
        }
        if (Number.isFinite(dayNum) && dayNum > 0) {
          data.months[monthName].habit_days[habit].push(dayNum);
        }
      } else if (kind === 'month_field') {
        const fieldName = parts[1] || '';
        data.months[monthName][fieldName] = cloned;
      }
    }
  }

  for (const month of Object.values(data.months)) {
    for (const days of Object.values(month.habit_days)) {
      days.sort((a, b) => a - b);
    }
  }

  const tripIds = new Set(data.trips.map((t) => t.id));
  for (const item of data.shopping_items) {
    if (item.trip_id && !tripIds.has(item.trip_id)) {
      item.trip_id = null;
    }
  }

  return data;
}

function putRecord(records: FlatRecords, kind: SyncChange['kind'], key: string, value: unknown): void {
  const fk = makeFlatKey(kind, key);
  if (value === null || value === undefined) {
    records.delete(fk);
  } else {
    records.set(fk, { kind, key, value: cloneValue(value) });
  }
}

export function diffChanges(base: HouseholdData, local: HouseholdData): SyncChange[] {
  const oldRecs = flatten(base);
  const newRecs = flatten(local);
  const changes: SyncChange[] = [];
  const orderedKeys = [...oldRecs.keys(), ...[...newRecs.keys()].filter((k) => !oldRecs.has(k))];

  for (const fk of orderedKeys) {
    const oldEntry = oldRecs.get(fk);
    const newEntry = newRecs.get(fk);
    const oldVal = oldEntry ? oldEntry.value : null;
    const newVal = newEntry ? newEntry.value : null;
    if (!deepEqual(oldVal, newVal)) {
      const meta = (oldEntry || newEntry)!;
      changes.push({
        kind: meta.kind,
        key: meta.key,
        base: cloneValue(oldVal),
        new: cloneValue(newVal),
      });
    }
  }
  return changes;
}

export function applyChanges(
  server: HouseholdData,
  changes: SyncChange[]
): { data: HouseholdData; conflicts: SyncConflict[] } {
  const records = flatten(server);
  const conflicts: SyncConflict[] = [];

  for (const change of changes) {
    const fk = makeFlatKey(change.kind, change.key);
    const existing = records.get(fk);
    const current = existing ? existing.value : null;
    if (deepEqual(current, change.new)) continue;
    if (deepEqual(current, change.base)) {
      putRecord(records, change.kind, change.key, change.new);
    } else {
      conflicts.push({
        kind: change.kind,
        key: change.key,
        mine: cloneValue(change.new),
        theirs: cloneValue(current),
      });
    }
  }

  return { data: unflatten(records, server), conflicts };
}

export function finishSync(
  base: HouseholdData,
  sent: HouseholdData,
  localNow: HouseholdData,
  server: HouseholdData,
  conflicts: SyncConflict[]
): { base: HouseholdData; local: HouseholdData } {
  const oldRecs = flatten(base);
  const sentRecs = flatten(sent);
  const nowRecs = flatten(localNow);
  const remoteRecs = flatten(server);

  const clashed = new Set(conflicts.map((c) => makeFlatKey(c.kind, c.key)));
  const newBase: FlatRecords = new Map();
  const newLocal: FlatRecords = new Map();

  for (const [fk, rec] of remoteRecs.entries()) {
    newBase.set(fk, { ...rec, value: cloneValue(rec.value) });
    newLocal.set(fk, { ...rec, value: cloneValue(rec.value) });
  }

  const allKeys = new Set<string>([
    ...oldRecs.keys(),
    ...sentRecs.keys(),
    ...nowRecs.keys(),
    ...remoteRecs.keys(),
  ]);

  for (const fk of allKeys) {
    const oldVal = oldRecs.get(fk)?.value ?? null;
    const sentVal = sentRecs.get(fk)?.value ?? null;
    const nowVal = nowRecs.get(fk)?.value ?? null;
    const remoteVal = remoteRecs.get(fk)?.value ?? null;
    const meta = (nowRecs.get(fk) || oldRecs.get(fk) || sentRecs.get(fk) || remoteRecs.get(fk))!;

    const editedMeanwhile = !deepEqual(nowVal, sentVal);
    if (clashed.has(fk)) {
      putRecord(newLocal, meta.kind, meta.key, nowVal);
      putRecord(newBase, meta.kind, meta.key, oldVal);
    } else if (editedMeanwhile) {
      putRecord(newLocal, meta.kind, meta.key, nowVal);
      putRecord(newBase, meta.kind, meta.key, deepEqual(remoteVal, sentVal) ? sentVal : oldVal);
    }
  }

  return {
    base: unflatten(newBase, server),
    local: unflatten(newLocal, server),
  };
}

export function resolveConflict(
  base: HouseholdData,
  local: HouseholdData,
  conflict: SyncConflict,
  keep: 'mine' | 'theirs'
): { base: HouseholdData; local: HouseholdData } {
  const oldRecs = flatten(base);
  const nowRecs = flatten(local);
  putRecord(oldRecs, conflict.kind, conflict.key, conflict.theirs);
  if (keep === 'theirs') {
    putRecord(nowRecs, conflict.kind, conflict.key, conflict.theirs);
  }
  return {
    base: unflatten(oldRecs, base),
    local: unflatten(nowRecs, local),
  };
}

export function cleanHttpUrl(url: unknown): string {
  const text = String(url ?? '').trim();
  if (!text) return '';
  let parsed: URL;
  try {
    parsed = new URL(text);
  } catch {
    throw new Error('URL must be a valid https:// or http:// URL');
  }
  if ((parsed.protocol !== 'https:' && parsed.protocol !== 'http:') || parsed.username || parsed.password) {
    throw new Error('URL must start with https:// or http://');
  }
  return parsed.toString().slice(0, 500);
}

export function cleanImageUrl(url: unknown): string {
  const text = String(url ?? '').trim();
  if (!text) return '';
  if (text.startsWith('https://') || text.startsWith('http://')) {
    return cleanHttpUrl(text);
  }
  if (
    /^\/(?:api\/media|r2|assets)\/[^\s?#]+(?:\?[^\s#]*)?$/i.test(text) &&
    !text.includes('..') &&
    !/\.svg(\?|$)/i.test(text)
  ) {
    return text.slice(0, 1024);
  }
  if (/^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/i.test(text)) {
    if (text.length > 350_000) {
      throw new Error('Uploaded poster image exceeds 250 KB limit');
    }
    return text;
  }
  throw new Error('Poster image must be a valid https:// URL or JPEG/PNG/WebP upload');
}

export function normalizeMarketEntry(
  payload: Record<string, unknown>,
  displayName: string,
  entryId: string,
  todayIso: string,
  ownerUid?: string
): MarketPriceEntry {
  const product = String(payload.product ?? '').trim().slice(0, 100);
  if (!product) throw new Error('Choose or enter a product');
  const brand = String(payload.brand ?? '').trim().slice(0, 60);
  const store = String(payload.store ?? '').trim().slice(0, 80);
  if (!store) throw new Error('Enter a store or provider name');
  const qty = Number(payload.qty ?? 0);
  const price = Number(payload.price ?? -1);
  if (!Number.isFinite(qty) || !Number.isFinite(price)) {
    throw new Error('Enter a valid quantity and price');
  }
  if (qty <= 0 || price < 0) {
    throw new Error('Quantity must be above 0 and price cannot be negative');
  }
  const rawUnit = String(payload.unit ?? 'unit(s)').trim();
  const unit = (UNITS as readonly string[]).includes(rawUnit) ? rawUnit : 'unit(s)';
  const anonymous = Boolean(payload.anonymous);
  const entryDate = String(payload.date || todayIso).trim().slice(0, 10) || todayIso;
  const entryType = payload.entry_type === 'subscription' ? 'subscription' : 'purchase';

  const rawBarcode = String(payload.barcode ?? '').trim().slice(0, 64);
  const sourceKind =
    payload.source_kind === 'business' || payload.source_kind === 'barcode'
      ? payload.source_kind
      : rawBarcode
      ? 'barcode'
      : 'crowd';
  const verified = payload.verified === undefined ? true : Boolean(payload.verified);

  const imageUrl = sanitizeProductPhotoDataUrl(payload.image_url);
  const entry: MarketPriceEntry = {
    id: entryId,
    product,
    brand,
    ...(rawBarcode ? { barcode: rawBarcode } : {}),
    qty,
    unit,
    store,
    price,
    display_name: anonymous ? 'Anonymous' : String(displayName || 'Member').trim().slice(0, 40) || 'Member',
    date: entryDate,
    anonymous,
    entry_type: entryType,
    verified,
    source_kind: sourceKind,
    ...(imageUrl ? { image_url: imageUrl } : {}),
  };
  if (ownerUid) {
    entry.owner_uid = ownerUid;
  }
  return entry;
}

export const AD_TIERS: Record<AdTierId, AdTierSpec> = {
  starter: {
    id: 'starter',
    label: 'Starter County Boost',
    badge: 'Sponsored',
    amount_kes: 100,
    duration_days: 7,
    priority_rank: 1,
    description: '7 days · Local county placement & direct shop chat',
  },
  growth: {
    id: 'growth',
    label: 'Regional Spotlight',
    badge: 'Spotlight',
    amount_kes: 250,
    duration_days: 14,
    priority_rank: 2,
    description: '14 days · Higher placement across Market & Vendor Prices',
  },
  featured: {
    id: 'featured',
    label: 'National Featured Placement',
    badge: 'Featured',
    amount_kes: 500,
    duration_days: 30,
    priority_rank: 3,
    description: '30 days · National featured placement priority & Featured promo badge',
  },
};

export const DEFAULT_EVENT_BOOST_KES = 250;
export const DEFAULT_EVENT_BOOST_DAYS = 14;
export const DEFAULT_ETIMS_ADDON_MONTHLY_KES = 1000;
export const DEFAULT_ETIMS_ADDON_ANNUAL_KES = 10000;

export const SUBSCRIPTION_TIER_ORDER: SubscriptionTierId[] = [
  'free',
  'starter',
  'growth',
  'business',
  'enterprise',
];

export const DEFAULT_FREE_SKU_LIMITS_BY_VERTICAL: Record<string, number> = {
  ISPs: 15,
  'Travelling & Transport': 15,
  'Real Estate': 20,
  'Events & Planners': 25,
  Services: 30,
  Energy: 40,
  Furniture: 40,
  Electronics: 50,
  Food: 50,
  'Utilities & Tools': 60,
  Fashion: 80,
  'Home Accessories': 80,
  Kitchen: 80,
  Groceries: 100,
  'Clothes & Shoes': 100,
  'Wholesalers & Distributors': 100,
  Shopping: 120,
  'Agrovet & Farm': 120,
  'Building & Construction': 150,
  'Pharmacy & Chemists': 150,
  School: 150,
};

export const DEFAULT_BUSINESS_TYPE_CONFIGS: BusinessTypeSkuMatrix = {
  Shopping: { free: 120, starter: 1000, growth: 3500, business: null, enterprise: null },
  'Agrovet & Farm': { free: 120, starter: 1000, growth: 3500, business: null, enterprise: null },
  'Building & Construction': { free: 150, starter: 1500, growth: 5000, business: null, enterprise: null },
  'Pharmacy & Chemists': { free: 150, starter: 1500, growth: 5000, business: null, enterprise: null },
  School: { free: 150, starter: 1500, growth: 4500, business: null, enterprise: null },
  Groceries: { free: 100, starter: 800, growth: 3000, business: null, enterprise: null },
  'Clothes & Shoes': { free: 100, starter: 1000, growth: 3500, business: null, enterprise: null },
  'Wholesalers & Distributors': { free: 100, starter: 1000, growth: 4000, business: null, enterprise: null },
  Fashion: { free: 80, starter: 800, growth: 3000, business: null, enterprise: null },
  'Home Accessories': { free: 80, starter: 800, growth: 3000, business: null, enterprise: null },
  Kitchen: { free: 80, starter: 800, growth: 3000, business: null, enterprise: null },
  'Utilities & Tools': { free: 60, starter: 700, growth: 2500, business: null, enterprise: null },
  Electronics: { free: 50, starter: 600, growth: 2500, business: null, enterprise: null },
  Food: { free: 50, starter: 500, growth: 2000, business: null, enterprise: null },
  Energy: { free: 40, starter: 400, growth: 1800, business: null, enterprise: null },
  Furniture: { free: 40, starter: 400, growth: 1800, business: null, enterprise: null },
  Services: { free: 30, starter: 300, growth: 1500, business: null, enterprise: null },
  'Events & Planners': { free: 25, starter: 250, growth: 1200, business: null, enterprise: null },
  'Real Estate': { free: 20, starter: 200, growth: 1000, business: null, enterprise: null },
  'Travelling & Transport': { free: 15, starter: 150, growth: 800, business: null, enterprise: null },
  ISPs: { free: 15, starter: 150, growth: 800, business: null, enterprise: null },
};

export const SUBSCRIPTION_TIERS: Record<SubscriptionTierId, SubscriptionTierSpec> = {
  free: {
    id: 'free',
    label: 'Free',
    tagline: 'Single user starter POS with 30-day all-access Growth trial',
    monthly_kes: 0,
    annual_kes: 0,
    max_tills: 1,
    max_users: 1,
    max_managers: 0,
    max_branches: 1,
    max_skus: 120,
    sync_interval_min: 60,
    trial_days: 30,
    offline_grace_days: 3,
    features: [
      'Dynamic per-vertical starter SKU cap + 30-day Growth Trial',
      '1 Counter Till · 1 Owner User · 1 Branch · Core POS & Thermal Receipts',
      'Optional KRA eTIMS OSCU/VSCU Add-on (+KES 1,000/mo)',
    ],
  },
  starter: {
    id: 'starter',
    label: 'Starter',
    tagline: 'Growing shops, salons, electronics & neighborhood counters',
    monthly_kes: 500,
    annual_kes: 5000,
    max_tills: 3,
    max_users: 5,
    max_managers: 0,
    max_branches: 1,
    max_skus: 1000,
    sync_interval_min: 30,
    trial_days: 30,
    offline_grace_days: 3,
    features: [
      'Dynamic per-vertical SKU cap · 3 Tills · 5 Users · 1 Branch',
      'Low-Stock Alerts, Full Deni Ledger, Cashier Shift Audit Logs & Basic Reports',
      'Optional KRA eTIMS OSCU/VSCU Add-on (+KES 1,000/mo)',
    ],
  },
  growth: {
    id: 'growth',
    label: 'Growth',
    tagline: 'Multi-counter minimarts, agrovets, pharmacies & hospitality',
    monthly_kes: 2000,
    annual_kes: 20000,
    max_tills: 6,
    max_users: 10,
    max_managers: 1,
    max_branches: 2,
    max_skus: 3500,
    sync_interval_min: 10,
    trial_days: 30,
    offline_grace_days: 3,
    features: [
      'KRA eTIMS OSCU/VSCU INCLUDED FREE (Tax Regimes, Auto-Fiscalize & Credit Notes)',
      '6 Tills · 10 Users · 1 Manager · 2 Branches · Dynamic SKU cap',
      'M-Pesa STK Push, Batch/Expiry & IMEI Tracking, Staff Commissions & Profit Analytics',
    ],
  },
  business: {
    id: 'business',
    label: 'Business',
    tagline: 'High-volume supermarkets, hardware yards & wholesalers',
    monthly_kes: 4500,
    annual_kes: 45000,
    max_tills: 15,
    max_users: 25,
    max_managers: 2,
    max_branches: 5,
    max_skus: null,
    sync_interval_min: 5,
    trial_days: 30,
    offline_grace_days: 3,
    features: [
      'Unlimited SKUs · 15 Tills · 25 Users · 2 Managers · 5 Branches',
      'KRA eTIMS INCLUDED FREE · Inter-Branch Transfers & Wholesale Tiered Pricing',
      'Custom Staff Roles, Supplier POs & Multi-Register Shift Auditing',
    ],
  },
  enterprise: {
    id: 'enterprise',
    label: 'Enterprise',
    tagline: 'Unlimited SKUs, tills, staff & branches for national chains',
    monthly_kes: 10000,
    annual_kes: 100000,
    max_tills: null,
    max_users: null,
    max_managers: null,
    max_branches: null,
    max_skus: null,
    sync_interval_min: 1,
    trial_days: 30,
    offline_grace_days: 3,
    features: [
      'Unlimited SKUs, Counter Tills, Staff Users, Managers & Branches',
      'KRA eTIMS INCLUDED FREE + Priority Queue + API / ERP Connectors',
      'White-Label Thermal Receipts & Priority Dedicated Support',
    ],
  },
};

export function cloneBusinessTypeConfigs(): BusinessTypeSkuMatrix {
  const out: BusinessTypeSkuMatrix = {};
  for (const [k, row] of Object.entries(DEFAULT_BUSINESS_TYPE_CONFIGS)) {
    out[k] = { ...row };
  }
  return out;
}

export function defaultPricingConfig(): PlatformPricingConfig {
  return {
    ad_tiers: {
      starter: { ...AD_TIERS.starter },
      growth: { ...AD_TIERS.growth },
      featured: { ...AD_TIERS.featured },
    },
    event_boost_kes: DEFAULT_EVENT_BOOST_KES,
    event_boost_days: DEFAULT_EVENT_BOOST_DAYS,
    etims_addon_monthly_kes: DEFAULT_ETIMS_ADDON_MONTHLY_KES,
    etims_addon_annual_kes: DEFAULT_ETIMS_ADDON_ANNUAL_KES,
    subscription_tiers: {
      free: { ...SUBSCRIPTION_TIERS.free, features: [...SUBSCRIPTION_TIERS.free.features] },
      starter: { ...SUBSCRIPTION_TIERS.starter, features: [...SUBSCRIPTION_TIERS.starter.features] },
      growth: { ...SUBSCRIPTION_TIERS.growth, features: [...SUBSCRIPTION_TIERS.growth.features] },
      business: { ...SUBSCRIPTION_TIERS.business, features: [...SUBSCRIPTION_TIERS.business.features] },
      enterprise: {
        ...SUBSCRIPTION_TIERS.enterprise,
        features: [...SUBSCRIPTION_TIERS.enterprise.features],
      },
    },
    free_sku_limits_by_vertical: { ...DEFAULT_FREE_SKU_LIMITS_BY_VERTICAL },
    business_type_configs: cloneBusinessTypeConfigs(),
  };
}

function normalizeNullableLimit(rawVal: unknown, fallback: number | null, minVal: number, maxVal: number): number | null {
  if (rawVal === null || rawVal === '' || rawVal === 'unlimited') return null;
  if (rawVal === undefined) return fallback;
  const num = Number(rawVal);
  if (!Number.isFinite(num)) return fallback;
  if (num < 0) return null;
  return Math.max(minVal, Math.min(maxVal, Math.round(num)));
}

export function normalizePlatformPricing(
  raw: unknown,
  nowIso = '',
  updatedBy?: string
): PlatformPricingConfig {
  const base = defaultPricingConfig();
  if (!raw || typeof raw !== 'object') {
    return { ...base, ...(nowIso ? { updated: nowIso } : {}), ...(updatedBy ? { updated_by: updatedBy } : {}) };
  }
  const src = raw as Record<string, unknown>;
  const rawAds = src.ad_tiers && typeof src.ad_tiers === 'object' ? (src.ad_tiers as Record<string, unknown>) : {};
  for (const id of ['starter', 'growth', 'featured'] as AdTierId[]) {
    const def = base.ad_tiers[id];
    const row = rawAds[id] && typeof rawAds[id] === 'object' ? (rawAds[id] as Record<string, unknown>) : {};
    const amt = Number(row.amount_kes ?? def.amount_kes);
    const days = Number(row.duration_days ?? def.duration_days);
    const rank = Number(row.priority_rank ?? def.priority_rank);
    base.ad_tiers[id] = {
      id,
      label: String(row.label || def.label).trim().slice(0, 60) || def.label,
      badge: String(row.badge || def.badge).trim().slice(0, 30) || def.badge,
      amount_kes: Number.isFinite(amt) && amt >= 1 ? Math.round(amt) : def.amount_kes,
      duration_days: Number.isFinite(days) && days >= 1 ? Math.min(365, Math.round(days)) : def.duration_days,
      priority_rank: Number.isFinite(rank) && rank >= 1 ? Math.min(10, Math.round(rank)) : def.priority_rank,
      description: String(row.description || def.description).trim().slice(0, 160) || def.description,
    };
  }

  const boostKes = Number(src.event_boost_kes ?? base.event_boost_kes);
  const boostDays = Number(src.event_boost_days ?? base.event_boost_days);
  const etimsAddonMonthly = Number(src.etims_addon_monthly_kes ?? base.etims_addon_monthly_kes);
  const etimsAddonAnnual = Number(src.etims_addon_annual_kes ?? base.etims_addon_annual_kes);
  base.event_boost_kes =
    Number.isFinite(boostKes) && boostKes >= 1 ? Math.round(boostKes) : DEFAULT_EVENT_BOOST_KES;
  base.event_boost_days =
    Number.isFinite(boostDays) && boostDays >= 1 ? Math.min(365, Math.round(boostDays)) : DEFAULT_EVENT_BOOST_DAYS;
  base.etims_addon_monthly_kes =
    Number.isFinite(etimsAddonMonthly) && etimsAddonMonthly >= 0
      ? Math.round(etimsAddonMonthly)
      : DEFAULT_ETIMS_ADDON_MONTHLY_KES;
  base.etims_addon_annual_kes =
    Number.isFinite(etimsAddonAnnual) && etimsAddonAnnual >= 0
      ? Math.round(etimsAddonAnnual)
      : DEFAULT_ETIMS_ADDON_ANNUAL_KES;

  const rawSubs =
    src.subscription_tiers && typeof src.subscription_tiers === 'object'
      ? (src.subscription_tiers as Record<string, unknown>)
      : {};
  for (const id of SUBSCRIPTION_TIER_ORDER) {
    const def = base.subscription_tiers[id];
    const row = rawSubs[id] && typeof rawSubs[id] === 'object' ? (rawSubs[id] as Record<string, unknown>) : {};
    const monthly = Number(row.monthly_kes ?? def.monthly_kes);
    const annual = Number(row.annual_kes ?? def.annual_kes);
    const syncMin = Number(row.sync_interval_min ?? def.sync_interval_min);
    const trialDays = Number(row.trial_days ?? def.trial_days);
    const graceDays = Number(row.offline_grace_days ?? def.offline_grace_days ?? 3);
    const feats = Array.isArray(row.features)
      ? row.features.map((f) => String(f || '').trim().slice(0, 140)).filter(Boolean).slice(0, 8)
      : def.features;
    base.subscription_tiers[id] = {
      id,
      label: String(row.label || def.label).trim().slice(0, 60) || def.label,
      tagline: String(row.tagline || def.tagline).trim().slice(0, 140) || def.tagline,
      monthly_kes: id === 'free' ? 0 : Number.isFinite(monthly) && monthly >= 0 ? Math.round(monthly) : def.monthly_kes,
      annual_kes: id === 'free' ? 0 : Number.isFinite(annual) && annual >= 0 ? Math.round(annual) : def.annual_kes,
      max_tills: normalizeNullableLimit(row.max_tills, def.max_tills, 1, 5000),
      max_users: normalizeNullableLimit(row.max_users, def.max_users, 1, 5000),
      max_managers: normalizeNullableLimit(row.max_managers, def.max_managers, 0, 500),
      max_branches: normalizeNullableLimit(row.max_branches, def.max_branches, 1, 1000),
      max_skus: normalizeNullableLimit(row.max_skus, def.max_skus, 5, 500000),
      sync_interval_min:
        Number.isFinite(syncMin) && syncMin >= 1 ? Math.min(1440, Math.round(syncMin)) : def.sync_interval_min,
      trial_days:
        Number.isFinite(trialDays) && trialDays >= 0 ? Math.min(365, Math.round(trialDays)) : def.trial_days,
      offline_grace_days:
        Number.isFinite(graceDays) && graceDays >= 0 ? Math.min(90, Math.round(graceDays)) : (def.offline_grace_days ?? 3),
      features: feats.length > 0 ? feats : def.features,
    };
  }

  const rawVertCaps =
    src.free_sku_limits_by_vertical && typeof src.free_sku_limits_by_vertical === 'object'
      ? (src.free_sku_limits_by_vertical as Record<string, unknown>)
      : {};
  const nextVertCaps: Record<string, number> = { ...DEFAULT_FREE_SKU_LIMITS_BY_VERTICAL };
  for (const [key, defVal] of Object.entries(DEFAULT_FREE_SKU_LIMITS_BY_VERTICAL)) {
    const rawNum = Number(rawVertCaps[key]);
    if (Number.isFinite(rawNum) && rawNum >= 5) {
      nextVertCaps[key] = Math.min(10000, Math.round(rawNum));
    } else {
      nextVertCaps[key] = defVal;
    }
  }
  for (const [extraKey, rawExtra] of Object.entries(rawVertCaps)) {
    if (extraKey in nextVertCaps) continue;
    const cleanKey = String(extraKey || '').trim().slice(0, 60);
    const num = Number(rawExtra);
    if (cleanKey && Number.isFinite(num) && num >= 5) {
      nextVertCaps[cleanKey] = Math.min(10000, Math.round(num));
    }
  }
  base.free_sku_limits_by_vertical = nextVertCaps;

  const rawMatrix =
    src.business_type_configs && typeof src.business_type_configs === 'object'
      ? (src.business_type_configs as Record<string, unknown>)
      : {};
  const nextMatrix = cloneBusinessTypeConfigs();
  for (const [vertical, defRow] of Object.entries(nextMatrix)) {
    const rowObj =
      rawMatrix[vertical] && typeof rawMatrix[vertical] === 'object'
        ? (rawMatrix[vertical] as Record<string, unknown>)
        : {};
    for (const tier of SUBSCRIPTION_TIER_ORDER) {
      if (tier === 'business' || tier === 'enterprise') {
        defRow[tier] =
          rowObj[tier] !== undefined
            ? normalizeNullableLimit(rowObj[tier], null, 5, 500000)
            : null;
      } else if (tier === 'free') {
        const hasMatrixFree = rowObj.free !== undefined;
        const parsedMatrixFree = hasMatrixFree
          ? normalizeNullableLimit(rowObj.free, nextVertCaps[vertical] ?? defRow.free, 5, 10000)
          : undefined;
        const hasVertCap =
          rawVertCaps[vertical] !== undefined && Number.isFinite(Number(rawVertCaps[vertical]));
        const preferVertCap =
          hasVertCap &&
          nextVertCaps[vertical] !== defRow.free &&
          (!hasMatrixFree || parsedMatrixFree === defRow.free);
        const resolvedFree = preferVertCap
          ? nextVertCaps[vertical]
          : (parsedMatrixFree ?? nextVertCaps[vertical] ?? defRow.free);
        defRow.free = resolvedFree ?? defRow.free;
        if (typeof defRow.free === 'number') {
          nextVertCaps[vertical] = defRow.free;
        }
      } else {
        defRow[tier] = normalizeNullableLimit(rowObj[tier], defRow[tier], 5, 500000);
      }
    }
  }
  base.business_type_configs = nextMatrix;

  if (nowIso) base.updated = nowIso;
  else if (typeof src.updated === 'string' && src.updated) base.updated = src.updated;
  if (updatedBy) base.updated_by = updatedBy;
  else if (typeof src.updated_by === 'string' && src.updated_by) base.updated_by = src.updated_by;
  return base;
}

export function resolveAdTierSpec(
  rawTier?: unknown,
  pricing?: PlatformPricingConfig | null
): AdTierSpec {
  const id: AdTierId = rawTier === 'growth' ? 'growth' : rawTier === 'featured' ? 'featured' : 'starter';
  return pricing?.ad_tiers?.[id] || AD_TIERS[id];
}

export function normalizeSubscriptionTierId(rawTier?: unknown): SubscriptionTierId {
  if (rawTier === 'starter') return 'starter';
  if (rawTier === 'growth') return 'growth';
  if (rawTier === 'business') return 'business';
  if (rawTier === 'enterprise') return 'enterprise';
  return 'free';
}

export function resolveSubscriptionTierSpec(
  rawTier?: unknown,
  pricing?: PlatformPricingConfig | null
): SubscriptionTierSpec {
  const id = normalizeSubscriptionTierId(rawTier);
  return pricing?.subscription_tiers?.[id] || SUBSCRIPTION_TIERS[id];
}

export function resolveEventBoostPricing(
  pricing?: PlatformPricingConfig | null
): { amount_kes: number; duration_days: number } {
  return {
    amount_kes:
      Number.isFinite(Number(pricing?.event_boost_kes)) && Number(pricing?.event_boost_kes) >= 1
        ? Math.round(Number(pricing?.event_boost_kes))
        : DEFAULT_EVENT_BOOST_KES,
    duration_days:
      Number.isFinite(Number(pricing?.event_boost_days)) && Number(pricing?.event_boost_days) >= 1
        ? Math.round(Number(pricing?.event_boost_days))
        : DEFAULT_EVENT_BOOST_DAYS,
  };
}

export function getAdTierSpec(rawTier?: unknown): AdTierSpec {
  return resolveAdTierSpec(rawTier, null);
}

export interface PromoSavingsBreakdown {
  hasDiscount: boolean;
  hasPromo: boolean;
  original: number;
  current: number;
  savedAmount: number;
  discountPct: number;
}

export function computePromoSavings(
  originalPrice?: number | string | null,
  promoPrice?: number | string | null
): PromoSavingsBreakdown {
  const origNum = Number(originalPrice ?? 0);
  const promoNum = Number(promoPrice ?? 0);
  const original = Number.isFinite(origNum) && origNum > 0 ? origNum : 0;
  const promo = Number.isFinite(promoNum) && promoNum > 0 ? promoNum : 0;
  const hasPromo = promo > 0;
  const hasDiscount = hasPromo && original > promo;
  const current = hasPromo ? promo : original;
  const savedAmount = hasDiscount ? Math.max(0, Math.round((original - promo) * 100) / 100) : 0;
  const discountPct = hasDiscount
    ? Math.max(1, Math.round(((original - promo) / original) * 100))
    : 0;
  return {
    hasDiscount,
    hasPromo,
    original,
    current,
    savedAmount,
    discountPct,
  };
}

export function normalizeAd(
  payload: Record<string, unknown>,
  adId: string,
  nowIso: string
): SponsoredAd {
  const title = String(payload.title ?? '').trim().slice(0, 90);
  const description = String(payload.description ?? '').trim().slice(0, 600);
  const sponsor = String(payload.sponsor ?? payload.shop_name ?? '').trim().slice(0, 70);
  if (!title || !description || !sponsor) {
    throw new Error('Title, description, and sponsor / store name are required');
  }
  const validStatuses = new Set(['unpaid', 'published', 'suspended', 'pending', 'active', 'paused']);
  const rawStatus = typeof payload.status === 'string' ? payload.status : '';
  const active = payload.active === undefined ? rawStatus === 'published' || rawStatus === 'active' : Boolean(payload.active);
  const status: SponsoredAd['status'] = validStatuses.has(rawStatus)
    ? (rawStatus as SponsoredAd['status'])
    : active
      ? 'active'
      : 'paused';

  const tierSpec = getAdTierSpec(payload.ad_tier);
  const priorityRank = Number.isFinite(Number(payload.priority_rank))
    ? Math.max(1, Math.round(Number(payload.priority_rank)))
    : tierSpec.priority_rank;
  const durationDays = Number.isFinite(Number(payload.duration_days))
    ? Math.max(1, Math.round(Number(payload.duration_days)))
    : tierSpec.duration_days;

  const parsedPromoKes =
    payload.promo_price_kes !== null &&
    payload.promo_price_kes !== '' &&
    Number.isFinite(Number(payload.promo_price_kes)) &&
    Number(payload.promo_price_kes) > 0
      ? Number(payload.promo_price_kes)
      : undefined;
  const parsedOriginalKes =
    payload.original_price_kes !== null &&
    payload.original_price_kes !== '' &&
    Number.isFinite(Number(payload.original_price_kes)) &&
    Number(payload.original_price_kes) > 0
      ? Number(payload.original_price_kes)
      : undefined;

  return {
    id: adId,
    title,
    description,
    sponsor,
    link_url: cleanHttpUrl(payload.link_url),
    image_url: cleanImageUrl(payload.image_url),
    active,
    owner_uid: typeof payload.owner_uid === 'string' ? payload.owner_uid : undefined,
    owner_username: typeof payload.owner_username === 'string' ? payload.owner_username.slice(0, 60) : undefined,
    owner_business_type:
      typeof payload.owner_business_type === 'string' && payload.owner_business_type.trim()
        ? payload.owner_business_type.trim().slice(0, 80)
        : undefined,
    verified_b2b_supplier:
      payload.verified_b2b_supplier === true ? true : undefined,
    shop_name: typeof payload.shop_name === 'string' ? payload.shop_name.trim().slice(0, 80) : sponsor,
    county: typeof payload.county === 'string' ? payload.county.trim().slice(0, 60) : undefined,
    town: typeof payload.town === 'string' ? payload.town.trim().slice(0, 60) : undefined,
    exact_location:
      typeof payload.exact_location === 'string' ? payload.exact_location.trim().slice(0, 120) : undefined,
    contact_info: typeof payload.contact_info === 'string' ? payload.contact_info.trim().slice(0, 80) : undefined,
    offer_policy: typeof payload.offer_policy === 'string' ? payload.offer_policy.trim().slice(0, 300) : undefined,
    payment_method:
      typeof payload.payment_method === 'string' ? payload.payment_method.trim().slice(0, 120) : undefined,
    mpesa_receipt:
      typeof payload.mpesa_receipt === 'string' ? payload.mpesa_receipt.trim().slice(0, 60) : undefined,
    amount_kes: Number.isFinite(Number(payload.amount_kes)) ? Number(payload.amount_kes) : undefined,
    ad_tier: tierSpec.id,
    tier_label:
      typeof payload.tier_label === 'string' && payload.tier_label.trim()
        ? payload.tier_label.trim().slice(0, 60)
        : tierSpec.label,
    duration_days: durationDays,
    priority_rank: priorityRank,
    expires_at:
      typeof payload.expires_at === 'string' && payload.expires_at.trim()
        ? payload.expires_at.trim().slice(0, 40)
        : undefined,
    department:
      typeof payload.department === 'string' && payload.department.trim()
        ? payload.department.trim().slice(0, 60)
        : undefined,
    promo_badge:
      typeof payload.promo_badge === 'string' && payload.promo_badge.trim()
        ? payload.promo_badge.trim().slice(0, 40)
        : undefined,
    promo_price_kes: parsedPromoKes,
    original_price_kes: parsedOriginalKes,
    valid_until:
      typeof payload.valid_until === 'string' && payload.valid_until.trim()
        ? payload.valid_until.trim().slice(0, 20)
        : undefined,
    status,
    updated: nowIso,
  };
}

export const POLICIES_SCHEMA_REVISION = 6;

export const DEFAULT_SETUP_GUIDE =
  '1. Compact Multi-Platform Apps (Android APK <15 MB, Windows .exe & Web PWA)\n' +
  '- Android (.apk): Download Maze® Household (maze.apk) or Maze® Business (maze-business.apk) from our official Release Portal, open the file, and enable "Install unknown apps" for your browser or Files app if prompted.\n' +
  '- Windows Desktop (.exe): Run Maze-Setup.exe (Household) or Maze-Business-Setup.exe (Business) on Windows 10 or Windows 11.\n' +
  '- Web & iPhone / iPad PWA: Open Maze® Household (/) or Maze® Business (/business) in Chrome, Edge, or Safari ("Install App" or Share -> Add to Home Screen).\n' +
  '- Sign in once via 6-digit Email OTP or Google Sign-In; edits queue offline automatically and sync across your connected devices when online.\n\n' +
  '2. Location (GPS) & Camera Permissions\n' +
  '- GPS Location is requested only when you tap "Use GPS Location" (in Market Prices, Trip Planner, Vendor Sign-Up, or Business Store Settings) so Maze® can match your nearest County & Town.\n' +
  '- You can also manually pick any of Kenya\'s 47 Counties and search 100+ known towns and estates per county without GPS.\n' +
  '- Camera access is requested only when you tap Barcode Scan for Household Barcode Radar or Business POS/Inventory.\n\n' +
  '3. Consumer Household Highlights (Nyumba Yangu)\n' +
  '- Track pantry stock levels and depletion cadences, log purchases, and review color-coded Calendar dots (Blue = Bought, Red = Depleted, Green = Planned Trip/Event).\n' +
  '- Plan Shopping Trips with Kenyan Matatu/Bus fare estimates, compare Verified live store prices vs. unverified community benchmarks, browse Promotions & Offers, run Single-Store or 2-Store Basket Optimization, log Habits & Events, and export A4 PDF statements.\n\n' +
  '4. Maze® Business (21 Workspaces), POS & KRA eTIMS Highlights\n' +
  '- Open More -> Business Type Grid to switch across 21 custom industry workspaces (Retail Shopping, Services/Salons, Travelling & Transport/SACCO, Food & Cafes, Fresh Groceries, Building & Hardware, Electronics, Clothes & Shoes, Fashion, Furniture, Home Accessories, Kitchen, School/Bookshop, Events & Planners, Utilities & Tools, Real Estate, ISPs & Fiber, Energy/Fuel/Solar, Wholesalers & Distributors, Agrovet & Farm, Pharmacy & Chemists).\n' +
  '- Queue barcode or manual SKU lookups into a unified Customer Cart, settle Cash, M-Pesa Express STK/C2B Till, Card ECR, Wallet QR, Split Payments, Customer Credit (Deni), or PesaLink/EFT/RTGS Bank Transfers, lock counter tills with 4-digit Cashier PINs, configure KRA eTIMS OSCU/VSCU Tax Bands, protect margins with Stock Safety Buffers & Price Visibility Shields, connect Read-Only ERP batch sync, and publish M-Pesa Express Promotions.';

export const DEFAULT_PRIVACY_POLICY =
  'Maze® (Nyumba Yangu & Maze® Business), operated by Maze Technologies (Sole Proprietorship, P.O. Box 00100, Nairobi, Kenya), respects your privacy and complies with the Kenya Data Protection Act, 2019, Google Play Data Safety, and Microsoft Store privacy standards.\n\n' +
  '1. Data Controller, Contact & Successor Entity Transfer\n' +
  '- Operator: Maze Technologies (Sole Proprietorship), P.O. Box 00100, Nairobi, Kenya.\n' +
  '- Privacy & Support Email: mazeverif@gmail.com | Support Phone: 0702 708 683.\n' +
  '- Successor Entity Clause: If Maze Technologies incorporates into a limited company or assigns operations to a successor legal entity, all intellectual property, cloud accounts, and active privacy obligations transfer cleanly without interruption or reduction in data protection.\n\n' +
  '2. Authentication, Devices & Explicit Permissions\n' +
  '- Accounts verify strictly via 6-digit Email OTP codes and Google Sign-In (paid SMS and WhatsApp OTP verification are not used).\n' +
  '- We store your username, verified email address, account role (Household or Business), and active session labels so you can inspect or revoke signed-in devices anytime in Settings & Account.\n' +
  '- Explicit Location & Camera Permissions: Device GPS coordinates (to match the nearest Kenyan County & Town) and Camera feeds (to decode product barcodes on-device) are accessed strictly when you tap a Location or Scan button. Raw barcode video frames stay on-device and are never uploaded.\n\n' +
  '3. Strict Consumer Isolation, Optional E2EE Vault & Encrypted Backups\n' +
  '- Standard Cloud Sync vs. Optional Zero-Knowledge Vault (E2EE): Standard Cloud Sync works out of the box. Household users may optionally enable client-side E2EE with a 26-character Recovery Key; encrypted records and private R2 attachments cannot be read by Maze® servers.\n' +
  '- Commercial Firewall & Consumer Privacy: Private household purchases, pantry stock, calendar logs, habits, subscriptions, and shopping trip budgets are completely isolated from Maze® Business merchants and sponsored ads. Vendors cannot inspect private consumer budgets or initiate unsolicited messages — all vendor chats start strictly when the consumer reaches out.\n\n' +
  '4. Public Vendor Storefronts, Commercial Safeguards & Community Safety\n' +
  '- Only Business SKUs explicitly marked "Public" appear on Vendor Prices alongside Shop Name, Category, Kenyan County/Town/Exact Location, your chosen Stock Display Badge (exact count or relative availability with Stock Safety Buffer), your chosen Price Visibility Shield scope, and vendor-compressed WebP images.\n' +
  '- Wholesale cost prices, supplier KRA PINs, profit margins, SACCO fuel/commission/maintenance entries, 4-digit Cashier PIN hashes, Deni credit ledgers, and POS till receipts remain private to the business owner and authorized staff.\n' +
  '- Community Market Prices & Events: Do not post private individuals\' phone numbers, personal names, or unauthorized photos. Public listings and events include a Report button for review.\n\n' +
  '5. Your Rights, Portable Exports & Permanent Deletion\n' +
  '- Export A4 PDF statements, CSV reports, or password-encrypted .mazebackup archives anytime, or permanently delete your account, public listings, messages, encrypted files, and cloud records via Settings & Account -> Delete Account.';

export const DEFAULT_TERMS_OF_SERVICE =
  'Maze® Household & Maze® Business — Terms of Service & End-User License Agreement (EULA)\n' +
  'Effective: 2026  |  Maze Technologies (Sole Proprietorship), P.O. Box 00100, Nairobi, Kenya\n\n' +
  '1. EULA Software License, Dual Apps & Successor Assignment\n' +
  '- License Grant: Maze Technologies grants you a non-exclusive, revocable, non-transferable license to run Maze® Household (Web PWA, Android APK, Windows Desktop) for personal/household expense planning and Maze® Business for licensed retail, wholesale, hospitality, service, SACCO transport, agrovet, pharmacy, real estate, ISP, energy, construction, or event operations.\n' +
  '- Prohibited Conduct: You may not reverse-engineer authentication, offline subscription license signatures, KRA eTIMS signing helpers, or encryption modules; scrape or bulk-harvest catalog/vendor price feeds; automate spam accounts; or bypass 4-digit Cashier PINs and role restrictions.\n' +
  '- Successor Assignment: All platform rights, trademarks, and active user agreements with Maze Technologies transfer automatically to any incorporated or successor legal entity operating Maze®.\n\n' +
  '2. Neutral Price Directory & Non-Custodial Platform Disclaimer\n' +
  '- Maze® does not buy, hold inventory, ship, dispense medicines, provide transport/ISP/solar installations, or act as a bank/escrow custodian between buyers and vendors. All sales, services, fares, rentals, and tickets transact directly between the consumer and the licensed business.\n' +
  '- Catalog reference prices, matatu/corridor fare estimates, basket optimization routes, and community prices are informational planning aids; always confirm final shelf availability, licensing, and price at purchase.\n\n' +
  '3. Business Conduct Across 21 Categories & KRA eTIMS Responsibility\n' +
  '- Merchants operating in Retail, Wholesale, Food, Groceries, Services, Transport/SACCO, Construction, Electronics, Apparel, Fashion, Furniture, Home, Kitchen, School, Events, Tools, Real Estate, ISPs, Energy, Agrovet & Farm, or Pharmacy & Chemists must list accurate KES pricing, authentic specifications/units, truthful availability, and valid Kenyan locations.\n' +
  '- Regulatory & Clinical Duty: Pharmacies/Chemists, Agrovets, Petroleum/LPG Energy dealers, Transport SACCOs, and Real Estate operators remain solely responsible for maintaining valid PPB, PCPB/KVB, EPRA, NTSA, or county business permits and complying with prescription, withdrawal-period, safety, and tax laws.\n' +
  '- Tax & KRA eTIMS: Tax band mappings (A/B/C/D/E), OSCU/VSCU invoice queuing, and Business Summary estimates are workflow tools; each business remains responsible for verifying its KRA PIN, item classification codes, and statutory tax filings.\n\n' +
  '4. Subscriptions, Trials, Grace Periods, Paid Promotions & ERP Batch Connectors\n' +
  '- Business Plans & Trials: New merchant workspaces start on a 30-day Growth Trial and may select Free, Starter, Growth, Business, or Enterprise billing (monthly or discounted annual), plus an optional KRA eTIMS add-on on Free/Starter (included free on Growth and above). If a paid subscription lapses, a 3-day grace period preserves editing before transitioning cleanly to the Free plan; SKUs exceeding Free vertical limits remain sellable in POS while new SKU additions above the cap require upgrading.\n' +
  '- Payment & Settlement Recording: Cash, M-Pesa Express STK, Card ECR, Wallet QR, Bank Transfer clearing statuses (Pending/Verified), and Customer Credit (Deni) ledgers accurately track business records; M-Pesa Express subscription or promotion payments activate upon verified payment confirmation.\n' +
  '- Read-Only ERP Batch Sync: Optional Odoo, ERPNext, Microsoft Dynamics, or CSV batch schedules sync catalog counts without giving third parties access to private consumer data.\n\n' +
  '5. Security, Account Termination & Governing Law\n' +
  '- Safeguard your Email OTP codes, Google account, password, 4-digit Cashier Till PINs, Store Sync keys, and optional E2EE 26-character Recovery Key (lost passwords without an E2EE Recovery Key cannot unlock zero-knowledge encrypted records).\n' +
  '- Violating listings, counterfeit offers, or abusive accounts may be suspended to protect community safety. You may permanently delete your account anytime in Settings & Account. Governed by the laws of the Republic of Kenya. © 2026 Maze Technologies.';

export const DEFAULT_AD_POLICY =
  'Maze® Sponsored Promotions & Paid Visibility Standards:\n\n' +
  '- Clearly Labelled & Click-to-Expand: Promotional offers appear in the Market Prices "Promotions & Offers" feed and approved placements with a "Sponsored" badge, store location, and headline, expanding only when clicked to display offer terms and direct chat.\n' +
  '- Instant M-Pesa Express Publishing: Merchants submit their offer headline, terms, accepted payment methods, and poster image inside Maze® Business and pay the selected tier fee via M-Pesa Express STK Push.\n' +
  '- Zero Surveillance & Consumer Firewall: Promotions never read, profile, or target private household purchases, pantry inventories, habits, or budgets.\n' +
  '- Prohibited Content & Moderation: Fraudulent discounts, counterfeit goods, illegal prescriptions, unlicensed financial/pyramid schemes, gambling, tobacco/alcohol, adult content, unauthorized personal photos/numbers, and false medical claims are prohibited and subject to removal.';

function sanitizeDownloadUrlOverride(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim().slice(0, 512);
  if (!trimmed) return undefined;
  if (/^https:\/\//i.test(trimmed)) return trimmed;
  return undefined;
}

function normalizeDownloadUrls(raw: unknown): Policies['download_urls'] | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const obj = raw as Record<string, unknown>;
  const clean = {
    ...(sanitizeDownloadUrlOverride(obj.android_consumer)
      ? { android_consumer: sanitizeDownloadUrlOverride(obj.android_consumer) }
      : {}),
    ...(sanitizeDownloadUrlOverride(obj.android_business)
      ? { android_business: sanitizeDownloadUrlOverride(obj.android_business) }
      : {}),
    ...(sanitizeDownloadUrlOverride(obj.windows_consumer)
      ? { windows_consumer: sanitizeDownloadUrlOverride(obj.windows_consumer) }
      : {}),
    ...(sanitizeDownloadUrlOverride(obj.windows_business)
      ? { windows_business: sanitizeDownloadUrlOverride(obj.windows_business) }
      : {}),
  };
  return Object.keys(clean).length > 0 ? clean : undefined;
}

export function normalizeMediaStorageMode(raw: unknown): 'd1_inline_webp' | 'cloudflare_r2' {
  return raw === 'cloudflare_r2' ? 'cloudflare_r2' : 'd1_inline_webp';
}

export function defaultPolicies(): Policies {
  return {
    setup_guide: DEFAULT_SETUP_GUIDE,
    privacy_policy: DEFAULT_PRIVACY_POLICY,
    terms_of_service: DEFAULT_TERMS_OF_SERVICE,
    ad_policy: DEFAULT_AD_POLICY,
    latest_android_version: APP_VERSION,
    android_download_url: DEFAULT_DOWNLOAD_URL,
    updated: '',
    policy_revision: POLICIES_SCHEMA_REVISION,
    pricing: defaultPricingConfig(),
    storage_mode: 'd1_inline_webp',
  };
}

export function mergeStoredPolicies(stored?: Partial<Policies> | null): Policies {
  const base = defaultPolicies();
  if (!stored || typeof stored !== 'object') {
    return base;
  }
  const storedRevision = Number(stored.policy_revision || 0);
  if (storedRevision >= POLICIES_SCHEMA_REVISION) {
    for (const [k, v] of Object.entries(stored)) {
      if (v !== undefined && v !== null) {
        (base as unknown as Record<string, unknown>)[k] = v;
      }
    }
  } else {
    // Preserve admin release version, download link, and any custom pricing while upgrading older policy/EULA text
    if (typeof stored.latest_android_version === 'string' && stored.latest_android_version.trim()) {
      base.latest_android_version = stored.latest_android_version.trim();
    }
    if (typeof stored.android_download_url === 'string' && stored.android_download_url.trim()) {
      base.android_download_url = stored.android_download_url.trim();
    }
    if (typeof stored.updated === 'string') {
      base.updated = stored.updated;
    }
  }
  base.pricing = normalizePlatformPricing(stored.pricing || base.pricing);
  base.storage_mode = normalizeMediaStorageMode(stored.storage_mode ?? base.storage_mode);
  const cleanDl = normalizeDownloadUrls(stored.download_urls ?? base.download_urls);
  if (cleanDl) base.download_urls = cleanDl;
  else delete base.download_urls;
  base.policy_revision = POLICIES_SCHEMA_REVISION;
  base.android_download_url = resolveLiveDownloadUrl(base.android_download_url);
  return base;
}

export function parseVersion(ver: string): number[] {
  const clean = String(ver || '').trim().replace(/^[vV]/, '');
  if (!clean) return [0];
  return clean.split('.').map((part) => {
    const digits = part.replace(/\D+/g, '');
    return digits ? Number.parseInt(digits, 10) : 0;
  });
}

export function isNewerVersion(latest: string, current = APP_VERSION): boolean {
  const a = parseVersion(latest);
  const b = parseVersion(current);
  const width = Math.max(a.length, b.length);
  for (let i = 0; i < width; i += 1) {
    const av = a[i] ?? 0;
    const bv = b[i] ?? 0;
    if (av !== bv) return av > bv;
  }
  return false;
}

export function normalizePolicies(payload: Record<string, unknown>, nowIso: string): Policies {
  const base = defaultPolicies();
  const ver = String(payload.latest_android_version ?? base.latest_android_version)
    .trim()
    .replace(/^[vV]/, '')
    .slice(0, 24);
  if (!ver || !/\d/.test(ver)) {
    throw new Error('Enter a valid version number such as 2.0.0');
  }
  const url = resolveLiveDownloadUrl(payload.android_download_url ?? base.android_download_url);
  if (!url) {
    throw new Error('Enter a valid release portal URL starting with https://');
  }
  const downloadUrls = normalizeDownloadUrls(payload.download_urls);
  return {
    setup_guide: String(payload.setup_guide || base.setup_guide).trim().slice(0, 16000),
    privacy_policy: String(payload.privacy_policy || base.privacy_policy).trim().slice(0, 16000),
    terms_of_service: String(payload.terms_of_service || base.terms_of_service).trim().slice(0, 16000),
    ad_policy: String(payload.ad_policy || base.ad_policy).trim().slice(0, 16000),
    latest_android_version: ver,
    android_download_url: url,
    updated: nowIso,
    policy_revision: POLICIES_SCHEMA_REVISION,
    pricing: normalizePlatformPricing(payload.pricing, nowIso),
    storage_mode: normalizeMediaStorageMode(payload.storage_mode),
    ...(downloadUrls ? { download_urls: downloadUrls } : {}),
  };
}
