import crypto from 'node:crypto';
import type { KvClient } from './storage.ts';
import {
  asIntMinor,
  evaluateCouponEligibility,
  isEffectiveOnDate,
  priceCommerceOrderLines,
  resolveConsumerPublishedSkuPrice,
  resolveEffectivePriceLevel,
  resolveEffectivePublishSettings,
} from '../src/shared/commerce/pricingEngine.ts';
import {
  computeBasketAnalysisReport,
  computeCategoryProfitabilityReport,
  computeGrossMarginReport,
  type BasketOrderLineInput,
  type SkuSalesAggInput,
} from '../src/shared/commerce/reportsEngine.ts';
import type {
  CommerceOrderChannel,
  CommerceOrderLineInput,
  CommerceOrderRecord,
  CommercePolicyRuleRow,
  CommerceReturnExchangeRecord,
  CommissionEntryRecord,
  CommissionRuleRecord,
  CouponDiscountType,
  CouponRecord,
  CustomerCommercialProfile,
  CustomerSpecificPriceRecord,
  PriceLevelChannel,
  PriceLevelRecord,
  PricePublishSettingsRecord,
  PricedLineOutput,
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
} from '../src/shared/commerce/types.ts';
import type { VendorListing, VendorSku } from '../src/shared/types.ts';

export type NodeCommerceOrderLine = PricedLineOutput & {
  id: string;
  order_id: string;
  line_no: number;
};

export interface NodeCommerceDoc {
  policies: CommercePolicyRuleRow[];
  publish_settings: PricePublishSettingsRecord[];
  price_levels: PriceLevelRecord[];
  sku_prices: SkuPriceTierRecord[];
  customer_profiles: Record<string, CustomerCommercialProfile>;
  customer_prices: CustomerSpecificPriceRecord[];
  promotions: PromotionRecord[];
  coupons: CouponRecord[];
  orders: Array<CommerceOrderRecord & { lines?: NodeCommerceOrderLine[] }>;
  returns: CommerceReturnExchangeRecord[];
  territories: SalesTerritoryRecord[];
  reps: SalesRepRecord[];
  commission_rules: CommissionRuleRecord[];
  commissions: CommissionEntryRecord[];
  van_routes: VanRouteRecord[];
  van_loads: VanLoadRecord[];
  van_sales: VanSaleRecord[];
}

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function nowIso(): string {
  return new Date().toISOString();
}

function nextId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function commerceKvKey(businessId: string): string {
  return `commerce:v2:${businessId}`;
}

function defaultCommerceDoc(businessId: string): NodeCommerceDoc {
  const stamp = nowIso();
  const retailLevel: PriceLevelRecord = {
    id: `pl_ret_${businessId}`,
    business_id: businessId,
    branch_id: 'main',
    level_code: 'RETAIL',
    name: 'Standard Retail',
    channel: 'RETAIL',
    adjustment_bps: 0,
    min_order_qty: 1,
    publish_to_consumer: 1,
    is_default: 1,
    effective_from: '2025-01-01',
    effective_to: null,
    verification_status: 'VERIFIED',
    active: 1,
  };
  const defaultSwitch: PricePublishSettingsRecord = {
    id: `pub_def_${businessId}`,
    business_id: businessId,
    branch_id: 'main',
    publish_consumer_prices: 1,
    published_price_level_id: retailLevel.id,
    publish_promo_prices: 1,
    publish_wholesale_tiers: 0,
    hide_out_of_stock: 0,
    effective_from: '2025-01-01',
    effective_to: null,
    verification_status: 'VERIFIED',
    notes: 'Default retail storefront publish settings',
    created_at: stamp,
    updated_at: stamp,
  };
  const defaultReasons: ReturnReasonCodeRecord[] = [
    {
      id: `rr_cmi_${businessId}`,
      business_id: businessId,
      reason_code: 'CUSTOMER_CHANGE_MIND',
      label: 'Customer Return (Resalable)',
      restock_allowed: 1,
      requires_inspection: 0,
      shrinkage_account_code: '5105',
      kra_rfd_rsn_cd: '01',
      effective_from: '2025-01-01',
      verification_status: 'NEEDS_VERIFICATION',
      active: 1,
    },
    {
      id: `rr_dmg_${businessId}`,
      business_id: businessId,
      reason_code: 'DAMAGED',
      label: 'Damaged / Spoiled Goods',
      restock_allowed: 0,
      requires_inspection: 1,
      shrinkage_account_code: '5105',
      kra_rfd_rsn_cd: '03',
      effective_from: '2025-01-01',
      verification_status: 'NEEDS_VERIFICATION',
      active: 1,
    },
  ];
  void defaultReasons;
  return {
    policies: [],
    publish_settings: [defaultSwitch],
    price_levels: [retailLevel],
    sku_prices: [],
    customer_profiles: {},
    customer_prices: [],
    promotions: [],
    coupons: [],
    orders: [],
    returns: [],
    territories: [],
    reps: [],
    commission_rules: [],
    commissions: [],
    van_routes: [],
    van_loads: [],
    van_sales: [],
  };
}

export async function loadNodeCommerceDoc(kv: KvClient, businessId: string): Promise<NodeCommerceDoc> {
  const raw = await kv.get(commerceKvKey(businessId));
  const def = defaultCommerceDoc(businessId);
  if (!raw) return def;
  try {
    const parsed = JSON.parse(raw) as Partial<NodeCommerceDoc>;
    return {
      ...def,
      ...parsed,
      publish_settings: Array.isArray(parsed.publish_settings) && parsed.publish_settings.length > 0 ? parsed.publish_settings : def.publish_settings,
      price_levels: Array.isArray(parsed.price_levels) && parsed.price_levels.length > 0 ? parsed.price_levels : def.price_levels,
      customer_profiles: parsed.customer_profiles && typeof parsed.customer_profiles === 'object' ? parsed.customer_profiles : {},
    };
  } catch {
    return def;
  }
}

export async function saveNodeCommerceDoc(kv: KvClient, businessId: string, doc: NodeCommerceDoc): Promise<void> {
  await kv.set(commerceKvKey(businessId), JSON.stringify(doc));
}

