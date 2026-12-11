import type { PostingJournalInput } from '../accounting/posting.ts';
import { buildBalancedJournalEntry } from '../erpAccounting.ts';
import type { ErpJournalSourceType, JournalEntryRecord } from '../types.ts';
import type {
  AgrovetBatchRecord,
  AgrovetBatchStatus,
  AgrovetBatchWriteoffRecord,
  AgrovetCashMethod,
  AgrovetFarmerRecord,
  AgrovetIntakePaymentMethod,
  AgrovetPlantingPlanRecord,
  AgrovetPolicyRuleKey,
  AgrovetPolicyRuleRecord,
  AgrovetProductRecord,
  AgrovetRecallNotificationRecord,
  AgrovetRecallRecord,
  AgrovetReportsSummary,
  AgrovetSalePaymentMethod,
  AgrovetSaleRecord,
  AgrovetSeasonalCreditRecord,
  AgrovetSeasonalCreditStatus,
  AgrovetSeasonalDemandRow,
  AgrovetSeasonWindow,
  AgrovetVerificationStatus,
  ResolvedAgrovetPolicy,
} from './types.ts';

export class AgrovetDomainError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function kesToMinorInt(kes: number): number {
  const n = Number(kes || 0);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100);
}

export function minorToKesDisplay(minor: number): number {
  return Math.round(Number(minor || 0)) / 100;
}

export function addDaysIso(isoDate: string, days: number): string {
  const base = new Date(`${isoDate.slice(0, 10)}T00:00:00.000Z`);
  if (Number.isNaN(base.getTime())) return isoDate.slice(0, 10);
  base.setUTCDate(base.getUTCDate() + days);
  return base.toISOString().slice(0, 10);
}

export function diffDaysIso(earlierIso: string, laterIso: string): number {
  const a = Date.parse(`${earlierIso.slice(0, 10)}T00:00:00.000Z`);
  const b = Date.parse(`${laterIso.slice(0, 10)}T00:00:00.000Z`);
  if (Number.isNaN(a) || Number.isNaN(b)) return 0;
  return Math.round((b - a) / 86_400_000);
}

function toPostingJournalInput(
  entry: JournalEntryRecord,
  sourceType: ErpJournalSourceType
): PostingJournalInput {
  return {
    id: entry.id,
    business_id: entry.business_id,
    legal_entity_id: entry.legal_entity_id,
    branch_id: entry.branch_id,
    entry_date: entry.entry_date,
    source_type: sourceType,
    source_id: entry.source_id || '',
    memo: entry.memo,
    currency: entry.currency,
    created_by: entry.created_by,
    lines: (entry.lines || []).map((l) => ({
      account_code: l.account_code,
      debit_minor: Math.round(Number(l.debit_kes || 0) * 100),
      credit_minor: Math.round(Number(l.credit_kes || 0) * 100),
      line_memo: l.line_memo,
      dimension_tag: l.dimension_tag,
    })),
  };
}

export function agrovetCashAccountCode(method: AgrovetCashMethod): string {
  if (method === 'cash') return '1010';
  if (method === 'mpesa') return '1020';
  return '1030';
}

const DEFAULT_POLICY_STATUSES: Record<AgrovetPolicyRuleKey, AgrovetVerificationStatus> = {
  AGROVET_INPUT_VAT_RATE_BPS: 'NEEDS_VERIFICATION',
  AGROVET_INPUT_VAT_TAX_TY_CD: 'NEEDS_VERIFICATION',
  AGROVET_VET_VAT_RATE_BPS: 'NEEDS_VERIFICATION',
  AGROVET_NEAR_EXPIRY_ALERT_DAYS: 'NEEDS_VERIFICATION',
  REQUIRE_PERMIT_NOTE_FOR_RESTRICTED: 'NEEDS_VERIFICATION',
  HARVEST_CREDIT_GRACE_DAYS: 'NEEDS_VERIFICATION',
  HARVEST_CREDIT_MAX_LIMIT_MINOR: 'NEEDS_VERIFICATION',
  SEASONAL_DEMAND_SAFETY_BUFFER_BPS: 'NEEDS_VERIFICATION',
};

