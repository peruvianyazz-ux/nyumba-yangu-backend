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
  image_url?: string;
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
  image_url?: string;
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
  preferred_shop?: string;
  vendor_listing_id?: string;
  specs_note?: string;
  image_url?: string;
}

export type TransportMode =
  | 'matatu'
  | 'bus'
  | 'sgr'
  | 'shuttle'
  | 'boda'
  | 'tuktuk'
  | 'walk'
  | 'personal_car'
  | string;

export interface ShoppingTrip {
  id: string;
  date: string;
  title: string;
  notes: string;
  done: boolean;
  by: string;
  origin_county?: string;
  origin_town?: string;
  destination_county?: string;
  destination_town?: string;
  transport_mode?: TransportMode;
  est_fare_kes?: number;
  round_trip?: boolean;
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
  barcode?: string;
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
  image_url?: string;
}

export type StockDisplayMode = 'exact' | 'relative';

export interface VendorProfile {
  shop_name: string;
  county: string;
  town: string;
  exact_location: string;
  contact_info?: string;
  icon?: string;
  stock_display_mode?: StockDisplayMode;
  business_type?: string;
}

export interface VendorSku {
  id: string;
  sku_code: string;
  barcode?: string;
  name: string;
  brand?: string;
  category: string;
  unit: string;
  canonical_key?: string;
  specs?: string;
  item_mode?: string;
  custom_fields?: Record<string, string>;
  image_url?: string;
  cost_price: number;
  sell_price: number;
  units_remaining: number;
  initial_stock?: number;
  reorder_level: number;
  published: boolean;
  contact_info?: string;
  updated: string;
}

export type VendorStaffRole = 'owner' | 'manager' | 'cashier';

export interface VendorStaffMember {
  id: string;
  shop_uid: string;
  name: string;
  role: VendorStaffRole;
  active: boolean;
  created: string;
}

export type SalePaymentMethod = 'cash' | 'mpesa' | 'credit' | 'split';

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
  payment_method?: SalePaymentMethod;
  cash_amount?: number;
  mpesa_amount?: number;
  customer_name?: string;
  paid?: boolean;
  cashier_id?: string;
  cashier_name?: string;
}

export type VendorExpenseMode =
  | 'resale_stock'
  | 'ingredient_supply'
  | 'fleet_expense'
  | 'service_consumable'
  | 'event_expense';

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
  payment_status?: 'paid' | 'credit';
  paid?: boolean;
  expense_mode?: VendorExpenseMode;
  custom_fields?: Record<string, string>;
}

export interface TransportDispatchRecord {
  id: string;
  date: string;
  departure_time: string;
  eta: string;
  vehicle_plate: string;
  driver_name: string;
  route: string;
  seats_total: number;
  seats_booked: number;
  fare_kes: number;
  fuel_cost_kes: number;
  driver_commission_kes: number;
  driver_commission_mode?: 'manual' | 'percent';
  driver_commission_pct?: number;
  maintenance_cost_kes: number;
  stage_fee_kes: number;
  status: 'boarding' | 'en_route' | 'arrived';
  note?: string;
  updated?: string;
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
  vendor_icon?: string;
  business_type?: string;
  shop_name: string;
  county: string;
  town: string;
  exact_location: string;
  contact_info?: string;
  allow_message: boolean;
  product: string;
  brand?: string;
  barcode?: string;
  category: string;
  unit: string;
  canonical_key?: string;
  specs?: string;
  item_mode?: string;
  custom_fields?: Record<string, string>;
  image_url?: string;
  price: number;
  units_remaining: number;
  initial_stock?: number;
  stock_display_mode?: StockDisplayMode;
  updated: string;
}

export type SponsoredAdStatus =
  | 'unpaid'
  | 'published'
  | 'suspended'
  | 'pending'
  | 'active'
  | 'paused';

export interface SponsoredAd {
  id: string;
  title: string;
  description: string;
  sponsor: string;
  link_url: string;
  image_url: string;
  active: boolean;
  owner_uid?: string;
  owner_username?: string;
  shop_name?: string;
  county?: string;
  town?: string;
  exact_location?: string;
  contact_info?: string;
  offer_policy?: string;
  payment_method?: string;
  mpesa_receipt?: string;
  amount_kes?: number;
  status?: SponsoredAdStatus;
  updated: string;
}

export interface MpesaPaymentRecord {
  checkout_request_id: string;
  merchant_request_id?: string;
  ad_id: string;
  owner_uid: string;
  phone: string;
  amount: number;
  status: 'pending' | 'completed' | 'failed';
  mpesa_receipt?: string;
  result_code?: number;
  result_desc?: string;
  created: string;
  updated: string;
}

export interface SkuIntelligence {
  skuId: string;
  marginPct: number;
  profitPerUnit: number;
  sold30d: number;
  daysOfCover: number | null;
  marketAvgPrice: number | null;
  pricePosition: 'below_market' | 'at_market' | 'above_market' | 'unbenchmarked';
  reorderCapitalNeeded: number;
}

export interface ShiftPaymentSummary {
  cashTotal: number;
  mpesaTotal: number;
  creditTotal: number;
  splitTotal: number;
  totalRevenue: number;
  saleCount: number;
  unpaidCreditCount: number;
}

export interface Policies {
  setup_guide: string;
  privacy_policy: string;
  terms_of_service: string;
  ad_policy: string;
  latest_android_version: string;
  android_download_url: string;
  updated: string;
  policy_revision?: number;
}

export interface ChatMessage {
  id: string;
  thread_id: string;
  from: 'user' | 'admin' | 'system' | string;
  sender_name?: string;
  sender_icon?: string;
  sender_role?: 'consumer' | 'vendor' | 'admin';
  sender_shop_name?: string;
  body: string;
  created: string;
  received: string;
  delivered: string | null;
  read: string | null;
  queued?: boolean;
}

