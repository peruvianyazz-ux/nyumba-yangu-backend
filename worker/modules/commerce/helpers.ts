import {
  addIsoDays,
  asIntMinor as crmAsIntMinor,
  buildDefaultLoyaltyRule,
} from '../../../src/shared/crmSales/engine.ts';
import type { CrmPolicyRuleRow, LoyaltyRuleRow } from '../../../src/shared/crmSales/types.ts';
import {
  asIntMinor,
  resolveEffectiveCommercePolicy,
  resolveEffectiveCommissionRule,
  resolveEffectivePriceLevel,
} from '../../../src/shared/commerce/pricingEngine.ts';
import { buildCommissionAccrualJournalInput } from '../../../src/shared/commerce/accountingEngine.ts';
import type {
  CommercePolicyRuleRow,
  CommissionRuleRecord,
  CouponRecord,
  CustomerCommercialProfile,
  CustomerSpecificPriceRecord,
  PriceLevelRecord,
  PromotionRecord,
  SkuPriceTierRecord,
} from '../../../src/shared/commerce/types.ts';
import type { Env } from '../../index.ts';
import {
  buildJournalStatementsForBusiness,
  cleanText,
  nextId,
  type D1Statement,
} from '../_shared/operationsCommon.ts';

export function cleanInt(val: unknown, fallback = 0): number {
  const n = Number(val ?? fallback);
  if (!Number.isFinite(n)) return fallback;
  return Math.trunc(n);
}

export function cleanNum(val: unknown, fallback = 0): number {
  const n = Number(val ?? fallback);
  if (!Number.isFinite(n)) return fallback;
  return n;
}

export function cleanIsoDate(val: unknown, fallback: string): string {
  if (typeof val !== 'string') return fallback;
  const trimmed = val.trim().slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(trimmed) ? trimmed : fallback;
}

export function makeDocNo(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 6).toUpperCase();
  const stamp = new Date().toISOString().slice(2, 10).replace(/-/g, '');
  return `${prefix}-${stamp}-${rand}`;
}

export interface LoadedPricingContext {
  policies: CommercePolicyRuleRow[];
  priceLevels: PriceLevelRecord[];
  skuTiers: SkuPriceTierRecord[];
  promotions: PromotionRecord[];
  customerProfile: CustomerCommercialProfile | null;
  customerPrices: CustomerSpecificPriceRecord[];
  coupon: CouponRecord | null;
  customerCouponRedemptions: number;
  maxDiscountBps: number;
  promoStackAllowed: boolean;
}

