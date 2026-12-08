import type { PostingJournalInput, PostingLineInput } from '../accounting/posting.ts';
import { buildBalancedJournalEntry } from '../erpAccounting.ts';
import { minorToKes } from '../migration/normalizeVendorState.ts';
import type {
  ProduceFreshnessAlert,
  ProduceFreshnessStatus,
  ProduceGradeRecord,
  ProducePaymentMode,
  ProducePolicyRuleKey,
  ProducePolicyRuleRecord,
  ProduceSourcingBatchRecord,
  ProduceWastageReasonRecord,
  ScaleWeightReading,
} from './types.ts';

export const PRODUCE_SHRINKAGE_ACCOUNT_CODE = '5105';
export const PRODUCE_INVENTORY_ACCOUNT_CODE = '1300';
export const PRODUCE_PAYABLES_ACCOUNT_CODE = '2010';
export const PRODUCE_DISCOUNT_RECOVERY_ACCOUNT_CODE = '4110';

export function cashAccountForProduceMethod(method: 'cash' | 'mpesa' | 'bank'): string {
  if (method === 'cash') return '1010';
  if (method === 'bank') return '1030';
  return '1020';
}

function assertProduceJournalViaErpEngine(input: PostingJournalInput): PostingJournalInput {
  const linesForAssertion = input.lines.map((l) => ({
    account_code: l.account_code,
    debit_kes: minorToKes(Math.max(0, Math.round(Number(l.debit_minor || 0)))),
    credit_kes: minorToKes(Math.max(0, Math.round(Number(l.credit_minor || 0)))),
    ...(l.line_memo ? { line_memo: l.line_memo } : {}),
    ...(l.dimension_tag ? { dimension_tag: l.dimension_tag } : {}),
  }));
  buildBalancedJournalEntry({
    id: input.id || `chk_${input.source_id}`,
    business_id: input.business_id,
    legal_entity_id: input.legal_entity_id,
    branch_id: input.branch_id,
    entry_date: input.entry_date,
    source_type: input.source_type,
    source_id: input.source_id,
    memo: input.memo,
    currency: input.currency || 'KES',
    fx_rate: input.fx_rate ?? 1,
    created_by: input.created_by,
    created_at: input.created_at || new Date().toISOString(),
    lines: linesForAssertion,
  });
  const sumD = input.lines.reduce((s, l) => s + Math.max(0, Math.round(Number(l.debit_minor || 0))), 0);
  const sumC = input.lines.reduce((s, l) => s + Math.max(0, Math.round(Number(l.credit_minor || 0))), 0);
  if (sumD !== sumC || sumD <= 0) {
    throw new Error(`Unbalanced produce journal (${input.source_type}): debit=${sumD} credit=${sumC}`);
  }
  return input;
}

/**
 * Parses common serial/BLE ASCII scale weight frames such as:
 * - "ST,GS,+  1.250kg"
 * - "US,NT,  0.840 kg"
 * - "1250 g"
 * - "W:002.35"
 */
export function parseWeightScaleFrame(raw: string): ScaleWeightReading | null {
  const text = String(raw || '').trim();
  if (!text) return null;

  const upper = text.toUpperCase();
  const unstable =
    upper.startsWith('US') || upper.includes(',US,') || upper.includes('UNSTABLE');
  const stable =
    !unstable &&
    (upper.startsWith('ST') || upper.includes(',ST,') || !upper.includes('US'));

  const unitMatch = /([+-]?\s*\d+(?:\.\d+)?)\s*(KG|G|LB)?/i.exec(text);
  if (!unitMatch) return null;

  const numeric = Number.parseFloat(unitMatch[1].replace(/\s+/g, ''));
  if (!Number.isFinite(numeric) || numeric < 0) return null;

  const rawUnit = (unitMatch[2] || 'KG').toLowerCase();
  let unit: 'kg' | 'g' | 'lb' = 'kg';
  let grams = 0;

  if (rawUnit === 'g') {
    unit = 'g';
    grams = Math.round(numeric);
  } else if (rawUnit === 'lb') {
    unit = 'lb';
    grams = Math.round(numeric * 453.59237);
  } else {
    unit = 'kg';
    grams = Math.round(numeric * 1000);
  }

  return {
    grams,
    kg: Math.round((grams / 1000) * 1000) / 1000,
    stable,
    unit,
    raw: text,
  };
}

