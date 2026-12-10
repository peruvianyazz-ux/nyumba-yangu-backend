import { computeLineTaxMinor } from '../migration/normalizeVendorState.ts';
import type { KraTaxTypeCode } from '../types.ts';
import type {
  CommerceOrderLineInput,
  CommercePolicyRuleKey,
  CommercePolicyRuleRow,
  CommerceQuoteSummary,
  CommissionRuleRecord,
  CouponRecord,
  CustomerCommercialProfile,
  CustomerSpecificPriceRecord,
  PriceLevelRecord,
  PricePublishSettingsRecord,
  PricedLineOutput,
  PromotionRecord,
  ReturnReasonCodeRecord,
  SkuPriceTierRecord,
} from './types.ts';

export class CommerceDomainError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, message: string, status = 400) {
    super(message);
    this.name = 'CommerceDomainError';
    this.code = code;
    this.status = status;
  }
}

export function asIntMinor(val: unknown): number {
  const n = Number(val ?? 0);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n);
}

export function isEffectiveOnDate(
  effectiveFrom: string | null | undefined,
  effectiveTo: string | null | undefined,
  asOfDate: string
): boolean {
  const d = String(asOfDate || '').slice(0, 10);
  const from = String(effectiveFrom || '1900-01-01').slice(0, 10);
  const to = effectiveTo ? String(effectiveTo).slice(0, 10) : null;
  if (d < from) return false;
  if (to && d > to) return false;
  return true;
}

export function resolveEffectiveCommercePolicy(
  rules: readonly CommercePolicyRuleRow[],
  opts: {
    business_id: string;
    branch_id?: string;
    rule_key: CommercePolicyRuleKey;
    as_of_date: string;
  }
): CommercePolicyRuleRow | null {
  const branch = opts.branch_id || 'main';
  const candidates = rules.filter(
    (r) =>
      r.business_id === opts.business_id &&
      Number(r.active ?? 1) === 1 &&
      r.rule_key === opts.rule_key &&
      (r.branch_id === branch || r.branch_id === '*') &&
      isEffectiveOnDate(r.effective_from, r.effective_to, opts.as_of_date)
  );
  if (candidates.length === 0) return null;
  candidates.sort((a, b) => {
    const branchPref = (a.branch_id === branch ? 0 : 1) - (b.branch_id === branch ? 0 : 1);
    if (branchPref !== 0) return branchPref;
    return String(b.effective_from).localeCompare(String(a.effective_from));
  });
  return candidates[0];
}

export function resolveEffectivePublishSettings(
  settings: readonly PricePublishSettingsRecord[],
  opts: { business_id: string; branch_id?: string; as_of_date: string }
): PricePublishSettingsRecord | null {
  const branch = opts.branch_id || 'main';
  const candidates = settings.filter(
    (s) =>
      s.business_id === opts.business_id &&
      (s.branch_id === branch || s.branch_id === 'main' || s.branch_id === '*') &&
      isEffectiveOnDate(s.effective_from, s.effective_to, opts.as_of_date)
  );
  if (candidates.length === 0) return null;
  candidates.sort((a, b) => {
    const bp = (a.branch_id === branch ? 0 : 1) - (b.branch_id === branch ? 0 : 1);
    if (bp !== 0) return bp;
    const ef = String(b.effective_from).localeCompare(String(a.effective_from));
    if (ef !== 0) return ef;
    return String(b.updated_at || b.created_at || '').localeCompare(
      String(a.updated_at || a.created_at || '')
    );
  });
  return candidates[0];
}

export function resolveEffectivePriceLevel(
  levels: readonly PriceLevelRecord[],
  opts: {
    business_id: string;
    price_level_id?: string | null;
    as_of_date: string;
  }
): PriceLevelRecord | null {
  const active = levels.filter(
    (l) =>
      l.business_id === opts.business_id &&
      Number(l.active ?? 1) === 1 &&
      isEffectiveOnDate(l.effective_from, l.effective_to, opts.as_of_date)
  );
  if (opts.price_level_id) {
    const exact = active.find((l) => l.id === opts.price_level_id || l.level_code === opts.price_level_id);
    if (exact) return exact;
  }
  return active.find((l) => Number(l.is_default || 0) === 1) || active[0] || null;
}