export async function loadPricingContext(
  db: Env['DB'],
  opts: {
    businessId: string;
    branchId: string;
    asOfDate: string;
    customerId?: string | null;
    couponCode?: string | null;
    skuIds?: string[];
  }
): Promise<LoadedPricingContext> {
  const cleanCustId = opts.customerId || null;
  const cleanCoupon = opts.couponCode ? opts.couponCode.trim().toUpperCase() : null;

  const [
    polRes,
    lvlRes,
    tierRes,
    promoRes,
    custProfRow,
    custPricesRes,
    couponRow,
  ] = await Promise.all([
    db
      .prepare(
        `SELECT * FROM commerce_policy_rules
         WHERE business_id = ? AND active = 1
         ORDER BY effective_from DESC
         LIMIT 50`
      )
      .bind(opts.businessId)
      .all<CommercePolicyRuleRow>(),
    db
      .prepare(
        `SELECT * FROM commerce_price_levels
         WHERE business_id = ? AND active = 1 AND branch_id IN (?, 'main', '*')
         ORDER BY is_default DESC, level_code ASC
         LIMIT 50`
      )
      .bind(opts.businessId, opts.branchId)
      .all<PriceLevelRecord>(),
    db
      .prepare(
        `SELECT * FROM commerce_sku_prices
         WHERE business_id = ? AND active = 1 AND branch_id IN (?, 'main', '*')
         ORDER BY tier_min_qty DESC
         LIMIT 500`
      )
      .bind(opts.businessId, opts.branchId)
      .all<SkuPriceTierRecord>(),
    db
      .prepare(
        `SELECT * FROM commerce_promotions
         WHERE business_id = ? AND active = 1 AND branch_id IN (?, 'main', '*')
         ORDER BY priority ASC, start_date DESC
         LIMIT 150`
      )
      .bind(opts.businessId, opts.branchId)
      .all<PromotionRecord>(),
    cleanCustId
      ? db
          .prepare(
            `SELECT * FROM commerce_customer_profiles
             WHERE business_id = ? AND customer_id = ?
             LIMIT 1`
          )
          .bind(opts.businessId, cleanCustId)
          .first<CustomerCommercialProfile>()
      : Promise.resolve(null),
    cleanCustId
      ? db
          .prepare(
            `SELECT * FROM commerce_customer_prices
             WHERE business_id = ? AND customer_id = ? AND active = 1 AND branch_id IN (?, 'main', '*')
             ORDER BY min_qty DESC
             LIMIT 200`
          )
          .bind(opts.businessId, cleanCustId, opts.branchId)
          .all<CustomerSpecificPriceRecord>()
      : Promise.resolve({ results: [] as CustomerSpecificPriceRecord[] }),
    cleanCoupon
      ? db
          .prepare(
            `SELECT * FROM commerce_coupons
             WHERE business_id = ? AND UPPER(coupon_code) = ?
             LIMIT 1`
          )
          .bind(opts.businessId, cleanCoupon)
          .first<CouponRecord>()
      : Promise.resolve(null),
  ]);

  let custRedemptions = 0;
  if (couponRow && cleanCustId) {
    const cntRow = await db
      .prepare(
        `SELECT COUNT(*) AS cnt
         FROM commerce_coupon_redemptions
         WHERE business_id = ? AND coupon_id = ? AND customer_id = ?`
      )
      .bind(opts.businessId, couponRow.id, cleanCustId)
      .first<{ cnt: number }>()
      .catch(() => ({ cnt: 0 }));
    custRedemptions = Number(cntRow?.cnt || 0);
  }

  const policies = polRes.results || [];
  const maxDiscRule = resolveEffectiveCommercePolicy(policies, {
    business_id: opts.businessId,
    branch_id: opts.branchId,
    rule_key: 'MAX_LINE_DISCOUNT_BPS',
    as_of_date: opts.asOfDate,
  });
  const stackRule = resolveEffectiveCommercePolicy(policies, {
    business_id: opts.businessId,
    branch_id: opts.branchId,
    rule_key: 'PROMO_STACK_ALLOWED',
    as_of_date: opts.asOfDate,
  });

  return {
    policies,
    priceLevels: lvlRes.results || [],
    skuTiers: tierRes.results || [],
    promotions: promoRes.results || [],
    customerProfile: custProfRow || null,
    customerPrices: custPricesRes.results || [],
    coupon: couponRow || null,
    customerCouponRedemptions: custRedemptions,
    maxDiscountBps: maxDiscRule ? Number(maxDiscRule.value_int) : 4000,
    promoStackAllowed: stackRule ? Number(stackRule.value_int) === 1 : true,
  };
}

export async function loadActiveSkusMap(
  db: Env['DB'],
  businessId: string,
  skuIds: readonly string[]
): Promise<
  Map<
    string,
    {
      id: string;
      name: string;
      category: string;
      cost_price_minor: number;
      sell_price_minor: number;
      promo_price_minor: number | null;
      tax_ty_cd: string | null;
    }
  >
> {
  const unique = Array.from(new Set(skuIds.filter(Boolean))).slice(0, 100);
  const map = new Map<
    string,
    {
      id: string;
      name: string;
      category: string;
      cost_price_minor: number;
      sell_price_minor: number;
      promo_price_minor: number | null;
      tax_ty_cd: string | null;
    }
  >();
  if (unique.length === 0) return map;

  const placeholders = unique.map(() => '?').join(', ');
  const res = await db
    .prepare(
      `SELECT id, name, category, cost_price_minor, sell_price_minor, promo_price_minor, tax_ty_cd
       FROM vendor_skus
       WHERE business_id = ? AND id IN (${placeholders}) AND deleted_at IS NULL
       LIMIT 100`
    )
    .bind(businessId, ...unique)
    .all<{
      id: string;
      name: string;
      category: string;
      cost_price_minor: number;
      sell_price_minor: number;
      promo_price_minor: number | null;
      tax_ty_cd: string | null;
    }>();

  for (const row of res.results || []) {
    map.set(row.id, row);
  }
  return map;
}