export function resolveEffectiveAgrovetPolicy(
  rules: readonly AgrovetPolicyRuleRecord[],
  businessId: string,
  branchId = 'main',
  asOfDate = new Date().toISOString().slice(0, 10)
): ResolvedAgrovetPolicy {
  const cleanDate = asOfDate.slice(0, 10);
  const statuses: Record<AgrovetPolicyRuleKey, AgrovetVerificationStatus> = {
    ...DEFAULT_POLICY_STATUSES,
  };

  const pick = (key: AgrovetPolicyRuleKey): AgrovetPolicyRuleRecord | null => {
    const candidates = rules
      .filter((r) => {
        if (!r || Number(r.active ?? 1) === 0) return false;
        if (r.rule_key !== key) return false;
        if (r.business_id !== businessId && r.business_id !== '*') return false;
        if (r.branch_id !== branchId && r.branch_id !== 'main' && r.branch_id !== '*') return false;
        if (r.effective_from > cleanDate) return false;
        if (r.effective_to && r.effective_to < cleanDate) return false;
        return true;
      })
      .sort((a, b) => {
        const bA = a.branch_id === branchId ? 2 : a.branch_id === 'main' ? 1 : 0;
        const bB = b.branch_id === branchId ? 2 : b.branch_id === 'main' ? 1 : 0;
        if (bB !== bA) return bB - bA;
        if (b.effective_from !== a.effective_from) {
          return b.effective_from.localeCompare(a.effective_from);
        }
        return (b.updated_at || '').localeCompare(a.updated_at || '');
      });
    const best = candidates[0] || null;
    if (best) {
      statuses[key] = best.verification_status;
    }
    return best;
  };

  const inputVat = pick('AGROVET_INPUT_VAT_RATE_BPS');
  const inputVatCd = pick('AGROVET_INPUT_VAT_TAX_TY_CD');
  const vetVat = pick('AGROVET_VET_VAT_RATE_BPS');
  const expDays = pick('AGROVET_NEAR_EXPIRY_ALERT_DAYS');
  const permitReq = pick('REQUIRE_PERMIT_NOTE_FOR_RESTRICTED');
  const graceDays = pick('HARVEST_CREDIT_GRACE_DAYS');
  const maxLimit = pick('HARVEST_CREDIT_MAX_LIMIT_MINOR');
  const bufBps = pick('SEASONAL_DEMAND_SAFETY_BUFFER_BPS');

  const hasUnverifiedRules = Object.values(statuses).some((s) => s === 'NEEDS_VERIFICATION');
  const hasUnverifiedTaxRules =
    statuses.AGROVET_INPUT_VAT_RATE_BPS === 'NEEDS_VERIFICATION' ||
    statuses.AGROVET_INPUT_VAT_TAX_TY_CD === 'NEEDS_VERIFICATION' ||
    statuses.AGROVET_VET_VAT_RATE_BPS === 'NEEDS_VERIFICATION';

  return {
    agrovet_input_vat_rate_bps: Math.max(0, Math.min(10000, Math.trunc(inputVat?.value_int ?? 0))),
    agrovet_input_vat_tax_ty_cd: (inputVatCd?.text_value || 'D').trim().toUpperCase(),
    agrovet_vet_vat_rate_bps: Math.max(0, Math.min(10000, Math.trunc(vetVat?.value_int ?? 0))),
    agrovet_near_expiry_alert_days: Math.max(1, Math.trunc(expDays?.value_int ?? 45)),
    require_permit_note_for_restricted: (permitReq?.value_int ?? 1) !== 0,
    harvest_credit_grace_days: Math.max(0, Math.trunc(graceDays?.value_int ?? 14)),
    harvest_credit_max_limit_minor: Math.max(0, Math.trunc(maxLimit?.value_int ?? 10_000_000)),
    seasonal_demand_safety_buffer_bps: Math.max(0, Math.min(10000, Math.trunc(bufBps?.value_int ?? 1500))),
    has_unverified_rules: hasUnverifiedRules,
    has_unverified_tax_rules: hasUnverifiedTaxRules,
    rule_statuses: statuses,
  };
}

export function evaluateBatchStatus(opts: {
  expiry_date: string;
  remaining_qty: number;
  current_status: AgrovetBatchStatus;
  near_expiry_alert_days: number;
  as_of_date?: string;
}): AgrovetBatchStatus {
  if (opts.current_status === 'RECALLED' || opts.current_status === 'QUARANTINED') {
    return opts.current_status;
  }
  if (opts.remaining_qty <= 0) {
    return 'EXHAUSTED';
  }
  const asOf = (opts.as_of_date || new Date().toISOString().slice(0, 10)).slice(0, 10);
  const daysLeft = diffDaysIso(asOf, opts.expiry_date);
  if (daysLeft < 0) return 'EXPIRED';
  if (daysLeft <= Math.max(1, opts.near_expiry_alert_days)) return 'NEAR_EXPIRY';
  return 'ACTIVE';
}