export function resolveEffectiveReturnReason(
  reasons: readonly ReturnReasonCodeRecord[],
  opts: {
    business_id: string;
    reason_code: string;
    as_of_date: string;
  }
): ReturnReasonCodeRecord | null {
  const code = String(opts.reason_code || '').trim().toUpperCase();
  const candidates = reasons.filter(
    (r) =>
      r.business_id === opts.business_id &&
      Number(r.active ?? 1) === 1 &&
      String(r.reason_code).toUpperCase() === code &&
      isEffectiveOnDate(r.effective_from, r.effective_to, opts.as_of_date)
  );
  if (candidates.length === 0) return null;
  candidates.sort((a, b) => String(b.effective_from).localeCompare(String(a.effective_from)));
  return candidates[0];
}

export function resolveEffectiveCommissionRule(
  rules: readonly CommissionRuleRecord[],
  opts: {
    business_id: string;
    rep_id?: string | null;
    territory_id?: string | null;
    price_level_id?: string | null;
    category?: string | null;
    as_of_date: string;
  }
): CommissionRuleRecord | null {
  const candidates = rules.filter((r) => {
    if (r.business_id !== opts.business_id || Number(r.active ?? 1) !== 1) return false;
    if (!isEffectiveOnDate(r.effective_from, r.effective_to, opts.as_of_date)) return false;
    if (r.rep_id && r.rep_id !== opts.rep_id) return false;
    if (r.territory_id && r.territory_id !== opts.territory_id) return false;
    if (r.price_level_id && r.price_level_id !== opts.price_level_id) return false;
    if (r.category && opts.category && r.category.toLowerCase() !== opts.category.toLowerCase()) return false;
    if (r.category && !opts.category) return false;
    return true;
  });
  if (candidates.length === 0) return null;
  const specificity = (r: CommissionRuleRecord): number =>
    (r.rep_id ? 8 : 0) + (r.territory_id ? 4 : 0) + (r.price_level_id ? 2 : 0) + (r.category ? 1 : 0);
  candidates.sort((a, b) => {
    const diff = specificity(b) - specificity(a);
    if (diff !== 0) return diff;
    return String(b.effective_from).localeCompare(String(a.effective_from));
  });
  return candidates[0];
}

export function evaluateCouponEligibility(
  coupon: CouponRecord | null | undefined,
  opts: {
    order_subtotal_minor: number;
    as_of_date: string;
    customer_redemptions_count: number;
  }
): { valid: boolean; discount_minor: number; reason?: string } {
  if (!coupon) {
    return { valid: false, discount_minor: 0, reason: 'Coupon code not found.' };
  }
  if (Number(coupon.active ?? 1) !== 1) {
    return { valid: false, discount_minor: 0, reason: 'Coupon is inactive.' };
  }
  if (!isEffectiveOnDate(coupon.start_date, coupon.end_date, opts.as_of_date)) {
    return {
      valid: false,
      discount_minor: 0,
      reason: `Coupon valid from ${coupon.start_date} to ${coupon.end_date}.`,
    };
  }
  if (coupon.max_uses !== null && coupon.max_uses !== undefined && coupon.uses_count >= coupon.max_uses) {
    return { valid: false, discount_minor: 0, reason: 'Coupon redemption limit reached.' };
  }
  if (opts.customer_redemptions_count >= Math.max(1, Number(coupon.per_customer_limit || 1))) {
    return { valid: false, discount_minor: 0, reason: 'Customer coupon limit reached.' };
  }
  if (opts.order_subtotal_minor < Math.max(0, Number(coupon.min_order_minor || 0))) {
    return {
      valid: false,
      discount_minor: 0,
      reason: `Minimum order value not met for coupon ${coupon.coupon_code}.`,
    };
  }
  let rawDiscount =
    coupon.discount_type === 'FIXED_MINOR'
      ? Math.max(0, asIntMinor(coupon.discount_minor))
      : Math.round((opts.order_subtotal_minor * Math.max(0, Number(coupon.discount_bps || 0))) / 10000);
  if (coupon.max_discount_minor !== null && coupon.max_discount_minor !== undefined) {
    rawDiscount = Math.min(rawDiscount, Math.max(0, asIntMinor(coupon.max_discount_minor)));
  }
  const capped = Math.min(opts.order_subtotal_minor, Math.max(0, rawDiscount));
  return { valid: true, discount_minor: capped };
}

