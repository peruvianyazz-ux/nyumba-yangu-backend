import {
  isEffectiveOnDate,
  resolveConsumerPublishedSkuPrice,
  resolveEffectivePriceLevel,
  resolveEffectivePublishSettings,
} from '../../../src/shared/commerce/pricingEngine.ts';
import type {
  PriceLevelRecord,
  PricePublishSettingsRecord,
  PromotionRecord,
  SkuPriceTierRecord,
} from '../../../src/shared/commerce/types.ts';
import type { VendorListing } from '../../../src/shared/types.ts';
import type { Env } from '../../index.ts';
import { ensureBusinessCoa } from '../accounting/posting.ts';
import { runBatches, todayIsoDate } from '../_shared/operationsCommon.ts';

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function resolveBestActiveCommercePromoForListing(opts: {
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
    let scopeMatches = false;
    if (promo.scope_type === 'ALL') {
      scopeMatches = true;
    } else if (promo.scope_type === 'CATEGORY') {
      scopeMatches = Boolean(scopeRefLower && catLower && (catLower === scopeRefLower || catLower.includes(scopeRefLower)));
    } else if (promo.scope_type === 'SKU') {
      scopeMatches = Boolean(
        scopeRefLower && (skuIdLower === scopeRefLower || (skuCodeLower && skuCodeLower === scopeRefLower))
      );
    } else if (promo.scope_type === 'PRICE_LEVEL') {
      scopeMatches = Boolean(
        scopeRefLower && (levelIdLower === scopeRefLower || levelCodeLower === scopeRefLower)
      );
    }
    if (!scopeMatches) continue;

    let discountMinor = 0;
    if (promo.promo_type === 'PCT_BPS' && Number(promo.discount_bps || 0) > 0) {
      discountMinor = Math.round((regularMinor * Math.min(9500, Number(promo.discount_bps))) / 10000);
    } else if (promo.promo_type === 'FIXED_MINOR' && Number(promo.discount_minor || 0) > 0) {
      discountMinor = Math.round(Number(promo.discount_minor));
    }
    if (promo.max_discount_minor !== null && promo.max_discount_minor !== undefined && promo.max_discount_minor > 0) {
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

export async function ensureCommerceCoaAccounts(
  db: Env['DB'],
  businessId: string
): Promise<void> {
  const coa = await ensureBusinessCoa(db, businessId);
  const existing = new Set(coa.map((c) => c.account_code));
  const needed: Array<
    [
      string,
      string,
      'ASSET' | 'LIABILITY' | 'REVENUE' | 'EXPENSE',
      'DEBIT' | 'CREDIT',
      string,
      string,
      string,
    ]
  > = [
    [
      '1330',
      'Van & Consignment Route Stock',
      'ASSET',
      'DEBIT',
      '1200',
      'inventory_consignment',
      '["core","commerce","van_sales"]',
    ],
    [
      '2215',
      'Sales Rep Commissions Payable',
      'LIABILITY',
      'CREDIT',
      '2200',
      'commission_payable',
      '["core","commerce","commissions"]',
    ],
    [
      '2320',
      'Gift Cards & Loyalty Liability',
      'LIABILITY',
      'CREDIT',
      '2295',
      'deferred_revenue',
      '["core","crm","gift_cards","loyalty"]',
    ],
    [
      '2330',
      'Customer Layaway & Order Deposits',
      'LIABILITY',
      'CREDIT',
      '2295',
      'deposit',
      '["core","crm","layaway","deposits"]',
    ],
    [
      '4035',
      'Promotional Discounts & Coupons',
      'REVENUE',
      'DEBIT',
      '4030',
      'contra_revenue',
      '["core","commerce","promotions"]',
    ],
    [
      '4130',
      'Inventory Count Gain & Valuation Recovery',
      'REVENUE',
      'CREDIT',
      '4100',
      'other_income',
      '["core","inventory","van_sales"]',
    ],
    [
      '5215',
      'Sales & Staff Commission Expense',
      'EXPENSE',
      'DEBIT',
      '5210',
      'selling_opex',
      '["core","commerce","commissions"]',
    ],
    [
      '5265',
      'Loyalty & Promotional Rewards Expense',
      'EXPENSE',
      'DEBIT',
      '5205',
      'selling_opex',
      '["core","crm","loyalty"]',
    ],
  ];

  const missing = needed.filter(([code]) => !existing.has(code));
  if (missing.length === 0) return;

  const nowIso = new Date().toISOString();
  await runBatches(
    db,
    missing.map(([code, name, acctType, side, parentCode, subtype, tagsJson]) =>
      db
        .prepare(
          `INSERT OR IGNORE INTO coa_accounts (
            business_id, account_code, name, account_type, normal_side, normal_balance,
            parent_code, level, subtype, vertical_tag, tags, is_system, active, is_postable, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, 3, ?, 'core', ?, 1, 1, 1, ?, ?)`
        )
        .bind(
          businessId,
          code,
          name,
          acctType,
          side,
          side,
          parentCode,
          subtype,
          tagsJson,
          nowIso,
          nowIso
        )
    )
  ).catch(() => undefined);
}

export async function syncVendorListingsForPublishSwitch(
  db: Env['DB'],
  businessId: string,
  branchId = 'main'
): Promise<{ updated_listings: number; hidden_listings: number }> {
  const asOf = todayIsoDate();
  const [settingsRes, levelsRes, tiersRes, promosRes, skusRes] = await Promise.all([
    db
      .prepare(
        `SELECT * FROM commerce_price_publish_settings
         WHERE business_id = ?
         ORDER BY effective_from DESC, updated_at DESC
         LIMIT 20`
      )
      .bind(businessId)
      .all<PricePublishSettingsRecord>()
      .catch(() => ({ results: [] as PricePublishSettingsRecord[] })),
    db
      .prepare(
        `SELECT * FROM commerce_price_levels
         WHERE business_id = ? AND active = 1
         ORDER BY is_default DESC, level_code ASC
         LIMIT 50`
      )
      .bind(businessId)
      .all<PriceLevelRecord>()
      .catch(() => ({ results: [] as PriceLevelRecord[] })),
    db
      .prepare(
        `SELECT * FROM commerce_sku_prices
         WHERE business_id = ? AND active = 1
         ORDER BY tier_min_qty ASC
         LIMIT 500`
      )
      .bind(businessId)
      .all<SkuPriceTierRecord>()
      .catch(() => ({ results: [] as SkuPriceTierRecord[] })),
    db
      .prepare(
        `SELECT * FROM commerce_promotions
         WHERE business_id = ? AND active = 1 AND start_date <= ? AND end_date >= ?
         ORDER BY priority ASC, start_date DESC
         LIMIT 100`
      )
      .bind(businessId, asOf, asOf)
      .all<PromotionRecord>()
      .catch(() => ({ results: [] as PromotionRecord[] })),
    db
      .prepare(
        `SELECT s.id, s.sku_code, s.category, s.sell_price_minor, s.promo_price_minor, s.promo_label, s.published,
                COALESCE(l.qty, 0) AS qty
         FROM vendor_skus s
         LEFT JOIN vendor_stock_levels l
           ON l.business_id = s.business_id AND l.sku_id = s.id AND l.deleted_at IS NULL
         WHERE s.business_id = ? AND s.deleted_at IS NULL
         LIMIT 400`
      )
      .bind(businessId)
      .all<{
        id: string;
        sku_code: string;
        category: string;
        sell_price_minor: number;
        promo_price_minor: number | null;
        promo_label: string | null;
        published: number;
        qty: number;
      }>()
      .catch(() => ({
        results: [] as Array<{
          id: string;
          sku_code: string;
          category: string;
          sell_price_minor: number;
          promo_price_minor: number | null;
          promo_label: string | null;
          published: number;
          qty: number;
        }>,
      })),
  ]);

  const effectiveSwitch = resolveEffectivePublishSettings(settingsRes.results || [], {
    business_id: businessId,
    branch_id: branchId,
    as_of_date: asOf,
  });
  const publishedLevel = resolveEffectivePriceLevel(levelsRes.results || [], {
    business_id: businessId,
    price_level_id: effectiveSwitch?.published_price_level_id || null,
    as_of_date: asOf,
  });

  const tiersBySku = new Map<string, SkuPriceTierRecord[]>();
  for (const t of tiersRes.results || []) {
    const arr = tiersBySku.get(t.sku_id) || [];
    arr.push(t);
    tiersBySku.set(t.sku_id, arr);
  }
  const activePromos = promosRes.results || [];

  let updatedListings = 0;
  let hiddenListings = 0;
  const nowIso = new Date().toISOString();
  const stmts: ReturnType<Env['DB']['prepare']>[] = [];

  for (const sku of skusRes.results || []) {
    const listingId = `${businessId}:${sku.id}`;
    const resolvedBase = resolveConsumerPublishedSkuPrice({
      business_id: businessId,
      base_sell_price_minor: Number(sku.sell_price_minor || 0),
      promo_price_minor: sku.promo_price_minor,
      units_remaining: Number(sku.qty || 0),
      publish_settings: effectiveSwitch,
      published_level: publishedLevel,
      sku_tiers: tiersBySku.get(sku.id) || [],
      as_of_date: asOf,
    });
    if (Number(sku.published || 0) === 0) {
      hiddenListings += 1;
      stmts.push(
        db
          .prepare('DELETE FROM vendor_listings WHERE vendor_uid = ? AND id = ?')
          .bind(businessId, listingId)
      );
    } else if (!resolvedBase.visible) {
      hiddenListings += 1;
    } else {
      updatedListings += 1;
      const regularKes = round2(resolvedBase.regular_price_minor / 100);
      const showPromo = effectiveSwitch ? Number(effectiveSwitch.publish_promo_prices ?? 1) === 1 : true;
      const commercePromo = showPromo
        ? resolveBestActiveCommercePromoForListing({
            regularPriceMinor: resolvedBase.regular_price_minor,
            skuId: sku.id,
            skuCode: sku.sku_code,
            category: sku.category,
            publishedLevel,
            promotions: activePromos,
            asOfDate: asOf,
          })
        : { promoPriceMinor: null, promoLabel: null, promoEndsAt: null };

      let finalPromoMinor = resolvedBase.promo_price_minor;
      let finalPromoLabel = sku.promo_label || null;
      let finalPromoEndsAt: string | null = null;
      if (
        commercePromo.promoPriceMinor !== null &&
        (finalPromoMinor === null || commercePromo.promoPriceMinor < finalPromoMinor)
      ) {
        finalPromoMinor = commercePromo.promoPriceMinor;
        finalPromoLabel = commercePromo.promoLabel || finalPromoLabel;
        finalPromoEndsAt = commercePromo.promoEndsAt;
      }

      const promoPriceKes = finalPromoMinor ? round2(finalPromoMinor / 100) : null;
      const promoPct =
        promoPriceKes && regularKes > promoPriceKes
          ? Math.max(1, Math.min(95, Math.round(((regularKes - promoPriceKes) / regularKes) * 100)))
          : null;

      stmts.push(
        db
          .prepare(
            `UPDATE vendor_listings
             SET price = ?, promo_price = ?, promo_label = ?, promo_discount_pct = ?, promo_ends_at = ?, updated = ?
             WHERE vendor_uid = ? AND id = ?`
          )
          .bind(
            regularKes,
            promoPriceKes,
            finalPromoLabel,
            promoPct,
            finalPromoEndsAt,
            nowIso,
            businessId,
            listingId
          )
      );
    }
  }

  if (stmts.length > 0) {
    await runBatches(db, stmts).catch(() => undefined);
  }
  await db
    .prepare(
      `INSERT INTO kv_store (key, value, updated_at)
       VALUES ('vendor:rev', '2', ?)
       ON CONFLICT(key) DO UPDATE SET
         value = CAST(COALESCE(CAST(value AS INTEGER), 1) + 1 AS TEXT),
         updated_at = excluded.updated_at`
    )
    .bind(nowIso)
    .run()
    .catch(() => undefined);

  return { updated_listings: updatedListings, hidden_listings: hiddenListings };
}

export async function applyCommercePublishFilterToListings(
  db: Env['DB'],
  listings: VendorListing[],
  asOfDate = todayIsoDate()
): Promise<VendorListing[]> {
  if (!listings || listings.length === 0) return listings;
  const bizIds = Array.from(new Set(listings.map((l) => l.vendor_uid).filter(Boolean))).slice(0, 120);
  if (bizIds.length === 0) return listings;

  const placeholders = bizIds.map(() => '?').join(', ');
  let settingsRows: PricePublishSettingsRecord[] = [];
  let levelRows: PriceLevelRecord[] = [];
  let tierRows: SkuPriceTierRecord[] = [];
  let promoRows: PromotionRecord[] = [];
  let skuRows: Array<{
    id: string;
    business_id: string;
    sku_code: string;
    category: string;
    sell_price_minor: number;
    promo_price_minor: number | null;
    promo_label: string | null;
    updated_at?: string | null;
  }> = [];

  try {
    const [sRes, lRes, tRes, pRes, kRes] = await Promise.all([
      db
        .prepare(
          `SELECT * FROM commerce_price_publish_settings
           WHERE business_id IN (${placeholders})
           ORDER BY effective_from DESC, updated_at DESC
           LIMIT 250`
        )
        .bind(...bizIds)
        .all<PricePublishSettingsRecord>(),
      db
        .prepare(
          `SELECT * FROM commerce_price_levels
           WHERE business_id IN (${placeholders}) AND active = 1
           LIMIT 300`
        )
        .bind(...bizIds)
        .all<PriceLevelRecord>(),
      db
        .prepare(
          `SELECT * FROM commerce_sku_prices
           WHERE business_id IN (${placeholders}) AND active = 1
           ORDER BY tier_min_qty ASC
           LIMIT 600`
        )
        .bind(...bizIds)
        .all<SkuPriceTierRecord>(),
      db
        .prepare(
          `SELECT * FROM commerce_promotions
           WHERE business_id IN (${placeholders}) AND active = 1 AND start_date <= ? AND end_date >= ?
           ORDER BY priority ASC, start_date DESC
           LIMIT 300`
        )
        .bind(...bizIds, asOfDate, asOfDate)
        .all<PromotionRecord>()
        .catch(() => ({ results: [] as PromotionRecord[] })),
      db
        .prepare(
          `SELECT id, business_id, sku_code, category, sell_price_minor, promo_price_minor, promo_label, updated_at
           FROM vendor_skus
           WHERE business_id IN (${placeholders}) AND deleted_at IS NULL
           LIMIT 600`
        )
        .bind(...bizIds)
        .all<{
          id: string;
          business_id: string;
          sku_code: string;
          category: string;
          sell_price_minor: number;
          promo_price_minor: number | null;
          promo_label: string | null;
          updated_at?: string | null;
        }>(),
    ]);
    settingsRows = sRes.results || [];
    levelRows = lRes.results || [];
    tierRows = tRes.results || [];
    promoRows = pRes.results || [];
    skuRows = kRes.results || [];
  } catch {
    return listings;
  }

  if (
    settingsRows.length === 0 &&
    levelRows.length === 0 &&
    tierRows.length === 0 &&
    promoRows.length === 0
  ) {
    return listings;
  }

  const settingsByBiz = new Map<string, PricePublishSettingsRecord[]>();
  for (const s of settingsRows) {
    const arr = settingsByBiz.get(s.business_id) || [];
    arr.push(s);
    settingsByBiz.set(s.business_id, arr);
  }

  const levelsByBiz = new Map<string, PriceLevelRecord[]>();
  for (const l of levelRows) {
    const arr = levelsByBiz.get(l.business_id) || [];
    arr.push(l);
    levelsByBiz.set(l.business_id, arr);
  }

  const promosByBiz = new Map<string, PromotionRecord[]>();
  for (const p of promoRows) {
    const arr = promosByBiz.get(p.business_id) || [];
    arr.push(p);
    promosByBiz.set(p.business_id, arr);
  }

  const tiersByBizSku = new Map<string, SkuPriceTierRecord[]>();
  for (const t of tierRows) {
    if (!isEffectiveOnDate(t.effective_from, t.effective_to, asOfDate)) continue;
    const key = `${t.business_id}::${t.sku_id}`;
    const arr = tiersByBizSku.get(key) || [];
    arr.push(t);
    tiersByBizSku.set(key, arr);
  }

  const skuBaseMap = new Map<
    string,
    {
      sku_code: string;
      category: string;
      sell_price_minor: number;
      promo_price_minor: number | null;
      promo_label: string | null;
      updated_at?: string | null;
    }
  >();
  for (const k of skuRows) {
    skuBaseMap.set(`${k.business_id}::${k.id}`, {
      sku_code: k.sku_code,
      category: k.category,
      sell_price_minor: Number(k.sell_price_minor || 0),
      promo_price_minor: k.promo_price_minor,
      promo_label: k.promo_label,
      updated_at: k.updated_at,
    });
  }

  const out: VendorListing[] = [];
  for (const lst of listings) {
    const bizSettings = settingsByBiz.get(lst.vendor_uid) || [];
    const activeSetting = resolveEffectivePublishSettings(bizSettings, {
      business_id: lst.vendor_uid,
      branch_id: 'main',
      as_of_date: asOfDate,
    });
    const activeLevel = activeSetting
      ? resolveEffectivePriceLevel(levelsByBiz.get(lst.vendor_uid) || [], {
          business_id: lst.vendor_uid,
          price_level_id: activeSetting.published_price_level_id || null,
          as_of_date: asOfDate,
        })
      : null;

    const prefix = `${lst.vendor_uid}:`;
    const skuId = lst.id.startsWith(prefix) ? lst.id.slice(prefix.length) : lst.id;
    const skuTiers = tiersByBizSku.get(`${lst.vendor_uid}::${skuId}`) || [];
    const baseSku = skuBaseMap.get(`${lst.vendor_uid}::${skuId}`);
    const existingPromoMinor =
      lst.promo_price && lst.promo_price > 0 && lst.promo_price < lst.price
        ? Math.round(lst.promo_price * 100)
        : null;
    const baseSellMinor =
      baseSku && baseSku.sell_price_minor > 0
        ? baseSku.sell_price_minor
        : Math.round(Number(lst.price || 0) * 100);
    const skuPromoMinor = baseSku
      ? baseSku.promo_price_minor && baseSku.promo_price_minor > 0
        ? baseSku.promo_price_minor
        : null
      : existingPromoMinor;

    const resolved = resolveConsumerPublishedSkuPrice({
      business_id: lst.vendor_uid,
      base_sell_price_minor: baseSellMinor,
      promo_price_minor: skuPromoMinor,
      units_remaining: Number(lst.units_remaining || 0),
      publish_settings: activeSetting,
      published_level: activeLevel,
      sku_tiers: skuTiers,
      as_of_date: asOfDate,
    });

    if (!resolved.visible) continue;

    const regularPriceKes = round2(resolved.regular_price_minor / 100);
    const showPromo = activeSetting ? Number(activeSetting.publish_promo_prices ?? 1) === 1 : true;
    const commercePromo = showPromo
      ? resolveBestActiveCommercePromoForListing({
          regularPriceMinor: resolved.regular_price_minor,
          skuId,
          skuCode: baseSku?.sku_code,
          category: baseSku?.category || lst.category,
          publishedLevel: activeLevel,
          promotions: promosByBiz.get(lst.vendor_uid) || [],
          asOfDate,
        })
      : { promoPriceMinor: null, promoLabel: null, promoEndsAt: null };

    let bestPromoMinor = showPromo ? resolved.promo_price_minor : null;
    let promoLabel = baseSku ? baseSku.promo_label || undefined : lst.promo_label;
    let promoEndsAt = bestPromoMinor ? lst.promo_ends_at : undefined;

    if (
      commercePromo.promoPriceMinor !== null &&
      (bestPromoMinor === null || commercePromo.promoPriceMinor < bestPromoMinor)
    ) {
      bestPromoMinor = commercePromo.promoPriceMinor;
      promoLabel = commercePromo.promoLabel || promoLabel;
      promoEndsAt = commercePromo.promoEndsAt || promoEndsAt;
    }

    const promoPriceKes =
      showPromo && bestPromoMinor !== null && bestPromoMinor > 0 && bestPromoMinor < resolved.regular_price_minor
        ? round2(bestPromoMinor / 100)
        : undefined;
    const promoPct = promoPriceKes
      ? Math.max(1, Math.min(95, Math.round(((regularPriceKes - promoPriceKes) / regularPriceKes) * 100)))
      : undefined;

    out.push({
      ...lst,
      price: regularPriceKes > 0 ? regularPriceKes : lst.price,
      ...(promoPriceKes
        ? {
            promo_price: promoPriceKes,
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