export const ANNOUNCEMENTS_THREAD_ID = 'group:announcements';

export interface ChatThreadSummary {
  uid: string;
  thread_id: string;
  username: string;
  kind?: 'support' | 'peer' | 'announcement';
  role?: 'consumer' | 'vendor' | 'admin';
  shop_name?: string;
  subtitle?: string;
  readonly?: boolean;
  icon?: string;
  unread: number;
  last: {
    id: string;
    from: string;
    sender_name?: string;
    body: string;
    created: string;
    received: string;
    delivered?: string | null;
    read?: string | null;
  } | null;
}

export interface SearchableUser {
  uid: string;
  username: string;
  role: 'consumer' | 'vendor' | 'admin';
  shop_name?: string;
  county?: string;
  town?: string;
  icon?: string;
}

export type MarketplaceDepartment =
  | 'Shopping'
  | 'Travelling & Transport'
  | 'Building & Construction'
  | 'Electronics'
  | 'Clothes & Shoes'
  | 'Fashion'
  | 'Utilities & Tools'
  | 'School'
  | 'Events & Planners'
  | 'Furniture'
  | 'Home Accessories'
  | 'Kitchen'
  | 'Food'
  | 'Groceries'
  | 'Services'
  | 'Real Estate'
  // Legacy department names preserved for compatibility
  | 'Hardware & Construction'
  | 'Clothes & Fashion'
  | 'Shoes & Footwear'
  | 'Fast Food & Restaurant Food'
  | 'Groceries & Household';

export interface ExtraCatalogItem {
  id: string;
  name: string;
  barcode?: string;
  department: MarketplaceDepartment | string;
  category: string;
  brand?: string;
  unit: string;
  canonical_key?: string;
  specs?: string;
  ref_price: number;
  store_hint: string;
  county?: string;
  image_url?: string;
}

export interface TransportRoute {
  id: string;
  origin_county: string;
  origin_town: string;
  destination_county: string;
  destination_town: string;
  mode: TransportMode;
  operator_hint: string;
  distance_km: number;
  est_duration_min: number;
  fare_min_kes: number;
  fare_max_kes: number;
  fare_typical_kes: number;
  notes?: string;
}

export interface CatalogSearchResponse {
  items: ExtraCatalogItem[];
  total: number;
  catalog_universe_total: number;
  department_counts: Record<string, number>;
  page: number;
  limit: number;
  total_pages: number;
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
  approved?: boolean;
  business_type?: string | null;
  shop_name?: string | null;
  auth_provider?: string;
  created: string;
}

export interface AdminOverviewStats {
  users_total: number;
  consumers_count: number;
  vendors_count: number;
  admins_count: number;
  suspended_count: number;
  unverified_count: number;
  market_prices_count: number;
  vendor_listings_count: number;
  events_count: number;
  ads_total_count: number;
  ads_published_count: number;
  test_accounts_active: number;
}

export interface AdminOverviewResponse {
  ok: boolean;
  stats: AdminOverviewStats;
  recent_market_prices: MarketPriceEntry[];
  recent_vendor_listings: VendorListing[];
  recent_events: LocalEvent[];
}

export interface VaultEnvelope {
  vault_salt: string;
  wrapped_dek_pw: string;
  wrapped_dek_recovery?: string;
  has_recovery?: boolean;
  version: number;
  updated_at: number;
}

export interface EncryptedVaultRecord {
  user_id: string;
  vault_salt: string;
  wrapped_dek_pw: string;
  wrapped_dek_recovery: string;
  vault_ciphertext: string;
  version: number;
  updated_at: number;
}

export interface EncryptedFileMeta {
  file_id: string;
  size_bytes: number;
  mime_type: string;
  created_at: number;
}

export interface SessionInfo {
  token: string;
  username: string;
  uid: string;
  admin: boolean;
  role: 'consumer' | 'vendor' | 'admin';
  email?: string | null;
  phone_number?: string | null;
  auth_provider?: 'password' | 'google' | 'phone';
  has_local_password?: boolean;
  msg_visible: boolean;
  vendor_profile?: VendorProfile | null;
  vault_envelope?: VaultEnvelope | null;
}

export interface VerticalQuickAction {
  id: string;
  label: string;
  subtitle: string;
  kind:
    | 'event_setup_cost'
    | 'event_publish_seats'
    | 'event_log_tickets'
    | 'transport_add_route'
    | 'transport_dispatch'
    | 'quick_sku'
    | 'quick_expense'
    | 'scan_barcode'
    | 'export_pdf'
    | 'pos_checkout';
  accent?: 'primary' | 'amber' | 'slate';
  prefill?: {
    name?: string;
    category?: string;
    unit?: string;
    item_mode?: string;
    expense_mode?: VendorExpenseMode;
    custom_fields?: Record<string, string>;
  };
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

export type EventCategory =
  | 'Market & Pop-Up'
  | 'Community & Charity'
  | 'Sports & Fitness'
  | 'Music & Culture'
  | 'Tech & Business'
  | 'Family & Church'
  | string;

export interface LocalEvent {
  id: string;
  owner_uid: string;
  owner_username: string;
  title: string;
  category: EventCategory;
  event_type?: string;
  dress_code?: string;
  county: string;
  venue: string;
  event_date: string;
  event_time: string;
  entry_fee_kes: number;
  total_seats?: number;
  tickets_sold?: number;
  setup_cost_kes?: number;
  linked_sku_id?: string;
  description: string;
  organizer_name: string;
  is_featured: boolean;
  mpesa_receipt?: string;
  created: string;
  updated: string;
  expires_at?: string;
}

export type AppPlatform = 'web' | 'windows' | 'android_twa';


