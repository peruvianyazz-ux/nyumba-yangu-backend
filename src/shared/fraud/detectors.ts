import type {
  FraudAlertRecord,
  FraudDatasetInput,
  FraudDetectedAlert,
  FraudDetectorKey,
  FraudDetectorRuleRecord,
  FraudEvidenceInput,
  FraudEvidencePack,
  FraudEvidenceRecord,
  FraudRuleKey,
  FraudRuleUnit,
  FraudScanResult,
  FraudSeverity,
  FraudThresholdPolicy,
} from './types.ts';

const MS_PER_DAY = 86_400_000;

export const FRAUD_RULE_DEFAULTS: ReadonlyArray<{
  key: FraudRuleKey;
  valueInt: number;
  unit: FraudRuleUnit;
  label: string;
  note: string;
}> = [
  {
    key: 'VOID_SPIKE_ZSCORE_X100',
    valueInt: 200,
    unit: 'x100',
    label: 'Cashier Void Spike Z-Score (x100)',
    note: 'Cashier void rate z-score threshold (200 = 2.00 std dev above peer mean).',
  },
  {
    key: 'VOID_MIN_COUNT',
    valueInt: 3,
    unit: 'count',
    label: 'Minimum Void Count in Window',
    note: 'Minimum voided transactions in window before flagging a cashier void spike.',
  },
  {
    key: 'REFUND_SPIKE_ZSCORE_X100',
    valueInt: 200,
    unit: 'x100',
    label: 'Cashier Refund Spike Z-Score (x100)',
    note: 'Cashier refund/credit-note rate z-score threshold (200 = 2.00 std dev above peer mean).',
  },
  {
    key: 'REFUND_MIN_COUNT',
    valueInt: 3,
    unit: 'count',
    label: 'Minimum Refund Count in Window',
    note: 'Minimum refund transactions in window before flagging a cashier refund spike.',
  },
  {
    key: 'DISCOUNT_ABUSE_BPS',
    valueInt: 2000,
    unit: 'bps',
    label: 'Single-Sale Discount Ceiling (bps)',
    note: 'Single-sale or override discount ceiling (2000 bps = 20.00%) before flagging discount abuse.',
  },
  {
    key: 'DISCOUNT_CASHIER_ZSCORE_X100',
    valueInt: 200,
    unit: 'x100',
    label: 'Cashier Discount Rate Z-Score (x100)',
    note: 'Cashier average discount rate z-score threshold (200 = 2.00 std dev above peers).',
  },
  {
    key: 'CASH_VARIANCE_ABS_MINOR',
    valueInt: 50000,
    unit: 'minor',
    label: 'Shift Cash Variance Threshold (minor)',
    note: 'Single shift cash shortage/overage threshold in minor units (50000 = KES 500.00).',
  },
  {
    key: 'CASH_VARIANCE_TREND_SHIFTS',
    valueInt: 3,
    unit: 'count',
    label: 'Consecutive Short Shifts Trend',
    note: 'Consecutive short shifts required to flag a cash variance trend.',
  },
  {
    key: 'STOCK_ADJ_ZSCORE_X100',
    valueInt: 250,
    unit: 'x100',
    label: 'Stock Adjustment Z-Score (x100)',
    note: 'Statistical z-score threshold for unusual stock adjustment quantities (250 = 2.50 std dev).',
  },
  {
    key: 'STOCK_ADJ_ABS_VALUE_MINOR',
    valueInt: 1000000,
    unit: 'minor',
    label: 'Stock Adjustment Value Cutoff (minor)',
    note: 'Absolute stock adjustment value threshold (1000000 = KES 10,000.00).',
  },
  {
    key: 'DUP_SUPPLIER_NAME_SIM_BPS',
    valueInt: 8500,
    unit: 'bps',
    label: 'Duplicate Supplier Name Similarity (bps)',
    note: 'Fuzzy supplier name similarity threshold (8500 bps = 85.00%) for duplicate vendor detection.',
  },
  {
    key: 'JOURNAL_BACKDATE_DAYS',
    valueInt: 7,
    unit: 'days',
    label: 'Max Journal Backdate Lag (days)',
    note: 'Maximum allowed days between entry_date and created_at before flagging backdated journals.',
  },
  {
    key: 'BUSINESS_OPEN_HOUR',
    valueInt: 6,
    unit: 'hour',
    label: 'Operating Open Hour (0-23 EAT)',
    note: 'Normal operating opening hour (06:00 EAT) for after-hours activity detection.',
  },
  {
    key: 'BUSINESS_CLOSE_HOUR',
    valueInt: 22,
    unit: 'hour',
    label: 'Operating Close Hour (0-23 EAT)',
    note: 'Normal operating closing hour (22:00 EAT) for after-hours activity detection.',
  },
  {
    key: 'ROUND_NUMBER_MOD_MINOR',
    valueInt: 100000,
    unit: 'minor',
    label: 'Round-Number Divisor (minor)',
    note: 'Round-number divisor in minor units (100000 = exact KES 1,000 multiples).',
  },
  {
    key: 'ROUND_NUMBER_MIN_RATIO_BPS',
    valueInt: 4000,
    unit: 'bps',
    label: 'Round-Number Share Threshold (bps)',
    note: 'Minimum round-number transaction share (4000 bps = 40.00%) to flag clustering.',
  },
  {
    key: 'ROUND_NUMBER_MIN_SAMPLE',
    valueInt: 5,
    unit: 'count',
    label: 'Round-Number Min Sample Size',
    note: 'Minimum sample size per actor/supplier before testing round-number clustering.',
  },
  {
    key: 'MARGIN_DROP_BPS',
    valueInt: 1000,
    unit: 'bps',
    label: 'SKU Margin Drop Threshold (bps)',
    note: 'Minimum sudden SKU gross margin drop (1000 bps = 10.00 pp below baseline).',
  },
  {
    key: 'MARGIN_DROP_ZSCORE_X100',
    valueInt: 200,
    unit: 'x100',
    label: 'SKU Margin Drop Z-Score (x100)',
    note: 'SKU margin drop z-score threshold (200 = 2.00 std dev below historical SKU margin).',
  },
];

export function buildDefaultSeedFraudRules(
  businessId: string,
  nowIso = '2026-12-06T00:00:00Z'
): FraudDetectorRuleRecord[] {
  return FRAUD_RULE_DEFAULTS.map((d) => ({
    id: `fdr_${d.key.toLowerCase()}_${businessId}`,
    business_id: businessId,
    branch_id: '*',
    rule_key: d.key,
    value_int: d.valueInt,
    unit: d.unit,
    effective_from: '2025-01-01',
    effective_to: null,
    verification_status: 'NEEDS_VERIFICATION',
    active: 1,
    note: d.note,
    created_by: businessId,
    created_at: nowIso,
    updated_at: nowIso,
  }));
}

function clampInt(val: number, min: number, max: number): number {
  if (!Number.isFinite(val)) return min;
  return Math.max(min, Math.min(max, Math.round(val)));
}

function severityFromScore(score: number): FraudSeverity {
  if (score >= 80) return 'CRITICAL';
  if (score >= 60) return 'HIGH';
  if (score >= 35) return 'MEDIUM';
  return 'LOW';
}

function meanAndSampleStdDev(values: readonly number[]): { mean: number; stddev: number } {
  if (values.length === 0) return { mean: 0, stddev: 0 };
  const mean = values.reduce((acc, v) => acc + v, 0) / values.length;
  if (values.length === 1) return { mean, stddev: 0 };
  const variance =
    values.reduce((acc, v) => {
      const diff = v - mean;
      return acc + diff * diff;
    }, 0) /
    (values.length - 1);
  return { mean, stddev: Math.sqrt(Math.max(0, variance)) };
}

function leaveOneOutZScore(
  values: readonly number[],
  index: number,
  minStdFloor: number
): number {
  if (values.length < 2) return 0;
  const peers: number[] = [];
  for (let i = 0; i < values.length; i += 1) {
    if (i !== index) peers.push(values[i]);
  }
  const { mean, stddev } = meanAndSampleStdDev(peers);
  const denom = Math.max(stddev, minStdFloor);
  if (denom <= 0) return 0;
  return (values[index] - mean) / denom;
}