export function priceCommerceOrderLines(opts: {
  business_id: string;
  as_of_date: string;
  lines: readonly CommerceOrderLineInput[];
  price_level?: PriceLevelRecord | null;
  sku_tiers?: readonly SkuPriceTierRecord[];
  customer_profile?: CustomerCommercialProfile | null;
  customer_prices?: readonly CustomerSpecificPriceRecord[];
  promotions?: readonly PromotionRecord[];
  coupon?: CouponRecord | null;
  customer_coupon_redemptions?: number;
  max_line_discount_bps?: number;
  promo_stack_allowed?: boolean;
}): CommerceQuoteSummary {
  const maxDiscountBps = Math.max(0, Math.min(10000, Number(opts.max_line_discount_bps ?? 4000)));
  const skuTiers = opts.sku_tiers || [];
  const custPrices = opts.customer_prices || [];
  const activePromos = (opts.promotions || [])
    .filter(
      (p) =>
        p.business_id === opts.business_id &&
        Number(p.active ?? 1) === 1 &&
        isEffectiveOnDate(p.start_date, p.end_date, opts.as_of_date)
    )
    .sort((a, b) => Number(a.priority || 10) - Number(b.priority || 10));

  const preCouponLines: Array<{
    input: CommerceOrderLineInput;
    baseUnitMinor: number;
    resolvedUnitMinor: number;
    tierDiscountMinor: number;
    promoDiscountMinor: number;
    preCouponTotalMinor: number;
    pricingSource: PricedLineOutput['pricing_source'];
    promoId: string | null;
    promoStackable: boolean;
  }> = [];

  for (const line of opts.lines) {
    const qty = Math.max(0.001, Number(line.qty || 0));
    const baseUnitMinor = Math.max(0, asIntMinor(line.base_sell_price_minor));
    let resolvedUnitMinor = baseUnitMinor;
    let pricingSource: PricedLineOutput['pricing_source'] = 'BASE';

    if (line.manual_unit_price_minor !== undefined && line.manual_unit_price_minor >= 0) {
      resolvedUnitMinor = asIntMinor(line.manual_unit_price_minor);
      pricingSource = 'MANUAL';
    } else {
      // 1. Check customer-specific SKU or category price matching qty & effective dates
      const matchingCustPrices = custPrices
        .filter((cp) => {
          if (cp.business_id !== opts.business_id || Number(cp.active ?? 1) !== 1) return false;
          if (!isEffectiveOnDate(cp.effective_from, cp.effective_to, opts.as_of_date)) return false;
          if (qty < Number(cp.min_qty || 1)) return false;
          if (cp.sku_id && cp.sku_id === line.sku_id) return true;
          if (!cp.sku_id && cp.category && cp.category.toLowerCase() === line.category.toLowerCase()) return true;
          return !cp.sku_id && !cp.category;
        })
        .sort((a, b) => {
          const specA = a.sku_id ? 3 : a.category ? 2 : 1;
          const specB = b.sku_id ? 3 : b.category ? 2 : 1;
          if (specB !== specA) return specB - specA;
          return Number(b.min_qty || 1) - Number(a.min_qty || 1);
        });

      if (matchingCustPrices.length > 0) {
        const bestCp = matchingCustPrices[0];
        if (bestCp.unit_price_minor !== null && bestCp.unit_price_minor !== undefined) {
          resolvedUnitMinor = Math.max(0, asIntMinor(bestCp.unit_price_minor));
        } else if (bestCp.discount_bps > 0) {
          resolvedUnitMinor = Math.max(
            0,
            Math.round((baseUnitMinor * (10000 - Math.min(10000, bestCp.discount_bps))) / 10000)
          );
        }
        pricingSource = 'CUSTOMER_SKU';
      } else {
        // 2. Check SKU tier prices under active price level
        const levelId = opts.price_level?.id;
        const matchingTiers = levelId
          ? skuTiers
              .filter(
                (t) =>
                  t.business_id === opts.business_id &&
                  t.price_level_id === levelId &&
                  t.sku_id === line.sku_id &&
                  Number(t.active ?? 1) === 1 &&
                  qty >= Number(t.tier_min_qty || 1) &&
                  isEffectiveOnDate(t.effective_from, t.effective_to, opts.as_of_date)
              )
              .sort((a, b) => Number(b.tier_min_qty || 1) - Number(a.tier_min_qty || 1))
          : [];

        if (matchingTiers.length > 0) {
          const bestTier = matchingTiers[0];
          resolvedUnitMinor = Math.max(
            0,
            bestTier.discount_bps > 0
              ? Math.round((bestTier.unit_price_minor * (10000 - Math.min(10000, bestTier.discount_bps))) / 10000)
              : asIntMinor(bestTier.unit_price_minor)
          );
          pricingSource = 'SKU_TIER';
        } else if (opts.price_level && opts.price_level.adjustment_bps !== 0) {
          resolvedUnitMinor = Math.max(
            0,
            Math.round((baseUnitMinor * (10000 + Number(opts.price_level.adjustment_bps || 0))) / 10000)
          );
          pricingSource = 'PRICE_LEVEL';
        }

        // Apply customer profile tier discount if any (and no explicit customer-SKU override)
        if (opts.customer_profile && opts.customer_profile.tier_discount_bps > 0) {
          resolvedUnitMinor = Math.max(
            0,
            Math.round(
              (resolvedUnitMinor * (10000 - Math.min(10000, opts.customer_profile.tier_discount_bps))) / 10000
            )
          );
          if (pricingSource === 'BASE') pricingSource = 'CUSTOMER_PROFILE';
        }
      }
    }

    const grossLineMinor = Math.round(baseUnitMinor * qty);
    const tieredLineMinor = Math.round(resolvedUnitMinor * qty);
    const tierDiscountMinor = Math.max(0, grossLineMinor - tieredLineMinor);

    // 3. Evaluate applicable date-bounded promotions
    let bestPromoDiscount = 0;
    let bestPromoId: string | null = null;
    let bestPromoStackable = true;

    for (const promo of activePromos) {
      if (qty < Number(promo.min_qty || 1)) continue;
      if (tieredLineMinor < Number(promo.min_spend_minor || 0)) continue;
      const scopeMatches =
        promo.scope_type === 'ALL' ||
        (promo.scope_type === 'SKU' && promo.scope_ref === line.sku_id) ||
        (promo.scope_type === 'CATEGORY' &&
          String(promo.scope_ref || '').toLowerCase() === line.category.toLowerCase()) ||
        (promo.scope_type === 'PRICE_LEVEL' &&
          opts.price_level &&
          (promo.scope_ref === opts.price_level.id || promo.scope_ref === opts.price_level.level_code));
      if (!scopeMatches) continue;

      let dMinor = 0;
      if (promo.promo_type === 'PCT_BPS' || promo.promo_type === 'VOLUME_TIER') {
        dMinor = Math.round((tieredLineMinor * Math.max(0, promo.discount_bps)) / 10000);
      } else if (promo.promo_type === 'FIXED_MINOR') {
        dMinor = Math.max(0, asIntMinor(promo.discount_minor));
      } else if (promo.promo_type === 'BUY_X_GET_Y' && promo.buy_qty > 0 && promo.get_qty > 0) {
        const cycle = promo.buy_qty + promo.get_qty;
        const freeSets = Math.floor(qty / cycle);
        const freeUnits = freeSets * promo.get_qty;
        dMinor = Math.round(freeUnits * resolvedUnitMinor);
      }
      if (promo.max_discount_minor !== null && promo.max_discount_minor !== undefined) {
        dMinor = Math.min(dMinor, Math.max(0, asIntMinor(promo.max_discount_minor)));
      }
      if (dMinor > bestPromoDiscount) {
        bestPromoDiscount = dMinor;
        bestPromoId = promo.id;
        bestPromoStackable = Number(promo.stackable || 0) === 1;
      }
    }

    // Cap total combined discount unless manual price override
    const maxLineDiscountMinor = Math.round((Math.max(grossLineMinor, tieredLineMinor) * maxDiscountBps) / 10000);
    if (pricingSource !== 'MANUAL' && tierDiscountMinor + bestPromoDiscount > maxLineDiscountMinor) {
      bestPromoDiscount = Math.max(0, maxLineDiscountMinor - tierDiscountMinor);
    }
    const preCouponTotalMinor = Math.max(0, tieredLineMinor - bestPromoDiscount);

    preCouponLines.push({
      input: line,
      baseUnitMinor,
      resolvedUnitMinor,
      tierDiscountMinor,
      promoDiscountMinor: bestPromoDiscount,
      preCouponTotalMinor,
      pricingSource,
      promoId: bestPromoId,
      promoStackable: bestPromoStackable,
    });
  }

  const preCouponSubtotal = preCouponLines.reduce((s, l) => s + l.preCouponTotalMinor, 0);
  const stackAllowed = opts.promo_stack_allowed !== false;
  const hasNonStackablePromo = preCouponLines.some((l) => l.promoId && !l.promoStackable);

  let couponValid = false;
  let couponDiscountMinor = 0;
  let couponReason: string | undefined;

  if (opts.coupon) {
    if (!stackAllowed && preCouponLines.some((l) => l.promoId)) {
      couponReason = 'Coupon cannot stack with active line promotion.';
    } else if (hasNonStackablePromo) {
      couponReason = 'Active promotion is non-stackable with coupon.';
    } else {
      const ev = evaluateCouponEligibility(opts.coupon, {
        order_subtotal_minor: preCouponSubtotal,
        as_of_date: opts.as_of_date,
        customer_redemptions_count: opts.customer_coupon_redemptions ?? 0,
      });
      couponValid = ev.valid;
      couponDiscountMinor = ev.discount_minor;
      couponReason = ev.reason;
    }
  }

  // Allocate coupon discount proportionally across pre-coupon lines cleanly
  let remainingCoupon = couponDiscountMinor;
  const finalLines: PricedLineOutput[] = [];
  for (let i = 0; i < preCouponLines.length; i += 1) {
    const row = preCouponLines[i];
    const qty = Math.max(0.001, Number(row.input.qty || 0));
    let lineCouponMinor = 0;
    if (couponDiscountMinor > 0 && preCouponSubtotal > 0) {
      lineCouponMinor =
        i === preCouponLines.length - 1
          ? Math.min(row.preCouponTotalMinor, remainingCoupon)
          : Math.min(
              row.preCouponTotalMinor,
              Math.round((couponDiscountMinor * row.preCouponTotalMinor) / preCouponSubtotal)
            );
      remainingCoupon -= lineCouponMinor;
    }

    const lineNetGrossMinor = Math.max(0, row.preCouponTotalMinor - lineCouponMinor);
    const taxTyCd: KraTaxTypeCode = row.input.tax_ty_cd || 'B';
    const taxInclusive = row.input.tax_inclusive !== false;
    const rateBps =
      row.input.rate_bps !== undefined
        ? Math.max(0, asIntMinor(row.input.rate_bps))
        : taxTyCd === 'B'
          ? 1600
          : taxTyCd === 'E'
            ? 800
            : 0;
    const effectiveUnitAfterCoupon = Math.round(lineNetGrossMinor / qty);
    const taxCalc = computeLineTaxMinor({
      qty: 1,
      unitPriceMinor: lineNetGrossMinor,
      rateBps,
      taxInclusive,
    });
    void effectiveUnitAfterCoupon;
    const unitCostMinor = Math.max(0, asIntMinor(row.input.unit_cost_minor));
    const cogsMinor = Math.round(unitCostMinor * qty);
    const marginMinor = taxCalc.taxableMinor - cogsMinor;

    finalLines.push({
      sku_id: row.input.sku_id,
      sku_name: row.input.sku_name,
      category: row.input.category,
      qty,
      base_unit_price_minor: row.baseUnitMinor,
      resolved_unit_price_minor: row.resolvedUnitMinor,
      tier_discount_minor: row.tierDiscountMinor,
      promo_discount_minor: row.promoDiscountMinor,
      line_net_minor: lineNetGrossMinor,
      tax_ty_cd: taxTyCd,
      tax_inclusive: taxInclusive ? 1 : 0,
      rate_bps: rateBps,
      taxable_minor: taxCalc.taxableMinor,
      tax_minor: taxCalc.taxMinor,
      total_minor: taxCalc.totalMinor,
      unit_cost_minor: unitCostMinor,
      cogs_minor: cogsMinor,
      margin_minor: marginMinor,
      pricing_source: row.pricingSource,
      promo_id: row.promoId,
    });
  }

  const grossSubtotalMinor = finalLines.reduce(
    (s, l) => s + Math.round(l.base_unit_price_minor * l.qty),
    0
  );
  const tierDiscountTotal = finalLines.reduce((s, l) => s + l.tier_discount_minor, 0);
  const promoDiscountTotal = finalLines.reduce((s, l) => s + l.promo_discount_minor, 0);
  const taxableTotal = finalLines.reduce((s, l) => s + l.taxable_minor, 0);
  const taxTotal = finalLines.reduce((s, l) => s + l.tax_minor, 0);
  const totalMinor = finalLines.reduce((s, l) => s + l.total_minor, 0);
  const cogsTotal = finalLines.reduce((s, l) => s + l.cogs_minor, 0);

  return {
    lines: finalLines,
    gross_subtotal_minor: grossSubtotalMinor,
    tier_discount_minor: tierDiscountTotal,
    promo_discount_minor: promoDiscountTotal,
    coupon_discount_minor: couponDiscountMinor,
    coupon_valid: couponValid,
    ...(couponReason ? { coupon_reason: couponReason } : {}),
    taxable_minor: taxableTotal,
    tax_minor: taxTotal,
    total_minor: totalMinor,
    cogs_minor: cogsTotal,
    gross_margin_minor: taxableTotal - cogsTotal,
  };
}

