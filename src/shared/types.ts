import type { AdminPlatformSaaSMetrics } from './platformSaaSMetrics.ts';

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
  verified?: boolean;
  source_kind?: 'crowd' | 'business' | 'barcode';
}

export type StockDisplayMode = 'exact' | 'relative';
export type PriceVisibilityMode = 'public' | 'promo_only' | 'geo_radius';
export type ErpConnectorType = 'custom_rest' | 'odoo' | 'erpnext' | 'ms_dynamics' | 'ipay_pesapal';
export type VendorTrialTier = 'micro' | 'sme' | 'chain';

export interface VendorTrialPlan {
  status: 'trial_active' | 'milestone_reached' | 'subscribed' | 'paused';
  tier: VendorTrialTier;
  started_at: string;
  expires_at: string;
  view_limit: number;
  current_views: number;
  locked_discount_pct: number;
  agreement_accepted_at?: string;
  last_stock_update_at?: string;
  last_promo_posted_at?: string;
  subscription_active?: boolean;
  subscription_paid_until?: string;
  last_billed_at?: string;
  monthly_fee_kes?: number;
  notes?: string;
}

export type SearchDemandBand = 'Quiet' | 'Rising' | 'Moderate' | 'High' | 'Trending';

export interface BusinessDemandAnalytics {
  period_views: number;
  trip_adds: number;
  search_demand_band?: SearchDemandBand;
  local_searches: Array<{ query: string; demand_level: SearchDemandBand; county?: string }>;
  top_viewed_skus: Array<{ product: string; views: number; trip_adds: number }>;
  updated?: string;
}

export interface VerifiedCatalogRecord {
  id: string;
  key: string;
  name: string;
  brand?: string;
  barcode?: string;
  department: string;
  category?: string;
  unit: string;
  canonical_key?: string;
  specs?: string;
  verified_price: number;
  verified_source: 'business' | 'barcode' | 'crowd';
  verified_count: number;
  verified_store: string;
  verified_county?: string;
  verified_updated: string;
  image_url?: string;
}

export type EtimsIntegrationMode = 'disabled' | 'oscu' | 'vscu';
export type KraTaxTypeCode = 'A' | 'B' | 'C' | 'D' | 'E';
export type KraRefundReasonCode = '01' | '02' | '03' | '04' | '05' | '06';
export type EtimsBillingSource = 'tier_included' | 'addon_paid' | 'admin_override' | 'disabled';
export type BusinessTaxRegime = 'non_vat' | 'turnover_tax' | 'vat_registered';
export type KraPaymentTypeCode = '01' | '02' | '04' | '05' | '06';
export type EtimsFiscalStatus =
  | 'not_configured'
  | 'pending_oscu'
  | 'vscu_queued'
  | 'fiscalized'
  | 'vscu_signed'
  | 'credit_note'
  | 'failed';

export interface CategoryTaxRule {
  category: string;
  tax_ty_cd: KraTaxTypeCode;
  item_cls_cd?: string;
  note?: string;
  updated?: string;
}

export interface ScheduledTaxRule {
  id: string;
  name: string;
  category?: string;
  tax_ty_cd: KraTaxTypeCode;
  effective_from: string; // YYYY-MM-DD
  active: boolean;
}

export type TaxResolutionSource =
  | 'non_vat_regime'
  | 'sku_override'
  | 'scheduled_rule'
  | 'category_rule'
  | 'vertical_default'
  | 'store_default';

export interface EtimsVendorConfig {
  mode: EtimsIntegrationMode;
  tax_regime: BusinessTaxRegime;
  tin: string;
  bhf_id: string;
  dvc_srl_no?: string;
  env: 'sandbox' | 'production';
  has_cmc_key?: boolean;
  cmc_key_masked?: string;
  vscu_endpoint_url?: string;
  default_tax_ty_cd: KraTaxTypeCode;
  prices_tax_inclusive: boolean;
  catering_or_levy_pct?: number;
  auto_fiscalize_pos: boolean;
  last_invc_no: number;
  last_synced_at?: string | null;
  category_tax_rules?: Record<string, CategoryTaxRule>;
  scheduled_tax_rules?: ScheduledTaxRule[];
}

export interface EtimsReceiptMetadata {
  receipt_id?: string;
  receipt_no?: string;
  mode: EtimsIntegrationMode;
  tin?: string;
  bhf_id?: string;
  invc_no?: number;
  org_invc_no?: number;
  rcpt_ty_cd: 'S' | 'R';
  pmt_ty_cd?: KraPaymentTypeCode;
  cur_rcpt_no?: number;
  tot_rcpt_no?: number;
  cu_invc_no?: string;
  sdc_id?: string;
  sdc_date_time?: string;
  mrc_no?: string;
  intrl_data?: string;
  rcpt_sign?: string;
  qr_url?: string;
  tot_taxbl_amt?: number;
  tot_tax_amt?: number;
  tot_amt?: number;
  status: EtimsFiscalStatus;
  env?: 'sandbox' | 'production';
  error_message?: string;
  fiscalized_at?: string;
  queued_offline?: boolean;
  rfd_rsn_cd?: KraRefundReasonCode;
  rfd_rsn_label?: string;
}

export interface EtimsQueueItem {
  id: string;
  receipt_id: string;
  receipt_no: string;
  mode: EtimsIntegrationMode;
  rcpt_ty_cd: 'S' | 'R';
  invc_no: number;
  org_invc_no?: number;
  date: string;
  total_amt: number;
  tax_amt: number;
  status: 'pending' | 'synced' | 'failed';
  attempts: number;
  last_error?: string;
  payload: Record<string, unknown>;
  created: string;
  updated: string;
}

export interface VendorProfile {
  shop_name: string;
  county: string;
  town: string;
  exact_location: string;
  contact_info?: string;
  icon?: string;
  stock_display_mode?: StockDisplayMode;
  business_type?: string;
  kra_pin?: string;
  tax_regime?: BusinessTaxRegime;
  etims_mode?: EtimsIntegrationMode;
  accepted_payment_channels?: SalePaymentMethod[];
  mpesa_till_or_paybill?: string;
  bank_account_hint?: string;
  bank_accounts?: VendorBankAccount[];
  stock_safety_buffer?: number;
  price_visibility?: PriceVisibilityMode;
  price_radius_km?: number;
  erp_connector_type?: ErpConnectorType;
  batch_sync_interval_min?: number;
  trial_plan?: VendorTrialPlan;
  growth_trial_started_at?: string | null;
  growth_trial_ends_at?: string | null;
  affiliate_opt_in?: boolean;
  affiliate_commission_rate?: number;
  store_slug?: string;
  banner_image_url?: string;
  local_delivery_enabled?: boolean;
  local_delivery_fee_kes?: number;
  verified_b2b_supplier?: boolean;
  lat?: number;
  lng?: number;
}

export interface VendorSku {
  id: string;
  sku_code: string;
  previous_code?: string;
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
  promo_price?: number;
  promo_discount_pct?: number;
  promo_label?: string;
  promo_ends_at?: string;
  units_remaining: number;
  stock_safety_buffer?: number;
  initial_stock?: number;
  reorder_level: number;
  published: boolean;
  contact_info?: string;
  linked_event_id?: string;
  tax_ty_cd?: KraTaxTypeCode;
  tax_override?: boolean;
  item_cls_cd?: string;
  kra_item_cd?: string;
  pkg_unit_cd?: string;
  qty_unit_cd?: string;
  updated: string;
}

export type VendorStaffRole =
  | 'owner' | 'manager' | 'cashier' | 'accountant' | 'auditor'
  // Other core job roles: see src/shared/orgRbac/assignableRoles.ts.
  | (string & {});

export interface VendorStaffMember {
  id: string;
  shop_uid: string;
  name: string;
  role: VendorStaffRole;
  active: boolean;
  status?: 'active' | 'paused_by_downgrade';
  created: string;
  /** Last working day (YYYY-MM-DD). Sign-in is refused after it. */
  contract_end?: string | null;
  /** Incremented whenever the PIN, role or active state changes; invalidates old staff tokens. */
  credentials_version?: number;
  failed_attempts?: number;
  locked_until?: number | null;
  permanently_locked?: boolean;
}

