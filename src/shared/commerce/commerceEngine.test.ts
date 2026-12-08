import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildCommerceReturnExchangeJournalInput,
  buildCommerceSaleJournalInput,
  buildCommissionAccrualJournalInput,
  buildCommissionPayoutJournalInput,
  buildVanLoadJournalInput,
  buildVanReconcileJournalInput,
  buildVanReturnJournalInput,
  buildVanSaleJournalInput,
  COMMERCE_ACCOUNTS,
} from './accountingEngine.ts';
import {
  evaluateCouponEligibility,
  priceCommerceOrderLines,
  resolveConsumerPublishedSkuPrice,
  resolveEffectiveCommissionRule,
  resolveEffectivePriceLevel,
  resolveEffectiveReturnReason,
} from './pricingEngine.ts';
import {
  computeBasketAnalysisReport,
  computeCategoryProfitabilityReport,
  computeGrossMarginReport,
} from './reportsEngine.ts';
import type {
  CommissionRuleRecord,
  CouponRecord,
  CustomerCommercialProfile,
  CustomerSpecificPriceRecord,
  PriceLevelRecord,
  PricePublishSettingsRecord,
  PromotionRecord,
  ReturnReasonCodeRecord,
  SkuPriceTierRecord,
} from './types.ts';

const BIZ = 'biz_unit_1';

function assertMinorBalanced(journal: { lines: Array<{ debit_minor?: number; credit_minor?: number }> }) {
  const dr = journal.lines.reduce((s, l) => s + Math.trunc(Number(l.debit_minor || 0)), 0);
  const cr = journal.lines.reduce((s, l) => s + Math.trunc(Number(l.credit_minor || 0)), 0);
  assert.ok(dr > 0);
  assert.equal(dr, cr, `Journal unbalanced: dr=${dr} cr=${cr}`);
}

