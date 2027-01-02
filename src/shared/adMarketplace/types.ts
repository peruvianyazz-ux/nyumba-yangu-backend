export type AdCampaignType =
  | 'sponsored_product'
  | 'service'
  | 'vendor_profile'
  | 'featured_store'
  | 'featured_event'
  | 'banner'
  | 'geo_promotion'
  | 'discount_campaign';

export type AdPlacementSlot =
  | 'hero_banner'
  | 'featured_store_row'
  | 'sponsored_product_slot'
  | 'featured_event_slot'
  | 'geo_spotlight';

export type AdPricingModel = 'CPC' | 'CPM' | 'CPA';

export type AdCampaignStatus =
  | 'DRAFT'
  | 'SCHEDULED'
  | 'ACTIVE'
  | 'PAUSED'
  | 'BUDGET_EXHAUSTED'
  | 'ENDED'
  | 'ARCHIVED';

export type AdPricingRuleKey =
  | 'MIN_CPC_MINOR'
  | 'MIN_CPM_MINOR'
  | 'MIN_CPA_MINOR'
  | 'MIN_WALLET_TOPUP_MINOR'
  | 'EVENT_BOOST_FEE_MINOR'
  | 'EVENT_BOOST_DURATION_DAYS'
  | 'AD_TAX_APPLICABLE_FLAG'
  | 'BOT_IMPRESSION_COOLDOWN_SEC'
  | 'BOT_CLICK_COOLDOWN_SEC'
  | 'BOT_HOURLY_VIEWER_BURST_CAP'
  | 'ATTRIBUTION_WINDOW_DAYS';

export type AdVerificationStatus = 'VERIFIED' | 'NEEDS_VERIFICATION';