function daysBetweenIso(earlierIso: string, laterIso: string): number {
  const a = Date.parse(`${earlierIso.slice(0, 10)}T00:00:00Z`);
  const b = Date.parse(`${laterIso.slice(0, 10)}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
  return Math.round((b - a) / MS_PER_DAY);
}

function addDaysIso(isoDate: string, deltaDays: number): string {
  const ms = Date.parse(`${isoDate.slice(0, 10)}T00:00:00Z`);
  if (!Number.isFinite(ms)) return isoDate.slice(0, 10);
  return new Date(ms + deltaDays * MS_PER_DAY).toISOString().slice(0, 10);
}

function resolveRuleValue(
  rules: readonly FraudDetectorRuleRecord[],
  opts: {
    business_id: string;
    branch_id: string;
    rule_key: FraudRuleKey;
    as_of_date: string;
    fallback: number;
  }
): { value: number; verified: boolean } {
  const cleanDate = opts.as_of_date.slice(0, 10);
  const matching = rules
    .filter(
      (r) =>
        Number(r.active) === 1 &&
        r.business_id === opts.business_id &&
        r.rule_key === opts.rule_key &&
        (r.branch_id === opts.branch_id || r.branch_id === '*') &&
        r.effective_from.slice(0, 10) <= cleanDate &&
        (!r.effective_to || r.effective_to.slice(0, 10) >= cleanDate)
    )
    .sort((a, b) => {
      const aSpec = a.branch_id === opts.branch_id ? 1 : 0;
      const bSpec = b.branch_id === opts.branch_id ? 1 : 0;
      if (aSpec !== bSpec) return bSpec - aSpec;
      return b.effective_from.localeCompare(a.effective_from);
    });

  if (matching.length === 0) {
    return { value: opts.fallback, verified: false };
  }
  return {
    value: Math.max(0, Math.round(Number(matching[0].value_int ?? opts.fallback))),
    verified: matching[0].verification_status === 'VERIFIED',
  };
}

export function resolveFraudThresholdPolicy(
  rules: readonly FraudDetectorRuleRecord[],
  opts: {
    business_id: string;
    branch_id?: string;
    as_of_date?: string;
  }
): FraudThresholdPolicy {
  const branchId = (opts.branch_id || 'main').trim() || 'main';
  const asOfDate = (opts.as_of_date || new Date().toISOString()).slice(0, 10);
  const unverified: FraudRuleKey[] = [];

  const get = (key: FraudRuleKey, fallback: number): number => {
    const res = resolveRuleValue(rules, {
      business_id: opts.business_id,
      branch_id: branchId,
      rule_key: key,
      as_of_date: asOfDate,
      fallback,
    });
    if (!res.verified) unverified.push(key);
    return res.value;
  };

  return {
    business_id: opts.business_id,
    branch_id: branchId,
    as_of_date: asOfDate,
    void_spike_zscore_x100: get('VOID_SPIKE_ZSCORE_X100', 200),
    void_min_count: Math.max(1, get('VOID_MIN_COUNT', 3)),
    refund_spike_zscore_x100: get('REFUND_SPIKE_ZSCORE_X100', 200),
    refund_min_count: Math.max(1, get('REFUND_MIN_COUNT', 3)),
    discount_abuse_bps: get('DISCOUNT_ABUSE_BPS', 2000),
    discount_cashier_zscore_x100: get('DISCOUNT_CASHIER_ZSCORE_X100', 200),
    cash_variance_abs_minor: get('CASH_VARIANCE_ABS_MINOR', 50000),
    cash_variance_trend_shifts: Math.max(2, get('CASH_VARIANCE_TREND_SHIFTS', 3)),
    stock_adj_zscore_x100: get('STOCK_ADJ_ZSCORE_X100', 250),
    stock_adj_abs_value_minor: get('STOCK_ADJ_ABS_VALUE_MINOR', 1000000),
    dup_supplier_name_sim_bps: clampInt(get('DUP_SUPPLIER_NAME_SIM_BPS', 8500), 5000, 10000),
    journal_backdate_days: get('JOURNAL_BACKDATE_DAYS', 7),
    business_open_hour: clampInt(get('BUSINESS_OPEN_HOUR', 6), 0, 23),
    business_close_hour: clampInt(get('BUSINESS_CLOSE_HOUR', 22), 1, 24),
    round_number_mod_minor: Math.max(100, get('ROUND_NUMBER_MOD_MINOR', 100000)),
    round_number_min_ratio_bps: clampInt(get('ROUND_NUMBER_MIN_RATIO_BPS', 4000), 500, 10000),
    round_number_min_sample: Math.max(2, get('ROUND_NUMBER_MIN_SAMPLE', 5)),
    margin_drop_bps: get('MARGIN_DROP_BPS', 1000),
    margin_drop_zscore_x100: get('MARGIN_DROP_ZSCORE_X100', 200),
    unverified_rule_keys: unverified,
  };
}

function windowBounds(dataset: FraudDatasetInput): { start: string; end: string } {
  const end = dataset.as_of_date.slice(0, 10);
  const start = addDaysIso(end, -Math.max(1, dataset.lookback_days));
  return { start, end };
}

/**
 * 1. Void and refund spikes per cashier
 */
export function detectVoidAndRefundSpikes(
  dataset: FraudDatasetInput,
  policy: FraudThresholdPolicy
): FraudDetectedAlert[] {
  const { start, end } = windowBounds(dataset);

  interface CashierBucket {
    cashierId: string;
    cashierName: string;
    branchId: string;
    totalTx: number;
    voidCount: number;
    refundCount: number;
    voidMinor: number;
    refundMinor: number;
    seenVoidKeys: Set<string>;
    evidence: FraudEvidenceInput[];
  }

  const buckets = new Map<string, CashierBucket>();
  const ensureBucket = (id: string, name: string, branchId: string): CashierBucket => {
    const cleanId = id.trim() || name.trim().toLowerCase().replace(/\s+/g, '_') || 'unknown';
    const key = `${branchId}::${cleanId}`;
    let b = buckets.get(key);
    if (!b) {
      b = {
        cashierId: cleanId,
        cashierName: name.trim() || cleanId,
        branchId,
        totalTx: 0,
        voidCount: 0,
        refundCount: 0,
        voidMinor: 0,
        refundMinor: 0,
        seenVoidKeys: new Set<string>(),
        evidence: [],
      };
      buckets.set(key, b);
    }
    return b;
  };

  for (const s of dataset.sales) {
    const cashierId = (s.cashier_id || s.cashier_name || 'owner').trim();
    const cashierName = (s.cashier_name || cashierId).trim();
    const b = ensureBucket(cashierId, cashierName, s.branch_id || 'main');
    b.totalTx += 1;

    const isRefund = s.rcpt_ty_cd === 'R' || Boolean(s.credit_note_of_receipt_id);
    if (isRefund) {
      const amt = Math.abs(Math.round(Number(s.total_minor || 0)));
      b.refundCount += 1;
      b.refundMinor += amt;
      b.evidence.push({
        branch_id: b.branchId,
        evidence_type: 'pos_refund_sale',
        record_id: s.id,
        record_ref: s.receipt_no || s.id,
        occurred_at: s.created_at || s.sale_date,
        actor_id: cashierId,
        actor_name: cashierName,
        amount_minor: amt,
        detail: {
          rcpt_ty_cd: s.rcpt_ty_cd,
          rfd_rsn_cd: s.rfd_rsn_cd || null,
          credit_note_of_receipt_id: s.credit_note_of_receipt_id || null,
          payment_method: s.payment_method,
        },
      });
    }
  }

  for (const ev of dataset.pos_audit_events) {
    if (ev.event_type !== 'SALE_VOIDED' && ev.event_type !== 'CART_LINE_REMOVED') continue;
    if (ev.event_type !== 'SALE_VOIDED') continue;
    const cashierId = (ev.staff_id || ev.staff_name || 'unknown').trim();
    const cashierName = (ev.staff_name || cashierId).trim();
    const b = ensureBucket(cashierId, cashierName, ev.branch_id || 'main');
    const dedupKey = ev.receipt_no ? `rcpt:${ev.receipt_no}` : `ev:${ev.id}`;
    if (b.seenVoidKeys.has(dedupKey)) continue;
    b.seenVoidKeys.add(dedupKey);
    b.totalTx += 1;
    b.voidCount += 1;
    const amt = Math.abs(Math.round(Number(ev.original_amount_minor || ev.delta_amount_minor || 0)));
    b.voidMinor += amt;
    b.evidence.push({
      branch_id: b.branchId,
      evidence_type: 'pos_audit_void',
      record_id: ev.id,
      record_ref: ev.receipt_no || ev.id,
      occurred_at: ev.created_at,
      actor_id: cashierId,
      actor_name: cashierName,
      amount_minor: amt,
      detail: {
        event_type: ev.event_type,
        reason: ev.reason || null,
        sku_name: ev.sku_name || null,
      },
    });
  }

  const allBuckets = Array.from(buckets.values());
  if (allBuckets.length === 0) return [];

  const voidRates = allBuckets.map((b) => (b.totalTx > 0 ? b.voidCount / b.totalTx : 0));
  const refundRates = allBuckets.map((b) => (b.totalTx > 0 ? b.refundCount / b.totalTx : 0));
  const voidCounts = allBuckets.map((b) => b.voidCount);
  const refundCounts = allBuckets.map((b) => b.refundCount);

  const voidZThresh = policy.void_spike_zscore_x100 / 100;
  const refundZThresh = policy.refund_spike_zscore_x100 / 100;

  const alerts: FraudDetectedAlert[] = [];

  for (let i = 0; i < allBuckets.length; i += 1) {
    const b = allBuckets[i];
    const voidRate = voidRates[i];
    const refundRate = refundRates[i];

    const voidRateZ = leaveOneOutZScore(voidRates, i, 0.05);
    const voidCountZ = leaveOneOutZScore(voidCounts, i, 1);
    const voidZ = Math.max(voidRateZ, voidCountZ);

    const refundRateZ = leaveOneOutZScore(refundRates, i, 0.05);
    const refundCountZ = leaveOneOutZScore(refundCounts, i, 1);
    const refundZ = Math.max(refundRateZ, refundCountZ);

    const singlePeerFallbackVoid =
      allBuckets.length === 1 && b.voidCount >= policy.void_min_count && voidRate >= 0.15;
    const singlePeerFallbackRefund =
      allBuckets.length === 1 && b.refundCount >= policy.refund_min_count && refundRate >= 0.15;

    const voidSpike =
      b.voidCount >= policy.void_min_count && (voidZ >= voidZThresh || singlePeerFallbackVoid);
    const refundSpike =
      b.refundCount >= policy.refund_min_count &&
      (refundZ >= refundZThresh || singlePeerFallbackRefund);

    if (!voidSpike && !refundSpike) continue;

    const peakZ = Math.max(voidSpike ? voidZ : 0, refundSpike ? refundZ : 0);
    const combinedExposure = (voidSpike ? b.voidMinor : 0) + (refundSpike ? b.refundMinor : 0);
    const totalIncidents = (voidSpike ? b.voidCount : 0) + (refundSpike ? b.refundCount : 0);
    const riskScore = clampInt(
      45 + peakZ * 14 + Math.min(25, totalIncidents * 3),
      35,
      98
    );

    const kindLabel =
      voidSpike && refundSpike
        ? 'Void & Refund Spike'
        : voidSpike
          ? 'Void Spike'
          : 'Refund / Credit-Note Spike';

    alerts.push({
      detector_key: 'VOID_REFUND_SPIKE',
      fingerprint: `void_refund_spike:${b.branchId}:${b.cashierId}:${end}`,
      branch_id: b.branchId,
      severity: severityFromScore(riskScore),
      risk_score: riskScore,
      title: `${kindLabel} — ${b.cashierName}`,
      summary: `${b.cashierName} recorded ${b.voidCount} void(s) (${(voidRate * 100).toFixed(1)}%) and ${b.refundCount} refund(s) (${(refundRate * 100).toFixed(1)}%) across ${b.totalTx} transactions (peak z=${peakZ.toFixed(2)}).`,
      subject_type: 'cashier',
      subject_id: b.cashierId,
      subject_label: b.cashierName,
      exposure_minor: combinedExposure,
      metric_value: Number((peakZ > 0 ? peakZ : Math.max(voidRate, refundRate) * 100).toFixed(2)),
      threshold_value: voidSpike ? voidZThresh : refundZThresh,
      window_start: start,
      window_end: end,
      evidence: b.evidence
        .sort((x, y) => y.occurred_at.localeCompare(x.occurred_at))
        .slice(0, 25),
    });
  }

  return alerts;
}

/**
 * 2. Discount abuse (rule-based ceiling + statistical cashier outlier)
 */
export function detectDiscountAbuse(
  dataset: FraudDatasetInput,
  policy: FraudThresholdPolicy
): FraudDetectedAlert[] {
  const { start, end } = windowBounds(dataset);

  interface CashierDiscountAgg {
    cashierId: string;
    cashierName: string;
    branchId: string;
    grossMinor: number;
    discountMinor: number;
    saleCount: number;
    highDiscountCount: number;
    maxSingleDiscountBps: number;
    evidence: FraudEvidenceInput[];
  }

  const aggs = new Map<string, CashierDiscountAgg>();
  const ensureAgg = (id: string, name: string, branchId: string): CashierDiscountAgg => {
    const cleanId = id.trim() || name.trim().toLowerCase().replace(/\s+/g, '_') || 'unknown';
    const key = `${branchId}::${cleanId}`;
    let a = aggs.get(key);
    if (!a) {
      a = {
        cashierId: cleanId,
        cashierName: name.trim() || cleanId,
        branchId,
        grossMinor: 0,
        discountMinor: 0,
        saleCount: 0,
        highDiscountCount: 0,
        maxSingleDiscountBps: 0,
        evidence: [],
      };
      aggs.set(key, a);
    }
    return a;
  };

  for (const s of dataset.sales) {
    if (s.rcpt_ty_cd === 'R') continue;
    const disc = Math.max(0, Math.round(Number(s.discount_amount_minor || 0)));
    const total = Math.max(0, Math.round(Number(s.total_minor || 0)));
    const gross = total + disc;
    const cashierId = (s.cashier_id || s.cashier_name || 'owner').trim();
    const cashierName = (s.cashier_name || cashierId).trim();
    const agg = ensureAgg(cashierId, cashierName, s.branch_id || 'main');
    agg.saleCount += 1;
    agg.grossMinor += gross;
    agg.discountMinor += disc;

    if (disc > 0 && gross > 0) {
      const discBps = Math.round((disc * 10000) / gross);
      if (discBps > agg.maxSingleDiscountBps) agg.maxSingleDiscountBps = discBps;
      if (discBps >= policy.discount_abuse_bps) {
        agg.highDiscountCount += 1;
      }
      agg.evidence.push({
        branch_id: agg.branchId,
        evidence_type: 'pos_sale_discount',
        record_id: s.id,
        record_ref: s.receipt_no || s.id,
        occurred_at: s.created_at || s.sale_date,
        actor_id: cashierId,
        actor_name: cashierName,
        amount_minor: disc,
        detail: {
          gross_minor: gross,
          net_total_minor: total,
          discount_bps: discBps,
          threshold_bps: policy.discount_abuse_bps,
        },
      });
    }
  }

  for (const ev of dataset.pos_audit_events) {
    if (ev.event_type !== 'MANUAL_DISCOUNT' && ev.event_type !== 'PRICE_OVERRIDE') continue;
    const orig = Math.max(0, Math.round(Number(ev.original_amount_minor || 0)));
    const adj = Math.max(0, Math.round(Number(ev.adjusted_amount_minor || 0)));
    const reduction = orig > adj ? orig - adj : Math.abs(Math.round(Number(ev.delta_amount_minor || 0)));
    if (orig <= 0 || reduction <= 0) continue;

    const cashierId = (ev.staff_id || ev.staff_name || 'unknown').trim();
    const cashierName = (ev.staff_name || cashierId).trim();
    const agg = ensureAgg(cashierId, cashierName, ev.branch_id || 'main');
    const discBps = Math.round((reduction * 10000) / orig);
    agg.discountMinor += reduction;
    agg.grossMinor += orig;
    if (discBps > agg.maxSingleDiscountBps) agg.maxSingleDiscountBps = discBps;
    if (discBps >= policy.discount_abuse_bps) {
      agg.highDiscountCount += 1;
    }
    agg.evidence.push({
      branch_id: agg.branchId,
      evidence_type: 'pos_audit_discount',
      record_id: ev.id,
      record_ref: ev.receipt_no || ev.id,
      occurred_at: ev.created_at,
      actor_id: cashierId,
      actor_name: cashierName,
      amount_minor: reduction,
      detail: {
        event_type: ev.event_type,
        original_amount_minor: orig,
        adjusted_amount_minor: adj,
        discount_bps: discBps,
        reason: ev.reason || null,
      },
    });
  }

  const allAggs = Array.from(aggs.values());
  if (allAggs.length === 0) return [];

  const avgRatesBps = allAggs.map((a) =>
    a.grossMinor > 0 ? Math.round((a.discountMinor * 10000) / a.grossMinor) : 0
  );
  const zThresh = policy.discount_cashier_zscore_x100 / 100;

  const alerts: FraudDetectedAlert[] = [];

  for (let i = 0; i < allAggs.length; i += 1) {
    const a = allAggs[i];
    const avgBps = avgRatesBps[i];
    const z = leaveOneOutZScore(avgRatesBps, i, 300);

    const ruleTriggered = a.highDiscountCount >= 1 && a.maxSingleDiscountBps >= policy.discount_abuse_bps;
    const statTriggered = a.evidence.length >= 2 && z >= zThresh;
    if (!ruleTriggered && !statTriggered) continue;

    const excessRatio =
      policy.discount_abuse_bps > 0 ? a.maxSingleDiscountBps / policy.discount_abuse_bps : 1;
    const riskScore = clampInt(
      40 + excessRatio * 18 + Math.max(0, z) * 12 + Math.min(18, a.highDiscountCount * 5),
      35,
      97
    );

    alerts.push({
      detector_key: 'DISCOUNT_ABUSE',
      fingerprint: `discount_abuse:${a.branchId}:${a.cashierId}:${end}`,
      branch_id: a.branchId,
      severity: severityFromScore(riskScore),
      risk_score: riskScore,
      title: `Discount Abuse Pattern — ${a.cashierName}`,
      summary: `${a.cashierName} applied discounts up to ${(a.maxSingleDiscountBps / 100).toFixed(1)}% (${a.highDiscountCount} breach(es) above ${(policy.discount_abuse_bps / 100).toFixed(1)}%, avg ${(avgBps / 100).toFixed(1)}%, z=${z.toFixed(2)}).`,
      subject_type: 'cashier',
      subject_id: a.cashierId,
      subject_label: a.cashierName,
      exposure_minor: a.discountMinor,
      metric_value: ruleTriggered ? a.maxSingleDiscountBps : Number(z.toFixed(2)),
      threshold_value: ruleTriggered ? policy.discount_abuse_bps : zThresh,
      window_start: start,
      window_end: end,
      evidence: a.evidence
        .sort((x, y) => y.amount_minor - x.amount_minor)
        .slice(0, 25),
    });
  }

  return alerts;
}

/**
 * 3. Cash variance trends across register shifts
 */
export function detectCashVarianceTrends(
  dataset: FraudDatasetInput,
  policy: FraudThresholdPolicy
): FraudDetectedAlert[] {
  const { start, end } = windowBounds(dataset);
  const closedShifts = dataset.shifts
    .filter((sh) => sh.status === 'CLOSED' || Boolean(sh.closed_at))
    .sort((a, b) => (a.closed_at || a.opened_at).localeCompare(b.closed_at || b.opened_at));

  if (closedShifts.length === 0) return [];

  const byRegister = new Map<string, typeof closedShifts>();
  for (const sh of closedShifts) {
    const branchId = sh.branch_id || 'main';
    const regName = (sh.register_name || 'Counter 1').trim();
    const key = `${branchId}::${regName}`;
    const list = byRegister.get(key) || [];
    list.push(sh);
    byRegister.set(key, list);
  }

  const allAbsVariances = closedShifts.map((s) => Math.abs(s.cash_variance_minor));
  const varianceStats = meanAndSampleStdDev(allAbsVariances);
  const alerts: FraudDetectedAlert[] = [];

  for (const [, shifts] of byRegister.entries()) {
    const branchId = shifts[0].branch_id || 'main';
    const regName = (shifts[0].register_name || 'Counter 1').trim();

    let maxNegStreak = 0;
    let curNegStreak = 0;
    let cumulativeShortageMinor = 0;
    let maxAbsVarMinor = 0;
    const flaggedEvidence: FraudEvidenceInput[] = [];

    for (const sh of shifts) {
      const variance = Math.round(Number(sh.cash_variance_minor || 0));
      const absVar = Math.abs(variance);
      if (absVar > maxAbsVarMinor) maxAbsVarMinor = absVar;

      if (variance < 0) {
        curNegStreak += 1;
        if (curNegStreak > maxNegStreak) maxNegStreak = curNegStreak;
        cumulativeShortageMinor += Math.abs(variance);
      } else {
        curNegStreak = 0;
      }

      const z =
        varianceStats.stddev > 0 ? (absVar - varianceStats.mean) / varianceStats.stddev : 0;
      if (variance < 0 || absVar >= policy.cash_variance_abs_minor || z >= 2.0) {
        flaggedEvidence.push({
          branch_id: branchId,
          evidence_type: 'register_shift',
          record_id: sh.id,
          record_ref: sh.z_report_seq || sh.id,
          occurred_at: sh.closed_at || sh.opened_at,
          actor_id: sh.closed_by_id || sh.opened_by_id || null,
          actor_name: sh.closed_by_name || sh.opened_by_name,
          amount_minor: variance,
          detail: {
            register_name: regName,
            expected_cash_minor: sh.expected_cash_minor,
            declared_cash_minor: sh.declared_cash_minor,
            cash_variance_minor: variance,
          },
        });
      }
    }

    // Check monotonic worsening shortage trend over last N shifts
    const recent = shifts.slice(-policy.cash_variance_trend_shifts);
    const allRecentShort =
      recent.length >= policy.cash_variance_trend_shifts &&
      recent.every((s) => s.cash_variance_minor < 0);

    const streakBreach = maxNegStreak >= policy.cash_variance_trend_shifts;
    const absBreach = maxAbsVarMinor >= policy.cash_variance_abs_minor;

    if (!streakBreach && !allRecentShort && !absBreach) continue;

    const exposureMinor = Math.max(cumulativeShortageMinor, maxAbsVarMinor);
    const ratio =
      policy.cash_variance_abs_minor > 0 ? exposureMinor / policy.cash_variance_abs_minor : 1;
    const riskScore = clampInt(
      42 + (streakBreach ? 20 : 0) + Math.min(30, ratio * 10),
      35,
      97
    );

    alerts.push({
      detector_key: 'CASH_VARIANCE_TREND',
      fingerprint: `cash_variance:${branchId}:${regName.toLowerCase()}:${end}`,
      branch_id: branchId,
      severity: severityFromScore(riskScore),
      risk_score: riskScore,
      title: streakBreach
        ? `Recurring Cash Shortage Trend — ${regName}`
        : `Abnormal Shift Cash Variance — ${regName}`,
      summary: `${regName} had ${maxNegStreak} consecutive short shift(s) with cumulative shortage KES ${(cumulativeShortageMinor / 100).toFixed(2)} and peak variance KES ${(maxAbsVarMinor / 100).toFixed(2)}.`,
      subject_type: 'shift',
      subject_id: regName,
      subject_label: `${regName} (${branchId})`,
      exposure_minor: exposureMinor,
      metric_value: streakBreach ? maxNegStreak : maxAbsVarMinor,
      threshold_value: streakBreach
        ? policy.cash_variance_trend_shifts
        : policy.cash_variance_abs_minor,
      window_start: start,
      window_end: end,
      evidence: flaggedEvidence
        .sort((a, b) => b.occurred_at.localeCompare(a.occurred_at))
        .slice(0, 25),
    });
  }

  return alerts;
}

/**
 * 4. Unusual stock adjustments
 */
export function detectUnusualStockAdjustments(
  dataset: FraudDatasetInput,
  policy: FraudThresholdPolicy
): FraudDetectedAlert[] {
  const { start, end } = windowBounds(dataset);
  const adjustments = dataset.stock_adjustments.filter((a) => a.qty_delta !== 0);
  if (adjustments.length === 0) return [];

  const absQtys = adjustments.map((a) => Math.abs(a.qty_delta));
  const absValues = adjustments.map((a) => Math.abs(a.total_value_minor));
  const zThresh = policy.stock_adj_zscore_x100 / 100;

  const bySku = new Map<
    string,
    {
      skuId: string;
      skuName: string;
      branchId: string;
      maxZ: number;
      totalAbsValueMinor: number;
      netQtyDelta: number;
      evidence: FraudEvidenceInput[];
    }
  >();

  for (let i = 0; i < adjustments.length; i += 1) {
    const adj = adjustments[i];
    const absVal = Math.abs(Math.round(Number(adj.total_value_minor || 0)));
    const zQty = leaveOneOutZScore(absQtys, i, 1);
    const zVal = leaveOneOutZScore(absValues, i, 10000);
    const peakZ = Math.max(zQty, zVal);

    const isStatOutlier = adjustments.length >= 4 && peakZ >= zThresh;
    const isHighValue = absVal >= policy.stock_adj_abs_value_minor;
    if (!isStatOutlier && !isHighValue) continue;

    const branchId = adj.branch_id || 'main';
    const key = `${branchId}::${adj.sku_id}`;
    const entry = bySku.get(key) || {
      skuId: adj.sku_id,
      skuName: adj.sku_name || adj.sku_id,
      branchId,
      maxZ: 0,
      totalAbsValueMinor: 0,
      netQtyDelta: 0,
      evidence: [],
    };
    if (peakZ > entry.maxZ) entry.maxZ = peakZ;
    entry.totalAbsValueMinor += absVal;
    entry.netQtyDelta += adj.qty_delta;
    entry.evidence.push({
      branch_id: branchId,
      evidence_type: adj.source,
      record_id: adj.id,
      record_ref: adj.sku_id,
      occurred_at: adj.created_at || adj.movement_date,
      actor_id: adj.actor_id || null,
      actor_name: adj.actor_name || null,
      amount_minor: absVal,
      detail: {
        movement_type: adj.movement_type,
        qty_delta: adj.qty_delta,
        unit_cost_minor: adj.unit_cost_minor,
        z_score: Number(peakZ.toFixed(2)),
        reason_code: adj.reason_code || null,
        reason_note: adj.reason_note || null,
      },
    });
    bySku.set(key, entry);
  }

  const alerts: FraudDetectedAlert[] = [];
  for (const item of bySku.values()) {
    const valRatio =
      policy.stock_adj_abs_value_minor > 0
        ? item.totalAbsValueMinor / policy.stock_adj_abs_value_minor
        : 1;
    const riskScore = clampInt(40 + item.maxZ * 12 + Math.min(30, valRatio * 10), 35, 96);

    alerts.push({
      detector_key: 'UNUSUAL_STOCK_ADJUSTMENT',
      fingerprint: `unusual_stock_adj:${item.branchId}:${item.skuId}:${end}`,
      branch_id: item.branchId,
      severity: severityFromScore(riskScore),
      risk_score: riskScore,
      title: `Unusual Stock Adjustment — ${item.skuName}`,
      summary: `${item.evidence.length} unusual adjustment(s) on ${item.skuName} (net ${item.netQtyDelta > 0 ? '+' : ''}${item.netQtyDelta} units, value KES ${(item.totalAbsValueMinor / 100).toFixed(2)}, peak z=${item.maxZ.toFixed(2)}).`,
      subject_type: 'sku',
      subject_id: item.skuId,
      subject_label: item.skuName,
      exposure_minor: item.totalAbsValueMinor,
      metric_value: item.maxZ >= zThresh ? Number(item.maxZ.toFixed(2)) : item.totalAbsValueMinor,
      threshold_value: item.maxZ >= zThresh ? zThresh : policy.stock_adj_abs_value_minor,
      window_start: start,
      window_end: end,
      evidence: item.evidence
        .sort((a, b) => b.amount_minor - a.amount_minor)
        .slice(0, 25),
    });
  }

  return alerts;
}

function normalizeTextTokens(val: string | null | undefined): string {
  return String(val || '')
    .toLowerCase()
    .replace(/\b(ltd|limited|llc|inc|co|enterprises|enterprise|traders|kenya|suppliers|supply)\b/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function normalizePhoneTail(val: string | null | undefined): string {
  const digits = String(val || '').replace(/\D/g, '');
  return digits.length >= 9 ? digits.slice(-9) : digits;
}

function bigramDiceSimilarityBps(aRaw: string, bRaw: string): number {
  const a = aRaw.replace(/\s+/g, '');
  const b = bRaw.replace(/\s+/g, '');
  if (!a || !b) return 0;
  if (a === b) return 10000;
  if (a.length < 2 || b.length < 2) return a === b ? 10000 : 0;

  const bigramsA = new Map<string, number>();
  for (let i = 0; i < a.length - 1; i += 1) {
    const bg = a.slice(i, i + 2);
    bigramsA.set(bg, (bigramsA.get(bg) || 0) + 1);
  }
  let intersections = 0;
  for (let i = 0; i < b.length - 1; i += 1) {
    const bg = b.slice(i, i + 2);
    const cnt = bigramsA.get(bg) || 0;
    if (cnt > 0) {
      intersections += 1;
      bigramsA.set(bg, cnt - 1);
    }
  }
  return Math.round((2 * intersections * 10000) / (a.length - 1 + (b.length - 1)));
}

/**
 * 5. Duplicate supplier invoices and duplicate suppliers
 */
export function detectDuplicateSupplierInvoicesAndSuppliers(
  dataset: FraudDatasetInput,
  policy: FraudThresholdPolicy
): FraudDetectedAlert[] {
  const { start, end } = windowBounds(dataset);
  const alerts: FraudDetectedAlert[] = [];

  // 5A. Duplicate supplier invoices (across ap_bills & supplier_invoices)
  const activeInvoices = dataset.supplier_invoices.filter(
    (inv) => inv.status !== 'VOID' && inv.status !== 'REJECTED' && inv.status !== 'CANCELLED'
  );

  const bySupAndInvNo = new Map<string, typeof activeInvoices>();
  const bySupAndAmt = new Map<string, typeof activeInvoices>();

  for (const inv of activeInvoices) {
    const supKey =
      (inv.supplier_id && inv.supplier_id.trim()) ||
      normalizeTextTokens(inv.supplier_name) ||
      inv.supplier_name.trim().toLowerCase();
    const normInv = inv.invoice_no.toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (supKey && normInv) {
      const k = `${supKey}::${normInv}`;
      const list = bySupAndInvNo.get(k) || [];
      list.push(inv);
      bySupAndInvNo.set(k, list);
    }
    if (supKey && inv.total_minor > 0) {
      const kAmt = `${supKey}::${Math.round(inv.total_minor)}`;
      const list = bySupAndAmt.get(kAmt) || [];
      list.push(inv);
      bySupAndAmt.set(kAmt, list);
    }
  }

  const emittedInvoiceIds = new Set<string>();

  for (const [key, list] of bySupAndInvNo.entries()) {
    if (list.length < 2) continue;
    const sorted = [...list].sort((a, b) => a.created_at.localeCompare(b.created_at));
    const supName = sorted[0].supplier_name;
    const dupExposure = sorted.slice(1).reduce((s, r) => s + Math.max(0, r.total_minor), 0);
    for (const r of sorted) emittedInvoiceIds.add(r.id);

    alerts.push({
      detector_key: 'DUPLICATE_SUPPLIER_INVOICE',
      fingerprint: `dup_inv_no:${key}`,
      branch_id: sorted[0].branch_id || 'main',
      severity: 'HIGH',
      risk_score: 82,
      title: `Duplicate Supplier Invoice #${sorted[0].invoice_no} — ${supName}`,
      summary: `${list.length} active supplier invoices share normalized invoice number '${sorted[0].invoice_no}' for ${supName} (potential double-payment exposure KES ${(dupExposure / 100).toFixed(2)}).`,
      subject_type: 'invoice',
      subject_id: sorted[0].id,
      subject_label: `${supName} #${sorted[0].invoice_no}`,
      exposure_minor: dupExposure,
      metric_value: list.length,
      threshold_value: 1,
      window_start: start,
      window_end: end,
      evidence: sorted.map((r) => ({
        branch_id: r.branch_id || 'main',
        evidence_type: r.source,
        record_id: r.id,
        record_ref: r.invoice_no,
        occurred_at: r.created_at || r.invoice_date,
        actor_id: r.created_by || null,
        actor_name: null,
        amount_minor: r.total_minor,
        detail: {
          supplier_name: r.supplier_name,
          invoice_date: r.invoice_date,
          status: r.status,
          match_reason: 'EXACT_NORMALIZED_INVOICE_NO',
        },
      })),
    });
  }

  // Same supplier + exact amount within 3 days with differing invoice numbers
  for (const [key, list] of bySupAndAmt.entries()) {
    if (list.length < 2) continue;
    const sorted = [...list].sort((a, b) => a.invoice_date.localeCompare(b.invoice_date));
    const cluster: typeof activeInvoices = [];
    for (let i = 0; i < sorted.length; i += 1) {
      if (emittedInvoiceIds.has(sorted[i].id)) continue;
      if (cluster.length === 0) {
        cluster.push(sorted[i]);
      } else {
        const diffDays = Math.abs(daysBetweenIso(cluster[cluster.length - 1].invoice_date, sorted[i].invoice_date));
        if (diffDays <= 3) {
          cluster.push(sorted[i]);
        }
      }
    }
    if (cluster.length < 2) continue;
    const dupExposure = cluster.slice(1).reduce((s, r) => s + Math.max(0, r.total_minor), 0);
    const supName = cluster[0].supplier_name;

    alerts.push({
      detector_key: 'DUPLICATE_SUPPLIER_INVOICE',
      fingerprint: `dup_inv_amt:${key}:${cluster[0].invoice_date}`,
      branch_id: cluster[0].branch_id || 'main',
      severity: 'HIGH',
      risk_score: 72,
      title: `Potential Duplicate Invoice Amount — ${supName}`,
      summary: `${cluster.length} invoices from ${supName} within 3 days for identical amount KES ${(cluster[0].total_minor / 100).toFixed(2)} (${cluster.map((c) => c.invoice_no).join(', ')}).`,
      subject_type: 'invoice',
      subject_id: cluster[0].id,
      subject_label: `${supName} (${cluster.map((c) => c.invoice_no).join(', ')})`,
      exposure_minor: dupExposure,
      metric_value: cluster.length,
      threshold_value: 1,
      window_start: start,
      window_end: end,
      evidence: cluster.map((r) => ({
        branch_id: r.branch_id || 'main',
        evidence_type: r.source,
        record_id: r.id,
        record_ref: r.invoice_no,
        occurred_at: r.created_at || r.invoice_date,
        actor_id: r.created_by || null,
        actor_name: null,
        amount_minor: r.total_minor,
        detail: {
          supplier_name: r.supplier_name,
          invoice_date: r.invoice_date,
          status: r.status,
          match_reason: 'SAME_SUPPLIER_AMOUNT_WITHIN_3_DAYS',
        },
      })),
    });
  }

  // 5B. Duplicate suppliers (shared KRA PIN, M-Pesa/phone, or fuzzy name)
  const suppliers = dataset.suppliers;
  for (let i = 0; i < suppliers.length; i += 1) {
    for (let j = i + 1; j < suppliers.length; j += 1) {
      const a = suppliers[i];
      const b = suppliers[j];
      const reasons: string[] = [];

      const pinA = (a.kra_pin || '').trim().toUpperCase();
      const pinB = (b.kra_pin || '').trim().toUpperCase();
      if (pinA && pinB && pinA === pinB) {
        reasons.push(`Shared KRA PIN (${pinA})`);
      }

      const phoneA = normalizePhoneTail(a.phone);
      const phoneB = normalizePhoneTail(b.phone);
      if (phoneA && phoneB && phoneA.length >= 9 && phoneA === phoneB) {
        reasons.push(`Shared phone (${phoneA})`);
      }

      const paybillA = (a.mpesa_paybill || '').trim();
      const paybillB = (b.mpesa_paybill || '').trim();
      const acctA = (a.mpesa_account_no || '').trim().toUpperCase();
      const acctB = (b.mpesa_account_no || '').trim().toUpperCase();
      if (paybillA && paybillB && paybillA === paybillB && acctA && acctA === acctB) {
        reasons.push(`Shared M-Pesa Paybill ${paybillA} / ${acctA}`);
      }
      const tillA = (a.mpesa_till || '').trim();
      const tillB = (b.mpesa_till || '').trim();
      if (tillA && tillB && tillA === tillB) {
        reasons.push(`Shared M-Pesa Till (${tillA})`);
      }

      const nameA = normalizeTextTokens(a.name);
      const nameB = normalizeTextTokens(b.name);
      const simBps = bigramDiceSimilarityBps(nameA, nameB);
      if (simBps >= policy.dup_supplier_name_sim_bps) {
        reasons.push(`Name similarity ${(simBps / 100).toFixed(1)}%`);
      }

      if (reasons.length === 0) continue;

      const exactIdentifierMatch = reasons.some((r) => r.startsWith('Shared '));
      const riskScore = exactIdentifierMatch ? 84 : clampInt(50 + (simBps - 7500) / 100, 45, 78);
      const pairIds = [a.id, b.id].sort();

      alerts.push({
        detector_key: 'DUPLICATE_SUPPLIER',
        fingerprint: `dup_supplier:${pairIds[0]}:${pairIds[1]}`,
        branch_id: a.branch_id || 'main',
        severity: severityFromScore(riskScore),
        risk_score: riskScore,
        title: `Possible Duplicate Supplier — ${a.name} / ${b.name}`,
        summary: `Supplier records '${a.name}' and '${b.name}' match on: ${reasons.join('; ')}.`,
        subject_type: 'supplier',
        subject_id: pairIds.join('|'),
        subject_label: `${a.name} vs ${b.name}`,
        exposure_minor: 0,
        metric_value: exactIdentifierMatch ? 10000 : simBps,
        threshold_value: policy.dup_supplier_name_sim_bps,
        window_start: start,
        window_end: end,
        evidence: [a, b].map((sup) => ({
          branch_id: sup.branch_id || 'main',
          evidence_type: 'ap_supplier',
          record_id: sup.id,
          record_ref: sup.kra_pin || sup.phone || sup.id,
          occurred_at: sup.created_at,
          actor_id: null,
          actor_name: null,
          amount_minor: 0,
          detail: {
            name: sup.name,
            kra_pin: sup.kra_pin || null,
            phone: sup.phone || null,
            mpesa_paybill: sup.mpesa_paybill || null,
            mpesa_till: sup.mpesa_till || null,
            status: sup.status,
            reasons,
          },
        })),
      });
    }
  }

  return alerts;
}