/**
 * Decodes Bluetooth SIG Weight Measurement characteristic (UUID 0x2A9D).
 * Flags bit 0: 0 = SI (kg with 0.005 kg resolution), 1 = Imperial (lb with 0.01 lb resolution).
 */
export function parseBleWeightMeasurementBytes(bytes: Uint8Array): ScaleWeightReading | null {
  if (!bytes || bytes.length < 3) return null;
  const flags = bytes[0];
  const isImperial = (flags & 0x01) === 1;
  const rawVal = bytes[1] | (bytes[2] << 8);
  if (rawVal === 0xffff) return null;

  if (isImperial) {
    const lb = rawVal * 0.01;
    const grams = Math.round(lb * 453.59237);
    return {
      grams,
      kg: Math.round((grams / 1000) * 1000) / 1000,
      stable: true,
      unit: 'lb',
      raw: `${lb.toFixed(2)} lb`,
    };
  }

  const kg = rawVal * 0.005;
  const grams = Math.round(kg * 1000);
  return {
    grams,
    kg: Math.round((grams / 1000) * 1000) / 1000,
    stable: true,
    unit: 'kg',
    raw: `${kg.toFixed(3)} kg`,
  };
}

export function computeVariableWeightPriceMinor(opts: {
  grossWeightGrams: number;
  tareGrams?: number;
  pricePerKgMinor: number;
  gradeMultiplierBps?: number;
}): {
  netGrams: number;
  netKg: number;
  effectivePricePerKgMinor: number;
  lineTotalMinor: number;
} {
  const gross = Math.max(0, Math.round(Number(opts.grossWeightGrams || 0)));
  const tare = Math.max(0, Math.round(Number(opts.tareGrams || 0)));
  const netGrams = Math.max(0, gross - tare);
  const netKg = Math.round((netGrams / 1000) * 1000) / 1000;
  const basePricePerKg = Math.max(0, Math.round(Number(opts.pricePerKgMinor || 0)));
  const multBps = Math.max(0, Math.round(Number(opts.gradeMultiplierBps ?? 10000)));
  const effectivePricePerKgMinor = Math.round((basePricePerKg * multBps) / 10000);
  const lineTotalMinor = Math.round((netGrams * effectivePricePerKgMinor) / 1000);
  return {
    netGrams,
    netKg,
    effectivePricePerKgMinor,
    lineTotalMinor,
  };
}

export function computeBatchCostMinor(opts: {
  netWeightGrams: number;
  costPerKgMinor: number;
  transportCostMinor?: number;
}): {
  produceCostMinor: number;
  transportCostMinor: number;
  totalCostMinor: number;
  effectiveLandedCostPerKgMinor: number;
} {
  const netGrams = Math.max(0, Math.round(Number(opts.netWeightGrams || 0)));
  const costPerKg = Math.max(0, Math.round(Number(opts.costPerKgMinor || 0)));
  const transport = Math.max(0, Math.round(Number(opts.transportCostMinor || 0)));
  const produceCostMinor = Math.round((netGrams * costPerKg) / 1000);
  const totalCostMinor = produceCostMinor + transport;
  const effectiveLandedCostPerKgMinor =
    netGrams > 0 ? Math.round((totalCostMinor * 1000) / netGrams) : costPerKg;
  return {
    produceCostMinor,
    transportCostMinor: transport,
    totalCostMinor,
    effectiveLandedCostPerKgMinor,
  };
}

export function computeWastageLossMinor(opts: {
  weightGrams: number;
  unitCostPerKgMinor: number;
}): number {
  const grams = Math.max(0, Math.round(Number(opts.weightGrams || 0)));
  const unitCost = Math.max(0, Math.round(Number(opts.unitCostPerKgMinor || 0)));
  return Math.round((grams * unitCost) / 1000);
}