test('Commerce Pricing: level precedence, SKU tiers, customer-specific price, date-bounded promos & coupons', () => {
  const retailLevel: PriceLevelRecord = {
    id: 'lvl_retail',
    business_id: BIZ,
    branch_id: 'main',
    level_code: 'RETAIL',
    name: 'Retail Price',
    channel: 'RETAIL',
    adjustment_bps: 0,
    min_order_qty: 1,
    publish_to_consumer: 1,
    is_default: 1,
    effective_from: '2025-01-01',
    verification_status: 'VERIFIED',
    active: 1,
  };
  const wholesaleLevel: PriceLevelRecord = {
    id: 'lvl_whole',
    business_id: BIZ,
    branch_id: 'main',
    level_code: 'WHOLESALE',
    name: 'Wholesale',
    channel: 'WHOLESALE',
    adjustment_bps: -1500, // -15%
    min_order_qty: 5,
    publish_to_consumer: 0,
    is_default: 0,
    effective_from: '2025-01-01',
    verification_status: 'VERIFIED',
    active: 1,
  };

  const skuTiers: SkuPriceTierRecord[] = [
    {
      id: 't_10',
      business_id: BIZ,
      branch_id: 'main',
      price_level_id: 'lvl_whole',
      sku_id: 'sku_sugar',
      tier_min_qty: 10,
      unit_price_minor: 14000, // 140 KES instead of 200 KES
      discount_bps: 0,
      effective_from: '2025-01-01',
      active: 1,
    },
  ];

  const customerPrices: CustomerSpecificPriceRecord[] = [
    {
      id: 'cp_flour',
      business_id: BIZ,
      branch_id: 'main',
      customer_id: 'cust_vip',
      sku_id: 'sku_flour',
      min_qty: 1,
      unit_price_minor: 18000,
      discount_bps: 0,
      effective_from: '2025-01-01',
      active: 1,
    },
  ];

  const promos: PromotionRecord[] = [
    {
      id: 'promo_active',
      business_id: BIZ,
      branch_id: 'main',
      promo_code: 'MARCH10',
      name: '10% Off Sugar',
      promo_type: 'PCT_BPS',
      scope_type: 'SKU',
      scope_ref: 'sku_sugar',
      discount_bps: 1000,
      discount_minor: 0,
      buy_qty: 0,
      get_qty: 0,
      min_qty: 1,
      min_spend_minor: 0,
      stackable: 1,
      priority: 1,
      start_date: '2026-03-01',
      end_date: '2026-03-31',
      active: 1,
      verification_status: 'VERIFIED',
    },
    {
      id: 'promo_expired',
      business_id: BIZ,
      branch_id: 'main',
      promo_code: 'OLD50',
      name: 'Expired Promo',
      promo_type: 'PCT_BPS',
      scope_type: 'ALL',
      discount_bps: 5000,
      discount_minor: 0,
      buy_qty: 0,
      get_qty: 0,
      min_qty: 1,
      min_spend_minor: 0,
      stackable: 1,
      priority: 1,
      start_date: '2025-01-01',
      end_date: '2025-12-31',
      active: 1,
      verification_status: 'VERIFIED',
    },
  ];

  const coupon: CouponRecord = {
    id: 'cpn_5',
    business_id: BIZ,
    branch_id: 'main',
    coupon_code: 'SAVE500',
    name: 'KES 500 Off',
    discount_type: 'FIXED_MINOR',
    discount_bps: 0,
    discount_minor: 50000,
    min_order_minor: 100000,
    max_uses: 100,
    per_customer_limit: 1,
    uses_count: 2,
    start_date: '2026-03-01',
    end_date: '2026-03-31',
    active: 1,
  };

  const customerProfile: CustomerCommercialProfile = {
    business_id: BIZ,
    customer_id: 'cust_vip',
    price_level_id: 'lvl_whole',
    credit_limit_minor: 5000000,
    payment_terms_days: 30,
    credit_hold: 0,
    tier_discount_bps: 0,
  };

  const effLevel = resolveEffectivePriceLevel([retailLevel, wholesaleLevel], {
    business_id: BIZ,
    price_level_id: customerProfile.price_level_id,
    as_of_date: '2026-03-15',
  });
  assert.equal(effLevel?.id, 'lvl_whole');

  const quote = priceCommerceOrderLines({
    business_id: BIZ,
    as_of_date: '2026-03-15',
    price_level: effLevel,
    sku_tiers: skuTiers,
    customer_profile: customerProfile,
    customer_prices: customerPrices,
    promotions: promos,
    coupon,
    customer_coupon_redemptions: 0,
    max_line_discount_bps: 4500,
    promo_stack_allowed: true,
    lines: [
      {
        sku_id: 'sku_sugar',
        sku_name: 'Sugar 2kg',
        category: 'Pantry',
        qty: 10,
        base_sell_price_minor: 20000, // 200 KES * 10 = 2000 KES (200,000 minor)
        unit_cost_minor: 11000,
        tax_ty_cd: 'B',
      },
      {
        sku_id: 'sku_flour',
        sku_name: 'Maize Flour 2kg',
        category: 'Pantry',
        qty: 2,
        base_sell_price_minor: 22000,
        unit_cost_minor: 14000,
        tax_ty_cd: 'A', // exempt
      },
    ],
  });

  // Sugar: SKU_TIER -> 14000 * 10 = 140000 minor (tier discount 60000).
  // Promo MARCH10 = 10% of 140000 = 14000 (total line disc 74000 <= 45% of 200000 = 90000).
  // Flour: CUSTOMER_SKU -> 18000 * 2 = 36000 minor (tier discount 8000).
  // Pre-coupon total = (140000 - 14000) + 36000 = 162000. Coupon = 50000.
  assert.equal(quote.lines[0].pricing_source, 'SKU_TIER');
  assert.equal(quote.lines[1].pricing_source, 'CUSTOMER_SKU');
  assert.equal(quote.tier_discount_minor, 68000);
  assert.equal(quote.promo_discount_minor, 14000);
  assert.equal(quote.coupon_valid, true);
  assert.equal(quote.coupon_discount_minor, 50000);
  assert.equal(quote.total_minor, 112000);

  // Coupon rejected when out of date window or customer redemption limit reached
  const expiredCoupon = evaluateCouponEligibility(coupon, {
    order_subtotal_minor: 200000,
    as_of_date: '2026-04-05',
    customer_redemptions_count: 0,
  });
  assert.equal(expiredCoupon.valid, false);
  const limitCoupon = evaluateCouponEligibility(coupon, {
    order_subtotal_minor: 200000,
    as_of_date: '2026-03-15',
    customer_redemptions_count: 1,
  });
  assert.equal(limitCoupon.valid, false);
});

