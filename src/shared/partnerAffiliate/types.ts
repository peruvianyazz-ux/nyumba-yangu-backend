export type PartnerListingType = 'partner' | 'affiliate';

export type PartnerStatus = 'ONBOARDING' | 'ACTIVE' | 'PAUSED' | 'SUSPENDED';

export type PartnerFeedFormat = 'CSV' | 'JSON' | 'XML' | 'NONE';

export type PartnerSettlementChannel = 'cash' | 'mpesa' | 'bank';

export type PartnerRuleKey =
  | 'PARTNER_DEFAULT_FRESHNESS_TTL_MINUTES'
  | 'AFFILIATE_DEFAULT_RETENTION_DAYS'
  | 'PARTNER_COMMISSION_TAX_APPLICABLE'
  | 'PARTNER_SYNC_MAX_ITEMS_PER_RUN'
  | 'PARTNER_IMAGE_SYNC_MAX_PER_RUN';

export interface PartnerRuleRecord {
  id: string;
  business_id: string;
  branch_id: string;
  rule_key: PartnerRuleKey;
  value_int: number;
  unit: 'minutes' | 'days' | 'flag' | 'count';
  effective_from: string;
  effective_to?: string | null;
  verification_status: 'VERIFIED' | 'NEEDS_VERIFICATION';
  active: number;
  notes?: string | null;
}

export interface ResolvedPartnerConfig {
  default_freshness_ttl_minutes: number;
  default_retention_window_days: number;
  commission_tax_applicable: boolean;
  sync_max_items_per_run: number;
  image_sync_max_per_run: number;
  verification_status: 'VERIFIED' | 'NEEDS_VERIFICATION';
  resolved_from_db: boolean;
}

export interface PartnerRecord {
  id: string;
  business_id: string;
  branch_id: string;
  partner_code: string;
  name: string;
  listing_type: PartnerListingType;
  status: PartnerStatus;
  feed_format: PartnerFeedFormat;
  feed_url: string | null;
  has_feed_auth?: boolean;
  has_postback_secret?: boolean;
  sync_interval_minutes: number;
  freshness_ttl_minutes: number;
  retention_window_days: number;
  deep_link_base_url: string | null;
  settlement_currency: string;
  settlement_channel: PartnerSettlementChannel;
  last_feed_sync_at: string | null;
  last_feed_status: string | null;
  last_feed_error: string | null;
  notes: string | null;
  created_by?: string | null;
  created_at: string;
  updated_at: string;
}