/**
 * 6. Suspicious or backdated journals
 */
export function detectSuspiciousOrBackdatedJournals(
  dataset: FraudDatasetInput,
  policy: FraudThresholdPolicy
): FraudDetectedAlert[] {
  const { start, end } = windowBounds(dataset);
  const alerts: FraudDetectedAlert[] = [];

  for (const j of dataset.journals) {
    const createdDate = (j.created_at || j.entry_date).slice(0, 10);
    const entryDate = j.entry_date.slice(0, 10);
    const backdateDays = daysBetweenIso(entryDate, createdDate);
    const futureDays = daysBetweenIso(createdDate, entryDate);
    const unbalanced = Math.round(j.total_debit_minor) !== Math.round(j.total_credit_minor);
    const isSuspense = Number(j.is_suspense || 0) === 1;
    const isManualHigh =
      j.source_type === 'MANUAL' && j.total_debit_minor >= policy.stock_adj_abs_value_minor;

    const reasons: string[] = [];
    if (unbalanced) reasons.push('Unbalanced debit/credit totals');
    if (backdateDays > policy.journal_backdate_days) {
      reasons.push(`Backdated by ${backdateDays} day(s) (limit ${policy.journal_backdate_days}d)`);
    }
    if (futureDays > 1) {
      reasons.push(`Future-dated by ${futureDays} day(s)`);
    }
    if (isSuspense) reasons.push('Posted to suspense flag');
    if (isManualHigh) reasons.push('High-value manual journal entry');

    if (reasons.length === 0) continue;

    const riskScore = clampInt(
      (unbalanced ? 95 : 42) +
        (backdateDays > policy.journal_backdate_days ? Math.min(30, backdateDays * 2) : 0) +
        (futureDays > 1 ? 20 : 0) +
        (isSuspense ? 15 : 0) +
        (isManualHigh ? 15 : 0),
      40,
      99
    );

    const amountMinor = Math.max(j.total_debit_minor, j.total_credit_minor);

    alerts.push({
      detector_key: 'SUSPICIOUS_BACKDATED_JOURNAL',
      fingerprint: `suspicious_journal:${j.id}`,
      branch_id: j.branch_id || 'main',
      severity: severityFromScore(riskScore),
      risk_score: riskScore,
      title: `Suspicious Journal ${j.id} (${j.source_type})`,
      summary: `${reasons.join(' · ')}. Entry date ${entryDate}, posted ${createdDate} for KES ${(amountMinor / 100).toFixed(2)} (${j.memo}).`,
      subject_type: 'journal',
      subject_id: j.id,
      subject_label: `${j.id} · ${j.memo.slice(0, 48)}`,
      exposure_minor: amountMinor,
      metric_value: Math.max(backdateDays, futureDays, unbalanced ? 1 : 0),
      threshold_value: policy.journal_backdate_days,
      window_start: start,
      window_end: end,
      evidence: [
        {
          branch_id: j.branch_id || 'main',
          evidence_type: 'journal_entry',
          record_id: j.id,
          record_ref: j.source_id || j.id,
          occurred_at: j.created_at || j.entry_date,
          actor_id: j.created_by || null,
          actor_name: j.created_by || null,
          amount_minor: amountMinor,
          detail: {
            entry_date: entryDate,
            created_date: createdDate,
            backdate_days: backdateDays,
            source_type: j.source_type,
            entry_kind: j.entry_kind || 'STANDARD',
            total_debit_minor: j.total_debit_minor,
            total_credit_minor: j.total_credit_minor,
            reasons,
          },
        },
      ],
    });
  }

  return alerts;
}