function resolveBestActivePromoNode(opts: {
  regularPriceMinor: number;
  skuId: string;
  skuCode?: string | null;
  category?: string | null;
  publishedLevel?: PriceLevelRecord | null;
  promotions: readonly PromotionRecord[];
  asOfDate: string;
}): {
  promoPriceMinor: number | null;
  promoLabel: string | null;
  promoEndsAt: string | null;
} {
  const regularMinor = Math.max(0, Math.round(opts.regularPriceMinor || 0));
  if (regularMinor <= 0 || opts.promotions.length === 0) {
    return { promoPriceMinor: null, promoLabel: null, promoEndsAt: null };
  }
  const catLower = String(opts.category || '').trim().toLowerCase();
  const skuIdLower = String(opts.skuId || '').trim().toLowerCase();
  const skuCodeLower = String(opts.skuCode || '').trim().toLowerCase();
  const levelIdLower = String(opts.publishedLevel?.id || '').trim().toLowerCase();
  const levelCodeLower = String(opts.publishedLevel?.level_code || '').trim().toLowerCase();

  let bestMinor: number | null = null;
  let bestLabel: string | null = null;
  let bestEndsAt: string | null = null;

  for (const promo of opts.promotions) {
    if (Number(promo.active ?? 1) !== 1) continue;
    if (!isEffectiveOnDate(promo.start_date, promo.end_date, opts.asOfDate)) continue;
    if (Number(promo.min_qty || 1) > 1) continue;

    const scopeRefLower = String(promo.scope_ref || '').trim().toLowerCase();
    let matches = false;
    if (promo.scope_type === 'ALL') matches = true;
    else if (promo.scope_type === 'CATEGORY') {
      matches = Boolean(scopeRefLower && catLower && (catLower === scopeRefLower || catLower.includes(scopeRefLower)));
    } else if (promo.scope_type === 'SKU') {
      matches = Boolean(scopeRefLower && (skuIdLower === scopeRefLower || (skuCodeLower && skuCodeLower === scopeRefLower)));
    } else if (promo.scope_type === 'PRICE_LEVEL') {
      matches = Boolean(scopeRefLower && (levelIdLower === scopeRefLower || levelCodeLower === scopeRefLower));
    }
    if (!matches) continue;

    let discountMinor = 0;
    if (promo.promo_type === 'PCT_BPS' && Number(promo.discount_bps || 0) > 0) {
      discountMinor = Math.round((regularMinor * Math.min(9500, Number(promo.discount_bps))) / 10000);
    } else if (promo.promo_type === 'FIXED_MINOR' && Number(promo.discount_minor || 0) > 0) {
      discountMinor = Math.round(Number(promo.discount_minor));
    }
    if (promo.max_discount_minor && promo.max_discount_minor > 0) {
      discountMinor = Math.min(discountMinor, Number(promo.max_discount_minor));
    }
    if (discountMinor <= 0 || discountMinor >= regularMinor) continue;
    const candidateMinor = Math.max(100, regularMinor - discountMinor);
    if (bestMinor === null || candidateMinor < bestMinor) {
      bestMinor = candidateMinor;
      bestLabel = promo.name || promo.promo_code;
      bestEndsAt = promo.end_date || null;
    }
  }
  return { promoPriceMinor: bestMinor, promoLabel: bestLabel, promoEndsAt: bestEndsAt };
}

export async function applyNodeCommercePromotionsToListings(
  kv: KvClient,
  listings: VendorListing[],
  skusByVendor?: Map<string, VendorSku[]>,
  asOfDate = todayIso()
): Promise<VendorListing[]> {
  if (!listings.length) return listings;
  const bizIds = Array.from(new Set(listings.map((l) => l.vendor_uid).filter(Boolean)));
  const docs = new Map<string, NodeCommerceDoc>();
  await Promise.all(
    bizIds.map(async (uid) => {
      const raw = await kv.get(commerceKvKey(uid));
      if (raw) {
        docs.set(uid, await loadNodeCommerceDoc(kv, uid));
      }
    })
  );
  if (docs.size === 0) return listings;

  const out: VendorListing[] = [];
  for (const lst of listings) {
    const doc = docs.get(lst.vendor_uid);
    if (!doc) {
      out.push(lst);
      continue;
    }
    const activeSetting = resolveEffectivePublishSettings(doc.publish_settings, {
      business_id: lst.vendor_uid,
      branch_id: 'main',
      as_of_date: asOfDate,
    });
    const activeLevel = activeSetting
      ? resolveEffectivePriceLevel(doc.price_levels, {
          business_id: lst.vendor_uid,
          price_level_id: activeSetting.published_price_level_id || null,
          as_of_date: asOfDate,
        })
      : null;

    const prefix = `${lst.vendor_uid}:`;
    const skuId = lst.id.startsWith(prefix) ? lst.id.slice(prefix.length) : lst.id;
    const matchingSku = skusByVendor?.get(lst.vendor_uid)?.find((s) => s.id === skuId);
    const skuTiers = doc.sku_prices.filter(
      (t) => t.sku_id === skuId && Number(t.active ?? 1) === 1 && isEffectiveOnDate(t.effective_from, t.effective_to, asOfDate)
    );
    const regularMinorBase = Math.round(Number(lst.price || 0) * 100);
    const skuPromoMinor =
      lst.promo_price && lst.promo_price > 0 && lst.promo_price < lst.price
        ? Math.round(lst.promo_price * 100)
        : null;

    const resolved = resolveConsumerPublishedSkuPrice({
      business_id: lst.vendor_uid,
      base_sell_price_minor: regularMinorBase,
      promo_price_minor: skuPromoMinor,
      units_remaining: Number(lst.units_remaining || 0),
      publish_settings: activeSetting,
      published_level: activeLevel,
      sku_tiers: skuTiers,
      as_of_date: asOfDate,
    });
    if (!resolved.visible) continue;

    const regularKes = round2(resolved.regular_price_minor / 100);
    const showPromo = activeSetting ? Number(activeSetting.publish_promo_prices ?? 1) === 1 : true;
    const commercePromo = showPromo
      ? resolveBestActivePromoNode({
          regularPriceMinor: resolved.regular_price_minor,
          skuId,
          skuCode: matchingSku?.sku_code,
          category: lst.category,
          publishedLevel: activeLevel,
          promotions: doc.promotions,
          asOfDate,
        })
      : { promoPriceMinor: null, promoLabel: null, promoEndsAt: null };

    let bestPromoMinor = showPromo ? resolved.promo_price_minor : null;
    let promoLabel = lst.promo_label;
    let promoEndsAt = lst.promo_ends_at;
    if (
      commercePromo.promoPriceMinor !== null &&
      (bestPromoMinor === null || commercePromo.promoPriceMinor < bestPromoMinor)
    ) {
      bestPromoMinor = commercePromo.promoPriceMinor;
      promoLabel = commercePromo.promoLabel || promoLabel;
      promoEndsAt = commercePromo.promoEndsAt || promoEndsAt;
    }

    const promoKes =
      showPromo && bestPromoMinor !== null && bestPromoMinor > 0 && bestPromoMinor < resolved.regular_price_minor
        ? round2(bestPromoMinor / 100)
        : undefined;
    const promoPct = promoKes
      ? Math.max(1, Math.min(95, Math.round(((regularKes - promoKes) / regularKes) * 100)))
      : undefined;

    out.push({
      ...lst,
      price: regularKes > 0 ? regularKes : lst.price,
      ...(promoKes
        ? {
            promo_price: promoKes,
            promo_discount_pct: promoPct,
            ...(promoLabel ? { promo_label: promoLabel } : {}),
            ...(promoEndsAt ? { promo_ends_at: promoEndsAt } : {}),
          }
        : {
            promo_price: undefined,
            promo_discount_pct: undefined,
            promo_label: undefined,
            promo_ends_at: undefined,
          }),
    });
  }
  return out;
}