export function resolveEffectiveProduceRule(
  rules: readonly ProducePolicyRuleRecord[],
  opts: {
    business_id: string;
    branch_id: string;
    rule_key: ProducePolicyRuleKey;
    as_of_date: string;
  }
): ProducePolicyRuleRecord | null {
  const date = opts.as_of_date.slice(0, 10);
  const candidates = rules.filter((r) => {
    if (r.business_id !== opts.business_id) return false;
    if (r.rule_key !== opts.rule_key || Number(r.active) === 0) return false;
    if (r.branch_id !== opts.branch_id && r.branch_id !== '*') return false;
    if (r.effective_from > date) return false;
    if (r.effective_to && r.effective_to < date) return false;
    return true;
  });
  if (candidates.length === 0) return null;
  candidates.sort((a, b) => {
    const branchScoreA = a.branch_id === opts.branch_id ? 1 : 0;
    const branchScoreB = b.branch_id === opts.branch_id ? 1 : 0;
    if (branchScoreA !== branchScoreB) return branchScoreB - branchScoreA;
    return b.effective_from.localeCompare(a.effective_from);
  });
  return candidates[0];
}

export function resolveEffectiveProduceGrade(
  grades: readonly ProduceGradeRecord[],
  opts: { business_id: string; grade_code: string; as_of_date: string }
): ProduceGradeRecord | null {
  const date = opts.as_of_date.slice(0, 10);
  const candidates = grades.filter((g) => {
    if (g.business_id !== opts.business_id) return false;
    if (g.grade_code !== opts.grade_code || Number(g.active) === 0) return false;
    if (g.effective_from > date) return false;
    if (g.effective_to && g.effective_to < date) return false;
    return true;
  });
  if (candidates.length === 0) return null;
  candidates.sort((a, b) => b.effective_from.localeCompare(a.effective_from));
  return candidates[0];
}

export function resolveEffectiveWastageReason(
  reasons: readonly ProduceWastageReasonRecord[],
  opts: { business_id: string; reason_code: string; as_of_date: string }
): ProduceWastageReasonRecord | null {
  const date = opts.as_of_date.slice(0, 10);
  const candidates = reasons.filter((r) => {
    if (r.business_id !== opts.business_id) return false;
    if (r.reason_code !== opts.reason_code || Number(r.active) === 0) return false;
    if (r.effective_from > date) return false;
    if (r.effective_to && r.effective_to < date) return false;
    return true;
  });
  if (candidates.length === 0) return null;
  candidates.sort((a, b) => b.effective_from.localeCompare(a.effective_from));
  return candidates[0];
}

export function addDaysToIsoDate(isoDate: string, days: number): string {
  const clean = isoDate.slice(0, 10);
  const [y, m, d] = clean.split('-').map((n) => Number.parseInt(n, 10));
  if (!y || !m || !d) return clean;
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + Math.trunc(days));
  return dt.toISOString().slice(0, 10);
}

export function diffIsoDays(fromDate: string, toDate: string): number {
  const [y1, m1, d1] = fromDate.slice(0, 10).split('-').map((n) => Number.parseInt(n, 10));
  const [y2, m2, d2] = toDate.slice(0, 10).split('-').map((n) => Number.parseInt(n, 10));
  if (!y1 || !m1 || !d1 || !y2 || !m2 || !d2) return 0;
  const t1 = Date.UTC(y1, m1 - 1, d1);
  const t2 = Date.UTC(y2, m2 - 1, d2);
  return Math.round((t2 - t1) / 86_400_000);
}

