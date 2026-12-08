import type { KraTaxTypeCode } from '../types.ts';

export type VerificationStatus = 'VERIFIED' | 'NEEDS_VERIFICATION';
export type PriceLevelChannel = 'RETAIL' | 'WHOLESALE' | 'VIP' | 'DISTRIBUTOR' | 'CONSUMER';
export type CommerceOrderChannel = 'RETAIL' | 'WHOLESALE' | 'CONSUMER' | 'VAN';
export type PromotionType = 'PCT_BPS' | 'FIXED_MINOR' | 'VOLUME_TIER' | 'BUY_X_GET_Y';
export type PromotionScopeType = 'ALL' | 'CATEGORY' | 'SKU' | 'PRICE_LEVEL';
export type CouponDiscountType = 'PCT_BPS' | 'FIXED_MINOR';
export type CommissionBasis = 'NET_SALES' | 'GROSS_MARGIN';
export type VanLoadStatus = 'LOADED' | 'SELLING' | 'RETURNED' | 'RECONCILED';
export type ReturnKind = 'RETURN' | 'EXCHANGE';
export type SettlementDirection = 'REFUND_TO_CUSTOMER' | 'CUSTOMER_TOPUP' | 'EVEN';

export type CommercePolicyRuleKey =
  | 'MAX_LINE_DISCOUNT_BPS'
  | 'PROMO_STACK_ALLOWED'
  | 'COMMISSION_DEFAULT_RATE_BPS'
  | 'VAN_VARIANCE_TOLERANCE_MINOR'
  | 'CREDIT_DEFAULT_TERMS_DAYS';

export interface CommercePolicyRuleRow {
  id: string;
  business_id: string;
  branch_id: string;
  rule_key: CommercePolicyRuleKey;
  value_int: number;
  unit: 'bps' | 'minor' | 'days' | 'flag';
  effective_from: string;
  effective_to?: string | null;
  verification_status: VerificationStatus;
  active: number;
  note?: string | null;
}

