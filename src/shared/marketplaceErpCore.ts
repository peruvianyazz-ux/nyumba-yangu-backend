import type {
  AccountBalanceRollup,
  AdminSaasExpense,
  AffiliateAttributionRecord,
  BusinessSubscriptionPayment,
  CoaAccount,
  JournalEntryRecord,
  LocalEvent,
  MarketplaceFulfillmentMode,
  MarketplaceOrder,
  MarketplaceOrderItem,
  MarketplaceOrderPaymentMethod,
  MarketplaceStoreDirectoryEntry,
  MpesaPaymentRecord,
  PlatformPricingConfig,
  SponsoredAd,
  VendorListing,
  VendorProfile,
  VendorSku,
} from './types.ts';
import {
  buildBalancedJournalEntry,
  buildStatementsFromBalances,
  periodYmFromDate,
  seedAdminSaasChartOfAccounts,
  applyJournalToBalances,
} from './erpAccounting.ts';
import { normalizeBusinessVerticalId } from './businessVerticals.ts';
import type { VendorUsageSummaryInput } from './adminBilling.ts';
import { resolveEffectiveBusinessEntitlements } from './subscriptionEntitlements.ts';
import { computePlatformSaaSMetrics } from './platformSaaSMetrics.ts';

function round2(val: number): number {
  return Math.round((Number(val || 0) + Number.EPSILON) * 100) / 100;
}

export function normalizeStoreSlug(raw: unknown, fallbackName?: string, fallbackUid?: string): string {
  const candidate = String(raw || fallbackName || fallbackUid || 'store')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '')
    .slice(0, 48);
  return candidate || 'store';
}

export function generateShortCode(prefix: 'ORD' | 'CLM', randomSuffix?: string): string {
  const charset = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  if (randomSuffix && /^[A-Z0-9]{4,8}$/i.test(randomSuffix)) {
    return `${prefix}-${randomSuffix.toUpperCase()}`;
  }
  let code = '';
  const bytes = new Uint8Array(6);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 6; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  }
  for (let i = 0; i < 6; i += 1) {
    code += charset[bytes[i] % charset.length];
  }
  return `${prefix}-${code}`;
}