export function evaluateBatchFreshness(opts: {
  batch: Pick<
    ProduceSourcingBatchRecord,
    | 'id'
    | 'batch_no'
    | 'sku_id'
    | 'item_name'
    | 'grade_code'
    | 'remaining_grams'
    | 'harvest_date'
    | 'expiry_date'
  >;
  as_of_date: string;
  near_expiry_days: number;
  near_expiry_markdown_bps?: number;
}): ProduceFreshnessAlert {
  const remGrams = Math.max(0, Math.round(Number(opts.batch.remaining_grams || 0)));
  const daysRemaining = diffIsoDays(opts.as_of_date, opts.batch.expiry_date);
  let freshness_status: ProduceFreshnessStatus = 'FRESH';
  let recommended_markdown_bps = 0;

  if (remGrams <= 0) {
    freshness_status = 'EXHAUSTED';
  } else if (daysRemaining < 0) {
    freshness_status = 'EXPIRED';
    recommended_markdown_bps = 10000;
  } else if (daysRemaining <= Math.max(0, Math.trunc(opts.near_expiry_days))) {
    freshness_status = 'NEAR_EXPIRY';
    recommended_markdown_bps = Math.max(0, Math.round(Number(opts.near_expiry_markdown_bps ?? 2500)));
  }

  return {
    batch_id: opts.batch.id,
    batch_no: opts.batch.batch_no,
    sku_id: opts.batch.sku_id,
    item_name: opts.batch.item_name,
    grade_code: opts.batch.grade_code,
    remaining_grams: remGrams,
    harvest_date: opts.batch.harvest_date,
    expiry_date: opts.batch.expiry_date,
    days_remaining: daysRemaining,
    freshness_status,
    recommended_markdown_bps,
  };
}

export function buildProduceIntakeJournalInput(opts: {
  journalId?: string;
  businessId: string;
  legalEntityId?: string;
  branchId: string;
  entryDate: string;
  batchId: string;
  batchNo: string;
  itemName: string;
  farmerName: string;
  totalCostMinor: number;
  paymentMode: ProducePaymentMode;
  createdBy?: string;
}): PostingJournalInput {
  const totalMinor = Math.max(0, Math.round(Number(opts.totalCostMinor || 0)));
  const creditAccount =
    opts.paymentMode === 'CASH'
      ? '1010'
      : opts.paymentMode === 'MPESA'
        ? '1020'
        : opts.paymentMode === 'BANK'
          ? '1030'
          : PRODUCE_PAYABLES_ACCOUNT_CODE;

  return assertProduceJournalViaErpEngine({
    ...(opts.journalId ? { id: opts.journalId } : {}),
    business_id: opts.businessId,
    legal_entity_id: opts.legalEntityId,
    branch_id: opts.branchId,
    entry_date: opts.entryDate,
    source_type: 'INVENTORY_RECEIPT',
    source_id: opts.batchId,
    memo: `Produce farm intake ${opts.batchNo} · ${opts.itemName} (${opts.farmerName})`,
    created_by: opts.createdBy,
    lines: [
      {
        account_code: PRODUCE_INVENTORY_ACCOUNT_CODE,
        debit_minor: totalMinor,
        credit_minor: 0,
        branch_id: opts.branchId,
        line_memo: `Produce stock intake ${opts.batchNo}`,
      },
      {
        account_code: creditAccount,
        debit_minor: 0,
        credit_minor: totalMinor,
        branch_id: opts.branchId,
        line_memo:
          opts.paymentMode === 'CREDIT'
            ? `Farm payable · ${opts.farmerName}`
            : `Farm gate paid (${opts.paymentMode}) · ${opts.farmerName}`,
      },
    ],
  });
}

export function buildProduceWastageJournalInput(opts: {
  journalId?: string;
  businessId: string;
  legalEntityId?: string;
  branchId: string;
  entryDate: string;
  wastageId: string;
  itemName: string;
  reasonCode: string;
  lossValueMinor: number;
  shrinkageAccountCode?: string;
  inventoryAccountCode?: string;
  createdBy?: string;
}): PostingJournalInput {
  const lossMinor = Math.max(0, Math.round(Number(opts.lossValueMinor || 0)));
  const shrinkageAccount =
    String(opts.shrinkageAccountCode || PRODUCE_SHRINKAGE_ACCOUNT_CODE).trim() ||
    PRODUCE_SHRINKAGE_ACCOUNT_CODE;
  const inventoryAccount =
    String(opts.inventoryAccountCode || PRODUCE_INVENTORY_ACCOUNT_CODE).trim() ||
    PRODUCE_INVENTORY_ACCOUNT_CODE;

  return assertProduceJournalViaErpEngine({
    ...(opts.journalId ? { id: opts.journalId } : {}),
    business_id: opts.businessId,
    legal_entity_id: opts.legalEntityId,
    branch_id: opts.branchId,
    entry_date: opts.entryDate,
    source_type: 'INVENTORY_WRITEDOWN',
    source_id: opts.wastageId,
    memo: `Produce wastage (${opts.reasonCode}) · ${opts.itemName}`,
    created_by: opts.createdBy,
    lines: [
      {
        account_code: shrinkageAccount,
        debit_minor: lossMinor,
        credit_minor: 0,
        branch_id: opts.branchId,
        line_memo: `Produce shrinkage (${opts.reasonCode})`,
      },
      {
        account_code: inventoryAccount,
        debit_minor: 0,
        credit_minor: lossMinor,
        branch_id: opts.branchId,
        line_memo: `Stock relief · ${opts.itemName}`,
      },
    ],
  });
}