export function resolveConsumerPublishedSkuPrice(opts: {
  business_id: string;
  base_sell_price_minor: number;
  promo_price_minor?: number | null;
  units_remaining: number;
  publish_settings: PricePublishSettingsRecord | null;
  published_level: PriceLevelRecord | null;
  sku_tiers: readonly SkuPriceTierRecord[];
  as_of_date: string;
}): {
  visible: boolean;
  regular_price_minor: number;
  promo_price_minor: number | null;
  published_price_minor: number;
  wholesale_tiers: Array<{ min_qty: number; unit_price_minor: number }>;
} {
  const settings = opts.publish_settings;
  if (settings && Number(settings.hide_out_of_stock || 0) === 1 && Number(opts.units_remaining || 0) <= 0) {
    return { visible: false, regular_price_minor: 0, promo_price_minor: null, published_price_minor: 0, wholesale_tiers: [] };
  }
  if (settings && Number(settings.publish_consumer_prices ?? 1) === 0) {
    return { visible: false, regular_price_minor: 0, promo_price_minor: null, published_price_minor: 0, wholesale_tiers: [] };
  }

  const level = opts.published_level;
  const levelTiers = level
    ? opts.sku_tiers
        .filter(
          (t) =>
            t.business_id === opts.business_id &&
            t.price_level_id === level.id &&
            Number(t.active ?? 1) === 1 &&
            isEffectiveOnDate(t.effective_from, t.effective_to, opts.as_of_date)
        )
        .sort((a, b) => Number(a.tier_min_qty || 1) - Number(b.tier_min_qty || 1))
    : [];

  // Check explicit hide override on base (qty <= 1) tier
  const baseTier = levelTiers.find((t) => Number(t.tier_min_qty || 1) <= 1);
  if (baseTier && baseTier.publish_override === 0) {
    return { visible: false, regular_price_minor: 0, promo_price_minor: null, published_price_minor: 0, wholesale_tiers: [] };
  }
  if (level && Number(level.publish_to_consumer || 0) === 0 && baseTier?.publish_override !== 1) {
    return { visible: false, regular_price_minor: 0, promo_price_minor: null, published_price_minor: 0, wholesale_tiers: [] };
  }

  let regularMinor = Math.max(0, asIntMinor(opts.base_sell_price_minor));
  if (baseTier) {
    regularMinor =
      baseTier.discount_bps > 0
        ? Math.round((baseTier.unit_price_minor * (10000 - Math.min(10000, baseTier.discount_bps))) / 10000)
        : asIntMinor(baseTier.unit_price_minor);
  } else if (level && level.adjustment_bps !== 0) {
    regularMinor = Math.max(0, Math.round((regularMinor * (10000 + level.adjustment_bps)) / 10000));
  }

  let unitMinor = regularMinor;
  let effectivePromoMinor: number | null = null;
  const showPromo = settings ? Number(settings.publish_promo_prices ?? 1) === 1 : true;
  if (
    showPromo &&
    opts.promo_price_minor !== null &&
    opts.promo_price_minor !== undefined &&
    opts.promo_price_minor > 0 &&
    opts.promo_price_minor < regularMinor
  ) {
    effectivePromoMinor = asIntMinor(opts.promo_price_minor);
    unitMinor = effectivePromoMinor;
  }

  const wholesaleTiers =
    settings && Number(settings.publish_wholesale_tiers || 0) === 1
      ? levelTiers.map((t) => ({
          min_qty: Number(t.tier_min_qty || 1),
          unit_price_minor:
            t.discount_bps > 0
              ? Math.round((t.unit_price_minor * (10000 - Math.min(10000, t.discount_bps))) / 10000)
              : asIntMinor(t.unit_price_minor),
        }))
      : [];

  return {
    visible: true,
    regular_price_minor: regularMinor,
    promo_price_minor: effectivePromoMinor,
    published_price_minor: unitMinor,
    wholesale_tiers: wholesaleTiers,
  };
}