export type SalePaymentMethod =
  | 'cash'
  | 'mpesa'
  | 'card'
  | 'wallet_qr'
  | 'bank_transfer'
  | 'credit'
  | 'split';

export type SaleCaptureMode =
  | 'MANUAL'
  | 'DARAJA_AUTO'
  | 'ECR_CLOUD'
  | 'ECR_LOCAL'
  | 'OFFLINE_MANUAL';

export type BankTransferRail = 'PesaLink' | 'EFT' | 'RTGS' | 'Internal Transfer';
export type BankSettlementStatus = 'verified' | 'pending_clearance';

export interface VendorBankAccount {
  id: string;
  label: string;
  bank_name: string;
  account_number?: string;
  default_rail?: BankTransferRail;
  active?: boolean;
}

export interface CreditRepaymentRecord {
  id: string;
  amount: number;
  method: 'cash' | 'mpesa' | 'bank_transfer' | 'card' | 'wallet_qr';
  reference?: string;
  date: string;
  note?: string;
}

export interface VendorSale {
  id: string;
  receipt_id?: string;
  receipt_no?: string;
  sku_id: string;
  sku_name: string;
  image_url?: string;
  qty: number;
  unit_price: number;
  catalog_unit_price?: number;
  discount_amount?: number;
  cost_price: number;
  total: number;
  profit: number;
  channel: 'manual' | 'pos';
  date: string;
  created_at?: string;
  shift_id?: string;
  note?: string;
  payment_method?: SalePaymentMethod;
  capture_mode?: SaleCaptureMode;
  c2b_trans_id?: string;
  cash_amount?: number;
  mpesa_amount?: number;
  card_amount?: number;
  wallet_amount?: number;
  bank_amount?: number;
  payment_provider?: string;
  payment_reference?: string;
  bank_rail?: BankTransferRail;
  bank_account_id?: string;
  settlement_status?: BankSettlementStatus;
  customer_name?: string;
  customer_phone?: string;
  customer_kra_pin?: string;
  paid?: boolean;
  credit_due_date?: string;
  credit_paid_amount?: number;
  credit_settled_at?: string;
  credit_payments?: CreditRepaymentRecord[];
  cashier_id?: string;
  cashier_name?: string;
  tax_ty_cd?: KraTaxTypeCode;
  taxable_amount?: number;
  tax_amount?: number;
  sale_uuid?: string;
  rcpt_ty_cd?: 'S' | 'R';
  rfd_rsn_cd?: KraRefundReasonCode;
  refund_restocked?: boolean;
  credit_note_of_sale_id?: string;
  credit_note_of_receipt_id?: string;
  etims?: EtimsReceiptMetadata;
  /** The product's category when the sale was recorded. */
  category_id?: string;
  category_name?: string;
}

export type VendorExpenseMode =
  | 'resale_stock'
  | 'ingredient_supply'
  | 'fleet_expense'
  | 'service_consumable'
  | 'event_expense';

export interface VendorRestockPurchase {
  /** The product's category when the purchase was recorded. */
  category_id?: string;
  category_name?: string;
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
  tax_ty_cd?: KraTaxTypeCode;
  vat_eligible?: boolean;
  input_vat_amount?: number;
  supplier_kra_pin?: string;
  etims_cu_invc_no?: string;
  b2b_order_id?: string;
  po_number?: string;
  ordered_qty?: number;
  actual_qty_received?: number;
  damaged_short_qty?: number;
  short_delivery_flagged?: boolean;
  short_delivery_resolved?: boolean;
  short_delivery_note?: string;
  batch_no?: string;
  expiry_date?: string;
  wac_before?: number;
  wac_after?: number;
  verified_by?: string;
  verified_at?: string;
}

export type B2bRestockOrderStatus =
  | 'PENDING_SUPPLIER'
  | 'ACCEPTED'
  | 'DECLINED'
  | 'COMPLETED'
  | 'ORDERED'
  | 'DISPATCHED'
  | 'DELIVERED'
  | 'PARTIALLY_RECEIVED'
  | 'RECEIVED'
  | 'SHORT_DELIVERY_FLAGGED'
  | 'CANCELLED';

export interface B2bRestockOrderItem {
  line_id: string;
  sku_id?: string;
  listing_id?: string;
  item_name: string;
  brand?: string;
  category: string;
  unit: string;
  units_per_case?: string;
  moq?: number;
  ordered_qty: number;
  unit_cost: number;
  sell_price?: number;
  actual_qty_received?: number;
  damaged_short_qty?: number;
  verified_unit_cost?: number;
  batch_no?: string;
  expiry_date?: string;
  short_delivery_flagged?: boolean;
  short_delivery_note?: string;
  wac_before?: number;
  wac_after?: number;
}