export function computeBatchSaleCheckAndTotals(opts: {
  product: AgrovetProductRecord;
  batch: AgrovetBatchRecord;
  qty: number;
  unit_price_minor?: number;
  payment_method: AgrovetSalePaymentMethod;
  farmer: AgrovetFarmerRecord | null;
  customer_name: string;
  customer_id_no?: string | null;
  permit_ref_note?: string | null;
  expected_harvest_date?: string | null;
  sale_date: string;
  policy: ResolvedAgrovetPolicy;
}): {
  unit_price_minor: number;
  subtotal_minor: number;
  tax_minor: number;
  total_minor: number;
  cogs_minor: number;
  expected_harvest_date: string | null;
  due_date: string | null;
  new_remaining_qty: number;
  next_batch_status: AgrovetBatchStatus;
} {
  if (opts.batch.status === 'RECALLED' || Boolean(opts.batch.recall_id)) {
    throw new AgrovetDomainError(
      409,
      'BATCH_RECALLED',
      `Batch ${opts.batch.batch_no} is under active recall and cannot be sold.`
    );
  }
  if (opts.batch.status === 'QUARANTINED') {
    throw new AgrovetDomainError(
      409,
      'BATCH_QUARANTINED',
      `Batch ${opts.batch.batch_no} is quarantined and blocked from sale.`
    );
  }
  const evaluatedStatus = evaluateBatchStatus({
    expiry_date: opts.batch.expiry_date,
    remaining_qty: opts.batch.remaining_qty,
    current_status: opts.batch.status,
    near_expiry_alert_days: opts.policy.agrovet_near_expiry_alert_days,
    as_of_date: opts.sale_date,
  });
  if (evaluatedStatus === 'EXPIRED') {
    throw new AgrovetDomainError(
      409,
      'BATCH_EXPIRED',
      `Batch ${opts.batch.batch_no} expired on ${opts.batch.expiry_date} and cannot be sold.`
    );
  }

  const qty = Math.trunc(Number(opts.qty || 0));
  if (qty <= 0) {
    throw new AgrovetDomainError(400, 'INVALID_QTY', 'Sale quantity must be at least 1.');
  }
  if (opts.batch.remaining_qty < qty) {
    throw new AgrovetDomainError(
      409,
      'INSUFFICIENT_BATCH_STOCK',
      `Batch ${opts.batch.batch_no} only has ${opts.batch.remaining_qty} remaining.`
    );
  }

  const isRestricted =
    Number(opts.product.restricted_flag || 0) === 1 ||
    Number(opts.product.permit_required || 0) === 1 ||
    opts.product.legality_status === 'RESTRICTED_USER_FLAGGED';
  if (isRestricted && opts.policy.require_permit_note_for_restricted) {
    const hasRef =
      Boolean(opts.permit_ref_note && opts.permit_ref_note.trim().length > 0) ||
      Boolean(opts.customer_id_no && opts.customer_id_no.trim().length > 0);
    if (!hasRef) {
      throw new AgrovetDomainError(
        400,
        'RESTRICTED_PERMIT_NOTE_REQUIRED',
        `${opts.product.product_name} is marked restricted. Record buyer ID or permit/prescription note before completing sale.`
      );
    }
  }

  const unitPriceMinor = Math.max(
    0,
    Math.round(
      opts.unit_price_minor !== undefined
        ? Number(opts.unit_price_minor)
        : opts.batch.unit_price_minor || opts.product.default_price_minor || 0
    )
  );
  const subtotalMinor = unitPriceMinor * qty;
  const applyVat = Number(opts.product.apply_vat || 0) === 1;
  const vatBps =
    opts.product.category === 'VET_MEDICINE'
      ? opts.policy.agrovet_vet_vat_rate_bps
      : opts.policy.agrovet_input_vat_rate_bps;
  const taxMinor = applyVat && vatBps > 0 ? Math.round((subtotalMinor * vatBps) / 10000) : 0;
  const totalMinor = subtotalMinor + taxMinor;
  const cogsMinor = Math.max(0, Math.round(opts.batch.unit_cost_minor)) * qty;

  let harvestDate: string | null = null;
  let dueDate: string | null = null;
  if (opts.payment_method === 'seasonal_credit') {
    if (!opts.farmer) {
      throw new AgrovetDomainError(
        400,
        'FARMER_REQUIRED_FOR_CREDIT',
        'Select a registered farmer customer for seasonal harvest credit sales.'
      );
    }
    if (opts.farmer.status !== 'ACTIVE') {
      throw new AgrovetDomainError(
        409,
        'FARMER_CREDIT_HOLD',
        `Farmer ${opts.farmer.full_name} is ${opts.farmer.status} and cannot take seasonal credit.`
      );
    }
    harvestDate = (opts.expected_harvest_date || opts.farmer.expected_harvest_date || '').trim().slice(0, 10);
    if (!harvestDate) {
      throw new AgrovetDomainError(
        400,
        'HARVEST_DATE_REQUIRED',
        'Expected harvest date is required for seasonal farmer credit.'
      );
    }
    const maxCap =
      opts.farmer.credit_limit_minor > 0
        ? Math.min(opts.farmer.credit_limit_minor, opts.policy.harvest_credit_max_limit_minor)
        : opts.policy.harvest_credit_max_limit_minor;
    if (opts.farmer.outstanding_credit_minor + totalMinor > maxCap) {
      throw new AgrovetDomainError(
        409,
        'CREDIT_LIMIT_EXCEEDED',
        `Seasonal credit limit exceeded for ${opts.farmer.full_name} (limit KES ${minorToKesDisplay(maxCap).toLocaleString()}).`
      );
    }
    dueDate = addDaysIso(harvestDate, opts.policy.harvest_credit_grace_days);
  }

  const newRemaining = opts.batch.remaining_qty - qty;
  const nextStatus = evaluateBatchStatus({
    expiry_date: opts.batch.expiry_date,
    remaining_qty: newRemaining,
    current_status: opts.batch.status,
    near_expiry_alert_days: opts.policy.agrovet_near_expiry_alert_days,
    as_of_date: opts.sale_date,
  });

  return {
    unit_price_minor: unitPriceMinor,
    subtotal_minor: subtotalMinor,
    tax_minor: taxMinor,
    total_minor: totalMinor,
    cogs_minor: cogsMinor,
    expected_harvest_date: harvestDate,
    due_date: dueDate,
    new_remaining_qty: newRemaining,
    next_batch_status: nextStatus,
  };
}

