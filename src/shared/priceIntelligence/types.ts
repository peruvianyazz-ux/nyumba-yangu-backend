import type { TransportMode } from '../types.ts';

export type PriceIntelligenceRuleKey =
  | 'FRESHNESS_LIVE_MAX_HOURS'
  | 'FRESHNESS_FRESH_MAX_HOURS'
  | 'FRESHNESS_AGING_MAX_HOURS'
  | 'FRESHNESS_STALE_CUTOFF_HOURS'
  | 'FRESHNESS_AGING_PENALTY_BPS'
  | 'FRESHNESS_STALE_PENALTY_BPS'
  | 'FRESHNESS_EXPIRED_PENALTY_BPS'
  | 'MIN_SPLIT_NET_SAVINGS_MINOR'
  | 'EXTRA_STOP_TIME_OVERHEAD_MINOR'
  | 'ALERT_COOLDOWN_MINUTES'
  | 'ALERT_MIN_DROP_BPS';

export interface PriceIntelligenceRuleRecord {
  id: string;
  business_id: string;
  branch_id: string;
  rule_key: PriceIntelligenceRuleKey;
  value_int: number;
  unit: 'hours' | 'minutes' | 'bps' | 'minor';
  effective_from: string;
  effective_to: string | null;
  verification_status: 'VERIFIED' | 'NEEDS_VERIFICATION';
  active: number;
  notes?: string | null;
}

export interface ResolvedPriceIntelligenceConfig {
  live_max_hours: number;
  fresh_max_hours: number;
  aging_max_hours: number;
  stale_cutoff_hours: number;
  aging_penalty_bps: number;
  stale_penalty_bps: number;
  expired_penalty_bps: number;
  min_split_net_savings_minor: number;
  extra_stop_time_overhead_minor: number;
  alert_cooldown_minutes: number;
  alert_min_drop_bps: number;
  verification_status: 'VERIFIED' | 'NEEDS_VERIFICATION';
  resolved_from_db: boolean;
}

export type FreshnessTier = 'LIVE' | 'FRESH' | 'AGING' | 'STALE' | 'EXPIRED';

export type AvailabilityStatus =
  | 'IN_STOCK'
  | 'LOW_STOCK'
  | 'OUT_OF_STOCK'
  | 'PARTNER_REPORTED'
  | 'EXTERNAL_UNCONTROLLED';

export type PriceSourceKind =
  | 'POS_SYNC'
  | 'LISTING_UPDATE'
  | 'PARTNER_FEED'
  | 'AFFILIATE_SYNC'
  | 'CROWD_VERIFIED'
  | 'ADMIN_SEED';

export type OfferListingType =
  | 'direct_vendor'
  | 'partner'
  | 'affiliate'
  | 'crowd_verified'
  | 'catalog_ref';

export interface PriceFreshnessAssessment {
  score_bps: number;
  tier: FreshnessTier;
  age_hours: number;
  penalty_bps: number;
  quoted_price_minor: number;
  freshness_adjusted_price_minor: number;
  last_updated_at: string;
  freshness_label: string;
}

export interface PriceObservationRecord {
  id: string;
  canonical_id: string;
  business_id: string;
  branch_id: string;
  listing_id?: string | null;
  listing_type: OfferListingType;
  shop_name: string;
  county?: string | null;
  town?: string | null;
  currency: string;
  price_minor: number;
  promo_price_minor?: number | null;
  effective_price_minor: number;
  availability_status: AvailabilityStatus;
  reported_available_qty?: number | null;
  is_sponsored: boolean;
  source_kind: PriceSourceKind;
  observed_at: string;
  created_at?: string;
}

export interface PriceHistoryPoint {
  id: string;
  observed_at: string;
  shop_name: string;
  county?: string | null;
  town?: string | null;
  listing_type: OfferListingType;
  price_minor: number;
  promo_price_minor: number | null;
  effective_price_minor: number;
  availability_status: AvailabilityStatus;
  source_kind: PriceSourceKind;
}

export interface PriceHistorySummary {
  canonical_id: string;
  observation_count: number;
  currency: string;
  latest_price_minor: number | null;
  min_price_minor: number | null;
  max_price_minor: number | null;
  median_price_minor: number | null;
  avg_price_minor: number | null;
  change_pct_bps: number;
  trend_direction: 'UP' | 'DOWN' | 'FLAT';
  latest_observed_at: string | null;
  points: PriceHistoryPoint[];
}