function localHourFromIso(iso: string, offsetMinutes: number): number | null {
  if (!iso || !iso.includes('T')) return null;
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  const shifted = new Date(ms + offsetMinutes * 60_000);
  return shifted.getUTCHours();
}

/**
 * 7. After-hours activity (default East Africa Time UTC+3)
 */
export function detectAfterHoursActivity(
  dataset: FraudDatasetInput,
  policy: FraudThresholdPolicy
): FraudDetectedAlert[] {
  const { start, end } = windowBounds(dataset);
  const tzOffset = dataset.timezone_offset_minutes ?? 180;

  const isAfterHours = (iso: string): { hit: boolean; hour: number | null } => {
    const hour = localHourFromIso(iso, tzOffset);
    if (hour === null) return { hit: false, hour: null };
    const open = policy.business_open_hour;
    const close = policy.business_close_hour;
    const hit = open < close ? hour < open || hour >= close : hour < open && hour >= close;
    return { hit, hour };
  };

  interface ActorAfterHours {
    actorId: string;
    actorName: string;
    branchId: string;
    exposureMinor: number;
    evidence: FraudEvidenceInput[];
  }

  const byActor = new Map<string, ActorAfterHours>();
  const recordEvent = (
    branchId: string,
    actorId: string,
    actorName: string,
    evidence: FraudEvidenceInput
  ) => {
    const cleanActor = actorId.trim() || actorName.trim() || 'unknown';
    const key = `${branchId}::${cleanActor}`;
    const bucket = byActor.get(key) || {
      actorId: cleanActor,
      actorName: actorName.trim() || cleanActor,
      branchId,
      exposureMinor: 0,
      evidence: [],
    };
    bucket.exposureMinor += Math.abs(evidence.amount_minor);
    bucket.evidence.push(evidence);
    byActor.set(key, bucket);
  };

  for (const s of dataset.sales) {
    const { hit, hour } = isAfterHours(s.created_at);
    if (!hit) continue;
    const actorId = s.cashier_id || s.cashier_name || 'unknown';
    const actorName = s.cashier_name || actorId;
    recordEvent(s.branch_id || 'main', actorId, actorName, {
      branch_id: s.branch_id || 'main',
      evidence_type: 'pos_sale',
      record_id: s.id,
      record_ref: s.receipt_no || s.id,
      occurred_at: s.created_at,
      actor_id: actorId,
      actor_name: actorName,
      amount_minor: Math.abs(s.total_minor),
      detail: { local_hour: hour, payment_method: s.payment_method, rcpt_ty_cd: s.rcpt_ty_cd },
    });
  }

  for (const ev of dataset.pos_audit_events) {
    const { hit, hour } = isAfterHours(ev.created_at);
    if (!hit) continue;
    const actorId = ev.staff_id || ev.staff_name || 'unknown';
    recordEvent(ev.branch_id || 'main', actorId, ev.staff_name || actorId, {
      branch_id: ev.branch_id || 'main',
      evidence_type: 'pos_audit',
      record_id: ev.id,
      record_ref: ev.receipt_no || ev.id,
      occurred_at: ev.created_at,
      actor_id: actorId,
      actor_name: ev.staff_name,
      amount_minor: Math.abs(ev.delta_amount_minor || ev.original_amount_minor),
      detail: { local_hour: hour, event_type: ev.event_type, reason: ev.reason || null },
    });
  }

  for (const adj of dataset.stock_adjustments) {
    const { hit, hour } = isAfterHours(adj.created_at);
    if (!hit) continue;
    const actorId = adj.actor_id || adj.actor_name || 'unknown';
    recordEvent(adj.branch_id || 'main', actorId, adj.actor_name || actorId, {
      branch_id: adj.branch_id || 'main',
      evidence_type: adj.source,
      record_id: adj.id,
      record_ref: adj.sku_id,
      occurred_at: adj.created_at,
      actor_id: actorId,
      actor_name: adj.actor_name || actorId,
      amount_minor: Math.abs(adj.total_value_minor),
      detail: { local_hour: hour, qty_delta: adj.qty_delta, sku_name: adj.sku_name || adj.sku_id },
    });
  }

  for (const j of dataset.journals) {
    if (j.source_type !== 'MANUAL') continue;
    const { hit, hour } = isAfterHours(j.created_at);
    if (!hit) continue;
    const actorId = j.created_by || 'unknown';
    recordEvent(j.branch_id || 'main', actorId, actorId, {
      branch_id: j.branch_id || 'main',
      evidence_type: 'journal_entry',
      record_id: j.id,
      record_ref: j.id,
      occurred_at: j.created_at,
      actor_id: actorId,
      actor_name: actorId,
      amount_minor: Math.max(j.total_debit_minor, j.total_credit_minor),
      detail: { local_hour: hour, source_type: j.source_type, memo: j.memo },
    });
  }

  const alerts: FraudDetectedAlert[] = [];
  for (const bucket of byActor.values()) {
    const riskScore = clampInt(
      38 + Math.min(35, bucket.evidence.length * 8) + Math.min(20, bucket.exposureMinor / 250000),
      35,
      95
    );
    alerts.push({
      detector_key: 'AFTER_HOURS_ACTIVITY',
      fingerprint: `after_hours:${bucket.branchId}:${bucket.actorId}:${end}`,
      branch_id: bucket.branchId,
      severity: severityFromScore(riskScore),
      risk_score: riskScore,
      title: `After-Hours Activity — ${bucket.actorName}`,
      summary: `${bucket.actorName} executed ${bucket.evidence.length} transaction(s)/adjustment(s) outside ${String(policy.business_open_hour).padStart(2, '0')}:00–${String(policy.business_close_hour).padStart(2, '0')}:00 local time (exposure KES ${(bucket.exposureMinor / 100).toFixed(2)}).`,
      subject_type: 'actor',
      subject_id: bucket.actorId,
      subject_label: bucket.actorName,
      exposure_minor: bucket.exposureMinor,
      metric_value: bucket.evidence.length,
      threshold_value: policy.business_close_hour,
      window_start: start,
      window_end: end,
      evidence: bucket.evidence
        .sort((a, b) => b.occurred_at.localeCompare(a.occurred_at))
        .slice(0, 25),
    });
  }

  return alerts;
}