export interface AgrovetCreditStatusPatch {
  credit_id: string;
  status: AgrovetSeasonalCreditStatus;
  days_to_harvest: number;
  days_past_due: number;
}

export function evaluateSeasonalCredits(
  credits: readonly AgrovetSeasonalCreditRecord[],
  asOfDate = new Date().toISOString().slice(0, 10)
): AgrovetCreditStatusPatch[] {
  const cleanDate = asOfDate.slice(0, 10);
  const patches: AgrovetCreditStatusPatch[] = [];
  for (const c of credits) {
    if (c.balance_minor <= 0) {
      if (c.status !== 'SETTLED') {
        patches.push({
          credit_id: c.id,
          status: 'SETTLED',
          days_to_harvest: 0,
          days_past_due: 0,
        });
      }
      continue;
    }
    const daysPastDue = diffDaysIso(c.due_date, cleanDate);
    const daysAfterHarvest = diffDaysIso(c.expected_harvest_date, cleanDate);
    let nextStatus: AgrovetSeasonalCreditStatus = 'ACTIVE';
    if (daysPastDue > 0) {
      nextStatus = 'OVERDUE';
    } else if (daysAfterHarvest >= -7) {
      nextStatus = 'HARVEST_DUE';
    }
    if (nextStatus !== c.status) {
      patches.push({
        credit_id: c.id,
        status: nextStatus,
        days_to_harvest: -daysAfterHarvest,
        days_past_due: Math.max(0, daysPastDue),
      });
    }
  }
  return patches;
}