export interface RawMarketOfferInput {
  id: string;
  canonical_id: string;
  product_name: string;
  brand?: string | null;
  unit?: string | null;
  category?: string | null;
  business_id: string;
  branch_id?: string;
  shop_name: string;
  county?: string | null;
  town?: string | null;
  listing_type: OfferListingType;
  price_minor: number;
  promo_price_minor?: number | null;
  availability_status?: AvailabilityStatus;
  reported_available_qty?: number | null;
  platform_controlled_stock?: boolean;
  last_updated_at: string;
  is_sponsored?: boolean;
  external_offer_url?: string | null;
}

export interface ScoredMarketOffer {
  id: string;
  canonical_id: string;
  product_name: string;
  brand: string | null;
  unit: string;
  category: string | null;
  business_id: string;
  branch_id: string;
  shop_name: string;
  county: string | null;
  town: string | null;
  listing_type: OfferListingType;
  price_minor: number;
  promo_price_minor: number | null;
  effective_price_minor: number;
  availability_status: AvailabilityStatus;
  availability_label: string;
  reported_available_qty: number | null;
  platform_controlled_stock: boolean;
  last_updated_at: string;
  freshness: PriceFreshnessAssessment;
  is_sponsored: boolean;
  sponsored_label: 'Sponsored' | null;
  external_offer_url: string | null;
}

export type SubstitutionRelationType =
  | 'ALTERNATIVE_BRAND'
  | 'PACK_SIZE_EQUIVALENT'
  | 'CATEGORY_EQUIVALENT'
  | 'GENERIC_EQUIVALENT';

export interface CanonicalSubstituteRecord {
  id: string;
  canonical_id: string;
  substitute_canonical_id: string;
  relation_type: SubstitutionRelationType;
  unit_conversion_factor_milli: number;
  similarity_bps: number;
  bidirectional: number | boolean;
  reason?: string | null;
  effective_from: string;
  effective_to?: string | null;
  verification_status: 'VERIFIED' | 'NEEDS_VERIFICATION';
  active: number | boolean;
  substitute_standard_name?: string | null;
  substitute_brand?: string | null;
  substitute_unit?: string | null;
}

export interface SubstituteSuggestion {
  canonical_id: string;
  substitute_canonical_id: string;
  standard_name: string;
  brand: string | null;
  unit_of_measure: string;
  relation_type: SubstitutionRelationType;
  unit_conversion_factor_milli: number;
  similarity_bps: number;
  reason: string;
  verification_status: 'VERIFIED' | 'NEEDS_VERIFICATION';
  best_offer: ScoredMarketOffer | null;
  unit_normalized_price_minor: number | null;
  estimated_savings_minor: number | null;
}

export type PriceAlertType = 'TARGET_PRICE' | 'PRICE_DROP' | 'BACK_IN_STOCK';
export type PriceAlertChannel = 'in_app' | 'email' | 'sms';
export type PriceAlertStatus = 'ACTIVE' | 'PAUSED' | 'TRIGGERED_ONCE' | 'ARCHIVED';

