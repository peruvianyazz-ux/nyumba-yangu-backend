export type Category =
  | 'Pantry & Kitchen'
  | 'Cleaning & Laundry'
  | 'Bath & Personal Care'
  | 'Home & Essentials'
  | 'Beddings'
  | 'Electronics'
  | 'Clothes'
  | 'Tools'
  | 'Utilities'
  | 'Medicine'
  | 'Subscriptions'
  | 'Miscellaneous'
  | string;

export type Cadence =
  | 'Weekly'
  | 'Weekly/Biweekly'
  | 'Biweekly'
  | 'Monthly'
  | 'Quarterly'
  | 'Yearly'
  | 'As Needed'
  | string;

export type Unit = 'ml' | 'L' | 'kg' | 'unit(s)';

export type SubscriptionFrequency = 'Weekly' | 'Biweekly' | 'Monthly' | 'Quarterly' | 'Yearly' | string;

export interface Product {
  name: string;
  category: string;
  cadence: string;
  brand?: string;
}

export interface Purchase {
  id: string;
  product: string;
  brand?: string;
  bought: string;
  qty: number;
  unit?: Unit | string;
  unit_price: number;
  store: string;
  depleted: string;
  note: string;
  by: string;
}

export interface SubscriptionRecord {
  id: string;
  name: string;
  frequency: SubscriptionFrequency;
  price: number;
  paid_date: string;
  next_due: string;
  provider?: string;
  note?: string;
  by: string;
}

export interface PersonalPlan {
  id: string;
  title: string;
  date: string;
  notes: string;
  done: boolean;
  missed_dismissed?: boolean;
  by: string;
}

export interface ShoppingItem {
  id: string;
  product: string;
  brand?: string;
  qty: number;
  unit?: Unit | string;
  est_price: number;
  trip_id: string | null;
  picked: boolean;
  by: string;
}

export interface ShoppingTrip {
  id: string;
  date: string;
  title: string;
  notes: string;
  done: boolean;
  by: string;
}

export interface MonthRecord {
  habit_days: Record<string, number[]>;
  [key: string]: unknown;
}

export interface HouseholdData {
  products: Product[];
  habits: string[];
  custom_categories?: string[];
  custom_cadences?: string[];
  months: Record<string, MonthRecord>;
  purchases: Purchase[];
  subscriptions?: SubscriptionRecord[];
  plans?: PersonalPlan[];
  shopping_items: ShoppingItem[];
  trips: ShoppingTrip[];
}

export interface SyncChange {
  kind:
    | 'products'
    | 'purchases'
    | 'subscriptions'
    | 'plans'
    | 'shopping_items'
    | 'trips'
    | 'habits'
    | 'custom_categories'
    | 'custom_cadences'
    | 'habit_day'
    | 'month_field';
  key: string;
  base: unknown;
  new: unknown;
}

export interface SyncConflict {
  kind: SyncChange['kind'];
  key: string;
  mine: unknown;
  theirs: unknown;
}

export interface MarketPriceEntry {
  id: string;
  product: string;
  brand?: string;
  qty: number;
  unit: Unit | string;
  store: string;
  price: number;
  display_name: string;
  date: string;
  anonymous?: boolean;
  owner_uid?: string;
  is_mine?: boolean;
  allow_message?: boolean;
  entry_type?: 'purchase' | 'subscription';
}

export interface VendorProfile {
  shop_name: string;
  county: string;
  town: string;
  exact_location: string;
  contact_info?: string;
}

export interface VendorSku {
  id: string;
  sku_code: string;
  barcode?: string;
  name: string;
  brand?: string;
  category: string;
  unit: string;
  cost_price: number;
  sell_price: number;
  units_remaining: number;
  reorder_level: number;
  published: boolean;
  contact_info?: string;
  updated: string;
}

export interface VendorSale {
  id: string;
  sku_id: string;
  sku_name: string;
  qty: number;
  unit_price: number;
  cost_price: number;
  total: number;
  profit: number;
  channel: 'manual' | 'pos';
  date: string;
  note?: string;
}

export interface VendorRestockPurchase {
  id: string;
  sku_id?: string;
  item_name: string;
  supplier: string;
  category: string;
  qty: number;
  unit_cost: number;
  total_cost: number;
  date: string;
  note?: string;
}

export interface PosSyncEvent {
  id: string;
  event_id: string;
  type: 'sale' | 'restock' | 'price_update';
  sku_ref: string;
  qty: number;
  status: 'applied' | 'unmatched' | 'duplicate';
  message: string;
  created: string;
}

export interface PosConnectorStatus {
  configured: boolean;
  key_prefix: string | null;
  last_sync: string | null;
  events: PosSyncEvent[];
}

export interface VendorListing {
  id: string;
  vendor_uid: string;
  vendor_username: string;
  shop_name: string;
  county: string;
  town: string;
  exact_location: string;
  contact_info?: string;
  allow_message: boolean;
  product: string;
  brand?: string;
  category: string;
  unit: string;
  price: number;
  units_remaining: number;
  updated: string;
}

export interface SponsoredAd {
  id: string;
  title: string;
  description: string;
  sponsor: string;
  link_url: string;
  image_url: string;
  active: boolean;
  owner_uid?: string;
  status?: 'pending' | 'active' | 'paused';
  updated: string;
}

export interface Policies {
  setup_guide: string;
  privacy_policy: string;
  terms_of_service: string;
  ad_policy: string;
  latest_android_version: string;
  android_download_url: string;
  updated: string;
}

export interface ChatMessage {
  id: string;
  thread_id: string;
  from: 'user' | 'admin' | 'system' | string;
  sender_name?: string;
  body: string;
  created: string;
  received: string;
  delivered: string | null;
  read: string | null;
  queued?: boolean;
}

export interface ChatThreadSummary {
  uid: string;
  thread_id: string;
  username: string;
  kind?: 'support' | 'peer';
  unread: number;
  last: {
    id: string;
    from: string;
    body: string;
    created: string;
    received: string;
  } | null;
}

export interface SearchableUser {
  uid: string;
  username: string;
  role: 'consumer' | 'vendor' | 'admin';
  shop_name?: string;
  county?: string;
  town?: string;
}

export interface ActiveSessionInfo {
  id: string;
  device_label: string;
  created: string;
  last_seen: string;
  current: boolean;
}

export interface AdminAccountSummary {
  uid: string;
  username: string;
  email: string | null;
  email_verified: boolean;
  admin: boolean;
  role: 'consumer' | 'vendor' | 'admin';
  created: string;
}

export interface SessionInfo {
  token: string;
  username: string;
  uid: string;
  admin: boolean;
  role: 'consumer' | 'vendor' | 'admin';
  email?: string | null;
  msg_visible: boolean;
  vendor_profile?: VendorProfile | null;
}

export interface StatementRow {
  no: number;
  date: string;
  product: string;
  brand?: string;
  store: string;
  qty: number;
  unit_price: number;
  total: number;
  running: number;
  ref: string;
  note: string;
  by: string;
}

export interface StatementResult {
  rows: StatementRow[];
  total: number;
  count: number;
  by_month: Record<string, number>;
  start: string | null;
  end: string | null;
  undated: number;
}
