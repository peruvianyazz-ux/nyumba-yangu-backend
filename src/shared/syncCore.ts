import { DEFAULT_PRODUCTS, defaultProductDicts } from './catalog.ts';
import { sanitizeProductPhotoDataUrl } from '../lib/imageCompression.ts';
import type {
  HouseholdData,
  MarketPriceEntry,
  Policies,
  Product,
  SponsoredAd,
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
  return !brand && def.name === p.name && def.category === p.category && def.cadence === p.cadence;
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
  if (!text.startsWith('https://') && !text.startsWith('http://')) {
    throw new Error('URL must start with https:// or http://');
  }
  return text.slice(0, 500);
}

export function cleanImageUrl(url: unknown): string {
  const text = String(url ?? '').trim();
  if (!text) return '';
  if (text.startsWith('https://') || text.startsWith('http://')) {
    return text.slice(0, 500);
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

  const imageUrl = sanitizeProductPhotoDataUrl(payload.image_url);
  const entry: MarketPriceEntry = {
    id: entryId,
    product,
    brand,
    qty,
    unit,
    store,
    price,
    display_name: anonymous ? 'Anonymous' : String(displayName || 'Member').trim().slice(0, 40) || 'Member',
    date: entryDate,
    anonymous,
    entry_type: entryType,
    ...(imageUrl ? { image_url: imageUrl } : {}),
  };
  if (ownerUid) {
    entry.owner_uid = ownerUid;
  }
  return entry;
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
    status,
    updated: nowIso,
  };
}

export const DEFAULT_SETUP_GUIDE =
  '1. Lightweight Android App (.apk under 15 MB)\n' +
  '- Download the latest compact Maze® APK from our official release portal.\n' +
  "- Open the downloaded .apk file and allow 'Install unknown apps' for your browser/files app if prompted.\n" +
  '- Sign in once while online; after that, Maze® works offline and syncs bundled updates automatically.\n\n' +
  '2. Windows Desktop App (Maze-Setup.exe)\n' +
  '- Install Maze-Setup.exe on Windows 10 or Windows 11 for both Maze® Household and Maze® Business.\n' +
  '- Sign in with your existing account to sync purchases, subscriptions, planner, sales, POS cashiers, and market prices.\n\n' +
  '3. Web & Installable PWA (iPhone / iPad / Chrome / Edge)\n' +
  '- Open Maze® Household (/) or Maze® Business (/business) on the web and tap "Install App".\n' +
  '- All changes cache locally immediately and sync in compressed bundles every 10 minutes or shortly after edits.\n\n' +
  '4. Printing & A4 PDF Export\n' +
  '- Tap Download A4 PDF or Print / Android PDF inside Summary on Web, Android, or Windows to save or print reports directly.\n\n' +
  '5. Maze® Business, Multi-Cashier PIN & M-Pesa Express Paid Ads\n' +
  '- Store owners configure their Kenyan County, Town, and Exact Location, manage bulk purchases & SKU inventory with market benchmarks, set up 4-digit Cashier Till PINs to lock counter devices to POS Sales only, sync external tills via Store Sync API Key, and publish instant store ads via M-Pesa Express (STK Push).';

export const DEFAULT_PRIVACY_POLICY =
  'Maze® (Nyumba Yangu & Maze® Business), operated by Maze Technologies (Sole Proprietorship, P.O. Box 00100, Nairobi, Kenya), respects your privacy and complies with the Kenya Data Protection Act, 2019, as well as Google Play and Microsoft Store data safety standards.\n\n' +
  '1. Data Controller, Sole Proprietorship & Successor Entity Transfer\n' +
  '- Operator: Maze Technologies (Sole Proprietorship), P.O. Box 00100, Nairobi, Kenya.\n' +
  '- Privacy & Support Email: mazeverif@gmail.com | Phone / WhatsApp: 0702 708 683.\n' +
  '- Successor Entity Clause: If Maze Technologies incorporates into a limited company or transfers its platform operations to a successor legal entity, all intellectual property, cloud accounts, and active privacy obligations automatically transfer cleanly to that successor entity without disrupting your service or weakening your data protections.\n\n' +
  '2. Strict Consumer Expense Isolation & Admin Separation\n' +
  '- Account Identity & OTP: Username, OTP-verified email address, account role (Consumer or Business), and signed-in session device labels you can inspect and revoke anytime.\n' +
  '- Strict Consumer Expense Isolation: Your private household purchases, custom categories, subscriptions, habits, and personal plans are completely isolated from Maze® Business vendors and paid promotions. Vendor ads NEVER track, profile, or access your household spending; vendor contact is strictly consumer-initiated when you choose to tap an ad or start a private chat.\n' +
  '- Admin Directory Boundary: Administrators cannot inspect private household spend totals or item ledgers — admin account directories display usernames and email addresses only.\n\n' +
  '3. Merchant POS & Inventory Confidentiality\n' +
  '- Store cost prices, profit margins, restock invoices, cashier shift totals, 4-digit cashier PIN hashes, and M-Pesa/cash sales ledgers belong strictly to the store account and are never exposed publicly.\n' +
  '- Only SKUs explicitly marked "Public" appear on Vendor Prices alongside Store Name, County, Town, and Exact Location.\n\n' +
  '4. Community Market Privacy & Reporting\n' +
  '- When sharing Community Market Prices (anonymously or with your username), NEVER post phone numbers, personal names, or photos of private individuals without consent. Every community price row includes an in-app Report button for prompt moderation.\n\n' +
  '5. Your Rights & Permanent Deletion\n' +
  '- You may export A4 PDF statements or permanently delete your account and all synced cloud records anytime via Settings -> Delete Account & Cloud Data.';