/**
 * 8. Round-number patterns (rule-based share + binomial z-test)
 */
export function detectRoundNumberPatterns(
  dataset: FraudDatasetInput,
  policy: FraudThresholdPolicy
): FraudDetectedAlert[] {
  const { start, end } = windowBounds(dataset);
  const divisor = policy.round_number_mod_minor;

  interface RoundGroup {
    groupKey: string;
    domainLabel: string;
    subjectType: string;
    subjectId: string;
    subjectLabel: string;
    branchId: string;
    totalCount: number;
    roundCount: number;
    roundMinor: number;
    evidence: FraudEvidenceInput[];
  }

  const groups = new Map<string, RoundGroup>();
  const addSample = (opts: {
    groupKey: string;
    domainLabel: string;
    subjectType: string;
    subjectId: string;
    subjectLabel: string;
    branchId: string;
    amountMinor: number;
    evidence: FraudEvidenceInput;
  }) => {
    const amt = Math.round(opts.amountMinor);
    if (amt <= 0) return;
    const g = groups.get(opts.groupKey) || {
      groupKey: opts.groupKey,
      domainLabel: opts.domainLabel,
      subjectType: opts.subjectType,
      subjectId: opts.subjectId,
      subjectLabel: opts.subjectLabel,
      branchId: opts.branchId,
      totalCount: 0,
      roundCount: 0,
      roundMinor: 0,
      evidence: [],
    };
    g.totalCount += 1;
    if (amt >= divisor && amt % divisor === 0) {
      g.roundCount += 1;
      g.roundMinor += amt;
      g.evidence.push(opts.evidence);
    }
    groups.set(opts.groupKey, g);
  };

  for (const exp of dataset.expenses) {
    const actor = exp.submitted_by_uid || 'staff';
    addSample({
      groupKey: `exp:${exp.branch_id || 'main'}:${actor}`,
      domainLabel: 'Expenses',
      subjectType: 'actor',
      subjectId: actor,
      subjectLabel: `${actor} (Expenses)`,
      branchId: exp.branch_id || 'main',
      amountMinor: exp.total_minor,
      evidence: {
        branch_id: exp.branch_id || 'main',
        evidence_type: 'business_expense',
        record_id: exp.id,
        record_ref: exp.title,
        occurred_at: exp.created_at || exp.expense_date,
        actor_id: actor,
        actor_name: actor,
        amount_minor: exp.total_minor,
        detail: { title: exp.title, payee_name: exp.payee_name || null, divisor_minor: divisor },
      },
    });
  }

  for (const inv of dataset.supplier_invoices) {
    if (inv.status === 'VOID' || inv.status === 'REJECTED') continue;
    const supId = (inv.supplier_id || inv.supplier_name).trim();
    addSample({
      groupKey: `inv:${inv.branch_id || 'main'}:${supId}`,
      domainLabel: 'Supplier Invoices',
      subjectType: 'supplier',
      subjectId: supId,
      subjectLabel: `${inv.supplier_name} (Invoices)`,
      branchId: inv.branch_id || 'main',
      amountMinor: inv.total_minor,
      evidence: {
        branch_id: inv.branch_id || 'main',
        evidence_type: inv.source,
        record_id: inv.id,
        record_ref: inv.invoice_no,
        occurred_at: inv.created_at || inv.invoice_date,
        actor_id: inv.created_by || null,
        actor_name: inv.supplier_name,
        amount_minor: inv.total_minor,
        detail: { invoice_no: inv.invoice_no, divisor_minor: divisor },
      },
    });
  }

  for (const j of dataset.journals) {
    if (j.source_type !== 'MANUAL') continue;
    const actor = j.created_by || 'manual_user';
    addSample({
      groupKey: `jnl:${j.branch_id || 'main'}:${actor}`,
      domainLabel: 'Manual Journals',
      subjectType: 'actor',
      subjectId: actor,
      subjectLabel: `${actor} (Manual Journals)`,
      branchId: j.branch_id || 'main',
      amountMinor: j.total_debit_minor,
      evidence: {
        branch_id: j.branch_id || 'main',
        evidence_type: 'journal_entry',
        record_id: j.id,
        record_ref: j.id,
        occurred_at: j.created_at || j.entry_date,
        actor_id: actor,
        actor_name: actor,
        amount_minor: j.total_debit_minor,
        detail: { memo: j.memo, divisor_minor: divisor },
      },
    });
  }

  for (const s of dataset.sales) {
    if (s.rcpt_ty_cd === 'R') continue;
    const cashier = (s.cashier_id || s.cashier_name || 'owner').trim();
    const cashierLabel = (s.cashier_name || cashier).trim();
    addSample({
      groupKey: `sale:${s.branch_id || 'main'}:${cashier}`,
      domainLabel: 'POS Sales',
      subjectType: 'cashier',
      subjectId: cashier,
      subjectLabel: `${cashierLabel} (POS Sales)`,
      branchId: s.branch_id || 'main',
      amountMinor: s.total_minor,
      evidence: {
        branch_id: s.branch_id || 'main',
        evidence_type: 'pos_sale',
        record_id: s.id,
        record_ref: s.receipt_no || s.id,
        occurred_at: s.created_at || s.sale_date,
        actor_id: cashier,
        actor_name: cashierLabel,
        amount_minor: s.total_minor,
        detail: { payment_method: s.payment_method, divisor_minor: divisor },
      },
    });
  }

  const alerts: FraudDetectedAlert[] = [];
  const p0 = 0.1; // conservative null expectation for exact large round multiples

  for (const g of groups.values()) {
    if (g.totalCount < policy.round_number_min_sample) continue;
    const ratioBps = Math.round((g.roundCount * 10000) / g.totalCount);
    if (ratioBps < policy.round_number_min_ratio_bps) continue;

    const pHat = g.roundCount / g.totalCount;
    const se = Math.sqrt((p0 * (1 - p0)) / g.totalCount);
    const z = se > 0 ? (pHat - p0) / se : 0;

    const riskScore = clampInt(35 + (ratioBps - policy.round_number_min_ratio_bps) / 150 + z * 5, 35, 92);

    alerts.push({
      detector_key: 'ROUND_NUMBER_PATTERN',
      fingerprint: `round_number:${g.groupKey}:${end}`,
      branch_id: g.branchId,
      severity: severityFromScore(riskScore),
      risk_score: riskScore,
      title: `Round-Number Clustering — ${g.subjectLabel}`,
      summary: `${g.roundCount} of ${g.totalCount} ${g.domainLabel.toLowerCase()} (${(ratioBps / 100).toFixed(1)}%, z=${z.toFixed(2)}) are exact multiples of KES ${(divisor / 100).toFixed(0)} totaling KES ${(g.roundMinor / 100).toFixed(2)}.`,
      subject_type: g.subjectType,
      subject_id: g.subjectId,
      subject_label: g.subjectLabel,
      exposure_minor: g.roundMinor,
      metric_value: ratioBps,
      threshold_value: policy.round_number_min_ratio_bps,
      window_start: start,
      window_end: end,
      evidence: g.evidence
        .sort((a, b) => b.amount_minor - a.amount_minor)
        .slice(0, 25),
    });
  }

  return alerts;
}