export async function prepareRepCommissionAccrual(
  db: Env['DB'],
  opts: {
    businessId: string;
    legalEntityId: string;
    branchId: string;
    repId: string;
    territoryId?: string | null;
    priceLevelId?: string | null;
    sourceType: 'ORDER' | 'VAN_SALE';
    sourceId: string;
    sourceRef: string;
    orderDate: string;
    netSalesMinor: number;
    grossMarginMinor: number;
    actorUid: string;
    idempotencyKey: string;
    nowIso: string;
  }
): Promise<{
  commissionMinor: number;
  commissionId: string | null;
  journalId: string | null;
  statements: D1Statement[];
}> {
  const [repRow, rulesRes] = await Promise.all([
    db
      .prepare(
        `SELECT id, full_name, territory_id
         FROM commerce_sales_reps
         WHERE business_id = ? AND id = ? AND branch_id IN (?, 'main', '*') AND active = 1
         LIMIT 1`
      )
      .bind(opts.businessId, opts.repId, opts.branchId)
      .first<{ id: string; full_name: string; territory_id: string | null }>(),
    db
      .prepare(
        `SELECT * FROM commerce_commission_rules
         WHERE business_id = ? AND branch_id IN (?, 'main', '*') AND active = 1
         ORDER BY effective_from DESC
         LIMIT 100`
      )
      .bind(opts.businessId, opts.branchId)
      .all<CommissionRuleRecord>(),
  ]);

  if (!repRow) {
    return { commissionMinor: 0, commissionId: null, journalId: null, statements: [] };
  }

  const effectiveRule = resolveEffectiveCommissionRule(rulesRes.results || [], {
    business_id: opts.businessId,
    rep_id: opts.repId,
    territory_id: opts.territoryId || repRow.territory_id || null,
    price_level_id: opts.priceLevelId || null,
    as_of_date: opts.orderDate,
  });

  if (!effectiveRule || effectiveRule.rate_bps <= 0) {
    return { commissionMinor: 0, commissionId: null, journalId: null, statements: [] };
  }

  const netSales = Math.max(0, asIntMinor(opts.netSalesMinor));
  const margin = asIntMinor(opts.grossMarginMinor);
  const actualMarginBps = netSales > 0 ? Math.round((margin * 10000) / netSales) : 0;
  if (effectiveRule.min_margin_bps > 0 && actualMarginBps < effectiveRule.min_margin_bps) {
    return { commissionMinor: 0, commissionId: null, journalId: null, statements: [] };
  }

  const basisAmount =
    effectiveRule.basis === 'GROSS_MARGIN' ? Math.max(0, margin) : netSales;
  const commissionMinor = Math.round((basisAmount * effectiveRule.rate_bps) / 10000);
  if (commissionMinor <= 0) {
    return { commissionMinor: 0, commissionId: null, journalId: null, statements: [] };
  }

  const commissionId = nextId('comm');
  const journalInput = buildCommissionAccrualJournalInput({
    business_id: opts.businessId,
    legal_entity_id: opts.legalEntityId,
    branch_id: opts.branchId,
    commission_id: commissionId,
    rep_name: repRow.full_name,
    entry_date: opts.orderDate,
    commission_minor: commissionMinor,
    source_ref: opts.sourceRef,
    actor_uid: opts.actorUid,
  });

  const journalBuilt = await buildJournalStatementsForBusiness(
    db,
    opts.businessId,
    journalInput,
    `${opts.idempotencyKey}:comm`
  );

  const stmts: D1Statement[] = [
    ...journalBuilt.statements,
    db
      .prepare(
        `INSERT INTO commerce_commission_entries (
          id, business_id, branch_id, rep_id, territory_id, source_type, source_id,
          order_date, commissionable_minor, margin_minor, rate_bps, commission_minor,
          status, accrual_journal_id, idempotency_key, created_by, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACCRUED', ?, ?, ?, ?, ?)`
      )
      .bind(
        commissionId,
        opts.businessId,
        opts.branchId,
        opts.repId,
        opts.territoryId || repRow.territory_id || null,
        opts.sourceType,
        opts.sourceId,
        opts.orderDate,
        basisAmount,
        margin,
        effectiveRule.rate_bps,
        commissionMinor,
        journalBuilt.journal_id,
        `${opts.idempotencyKey}:comm`,
        opts.actorUid,
        opts.nowIso,
        opts.nowIso
      ),
  ];

  return {
    commissionMinor,
    commissionId,
    journalId: journalBuilt.journal_id,
    statements: stmts,
  };
}