export interface PriceLevelRecord {
  id: string;
  business_id: string;
  branch_id: string;
  level_code: string;
  name: string;
  channel: PriceLevelChannel;
  adjustment_bps: number;
  min_order_qty: number;
  publish_to_consumer: number;
  is_default: number;
  effective_from: string;
  effective_to?: string | null;
  verification_status: VerificationStatus;
  active: number;
  notes?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface SkuPriceTierRecord {
  id: string;
  business_id: string;
  branch_id: string;
  price_level_id: string;
  sku_id: string;
  tier_min_qty: number;
  unit_price_minor: number;
  discount_bps: number;
  publish_override?: number | null;
  effective_from: string;
  effective_to?: string | null;
  active: number;
  created_at?: string;
  updated_at?: string;
}

export interface CustomerCommercialProfile {
  business_id: string;
  customer_id: string;
  price_level_id?: string | null;
  territory_id?: string | null;
  rep_id?: string | null;
  credit_limit_minor: number;
  payment_terms_days: number;
  credit_hold: number;
  tier_discount_bps: number;
  notes?: string | null;
  updated_at?: string;
}

export interface CustomerSpecificPriceRecord {
  id: string;
  business_id: string;
  branch_id: string;
  customer_id: string;
  sku_id?: string | null;
  category?: string | null;
  min_qty: number;
  unit_price_minor?: number | null;
  discount_bps: number;
  effective_from: string;
  effective_to?: string | null;
  active: number;
  notes?: string | null;
}

export interface PricePublishSettingsRecord {
  id: string;
  business_id: string;
  branch_id: string;
  publish_consumer_prices: number;
  published_price_level_id?: string | null;
  publish_promo_prices: number;
  publish_wholesale_tiers: number;
  hide_out_of_stock: number;
  effective_from: string;
  effective_to?: string | null;
  verification_status: VerificationStatus;
  notes?: string | null;
  updated_by?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface PromotionRecord {
  id: string;
  business_id: string;
  branch_id: string;
  promo_code: string;
  name: string;
  promo_type: PromotionType;
  scope_type: PromotionScopeType;
  scope_ref?: string | null;
  discount_bps: number;
  discount_minor: number;
  buy_qty: number;
  get_qty: number;
  min_qty: number;
  min_spend_minor: number;
  max_discount_minor?: number | null;
  stackable: number;
  priority: number;
  start_date: string;
  end_date: string;
  active: number;
  verification_status: VerificationStatus;
  created_at?: string;
  updated_at?: string;
}

export interface CouponRecord {
  id: string;
  business_id: string;
  branch_id: string;
  coupon_code: string;
  name: string;
  discount_type: CouponDiscountType;
  discount_bps: number;
  discount_minor: number;
  min_order_minor: number;
  max_discount_minor?: number | null;
  max_uses?: number | null;
  per_customer_limit: number;
  uses_count: number;
  start_date: string;
  end_date: string;
  active: number;
  created_at?: string;
  updated_at?: string;
}

export interface SalesTerritoryRecord {
  id: string;
  business_id: string;
  branch_id: string;
  territory_code: string;
  name: string;
  county?: string | null;
  region?: string | null;
  active: number;
}

export interface SalesRepRecord {
  id: string;
  business_id: string;
  branch_id: string;
  rep_code: string;
  staff_uid?: string | null;
  full_name: string;
  phone?: string | null;
  territory_id?: string | null;
  default_price_level_id?: string | null;
  active: number;
}

export interface CommissionRuleRecord {
  id: string;
  business_id: string;
  branch_id: string;
  rule_name: string;
  rep_id?: string | null;
  territory_id?: string | null;
  price_level_id?: string | null;
  category?: string | null;
  rate_bps: number;
  basis: CommissionBasis;
  min_margin_bps: number;
  effective_from: string;
  effective_to?: string | null;
  verification_status: VerificationStatus;
  active: number;
  notes?: string | null;
}

export interface CommissionEntryRecord {
  id: string;
  business_id: string;
  branch_id: string;
  rep_id: string;
  territory_id?: string | null;
  source_type: 'ORDER' | 'VAN_SALE' | 'RETURN_CLAWBACK';
  source_id: string;
  order_date: string;
  commissionable_minor: number;
  margin_minor: number;
  rate_bps: number;
  commission_minor: number;
  status: 'ACCRUED' | 'PAID' | 'REVERSED';
  accrual_journal_id?: string | null;
  payout_journal_id?: string | null;
  paid_at?: string | null;
  payment_method?: string | null;
  payment_reference?: string | null;
  created_at?: string;
}

export interface VanRouteRecord {
  id: string;
  business_id: string;
  branch_id: string;
  route_code: string;
  name: string;
  vehicle_plate?: string | null;
  territory_id?: string | null;
  rep_id?: string | null;
  active: number;
}

export interface VanLoadLineRecord {
  id: string;
  business_id: string;
  load_id: string;
  line_no: number;
  sku_id: string;
  sku_name: string;
  category: string;
  loaded_qty: number;
  sold_qty: number;
  returned_qty: number;
  damaged_qty: number;
  variance_qty: number;
  unit_cost_minor: number;
  loaded_cost_minor: number;
  unit_price_minor: number;
}

export interface VanLoadRecord {
  id: string;
  business_id: string;
  branch_id: string;
  warehouse_id: string;
  load_no: string;
  route_id: string;
  rep_id: string;
  territory_id?: string | null;
  load_date: string;
  status: VanLoadStatus;
  loaded_cost_minor: number;
  sold_revenue_minor: number;
  sold_cogs_minor: number;
  cash_expected_minor: number;
  cash_remitted_minor: number;
  cash_variance_minor: number;
  stock_variance_minor: number;
  load_journal_id?: string | null;
  return_journal_id?: string | null;
  reconcile_journal_id?: string | null;
  reconciled_at?: string | null;
  notes?: string | null;
  lines?: VanLoadLineRecord[];
}

export interface VanSaleRecord {
  id: string;
  business_id: string;
  branch_id: string;
  load_id: string;
  sale_no: string;
  sale_date: string;
  customer_id?: string | null;
  customer_name?: string | null;
  payment_method: string;
  subtotal_minor: number;
  discount_minor: number;
  tax_minor: number;
  total_minor: number;
  cogs_minor: number;
  cash_received_minor: number;
  journal_id?: string | null;
  ar_invoice_id?: string | null;
  commission_id?: string | null;
}

export interface ReturnReasonCodeRecord {
  id: string;
  business_id: string;
  reason_code: string;
  label: string;
  restock_allowed: number;
  requires_inspection: number;
  shrinkage_account_code: string;
  kra_rfd_rsn_cd: string;
  effective_from: string;
  effective_to?: string | null;
  verification_status: VerificationStatus;
  active: number;
  notes?: string | null;
}

export interface CommerceOrderLineInput {
  sku_id: string;
  sku_name: string;
  category: string;
  qty: number;
  base_sell_price_minor: number;
  unit_cost_minor: number;
  tax_ty_cd?: KraTaxTypeCode;
  tax_inclusive?: boolean;
  rate_bps?: number;
  manual_unit_price_minor?: number;
}

export interface PricedLineOutput {
  sku_id: string;
  sku_name: string;
  category: string;
  qty: number;
  base_unit_price_minor: number;
  resolved_unit_price_minor: number;
  tier_discount_minor: number;
  promo_discount_minor: number;
  line_net_minor: number;
  tax_ty_cd: KraTaxTypeCode;
  tax_inclusive: number;
  rate_bps: number;
  taxable_minor: number;
  tax_minor: number;
  total_minor: number;
  unit_cost_minor: number;
  cogs_minor: number;
  margin_minor: number;
  pricing_source: 'CUSTOMER_SKU' | 'CUSTOMER_PROFILE' | 'SKU_TIER' | 'PRICE_LEVEL' | 'BASE' | 'MANUAL';
  promo_id: string | null;
}

export interface CommerceQuoteSummary {
  lines: PricedLineOutput[];
  gross_subtotal_minor: number;
  tier_discount_minor: number;
  promo_discount_minor: number;
  coupon_discount_minor: number;
  coupon_valid: boolean;
  coupon_reason?: string;
  taxable_minor: number;
  tax_minor: number;
  total_minor: number;
  cogs_minor: number;
  gross_margin_minor: number;
}

export interface CommerceOrderRecord {
  id: string;
  business_id: string;
  branch_id: string;
  warehouse_id: string;
  order_no: string;
  channel: CommerceOrderChannel;
  order_date: string;
  customer_id?: string | null;
  customer_name?: string | null;
  price_level_id?: string | null;
  territory_id?: string | null;
  rep_id?: string | null;
  coupon_id?: string | null;
  coupon_code?: string | null;
  payment_method: string;
  status: 'CONFIRMED' | 'COMPLETED' | 'CANCELLED';
  fulfillment_status: 'PENDING' | 'PICKING' | 'FULFILLED';
  pick_list_id?: string | null;
  ar_invoice_id?: string | null;
  gross_subtotal_minor: number;
  tier_discount_minor: number;
  promo_discount_minor: number;
  coupon_discount_minor: number;
  loyalty_redeemed_points: number;
  loyalty_redeem_minor: number;
  gift_card_id?: string | null;
  gift_card_applied_minor: number;
  layaway_id?: string | null;
  layaway_applied_minor: number;
  taxable_minor: number;
  tax_minor: number;
  total_minor: number;
  cash_settled_minor: number;
  cogs_minor: number;
  gross_margin_minor: number;
  loyalty_earned_points: number;
  commission_minor: number;
  journal_id?: string | null;
  created_at?: string;
}

export interface CommerceReturnExchangeRecord {
  id: string;
  business_id: string;
  branch_id: string;
  warehouse_id: string;
  return_no: string;
  return_kind: ReturnKind;
  return_date: string;
  original_order_id?: string | null;
  customer_id?: string | null;
  reason_code: string;
  kra_rfd_rsn_cd: string;
  refund_method: string;
  return_subtotal_minor: number;
  return_tax_minor: number;
  return_total_minor: number;
  restock_cost_minor: number;
  shrinkage_cost_minor: number;
  exchange_total_minor: number;
  exchange_tax_minor: number;
  exchange_cogs_minor: number;
  net_settlement_minor: number;
  settlement_direction: SettlementDirection;
  journal_id?: string | null;
  created_at?: string;
}

export interface GrossMarginSkuRow {
  sku_id: string;
  sku_name: string;
  category: string;
  units_sold: number;
  gross_revenue_minor: number;
  discounts_minor: number;
  returns_minor: number;
  net_sales_minor: number;
  tax_minor: number;
  cogs_minor: number;
  gross_profit_minor: number;
  margin_bps: number;
}

export interface CategoryProfitabilityRow {
  category: string;
  sku_count: number;
  units_sold: number;
  net_sales_minor: number;
  cogs_minor: number;
  discounts_minor: number;
  returns_minor: number;
  commissions_minor: number;
  gross_profit_minor: number;
  net_contribution_minor: number;
  margin_bps: number;
  return_rate_bps: number;
}

export interface BasketPairAffinityRow {
  sku_a_id: string;
  sku_a_name: string;
  sku_b_id: string;
  sku_b_name: string;
  co_occurrence_count: number;
  support_bps: number;
  confidence_a_to_b_bps: number;
  confidence_b_to_a_bps: number;
  lift_bps: number;
}

export interface BasketAnalysisReport {
  order_count: number;
  total_line_items: number;
  avg_basket_items: number;
  avg_basket_value_minor: number;
  multi_item_basket_pct_bps: number;
  top_pairs: BasketPairAffinityRow[];
}