test('Consumer Price-Publishing Switch controls consumer visibility, published level, promo & wholesale tiers', () => {
  const levelWholesale: PriceLevelRecord = {
    id: 'lvl_wh',
    business_id: BIZ,
    branch_id: 'main',
    level_code: 'WHOLESALE',
    name: 'Wholesale',
    channel: 'WHOLESALE',
    adjustment_bps: -1000,
    min_order_qty: 1,
    publish_to_consumer: 1,
    is_default: 0,
    effective_from: '2025-01-01',
    verification_status: 'VERIFIED',
    active: 1,
  };
  const tiers: SkuPriceTierRecord[] = [
    {
      id: 't1',
      business_id: BIZ,
      branch_id: 'main',
      price_level_id: 'lvl_wh',
      sku_id: 'sku_1',
      tier_min_qty: 1,
      unit_price_minor: 9000,
      discount_bps: 0,
      effective_from: '2025-01-01',
      active: 1,
    },
    {
      id: 't10',
      business_id: BIZ,
      branch_id: 'main',
      price_level_id: 'lvl_wh',
      sku_id: 'sku_1',
      tier_min_qty: 10,
      unit_price_minor: 8000,
      discount_bps: 0,
      effective_from: '2025-01-01',
      active: 1,
    },
  ];

  // Switch OFF -> hidden
  const switchOff: PricePublishSettingsRecord = {
    id: 'sw1',
    business_id: BIZ,
    branch_id: 'main',
    publish_consumer_prices: 0,
    published_price_level_id: 'lvl_wh',
    publish_promo_prices: 1,
    publish_wholesale_tiers: 1,
    hide_out_of_stock: 1,
    effective_from: '2026-01-01',
    verification_status: 'VERIFIED',
  };
  const hiddenRes = resolveConsumerPublishedSkuPrice({
    business_id: BIZ,
    base_sell_price_minor: 10000,
    units_remaining: 20,
    publish_settings: switchOff,
    published_level: levelWholesale,
    sku_tiers: tiers,
    as_of_date: '2026-03-15',
  });
  assert.equal(hiddenRes.visible, false);

  // Switch ON with wholesale tiers & promo off
  const switchOn: PricePublishSettingsRecord = {
    ...switchOff,
    publish_consumer_prices: 1,
    publish_promo_prices: 0,
    publish_wholesale_tiers: 1,
  };
  const visibleRes = resolveConsumerPublishedSkuPrice({
    business_id: BIZ,
    base_sell_price_minor: 10000,
    promo_price_minor: 8500,
    units_remaining: 20,
    publish_settings: switchOn,
    published_level: levelWholesale,
    sku_tiers: tiers,
    as_of_date: '2026-03-15',
  });
  assert.equal(visibleRes.visible, true);
  assert.equal(visibleRes.published_price_minor, 9000);
  assert.equal(visibleRes.wholesale_tiers.length, 2);
});