export function computeSeasonalDemandView(opts: {
  products: readonly AgrovetProductRecord[];
  batches: readonly AgrovetBatchRecord[];
  farmers: readonly AgrovetFarmerRecord[];
  sales: readonly AgrovetSaleRecord[];
  planting_plans: readonly AgrovetPlantingPlanRecord[];
  policy: ResolvedAgrovetPolicy;
  seasonFilter?: AgrovetSeasonWindow | 'ALL';
}): AgrovetSeasonalDemandRow[] {
  const activeStockByProd = new Map<string, number>();
  for (const b of opts.batches) {
    if (b.status === 'ACTIVE' || b.status === 'NEAR_EXPIRY') {
      activeStockByProd.set(
        b.product_id,
        (activeStockByProd.get(b.product_id) || 0) + Math.max(0, Number(b.remaining_qty || 0))
      );
    }
  }

  const acresBySeason = new Map<AgrovetSeasonWindow, number>();
  for (const f of opts.farmers) {
    if (f.status === 'INACTIVE') continue;
    const prev = acresBySeason.get(f.preferred_season) || 0;
    acresBySeason.set(f.preferred_season, prev + Math.max(0, Number(f.farm_size_acres_x100 || 0)) / 100);
  }

  const plansByProdSeason = new Map<string, number>();
  for (const p of opts.planting_plans) {
    const key = `${p.product_id}::${p.season_window}`;
    plansByProdSeason.set(key, (plansByProdSeason.get(key) || 0) + Math.max(0, Number(p.planned_qty || 0)));
  }

  const salesByProdSeason = new Map<string, number>();
  for (const s of opts.sales) {
    const key = `${s.product_id}::${s.season_code}`;
    salesByProdSeason.set(key, (salesByProdSeason.get(key) || 0) + Math.max(0, Number(s.qty || 0)));
  }

  const rows: AgrovetSeasonalDemandRow[] = [];
  for (const prod of opts.products) {
    if (Number(prod.active ?? 1) === 0) continue;
    const season = prod.preferred_season;
    if (opts.seasonFilter && opts.seasonFilter !== 'ALL' && season !== opts.seasonFilter) {
      continue;
    }

    const availableQty = activeStockByProd.get(prod.id) || 0;
    const totalAcres =
      season === 'ALL_YEAR'
        ? Array.from(acresBySeason.values()).reduce((a, b) => a + b, 0)
        : (acresBySeason.get(season) || 0);

    // Calculate acreage-based requirement using seed_rate_kg_per_acre_x100 (or bag_weight_kg_x100 for fertilizer)
    let acreageDemandQty = 0;
    const seedRateKg = (prod.seed_rate_kg_per_acre_x100 || 0) / 100;
    const bagWeightKg = (prod.bag_weight_kg_x100 || 0) / 100;
    if (prod.category === 'SEED' && seedRateKg > 0 && totalAcres > 0) {
      const packKg = bagWeightKg > 0 ? bagWeightKg : 2;
      acreageDemandQty = Math.ceil((totalAcres * seedRateKg) / packKg);
    } else if (prod.category === 'FERTILIZER' && totalAcres > 0) {
      // If user supplied a dosage/bag weight, default 1 bag/acre if planting/top-dressing granular
      acreageDemandQty = prod.fertiliser_form === 'GRANULAR' ? Math.ceil(totalAcres) : 0;
    }

    const explicitPlanQty = plansByProdSeason.get(`${prod.id}::${season}`) || 0;
    const histSalesQty = salesByProdSeason.get(`${prod.id}::${season}`) || 0;
    const baseNeed = Math.max(acreageDemandQty, explicitPlanQty, histSalesQty, prod.reorder_level_qty || 0);
    const bufferMult = 1 + Math.max(0, opts.policy.seasonal_demand_safety_buffer_bps) / 10000;
    const bufferedRequired = baseNeed > 0 ? Math.ceil(baseNeed * bufferMult) : 0;
    const shortfall = Math.max(0, bufferedRequired - availableQty);

    rows.push({
      product_id: prod.id,
      product_code: prod.product_code,
      product_name: prod.product_name,
      category: prod.category,
      unit_name: prod.unit_name,
      season_window: season,
      available_stock_qty: availableQty,
      farmer_acreage_demand_qty: acreageDemandQty,
      explicit_planned_qty: explicitPlanQty,
      historical_season_sales_qty: histSalesQty,
      buffered_required_qty: bufferedRequired,
      restock_shortfall_qty: shortfall,
      estimated_restock_cost_minor: shortfall * Math.max(0, prod.default_cost_minor),
    });
  }

  return rows.sort((a, b) => b.restock_shortfall_qty - a.restock_shortfall_qty);
}

// --- Balanced Accounting Journals (via src/shared/erpAccounting.ts) ---