export async function handleNodeCommerceRoute(opts: {
  method: string;
  path: string;
  query: Record<string, unknown>;
  body: Record<string, unknown>;
  businessId: string;
  kv: KvClient;
  skus: VendorSku[];
  customers?: Array<{
    id: string;
    name: string;
    phone?: string | null;
    credit_limit_minor?: number;
    credit_limit_enforced?: number;
    payment_terms_days?: number;
    status?: string;
  }>;
  onListingsDirty?: () => Promise<void>;
}): Promise<{ status: number; payload: unknown }> {
  const { method, path, body, businessId, kv, skus } = opts;
  const doc = await loadNodeCommerceDoc(kv, businessId);
  const asOf = typeof opts.query.as_of_date === 'string' && opts.query.as_of_date ? opts.query.as_of_date : todayIso();
  const stamp = nowIso();

  if (method === 'GET' && path === '/api/v2/commerce/policies') {
    return { status: 200, payload: { ok: true, business_id: businessId, policies: doc.policies } };
  }

  if (method === 'GET' && path === '/api/v2/commerce/publish-switch') {
    const effective = resolveEffectivePublishSettings(doc.publish_settings, {
      business_id: businessId,
      branch_id: 'main',
      as_of_date: asOf,
    });
    return {
      status: 200,
      payload: {
        ok: true,
        business_id: businessId,
        branch_id: 'main',
        effective,
        history: doc.publish_settings,
        price_levels: doc.price_levels,
      },
    };
  }

  if (method === 'POST' && path === '/api/v2/commerce/publish-switch') {
    const setting: PricePublishSettingsRecord = {
      id: typeof body.id === 'string' && body.id.trim() ? body.id.trim() : nextId('pubsw'),
      business_id: businessId,
      branch_id: 'main',
      publish_consumer_prices: body.publish_consumer_prices === false || body.publish_consumer_prices === 0 ? 0 : 1,
      published_price_level_id: typeof body.published_price_level_id === 'string' && body.published_price_level_id ? body.published_price_level_id : null,
      publish_promo_prices: body.publish_promo_prices === false || body.publish_promo_prices === 0 ? 0 : 1,
      publish_wholesale_tiers: body.publish_wholesale_tiers === true || body.publish_wholesale_tiers === 1 ? 1 : 0,
      hide_out_of_stock: body.hide_out_of_stock === true || body.hide_out_of_stock === 1 ? 1 : 0,
      effective_from: typeof body.effective_from === 'string' && body.effective_from ? body.effective_from : todayIso(),
      effective_to: null,
      verification_status: body.verification_status === 'VERIFIED' ? 'VERIFIED' : 'NEEDS_VERIFICATION',
      notes: typeof body.notes === 'string' ? body.notes : null,
      created_at: stamp,
      updated_at: stamp,
    };
    doc.publish_settings = [setting, ...doc.publish_settings.filter((s) => s.id !== setting.id)].slice(0, 30);
    await saveNodeCommerceDoc(kv, businessId, doc);
    await opts.onListingsDirty?.();
    const published = skus.filter((s) => s.published !== false).length;
    return {
      status: 201,
      payload: {
        ok: true,
        setting,
        sync_summary: { updated_listings: published, hidden_listings: skus.length - published },
      },
    };
  }

  if (method === 'GET' && path === '/api/v2/commerce/consumer-prices') {
    const activeSwitch = resolveEffectivePublishSettings(doc.publish_settings, {
      business_id: businessId,
      branch_id: 'main',
      as_of_date: asOf,
    });
    const publishedLevel = resolveEffectivePriceLevel(doc.price_levels, {
      business_id: businessId,
      price_level_id: activeSwitch?.published_price_level_id || null,
      as_of_date: asOf,
    });
    const showPromo = activeSwitch ? Number(activeSwitch.publish_promo_prices ?? 1) === 1 : true;
    const items = skus.map((sku) => {
      const baseMinor = Math.round(Number(sku.sell_price || 0) * 100);
      const promoMinor = sku.promo_price && sku.promo_price > 0 ? Math.round(sku.promo_price * 100) : null;
      const resolved = resolveConsumerPublishedSkuPrice({
        business_id: businessId,
        base_sell_price_minor: baseMinor,
        promo_price_minor: promoMinor,
        units_remaining: Number(sku.units_remaining || 0),
        publish_settings: activeSwitch,
        published_level: publishedLevel,
        sku_tiers: doc.sku_prices.filter((t) => t.sku_id === sku.id),
        as_of_date: asOf,
      });
      const commercePromo = showPromo
        ? resolveBestActivePromoNode({
            regularPriceMinor: resolved.regular_price_minor,
            skuId: sku.id,
            skuCode: sku.sku_code,
            category: sku.category,
            publishedLevel,
            promotions: doc.promotions,
            asOfDate: asOf,
          })
        : { promoPriceMinor: null, promoLabel: null, promoEndsAt: null };
      let finalPromoMinor = showPromo ? resolved.promo_price_minor : null;
      if (commercePromo.promoPriceMinor !== null && (finalPromoMinor === null || commercePromo.promoPriceMinor < finalPromoMinor)) {
        finalPromoMinor = commercePromo.promoPriceMinor;
      }
      return {
        sku_id: sku.id,
        sku_code: sku.sku_code,
        name: sku.name,
        category: sku.category,
        base_sell_price_minor: baseMinor,
        units_remaining: sku.units_remaining,
        ...resolved,
        promo_price_minor: finalPromoMinor,
        published_price_minor: finalPromoMinor && finalPromoMinor < resolved.regular_price_minor ? finalPromoMinor : resolved.published_price_minor,
      };
    });
    return {
      status: 200,
      payload: { ok: true, business_id: businessId, publish_settings: activeSwitch, published_level: publishedLevel, items },
    };
  }

  if (method === 'GET' && path === '/api/v2/commerce/price-levels') {
    return { status: 200, payload: { ok: true, business_id: businessId, price_levels: doc.price_levels } };
  }

  if (method === 'POST' && path === '/api/v2/commerce/price-levels') {
    const code = String(body.level_code || '').trim().toUpperCase();
    const name = String(body.name || '').trim();
    if (!code || !name) return { status: 400, payload: { error: { code: 'INVALID_INPUT', message: 'level_code and name required' } } };
    const level: PriceLevelRecord = {
      id: typeof body.id === 'string' && body.id ? body.id : nextId('pl'),
      business_id: businessId,
      branch_id: 'main',
      level_code: code,
      name,
      channel: (String(body.channel || 'RETAIL').toUpperCase() as PriceLevelChannel) || 'RETAIL',
      adjustment_bps: Math.trunc(Number(body.adjustment_bps || 0)),
      min_order_qty: Math.max(1, Number(body.min_order_qty || 1)),
      publish_to_consumer: body.publish_to_consumer ? 1 : 0,
      is_default: body.is_default ? 1 : 0,
      effective_from: typeof body.effective_from === 'string' && body.effective_from ? body.effective_from : todayIso(),
      verification_status: 'VERIFIED',
      active: 1,
    };
    doc.price_levels = [level, ...doc.price_levels.filter((l) => l.level_code !== code)];
    await saveNodeCommerceDoc(kv, businessId, doc);
    return { status: 201, payload: { ok: true, price_level: level } };
  }

  if (method === 'GET' && path === '/api/v2/commerce/sku-prices') {
    return { status: 200, payload: { ok: true, sku_prices: doc.sku_prices } };
  }

  if (method === 'POST' && path === '/api/v2/commerce/sku-prices') {
    const tier: SkuPriceTierRecord = {
      id: nextId('skup'),
      business_id: businessId,
      branch_id: 'main',
      price_level_id: String(body.price_level_id || ''),
      sku_id: String(body.sku_id || ''),
      tier_min_qty: Math.max(1, Number(body.tier_min_qty || 1)),
      unit_price_minor: Math.max(0, asIntMinor(Number(body.unit_price_minor || 0))),
      discount_bps: Math.max(0, Math.trunc(Number(body.discount_bps || 0))),
      publish_override: body.publish_override === true ? 1 : body.publish_override === false ? 0 : null,
      effective_from: todayIso(),
      active: 1,
    };
    doc.sku_prices = [tier, ...doc.sku_prices];
    await saveNodeCommerceDoc(kv, businessId, doc);
    return { status: 201, payload: { ok: true, sku_price: tier } };
  }

  if (method === 'GET' && path === '/api/v2/commerce/customer-prices') {
    return { status: 200, payload: { ok: true, customer_prices: doc.customer_prices } };
  }

  if (method === 'POST' && path === '/api/v2/commerce/customer-prices') {
    const rec: CustomerSpecificPriceRecord = {
      id: nextId('cprice'),
      business_id: businessId,
      branch_id: 'main',
      customer_id: String(body.customer_id || ''),
      sku_id: body.sku_id ? String(body.sku_id) : null,
      category: body.category ? String(body.category) : null,
      min_qty: Math.max(1, Number(body.min_qty || 1)),
      unit_price_minor: body.unit_price_minor != null ? Math.max(0, Math.trunc(Number(body.unit_price_minor))) : null,
      discount_bps: Math.max(0, Math.trunc(Number(body.discount_bps || 0))),
      effective_from: todayIso(),
      active: 1,
    };
    doc.customer_prices = [rec, ...doc.customer_prices];
    await saveNodeCommerceDoc(kv, businessId, doc);
    return { status: 201, payload: { ok: true, customer_price: rec } };
  }

  if (method === 'GET' && path === '/api/v2/commerce/customers') {
    const rows = (opts.customers || []).map((c) => ({
      id: c.id,
      name: c.name,
      phone: c.phone || null,
      credit_limit_minor: c.credit_limit_minor || 0,
      credit_limit_enforced: c.credit_limit_enforced ?? 0,
      payment_terms_days: c.payment_terms_days || 30,
      status: c.status || 'ACTIVE',
      commercial_profile: doc.customer_profiles[c.id] || null,
    }));
    return { status: 200, payload: { ok: true, customers: rows } };
  }

  const profMatch = /^\/api\/v2\/commerce\/customers\/([^/]+)\/commercial-profile$/.exec(path);
  if (method === 'POST' && profMatch) {
    const custId = decodeURIComponent(profMatch[1]);
    const prof: CustomerCommercialProfile = {
      business_id: businessId,
      customer_id: custId,
      price_level_id: body.price_level_id ? String(body.price_level_id) : null,
      territory_id: body.territory_id ? String(body.territory_id) : null,
      rep_id: body.rep_id ? String(body.rep_id) : null,
      credit_limit_minor: Math.max(0, Math.trunc(Number(body.credit_limit_minor || 0))),
      payment_terms_days: Math.max(0, Math.trunc(Number(body.payment_terms_days || 30))),
      credit_hold: body.credit_hold ? 1 : 0,
      tier_discount_bps: Math.max(0, Math.trunc(Number(body.tier_discount_bps || 0))),
      updated_at: stamp,
    };
    doc.customer_profiles[custId] = prof;
    await saveNodeCommerceDoc(kv, businessId, doc);
    return { status: 200, payload: { ok: true, profile: prof } };
  }

  if (method === 'GET' && path === '/api/v2/commerce/promotions') {
    return { status: 200, payload: { ok: true, business_id: businessId, promotions: doc.promotions } };
  }

  if (method === 'POST' && path === '/api/v2/commerce/promotions') {
    const promoCode = String(body.promo_code || '').trim().toUpperCase().slice(0, 40);
    const name = String(body.name || '').trim().slice(0, 120);
    const startDate = typeof body.start_date === 'string' && body.start_date ? body.start_date : todayIso();
    const endDate = typeof body.end_date === 'string' && body.end_date ? body.end_date : startDate;
    if (!promoCode || !name || endDate < startDate) {
      return { status: 400, payload: { error: { code: 'INVALID_PROMOTION', message: 'promo_code, name, and end_date >= start_date required.' } } };
    }
    const existing = doc.promotions.find((p) => p.promo_code === promoCode);
    const promo: PromotionRecord = {
      id: existing?.id || nextId('promo'),
      business_id: businessId,
      branch_id: 'main',
      promo_code: promoCode,
      name,
      promo_type: (String(body.promo_type || 'PCT_BPS').toUpperCase() as PromotionType) || 'PCT_BPS',
      scope_type: (String(body.scope_type || 'ALL').toUpperCase() as PromotionScopeType) || 'ALL',
      scope_ref: body.scope_ref ? String(body.scope_ref).trim() : null,
      discount_bps: Math.max(0, Math.min(10000, Math.trunc(Number(body.discount_bps || 0)))),
      discount_minor: Math.max(0, Math.trunc(Number(body.discount_minor || 0))),
      buy_qty: Math.max(0, Number(body.buy_qty || 0)),
      get_qty: Math.max(0, Number(body.get_qty || 0)),
      min_qty: Math.max(1, Number(body.min_qty || 1)),
      min_spend_minor: Math.max(0, Math.trunc(Number(body.min_spend_minor || 0))),
      max_discount_minor: body.max_discount_minor != null ? Math.max(0, Math.trunc(Number(body.max_discount_minor))) : null,
      stackable: body.stackable === true || body.stackable === 1 ? 1 : 0,
      priority: Math.trunc(Number(body.priority || 10)),
      start_date: startDate,
      end_date: endDate,
      active: body.active === false || body.active === 0 ? 0 : 1,
      verification_status: body.verification_status === 'VERIFIED' ? 'VERIFIED' : 'NEEDS_VERIFICATION',
    };
    doc.promotions = [promo, ...doc.promotions.filter((p) => p.promo_code !== promoCode)];
    await saveNodeCommerceDoc(kv, businessId, doc);
    await opts.onListingsDirty?.();
    return { status: 201, payload: { ok: true, promotion: promo } };
  }

  if (method === 'POST' && path === '/api/v2/commerce/promotions/toggle') {
    const id = String(body.id || '').trim();
    const existing = doc.promotions.find((p) => p.id === id);
    if (!existing) {
      return { status: 404, payload: { error: { code: 'PROMOTION_NOT_FOUND', message: 'Promotion not found.' } } };
    }
    const active = body.active === false || body.active === 0 ? 0 : 1;
    doc.promotions = doc.promotions.map((p) => (p.id === id ? { ...p, active } : p));
    await saveNodeCommerceDoc(kv, businessId, doc);
    await opts.onListingsDirty?.();
    return { status: 200, payload: { ok: true, id, active } };
  }

  if (method === 'GET' && path === '/api/v2/commerce/coupons') {
    return { status: 200, payload: { ok: true, business_id: businessId, coupons: doc.coupons } };
  }

  if (method === 'POST' && path === '/api/v2/commerce/coupons') {
    const code = String(body.coupon_code || '').trim().toUpperCase().slice(0, 40);
    const name = String(body.name || '').trim().slice(0, 120);
    const startDate = typeof body.start_date === 'string' && body.start_date ? body.start_date : todayIso();
    const endDate = typeof body.end_date === 'string' && body.end_date ? body.end_date : startDate;
    if (!code || !name || endDate < startDate) {
      return { status: 400, payload: { error: { code: 'INVALID_COUPON', message: 'coupon_code, name, and end_date >= start_date required.' } } };
    }
    const existing = doc.coupons.find((c) => c.coupon_code === code);
    const coupon: CouponRecord = {
      id: existing?.id || nextId('cpn'),
      business_id: businessId,
      branch_id: 'main',
      coupon_code: code,
      name,
      discount_type: (body.discount_type === 'FIXED_MINOR' ? 'FIXED_MINOR' : 'PCT_BPS') as CouponDiscountType,
      discount_bps: Math.max(0, Math.min(10000, Math.trunc(Number(body.discount_bps || 0)))),
      discount_minor: Math.max(0, Math.trunc(Number(body.discount_minor || 0))),
      min_order_minor: Math.max(0, Math.trunc(Number(body.min_order_minor || 0))),
      max_discount_minor: body.max_discount_minor != null ? Math.trunc(Number(body.max_discount_minor)) : null,
      max_uses: body.max_uses != null ? Math.max(1, Math.trunc(Number(body.max_uses))) : null,
      per_customer_limit: Math.max(1, Math.trunc(Number(body.per_customer_limit || 1))),
      uses_count: existing?.uses_count || 0,
      start_date: startDate,
      end_date: endDate,
      active: body.active === false || body.active === 0 ? 0 : 1,
    };
    doc.coupons = [coupon, ...doc.coupons.filter((c) => c.coupon_code !== code)];
    await saveNodeCommerceDoc(kv, businessId, doc);
    return { status: 201, payload: { ok: true, coupon } };
  }

  if (method === 'POST' && path === '/api/v2/commerce/coupons/validate') {
    const code = String(body.coupon_code || '').trim().toUpperCase();
    const coupon = doc.coupons.find((c) => c.coupon_code.toUpperCase() === code) || null;
    const evaluation = evaluateCouponEligibility(coupon, {
      order_subtotal_minor: Math.max(0, Math.trunc(Number(body.order_subtotal_minor || 0))),
      as_of_date: todayIso(),
      customer_redemptions_count: 0,
    });
    return { status: 200, payload: { ok: true, coupon, ...evaluation } };
  }

  if (method === 'POST' && path === '/api/v2/commerce/quote-price') {
    const rawLines = Array.isArray(body.lines) ? (body.lines as Array<{ sku_id: string; qty: number; manual_unit_price_minor?: number }>) : [];
    const lines: CommerceOrderLineInput[] = rawLines
      .map((l): CommerceOrderLineInput | null => {
        const sku = skus.find((s) => s.id === l.sku_id);
        if (!sku) return null;
        const promoManualMinor =
          l.manual_unit_price_minor !== undefined
            ? l.manual_unit_price_minor
            : sku.promo_price && sku.promo_price > 0 && sku.promo_price < Number(sku.sell_price || 0)
              ? Math.round(sku.promo_price * 100)
              : undefined;
        return {
          sku_id: sku.id,
          sku_name: sku.name,
          category: sku.category,
          qty: Number(l.qty || 1),
          base_sell_price_minor: Math.round(Number(sku.sell_price || 0) * 100),
          unit_cost_minor: Math.round(Number(sku.cost_price || 0) * 100),
          tax_ty_cd: sku.tax_ty_cd || 'B',
          tax_inclusive: true,
          manual_unit_price_minor: promoManualMinor,
        };
      })
      .filter((x): x is CommerceOrderLineInput => Boolean(x));

    const coupon = body.coupon_code
      ? doc.coupons.find((c) => c.coupon_code === String(body.coupon_code).trim().toUpperCase()) || null
      : null;
    const level = body.price_level_id
      ? doc.price_levels.find((l) => l.id === body.price_level_id) || null
      : null;

    const quote = priceCommerceOrderLines({
      business_id: businessId,
      as_of_date: asOf,
      lines,
      price_level: level,
      sku_tiers: doc.sku_prices,
      customer_prices: doc.customer_prices,
      promotions: doc.promotions,
      coupon,
      max_line_discount_bps: 3000,
      promo_stack_allowed: true,
    });
    return { status: 200, payload: { ok: true, price_level: level, quote } };
  }

  if (method === 'GET' && path === '/api/v2/commerce/orders') {
    return { status: 200, payload: { ok: true, orders: doc.orders } };
  }

  if (method === 'POST' && path === '/api/v2/commerce/orders') {
    const rawLines = Array.isArray(body.lines) ? (body.lines as Array<{ sku_id: string; qty: number; manual_unit_price_minor?: number }>) : [];
    const lines: CommerceOrderLineInput[] = rawLines
      .map((l): CommerceOrderLineInput | null => {
        const sku = skus.find((s) => s.id === l.sku_id);
        if (!sku) return null;
        const promoManualMinor =
          l.manual_unit_price_minor !== undefined
            ? l.manual_unit_price_minor
            : sku.promo_price && sku.promo_price > 0 && sku.promo_price < Number(sku.sell_price || 0)
              ? Math.round(sku.promo_price * 100)
              : undefined;
        return {
          sku_id: sku.id,
          sku_name: sku.name,
          category: sku.category,
          qty: Number(l.qty || 1),
          base_sell_price_minor: Math.round(Number(sku.sell_price || 0) * 100),
          unit_cost_minor: Math.round(Number(sku.cost_price || 0) * 100),
          tax_ty_cd: sku.tax_ty_cd || 'B',
          tax_inclusive: true,
          manual_unit_price_minor: promoManualMinor,
        };
      })
      .filter((x): x is CommerceOrderLineInput => Boolean(x));
    const coupon = body.coupon_code
      ? doc.coupons.find((c) => c.coupon_code === String(body.coupon_code).trim().toUpperCase()) || null
      : null;
    const level = body.price_level_id
      ? doc.price_levels.find((l) => l.id === body.price_level_id) || null
      : null;
    const quote = priceCommerceOrderLines({
      business_id: businessId,
      as_of_date: asOf,
      lines,
      price_level: level,
      sku_tiers: doc.sku_prices,
      customer_prices: doc.customer_prices,
      promotions: doc.promotions,
      coupon,
      max_line_discount_bps: 3000,
      promo_stack_allowed: true,
    });
    const orderId = nextId('cord');
    const order: CommerceOrderRecord & { lines?: NodeCommerceOrderLine[] } = {
      id: orderId,
      business_id: businessId,
      branch_id: 'main',
      warehouse_id: 'default',
      order_no: `ORD-${Date.now().toString(36).toUpperCase()}`,
      channel: (String(body.channel || 'RETAIL').toUpperCase() as CommerceOrderChannel) || 'RETAIL',
      order_date: typeof body.order_date === 'string' && body.order_date ? body.order_date : todayIso(),
      customer_id: body.customer_id ? String(body.customer_id) : null,
      customer_name: body.customer_name ? String(body.customer_name) : null,
      price_level_id: level?.id || null,
      territory_id: body.territory_id ? String(body.territory_id) : null,
      rep_id: body.rep_id ? String(body.rep_id) : null,
      coupon_id: coupon?.id || null,
      coupon_code: coupon?.coupon_code || null,
      payment_method: String(body.payment_method || 'cash'),
      status: 'COMPLETED',
      fulfillment_status: body.immediate_fulfillment ? 'FULFILLED' : 'PENDING',
      pick_list_id: null,
      ar_invoice_id: null,
      gross_subtotal_minor: quote.gross_subtotal_minor,
      tier_discount_minor: quote.tier_discount_minor,
      promo_discount_minor: quote.promo_discount_minor,
      coupon_discount_minor: quote.coupon_discount_minor,
      loyalty_redeemed_points: 0,
      loyalty_redeem_minor: 0,
      gift_card_applied_minor: 0,
      layaway_applied_minor: 0,
      taxable_minor: quote.taxable_minor,
      tax_minor: quote.tax_minor,
      total_minor: quote.total_minor,
      cash_settled_minor: quote.total_minor,
      cogs_minor: quote.cogs_minor,
      gross_margin_minor: quote.gross_margin_minor,
      loyalty_earned_points: Math.floor(quote.total_minor / 10000),
      commission_minor: 0,
      journal_id: null,
      lines: quote.lines.map((l, idx) => ({ ...l, id: nextId('col'), order_id: orderId, line_no: idx + 1 })),
    };
    doc.orders = [order, ...doc.orders];
    await saveNodeCommerceDoc(kv, businessId, doc);
    return { status: 201, payload: { ok: true, order } };
  }

  const fulfillMatch = /^\/api\/v2\/commerce\/orders\/([^/]+)\/fulfill$/.exec(path);
  if (method === 'POST' && fulfillMatch) {
    const orderId = decodeURIComponent(fulfillMatch[1]);
    const existingOrder = doc.orders.find((o) => o.id === orderId);
    if (!existingOrder) {
      return { status: 404, payload: { error: { code: 'ORDER_NOT_FOUND', message: 'Commerce order not found.' } } };
    }
    const mode = body.mode === 'CREATE_PICK_LIST' ? 'CREATE_PICK_LIST' : 'COUNTER_HANDOVER';
    const nextStatus = mode === 'CREATE_PICK_LIST' ? 'PICKING' : 'FULFILLED';
    const pickListId = mode === 'CREATE_PICK_LIST' ? nextId('pick') : null;
    doc.orders = doc.orders.map((o) =>
      o.id === orderId ? { ...o, fulfillment_status: nextStatus, pick_list_id: pickListId || o.pick_list_id } : o
    );
    await saveNodeCommerceDoc(kv, businessId, doc);
    return { status: 200, payload: { ok: true, order_id: orderId, fulfillment_status: nextStatus, pick_list_id: pickListId } };
  }

  if (method === 'GET' && path === '/api/v2/commerce/return-reasons') {
    return {
      status: 200,
      payload: {
        ok: true,
        reason_codes: [
          {
            id: `rr_cmi_${businessId}`,
            business_id: businessId,
            reason_code: 'CUSTOMER_CHANGE_MIND',
            label: 'Customer Return (Resalable)',
            restock_allowed: 1,
            requires_inspection: 0,
            shrinkage_account_code: '5105',
            kra_rfd_rsn_cd: '01',
            effective_from: '2025-01-01',
            verification_status: 'NEEDS_VERIFICATION',
            active: 1,
          },
          {
            id: `rr_dmg_${businessId}`,
            business_id: businessId,
            reason_code: 'DAMAGED',
            label: 'Damaged / Spoiled Goods',
            restock_allowed: 0,
            requires_inspection: 1,
            shrinkage_account_code: '5105',
            kra_rfd_rsn_cd: '03',
            effective_from: '2025-01-01',
            verification_status: 'NEEDS_VERIFICATION',
            active: 1,
          },
        ],
      },
    };
  }

  if (method === 'GET' && path === '/api/v2/commerce/returns') {
    return { status: 200, payload: { ok: true, returns: doc.returns } };
  }

  if (method === 'POST' && path === '/api/v2/commerce/returns') {
    const ret: CommerceReturnExchangeRecord = {
      id: nextId('ret'),
      business_id: businessId,
      branch_id: 'main',
      warehouse_id: 'default',
      return_no: `RET-${Date.now().toString(36).toUpperCase()}`,
      return_kind: body.return_kind === 'EXCHANGE' ? 'EXCHANGE' : 'RETURN',
      return_date: typeof body.return_date === 'string' && body.return_date ? body.return_date : todayIso(),
      original_order_id: body.original_order_id ? String(body.original_order_id) : null,
      customer_id: body.customer_id ? String(body.customer_id) : null,
      reason_code: String(body.reason_code || 'CUSTOMER_CHANGE_MIND'),
      kra_rfd_rsn_cd: '01',
      refund_method: String(body.refund_method || 'cash'),
      return_subtotal_minor: 0,
      return_tax_minor: 0,
      return_total_minor: 0,
      restock_cost_minor: 0,
      shrinkage_cost_minor: 0,
      exchange_total_minor: 0,
      exchange_tax_minor: 0,
      exchange_cogs_minor: 0,
      net_settlement_minor: 0,
      settlement_direction: 'REFUND_TO_CUSTOMER',
      journal_id: null,
    };
    doc.returns = [ret, ...doc.returns];
    await saveNodeCommerceDoc(kv, businessId, doc);
    return { status: 201, payload: { ok: true, return_record: ret } };
  }

  if (method === 'GET' && path === '/api/v2/commerce/territories') {
    return { status: 200, payload: { ok: true, territories: doc.territories } };
  }

  if (method === 'POST' && path === '/api/v2/commerce/territories') {
    const t: SalesTerritoryRecord = {
      id: nextId('terr'),
      business_id: businessId,
      branch_id: 'main',
      territory_code: String(body.territory_code || '').trim().toUpperCase(),
      name: String(body.name || '').trim(),
      county: body.county ? String(body.county) : null,
      region: body.region ? String(body.region) : null,
      active: 1,
    };
    doc.territories = [t, ...doc.territories];
    await saveNodeCommerceDoc(kv, businessId, doc);
    return { status: 201, payload: { ok: true, territory: t } };
  }

  if (method === 'GET' && path === '/api/v2/commerce/reps') {
    return { status: 200, payload: { ok: true, reps: doc.reps } };
  }

  if (method === 'POST' && path === '/api/v2/commerce/reps') {
    const r: SalesRepRecord = {
      id: nextId('rep'),
      business_id: businessId,
      branch_id: 'main',
      rep_code: String(body.rep_code || '').trim().toUpperCase(),
      full_name: String(body.full_name || '').trim(),
      phone: body.phone ? String(body.phone) : null,
      territory_id: body.territory_id ? String(body.territory_id) : null,
      default_price_level_id: body.default_price_level_id ? String(body.default_price_level_id) : null,
      active: 1,
    };
    doc.reps = [r, ...doc.reps];
    await saveNodeCommerceDoc(kv, businessId, doc);
    return { status: 201, payload: { ok: true, rep: r } };
  }

  if (method === 'GET' && path === '/api/v2/commerce/commission-rules') {
    return { status: 200, payload: { ok: true, rules: doc.commission_rules } };
  }

  if (method === 'POST' && path === '/api/v2/commerce/commission-rules') {
    const rule: CommissionRuleRecord = {
      id: nextId('crule'),
      business_id: businessId,
      branch_id: 'main',
      rule_name: String(body.rule_name || 'Standard Commission'),
      rep_id: body.rep_id ? String(body.rep_id) : null,
      territory_id: body.territory_id ? String(body.territory_id) : null,
      rate_bps: Math.max(0, Math.trunc(Number(body.rate_bps || 200))),
      basis: body.basis === 'GROSS_MARGIN' ? 'GROSS_MARGIN' : 'NET_SALES',
      min_margin_bps: Math.max(0, Math.trunc(Number(body.min_margin_bps || 0))),
      effective_from: typeof body.effective_from === 'string' && body.effective_from ? body.effective_from : todayIso(),
      verification_status: 'VERIFIED',
      active: 1,
    };
    doc.commission_rules = [rule, ...doc.commission_rules];
    await saveNodeCommerceDoc(kv, businessId, doc);
    return { status: 201, payload: { ok: true, rule } };
  }

  if (method === 'GET' && path === '/api/v2/commerce/commissions') {
    return { status: 200, payload: { ok: true, commissions: doc.commissions } };
  }

  if (method === 'GET' && path === '/api/v2/commerce/van-routes') {
    return { status: 200, payload: { ok: true, routes: doc.van_routes } };
  }

  if (method === 'POST' && path === '/api/v2/commerce/van-routes') {
    const rt: VanRouteRecord = {
      id: nextId('vrt'),
      business_id: businessId,
      branch_id: 'main',
      route_code: String(body.route_code || '').trim().toUpperCase(),
      name: String(body.name || '').trim(),
      vehicle_plate: body.vehicle_plate ? String(body.vehicle_plate) : null,
      territory_id: body.territory_id ? String(body.territory_id) : null,
      rep_id: body.rep_id ? String(body.rep_id) : null,
      active: 1,
    };
    doc.van_routes = [rt, ...doc.van_routes];
    await saveNodeCommerceDoc(kv, businessId, doc);
    return { status: 201, payload: { ok: true, route: rt } };
  }

  if (method === 'GET' && path === '/api/v2/commerce/van-loads') {
    return { status: 200, payload: { ok: true, loads: doc.van_loads, van_sales: doc.van_sales } };
  }

  if (method === 'GET' && path === '/api/v2/commerce/reports/gross-margin') {
    const aggMap = new Map<string, SkuSalesAggInput>();
    for (const o of doc.orders) {
      for (const l of o.lines || []) {
        const cur = aggMap.get(l.sku_id) || {
          sku_id: l.sku_id,
          sku_name: l.sku_name,
          category: l.category,
          units_sold: 0,
          gross_revenue_minor: 0,
          discounts_minor: 0,
          returns_minor: 0,
          tax_minor: 0,
          cogs_minor: 0,
        };
        cur.units_sold += Number(l.qty || 0);
        cur.gross_revenue_minor += Number(l.base_unit_price_minor || 0) * Number(l.qty || 0);
        cur.discounts_minor += Number(l.tier_discount_minor || 0) + Number(l.promo_discount_minor || 0);
        cur.tax_minor += Number(l.tax_minor || 0);
        cur.cogs_minor += Number(l.cogs_minor || 0);
        aggMap.set(l.sku_id, cur);
      }
    }
    const { rows, summary } = computeGrossMarginReport([...aggMap.values()]);
    return { status: 200, payload: { ok: true, rows, summary } };
  }

  if (method === 'GET' && path === '/api/v2/commerce/reports/category-profitability') {
    const aggList: SkuSalesAggInput[] = [];
    for (const o of doc.orders) {
      for (const l of o.lines || []) {
        aggList.push({
          sku_id: l.sku_id,
          sku_name: l.sku_name,
          category: l.category,
          units_sold: Number(l.qty || 0),
          gross_revenue_minor: Number(l.base_unit_price_minor || 0) * Number(l.qty || 0),
          discounts_minor: Number(l.tier_discount_minor || 0) + Number(l.promo_discount_minor || 0),
          returns_minor: 0,
          tax_minor: Number(l.tax_minor || 0),
          cogs_minor: Number(l.cogs_minor || 0),
        });
      }
    }
    return { status: 200, payload: { ok: true, categories: computeCategoryProfitabilityReport(aggList) } };
  }

  if (method === 'GET' && path === '/api/v2/commerce/reports/basket-analysis') {
    const orderLines: BasketOrderLineInput[] = [];
    for (const o of doc.orders) {
      for (const l of o.lines || []) {
        orderLines.push({
          order_id: o.id,
          order_total_minor: Number(o.total_minor || 0),
          sku_id: l.sku_id,
          sku_name: l.sku_name,
          qty: Number(l.qty || 1),
        });
      }
    }
    return { status: 200, payload: { ok: true, report: computeBasketAnalysisReport(orderLines) } };
  }

  return { status: 404, payload: { error: { code: 'NOT_FOUND', message: `Route ${method} ${path} not found.` } } };
}