export const DEFAULT_TERMS_OF_SERVICE =
  'Maze® Household & Maze® Business — Terms of Service & End-User License Agreement (EULA)\n' +
  'Effective: 2026  |  Maze Technologies (Sole Proprietorship), P.O. Box 00100, Nairobi, Kenya\n\n' +
  '1. License Grant, Dual Portals & Successor Assignment\n' +
  '- Maze® Household grants a personal, non-exclusive license for household inventory, subscriptions, shopping planning, and expenditure records.\n' +
  '- Maze® Business grants participating merchants and cashiers a commercial workspace for stock management, 4-digit Cashier Till PIN control, POS sync, Vendor Prices publishing, and paid M-Pesa Express promotions.\n' +
  '- Successor Assignment: All platform rights, trademarks, and active user agreements with Maze Technologies transfer automatically to any incorporated or successor entity operating Maze®.\n\n' +
  '2. Community Marketplace, Vendors & Reporting Conduct\n' +
  '- Community prices and vendor stock listings must reflect truthful local prices and genuine availability. Posting phone numbers, personal names, or photos of individuals without consent, spam, or misleading prices will lead to listing removal or account suspension.\n' +
  '- Users may flag inaccurate or abusive community entries via the built-in Report button.\n\n' +
  '3. Paid Ads via M-Pesa Express & Account Security\n' +
  '- Self-serve promotional ads publish live once Safaricom M-Pesa Express STK callback confirms payment. Ads remain subject to policy moderation and may be suspended if found misleading or non-compliant.\n' +
  '- Keep your OTP-verified email, password, 4-digit cashier PINs, and Store Sync API keys secure.\n\n' +
  '4. Termination & Governing Law\n' +
  '- You may delete your account and all synced cloud data anytime via Account Settings. Governed by the laws of the Republic of Kenya. © 2026 Maze Technologies.';

export const DEFAULT_AD_POLICY =
  'Maze® Paid Ads & M-Pesa Express Vendor Standards:\n\n' +
  "- Clearly Labelled & Click-to-Expand: Promotional cards show a compact 'Sponsored' badge, store location, headline, and thumbnail, expanding cleanly only when clicked to reveal full offer policy, payment methods, and 'Learn More · Private Chat'.\n" +
  '- Instant STK Push Publishing: Vendors submit their shop poster, offer policy, and accepted payment methods in Maze® Business and confirm payment via Safaricom M-Pesa Express STK Push. Verified callbacks publish the ad immediately across Summary, Market Prices, and Vendor Prices.\n' +
  '- Zero Intrusive Pop-ups & Strict Consumer Isolation: Promotions never track or read your private household purchase ledger.\n' +
  '- Moderation & Prohibited Content: Administrators can suspend non-compliant ads anytime. Fraudulent pricing, counterfeit goods, gambling, tobacco/alcohol, adult content, personal data without consent, and unverified medical claims are prohibited.';

export function defaultPolicies(): Policies {
  return {
    setup_guide: DEFAULT_SETUP_GUIDE,
    privacy_policy: DEFAULT_PRIVACY_POLICY,
    terms_of_service: DEFAULT_TERMS_OF_SERVICE,
    ad_policy: DEFAULT_AD_POLICY,
    latest_android_version: APP_VERSION,
    android_download_url: DEFAULT_DOWNLOAD_URL,
    updated: '',
  };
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
  return {
    setup_guide: String(payload.setup_guide || base.setup_guide).trim().slice(0, 12000),
    privacy_policy: String(payload.privacy_policy || base.privacy_policy).trim().slice(0, 12000),
    terms_of_service: String(payload.terms_of_service || base.terms_of_service).trim().slice(0, 12000),
    ad_policy: String(payload.ad_policy || base.ad_policy).trim().slice(0, 12000),
    latest_android_version: ver,
    android_download_url: url,
    updated: nowIso,
  };
}