export function buildAgrovetBatchIntakeJournal(opts: {
  journal_id: string;
  business_id: string;
  branch_id: string;
  entry_date: string;
  batch_id: string;
  batch_no: string;
  product_name: string;
  total_cost_minor: number;
  payment_method: AgrovetIntakePaymentMethod;
  created_by: string;
}): PostingJournalInput | null {
  const cost = Math.max(0, Math.round(opts.total_cost_minor));
  if (cost <= 0) return null;
  const crAcct =
    opts.payment_method === 'credit'
      ? '2010'
      : agrovetCashAccountCode(opts.payment_method);
  const entry = buildBalancedJournalEntry({
    id: opts.journal_id,
    business_id: opts.business_id,
    branch_id: opts.branch_id,
    entry_date: opts.entry_date,
    source_type: 'AGROVET_BATCH_INTAKE',
    source_id: opts.batch_id,
    memo: `Agrovet batch intake ${opts.batch_no} · ${opts.product_name}`,
    created_by: opts.created_by,
    lines: [
      {
        account_code: '1210',
        debit_kes: minorToKesDisplay(cost),
        credit_kes: 0,
        line_memo: `Receive batch ${opts.batch_no} (${opts.product_name})`,
        dimension_tag: `batch:${opts.batch_id}`,
      },
      {
        account_code: crAcct,
        debit_kes: 0,
        credit_kes: minorToKesDisplay(cost),
        line_memo:
          opts.payment_method === 'credit'
            ? `Supplier payable for batch ${opts.batch_no}`
            : `Paid supplier via ${opts.payment_method}`,
        dimension_tag: `batch:${opts.batch_id}`,
      },
    ],
  });
  return toPostingJournalInput(entry, 'AGROVET_BATCH_INTAKE');
}

export function buildAgrovetBatchSaleJournal(opts: {
  journal_id: string;
  business_id: string;
  branch_id: string;
  entry_date: string;
  sale_id: string;
  sale_no: string;
  batch_id: string;
  batch_no: string;
  customer_name: string;
  subtotal_minor: number;
  tax_minor: number;
  total_minor: number;
  cogs_minor: number;
  payment_method: AgrovetSalePaymentMethod;
  created_by: string;
}): PostingJournalInput | null {
  const total = Math.max(0, Math.round(opts.total_minor));
  const net = Math.max(0, Math.round(opts.subtotal_minor));
  const tax = Math.max(0, Math.round(opts.tax_minor));
  const cogs = Math.max(0, Math.round(opts.cogs_minor));
  if (total <= 0 && cogs <= 0) return null;

  const drAcct =
    opts.payment_method === 'seasonal_credit'
      ? '1125'
      : agrovetCashAccountCode(opts.payment_method);

  const lines: Array<{
    account_code: string;
    debit_kes: number;
    credit_kes: number;
    line_memo: string;
    dimension_tag?: string;
  }> = [];

  if (total > 0) {
    lines.push({
      account_code: drAcct,
      debit_kes: minorToKesDisplay(total),
      credit_kes: 0,
      line_memo:
        opts.payment_method === 'seasonal_credit'
          ? `Seasonal harvest credit ${opts.sale_no} · ${opts.customer_name}`
          : `Agrovet sale ${opts.sale_no} (${opts.payment_method})`,
      dimension_tag: `batch:${opts.batch_id}`,
    });
    if (net > 0) {
      lines.push({
        account_code: '4028',
        debit_kes: 0,
        credit_kes: minorToKesDisplay(net),
        line_memo: `Agrovet batch ${opts.batch_no} sales revenue`,
        dimension_tag: `batch:${opts.batch_id}`,
      });
    }
    if (tax > 0) {
      lines.push({
        account_code: '2100',
        debit_kes: 0,
        credit_kes: minorToKesDisplay(tax),
        line_memo: `Output VAT on ${opts.sale_no}`,
        dimension_tag: `batch:${opts.batch_id}`,
      });
    }
  }

  if (cogs > 0) {
    lines.push({
      account_code: '5028',
      debit_kes: minorToKesDisplay(cogs),
      credit_kes: 0,
      line_memo: `Agrovet COGS batch ${opts.batch_no}`,
      dimension_tag: `batch:${opts.batch_id}`,
    });
    lines.push({
      account_code: '1210',
      debit_kes: 0,
      credit_kes: minorToKesDisplay(cogs),
      line_memo: `Relieve batch inventory ${opts.batch_no}`,
      dimension_tag: `batch:${opts.batch_id}`,
    });
  }

  const entry = buildBalancedJournalEntry({
    id: opts.journal_id,
    business_id: opts.business_id,
    branch_id: opts.branch_id,
    entry_date: opts.entry_date,
    source_type: 'AGROVET_BATCH_SALE',
    source_id: opts.sale_id,
    memo: `Agrovet batch sale ${opts.sale_no} · ${opts.batch_no}`,
    created_by: opts.created_by,
    lines,
  });
  return toPostingJournalInput(entry, 'AGROVET_BATCH_SALE');
}