/**
 * 9. Sudden margin drops by SKU
 */
export function detectSuddenMarginDropsBySku(
  dataset: FraudDatasetInput,
  policy: FraudThresholdPolicy
): FraudDetectedAlert[] {
  const { start, end } = windowBounds(dataset);
  const bySku = new Map<string, typeof dataset.sku_daily_metrics>();

  for (const row of dataset.sku_daily_metrics) {
    if (row.revenue_minor <= 0) continue;
    const key = `${row.branch_id || 'main'}::${row.sku_id}`;
    const list = bySku.get(key) || [];
    list.push(row);
    bySku.set(key, list);
  }

  const alerts: FraudDetectedAlert[] = [];
  const zThresh = policy.margin_drop_zscore_x100 / 100;

  for (const [, rows] of bySku.entries()) {
    const sorted = [...rows].sort((a, b) => a.business_date.localeCompare(b.business_date));
    if (sorted.length < 4) continue;

    // Split into earlier baseline and recent window (last 2 active days or ~25% tail)
    const recentCount = Math.max(1, Math.min(3, Math.floor(sorted.length / 4)));
    const baselineRows = sorted.slice(0, sorted.length - recentCount);
    const recentRows = sorted.slice(sorted.length - recentCount);

    const baseRev = baselineRows.reduce((s, r) => s + r.revenue_minor, 0);
    const baseGp = baselineRows.reduce((s, r) => s + r.gross_profit_minor, 0);
    const recRev = recentRows.reduce((s, r) => s + r.revenue_minor, 0);
    const recGp = recentRows.reduce((s, r) => s + r.gross_profit_minor, 0);
    if (baseRev <= 0 || recRev <= 0) continue;

    const baselineMarginBps = Math.round((baseGp * 10000) / baseRev);
    const recentMarginBps = Math.round((recGp * 10000) / recRev);
    const dropBps = baselineMarginBps - recentMarginBps;

    const dailyBaseMargins = baselineRows.map((r) =>
      Math.round((r.gross_profit_minor * 10000) / Math.max(1, r.revenue_minor))
    );
    const baseStats = meanAndSampleStdDev(dailyBaseMargins);
    const zDrop = baseStats.stddev > 0 ? (baseStats.mean - recentMarginBps) / baseStats.stddev : 0;

    const isNegativeMarginShock = recentMarginBps < 0 && baselineMarginBps > 500;
    const passesDropThreshold = dropBps >= policy.margin_drop_bps;
    const passesZOrNegative =
      isNegativeMarginShock || baseStats.stddev === 0 || zDrop >= zThresh;

    if (!passesDropThreshold || !passesZOrNegative) continue;

    const skuId = sorted[0].sku_id;
    const skuName = sorted[0].sku_name || skuId;
    const branchId = sorted[0].branch_id || 'main';
    const marginLossMinor = Math.max(0, Math.round((recRev * dropBps) / 10000));
    const riskScore = clampInt(
      38 + dropBps / 150 + Math.max(0, zDrop) * 8 + (recentMarginBps < 0 ? 15 : 0),
      35,
      96
    );

    alerts.push({
      detector_key: 'SUDDEN_SKU_MARGIN_DROP',
      fingerprint: `margin_drop:${branchId}:${skuId}:${end}`,
      branch_id: branchId,
      severity: severityFromScore(riskScore),
      risk_score: riskScore,
      title: `Sudden Margin Drop — ${skuName}`,
      summary: `${skuName} gross margin fell from ${(baselineMarginBps / 100).toFixed(1)}% baseline to ${(recentMarginBps / 100).toFixed(1)}% recently (-${(dropBps / 100).toFixed(1)} pp, z=${zDrop.toFixed(2)}).`,
      subject_type: 'sku',
      subject_id: skuId,
      subject_label: skuName,
      exposure_minor: marginLossMinor,
      metric_value: dropBps,
      threshold_value: policy.margin_drop_bps,
      window_start: start,
      window_end: end,
      evidence: [...recentRows, ...baselineRows.slice(-2)].map((r) => ({
        branch_id: r.branch_id || 'main',
        evidence_type: 'daily_sku_margin',
        record_id: `${r.sku_id}:${r.business_date}`,
        record_ref: r.business_date,
        occurred_at: `${r.business_date}T12:00:00Z`,
        actor_id: null,
        actor_name: null,
        amount_minor: r.gross_profit_minor,
        detail: {
          sku_id: r.sku_id,
          sku_name: r.sku_name,
          qty_sold: r.qty_sold,
          revenue_minor: r.revenue_minor,
          cogs_minor: r.cogs_minor,
          gross_profit_minor: r.gross_profit_minor,
          margin_bps: Math.round((r.gross_profit_minor * 10000) / Math.max(1, r.revenue_minor)),
          window_role: recentRows.includes(r) ? 'RECENT' : 'BASELINE',
        },
      })),
    });
  }

  return alerts;
}