export interface B2bRestockOrder {
  id: string;
  order_code?: string;
  po_number: string;
  buyer_business_id: string;
  buyer_business_name?: string;
  buyer_location?: string;
  buyer_phone?: string;
  supplier_business_id?: string;
  supplier_name: string;
  supplier_contact?: string;
  supplier_kra_pin?: string;
  supplier_payment_instructions?: string;
  fulfillment_type?: string;
  notes?: string;
  linked_marketplace_order_code?: string;
  status: B2bRestockOrderStatus;
  payment_status: 'paid' | 'credit';
  vat_eligible?: boolean;
  etims_cu_invc_no?: string;
  expected_date?: string;
  accepted_at?: string;
  supplier_modified_at?: string;
  declined_at?: string;
  decline_reason?: string;
  completed_at?: string;
  pos_receipt_id?: string;
  pos_receipt_no?: string;
  delivered_by_wholesaler_at?: string;
  received_verified_at?: string;
  received_verified_by?: string;
  short_delivery_flagged: boolean;
  short_delivery_resolved?: boolean;
  short_delivery_note?: string;
  supplier_followup_status?: 'open' | 'resolved';
  supplier_followup_note?: string;
  total_ordered_kes: number;
  total_received_kes?: number;
  items: B2bRestockOrderItem[];
  journal_id?: string;
  created_at: string;
  updated_at: string;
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

export type DarajaEnv = 'sandbox' | 'production';
export type DarajaShortcodeType = 'paybill' | 'till' | 'pochi';

export interface MerchantDarajaConfig {
  enabled: boolean;
  configured: boolean;
  env: DarajaEnv;
  shortcode_type: DarajaShortcodeType;
  shortcode: string;
  store_shortcode?: string;
  account_reference_prefix?: string;
  has_consumer_key: boolean;
  has_consumer_secret: boolean;
  has_passkey: boolean;
  consumer_key_masked?: string;
  passkey_masked?: string;
  webhook_token?: string;
  /** F-07: 'token' = provider-compatible token-in-URL (legacy); 'hmac' = handle-in-URL + mandatory HMAC signature headers. */
  auth_mode?: 'token' | 'hmac';
  /** F-07: non-secret URL handle used in the callback path when auth_mode === 'hmac'. */
  webhook_handle?: string;
  /** F-07 server-side bookkeeping (never returned by sanitize): previous token kept valid for the grace window. */
  webhook_token_prev?: string;
  webhook_token_rotated_at?: string;
  callback_url?: string;
  c2b_confirmation_url?: string;
  static_qr_image_url?: string;
  updated?: string;
}

export interface C2bPoolTransaction {
  trans_id: string;
  short_code: string;
  amount: number;
  bill_ref?: string;
  payer_name?: string;
  msisdn?: string;
  trans_time?: string;
  status: 'UNCLAIMED' | 'CLAIMED';
  claimed_sale_id?: string;
  claimed_receipt_id?: string;
  received_at: string;
}

export interface PosStkPaymentAttempt {
  checkout_request_id: string;
  merchant_request_id?: string;
  owner_uid: string;
  phone: string;
  amount: number;
  reference: string;
  status: 'pending' | 'completed' | 'failed';
  claimed_receipt_id?: string;
  mpesa_receipt?: string;
  result_code?: number;
  result_desc?: string;
  callback_token_hash?: string;
  created: string;
  updated: string;
}

export interface MerchantQrResult {
  mode: 'dynamic' | 'static';
  shortcode_type: DarajaShortcodeType;
  shortcode: string;
  amount: number;
  reference: string;
  qr_payload: string;
  qr_code_base64?: string;
  instructions: string;
}

export type CardTerminalMode = 'manual' | 'ecr_cloud' | 'ecr_local';
export type CloudEcrProviderId = 'pesapal_sabi' | 'dpo_pay' | 'cellulant' | 'custom_cloud_ecr';

export interface CardTerminalProfile {
  id: string;
  label: string;
  mode: CardTerminalMode;
  acquirer_bank: string;
  default_scheme?: string;
  terminal_serial?: string;
  cloud_provider?: CloudEcrProviderId;
  local_bridge_url?: string;
  active: boolean;
}

export interface MerchantCardEcrConfig {
  default_terminal_id?: string;
  terminals: CardTerminalProfile[];
  cloud_provider: CloudEcrProviderId;
  cloud_env: DarajaEnv;
  cloud_endpoint_url?: string;
  local_bridge_url?: string;
  auto_complete_on_approval?: boolean;
  has_api_key: boolean;
  has_api_secret: boolean;
  api_key_masked?: string;
  webhook_token?: string;
  /** F-07: 'token' = provider-compatible token-in-URL (legacy); 'hmac' = handle-in-URL + mandatory HMAC signature headers. */
  auth_mode?: 'token' | 'hmac';
  /** F-07: non-secret URL handle used in the callback path when auth_mode === 'hmac'. */
  webhook_handle?: string;
  webhook_token_prev?: string;
  webhook_token_rotated_at?: string;
  callback_url?: string;
  updated?: string;
}

export interface UnifiedCardPaymentResult {
  attempt_id: string;
  owner_uid?: string;
  mode: 'MANUAL' | 'ECR_CLOUD' | 'ECR_LOCAL';
  status: 'PENDING' | 'APPROVED' | 'DECLINED' | 'TIMEOUT';
  claimed_receipt_id?: string;
  amount: number;
  rrn?: string;
  authCode?: string;
  cardScheme?: string;
  maskedPan?: string;
  last4?: string;
  acquirerBank?: string;
  terminalId?: string;
  terminalLabel?: string;
  kraPaymentCode: '04';
  statusMessage?: string;
  callback_token_hash?: string;
  created?: string;
  updated: string;
}

export interface VendorListing {
  /** Standard category the seller put this product in, when there is one. */
  shelf_category?: string;
  department?: string;
  shelf_category_id?: string;
  department_id?: string;
  /** Business-defined physical location for shoppers visiting this store. */
  store_aisle?: string;
  store_aisle_code?: string;
  id: string;
  vendor_uid: string;
  vendor_username: string;
  vendor_icon?: string;
  business_type?: string;
  verified_b2b_supplier?: boolean;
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
  promo_price?: number;
  promo_discount_pct?: number;
  promo_label?: string;
  promo_ends_at?: string;
  /** Review summary attached by the server; null when no published reviews. */
  rating_average?: number | null;
  rating_count?: number | null;
  store_slug?: string;
  affiliate_opt_in?: boolean;
  listing_type?: 'direct_vendor' | 'partner' | 'affiliate';
  canonical_id?: string;
  partner_code?: string;
  affiliate_url?: string;
  platform_controlled_stock?: boolean;
  units_remaining: number;
  initial_stock?: number;
  stock_display_mode?: StockDisplayMode;
  price_visibility?: PriceVisibilityMode;
  price_radius_km?: number;
  has_safety_buffer?: boolean;
  safety_buffer?: number;
  lat?: number;
  lng?: number;
  is_sponsored?: boolean;
  last_price_verified_at?: string;
  updated: string;
}

export type SponsoredAdStatus =
  | 'unpaid'
  | 'published'
  | 'suspended'
  | 'pending'
  | 'active'
  | 'paused';

export type AdTierId = 'starter' | 'growth' | 'featured';

export interface AdTierSpec {
  id: AdTierId;
  label: string;
  badge: string;
  amount_kes: number;
  duration_days: number;
  priority_rank: number;
  description: string;
}

export interface SponsoredAd {
  id: string;
  title: string;
  description: string;
  sponsor: string;
  link_url: string;
  image_url: string;
  media_type?: 'image' | 'video';
  video_url?: string;
  active: boolean;
  owner_uid?: string;
  owner_username?: string;
  owner_business_type?: string;
  verified_b2b_supplier?: boolean;
  shop_name?: string;
  county?: string;
  town?: string;
  exact_location?: string;
  contact_info?: string;
  offer_policy?: string;
  payment_method?: string;
  mpesa_receipt?: string;
  amount_kes?: number;
  ad_tier?: AdTierId;
  tier_label?: string;
  duration_days?: number;
  priority_rank?: number;
  expires_at?: string;
  department?: string;
  promo_badge?: string;
  promo_price_kes?: number;
  original_price_kes?: number;
  valid_until?: string;
  status?: SponsoredAdStatus;
  updated: string;
}

export interface EventBusinessSummary {
  events_count: number;
  tickets_listed: number;
  tickets_sold: number;
  tickets_remaining: number;
  ticket_revenue: number;
  event_setup_costs: number;
  event_net_profit: number;
}

export type StkPaymentPurpose =
  | 'SUBSCRIPTION'
  | 'ETIMS_ADDON'
  | 'AD_PROMOTION'
  | 'EVENT_BOOST'
  | 'SMS_BUNDLE'
  | 'ONBOARDING_FEE'
  | 'POS_SALE';

export interface MpesaPaymentRecord {
  checkout_request_id: string;
  merchant_request_id?: string;
  ad_id: string;
  owner_uid: string;
  phone: string;
  amount: number;
  payment_purpose?: StkPaymentPurpose;
  status: 'pending' | 'completed' | 'failed';
  mpesa_receipt?: string;
  result_code?: number;
  result_desc?: string;
  callback_token_hash?: string;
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

export interface ShiftZReportChannelRow {
  key: string;
  payment_method: SalePaymentMethod;
  provider: string;
  capture_mode: SaleCaptureMode;
  kra_code: KraPaymentTypeCode;
  tx_count: number;
  total_amount: number;
}

export interface ShiftZReportCashierRow {
  key: string;
  cashier_id?: string;
  cashier_name: string;
  tx_count: number;
  line_count: number;
  total_amount: number;
  cash_amount: number;
  mpesa_amount: number;
  card_amount: number;
  wallet_amount: number;
  bank_amount: number;
  credit_amount: number;
  credit_notes_total: number;
}

export interface ShiftPaymentSummary {
  cashTotal: number;
  mpesaTotal: number;
  cardTotal: number;
  walletQrTotal: number;
  bankTransferTotal: number;
  creditTotal: number;
  splitTotal: number;
  totalRevenue: number;
  saleCount: number;
  unpaidCreditCount: number;
  creditNotesTotal: number;
  kraCash01: number;
  kraCredit02: number;
  kraBankCard04: number;
  kraMobileMoney05: number;
  kraMixed06: number;
  autoVerifiedTotal?: number;
  manualAuditTotal?: number;
  offlineManualTotal?: number;
  pendingBankClearanceCount?: number;
  pendingBankClearanceTotal?: number;
  creditReceivableBalance?: number;
  overdueCreditCount?: number;
  breakdown?: ShiftZReportChannelRow[];
  cashierBreakdown?: ShiftZReportCashierRow[];
}

export interface CashDenominations {
  kes_1000: number;
  kes_500: number;
  kes_200: number;
  kes_100: number;
  kes_50: number;
  coins_kes: number;
}

export type ShiftCashMovementType = 'PAYOUT_EXPENSE' | 'SAFE_DROP' | 'FLOAT_TOPUP';

export interface ShiftCashMovement {
  id: string;
  shift_id: string;
  type: ShiftCashMovementType;
  amount_kes: number;
  reason: string;
  recorded_by_id?: string;
  recorded_by_name: string;
  authorized_by?: string;
  created_at: string;
}

export type PosAuditEventType =
  | 'SALE_VOIDED'
  | 'CART_LINE_REMOVED'
  | 'PRICE_OVERRIDE'
  | 'MANUAL_DISCOUNT'
  | 'NO_SALE_DRAWER_OPEN';

export interface PosAuditEvent {
  id: string;
  shift_id?: string;
  event_type: PosAuditEventType;
  sku_id?: string;
  sku_name?: string;
  qty?: number;
  original_amount?: number;
  adjusted_amount?: number;
  delta_amount?: number;
  receipt_no?: string;
  reason?: string;
  staff_id?: string;
  staff_name: string;
  created_at: string;
}

export interface RegisterShift {
  id: string;
  register_name: string;
  z_report_seq: string;
  status: 'OPEN' | 'CLOSED';
  opened_by_id?: string;
  opened_by_name: string;
  closed_by_id?: string;
  closed_by_name?: string;
  verified_by_name?: string;
  opened_at: string;
  closed_at?: string;
  opening_float_kes: number;
  expected_cash_kes?: number;
  declared_cash_kes?: number;
  cash_variance_kes?: number;
  denominations?: CashDenominations;
  closing_notes?: string;
  sale_count?: number;
  net_revenue_kes?: number;
}

/** What a cashier receives after closing: their own counted cash, locked. No expected cash, variance or Z figures. */
export interface BlindCloseReceipt {
  shift_id: string;
  z_report_seq: string;
  register_name: string;
  status: 'CLOSED';
  locked: true;
  opened_at: string;
  closed_at: string | null;
  closed_by_name: string | null;
  declared_cash_kes: number | null;
}

export interface ManualAuditEntryRow {
  sale_id: string;
  receipt_no: string;
  date: string;
  cashier_name: string;
  payment_method: SalePaymentMethod;
  provider: string;
  reference: string;
  capture_mode: SaleCaptureMode;
  settlement_status?: BankSettlementStatus;
  amount: number;
  flag_reason: string;
}

export interface CategoryPerformanceRow {
  category: string;
  units_sold: number;
  net_revenue: number;
  share_pct: number;
}

export interface ElaborateZReportSummary {
  report_type: 'X' | 'Z';
  z_report_seq: string;
  register_name: string;
  range_label: string;
  opened_at?: string;
  closed_at?: string;
  opened_by?: string;
  closed_by?: string;
  verified_by?: string;
  printed_by: string;
  active_cashiers: string[];
  waterfall: {
    gross_sales_incl_vat: number;
    discounts_given: number;
    credit_notes_issued: number;
    net_sales_incl_vat: number;
    credit_sales_on_account: number;
    debt_collections_cash: number;
    debt_collections_mpesa: number;
    debt_collections_bank: number;
    debt_collections_card: number;
    debt_collections_wallet: number;
    debt_collections_total: number;
    expected_total_collections: number;
  };
  cash_drawer: {
    opening_float: number;
    cash_sales_net: number;
    cash_debt_collections: number;
    float_topups: number;
    payout_expenses: number;
    safe_drops: number;
    expected_cash_in_drawer: number;
    declared_cash: number | null;
    cash_variance: number | null;
    variance_status: 'OPEN' | 'BALANCED' | 'OVER' | 'SHORT';
    denominations?: CashDenominations;
  };
  digital_audit: {
    mpesa_daraja_auto: number;
    mpesa_manual_til: number;
    wallet_qr_total: number;
    mpesa_unclaimed_pool_count: number;
    mpesa_unclaimed_pool_total: number;
    card_acquirers: Array<{
      acquirer: string;
      auto_total: number;
      manual_total: number;
      total: number;
      tx_count: number;
    }>;
    bank_rails: Array<{
      channel: string;
      verified_total: number;
      pending_total: number;
      tx_count: number;
    }>;
  };
  manual_audit_entries: ManualAuditEntryRow[];
  unclaimed_mpesa_items: C2bPoolTransaction[];
  kra_tax: BusinessTaxBreakdownSummary & {
    b2b_pin_invoice_count: number;
    b2b_pin_invoice_total: number;
  };
  loss_prevention: {
    void_count: number;
    void_total: number;
    credit_note_count: number;
    credit_note_total: number;
    cart_removal_count: number;
    cart_removal_total: number;
    price_override_count: number;
    price_override_delta: number;
    manual_discount_total: number;
    no_sale_drawer_opens: number;
    recent_events: PosAuditEvent[];
  };
  category_performance: CategoryPerformanceRow[];
  low_stock_sku_count: number;
  profitability: {
    cogs_total: number;
    gross_profit: number;
    gross_margin_pct: number;
    post_tax_net_profit: number;
  };
  movements: ShiftCashMovement[];
  shift_summary: ShiftPaymentSummary;
}

export interface BusinessTaxBreakdownSummary {
  tax_regime: BusinessTaxRegime;
  etims_mode: EtimsIntegrationMode;
  revenue_gross: number;
  revenue_net_ex_vat: number;
  output_vat_total: number;
  vat_16_base: number;
  vat_16_tax: number;
  special_8_base: number;
  special_8_tax: number;
  exempt_sales: number;
  zero_rated_sales: number;
  non_vat_sales: number;
  credit_notes_total: number;
  credit_notes_vat: number;
  input_vat_total: number;
  net_vat_payable: number;
  turnover_tax_payable: number;
  other_levies_total: number;
  total_tax_obligation: number;
  net_profit_post_tax: number;
  net_margin_post_tax_pct: number;
  fiscalized_count: number;
  queued_fiscal_count: number;
  unfiscalized_count: number;
}

export type SubscriptionTierId = 'free' | 'starter' | 'growth' | 'business' | 'enterprise';

export interface SubscriptionTierSpec {
  id: SubscriptionTierId;
  label: string;
  tagline: string;
  monthly_kes: number;
  annual_kes: number;
  max_tills: number | null;
  max_users: number | null;
  max_managers: number | null;
  max_branches: number | null;
  max_skus: number | null;
  sync_interval_min: number;
  trial_days: number;
  offline_grace_days?: number;
  features: string[];
}

export type BusinessTypeSkuMatrix = Record<string, Record<SubscriptionTierId, number | null>>;

export interface PlatformPricingConfig {
  ad_tiers: Record<AdTierId, AdTierSpec>;
  event_boost_kes: number;
  event_boost_days: number;
  etims_addon_monthly_kes: number;
  etims_addon_annual_kes: number;
  subscription_tiers: Record<SubscriptionTierId, SubscriptionTierSpec>;
  free_sku_limits_by_vertical: Record<string, number>;
  business_type_configs?: BusinessTypeSkuMatrix;
  updated?: string;
  updated_by?: string;
}

export type PlatformStkPurpose = 'subscriptions' | 'ads' | 'events' | 'general' | string;

export interface PlatformStkProfile {
  purpose: PlatformStkPurpose;
  label: string;
  description?: string;
  enabled: boolean;
  env: DarajaEnv;
  shortcode_type: DarajaShortcodeType;
  shortcode: string;
  store_shortcode?: string;
  account_reference_prefix?: string;
  has_consumer_key: boolean;
  has_consumer_secret: boolean;
  has_passkey: boolean;
  consumer_key_masked?: string;
  passkey_masked?: string;
  callback_url?: string;
  uses_env_fallback?: boolean;
  updated?: string;
}

export type SubscriptionPaymentMethod =
  | 'mpesa_stk'
  | 'mpesa_manual'
  | 'cash'
  | 'bank_transfer'
  | 'card';

export type SubscriptionPaymentStatus = 'pending' | 'paid' | 'failed' | 'cancelled';

export interface BusinessSubscriptionPayment {
  id: string;
  uid: string;
  username: string;
  shop_name?: string;
  business_type?: string;
  tier: SubscriptionTierId;
  billing: 'monthly' | 'annual';
  method: SubscriptionPaymentMethod;
  payment_purpose?: StkPaymentPurpose;
  amount_kes: number;
  base_amount_kes: number;
  discount_pct: number;
  discount_kes: number;
  status: SubscriptionPaymentStatus;
  phone?: string;
  checkout_request_id?: string;
  merchant_request_id?: string;
  mpesa_receipt?: string;
  reference?: string;
  notes?: string;
  source_platform?: AppPlatform | string;
  created_at: string;
  updated_at: string;
  paid_at?: string;
  marked_paid_by?: string;
  callback_token_hash?: string;
}

export interface VendorSubscriptionOverride {
  uid: string;
  username?: string;
  shop_name?: string;
  business_type?: string;
  comp_free_tier?: SubscriptionTierId | null;
  expires_at?: string | null;
  lifetime_founding?: boolean;
  discount_pct?: number;
  reason?: string;
  granted_by?: string;
  granted_at?: string;
}

export type DowngradeStage = 'none' | 'trial' | 'soft_warning' | 'grace_period' | 'downgraded';

export interface BusinessFeatureGates {
  whatsapp_receipt_sharing: boolean;
  low_stock_alerts: boolean;
  shift_audit_logs: boolean;
  credit_ledger_mode: 'full' | 'read_only';
  daraja_stk_push: boolean;
  batch_expiry_tracking: boolean;
  profit_analytics: boolean;
  purchase_orders: boolean;
  kra_etims: boolean;
  wholesale_tiered_pricing: boolean;
  multi_branch_transfers: boolean;
  erp_connectors: boolean;
  erp_tier_access?: 'preview' | 'starter_taste' | 'growth_statements' | 'enterprise_actuarial';
  erp_csv_reconcile?: boolean;
  erp_loan_dossier?: boolean;
  erp_readonly_staff?: boolean;
}

export interface BusinessEntitlementSummary {
  uid: string;
  business_type: string;
  exempt: boolean;
  exempt_reason?: 'admin' | 'dev_test_account' | null;
  comped: boolean;
  comp_expires_at?: string | null;
  comp_reason?: string | null;
  discount_pct: number;
  stored_tier: SubscriptionTierId;
  effective_tier: SubscriptionTierId;
  billing: 'monthly' | 'annual';
  paid_until?: string | null;
  is_paid_active: boolean;
  on_growth_trial: boolean;
  trial_started_at?: string | null;
  trial_ends_at?: string | null;
  trial_days_remaining: number;
  downgrade_stage: DowngradeStage;
  grace_ends_at?: string | null;
  grace_days_remaining: number;
  max_skus: number | null;
  base_free_sku_limit: number;
  max_tills: number | null;
  max_users: number | null;
  max_managers: number | null;
  max_branches: number | null;
  sku_count: number;
  active_staff_count: number;
  active_cashier_count: number;
  active_manager_count: number;
  paused_staff_count: number;
  near_sku_cap: boolean;
  at_sku_cap: boolean;
  etims_enabled: boolean;
  etims_expires_at?: string | null;
  etims_source: EtimsBillingSource;
  etims_override_reason?: string | null;
  feature_gates: BusinessFeatureGates;
}

export type MediaStorageMode = 'd1_inline_webp' | 'cloudflare_r2';

export interface PolicyDownloadUrls {
  android_consumer?: string;
  android_business?: string;
  windows_consumer?: string;
  windows_business?: string;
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
  pricing?: PlatformPricingConfig;
  storage_mode?: MediaStorageMode;
  download_urls?: PolicyDownloadUrls;
}

export type ChatMediaKind = 'image' | 'video' | 'audio' | 'voice' | 'document';

export type ChatMediaDeliveryStatus =
  | 'staged'
  | 'uploading'
  | 'uploaded'
  | 'local_only'
  | 'error';

export interface ChatMediaAttachment {
  id: string;
  kind: ChatMediaKind;
  name: string;
  mimeType: string;
  sizeBytes: number;
  durationSec?: number;
  extension?: string;
  localObjectUrl?: string;
  remoteUrl?: string;
  deliveryStatus: ChatMediaDeliveryStatus;
  uploadProgress?: number;
  errorMessage?: string;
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
  attachments?: ChatMediaAttachment[];
  localOnly?: boolean;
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
  | 'ISPs'
  | 'Energy'
  | 'Wholesalers & Distributors'
  | 'Agrovet & Farm'
  | 'Pharmacy & Chemists'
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
  verified?: boolean;
  verified_price?: number;
  verified_source?: 'business' | 'barcode' | 'crowd';
  verified_count?: number;
  verified_store?: string;
  verified_county?: string;
  verified_updated?: string;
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
  device_id?: string;
  device_type?: string;
  device_name?: string;
  os?: string;
  os_version?: string;
  browser?: string;
  browser_version?: string;
  firmware?: string;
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
  exempt?: boolean;
  effective_tier?: SubscriptionTierId;
  paid_until?: string | null;
  sku_count?: number;
  staff_count?: number;
  override?: VendorSubscriptionOverride | null;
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

export interface FailedStkLogEntry {
  id: string;
  checkout_request_id?: string;
  owner_uid: string;
  username?: string;
  shop_name?: string;
  payment_purpose: StkPaymentPurpose;
  phone: string;
  amount_kes: number;
  result_code?: number;
  error_message: string;
  created_at: string;
}

export interface AdminAuditLogEntry {
  id: string;
  actor_uid: string;
  actor_username: string;
  action:
    | 'subscription_mark_paid'
    | 'subscription_record_direct'
    | 'subscription_override_set'
    | 'subscription_override_remove'
    | 'etims_override_set'
    | 'etims_override_remove'
    | 'pricing_update'
    | 'platform_stk_update';
  target_uid?: string;
  target_username?: string;
  reference?: string;
  reason?: string;
  amount_kes?: number;
  details?: string;
  created_at: string;
}

export interface AdminVendorDirectoryRow {
  uid: string;
  username: string;
  shop_name: string;
  business_type: string;
  county?: string;
  town?: string;
  exempt: boolean;
  exempt_reason?: 'admin' | 'dev_test_account' | null;
  effective_tier: SubscriptionTierId;
  stored_tier: SubscriptionTierId;
  billing: 'monthly' | 'annual';
  paid_until?: string | null;
  is_paid_active: boolean;
  on_growth_trial?: boolean;
  trial_ends_at?: string | null;
  downgrade_stage?: DowngradeStage;
  comped: boolean;
  discount_pct: number;
  max_skus: number | null;
  max_users: number | null;
  max_tills: number | null;
  max_managers: number | null;
  sku_count: number;
  staff_count: number;
  manager_count: number;
  paused_staff_count?: number;
  sku_utilization_pct: number;
  near_sku_cap: boolean;
  etims_enabled?: boolean;
  etims_expires_at?: string | null;
  etims_source?: EtimsBillingSource;
  etims_override_reason?: string | null;
  override: VendorSubscriptionOverride | null;
  created: string;
  /** No daily product upload limit (Enterprise only). */
  import_limit_waived?: boolean;
}

export interface AdminDeepSummaryResponse {
  ok: boolean;
  generated_at: string;
  revenue: {
    subscriptions_collected_kes: number;
    subscriptions_pending_kes: number;
    subscriptions_paid_count: number;
    subscriptions_pending_count: number;
    ads_collected_kes: number;
    ads_paid_count: number;
    events_collected_kes: number;
    events_paid_count: number;
    total_platform_collected_kes: number;
    mrr_estimate_kes: number;
    arr_estimate_kes: number;
    discount_granted_kes: number;
    by_channel: Array<{
      method: SubscriptionPaymentMethod | string;
      label: string;
      collected_kes: number;
      pending_kes: number;
      paid_count: number;
      pending_count: number;
    }>;
    by_tier: Array<{
      tier: SubscriptionTierId;
      label: string;
      collected_kes: number;
      paid_count: number;
      active_businesses: number;
    }>;
    by_purpose: Array<{
      purpose: StkPaymentPurpose;
      label: string;
      collected_kes: number;
      paid_count: number;
      failed_count: number;
    }>;
    by_month: Array<{
      month: string;
      subscriptions_kes: number;
      ads_events_kes: number;
      total_kes: number;
    }>;
  };
  cohorts: {
    total_businesses: number;
    free_businesses: number;
    paid_businesses: number;
    trial_businesses: number;
    grace_businesses: number;
    downgraded_businesses: number;
    comped_businesses: number;
    discounted_businesses: number;
    exempt_accounts: number;
    near_cap_businesses: number;
    conversion_rate_pct: number;
    by_vertical: Array<{
      business_type: string;
      free_sku_cap: number;
      total_businesses: number;
      paid_or_comped: number;
      total_skus: number;
    }>;
  };
  vendors: AdminVendorDirectoryRow[];
  subscription_payments: BusinessSubscriptionPayment[];
  overrides: VendorSubscriptionOverride[];
  recent_mpesa_payments: MpesaPaymentRecord[];
  failed_stk_logs: FailedStkLogEntry[];
  admin_audit_logs: AdminAuditLogEntry[];
  pricing: PlatformPricingConfig;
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
  /** True while the business session is sign-in only (no data until a role signs in). */
  signin_only?: boolean;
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
    | 'wholesale_bulk_quote'
    | 'wholesale_van_load'
    | 'hardware_erp_desk'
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
    sub_tab?: string;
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

export type StockThresholdLevel = 0 | 1 | 2; // 0 = Out of Stock, 1 = Low Stock, 2 = In Stock

export interface SignedOfflineLicensePayload {
  v: 1;
  uid: string;
  tier: SubscriptionTierId;
  max_tills: number;
  max_branches: number;
  issued_at_ms: number;
  expires_at_ms: number;
  grace_days: number;
}

export interface SignedOfflineLicense {
  payload: SignedOfflineLicensePayload;
  sig: string;
}

export type OfflineLicenseStatus =
  | 'valid'
  | 'grace_period'
  | 'expired'
  | 'clock_tampered'
  | 'invalid_signature'
  | 'missing';

export interface ClockTamperCheckResult {
  status: OfflineLicenseStatus;
  allowed: boolean;
  days_remaining: number;
  grace_days_remaining: number;
  reason?: string;
}

export type { ConsumerLocationPreference } from './kenyaLocations.ts';

export interface CompactBatchSaleLine {
  s?: string;
  q?: number;
  p?: number;
  t?: KraTaxTypeCode;
  m?: string;
  r?: string;
  ts?: number;
  sku_id?: string;
  sku_code?: string;
  sku_name?: string;
  qty?: number;
  unit_price?: number;
  cost_price?: number;
  total?: number;
  profit?: number;
  payment_method?: SalePaymentMethod;
  tax_ty_cd?: KraTaxTypeCode;
  taxable_amount?: number;
  tax_amount?: number;
  date?: string;
  receipt_no?: string;
  cashier_name?: string;
}

export interface CompactBatchPayload {
  batch_id: string;
  business_date?: string;
  batch_date?: string;
  branch_id?: string;
  receipt_count?: number;
  items_gz_b64?: string;
  lines?: CompactBatchSaleLine[];
  items?: CompactBatchSaleLine[];
}

export interface BasketTripDemandItem {
  id?: string;
  product: string;
  brand?: string;
  qty: number;
  unit?: string;
  est_price?: number;
}

export interface BasketStoreMatchLine {
  demand_product: string;
  qty: number;
  unit: string;
  matched_listing_id: string;
  matched_product: string;
  unit_price: number;
  line_total: number;
  in_stock: boolean;
  stock_badge: string;
}

export interface BasketStoreOption {
  rank: number;
  mode: 'single_store' | 'two_store_split';
  primary_vendor_uid: string;
  primary_shop_name: string;
  primary_town: string;
  primary_county: string;
  secondary_vendor_uid?: string;
  secondary_shop_name?: string;
  secondary_town?: string;
  matched_count: number;
  total_requested: number;
  coverage_pct: number;
  missing_items: string[];
  estimated_total_kes: number;
  baseline_savings_kes: number;
  distance_km?: number | null;
  lines: BasketStoreMatchLine[];
}

export interface BasketOptimizeResponse {
  ok: boolean;
  total_requested: number;
  options: BasketStoreOption[];
}

// ---------- Double-Entry IFRS-for-SMEs ERP, Actuarial Suite & Multi-Currency ----------

export type ErpAccountType = 'ASSET' | 'LIABILITY' | 'EQUITY' | 'REVENUE' | 'EXPENSE';
export type ErpNormalSide = 'DEBIT' | 'CREDIT';
export type ErpCurrencyCode = 'KES' | 'USD' | 'EUR' | 'UGX' | 'TZS';

export interface CoaAccount {
  business_id: string;
  account_code: string;
  name: string;
  account_type: ErpAccountType;
  normal_side: ErpNormalSide;
  normal_balance?: ErpNormalSide;
  parent_code?: string | null;
  level?: number;
  subtype?: string;
  vertical_tag?: string;
  tags?: string[];
  system_role?: string | null;
  is_system: boolean;
  active: boolean;
  is_postable?: boolean;
  updated_at?: string | null;
}

export interface JournalLineInput {
  account_code: string;
  debit_kes: number;
  credit_kes: number;
  line_memo?: string;
  dimension_tag?: string;
  trans_currency?: string;
  fx_rate_micros?: number;
  trans_debit_minor?: number;
  trans_credit_minor?: number;
}

export type ErpJournalSourceType =
  | 'POS_SALE'
  | 'CREDIT_NOTE'
  | 'DEBIT_NOTE'
  | 'DENI_PAYMENT'
  | 'RESTOCK'
  | 'EXPENSE'
  | 'PAYROLL'
  | 'DEPRECIATION'
  | 'FX_REVAL'
  | 'FX_REALISED'
  | 'INTERCOMPANY'
  | 'CONSOLIDATION_ELIM'
  | 'AFFILIATE'
  | 'SAAS_BILLING'
  | 'MANUAL'
  | 'REVERSAL'
  | 'ADJUSTMENT'
  | 'RECURRING'
  | 'INTER_BRANCH'
  | 'SUSPENSE_CLEAR'
  | 'AR_INVOICE'
  | 'AR_RECEIPT'
  | 'AR_WRITE_OFF'
  | 'AP_BILL'
  | 'AP_PAYMENT'
  | 'AP_CREDIT_NOTE'
  | 'YEAR_END_CLOSE'
  | 'PRIOR_PERIOD_ADJ'
  | 'ACCRUAL'
  | 'PREPAYMENT'
  | 'DEFERRED_REVENUE'
  | 'PROVISION'
  | 'EQUITY'
  | 'INVENTORY_RECEIPT'
  | 'INVENTORY_ISSUE'
  | 'INVENTORY_LANDED_COST'
  | 'INVENTORY_PPV'
  | 'INVENTORY_WRITEDOWN'
  | 'INVENTORY_IMPAIRMENT'
  | 'INVENTORY_GIT'
  | 'INVENTORY_CONSIGNMENT'
  | 'INVENTORY_ADJUSTMENT'
  | 'TRANSFER_IN'
  | 'FIXED_ASSET_ACQ'
  | 'FIXED_ASSET_REVAL'
  | 'FIXED_ASSET_IMPAIRMENT'
  | 'FIXED_ASSET_DISPOSAL'
  | 'LEASE_RECOGNITION'
  | 'LEASE_PAYMENT'
  | 'DEFERRED_TAX'
  | 'TAX_SETTLEMENT'
  | 'WHT_RECOGNITION'
  | 'EXCISE_ADJUSTMENT'
  | 'TAX_CREDIT_NOTE'
  | 'TAX_DEBIT_NOTE'
  | 'COST_ALLOCATION'
  | 'STANDARD_VARIANCE'
  | 'TRANSFER_PRICING'
  | 'JOB_COSTING'
  | 'PROCUREMENT_GRN'
  | 'PROCUREMENT_3WAY_MATCH'
  | 'GIFT_CARD_ISSUE'
  | 'GIFT_CARD_REDEEM'
  | 'LOYALTY_ACCRUAL'
  | 'LOYALTY_REDEEM'
  | 'CUSTOMER_DEPOSIT'
  | 'DEPOSIT_APPLY'
  | 'DEPOSIT_REFUND'
  | 'FULFILLMENT_DISPATCH'
  | 'FULFILLMENT_DELIVERY'
  | 'FULFILLMENT_RETURN'
  | 'PRODUCTION_ISSUE'
  | 'PRODUCTION_LABOUR'
  | 'PRODUCTION_COMPLETION'
  | 'PRODUCTION_VARIANCE'
  | 'PROJECT_COST'
  | 'PROJECT_BILLING'
  | 'PROJECT_WIP_CLOSE'
  | 'FRANCHISE_ROYALTY'
  | 'FRANCHISE_FEE'
  | 'FRANCHISE_SETTLEMENT'
  | 'COMMERCE_SALE'
  | 'COMMERCE_RETURN'
  | 'COMMERCE_EXCHANGE'
  | 'COMMISSION_ACCRUAL'
  | 'COMMISSION_PAYOUT'
  | 'VAN_LOAD'
  | 'VAN_SALE'
  | 'VAN_RETURN'
  | 'VAN_RECONCILE'
  | 'FLEET_TICKET'
  | 'FLEET_TICKET_VOID'
  | 'FLEET_FUEL'
  | 'FLEET_MAINTENANCE'
  | 'FLEET_TYRE_PURCHASE'
  | 'FLEET_STAGE_LEVY'
  | 'FLEET_COMMISSION_ACCRUAL'
  | 'FLEET_COMMISSION_PAYOUT'
  | 'REPAIR_ORDER'
  | 'WARRANTY_REPLACEMENT'
  | 'REFURB_GRADING'
  | 'SUPPLIER_WARRANTY_CLAIM'
  | 'RENTAL_DEPOSIT_HOLD'
  | 'RENTAL_SETTLEMENT'
  | 'RENTAL_DEPOSIT_REFUND'
  | 'RENTAL_CONSUMABLE_SALE'
  | 'RENTAL_MAINTENANCE'
  | 'REAL_ESTATE_RENT_INVOICE'
  | 'REAL_ESTATE_RENT_PAYMENT'
  | 'REAL_ESTATE_DEPOSIT_HOLD'
  | 'REAL_ESTATE_DEPOSIT_APPLY'
  | 'REAL_ESTATE_DEPOSIT_REFUND'
  | 'REAL_ESTATE_UTILITY_BILLING'
  | 'REAL_ESTATE_SERVICE_CHARGE'
  | 'REAL_ESTATE_MAINTENANCE'
  | 'REAL_ESTATE_LANDLORD_STATEMENT'
  | 'REAL_ESTATE_LANDLORD_PAYOUT'
  | 'REAL_ESTATE_RENTAL_TAX'
  | 'ISP_INSTALL_INVOICE'
  | 'ISP_RECURRING_DEFER'
  | 'ISP_DEFERRED_RELEASE'
  | 'ISP_PAYMENT'
  | 'ISP_CPE_STOCK_IN'
  | 'ISP_CPE_ISSUE'
  | 'ISP_CPE_RETURN'
  | 'ISP_HOTSPOT_SALE'
  | 'ISP_OUTAGE_CREDIT'
  | 'ENERGY_PROJECT_COST'
  | 'ENERGY_PROJECT_BILLING'
  | 'ENERGY_MAINTENANCE_BILLING'
  | 'ENERGY_WARRANTY_CLAIM'
  | 'ENERGY_PAYG_ORIGINATION'
  | 'ENERGY_PAYG_COLLECTION'
  | 'ENERGY_LPG_DEPOSIT_ISSUE'
  | 'ENERGY_LPG_DEPOSIT_REFUND'
  | 'ENERGY_LPG_REFILL_SALE'
  | 'ENERGY_FUEL_SHIFT_RECON'
  | 'AGROVET_BATCH_INTAKE'
  | 'AGROVET_BATCH_SALE'
  | 'AGROVET_BATCH_WRITEOFF'
  | 'AGROVET_RECALL_RETURN'
  | 'AGROVET_SEASONAL_CREDIT_REPAY'
  | 'PHARMACY_BATCH_INTAKE'
  | 'PHARMACY_DISPENSE_SALE'
  | 'PHARMACY_BATCH_WRITEOFF'
  | 'PHARMACY_RECALL_RETURN'
  | 'AD_WALLET_TOPUP'
  | 'AD_CAMPAIGN_SPEND'
  | 'AD_WALLET_REFUND'
  | 'EVENT_BOOST';

export interface JournalEntryRecord {
  id: string;
  business_id: string;
  legal_entity_id?: string;
  branch_id?: string;
  entry_date: string;
  period_ym: string;
  source_type: ErpJournalSourceType;
  source_id?: string;
  memo: string;
  currency: ErpCurrencyCode;
  fx_rate: number;
  trans_currency?: string;
  functional_currency?: string;
  fx_rate_micros?: number;
  trans_total_minor?: number;
  total_debit_kes: number;
  total_credit_kes: number;
  created_by?: string;
  created_at: string;
  lines?: JournalLineInput[];
}

export interface AccountBalanceRollup {
  business_id: string;
  account_code: string;
  period_ym: string;
  debit_total: number;
  credit_total: number;
  net_balance: number;
  updated_at?: string;
}

export interface FixedAssetRecord {
  id: string;
  business_id: string;
  name: string;
  asset_category: string;
  purchase_date: string;
  cost_kes: number;
  salvage_value_kes: number;
  useful_life_months: number;
  accumulated_dep_kes: number;
  last_depreciated_ym?: string | null;
  status: 'ACTIVE' | 'DISPOSED' | 'FULLY_DEPRECIATED';
  created_at: string;
  updated_at: string;
}

export interface ErpStatementAccountLine {
  account_code: string;
  name: string;
  account_type: ErpAccountType;
  normal_side: ErpNormalSide;
  subtype?: string;
  debit_total: number;
  credit_total: number;
  balance: number;
}

export interface ErpStarterTasteSummary {
  rolling_7d_revenue_kes: number;
  rolling_7d_cogs_and_expenses_kes: number;
  rolling_7d_net_profit_kes: number;
  rolling_7d_cash_in_kes: number;
  rolling_7d_cash_out_kes: number;
  rolling_7d_net_cash_flow_kes: number;
  live_net_worth_kes: number;
  monthly_fixed_overhead_kes: number;
  monthly_gross_margin_pct: number;
  monthly_break_even_revenue_kes: number;
  monthly_current_revenue_kes: number;
  monthly_break_even_progress_pct: number;
}

export interface ErpFullStatements {
  period_ym: string;
  profit_and_loss: {
    revenue_lines: ErpStatementAccountLine[];
    cogs_lines: ErpStatementAccountLine[];
    expense_lines: ErpStatementAccountLine[];
    total_revenue_kes: number;
    total_cogs_kes: number;
    gross_profit_kes: number;
    total_operating_expenses_kes: number;
    net_profit_kes: number;
  };
  balance_sheet: {
    asset_lines: ErpStatementAccountLine[];
    liability_lines: ErpStatementAccountLine[];
    equity_lines: ErpStatementAccountLine[];
    total_assets_kes: number;
    total_liabilities_kes: number;
    total_equity_kes: number;
    retained_current_earnings_kes: number;
    balanced: boolean;
    imbalance_kes: number;
  };
  cash_flow: {
    operating_inflows_kes: number;
    operating_outflows_kes: number;
    net_operating_cash_kes: number;
    investing_cash_kes: number;
    financing_cash_kes: number;
    net_cash_change_kes: number;
    closing_cash_and_mpesa_kes: number;
  };
  trial_balance: {
    lines: ErpStatementAccountLine[];
    total_debits_kes: number;
    total_credits_kes: number;
    balanced: boolean;
  };
  kra_tax_jar: {
    tax_regime: string;
    output_vat_kes: number;
    input_vat_kes: number;
    net_vat_payable_kes: number;
    tot_15_pct_payable_kes: number;
    due_date_label: string;
  };
}

export interface DeniEclAgingBucket {
  bucket: '0-30' | '31-60' | '61-90' | '90+';
  ecl_rate_pct: number;
  invoice_count: number;
  gross_receivable_kes: number;
  ecl_allowance_kes: number;
  net_realizable_kes: number;
}

export interface ErpVerticalKpiCard {
  id: string;
  label: string;
  value: string;
  subtitle: string;
  account_code?: string;
  tone?: 'good' | 'warn' | 'bad' | 'neutral';
}

export interface ErpRunwayForecastDay {
  day: number;
  date: string;
  projected_cash_kes: number;
  projected_cum_revenue_kes: number;
  projected_cum_cost_kes: number;
}

export interface BusinessErpSummaryResponse {
  ok: boolean;
  period_ym: string;
  business_type: string;
  access_level: 'preview' | 'starter_taste' | 'growth_statements' | 'enterprise_actuarial';
  coa: CoaAccount[];
  system_roles?: Record<string, string>;
  balances: AccountBalanceRollup[];
  starter_taste: ErpStarterTasteSummary;
  statements: ErpFullStatements;
  vertical_kpis: ErpVerticalKpiCard[];
  ecl_aging: {
    buckets: DeniEclAgingBucket[];
    total_gross_kes: number;
    total_ecl_kes: number;
    total_net_kes: number;
  };
  fixed_assets: FixedAssetRecord[];
  runway_90d: {
    starting_cash_kes: number;
    avg_daily_inflow_kes: number;
    avg_daily_outflow_kes: number;
    runway_days: number | null;
    break_even_days_to_target: number | null;
    series: ErpRunwayForecastDay[];
  };
  recent_journals: JournalEntryRecord[];
}

export interface MpesaCsvRow {
  receipt_no: string;
  completion_time: string;
  details: string;
  paid_in: number;
  withdrawn: number;
  balance?: number;
  matched_sale_id?: string;
  matched_receipt_no?: string;
  status: 'MATCHED' | 'UNMATCHED_POS' | 'BANK_WITHDRAWAL' | 'DISCREPANCY';
  discrepancy_kes?: number;
}

// ---------- Admin SaaS Double-Entry ERP ----------

export interface AdminSaasExpense {
  id: string;
  category_code: '5210' | '5220' | '5230';
  title: string;
  vendor_name?: string;
  amount_kes: number;
  expense_date: string;
  payment_method: string;
  reference?: string;
  notes?: string;
  created_by: string;
  created_at: string;
}

export interface AdminSaasErpResponse {
  ok: boolean;
  period_ym: string;
  coa: CoaAccount[];
  balances: AccountBalanceRollup[];
  statements: ErpFullStatements;
  revenue_streams: {
    pos_subscription_mrr_kes: number;
    marketplace_sync_revenue_kes: number;
    etims_addon_revenue_kes: number;
    ad_event_promo_revenue_kes: number;
    affiliate_commission_revenue_4045_kes: number;
    deferred_subscription_liability_kes: number;
  };
  expenses: AdminSaasExpense[];
  expense_totals: {
    infra_api_5210_kes: number;
    agent_commissions_5220_kes: number;
    admin_opex_5230_kes: number;
  };
  saas_unit_economics: {
    overall_churn_rate_pct: number;
    avg_ltv_kes: number;
    platform_cash_balance_kes: number;
    monthly_burn_kes: number;
    platform_runway_months: number | null;
    churn_by_business_type: Array<{
      business_type: string;
      total_vendors: number;
      active_paid: number;
      churned_or_downgraded: number;
      churn_pct: number;
      ltv_kes: number;
    }>;
  };
  platform_metrics?: AdminPlatformSaaSMetrics;
  recent_journals: JournalEntryRecord[];
}

// ---------- Multi-Vendor Marketplace, Store Mini-Pages & Affiliate Engine ----------

export type MarketplaceFulfillmentMode = 'CLICK_COLLECT' | 'LOCAL_DELIVERY';
export type MarketplaceOrderPaymentMethod = 'VENDOR_MPESA_STK' | 'CASH_ON_PICKUP_DELIVERY';
export type MarketplaceOrderStatus =
  | 'NEW'
  | 'CONFIRMED'
  | 'READY'
  | 'DELIVERED'
  | 'REDEEMED_AND_PAID'
  | 'CANCELLED';

export interface MarketplaceOrderItem {
  sku_id: string;
  listing_id?: string;
  product_name: string;
  unit: string;
  qty: number;
  unit_price_kes: number;
  promo_price_kes?: number;
  line_total_kes: number;
  image_url?: string;
}

export interface MarketplaceOrder {
  id: string;
  order_code: string;
  parent_checkout_id?: string;
  business_id: string;
  buyer_business_id?: string;
  shop_name: string;
  store_slug: string;
  shopper_hash: string;
  shopper_name: string;
  shopper_phone: string;
  fulfillment_mode: MarketplaceFulfillmentMode;
  delivery_address?: string;
  payment_method: MarketplaceOrderPaymentMethod;
  payment_status: string;
  vendor_mpesa_ref?: string;
  callback_token_hash?: string;
  subtotal_kes: number;
  discount_kes: number;
  total_kes: number;
  items: MarketplaceOrderItem[];
  status: MarketplaceOrderStatus;
  redeemed_sale_id?: string;
  kra_rcpt_no?: string;
  source_surface: string;
  referral_tag?: string;
  created_at: string;
  updated_at: string;
}

export type AffiliateAttributionStatus = 'CLAIMED' | 'REDEEMED_AND_PAID' | 'EXPIRED' | 'VOID';

export interface AffiliateAttributionRecord {
  id: string;
  code: string;
  code_type: 'ORDER' | 'VOUCHER_CLAIM';
  shopper_hash: string;
  business_id: string;
  shop_name?: string;
  sku_id?: string;
  sku_name?: string;
  promo_id?: string;
  promo_title?: string;
  discovery_timestamp: string;
  source_surface: string;
  referral_tag?: string;
  discount_pct: number;
  discount_kes: number;
  order_total_kes: number;
  status: AffiliateAttributionStatus;
  sale_id?: string;
  kra_rcpt_no?: string;
  commission_rate_pct: number;
  commission_amount_kes: number;
  billed_cycle_ym?: string;
  billed_invoice_id?: string;
  redeemed_at?: string;
  created_at: string;
}

export interface MarketplaceStoreDirectoryEntry {
  business_id: string;
  shop_name: string;
  store_slug: string;
  business_type: string;
  county: string;
  town: string;
  exact_location: string;
  contact_info?: string;
  icon?: string;
  banner_image_url?: string;
  affiliate_opt_in: boolean;
  affiliate_commission_rate: number;
  local_delivery_enabled: boolean;
  local_delivery_fee_kes: number;
  has_daraja_stk: boolean;
  mpesa_till_or_paybill?: string;
  listing_count: number;
  flash_deal_count: number;
}

export interface BusinessAffiliateRoiResponse {
  ok: boolean;
  affiliate_opt_in: boolean;
  affiliate_commission_rate: number;
  store_slug: string;
  summary: {
    total_claims_and_orders: number;
    redeemed_and_paid_count: number;
    attributed_gmv_kes: number;
    total_commission_owed_kes: number;
    unbilled_commission_kes: number;
    estimated_roi_multiple: number;
  };
  attributions: AffiliateAttributionRecord[];
  orders: MarketplaceOrder[];
}