export function buildAgrovetBatchWriteoffJournal(opts: {
  journal_id: string;
  business_id: string;
  branch_id: string;
  entry_date: string;
  writeoff_id: string;
  writeoff_no: string;
  batch_id: string;
  batch_no: string;
  reason_code: string;
  loss_value_minor: number;
  created_by: string;
}): PostingJournalInput | null {
  const loss = Math.max(0, Math.round(opts.loss_value_minor));
  if (loss <= 0) return null;
  const entry = buildBalancedJournalEntry({
    id: opts.journal_id,
    business_id: opts.business_id,
    branch_id: opts.branch_id,
    entry_date: opts.entry_date,
    source_type: 'AGROVET_BATCH_WRITEOFF',
    source_id: opts.writeoff_id,
    memo: `Agrovet batch write-off ${opts.writeoff_no} · ${opts.batch_no} (${opts.reason_code})`,
    created_by: opts.created_by,
    lines: [
      {
        account_code: '5105',
        debit_kes: minorToKesDisplay(loss),
        credit_kes: 0,
        line_memo: `Batch write-off ${opts.batch_no} (${opts.reason_code})`,
        dimension_tag: `batch:${opts.batch_id}`,
      },
      {
        account_code: '1210',
        debit_kes: 0,
        credit_kes: minorToKesDisplay(loss),
        line_memo: `Remove written-off batch ${opts.batch_no}`,
        dimension_tag: `batch:${opts.batch_id}`,
      },
    ],
  });
  return toPostingJournalInput(entry, 'AGROVET_BATCH_WRITEOFF');
}

export function buildAgrovetRecallReturnJournal(opts: {
  journal_id: string;
  business_id: string;
  branch_id: string;
  entry_date: string;
  notification_id: string;
  recall_no: string;
  batch_id: string;
  batch_no: string;
  customer_name: string;
  refund_net_minor: number;
  refund_tax_minor: number;
  refund_total_minor: number;
  refund_method: AgrovetSalePaymentMethod;
  created_by: string;
}): PostingJournalInput | null {
  const total = Math.max(0, Math.round(opts.refund_total_minor));
  const net = Math.max(0, Math.round(opts.refund_net_minor));
  const tax = Math.max(0, Math.round(opts.refund_tax_minor));
  if (total <= 0) return null;

  const crAcct =
    opts.refund_method === 'seasonal_credit'
      ? '1125'
      : agrovetCashAccountCode(opts.refund_method);

  const lines: Array<{
    account_code: string;
    debit_kes: number;
    credit_kes: number;
    line_memo: string;
    dimension_tag?: string;
  }> = [];

  if (net > 0) {
    lines.push({
      account_code: '4028',
      debit_kes: minorToKesDisplay(net),
      credit_kes: 0,
      line_memo: `Recall return credit ${opts.recall_no} · ${opts.batch_no}`,
      dimension_tag: `batch:${opts.batch_id}`,
    });
  }
  if (tax > 0) {
    lines.push({
      account_code: '2100',
      debit_kes: minorToKesDisplay(tax),
      credit_kes: 0,
      line_memo: `Reverse output VAT on recall ${opts.recall_no}`,
      dimension_tag: `batch:${opts.batch_id}`,
    });
  }
  lines.push({
    account_code: crAcct,
    debit_kes: 0,
    credit_kes: minorToKesDisplay(total),
    line_memo:
      opts.refund_method === 'seasonal_credit'
        ? `Credit farmer seasonal balance (${opts.customer_name})`
        : `Recall cash/M-Pesa refund (${opts.customer_name})`,
    dimension_tag: `batch:${opts.batch_id}`,
  });

  const entry = buildBalancedJournalEntry({
    id: opts.journal_id,
    business_id: opts.business_id,
    branch_id: opts.branch_id,
    entry_date: opts.entry_date,
    source_type: 'AGROVET_RECALL_RETURN',
    source_id: opts.notification_id,
    memo: `Recall customer return ${opts.recall_no} · ${opts.customer_name}`,
    created_by: opts.created_by,
    lines,
  });
  return toPostingJournalInput(entry, 'AGROVET_RECALL_RETURN');
}