/**
 * Run all 9 fraud & anomaly detectors purely and rank alerts by risk_score DESC, exposure_minor DESC.
 */
export function runAllFraudDetectors(
  dataset: FraudDatasetInput,
  rules: readonly FraudDetectorRuleRecord[]
): FraudScanResult {
  const policy = resolveFraudThresholdPolicy(rules, {
    business_id: dataset.business_id,
    branch_id: dataset.branch_id === '__consolidated__' ? 'main' : dataset.branch_id,
    as_of_date: dataset.as_of_date,
  });

  const combined: FraudDetectedAlert[] = [
    ...detectVoidAndRefundSpikes(dataset, policy),
    ...detectDiscountAbuse(dataset, policy),
    ...detectCashVarianceTrends(dataset, policy),
    ...detectUnusualStockAdjustments(dataset, policy),
    ...detectDuplicateSupplierInvoicesAndSuppliers(dataset, policy),
    ...detectSuspiciousOrBackdatedJournals(dataset, policy),
    ...detectAfterHoursActivity(dataset, policy),
    ...detectRoundNumberPatterns(dataset, policy),
    ...detectSuddenMarginDropsBySku(dataset, policy),
  ];

  combined.sort((a, b) => {
    if (b.risk_score !== a.risk_score) return b.risk_score - a.risk_score;
    if (b.exposure_minor !== a.exposure_minor) return b.exposure_minor - a.exposure_minor;
    return a.title.localeCompare(b.title);
  });

  const bySeverity: Record<FraudSeverity, number> = {
    CRITICAL: 0,
    HIGH: 0,
    MEDIUM: 0,
    LOW: 0,
  };
  const byDetector: Record<string, number> = {};
  let totalExposure = 0;

  for (const a of combined) {
    bySeverity[a.severity] += 1;
    byDetector[a.detector_key] = (byDetector[a.detector_key] || 0) + 1;
    totalExposure += Math.max(0, a.exposure_minor);
  }

  return {
    business_id: dataset.business_id,
    branch_id: dataset.branch_id,
    as_of_date: dataset.as_of_date,
    lookback_days: dataset.lookback_days,
    policy,
    alerts: combined,
    summary: {
      total_alerts: combined.length,
      by_severity: bySeverity,
      by_detector: byDetector,
      total_exposure_minor: totalExposure,
      unverified_rule_count: policy.unverified_rule_keys.length,
    },
  };
}