export interface AdPricingRuleRecord {
  id: string;
  business_id: string;
  branch_id: string;
  rule_key: AdPricingRuleKey;
  value_int: number;
  unit: 'minor' | 'days' | 'seconds' | 'count' | 'flag';
  effective_from: string;
  effective_to?: string | null;
  verification_status: AdVerificationStatus;
  active: number;
  notes?: string | null;
  created_by?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface ResolvedAdConfig {
  min_cpc_minor: number;
  min_cpm_minor: number;
  min_cpa_minor: number;
  min_wallet_topup_minor: number;
  event_boost_fee_minor: number;
  event_boost_duration_days: number;
  tax_applicable: boolean;
  bot_impression_cooldown_sec: number;
  bot_click_cooldown_sec: number;
  bot_hourly_viewer_burst_cap: number;
  attribution_window_days: number;
  verification_status: AdVerificationStatus;
  resolved_from_db: boolean;
}

export interface AdWalletRecord {
  id: string;
  business_id: string;
  branch_id: string;
  balance_minor: number;
  reserved_minor: number;
  total_topped_up_minor: number;
  total_spent_minor: number;
  total_refunded_minor: number;
  currency: string;
  updated_at: string;
}

export type AdWalletTxType =
  | 'STK_TOPUP'
  | 'CAMPAIGN_SPEND'
  | 'BUDGET_RESERVE'
  | 'BUDGET_RELEASE'
  | 'EVENT_BOOST'
  | 'REFUND'
  | 'ADJUSTMENT';

export type AdWalletTxStatus = 'PENDING' | 'COMPLETED' | 'FAILED' | 'REVERSED';

export interface AdWalletTransactionRecord {
  id: string;
  business_id: string;
  branch_id: string;
  wallet_id: string;
  tx_type: AdWalletTxType;
  status: AdWalletTxStatus;
  amount_minor: number;
  tax_minor: number;
  balance_after_minor: number;
  campaign_id?: string | null;
  phone?: string | null;
  checkout_request_id?: string | null;
  merchant_request_id?: string | null;
  mpesa_receipt?: string | null;
  journal_id?: string | null;
  reference?: string | null;
  notes?: string | null;
  callback_token_hash?: string | null;
  created_by?: string | null;
  created_at: string;
  updated_at: string;
}

export interface AdCampaignRecord {
  id: string;
  business_id: string;
  branch_id: string;
  name: string;
  campaign_type: AdCampaignType;
  placement_slot: AdPlacementSlot;
  pricing_model: AdPricingModel;
  bid_minor: number;
  daily_budget_minor: number;
  total_budget_minor: number;
  spent_minor: number;
  today_spent_minor: number;
  today_spend_date?: string | null;
  cpm_micro_units: number;
  scheduled_start_at: string;
  scheduled_end_at?: string | null;
  status: AdCampaignStatus;
  target_county?: string | null;
  target_town?: string | null;
  radius_km?: number | null;
  target_lat?: number | null;
  target_lng?: number | null;
  target_vertical?: string | null;
  target_sku_id?: string | null;
  target_service_id?: string | null;
  target_event_id?: string | null;
  store_slug?: string | null;
  shop_name?: string | null;
  promo_code?: string | null;
  discount_pct: number;
  original_price_minor?: number | null;
  promo_price_minor?: number | null;
  promo_badge?: string | null;
  creative_title: string;
  creative_description?: string | null;
  creative_image_url?: string | null;
  creative_media_type?: 'image' | 'video';
  creative_video_url?: string | null;
  cta_label?: string | null;
  cta_url?: string | null;
  priority_score: number;
  impressions_count: number;
  valid_clicks_count: number;
  bot_filtered_count: number;
  conversions_count: number;
  attributed_revenue_minor: number;
  last_served_at?: string | null;
  created_by?: string | null;
  created_at: string;
  updated_at: string;
  published_at?: string | null;
  standard_edit_deadline?: string | null;
  ad_tier?: string | null;
  premium_edit_until?: string | null;
  advertisement_version?: number | null;
  last_edited_at?: string | null;
}

export type AdTelemetryEventType = 'IMPRESSION' | 'CLICK';

export interface AdDedupBucketRecord {
  bucket_key: string;
  campaign_id: string;
  event_type: AdTelemetryEventType;
  viewer_hash: string;
  window_start_sec: number;
  hit_count: number;
  last_hit_sec: number;
  expires_at_sec: number;
}

export interface AdBotEvaluationResult {
  is_bot: boolean;
  reason: string | null;
  risk_score: number;
}

export type AdConversionSource =
  | 'MARKETPLACE_ORDER'
  | 'POS_SALE'
  | 'EVENT_BOOKING'
  | 'SERVICE_BOOKING'
  | 'PROMO_REDEEM';

export interface AdConversionRecord {
  id: string;
  business_id: string;
  branch_id: string;
  campaign_id: string;
  conversion_source: AdConversionSource;
  external_order_id: string;
  click_event_id?: string | null;
  click_token?: string | null;
  order_total_minor: number;
  cpa_fee_minor: number;
  tax_minor: number;
  attributed_by: 'CLICK_TOKEN' | 'PROMO_CODE' | 'DIRECT_CAMPAIGN';
  journal_id?: string | null;
  converted_at: string;
  created_at: string;
}

export interface AdDailyMetricRecord {
  campaign_id: string;
  business_id: string;
  branch_id: string;
  metric_date: string;
  impressions: number;
  valid_clicks: number;
  bot_filtered: number;
  conversions: number;
  spend_minor: number;
  tax_minor: number;
  attributed_revenue_minor: number;
  updated_at: string;
}

export interface AdPaidEventPromoRecord {
  id: string;
  business_id: string;
  branch_id: string;
  owner_uid: string;
  event_id: string;
  event_title: string;
  county: string;
  event_date: string;
  campaign_id?: string | null;
  fee_minor: number;
  tax_minor: number;
  duration_days: number;
  status: 'PENDING_PAYMENT' | 'ACTIVE' | 'EXPIRED' | 'FAILED';
  payment_method: 'WALLET' | 'MPESA_STK';
  checkout_request_id?: string | null;
  merchant_request_id?: string | null;
  mpesa_receipt?: string | null;
  journal_id?: string | null;
  starts_at?: string | null;
  expires_at?: string | null;
  callback_token_hash?: string | null;
  created_at: string;
  updated_at: string;
}

export interface SponsoredSlotItem {
  campaign_id: string;
  business_id: string;
  branch_id: string;
  campaign_type: AdCampaignType;
  placement_slot: AdPlacementSlot;
  pricing_model: AdPricingModel;
  is_sponsored: true;
  sponsored_label: 'Sponsored' | 'Promoted Event' | 'Featured Store';
  slot_rank: number;
  creative_title: string;
  creative_description?: string | null;
  creative_image_url?: string | null;
  creative_media_type?: 'image' | 'video';
  creative_video_url?: string | null;
  /** Optional admin-set brand colour (#RRGGBB); banner text colour is computed for contrast. */
  brand_color?: string | null;
  /** Optional admin flag; shows the 'Our Top Brand' label only when true. */
  top_brand?: boolean | null;
  shop_name?: string | null;
  store_slug?: string | null;
  target_county?: string | null;
  target_town?: string | null;
  target_vertical?: string | null;
  target_sku_id?: string | null;
  target_service_id?: string | null;
  target_event_id?: string | null;
  promo_code?: string | null;
  discount_pct: number;
  original_price_minor?: number | null;
  promo_price_minor?: number | null;
  promo_badge?: string | null;
  cta_label?: string | null;
  cta_url?: string | null;
}

export interface CampaignAnalyticsRow {
  campaign_id: string;
  name: string;
  campaign_type: AdCampaignType;
  placement_slot: AdPlacementSlot;
  pricing_model: AdPricingModel;
  status: AdCampaignStatus;
  bid_minor: number;
  total_budget_minor: number;
  spent_minor: number;
  remaining_budget_minor: number;
  impressions_count: number;
  valid_clicks_count: number;
  bot_filtered_count: number;
  conversions_count: number;
  attributed_revenue_minor: number;
  ctr_bps: number;
  conversion_rate_bps: number;
  effective_cpc_minor: number;
  effective_cpm_minor: number;
  effective_cpa_minor: number;
  roas_bps: number;
  roas_multiple: number;
  net_return_minor: number;
}

export interface AdAnalyticsSummary {
  total_campaigns: number;
  active_campaigns: number;
  total_impressions: number;
  total_valid_clicks: number;
  total_bot_filtered: number;
  total_conversions: number;
  total_spend_minor: number;
  total_attributed_revenue_minor: number;
  overall_ctr_bps: number;
  overall_conversion_rate_bps: number;
  overall_roas_bps: number;
  overall_roas_multiple: number;
  campaigns: CampaignAnalyticsRow[];
  daily_metrics: AdDailyMetricRecord[];
}