export function buildAgrovetCreditRepaymentJournal(opts: {
  journal_id: string;
  business_id: string;
  branch_id: string;
  entry_date: string;
  payment_id: string;
  receipt_no: string;
  credit_no: string;
  farmer_name: string;
  amount_minor: number;
  payment_method: AgrovetCashMethod;
  created_by: string;
}): PostingJournalInput | null {
  const amt = Math.max(0, Math.round(opts.amount_minor));
  if (amt <= 0) return null;
  const entry = buildBalancedJournalEntry({
    id: opts.journal_id,
    business_id: opts.business_id,
    branch_id: opts.branch_id,
    entry_date: opts.entry_date,
    source_type: 'AGROVET_SEASONAL_CREDIT_REPAY',
    source_id: opts.payment_id,
    memo: `Seasonal harvest credit repayment ${opts.receipt_no} · ${opts.farmer_name}`,
    created_by: opts.created_by,
    lines: [
      {
        account_code: agrovetCashAccountCode(opts.payment_method),
        debit_kes: minorToKesDisplay(amt),
        credit_kes: 0,
        line_memo: `Collected ${opts.credit_no} via ${opts.payment_method}`,
      },
      {
        account_code: '1125',
        debit_kes: 0,
        credit_kes: minorToKesDisplay(amt),
        line_memo: `Settle farmer harvest credit ${opts.credit_no}`,
      },
    ],
  });
  return toPostingJournalInput(entry, 'AGROVET_SEASONAL_CREDIT_REPAY');
}

export function computeAgrovetReports(opts: {
  products: readonly AgrovetProductRecord[];
  batches: readonly AgrovetBatchRecord[];
  farmers: readonly AgrovetFarmerRecord[];
  sales: readonly AgrovetSaleRecord[];
  recalls: readonly AgrovetRecallRecord[];
  recall_notifications: readonly AgrovetRecallNotificationRecord[];
  seasonal_credits: readonly AgrovetSeasonalCreditRecord[];
  writeoffs: readonly AgrovetBatchWriteoffRecord[];
  resolved_policy: ResolvedAgrovetPolicy;
}): AgrovetReportsSummary {
  const unverifiedProductsCount = opts.products.filter(
    (p) => p.verification_status === 'NEEDS_VERIFICATION' || !p.registration_no.trim()
  ).length;
  const restrictedProductsCount = opts.products.filter(
    (p) =>
      Number(p.restricted_flag || 0) === 1 ||
      p.legality_status === 'RESTRICTED_USER_FLAGGED'
  ).length;

  let activeBatches = 0;
  let nearExpiryBatches = 0;
  let expiredBatches = 0;
  let recalledBatches = 0;
  let stockValueMinor = 0;
  for (const b of opts.batches) {
    if (b.status === 'ACTIVE') activeBatches += 1;
    if (b.status === 'NEAR_EXPIRY') nearExpiryBatches += 1;
    if (b.status === 'EXPIRED') expiredBatches += 1;
    if (b.status === 'RECALLED') recalledBatches += 1;
    if (b.status === 'ACTIVE' || b.status === 'NEAR_EXPIRY') {
      stockValueMinor += Math.max(0, b.remaining_qty) * Math.max(0, b.unit_cost_minor);
    }
  }

  const activeRecallsCount = opts.recalls.filter((r) => r.status === 'ACTIVE').length;
  const pendingRecallNotifs = opts.recall_notifications.filter(
    (n) => n.status === 'PENDING' || n.status === 'CONTACTED'
  ).length;

  let creditOutstandingMinor = 0;
  let harvestDueCount = 0;
  let overdueCount = 0;
  for (const c of opts.seasonal_credits) {
    creditOutstandingMinor += Math.max(0, Number(c.balance_minor || 0));
    if (c.status === 'HARVEST_DUE') harvestDueCount += 1;
    if (c.status === 'OVERDUE') overdueCount += 1;
  }

  const totalSalesMinor = opts.sales.reduce((s, x) => s + Number(x.total_minor || 0), 0);
  const writeoffLossMinor = opts.writeoffs.reduce((s, w) => s + Number(w.loss_value_minor || 0), 0);
  const unverifiedPoliciesCount = Object.values(opts.resolved_policy.rule_statuses).filter(
    (s) => s === 'NEEDS_VERIFICATION'
  ).length;

  return {
    products_count: opts.products.length,
    unverified_products_count: unverifiedProductsCount,
    restricted_products_count: restrictedProductsCount,
    active_batches_count: activeBatches,
    near_expiry_batches_count: nearExpiryBatches,
    expired_batches_count: expiredBatches,
    recalled_batches_count: recalledBatches,
    active_recalls_count: activeRecallsCount,
    pending_recall_notifications_count: pendingRecallNotifs,
    stock_value_minor: stockValueMinor,
    farmers_count: opts.farmers.length,
    seasonal_credit_outstanding_minor: creditOutstandingMinor,
    harvest_due_credits_count: harvestDueCount,
    overdue_credits_count: overdueCount,
    sales_count: opts.sales.length,
    total_sales_minor: totalSalesMinor,
    writeoff_loss_minor: writeoffLossMinor,
    unverified_policies_count: unverifiedPoliciesCount,
  };
}