export interface PriceAlertRecord {
  id: string;
  business_id: string;
  branch_id: string;
  owner_uid: string;
  canonical_id: string;
  product_name_snapshot: string;
  alert_type: PriceAlertType;
  target_price_minor: number | null;
  min_drop_bps: number | null;
  county: string | null;
  town: string | null;
  channel: PriceAlertChannel;
  recipient_contact: string | null;
  status: PriceAlertStatus;
  baseline_price_minor: number | null;
  last_notified_price_minor: number | null;
  last_triggered_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface PriceAlertDeliveryRecord {
  id: string;
  alert_id: string;
  business_id: string;
  branch_id: string;
  owner_uid: string;
  canonical_id: string;
  listing_id: string | null;
  shop_name: string;
  county: string | null;
  town: string | null;
  triggered_price_minor: number;
  previous_price_minor: number | null;
  freshness_score_bps: number;
  freshness_tier: FreshnessTier;
  job_id: string | null;
  channel: PriceAlertChannel;
  delivery_status: 'QUEUED' | 'DELIVERED' | 'FAILED';
  message: string;
  read_at: string | null;
  idempotency_key: string;
  created_at: string;
}

export interface EvaluatedAlertTrigger {
  alert: PriceAlertRecord;
  matching_offer: ScoredMarketOffer;
  previous_price_minor: number | null;
  delivery_message: string;
  idempotency_key: string;
}

export interface BasketDemandItemV2 {
  id: string;
  product: string;
  canonical_id?: string | null;
  brand?: string | null;
  unit?: string | null;
  qty: number;
  baseline_unit_price_minor?: number | null;
  allow_substitutes?: boolean;
}

export interface BasketTransportLeg {
  from_label: string;
  to_label: string;
  from_county: string;
  from_town: string;
  to_county: string;
  to_town: string;
  mode: TransportMode;
  distance_km: number;
  fare_minor: number;
  operator_hint: string;
  is_exact_corridor: boolean;
}

export interface BasketLineMatchV2 {
  demand_id: string;
  demand_product: string;
  qty: number;
  matched_listing_id: string;
  matched_canonical_id: string;
  matched_product: string;
  shop_name: string;
  business_id: string;
  county: string;
  town: string;
  listing_type: OfferListingType;
  unit: string;
  unit_price_minor: number;
  line_total_minor: number;
  freshness_adjusted_line_total_minor: number;
  freshness: PriceFreshnessAssessment;
  availability_status: AvailabilityStatus;
  availability_label: string;
  last_updated_at: string;
  is_substitute: boolean;
  substitute_reason: string | null;
  substitute_similarity_bps: number | null;
  is_sponsored: boolean;
  sponsored_label: 'Sponsored' | null;
}

export interface BasketPlanOptionV2 {
  rank: number;
  mode: 'single_store' | 'two_store_split';
  primary_business_id: string;
  primary_shop_name: string;
  primary_county: string;
  primary_town: string;
  secondary_business_id?: string;
  secondary_shop_name?: string;
  secondary_county?: string;
  secondary_town?: string;
  matched_count: number;
  substituted_count: number;
  total_requested: number;
  coverage_pct: number;
  missing_items: string[];
  goods_subtotal_minor: number;
  freshness_adjusted_goods_minor: number;
  transport_fare_minor: number;
  total_with_transport_minor: number;
  freshness_weighted_total_minor: number;
  avg_freshness_score_bps: number;
  baseline_savings_minor: number;
  net_savings_vs_baseline_minor: number;
  transport_legs: BasketTransportLeg[];
  lines: BasketLineMatchV2[];
}

export interface TripJustificationAnalysis {
  verdict: 'SPLIT_RECOMMENDED' | 'SINGLE_SHOP_BETTER' | 'MARGINAL_TIE' | 'SINGLE_SHOP_ONLY';
  headline: string;
  explanation: string;
  best_single_shop: BasketPlanOptionV2 | null;
  best_split_basket: BasketPlanOptionV2 | null;
  gross_goods_savings_minor: number;
  extra_transport_cost_minor: number;
  stop_convenience_overhead_minor: number;
  net_savings_minor: number;
  extra_distance_km: number;
  coverage_gain: number;
  worth_extra_trip: boolean;
}

export interface SponsoredPlacementItem {
  id: string;
  title: string;
  sponsor_name: string;
  product_name?: string | null;
  canonical_id?: string | null;
  county?: string | null;
  town?: string | null;
  price_minor?: number | null;
  promo_price_minor?: number | null;
  link_url?: string | null;
  is_sponsored: true;
  sponsored_label: 'Sponsored';
  disclosure: string;
}

export interface BasketOptimizeResponseV2 {
  ok: true;
  currency: 'KES';
  as_of_iso: string;
  transport_mode: TransportMode;
  total_requested: number;
  rules_verification_status: 'VERIFIED' | 'NEEDS_VERIFICATION';
  single_shop_options: BasketPlanOptionV2[];
  split_options: BasketPlanOptionV2[];
  recommended_options: BasketPlanOptionV2[];
  justification: TripJustificationAnalysis;
  sponsored_placements: SponsoredPlacementItem[];
  organic_ranking_guarantee: string;
}
