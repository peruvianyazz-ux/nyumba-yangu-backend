import { ApiHttpError, getStoredToken, resolveApiUrl } from './api.ts';
import type {
  BasketAnalysisReport,
  CategoryProfitabilityRow,
  CommerceOrderChannel,
  CommerceOrderLineInput,
  CommerceOrderRecord,
  CommercePolicyRuleRow,
  CommerceQuoteSummary,
  CommerceReturnExchangeRecord,
  CommissionBasis,
  CommissionEntryRecord,
  CommissionRuleRecord,
  CouponDiscountType,
  CouponRecord,
  CustomerCommercialProfile,
  CustomerSpecificPriceRecord,
  GrossMarginSkuRow,
  PriceLevelChannel,
  PriceLevelRecord,
  PricePublishSettingsRecord,
  PromotionRecord,
  PromotionScopeType,
  PromotionType,
  ReturnReasonCodeRecord,
  SalesRepRecord,
  SalesTerritoryRecord,
  SkuPriceTierRecord,
  VanLoadRecord,
  VanRouteRecord,
  VanSaleRecord,
  VerificationStatus,
} from '../shared/commerce/types.ts';

function nextIdempotencyKey(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${rand}`;
}

async function commerceRequest<T>(
  method: 'GET' | 'POST',
  path: string,
  token?: string | null,
  body?: unknown,
  idempotencyPrefix = 'com'
): Promise<T> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'X-Requested-With': 'maze-web',
  };
  const effectiveToken = token || getStoredToken();
  if (effectiveToken) {
    headers.Authorization = `Bearer ${effectiveToken}`;
  }
  if (method === 'POST') {
    headers['Content-Type'] = 'application/json';
    headers['Idempotency-Key'] = nextIdempotencyKey(idempotencyPrefix);
  }

  let res: Response;
  try {
    res = await fetch(resolveApiUrl(path), {
      method,
      headers,
      credentials: 'include',
      body: method === 'POST' ? JSON.stringify(body ?? {}) : undefined,
    });
  } catch {
    throw new ApiHttpError(
      0,
      'Unable to reach server — check your internet connection and retry.',
      'NETWORK_ERROR'
    );
  }

  const text = await res.text();
  let parsed: Record<string, unknown> = {};
  try {
    parsed = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    parsed = {};
  }

  if (!res.ok) {
    const errObj =
      parsed.error && typeof parsed.error === 'object'
        ? (parsed.error as { code?: string; message?: string })
        : null;
    const message =
      errObj?.message ||
      (typeof parsed.error === 'string' ? parsed.error : '') ||
      `Request failed (${res.status})`;
    throw new ApiHttpError(
      res.status,
      message,
      errObj?.code || (typeof parsed.code === 'string' ? parsed.code : undefined)
    );
  }

  return parsed as unknown as T;
}

export interface CommerceCustomerRow {
  id: string;
  name: string;
  phone?: string | null;
  credit_limit_minor: number;
  credit_limit_enforced: number;
  payment_terms_days: number;
  status: string;
  commercial_profile: CustomerCommercialProfile | null;
}

export async function listCommercePolicies(token?: string | null) {
  return commerceRequest<{ ok: boolean; policies: CommercePolicyRuleRow[] }>(
    'GET',
    '/api/v2/commerce/policies',
    token
  );
}

export async function getPublishSwitch(token?: string | null) {
  return commerceRequest<{
    ok: boolean;
    effective: PricePublishSettingsRecord | null;
    history: PricePublishSettingsRecord[];
    price_levels: PriceLevelRecord[];
  }>('GET', '/api/v2/commerce/publish-switch', token);
}

export async function updatePublishSwitch(
  token: string | null,
  payload: {
    publish_consumer_prices: boolean;
    published_price_level_id?: string | null;
    publish_promo_prices?: boolean;
    publish_wholesale_tiers?: boolean;
    hide_out_of_stock?: boolean;
    effective_from?: string;
    verification_status?: VerificationStatus;
    notes?: string;
  }
) {
  return commerceRequest<{
    ok: boolean;
    setting: PricePublishSettingsRecord;
    sync_summary: { updated_listings: number; hidden_listings: number };
  }>('POST', '/api/v2/commerce/publish-switch', token, payload, 'pubsw');
}

export async function getConsumerPricesPreview(token?: string | null) {
  return commerceRequest<{
    ok: boolean;
    publish_settings: PricePublishSettingsRecord | null;
    published_level: PriceLevelRecord | null;
    items: Array<{
      sku_id: string;
      sku_code: string;
      name: string;
      category: string;
      base_sell_price_minor: number;
      units_remaining: number;
      visible: boolean;
      regular_price_minor?: number;
      promo_price_minor?: number | null;
      published_price_minor: number;
      wholesale_tiers: Array<{ min_qty: number; unit_price_minor: number }>;
    }>;
  }>('GET', '/api/v2/commerce/consumer-prices', token);
}

export async function listPriceLevels(token?: string | null) {
  return commerceRequest<{ ok: boolean; price_levels: PriceLevelRecord[] }>(
    'GET',
    '/api/v2/commerce/price-levels',
    token
  );
}

export async function upsertPriceLevel(
  token: string | null,
  payload: {
    level_code: string;
    name: string;
    channel: PriceLevelChannel;
    adjustment_bps: number;
    min_order_qty?: number;
    publish_to_consumer?: boolean;
    is_default?: boolean;
    effective_from?: string;
    verification_status?: VerificationStatus;
  }
) {
  return commerceRequest<{ ok: boolean; price_level: PriceLevelRecord }>(
    'POST',
    '/api/v2/commerce/price-levels',
    token,
    payload,
    'plvl'
  );
}

export async function listSkuPrices(token?: string | null, skuId?: string) {
  const qs = skuId ? `?sku_id=${encodeURIComponent(skuId)}` : '';
  return commerceRequest<{ ok: boolean; sku_prices: SkuPriceTierRecord[] }>(
    'GET',
    `/api/v2/commerce/sku-prices${qs}`,
    token
  );
}

export async function upsertSkuPriceTier(
  token: string | null,
  payload: {
    price_level_id: string;
    sku_id: string;
    tier_min_qty: number;
    unit_price_minor: number;
    discount_bps?: number;
    publish_override?: boolean | null;
    effective_from?: string;
  }
) {
  return commerceRequest<{ ok: boolean; sku_price: SkuPriceTierRecord }>(
    'POST',
    '/api/v2/commerce/sku-prices',
    token,
    payload,
    'skup'
  );
}

export async function listCustomerPrices(token?: string | null, customerId?: string) {
  const qs = customerId ? `?customer_id=${encodeURIComponent(customerId)}` : '';
  return commerceRequest<{ ok: boolean; customer_prices: CustomerSpecificPriceRecord[] }>(
    'GET',
    `/api/v2/commerce/customer-prices${qs}`,
    token
  );
}

export async function upsertCustomerPrice(
  token: string | null,
  payload: {
    customer_id: string;
    sku_id?: string | null;
    category?: string | null;
    min_qty?: number;
    unit_price_minor?: number | null;
    discount_bps?: number;
    effective_from?: string;
    notes?: string;
  }
) {
  return commerceRequest<{ ok: boolean; customer_price: CustomerSpecificPriceRecord }>(
    'POST',
    '/api/v2/commerce/customer-prices',
    token,
    payload,
    'cprice'
  );
}

export async function listCommerceCustomers(token?: string | null) {
  return commerceRequest<{ ok: boolean; customers: CommerceCustomerRow[] }>(
    'GET',
    '/api/v2/commerce/customers',
    token
  );
}

export async function updateCustomerCommercialProfile(
  token: string | null,
  customerId: string,
  payload: {
    price_level_id?: string | null;
    territory_id?: string | null;
    rep_id?: string | null;
    credit_limit_minor: number;
    payment_terms_days: number;
    credit_hold?: boolean;
    tier_discount_bps?: number;
    notes?: string;
  }
) {
  return commerceRequest<{ ok: boolean; profile: CustomerCommercialProfile }>(
    'POST',
    `/api/v2/commerce/customers/${encodeURIComponent(customerId)}/commercial-profile`,
    token,
    payload,
    'cprof'
  );
}

export async function quoteCommercePrice(
  token: string | null,
  payload: {
    customer_id?: string | null;
    price_level_id?: string | null;
    coupon_code?: string | null;
    as_of_date?: string;
    lines: CommerceOrderLineInput[];
  }
) {
  return commerceRequest<{
    ok: boolean;
    price_level: PriceLevelRecord | null;
    quote: CommerceQuoteSummary;
  }>('POST', '/api/v2/commerce/quote-price', token, payload, 'quote');
}

export async function listPromotions(token?: string | null) {
  return commerceRequest<{ ok: boolean; promotions: PromotionRecord[] }>(
    'GET',
    '/api/v2/commerce/promotions',
    token
  );
}

export async function upsertPromotion(
  token: string | null,
  payload: {
    promo_code: string;
    name: string;
    promo_type: PromotionType;
    scope_type: PromotionScopeType;
    scope_ref?: string | null;
    discount_bps?: number;
    discount_minor?: number;
    buy_qty?: number;
    get_qty?: number;
    min_qty?: number;
    min_spend_minor?: number;
    max_discount_minor?: number | null;
    stackable?: boolean;
    start_date: string;
    end_date: string;
  }
) {
  return commerceRequest<{ ok: boolean; promotion: PromotionRecord }>(
    'POST',
    '/api/v2/commerce/promotions',
    token,
    payload,
    'promo'
  );
}

export async function togglePromotion(
  token: string | null,
  id: string,
  active: boolean
) {
  return commerceRequest<{ ok: boolean; id: string; active: number }>(
    'POST',
    '/api/v2/commerce/promotions/toggle',
    token,
    { id, active },
    'promotgl'
  );
}

export async function listCoupons(token?: string | null) {
  return commerceRequest<{ ok: boolean; coupons: CouponRecord[] }>(
    'GET',
    '/api/v2/commerce/coupons',
    token
  );
}

export async function upsertCoupon(
  token: string | null,
  payload: {
    coupon_code: string;
    name: string;
    discount_type: CouponDiscountType;
    discount_bps?: number;
    discount_minor?: number;
    min_order_minor?: number;
    max_discount_minor?: number | null;
    max_uses?: number | null;
    per_customer_limit?: number;
    start_date: string;
    end_date: string;
  }
) {
  return commerceRequest<{ ok: boolean; coupon: CouponRecord }>(
    'POST',
    '/api/v2/commerce/coupons',
    token,
    payload,
    'cpn'
  );
}

export async function listCommerceOrders(token?: string | null) {
  return commerceRequest<{ ok: boolean; orders: CommerceOrderRecord[] }>(
    'GET',
    '/api/v2/commerce/orders',
    token
  );
}

export async function createCommerceOrder(
  token: string | null,
  payload: {
    channel: CommerceOrderChannel;
    order_date?: string;
    customer_id?: string | null;
    customer_name?: string | null;
    price_level_id?: string | null;
    territory_id?: string | null;
    rep_id?: string | null;
    coupon_code?: string | null;
    payment_method: string;
    loyalty_redeem_points?: number;
    gift_card_code?: string | null;
    gift_card_applied_minor?: number;
    layaway_id?: string | null;
    layaway_applied_minor?: number;
    immediate_fulfillment?: boolean;
    notes?: string;
    lines: Array<{ sku_id: string; qty: number; manual_unit_price_minor?: number }>;
  }
) {
  return commerceRequest<{ ok: boolean; order: CommerceOrderRecord }>(
    'POST',
    '/api/v2/commerce/orders',
    token,
    payload,
    'cord'
  );
}

export async function fulfillCommerceOrder(
  token: string | null,
  orderId: string,
  mode: 'CREATE_PICK_LIST' | 'COUNTER_HANDOVER'
) {
  return commerceRequest<{
    ok: boolean;
    order_id: string;
    fulfillment_status: string;
    pick_list_id: string | null;
  }>(
    'POST',
    `/api/v2/commerce/orders/${encodeURIComponent(orderId)}/fulfill`,
    token,
    { mode },
    'ful'
  );
}

export async function listReturnReasonCodes(token?: string | null) {
  return commerceRequest<{ ok: boolean; reason_codes: ReturnReasonCodeRecord[] }>(
    'GET',
    '/api/v2/commerce/return-reasons',
    token
  );
}

export async function listCommerceReturns(token?: string | null) {
  return commerceRequest<{ ok: boolean; returns: CommerceReturnExchangeRecord[] }>(
    'GET',
    '/api/v2/commerce/returns',
    token
  );
}

export async function createCommerceReturnOrExchange(
  token: string | null,
  payload: {
    return_kind: 'RETURN' | 'EXCHANGE';
    return_date?: string;
    original_order_id?: string | null;
    customer_id?: string | null;
    reason_code: string;
    refund_method: string;
    notes?: string;
    return_lines: Array<{ sku_id: string; qty: number; unit_price_minor?: number; restock?: boolean }>;
    exchange_lines?: Array<{ sku_id: string; qty: number; unit_price_minor?: number }>;
  }
) {
  return commerceRequest<{ ok: boolean; return_record: CommerceReturnExchangeRecord }>(
    'POST',
    '/api/v2/commerce/returns',
    token,
    payload,
    'cret'
  );
}

export async function listTerritories(token?: string | null) {
  return commerceRequest<{ ok: boolean; territories: SalesTerritoryRecord[] }>(
    'GET',
    '/api/v2/commerce/territories',
    token
  );
}

export async function upsertTerritory(
  token: string | null,
  payload: { territory_code: string; name: string; county?: string; region?: string }
) {
  return commerceRequest<{ ok: boolean; territory: SalesTerritoryRecord }>(
    'POST',
    '/api/v2/commerce/territories',
    token,
    payload,
    'terr'
  );
}

export async function listSalesReps(token?: string | null) {
  return commerceRequest<{ ok: boolean; reps: SalesRepRecord[] }>(
    'GET',
    '/api/v2/commerce/reps',
    token
  );
}

export async function upsertSalesRep(
  token: string | null,
  payload: {
    rep_code: string;
    full_name: string;
    phone?: string;
    territory_id?: string | null;
    default_price_level_id?: string | null;
  }
) {
  return commerceRequest<{ ok: boolean; rep: SalesRepRecord }>(
    'POST',
    '/api/v2/commerce/reps',
    token,
    payload,
    'rep'
  );
}

export async function listCommissionRules(token?: string | null) {
  return commerceRequest<{ ok: boolean; rules: CommissionRuleRecord[] }>(
    'GET',
    '/api/v2/commerce/commission-rules',
    token
  );
}

export async function upsertCommissionRule(
  token: string | null,
  payload: {
    rule_name: string;
    rep_id?: string | null;
    territory_id?: string | null;
    rate_bps: number;
    basis: CommissionBasis;
    min_margin_bps?: number;
    effective_from?: string;
  }
) {
  return commerceRequest<{ ok: boolean; rule: CommissionRuleRecord }>(
    'POST',
    '/api/v2/commerce/commission-rules',
    token,
    payload,
    'crule'
  );
}

export async function listCommissions(token?: string | null) {
  return commerceRequest<{ ok: boolean; commissions: CommissionEntryRecord[] }>(
    'GET',
    '/api/v2/commerce/commissions',
    token
  );
}

export async function payCommissionEntry(
  token: string | null,
  commissionId: string,
  payload: { payment_method: string; payment_reference?: string; paid_date?: string }
) {
  return commerceRequest<{ ok: boolean; commission_id: string; status: string; payout_journal_id: string }>(
    'POST',
    `/api/v2/commerce/commissions/${encodeURIComponent(commissionId)}/pay`,
    token,
    payload,
    'cpay'
  );
}

export async function listVanRoutes(token?: string | null) {
  return commerceRequest<{ ok: boolean; routes: VanRouteRecord[] }>(
    'GET',
    '/api/v2/commerce/van-routes',
    token
  );
}

export async function upsertVanRoute(
  token: string | null,
  payload: {
    route_code: string;
    name: string;
    vehicle_plate?: string;
    territory_id?: string | null;
    rep_id?: string | null;
  }
) {
  return commerceRequest<{ ok: boolean; route: VanRouteRecord }>(
    'POST',
    '/api/v2/commerce/van-routes',
    token,
    payload,
    'vroute'
  );
}

export async function listVanLoads(token?: string | null) {
  return commerceRequest<{ ok: boolean; loads: VanLoadRecord[]; van_sales: VanSaleRecord[] }>(
    'GET',
    '/api/v2/commerce/van-loads',
    token
  );
}

export async function createVanLoad(
  token: string | null,
  payload: {
    route_id: string;
    rep_id: string;
    load_date?: string;
    lines: Array<{ sku_id: string; qty: number; unit_price_minor?: number }>;
  }
) {
  return commerceRequest<{ ok: boolean; load: VanLoadRecord }>(
    'POST',
    '/api/v2/commerce/van-loads',
    token,
    payload,
    'vload'
  );
}

export async function recordVanSale(
  token: string | null,
  loadId: string,
  payload: {
    customer_id?: string | null;
    customer_name?: string | null;
    payment_method: string;
    sale_date?: string;
    lines: Array<{ sku_id: string; qty: number }>;
  }
) {
  return commerceRequest<{ ok: boolean; sale: VanSaleRecord }>(
    'POST',
    `/api/v2/commerce/van-loads/${encodeURIComponent(loadId)}/sell`,
    token,
    payload,
    'vsale'
  );
}

export async function returnVanStock(
  token: string | null,
  loadId: string,
  payload: {
    return_date?: string;
    lines: Array<{ sku_id: string; returned_qty: number; damaged_qty?: number }>;
  }
) {
  return commerceRequest<{ ok: boolean; load_id: string; status: string }>(
    'POST',
    `/api/v2/commerce/van-loads/${encodeURIComponent(loadId)}/return`,
    token,
    payload,
    'vret'
  );
}

export async function reconcileVanLoad(
  token: string | null,
  loadId: string,
  payload: { cash_remitted_minor: number; reconcile_date?: string }
) {
  return commerceRequest<{
    ok: boolean;
    load_id: string;
    status: string;
    cash_variance_minor: number;
    stock_variance_minor: number;
  }>(
    'POST',
    `/api/v2/commerce/van-loads/${encodeURIComponent(loadId)}/reconcile`,
    token,
    payload,
    'vrec'
  );
}

export async function getGrossMarginReport(token?: string | null) {
  return commerceRequest<{
    ok: boolean;
    rows: GrossMarginSkuRow[];
    summary: {
      sku_count: number;
      units_sold: number;
      gross_revenue_minor: number;
      discounts_minor: number;
      returns_minor: number;
      net_sales_minor: number;
      cogs_minor: number;
      gross_profit_minor: number;
      margin_bps: number;
    };
  }>('GET', '/api/v2/commerce/reports/gross-margin', token);
}

export async function getCategoryProfitabilityReport(token?: string | null) {
  return commerceRequest<{ ok: boolean; categories: CategoryProfitabilityRow[] }>(
    'GET',
    '/api/v2/commerce/reports/category-profitability',
    token
  );
}

export async function getBasketAnalysisReport(token?: string | null) {
  return commerceRequest<{ ok: boolean; report: BasketAnalysisReport }>(
    'GET',
    '/api/v2/commerce/reports/basket-analysis',
    token
  );
}