export interface PartnerCommissionScheduleRecord {
  id: string;
  business_id: string;
  branch_id: string;
  partner_id: string;
  category: string;
  rate_bps: number;
  fixed_fee_minor: number;
  currency: string;
  effective_from: string;
  effective_to?: string | null;
  priority: number;
  verification_status: 'VERIFIED' | 'NEEDS_VERIFICATION';
  active: number;
  notes?: string | null;
  created_by?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface ParsedPartnerFeedItem {
  external_item_id: string;
  gtin: string | null;
  title: string;
  brand: string | null;
  category: string;
  unit: string;
  price_minor: number;
  promo_price_minor: number | null;
  currency: string;
  reported_stock_qty: number | null;
  external_url: string;
  image_source_url: string | null;
  status: 'ACTIVE' | 'PAUSED' | 'OUT_OF_STOCK';
}

export interface PartnerFeedParseResult {
  format: 'CSV' | 'JSON' | 'XML';
  items: ParsedPartnerFeedItem[];
  total_parsed: number;
  skipped_rows: number;
  errors: string[];
}

export interface PartnerStockFreshnessAssessment {
  stock_is_live: boolean;
  freshness_status: 'LIVE' | 'STALE' | 'UNKNOWN' | 'AFFILIATE_UNTRACKED';
  age_minutes: number | null;
  ttl_minutes: number;
  display_label: string;
}

export interface PartnerCatalogItemRecord {
  id: string;
  business_id: string;
  branch_id: string;
  partner_id: string;
  partner_code?: string;
  partner_name?: string;
  listing_type?: PartnerListingType;
  external_item_id: string;
  gtin: string | null;
  title: string;
  brand: string | null;
  category: string;
  unit: string;
  price_minor: number;
  promo_price_minor: number | null;
  currency: string;
  reported_stock_qty: number | null;
  external_url: string;
  image_source_url: string | null;
  r2_document_id: string | null;
  r2_key: string | null;
  canonical_media_id: string | null;
  image_sync_status: 'NONE' | 'PENDING' | 'SYNCED' | 'FAILED';
  canonical_id: string | null;
  seller_mapping_id: string | null;
  moderation_queue_id: string | null;
  network_listing_id: string | null;
  mapping_status: 'MATCHED' | 'MODERATION_PENDING' | 'UNMATCHED';
  last_feed_run_id: string | null;
  feed_synced_at: string;
  status: 'ACTIVE' | 'PAUSED' | 'OUT_OF_STOCK' | 'ARCHIVED';
  stock_is_live?: boolean;
  freshness_status?: PartnerStockFreshnessAssessment['freshness_status'];
  stock_age_minutes?: number | null;
  stock_display_label?: string;
  created_at: string;
  updated_at: string;
}

export interface PartnerFeedRunRecord {
  id: string;
  business_id: string;
  branch_id: string;
  partner_id: string;
  format: 'CSV' | 'JSON' | 'XML';
  trigger_kind: 'MANUAL_UPLOAD' | 'MANUAL_URL' | 'SCHEDULED_JOB';
  status: 'COMPLETED' | 'PARTIAL' | 'FAILED';
  total_rows: number;
  imported_rows: number;
  matched_canonical: number;
  queued_moderation: number;
  images_queued: number;
  error_message: string | null;
  started_at: string;
  completed_at: string | null;
}

export interface SignedClickTokenPayload {
  click_id: string;
  business_id: string;
  branch_id: string;
  partner_id: string;
  partner_item_id: string | null;
  canonical_id: string | null;
  shopper_hash: string;
  referral_tag: string | null;
  issued_at: string;
  expires_at: string;
}

export interface PartnerClickRecord {
  id: string;
  business_id: string;
  branch_id: string;
  partner_id: string;
  partner_item_id: string | null;
  canonical_id: string | null;
  click_token: string;
  signature_hex: string;
  signature_verified: number;
  shopper_hash: string;
  referral_tag: string | null;
  utm_source: string | null;
  utm_campaign: string | null;
  target_url: string;
  deep_link_url: string;
  clicked_at: string;
  expires_at: string;
  created_at: string;
}

export type PartnerConversionStatus =
  | 'PENDING'
  | 'APPROVED'
  | 'REVERSED'
  | 'PARTIAL_REVERSED'
  | 'DISPUTED'
  | 'SETTLED';

export interface PartnerConversionRecord {
  id: string;
  business_id: string;
  branch_id: string;
  partner_id: string;
  external_order_id: string;
  click_id: string | null;
  attributed_by: 'SIGNED_CLICK_WINDOW' | 'REFERRAL_TAG' | 'DIRECT_PARTNER' | 'REPORT_IMPORT';
  category: string;
  currency: string;
  order_total_minor: number;
  commission_schedule_id: string | null;
  commission_rate_bps: number;
  commission_fixed_minor: number;
  gross_commission_minor: number;
  tax_minor: number;
  net_commission_minor: number;
  reversed_commission_minor: number;
  reversed_tax_minor: number;
  status: PartnerConversionStatus;
  source: 'POSTBACK' | 'REPORT_IMPORT' | 'MANUAL';
  reversal_reason: string | null;
  accrual_journal_id: string | null;
  reversal_journal_id: string | null;
  receipt_journal_id: string | null;
  reconciliation_id: string | null;
  converted_at: string;
  reversed_at: string | null;
  settled_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface ParsedConversionReportRow {
  external_order_id: string;
  category: string;
  order_total_minor: number;
  commission_minor: number | null;
  tax_minor: number;
  status: 'APPROVED' | 'CANCELLED' | 'RETURNED' | 'PENDING';
  converted_at: string;
  click_token: string | null;
  referral_tag: string | null;
  shopper_hash: string | null;
  notes: string | null;
}

export type ReconciliationLineMatchStatus =
  | 'MATCHED'
  | 'AMOUNT_VARIANCE'
  | 'MISSING_IN_MAZE'
  | 'MISSING_IN_STATEMENT'
  | 'REVERSED_MISMATCH';

export interface PartnerReconciliationLineRecord {
  id: string;
  reconciliation_id: string;
  business_id: string;
  partner_id: string;
  external_order_id: string;
  conversion_id: string | null;
  maze_commission_minor: number;
  statement_commission_minor: number;
  variance_minor: number;
  match_status: ReconciliationLineMatchStatus;
  partner_status: string | null;
  notes: string | null;
  created_at: string;
}

export interface PartnerReconciliationRecord {
  id: string;
  business_id: string;
  branch_id: string;
  partner_id: string;
  period_ym: string;
  statement_ref: string;
  status: 'DRAFT' | 'RECONCILED' | 'DISPUTED' | 'SETTLED';
  maze_conversion_count: number;
  statement_line_count: number;
  matched_count: number;
  unmatched_maze_count: number;
  unmatched_partner_count: number;
  variance_count: number;
  maze_commission_minor: number;
  statement_commission_minor: number;
  variance_minor: number;
  settled_amount_minor: number;
  settlement_channel: string | null;
  settlement_reference: string | null;
  receipt_journal_id: string | null;
  adjustment_journal_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface PartnerPerformanceRow {
  partner_id: string;
  partner_code: string;
  partner_name: string;
  listing_type: PartnerListingType;
  status: PartnerStatus;
  catalog_items_count: number;
  live_stock_items_count: number;
  stale_stock_items_count: number;
  mapped_canonical_count: number;
  r2_synced_images_count: number;
  clicks_count: number;
  conversions_count: number;
  reversed_count: number;
  conversion_rate_bps: number;
  gmv_minor: number;
  gross_commission_minor: number;
  reversed_commission_minor: number;
  net_commission_minor: number;
  settled_commission_minor: number;
  receivable_balance_minor: number;
  last_feed_sync_at: string | null;
  feed_is_fresh: boolean;
}

export interface PartnerPerformanceSummary {
  total_partners: number;
  active_partners: number;
  total_clicks: number;
  total_conversions: number;
  conversion_rate_bps: number;
  total_gmv_minor: number;
  total_gross_commission_minor: number;
  total_reversed_commission_minor: number;
  total_net_commission_minor: number;
  total_settled_commission_minor: number;
  total_receivable_balance_minor: number;
  partners: PartnerPerformanceRow[];
}