export function hashShopperIdentifier(raw: string): string {
  const clean = String(raw || '').trim().toLowerCase();
  if (!clean) return 'anon_shopper';
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < clean.length; i += 1) {
    const c = clean.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ c, 0x85ebca6b) >>> 0;
  }
  return `shp_${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
}

export function extractPromoFromCustomFields(skuOrListing: {
  price?: number;
  sell_price?: number;
  custom_fields?: Record<string, string>;
}): {
  promoPrice?: number;
  discountPct?: number;
  promoEndsAt?: string;
} {
  const cf = skuOrListing.custom_fields || {};
  const listPrice = Number(skuOrListing.price ?? skuOrListing.sell_price ?? 0);
  const rawPromo = Number(cf.promo_price || cf.flash_price || cf.deal_price || 0);
  const rawPct = Number(cf.discount_pct || cf.promo_discount_pct || 0);
  const endsAt = String(cf.promo_ends_at || cf.flash_ends_at || '').trim() || undefined;

  if (Number.isFinite(rawPromo) && rawPromo > 0 && listPrice > rawPromo) {
    const pct = Math.max(1, Math.min(95, Math.round(((listPrice - rawPromo) / listPrice) * 100)));
    return { promoPrice: round2(rawPromo), discountPct: pct, promoEndsAt: endsAt };
  }
  if (Number.isFinite(rawPct) && rawPct >= 1 && rawPct <= 90 && listPrice > 0) {
    const computed = round2(listPrice * (1 - rawPct / 100));
    return { promoPrice: computed, discountPct: Math.round(rawPct), promoEndsAt: endsAt };
  }
  return {};
}

export function buildStorefrontDirectoryAndDeals(opts: {
  vendors: Array<{
    uid: string;
    username: string;
    profile: VendorProfile | null;
    hasDarajaStk?: boolean;
  }>;
  listings: VendorListing[];
  ads: SponsoredAd[];
  q?: string;
  category?: string;
  county?: string;
  town?: string;
  dealsOnly?: boolean;
}): {
  stores: MarketplaceStoreDirectoryEntry[];
  listings: VendorListing[];
  flash_deals: VendorListing[];
  ads: SponsoredAd[];
} {
  const vendorByUid = new Map(opts.vendors.map((v) => [v.uid, v]));
  const slugByUid = new Map<string, string>();
  const usedSlugs = new Set<string>();

  for (const v of opts.vendors) {
    const base = normalizeStoreSlug(v.profile?.store_slug, v.profile?.shop_name || v.username, v.uid);
    let unique = base;
    if (usedSlugs.has(unique)) {
      unique = `${base.slice(0, 40)}-${v.uid.slice(0, 5).toLowerCase()}`;
    }
    usedSlugs.add(unique);
    slugByUid.set(v.uid, unique);
  }

  const todayIso = new Date().toISOString().slice(0, 10);
  const enrichedListings = opts.listings.map((l) => {
    const v = vendorByUid.get(l.vendor_uid);
    const slug = l.store_slug || slugByUid.get(l.vendor_uid) || normalizeStoreSlug(l.shop_name, l.vendor_username, l.vendor_uid);
    const promo = extractPromoFromCustomFields({ price: l.price, custom_fields: l.custom_fields });
    const rawEndsAt = l.promo_ends_at || promo.promoEndsAt;
    const isExpired = Boolean(rawEndsAt && /^\d{4}-\d{2}-\d{2}/.test(rawEndsAt) && rawEndsAt.slice(0, 10) < todayIso);
    const promoPrice =
      !isExpired && l.promo_price && l.promo_price > 0 && l.promo_price < l.price
        ? l.promo_price
        : !isExpired && promo.promoPrice && promo.promoPrice < l.price
          ? promo.promoPrice
          : undefined;
    const promoPct = promoPrice
      ? l.promo_discount_pct && l.promo_discount_pct > 0
        ? l.promo_discount_pct
        : promo.discountPct || Math.max(1, Math.min(95, Math.round(((l.price - promoPrice) / l.price) * 100)))
      : undefined;
    const promoLabel = promoPrice
      ? l.promo_label || l.custom_fields?.promo_label || 'Offer'
      : undefined;
    return {
      ...l,
      store_slug: slug,
      affiliate_opt_in: Boolean(v?.profile?.affiliate_opt_in ?? l.affiliate_opt_in),
      ...(promoPrice ? { promo_price: promoPrice } : { promo_price: undefined }),
      ...(promoPct ? { promo_discount_pct: promoPct } : { promo_discount_pct: undefined }),
      ...(promoLabel ? { promo_label: promoLabel } : { promo_label: undefined }),
      ...(promoPrice && rawEndsAt ? { promo_ends_at: rawEndsAt } : { promo_ends_at: undefined }),
    };
  });

  const qLower = String(opts.q || '').trim().toLowerCase();
  const qTokens = qLower ? qLower.split(/\s+/).filter(Boolean) : [];
  const catLower = String(opts.category || '').trim().toLowerCase();
  const countyLower = String(opts.county || '').trim().toLowerCase();
  const townLower = String(opts.town || '').trim().toLowerCase();

  const scoreListingRelevance = (l: VendorListing): number => {
    if (!qTokens.length) return 0;
    const title = String(l.product || '').toLowerCase();
    const brandCat = `${l.brand || ''} ${l.shelf_category || ''} ${l.department || ''} ${l.category || ''} ${l.business_type || ''} ${l.item_mode || ''}`.toLowerCase();
    let score = 0;
    if (title.startsWith(qLower)) score += 100;
    else if (title.includes(qLower)) score += 70;
    for (const tok of qTokens) {
      if (title.includes(tok)) score += 30;
      else if (brandCat.includes(tok)) score += 15;
      else score += 5;
    }
    return score;
  };

  const filteredListings = enrichedListings
    .filter((l) => {
      if (opts.dealsOnly && !(l.promo_price && l.promo_price < l.price)) return false;
      if (catLower && catLower !== 'all') {
        const cat = String(l.category || '').toLowerCase();
        const bt = String(l.business_type || '').toLowerCase();
        if (!cat.includes(catLower) && !bt.includes(catLower)) return false;
      }
      if (countyLower && countyLower !== 'all' && String(l.county || '').toLowerCase() !== countyLower) {
        return false;
      }
      if (townLower && !String(l.town || '').toLowerCase().includes(townLower)) {
        return false;
      }
      if (qTokens.length > 0) {
        const customText = l.custom_fields ? Object.values(l.custom_fields).join(' ') : '';
        const hay = `${l.product} ${l.brand || ''} ${l.shelf_category || ''} ${l.department || ''} ${l.category} ${l.business_type || ''} ${l.item_mode || ''} ${l.shop_name} ${l.county} ${l.town} ${l.specs || ''} ${customText}`.toLowerCase();
        if (!qTokens.every((tok) => hay.includes(tok))) return false;
      }
      return true;
    })
    .sort((a, b) => (qTokens.length > 0 ? scoreListingRelevance(b) - scoreListingRelevance(a) : 0));

  const flashDeals = filteredListings
    .filter((l) => Boolean(l.promo_price && l.promo_price < l.price))
    .slice(0, 48);

  const countByUid = new Map<string, { listings: number; deals: number }>();
  for (const l of enrichedListings) {
    const cur = countByUid.get(l.vendor_uid) || { listings: 0, deals: 0 };
    cur.listings += 1;
    if (l.promo_price && l.promo_price < l.price) cur.deals += 1;
    countByUid.set(l.vendor_uid, cur);
  }

  const stores: MarketplaceStoreDirectoryEntry[] = opts.vendors
    .filter((v) => v.profile && (countByUid.get(v.uid)?.listings || 0) > 0)
    .map((v) => {
      const p = v.profile!;
      const counts = countByUid.get(v.uid) || { listings: 0, deals: 0 };
      return {
        business_id: v.uid,
        shop_name: p.shop_name || v.username,
        store_slug: slugByUid.get(v.uid) || normalizeStoreSlug(p.store_slug, p.shop_name, v.uid),
        business_type: normalizeBusinessVerticalId(p.business_type),
        county: p.county,
        town: p.town,
        exact_location: p.exact_location,
        contact_info: p.contact_info,
        icon: p.icon,
        banner_image_url: p.banner_image_url,
        affiliate_opt_in: Boolean(p.affiliate_opt_in),
        affiliate_commission_rate: Math.max(0, Number(p.affiliate_commission_rate ?? (p.affiliate_opt_in ? 5 : 0))),
        local_delivery_enabled: Boolean(p.local_delivery_enabled),
        local_delivery_fee_kes: Math.max(0, Number(p.local_delivery_fee_kes ?? 0)),
        has_daraja_stk: Boolean(v.hasDarajaStk),
        mpesa_till_or_paybill: p.mpesa_till_or_paybill,
        listing_count: counts.listings,
        flash_deal_count: counts.deals,
      };
    })
    .filter((st) => {
      if (countyLower && countyLower !== 'all' && st.county.toLowerCase() !== countyLower) return false;
      if (townLower && !st.town.toLowerCase().includes(townLower)) return false;
      if (qTokens.length > 0) {
        const hay = `${st.shop_name} ${st.business_type} ${st.county} ${st.town} ${st.exact_location || ''}`.toLowerCase();
        if (!qTokens.every((tok) => hay.includes(tok)) && !filteredListings.some((l) => l.vendor_uid === st.business_id)) {
          return false;
        }
      }
      return true;
    })
    .sort((a, b) => {
      if (a.flash_deal_count !== b.flash_deal_count) return b.flash_deal_count - a.flash_deal_count;
      return b.listing_count - a.listing_count;
    });

  return {
    stores,
    listings: filteredListings.slice(0, 240),
    flash_deals: flashDeals,
    ads: opts.ads.slice(0, 40),
  };
}

export function buildVendorOrderFromCatalog(opts: {
  businessId: string;
  shopName: string;
  storeSlug: string;
  vendorProfile: VendorProfile | null;
  skus: VendorSku[];
  requestedItems: Array<{ sku_id: string; qty: number }>;
  shopperName: string;
  shopperPhone: string;
  fulfillmentMode: MarketplaceFulfillmentMode;
  deliveryAddress?: string;
  paymentMethod: MarketplaceOrderPaymentMethod;
  sourceSurface: string;
  referralTag?: string;
  parentCheckoutId?: string;
  nowIso: string;
}): {
  order: MarketplaceOrder;
  attribution: AffiliateAttributionRecord;
} {
  const skuById = new Map(opts.skus.map((s) => [s.id, s]));
  const items: MarketplaceOrderItem[] = [];
  let subtotal = 0;
  let totalDiscount = 0;

  for (const req of opts.requestedItems) {
    const sku = skuById.get(String(req.sku_id || '').trim());
    if (!sku) continue;
    const qty = Math.max(0.1, Math.min(1000, round2(Number(req.qty || 1))));
    const basePrice = Math.max(0, round2(Number(sku.sell_price || 0)));
    const promo = extractPromoFromCustomFields({
      sell_price: basePrice,
      custom_fields: sku.custom_fields,
    });
    const effectiveUnit = promo.promoPrice && promo.promoPrice < basePrice ? promo.promoPrice : basePrice;
    const lineTotal = round2(effectiveUnit * qty);
    subtotal = round2(subtotal + basePrice * qty);
    totalDiscount = round2(totalDiscount + Math.max(0, (basePrice - effectiveUnit) * qty));
    items.push({
      sku_id: sku.id,
      listing_id: `${opts.businessId}:${sku.id}`,
      product_name: sku.name,
      unit: sku.unit || 'unit(s)',
      qty,
      unit_price_kes: basePrice,
      ...(promo.promoPrice ? { promo_price_kes: promo.promoPrice } : {}),
      line_total_kes: lineTotal,
      ...(sku.image_url ? { image_url: sku.image_url } : {}),
    });
  }

  if (!items.length) {
    throw new Error(`No valid items found for store ${opts.shopName}`);
  }

  const deliveryFee =
    opts.fulfillmentMode === 'LOCAL_DELIVERY' && opts.vendorProfile?.local_delivery_enabled
      ? Math.max(0, round2(Number(opts.vendorProfile.local_delivery_fee_kes || 0)))
      : 0;
  const orderTotal = round2(Math.max(0, subtotal - totalDiscount) + deliveryFee);
  const orderCode = generateShortCode('ORD');
  const shopperHash = hashShopperIdentifier(opts.shopperPhone || opts.shopperName);
  const commissionRate = opts.vendorProfile?.affiliate_opt_in
    ? Math.max(0, Math.min(35, Number(opts.vendorProfile.affiliate_commission_rate ?? 5)))
    : 0;

  const order: MarketplaceOrder = {
    id: `mord_${Date.now().toString(36)}_${orderCode.slice(-4)}`,
    order_code: orderCode,
    parent_checkout_id: opts.parentCheckoutId,
    business_id: opts.businessId,
    shop_name: opts.shopName,
    store_slug: opts.storeSlug,
    shopper_hash: shopperHash,
    shopper_name: opts.shopperName.slice(0, 60),
    shopper_phone: opts.shopperPhone.slice(0, 24),
    fulfillment_mode: opts.fulfillmentMode,
    delivery_address: opts.deliveryAddress?.slice(0, 160),
    payment_method: opts.paymentMethod,
    payment_status:
      opts.paymentMethod === 'VENDOR_MPESA_STK' ? 'STK_PENDING_VENDOR_DIRECT' : 'PAY_VENDOR_AT_COUNTER',
    subtotal_kes: subtotal,
    discount_kes: totalDiscount,
    total_kes: orderTotal,
    items,
    status: 'NEW',
    source_surface: opts.sourceSurface,
    referral_tag: opts.referralTag,
    created_at: opts.nowIso,
    updated_at: opts.nowIso,
  };

  const attribution: AffiliateAttributionRecord = {
    id: `attr_${Date.now().toString(36)}_${orderCode.slice(-4)}`,
    code: orderCode,
    code_type: 'ORDER',
    shopper_hash: shopperHash,
    business_id: opts.businessId,
    shop_name: opts.shopName,
    sku_id: items[0]?.sku_id,
    sku_name: items.length === 1 ? items[0]?.product_name : `${items[0]?.product_name} (+${items.length - 1})`,
    discovery_timestamp: opts.nowIso,
    source_surface: opts.sourceSurface,
    referral_tag: opts.referralTag,
    discount_pct: subtotal > 0 ? round2((totalDiscount / subtotal) * 100) : 0,
    discount_kes: totalDiscount,
    order_total_kes: orderTotal,
    status: 'CLAIMED',
    commission_rate_pct: commissionRate,
    commission_amount_kes: 0,
    created_at: opts.nowIso,
  };

  return { order, attribution };
}

export function buildAdminSaasErpSummary(opts: {
  periodYm: string;
  subscriptionPayments: BusinessSubscriptionPayment[];
  mpesaPayments: MpesaPaymentRecord[];
  attributions: AffiliateAttributionRecord[];
  expenses: AdminSaasExpense[];
  vendorsInput: VendorUsageSummaryInput[];
  pricing: PlatformPricingConfig;
  events?: LocalEvent[];
  nowIso: string;
}) {
  const coa: CoaAccount[] = seedAdminSaasChartOfAccounts('__platform_admin__');
  const journals: JournalEntryRecord[] = [];
  let balances: AccountBalanceRollup[] = [];

  const pushJournal = (j: JournalEntryRecord) => {
    journals.push(j);
    balances = applyJournalToBalances(balances, j, coa);
  };

  let posSubMrr = 0;
  let marketSyncRev = 0;
  let etimsAddonRev = 0;
  let adEventRev = 0;
  let affiliateRev = 0;
  let deferredLiability = 0;

  for (const p of opts.subscriptionPayments) {
    if (p.status !== 'paid') continue;
    const amt = Math.max(0, round2(Number(p.amount_kes || 0)));
    if (amt <= 0) continue;
    const dateStr = (p.paid_at || p.created_at || opts.nowIso).slice(0, 10);
    if (p.payment_purpose === 'ETIMS_ADDON') {
      etimsAddonRev = round2(etimsAddonRev + amt);
      pushJournal(
        buildBalancedJournalEntry({
          id: `adm_sub_${p.id}`,
          business_id: '__platform_admin__',
          entry_date: dateStr,
          source_type: 'SAAS_BILLING',
          source_id: p.id,
          memo: `eTIMS Add-On · ${p.shop_name || p.username}`,
          lines: [
            { account_code: '1010', debit_kes: amt, credit_kes: 0, line_memo: p.method },
            { account_code: '4030', debit_kes: 0, credit_kes: amt, line_memo: 'eTIMS Add-On revenue' },
          ],
        })
      );
    } else {
      const mrrPortion = round2(amt * 0.8);
      const syncPortion = round2(amt * 0.2);
      posSubMrr = round2(posSubMrr + mrrPortion);
      marketSyncRev = round2(marketSyncRev + syncPortion);
      const annualDeferral = p.billing === 'annual' ? round2(amt * 0.5) : 0;
      deferredLiability = round2(deferredLiability + annualDeferral);
      const recRev = round2(amt - annualDeferral);
      const recMrr = round2(recRev * 0.8);
      const recSync = round2(recRev - recMrr);
      const lines = [
        { account_code: '1010', debit_kes: amt, credit_kes: 0, line_memo: `${p.tier}/${p.billing}` },
        ...(recMrr > 0 ? [{ account_code: '4010', debit_kes: 0, credit_kes: recMrr, line_memo: 'POS Subscription MRR' }] : []),
        ...(recSync > 0 ? [{ account_code: '4020', debit_kes: 0, credit_kes: recSync, line_memo: 'Marketplace Sync Revenue' }] : []),
        ...(annualDeferral > 0 ? [{ account_code: '2310', debit_kes: 0, credit_kes: annualDeferral, line_memo: 'Deferred annual sub liability' }] : []),
      ];
      if (lines.length >= 2) {
        pushJournal(
          buildBalancedJournalEntry({
            id: `adm_sub_${p.id}`,
            business_id: '__platform_admin__',
            entry_date: dateStr,
            source_type: 'SAAS_BILLING',
            source_id: p.id,
            memo: `SaaS ${p.tier} (${p.billing}) · ${p.shop_name || p.username}`,
            lines,
          })
        );
      }
    }
  }

  for (const mp of opts.mpesaPayments) {
    if (mp.status !== 'completed') continue;
    const amt = Math.max(0, round2(Number(mp.amount || 0)));
    if (amt <= 0) continue;
    adEventRev = round2(adEventRev + amt);
    pushJournal(
      buildBalancedJournalEntry({
        id: `adm_mp_${mp.checkout_request_id}`,
        business_id: '__platform_admin__',
        entry_date: (mp.updated || mp.created || opts.nowIso).slice(0, 10),
        source_type: 'SAAS_BILLING',
        source_id: mp.checkout_request_id,
        memo: `${mp.payment_purpose || 'AD_PROMOTION'} · ${mp.mpesa_receipt || mp.checkout_request_id}`,
        lines: [
          { account_code: '1010', debit_kes: amt, credit_kes: 0, line_memo: 'Platform M-Pesa collection' },
          { account_code: '4040', debit_kes: 0, credit_kes: amt, line_memo: 'Ad & Event Promo revenue' },
        ],
      })
    );
  }

  for (const attr of opts.attributions) {
    if (attr.status !== 'REDEEMED_AND_PAID' || attr.commission_amount_kes <= 0) continue;
    const amt = round2(attr.commission_amount_kes);
    affiliateRev = round2(affiliateRev + amt);
    pushJournal(
      buildBalancedJournalEntry({
        id: `adm_aff_${attr.id}`,
        business_id: '__platform_admin__',
        entry_date: (attr.redeemed_at || attr.created_at || opts.nowIso).slice(0, 10),
        source_type: 'AFFILIATE',
        source_id: attr.code,
        memo: `4045 Affiliate Commission · ${attr.code} (${attr.shop_name || attr.business_id})`,
        lines: [
          { account_code: '1100', debit_kes: amt, credit_kes: 0, line_memo: `Vendor ${attr.business_id} receivable` },
          { account_code: '4045', debit_kes: 0, credit_kes: amt, line_memo: 'Affiliate commission revenue' },
        ],
      })
    );
  }

  let exp5210 = 0;
  let exp5220 = 0;
  let exp5230 = 0;
  for (const ex of opts.expenses) {
    const amt = Math.max(0, round2(Number(ex.amount_kes || 0)));
    if (amt <= 0) continue;
    if (ex.category_code === '5210') exp5210 = round2(exp5210 + amt);
    else if (ex.category_code === '5220') exp5220 = round2(exp5220 + amt);
    else exp5230 = round2(exp5230 + amt);
    pushJournal(
      buildBalancedJournalEntry({
        id: `adm_exp_${ex.id}`,
        business_id: '__platform_admin__',
        entry_date: (ex.expense_date || opts.nowIso).slice(0, 10),
        source_type: 'EXPENSE',
        source_id: ex.id,
        memo: `${ex.category_code} · ${ex.title}`,
        lines: [
          { account_code: ex.category_code, debit_kes: amt, credit_kes: 0, line_memo: ex.vendor_name || ex.title },
          { account_code: ex.payment_method === 'bank' ? '1020' : '1010', debit_kes: 0, credit_kes: amt, line_memo: 'Platform cash disbursed' },
        ],
      })
    );
  }

  const statements = buildStatementsFromBalances({
    coa,
    balances,
    periodYm: opts.periodYm,
    taxRegime: 'vat_registered',
  });

  // Churn & LTV by business_type
  const verticalStats = new Map<
    string,
    { total: number; activePaid: number; churned: number; revKes: number }
  >();
  for (const v of opts.vendorsInput) {
    if (v.admin) continue;
    const bt = normalizeBusinessVerticalId(v.vendorProfile?.business_type);
    const ent = resolveEffectiveBusinessEntitlements({
      uid: v.uid,
      username: v.username,
      admin: v.admin,
      businessType: bt,
      storedTier: v.storedTier,
      billing: v.billing,
      paidUntil: v.paidUntil,
      growthTrialStartedAt: v.growthTrialStartedAt,
      growthTrialEndsAt: v.growthTrialEndsAt,
      pricing: opts.pricing,
      override: v.override,
      skuCount: v.skuCount,
    });
    const cur = verticalStats.get(bt) || { total: 0, activePaid: 0, churned: 0, revKes: 0 };
    cur.total += 1;
    if (ent.is_paid_active || ent.comped) {
      cur.activePaid += 1;
      const spec = opts.pricing.subscription_tiers[ent.effective_tier];
      cur.revKes = round2(cur.revKes + (spec?.monthly_kes || 0));
    }
    if (ent.downgrade_stage === 'downgraded' || ent.downgrade_stage === 'grace_period') {
      cur.churned += 1;
    }
    verticalStats.set(bt, cur);
  }

  const churnByBusinessType = Array.from(verticalStats.entries())
    .map(([bt, st]) => {
      const churnPct = st.total > 0 ? round2((st.churned / st.total) * 100) : 0;
      const arpa = st.activePaid > 0 ? st.revKes / st.activePaid : 650;
      const effectiveChurn = Math.max(0.04, churnPct / 100);
      return {
        business_type: bt,
        total_vendors: st.total,
        active_paid: st.activePaid,
        churned_or_downgraded: st.churned,
        churn_pct: churnPct,
        ltv_kes: round2(arpa / effectiveChurn),
      };
    })
    .sort((a, b) => b.total_vendors - a.total_vendors);

  const totalVendors = churnByBusinessType.reduce((s, r) => s + r.total_vendors, 0);
  const totalChurned = churnByBusinessType.reduce((s, r) => s + r.churned_or_downgraded, 0);
  const overallChurn = totalVendors > 0 ? round2((totalChurned / totalVendors) * 100) : 0;
  const avgLtv =
    churnByBusinessType.length > 0
      ? round2(churnByBusinessType.reduce((s, r) => s + r.ltv_kes, 0) / churnByBusinessType.length)
      : 16250;

  const cashBal = statements.cash_flow.closing_cash_and_mpesa_kes;
  const periodBurn = Math.max(0, round2(exp5210 + exp5220 + exp5230 - (posSubMrr + marketSyncRev + etimsAddonRev + adEventRev + affiliateRev)));
  const runwayMonths = periodBurn > 0 && cashBal > 0 ? round2(cashBal / periodBurn) : null;

  const platformMetrics = computePlatformSaaSMetrics({
    periodYm: opts.periodYm,
    subscriptionPayments: opts.subscriptionPayments,
    expenses: opts.expenses,
    vendorsInput: opts.vendorsInput,
    pricing: opts.pricing,
    nowIso: opts.nowIso,
  });

  return {
    ok: true as const,
    period_ym: opts.periodYm,
    coa,
    balances,
    statements,
    revenue_streams: {
      pos_subscription_mrr_kes: posSubMrr,
      marketplace_sync_revenue_kes: marketSyncRev,
      etims_addon_revenue_kes: etimsAddonRev,
      ad_event_promo_revenue_kes: adEventRev,
      affiliate_commission_revenue_4045_kes: affiliateRev,
      deferred_subscription_liability_kes: deferredLiability,
    },
    expenses: opts.expenses,
    expense_totals: {
      infra_api_5210_kes: exp5210,
      agent_commissions_5220_kes: exp5220,
      admin_opex_5230_kes: exp5230,
    },
    saas_unit_economics: {
      overall_churn_rate_pct: overallChurn,
      avg_ltv_kes: avgLtv,
      platform_cash_balance_kes: cashBal,
      monthly_burn_kes: periodBurn,
      platform_runway_months: runwayMonths,
      churn_by_business_type: churnByBusinessType,
    },
    platform_metrics: platformMetrics,
    recent_journals: journals.sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 40),
  };
}

export function formatPeriodYm(iso?: string): string {
  return periodYmFromDate(iso);
}