export function buildProduceSettlementJournalInput(opts: {
  journalId?: string;
  businessId: string;
  legalEntityId?: string;
  branchId: string;
  entryDate: string;
  settlementId: string;
  settlementNo: string;
  farmerName: string;
  paymentMethod: 'cash' | 'mpesa' | 'bank';
  grossAmountMinor: number;
  deductionMinor: number;
  createdBy?: string;
}): PostingJournalInput {
  const gross = Math.max(0, Math.round(opts.grossAmountMinor));
  const deduction = Math.max(0, Math.min(gross, Math.round(opts.deductionMinor)));
  const netPaid = gross - deduction;
  const cashAccount = cashAccountForProduceMethod(opts.paymentMethod);

  const lines: PostingLineInput[] = [
    {
      account_code: PRODUCE_PAYABLES_ACCOUNT_CODE,
      debit_minor: gross,
      credit_minor: 0,
      branch_id: opts.branchId,
      line_memo: `Settle produce batches · ${opts.farmerName}`,
    },
  ];
  if (netPaid > 0) {
    lines.push({
      account_code: cashAccount,
      debit_minor: 0,
      credit_minor: netPaid,
      branch_id: opts.branchId,
      line_memo: `${opts.paymentMethod.toUpperCase()} payout · ${opts.settlementNo}`,
    });
  }
  if (deduction > 0) {
    lines.push({
      account_code: PRODUCE_DISCOUNT_RECOVERY_ACCOUNT_CODE,
      debit_minor: 0,
      credit_minor: deduction,
      branch_id: opts.branchId,
      line_memo: `Crate/quality/advance deduction · ${opts.settlementNo}`,
    });
  }

  return assertProduceJournalViaErpEngine({
    ...(opts.journalId ? { id: opts.journalId } : {}),
    business_id: opts.businessId,
    legal_entity_id: opts.legalEntityId,
    branch_id: opts.branchId,
    entry_date: opts.entryDate,
    source_type: 'AP_PAYMENT',
    source_id: opts.settlementId,
    memo: `Produce supplier settlement ${opts.settlementNo} · ${opts.farmerName}`,
    created_by: opts.createdBy,
    lines,
  });
}

export function computeMarketPriceComparison(opts: {
  ourPricePerKgMinor: number;
  marketPriceMinor: number;
  qty: number;
}): {
  normalizedMarketPerUnitMinor: number;
  varianceMinor: number;
  varianceBps: number;
  position: 'BELOW_MARKET' | 'AT_MARKET' | 'ABOVE_MARKET';
} {
  const qty = Number(opts.qty || 1) > 0 ? Number(opts.qty) : 1;
  const normalizedMarketPerUnitMinor = Math.round(
    Math.max(0, Number(opts.marketPriceMinor || 0)) / qty
  );
  const our = Math.max(0, Math.round(Number(opts.ourPricePerKgMinor || 0)));
  const varianceMinor = our - normalizedMarketPerUnitMinor;
  const varianceBps =
    normalizedMarketPerUnitMinor > 0
      ? Math.round((varianceMinor * 10000) / normalizedMarketPerUnitMinor)
      : 0;
  const position =
    Math.abs(varianceBps) <= 200
      ? 'AT_MARKET'
      : varianceBps < 0
        ? 'BELOW_MARKET'
        : 'ABOVE_MARKET';
  return {
    normalizedMarketPerUnitMinor,
    varianceMinor,
    varianceBps,
    position,
  };
}