test('Accounting Engine: all commerce, return/exchange, commission & van journals balance strictly in minor units', () => {
  const saleJ = buildCommerceSaleJournalInput({
    business_id: BIZ,
    branch_id: 'main',
    order_id: 'ord_1',
    order_no: 'ORD-1',
    order_date: '2026-03-15',
    payment_method: 'mpesa',
    taxable_minor: 100000,
    tax_minor: 16000,
    total_minor: 116000,
    promo_and_coupon_minor: 11600,
    loyalty_redeem_minor: 5000,
    gift_card_applied_minor: 10000,
    layaway_applied_minor: 20000,
    cash_settled_minor: 81000,
    cogs_minor: 65000,
  });
  assertMinorBalanced(saleJ);
  assert.ok(saleJ.lines.some((l) => l.account_code === COMMERCE_ACCOUNTS.PROMO_DISCOUNT_CONTRA));

  const exchJ = buildCommerceReturnExchangeJournalInput({
    business_id: BIZ,
    branch_id: 'main',
    return_id: 'ret_1',
    return_no: 'EXC-1',
    return_kind: 'EXCHANGE',
    return_date: '2026-03-15',
    refund_method: 'cash',
    reason_code: 'DAMAGED',
    shrinkage_account_code: COMMERCE_ACCOUNTS.SHRINKAGE,
    return_subtotal_minor: 50000,
    return_tax_minor: 8000,
    return_total_minor: 58000,
    restock_cost_minor: 0,
    shrinkage_cost_minor: 32000,
    exchange_subtotal_minor: 75000,
    exchange_tax_minor: 12000,
    exchange_total_minor: 87000,
    exchange_cogs_minor: 45000,
  });
  assertMinorBalanced(exchJ);
  assert.ok(exchJ.lines.some((l) => l.account_code === COMMERCE_ACCOUNTS.CASH && l.debit_minor === 29000));

  const commAccrual = buildCommissionAccrualJournalInput({
    business_id: BIZ,
    branch_id: 'main',
    commission_id: 'comm_1',
    rep_name: 'Jane Doe',
    entry_date: '2026-03-15',
    commission_minor: 3500,
    source_ref: 'ORD-1',
  });
  assertMinorBalanced(commAccrual);

  const commPay = buildCommissionPayoutJournalInput({
    business_id: BIZ,
    branch_id: 'main',
    commission_id: 'comm_1',
    rep_name: 'Jane Doe',
    paid_date: '2026-03-20',
    payment_method: 'mpesa',
    commission_minor: 3500,
  });
  assertMinorBalanced(commPay);

  const vLoad = buildVanLoadJournalInput({
    business_id: BIZ,
    branch_id: 'main',
    load_id: 'vl_1',
    load_no: 'VL-1',
    load_date: '2026-03-15',
    loaded_cost_minor: 500000,
  });
  assertMinorBalanced(vLoad);

  const vSale = buildVanSaleJournalInput({
    business_id: BIZ,
    branch_id: 'main',
    sale_id: 'vs_1',
    sale_no: 'VS-1',
    load_no: 'VL-1',
    sale_date: '2026-03-15',
    payment_method: 'cash',
    taxable_minor: 300000,
    tax_minor: 48000,
    total_minor: 348000,
    cogs_minor: 200000,
  });
  assertMinorBalanced(vSale);

  const vRet = buildVanReturnJournalInput({
    business_id: BIZ,
    branch_id: 'main',
    load_id: 'vl_1',
    load_no: 'VL-1',
    return_date: '2026-03-15',
    good_return_cost_minor: 250000,
    damaged_cost_minor: 25000,
  });
  assertMinorBalanced(vRet);

  const vRec = buildVanReconcileJournalInput({
    business_id: BIZ,
    branch_id: 'main',
    load_id: 'vl_1',
    load_no: 'VL-1',
    reconcile_date: '2026-03-15',
    cash_variance_minor: -2000,
    stock_variance_cost_minor: 25000,
  });
  assert.ok(vRec);
  assertMinorBalanced(vRec);
});