export function buildArInvoiceInsertStatement(
  db: Env['DB'],
  opts: {
    businessId: string;
    legalEntityId: string;
    branchId: string;
    customerId: string;
    invoiceId: string;
    invoiceNo: string;
    invoiceDate: string;
    termsDays: number;
    subtotalMinor: number;
    taxMinor: number;
    totalMinor: number;
    sourceSaleId: string;
    journalId: string;
    idempotencyKey: string;
    notes: string;
    actorUid: string;
    nowIso: string;
  }
): D1Statement {
  const dueDate = addIsoDays(opts.invoiceDate, Math.max(0, Math.trunc(opts.termsDays)));
  return db
    .prepare(
      `INSERT INTO ar_invoices (
        id, business_id, legal_entity_id, branch_id, customer_id, invoice_no,
        invoice_date, due_date, currency, fx_rate, receivable_account_code,
        revenue_account_code, subtotal_minor, tax_minor, total_minor,
        paid_minor, credited_minor, debited_minor, written_off_minor, balance_minor,
        status, source_kind, source_sale_id, journal_id, idempotency_key, notes,
        created_by, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'KES', 1, '1100', '4010', ?, ?, ?, 0, 0, 0, 0, ?, 'OPEN', 'AR_INVOICE', ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      opts.invoiceId,
      opts.businessId,
      opts.legalEntityId,
      opts.branchId,
      opts.customerId,
      opts.invoiceNo,
      opts.invoiceDate,
      dueDate,
      opts.subtotalMinor,
      opts.taxMinor,
      opts.totalMinor,
      opts.totalMinor,
      opts.sourceSaleId,
      opts.journalId,
      opts.idempotencyKey,
      opts.notes,
      opts.actorUid,
      opts.nowIso,
      opts.nowIso
    );
}

export async function loadCrmLoyaltyContext(
  db: Env['DB'],
  businessId: string,
  customerId: string
): Promise<{
  rules: LoyaltyRuleRow[];
  crmPolicies: CrmPolicyRuleRow[];
  currentPoints: number;
}> {
  const [rulesRes, polRes, acctRow] = await Promise.all([
    db
      .prepare('SELECT * FROM loyalty_rules WHERE business_id = ? AND active = 1 ORDER BY effective_from DESC LIMIT 20')
      .bind(businessId)
      .all<LoyaltyRuleRow>()
      .catch(() => ({ results: [] as LoyaltyRuleRow[] })),
    db
      .prepare('SELECT * FROM crm_policy_rules WHERE business_id = ? AND active = 1 ORDER BY effective_from DESC LIMIT 30')
      .bind(businessId)
      .all<CrmPolicyRuleRow>()
      .catch(() => ({ results: [] as CrmPolicyRuleRow[] })),
    db
      .prepare('SELECT points_balance FROM loyalty_accounts WHERE business_id = ? AND customer_id = ? LIMIT 1')
      .bind(businessId, customerId)
      .first<{ points_balance: number }>()
      .catch(() => null),
  ]);
  let rules = rulesRes.results || [];
  if (rules.length === 0) {
    const countRow = await db
      .prepare('SELECT COUNT(*) AS cnt FROM loyalty_rules WHERE business_id = ?')
      .bind(businessId)
      .first<{ cnt: number }>()
      .catch(() => ({ cnt: 0 }));
    if (Number(countRow?.cnt || 0) === 0) {
      const seed = buildDefaultLoyaltyRule(businessId);
      await db
        .prepare(
          `INSERT OR IGNORE INTO loyalty_rules (
            id, business_id, rule_name, earn_points_per_unit, earn_unit_minor, redeem_minor_per_point,
            min_redeem_points, max_redeem_bps, points_expiry_days, effective_from, effective_to,
            verification_status, active, note, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(
          seed.id,
          seed.business_id,
          seed.rule_name,
          seed.earn_points_per_unit,
          seed.earn_unit_minor,
          seed.redeem_minor_per_point,
          seed.min_redeem_points,
          seed.max_redeem_bps,
          seed.points_expiry_days,
          seed.effective_from,
          seed.effective_to,
          seed.verification_status,
          1,
          seed.note ?? null,
          seed.updated_at
        )
        .run()
        .catch(() => undefined);
      rules = [seed];
    }
  }
  return {
    rules,
    crmPolicies: polRes.results || [],
    currentPoints: crmAsIntMinor(acctRow?.points_balance || 0),
  };
}

export { cleanText, resolveEffectivePriceLevel };