export function buildAuditEvidencePack(opts: {
  businessId: string;
  branchId: string;
  exportedBy: string;
  generatedAt?: string;
  policy: FraudThresholdPolicy;
  alerts: Array<{
    alert: FraudAlertRecord;
    evidence: FraudEvidenceRecord[];
  }>;
}): FraudEvidencePack {
  const ranked = [...opts.alerts].sort((a, b) => {
    if (b.alert.risk_score !== a.alert.risk_score) {
      return b.alert.risk_score - a.alert.risk_score;
    }
    return b.alert.exposure_minor - a.alert.exposure_minor;
  });

  const totalExposure = ranked.reduce(
    (sum, item) => sum + Math.max(0, Number(item.alert.exposure_minor || 0)),
    0
  );

  return {
    pack_version: '1.0',
    generated_at: opts.generatedAt || new Date().toISOString(),
    business_id: opts.businessId,
    branch_id: opts.branchId,
    exported_by: opts.exportedBy,
    alert_count: ranked.length,
    total_exposure_minor: totalExposure,
    policy_snapshot: opts.policy,
    alerts: ranked,
  };
}

export const FRAUD_DETECTOR_LABELS: Record<FraudDetectorKey, string> = {
  VOID_REFUND_SPIKE: 'Void & Refund Spikes',
  DISCOUNT_ABUSE: 'Discount Abuse',
  CASH_VARIANCE_TREND: 'Cash Variance Trends',
  UNUSUAL_STOCK_ADJUSTMENT: 'Unusual Stock Adjustments',
  DUPLICATE_SUPPLIER_INVOICE: 'Duplicate Supplier Invoices',
  DUPLICATE_SUPPLIER: 'Duplicate Suppliers',
  SUSPICIOUS_BACKDATED_JOURNAL: 'Suspicious / Backdated Journals',
  AFTER_HOURS_ACTIVITY: 'After-Hours Activity',
  ROUND_NUMBER_PATTERN: 'Round-Number Patterns',
  SUDDEN_SKU_MARGIN_DROP: 'Sudden SKU Margin Drops',
};