test('Return Reasons, Commission Rule Specificity & Analytics Reports (Gross Margin, Category, Basket Lift)', () => {
  const reasons: ReturnReasonCodeRecord[] = [
    {
      id: 'r1',
      business_id: BIZ,
      reason_code: 'DAMAGED',
      label: 'Damaged',
      restock_allowed: 0,
      requires_inspection: 1,
      shrinkage_account_code: '5105',
      kra_rfd_rsn_cd: '05',
      effective_from: '2025-01-01',
      verification_status: 'VERIFIED',
      active: 1,
    },
  ];
  const r = resolveEffectiveReturnReason(reasons, {
    business_id: BIZ,
    reason_code: 'damaged',
    as_of_date: '2026-03-15',
  });
  assert.equal(r?.restock_allowed, 0);

  const rules: CommissionRuleRecord[] = [
    {
      id: 'cr_def',
      business_id: BIZ,
      branch_id: 'main',
      rule_name: 'Default',
      rate_bps: 200,
      basis: 'NET_SALES',
      min_margin_bps: 0,
      effective_from: '2025-01-01',
      verification_status: 'VERIFIED',
      active: 1,
    },
    {
      id: 'cr_rep',
      business_id: BIZ,
      branch_id: 'main',
      rule_name: 'Specific Rep',
      rep_id: 'rep_1',
      rate_bps: 500,
      basis: 'GROSS_MARGIN',
      min_margin_bps: 1000,
      effective_from: '2026-01-01',
      verification_status: 'VERIFIED',
      active: 1,
    },
  ];
  const picked = resolveEffectiveCommissionRule(rules, {
    business_id: BIZ,
    rep_id: 'rep_1',
    as_of_date: '2026-03-15',
  });
  assert.equal(picked?.id, 'cr_rep');
  assert.equal(picked?.rate_bps, 500);

  const skuInputs = [
    {
      sku_id: 'sku_bread',
      sku_name: 'Bread',
      category: 'Bakery',
      units_sold: 100,
      gross_revenue_minor: 650000,
      discounts_minor: 50000,
      returns_minor: 20000,
      tax_minor: 0,
      cogs_minor: 400000,
      return_cogs_minor: 10000,
      commissions_minor: 10000,
    },
    {
      sku_id: 'sku_milk',
      sku_name: 'Milk',
      category: 'Dairy',
      units_sold: 80,
      gross_revenue_minor: 500000,
      discounts_minor: 0,
      returns_minor: 0,
      tax_minor: 0,
      cogs_minor: 350000,
      return_cogs_minor: 0,
      commissions_minor: 8000,
    },
  ];

  const gm = computeGrossMarginReport(skuInputs);
  assert.equal(gm.summary.sku_count, 2);
  // Bakery net = 580000, cogs = 390000, profit = 190000
  // Dairy net = 500000, cogs = 350000, profit = 150000
  assert.equal(gm.summary.gross_profit_minor, 340000);

  const cats = computeCategoryProfitabilityReport(skuInputs);
  assert.equal(cats.length, 2);
  assert.equal(cats[0].category, 'Bakery');
  assert.equal(cats[0].net_contribution_minor, 180000);

  const basket = computeBasketAnalysisReport([
    { order_id: 'o1', order_total_minor: 15000, sku_id: 'sku_bread', sku_name: 'Bread', qty: 1 },
    { order_id: 'o1', order_total_minor: 15000, sku_id: 'sku_milk', sku_name: 'Milk', qty: 1 },
    { order_id: 'o2', order_total_minor: 15000, sku_id: 'sku_bread', sku_name: 'Bread', qty: 2 },
    { order_id: 'o2', order_total_minor: 15000, sku_id: 'sku_milk', sku_name: 'Milk', qty: 1 },
    { order_id: 'o3', order_total_minor: 6000, sku_id: 'sku_bread', sku_name: 'Bread', qty: 1 },
  ]);
  assert.equal(basket.order_count, 3);
  assert.equal(basket.top_pairs.length, 1);
  assert.equal(basket.top_pairs[0].co_occurrence_count, 2);
  assert.equal(basket.top_pairs[0].confidence_b_to_a_bps, 10000);
});
