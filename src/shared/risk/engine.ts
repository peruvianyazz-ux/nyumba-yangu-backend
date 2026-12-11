import { buildBalancedJournalEntry } from '../erpAccounting.ts';
import type { JournalEntryRecord } from '../types.ts';
import {
  RISK_ESTIMATE_DISCLAIMER,
  type CreditRiskEclSummary,
  type EclBucketSummary,
  type EclCustomerSummary,
  type FxCurrencyExposureRow,
  type FxExposureSummary,
  type InventoryRiskSkuItem,
  type InventoryRiskSummary,
  type LiquidityAndCarSummary,
  type RevenueAndEarningsRiskSummary,
  type RiskAgeingBucketKey,
  type RiskDatasetPayload,
  type RiskEngineResult,
  type RiskPolicyBundle,
  type RiskRuleKey,
  type RiskRuleRecord,
  type RiskStressShocks,
  type SolvencyProjectionSummary,
  type StressScenarioComparison,
  type SupplierConcentrationRow,
  type SupplierConcentrationSummary,
  type VarCvarSummary,
  type VarDistributionBin,
} from './types.ts';

const MS_PER_DAY = 86_400_000;

const BUCKET_ORDER: readonly RiskAgeingBucketKey[] = [
  'CURRENT',
  '0_30',
  '31_60',
  '61_90',
  '90_PLUS',
];

const BUCKET_LABELS: Record<RiskAgeingBucketKey, string> = {
  CURRENT: 'Current (Not Yet Due)',
  '0_30': '1–30 Days Overdue',
  '31_60': '31–60 Days Overdue',
  '61_90': '61–90 Days Overdue',
  '90_PLUS': '90+ Days Overdue',
};

function clampInt(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, Math.round(value)));
}

function daysBetweenIso(fromIso: string, toIso: string): number {
  const fromMs = Date.parse(`${fromIso.slice(0, 10)}T00:00:00Z`);
  const toMs = Date.parse(`${toIso.slice(0, 10)}T00:00:00Z`);
  if (!Number.isFinite(fromMs) || !Number.isFinite(toMs)) return 0;
  return Math.round((toMs - fromMs) / MS_PER_DAY);
}

function classifyAgeingBucket(dueDate: string, asOfDate: string): {
  bucket: RiskAgeingBucketKey;
  daysPastDue: number;
} {
  const dpd = Math.max(0, daysBetweenIso(dueDate, asOfDate));
  if (dpd <= 0) return { bucket: 'CURRENT', daysPastDue: 0 };
  if (dpd <= 30) return { bucket: '0_30', daysPastDue: dpd };
  if (dpd <= 60) return { bucket: '31_60', daysPastDue: dpd };
  if (dpd <= 90) return { bucket: '61_90', daysPastDue: dpd };
  return { bucket: '90_PLUS', daysPastDue: dpd };
}

/** Deterministic 32-bit PRNG (Mulberry32) so client Web Worker & tests produce reproducible outputs. */
export function createSeededPrng(seed: number): () => number {
  let state = (Math.trunc(seed) >>> 0) || 0x9e3779b9;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function sampleStandardNormal(rand: () => number): number {
  const u1 = Math.max(1e-9, rand());
  const u2 = Math.max(1e-9, rand());
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}

function meanAndSampleStdDev(values: readonly number[]): {
  mean: number;
  stddev: number;
} {
  if (values.length === 0) return { mean: 0, stddev: 0 };
  const mean = values.reduce((s, v) => s + v, 0) / values.length;
  if (values.length === 1) return { mean, stddev: 0 };
  const variance =
    values.reduce((s, v) => {
      const diff = v - mean;
      return s + diff * diff;
    }, 0) /
    (values.length - 1);
  return { mean, stddev: Math.sqrt(Math.max(0, variance)) };
}

function resolveEffectiveRuleValue(
  rules: readonly RiskRuleRecord[],
  opts: {
    business_id: string;
    branch_id: string;
    rule_key: RiskRuleKey;
    as_of_date: string;
    fallback: number;
  }
): { value: number; verified: boolean } {
  const matching = rules
    .filter(
      (r) =>
        r.active === 1 &&
        r.business_id === opts.business_id &&
        r.rule_key === opts.rule_key &&
        (r.branch_id === opts.branch_id || r.branch_id === '*') &&
        r.effective_from <= opts.as_of_date &&
        (!r.effective_to || r.effective_to >= opts.as_of_date)
    )
    .sort((a, b) => {
      const aBranchRank = a.branch_id === opts.branch_id ? 1 : 0;
      const bBranchRank = b.branch_id === opts.branch_id ? 1 : 0;
      if (aBranchRank !== bBranchRank) return bBranchRank - aBranchRank;
      if (a.effective_from !== b.effective_from) {
        return b.effective_from.localeCompare(a.effective_from);
      }
      return b.updated_at.localeCompare(a.updated_at);
    });

  if (matching.length === 0) {
    return { value: opts.fallback, verified: false };
  }
  const top = matching[0];
  return {
    value: Math.max(0, Math.round(Number(top.value_int ?? opts.fallback))),
    verified: top.verification_status === 'VERIFIED',
  };
}

export function resolveRiskPolicyBundle(
  rules: readonly RiskRuleRecord[],
  opts: {
    business_id: string;
    branch_id: string;
    as_of_date: string;
  }
): RiskPolicyBundle {
  const unverified: RiskRuleKey[] = [];
  const pick = (key: RiskRuleKey, fallback: number): number => {
    const res = resolveEffectiveRuleValue(rules, {
      business_id: opts.business_id,
      branch_id: opts.branch_id,
      rule_key: key,
      as_of_date: opts.as_of_date,
      fallback,
    });
    if (!res.verified) unverified.push(key);
    return res.value;
  };

  return {
    pd_priors_bps: {
      CURRENT: clampInt(pick('PD_PRIOR_CURRENT_BPS', 200), 0, 10000),
      '0_30': clampInt(pick('PD_PRIOR_0_30_BPS', 800), 0, 10000),
      '31_60': clampInt(pick('PD_PRIOR_31_60_BPS', 2200), 0, 10000),
      '61_90': clampInt(pick('PD_PRIOR_61_90_BPS', 4500), 0, 10000),
      '90_PLUS': clampInt(pick('PD_PRIOR_90_PLUS_BPS', 7500), 0, 10000),
    },
    lgd_priors_bps: {
      CURRENT: clampInt(pick('LGD_PRIOR_CURRENT_BPS', 4500), 0, 10000),
      '0_30': clampInt(pick('LGD_PRIOR_0_30_BPS', 5500), 0, 10000),
      '31_60': clampInt(pick('LGD_PRIOR_31_60_BPS', 6500), 0, 10000),
      '61_90': clampInt(pick('LGD_PRIOR_61_90_BPS', 7500), 0, 10000),
      '90_PLUS': clampInt(pick('LGD_PRIOR_90_PLUS_BPS', 8500), 0, 10000),
    },
    var_confidence_bps: clampInt(pick('VAR_CONFIDENCE_BPS', 9500), 8000, 9990),
    cvar_confidence_bps: clampInt(pick('CVAR_CONFIDENCE_BPS', 9500), 8000, 9990),
    simulation_trials: clampInt(pick('SIMULATION_TRIALS', 1000), 100, 5000),
    min_current_ratio_bps: clampInt(pick('MIN_CURRENT_RATIO_BPS', 15000), 1000, 100000),
    min_quick_ratio_bps: clampInt(pick('MIN_QUICK_RATIO_BPS', 10000), 1000, 100000),
    max_debt_to_equity_bps: clampInt(pick('MAX_DEBT_TO_EQUITY_BPS', 20000), 1000, 100000),
    supplier_hhi_warn_bps: clampInt(pick('SUPPLIER_HHI_WARN_BPS', 2500), 500, 10000),
    default_shocks: {
      revenue_shock_bps: clampInt(pick('DEFAULT_REV_SHOCK_BPS', 2000), 0, 9500),
      cogs_shock_bps: clampInt(pick('DEFAULT_COGS_SHOCK_BPS', 1200), 0, 20000),
      ar_pd_shock_bps: clampInt(pick('DEFAULT_PD_SHOCK_BPS', 1500), 0, 10000),
      ar_lgd_shock_bps: clampInt(pick('DEFAULT_LGD_SHOCK_BPS', 1000), 0, 10000),
      fx_shock_bps: clampInt(pick('DEFAULT_FX_SHOCK_BPS', 1500), 0, 10000),
      outflow_surge_bps: clampInt(pick('DEFAULT_OUTFLOW_SURGE_BPS', 1500), 0, 10000),
      supplier_disruption_bps: 2000,
    },
    unverified_rule_keys: unverified,
  };
}

function buildFxRateLookup(
  dataset: RiskDatasetPayload
): Map<string, { rate_micros: number; verified: boolean }> {
  const fnCurrency = (dataset.presentation_currency || 'KES').toUpperCase();
  const map = new Map<string, { rate_micros: number; verified: boolean }>();
  map.set(fnCurrency, { rate_micros: 1_000_000, verified: true });

  const sorted = [...dataset.fx_rates].sort((a, b) =>
    b.effective_from.localeCompare(a.effective_from)
  );
  for (const row of sorted) {
    const base = (row.base_currency || '').toUpperCase();
    const quote = (row.quote_currency || '').toUpperCase();
    if (!base || quote !== fnCurrency) continue;
    if (row.effective_from > dataset.as_of_date) continue;
    if (!map.has(base)) {
      map.set(base, {
        rate_micros: Math.max(0, Math.round(Number(row.rate_micros || 0))),
        verified: row.verification_status === 'VERIFIED',
      });
    }
  }
  return map;
}

function convertToFunctionalMinor(
  amountMinor: number,
  currency: string,
  inlineFxRate: number,
  fnCurrency: string,
  fxMap: Map<string, { rate_micros: number; verified: boolean }>
): number {
  const cur = (currency || fnCurrency).toUpperCase();
  if (cur === fnCurrency) return Math.round(amountMinor);
  const reg = fxMap.get(cur);
  if (reg && reg.rate_micros > 0) {
    return Math.round((amountMinor * reg.rate_micros) / 1_000_000);
  }
  if (Number.isFinite(inlineFxRate) && inlineFxRate > 0) {
    return Math.round(amountMinor * inlineFxRate);
  }
  return Math.round(amountMinor);
}

/**
 * Computes EL = PD × LGD × EAD per customer and per ageing bucket.
 */
export function computeCreditRiskEcl(
  dataset: RiskDatasetPayload,
  fxMap: Map<string, { rate_micros: number; verified: boolean }>,
  pdShockBps = 0,
  lgdShockBps = 0
): CreditRiskEclSummary {
  const fnCurrency = (dataset.presentation_currency || 'KES').toUpperCase();
  const customerMap = new Map(dataset.ar_customers.map((c) => [c.id, c]));

  // Aggregate customer historical invoices (paid, written off, overdue) for empirical PD/LGD adjustment
  const custHist = new Map<
    string,
    {
      totalBilledMinor: number;
      paidMinor: number;
      writtenOffMinor: number;
      openMinor: number;
      overdueMinor: number;
    }
  >();

  for (const inv of dataset.ar_invoices) {
    if (inv.status === 'VOID') continue;
    const totalFn = convertToFunctionalMinor(
      inv.total_minor,
      inv.currency,
      inv.fx_rate,
      fnCurrency,
      fxMap
    );
    const paidFn = convertToFunctionalMinor(
      inv.paid_minor,
      inv.currency,
      inv.fx_rate,
      fnCurrency,
      fxMap
    );
    const woFn = convertToFunctionalMinor(
      inv.written_off_minor,
      inv.currency,
      inv.fx_rate,
      fnCurrency,
      fxMap
    );
    const balFn = convertToFunctionalMinor(
      inv.balance_minor,
      inv.currency,
      inv.fx_rate,
      fnCurrency,
      fxMap
    );
    const prev = custHist.get(inv.customer_id) || {
      totalBilledMinor: 0,
      paidMinor: 0,
      writtenOffMinor: 0,
      openMinor: 0,
      overdueMinor: 0,
    };
    prev.totalBilledMinor += Math.max(0, totalFn);
    prev.paidMinor += Math.max(0, paidFn);
    prev.writtenOffMinor += Math.max(0, woFn);
    if ((inv.status === 'OPEN' || inv.status === 'PARTIAL') && balFn > 0) {
      prev.openMinor += balFn;
      if (daysBetweenIso(inv.due_date, dataset.as_of_date) > 0) {
        prev.overdueMinor += balFn;
      }
    }
    custHist.set(inv.customer_id, prev);
  }

  const bucketAgg = new Map<
    RiskAgeingBucketKey,
    {
      invoiceIds: Set<string>;
      customerIds: Set<string>;
      eadMinor: number;
      pdWeightedSum: number;
      lgdWeightedSum: number;
      elMinor: number;
    }
  >();
  for (const key of BUCKET_ORDER) {
    bucketAgg.set(key, {
      invoiceIds: new Set(),
      customerIds: new Set(),
      eadMinor: 0,
      pdWeightedSum: 0,
      lgdWeightedSum: 0,
      elMinor: 0,
    });
  }

  const custAgg = new Map<
    string,
    {
      customerId: string;
      customerName: string;
      branchId: string;
      status: 'ACTIVE' | 'ON_HOLD' | 'BLOCKED';
      creditLimitMinor: number;
      invoiceCount: number;
      overdueMinor: number;
      maxDpd: number;
      eadMinor: number;
      pdWeightedSum: number;
      lgdWeightedSum: number;
      elMinor: number;
      buckets: Map<
        RiskAgeingBucketKey,
        { eadMinor: number; pdWeightedSum: number; lgdWeightedSum: number; elMinor: number }
      >;
    }
  >();

  for (const inv of dataset.ar_invoices) {
    if ((inv.status !== 'OPEN' && inv.status !== 'PARTIAL') || inv.balance_minor <= 0) {
      continue;
    }
    const eadMinor = Math.max(
      0,
      convertToFunctionalMinor(inv.balance_minor, inv.currency, inv.fx_rate, fnCurrency, fxMap)
    );
    if (eadMinor <= 0) continue;

    const { bucket, daysPastDue } = classifyAgeingBucket(inv.due_date, dataset.as_of_date);
    const cust = customerMap.get(inv.customer_id);
    const hist = custHist.get(inv.customer_id);

    const priorPd = dataset.policy.pd_priors_bps[bucket];
    const priorLgd = dataset.policy.lgd_priors_bps[bucket];

    // Empirical customer adjustment blended with prior (Bayesian shrinkage: pseudo-weight 4 invoices equivalent)
    let custPdUplift = 0;
    let custLgdUplift = 0;
    if (cust?.status === 'ON_HOLD') custPdUplift += 500;
    if (cust?.status === 'BLOCKED') {
      custPdUplift += 1800;
      custLgdUplift += 700;
    }
    if (cust && cust.credit_limit_minor > 0 && hist && hist.openMinor > cust.credit_limit_minor) {
      custPdUplift += 400;
    }
    if (hist && hist.totalBilledMinor > 0) {
      const empiricalWriteOffBps = Math.round(
        (hist.writtenOffMinor / hist.totalBilledMinor) * 10000
      );
      if (empiricalWriteOffBps > 0) {
        custPdUplift += Math.round(empiricalWriteOffBps * 0.45);
        custLgdUplift += Math.round(empiricalWriteOffBps * 0.2);
      }
      if (hist.openMinor > 0) {
        const overdueRatio = hist.overdueMinor / hist.openMinor;
        if (overdueRatio >= 0.75) custPdUplift += 300;
      }
    }

    const pdBps = clampInt(priorPd + custPdUplift + pdShockBps, 0, 10000);
    const lgdBps = clampInt(priorLgd + custLgdUplift + lgdShockBps, 0, 10000);
    // EL = PD × LGD × EAD (pd in 0..10000 bps, lgd in 0..10000 bps => divide by 1e8)
    const elMinor = Math.round((eadMinor * pdBps * lgdBps) / 100_000_000);

    const bEntry = bucketAgg.get(bucket)!;
    bEntry.invoiceIds.add(inv.id);
    bEntry.customerIds.add(inv.customer_id);
    bEntry.eadMinor += eadMinor;
    bEntry.pdWeightedSum += eadMinor * pdBps;
    bEntry.lgdWeightedSum += eadMinor * lgdBps;
    bEntry.elMinor += elMinor;

    let cEntry = custAgg.get(inv.customer_id);
    if (!cEntry) {
      cEntry = {
        customerId: inv.customer_id,
        customerName: cust?.name || inv.customer_id,
        branchId: cust?.branch_id || inv.branch_id || 'main',
        status: cust?.status || 'ACTIVE',
        creditLimitMinor: cust?.credit_limit_minor || 0,
        invoiceCount: 0,
        overdueMinor: 0,
        maxDpd: 0,
        eadMinor: 0,
        pdWeightedSum: 0,
        lgdWeightedSum: 0,
        elMinor: 0,
        buckets: new Map(),
      };
      custAgg.set(inv.customer_id, cEntry);
    }
    cEntry.invoiceCount += 1;
    if (daysPastDue > 0) cEntry.overdueMinor += eadMinor;
    cEntry.maxDpd = Math.max(cEntry.maxDpd, daysPastDue);
    cEntry.eadMinor += eadMinor;
    cEntry.pdWeightedSum += eadMinor * pdBps;
    cEntry.lgdWeightedSum += eadMinor * lgdBps;
    cEntry.elMinor += elMinor;

    const cb = cEntry.buckets.get(bucket) || {
      eadMinor: 0,
      pdWeightedSum: 0,
      lgdWeightedSum: 0,
      elMinor: 0,
    };
    cb.eadMinor += eadMinor;
    cb.pdWeightedSum += eadMinor * pdBps;
    cb.lgdWeightedSum += eadMinor * lgdBps;
    cb.elMinor += elMinor;
    cEntry.buckets.set(bucket, cb);
  }

  const buckets: EclBucketSummary[] = BUCKET_ORDER.map((bucket) => {
    const agg = bucketAgg.get(bucket)!;
    const pdBps =
      agg.eadMinor > 0
        ? Math.round(agg.pdWeightedSum / agg.eadMinor)
        : clampInt(dataset.policy.pd_priors_bps[bucket] + pdShockBps, 0, 10000);
    const lgdBps =
      agg.eadMinor > 0
        ? Math.round(agg.lgdWeightedSum / agg.eadMinor)
        : clampInt(dataset.policy.lgd_priors_bps[bucket] + lgdShockBps, 0, 10000);
    return {
      bucket,
      label: BUCKET_LABELS[bucket],
      invoice_count: agg.invoiceIds.size,
      customer_count: agg.customerIds.size,
      ead_minor: agg.eadMinor,
      pd_bps: pdBps,
      lgd_bps: lgdBps,
      el_minor: agg.elMinor,
      formula: 'EL = PD × LGD × EAD',
      estimate_disclaimer: RISK_ESTIMATE_DISCLAIMER,
    };
  });

  const customers: EclCustomerSummary[] = Array.from(custAgg.values())
    .map((c) => {
      const pdBps = c.eadMinor > 0 ? Math.round(c.pdWeightedSum / c.eadMinor) : 0;
      const lgdBps = c.eadMinor > 0 ? Math.round(c.lgdWeightedSum / c.eadMinor) : 0;
      const elToEadBps = c.eadMinor > 0 ? Math.round((c.elMinor / c.eadMinor) * 10000) : 0;
      const utilBps =
        c.creditLimitMinor > 0
          ? Math.round((c.eadMinor / c.creditLimitMinor) * 10000)
          : null;
      const hist = custHist.get(c.customerId);
      const settledDenominator = (hist?.paidMinor || 0) + (hist?.writtenOffMinor || 0);
      const recoveryBps =
        settledDenominator > 0
          ? Math.round(((hist?.paidMinor || 0) / settledDenominator) * 10000)
          : 10000;
      const riskTier: EclCustomerSummary['risk_tier'] =
        elToEadBps >= 3500 || c.status === 'BLOCKED'
          ? 'CRITICAL'
          : elToEadBps >= 1800 || c.maxDpd > 60
            ? 'ELEVATED'
            : elToEadBps >= 500 || c.maxDpd > 0
              ? 'MODERATE'
              : 'LOW';

      return {
        customer_id: c.customerId,
        customer_name: c.customerName,
        branch_id: c.branchId,
        status: c.status,
        credit_limit_minor: c.creditLimitMinor,
        utilization_bps: utilBps,
        invoice_count: c.invoiceCount,
        overdue_minor: c.overdueMinor,
        max_days_past_due: c.maxDpd,
        historical_writeoff_minor: hist?.writtenOffMinor || 0,
        historical_recovery_bps: recoveryBps,
        ead_minor: c.eadMinor,
        pd_bps: pdBps,
        lgd_bps: lgdBps,
        el_minor: c.elMinor,
        el_to_ead_bps: elToEadBps,
        risk_tier: riskTier,
        bucket_breakdown: BUCKET_ORDER.filter((b) => c.buckets.has(b)).map((b) => {
          const bData = c.buckets.get(b)!;
          return {
            bucket: b,
            ead_minor: bData.eadMinor,
            pd_bps: bData.eadMinor > 0 ? Math.round(bData.pdWeightedSum / bData.eadMinor) : 0,
            lgd_bps: bData.eadMinor > 0 ? Math.round(bData.lgdWeightedSum / bData.eadMinor) : 0,
            el_minor: bData.elMinor,
          };
        }),
        estimate_disclaimer: RISK_ESTIMATE_DISCLAIMER,
      };
    })
    .sort((a, b) => b.el_minor - a.el_minor || b.ead_minor - a.ead_minor);

  const totalEadMinor = buckets.reduce((s, b) => s + b.ead_minor, 0);
  const totalElMinor = buckets.reduce((s, b) => s + b.el_minor, 0);
  const weightedPdBps =
    totalEadMinor > 0
      ? Math.round(buckets.reduce((s, b) => s + b.pd_bps * b.ead_minor, 0) / totalEadMinor)
      : 0;
  const weightedLgdBps =
    totalEadMinor > 0
      ? Math.round(buckets.reduce((s, b) => s + b.lgd_bps * b.ead_minor, 0) / totalEadMinor)
      : 0;
  const recordedAllowanceMinor = Math.max(0, Math.round(dataset.current_ecl_allowance_minor || 0));

  return {
    formula: 'EL = PD × LGD × EAD',
    formula_notes:
      'Expected Loss (EL) equals Probability of Default (PD, bucket prior adjusted for customer status, limit breach & write-off history) × Loss Given Default (LGD) × Exposure at Default (EAD, open receivable balance).',
    total_ead_minor: totalEadMinor,
    weighted_pd_bps: weightedPdBps,
    weighted_lgd_bps: weightedLgdBps,
    total_el_minor: totalElMinor,
    recorded_allowance_minor: recordedAllowanceMinor,
    allowance_gap_minor: totalElMinor - recordedAllowanceMinor,
    coverage_bps: totalEadMinor > 0 ? Math.round((totalElMinor / totalEadMinor) * 10000) : 0,
    buckets,
    customers,
    estimate_disclaimer: RISK_ESTIMATE_DISCLAIMER,
  };
}

function summarizeGlPosition(dataset: RiskDatasetPayload, ecl: CreditRiskEclSummary, fxMap: Map<string, { rate_micros: number; verified: boolean }>) {
  const fnCurrency = (dataset.presentation_currency || 'KES').toUpperCase();
  let glCashMinor = 0;
  let glReceivablesGrossMinor = 0;
  let glEclAllowanceMinor = 0;
  let glInventoryMinor = 0;
  let glOtherCurrentAssetMinor = 0;
  let glFixedAssetGrossMinor = 0;
  let glAccumDepMinor = 0;
  let glCurrentLiabMinor = 0;
  let glNonCurrentLiabMinor = 0;
  let glEquityMinor = 0;
  let glRevenueMinor = 0;
  let glExpenseMinor = 0;
  let glInterestExpenseMinor = 0;

  for (const row of dataset.gl_balances) {
    const code = row.account_code;
    const val = Math.round(Number(row.net_balance_minor || 0));
    if (row.account_type === 'ASSET') {
      if (code === '1010' || code === '1020' || code === '1030' || row.subtype === 'cash') {
        glCashMinor += val;
      } else if (code === '1150' || row.subtype === 'contra_receivable') {
        // Contra account normal CREDIT stored as positive net_balance if credit-normal
        glEclAllowanceMinor += Math.abs(val);
      } else if (
        code === '1100' ||
        code === '1120' ||
        code === '1190' ||
        code === '1195' ||
        row.subtype === 'receivable'
      ) {
        glReceivablesGrossMinor += val;
      } else if (
        code === '1300' ||
        code === '1210' ||
        code === '1215' ||
        code === '1320' ||
        code === '1345' ||
        row.subtype === 'inventory' ||
        row.subtype === 'wip_inventory'
      ) {
        glInventoryMinor += val;
      } else if (code === '1510' || row.subtype === 'contra_fixed_asset') {
        glAccumDepMinor += Math.abs(val);
      } else if (code === '1500' || code === '1520' || row.subtype === 'fixed_asset') {
        glFixedAssetGrossMinor += val;
      } else {
        glOtherCurrentAssetMinor += val;
      }
    } else if (row.account_type === 'LIABILITY') {
      if (code.startsWith('25') || code.startsWith('26') || row.subtype === 'long_term_debt') {
        glNonCurrentLiabMinor += val;
      } else {
        glCurrentLiabMinor += val;
      }
    } else if (row.account_type === 'EQUITY') {
      if (code === '3100' || row.subtype === 'drawings') {
        glEquityMinor -= Math.abs(val);
      } else {
        glEquityMinor += val;
      }
    } else if (row.account_type === 'REVENUE') {
      if (code === '4030' || code === '4035' || code === '4038' || row.subtype === 'contra_revenue') {
        glRevenueMinor -= Math.abs(val);
      } else {
        glRevenueMinor += val;
      }
    } else if (row.account_type === 'EXPENSE') {
      glExpenseMinor += val;
      if (row.subtype === 'interest' || code === '5270' || code === '5275') {
        glInterestExpenseMinor += Math.max(0, val);
      }
    }
  }

  const treasuryCashMinor = dataset.treasury_accounts.reduce((sum, acct) => {
    return (
      sum +
      convertToFunctionalMinor(acct.current_balance_minor, acct.currency, 1, fnCurrency, fxMap)
    );
  }, 0);

  const openApMinor = dataset.ap_bills
    .filter((b) => b.status === 'OPEN' || b.status === 'PARTIAL')
    .reduce(
      (sum, b) =>
        sum +
        Math.max(
          0,
          convertToFunctionalMinor(b.balance_minor, b.currency, b.fx_rate, fnCurrency, fxMap)
        ),
      0
    );

  const invSnapshotValueMinor = dataset.inventory_snapshots.reduce(
    (sum, s) => sum + Math.max(0, Math.round(s.stock_value_minor || 0)),
    0
  );

  const leaseLiabilityMinor = dataset.active_leases.reduce(
    (sum, l) => sum + Math.max(0, Math.round(l.liability_balance_minor || 0)),
    0
  );

  const cashMinor =
    treasuryCashMinor !== 0
      ? treasuryCashMinor
      : glCashMinor !== 0
        ? glCashMinor
        : dataset.prior_cash_snapshot?.starting_cash_minor ?? 0;

  const receivablesNetMinor =
    glReceivablesGrossMinor > 0
      ? Math.max(0, glReceivablesGrossMinor - Math.max(glEclAllowanceMinor, ecl.total_el_minor))
      : Math.max(0, ecl.total_ead_minor - ecl.total_el_minor);

  const inventoryMinor = glInventoryMinor > 0 ? glInventoryMinor : invSnapshotValueMinor;
  const currentAssetsMinor = Math.max(
    0,
    cashMinor + receivablesNetMinor + inventoryMinor + Math.max(0, glOtherCurrentAssetMinor)
  );
  const netFixedAssetsMinor = Math.max(0, glFixedAssetGrossMinor - glAccumDepMinor);
  const totalAssetsMinor = Math.max(currentAssetsMinor + netFixedAssetsMinor, currentAssetsMinor);

  const currentLiabilitiesMinor = Math.max(glCurrentLiabMinor, openApMinor);
  const totalLiabilitiesMinor = Math.max(
    0,
    currentLiabilitiesMinor + Math.max(glNonCurrentLiabMinor, leaseLiabilityMinor)
  );
  const unclosedProfitMinor = glRevenueMinor - glExpenseMinor;
  const totalEquityMinor =
    glEquityMinor !== 0 || unclosedProfitMinor !== 0
      ? glEquityMinor + unclosedProfitMinor
      : totalAssetsMinor - totalLiabilitiesMinor;

  return {
    cashMinor,
    receivablesNetMinor,
    inventoryMinor,
    currentAssetsMinor,
    totalAssetsMinor,
    currentLiabilitiesMinor,
    leaseLiabilityMinor,
    totalLiabilitiesMinor,
    totalEquityMinor,
    glRevenueMinor,
    glExpenseMinor,
    glInterestExpenseMinor,
  };
}

function computeLiquidityAndCar(
  dataset: RiskDatasetPayload,
  glPos: ReturnType<typeof summarizeGlPosition>,
  shocks?: Partial<RiskStressShocks>
): LiquidityAndCarSummary {
  const outflowSurgeBps = Math.max(0, shocks?.outflow_surge_bps || 0);
  const revShockBps = Math.max(0, shocks?.revenue_shock_bps || 0);
  const pdShockBps = Math.max(0, shocks?.ar_pd_shock_bps || 0);

  const dailyOutflows = dataset.daily_cash.map((r) => Math.max(0, r.outflow_minor));
  const dailyNets = dataset.daily_cash.map((r) => r.net_cash_flow_minor);
  const avgDailyOutflowBase =
    dailyOutflows.length > 0
      ? Math.round(dailyOutflows.reduce((s, v) => s + v, 0) / dailyOutflows.length)
      : 0;
  const avgDailyOutflowMinor = Math.round(
    (avgDailyOutflowBase * (10000 + outflowSurgeBps)) / 10000
  );

  // Under shock, receivables collectability falls and cash suffers immediate net drain impact
  const stressedReceivablesNet = Math.round(
    (glPos.receivablesNetMinor * Math.max(2000, 10000 - Math.round(pdShockBps * 0.5))) / 10000
  );
  const cashAndEquivalentsMinor = glPos.cashMinor;
  const currentAssetsMinor = Math.max(
    0,
    cashAndEquivalentsMinor + stressedReceivablesNet + glPos.inventoryMinor
  );
  const currentLiabMinor = Math.max(0, glPos.currentLiabilitiesMinor);
  const netWorkingCapitalMinor = currentAssetsMinor - currentLiabMinor;

  const currentRatioBps =
    currentLiabMinor > 0 ? Math.round((currentAssetsMinor / currentLiabMinor) * 10000) : null;
  const quickRatioBps =
    currentLiabMinor > 0
      ? Math.round(((cashAndEquivalentsMinor + stressedReceivablesNet) / currentLiabMinor) * 10000)
      : null;
  const cashRatioBps =
    currentLiabMinor > 0
      ? Math.round((cashAndEquivalentsMinor / currentLiabMinor) * 10000)
      : null;

  const bufferDays =
    avgDailyOutflowMinor > 0
      ? Math.round((Math.max(0, cashAndEquivalentsMinor) / avgDailyOutflowMinor) * 10) / 10
      : null;

  // Cash-at-Risk (CaR) 30d & 90d via parametric + Monte Carlo on daily net cash flows
  const { mean: meanNetRaw, stddev: stdNetRaw } = meanAndSampleStdDev(dailyNets);
  const meanDailyNetStressed =
    meanNetRaw -
    (avgDailyOutflowBase * outflowSurgeBps) / 10000 -
    (Math.max(0, meanNetRaw) * revShockBps) / 10000;
  const stdDailyNet = Math.max(stdNetRaw, avgDailyOutflowMinor * 0.15);

  const rand = createSeededPrng((dataset.seed ?? 20260401) + 77);
  const trials = clampInt(dataset.policy.simulation_trials, 100, 2000);
  const minCashOutcomes90d: number[] = [];
  const endCashOutcomes30d: number[] = [];
  let shortfalls30 = 0;
  let shortfalls90 = 0;

  for (let t = 0; t < trials; t++) {
    let cash = cashAndEquivalentsMinor;
    let min90 = cash;
    let breached30 = cash < 0;
    let breached90 = cash < 0;
    for (let d = 1; d <= 90; d++) {
      const z = sampleStandardNormal(rand);
      const dailyNet = Math.round(meanDailyNetStressed + z * stdDailyNet);
      cash += dailyNet;
      if (cash < min90) min90 = cash;
      if (d <= 30 && cash < 0) breached30 = true;
      if (cash < 0) breached90 = true;
      if (d === 30) endCashOutcomes30d.push(cash);
    }
    minCashOutcomes90d.push(min90);
    if (breached30) shortfalls30 += 1;
    if (breached90) shortfalls90 += 1;
  }

  minCashOutcomes90d.sort((a, b) => a - b);
  endCashOutcomes30d.sort((a, b) => a - b);
  const p05Idx = Math.max(0, Math.floor(0.05 * (trials - 1)));
  const cashP05_30d = endCashOutcomes30d[p05Idx] ?? cashAndEquivalentsMinor;
  const minCashP05_90d = minCashOutcomes90d[p05Idx] ?? cashAndEquivalentsMinor;

  const car30 = Math.max(0, cashAndEquivalentsMinor - cashP05_30d);
  const car90 = Math.max(car30, cashAndEquivalentsMinor - minCashP05_90d);

  const shortfallProb30 =
    dataset.prior_cash_snapshot && !shocks?.outflow_surge_bps && !shocks?.revenue_shock_bps
      ? Math.max(
          dataset.prior_cash_snapshot.shortfall_prob_30d_bps,
          Math.round((shortfalls30 / trials) * 10000)
        )
      : Math.round((shortfalls30 / trials) * 10000);
  const shortfallProb90 =
    dataset.prior_cash_snapshot && !shocks?.outflow_surge_bps && !shocks?.revenue_shock_bps
      ? Math.max(
          dataset.prior_cash_snapshot.shortfall_prob_90d_bps,
          Math.round((shortfalls90 / trials) * 10000)
        )
      : Math.round((shortfalls90 / trials) * 10000);

  const minCurTarget = dataset.policy.min_current_ratio_bps;
  const liquidityStatus: LiquidityAndCarSummary['liquidity_status'] =
    cashAndEquivalentsMinor < 0 || shortfallProb30 >= 3000 || (currentRatioBps !== null && currentRatioBps < 8000)
      ? 'CRITICAL'
      : shortfallProb90 >= 1500 || (currentRatioBps !== null && currentRatioBps < minCurTarget)
        ? 'TIGHT'
        : currentRatioBps !== null && currentRatioBps >= minCurTarget + 5000
          ? 'STRONG'
          : 'ADEQUATE';

  return {
    cash_and_equivalents_minor: cashAndEquivalentsMinor,
    current_receivables_net_minor: stressedReceivablesNet,
    inventory_asset_minor: glPos.inventoryMinor,
    current_assets_minor: currentAssetsMinor,
    current_liabilities_minor: currentLiabMinor,
    net_working_capital_minor: netWorkingCapitalMinor,
    current_ratio_bps: currentRatioBps,
    quick_ratio_bps: quickRatioBps,
    cash_ratio_bps: cashRatioBps,
    avg_daily_outflow_minor: avgDailyOutflowMinor,
    operating_cash_buffer_days: bufferDays,
    cash_at_risk_30d_95_minor: car30,
    cash_at_risk_90d_95_minor: car90,
    shortfall_prob_30d_bps: shortfallProb30,
    shortfall_prob_90d_bps: shortfallProb90,
    min_projected_cash_p05_minor: minCashP05_90d,
    liquidity_status: liquidityStatus,
    estimate_disclaimer: RISK_ESTIMATE_DISCLAIMER,
  };
}

function computeSolvencyProjections(
  dataset: RiskDatasetPayload,
  glPos: ReturnType<typeof summarizeGlPosition>,
  revEarn: RevenueAndEarningsRiskSummary,
  extraCreditLossMinor = 0,
  fxLossMinor = 0
): SolvencyProjectionSummary {
  const totalAssets = Math.max(0, glPos.totalAssetsMinor - extraCreditLossMinor - Math.max(0, fxLossMinor));
  const totalLiab = Math.max(0, glPos.totalLiabilitiesMinor + Math.max(0, -fxLossMinor));
  const totalEquity = glPos.totalEquityMinor - extraCreditLossMinor - Math.abs(fxLossMinor);

  const debtToEquityBps =
    totalEquity > 0
      ? Math.round((totalLiab / totalEquity) * 10000)
      : totalLiab > 0
        ? 99999
        : null;
  const debtToAssetsBps =
    totalAssets > 0 ? Math.round((totalLiab / totalAssets) * 10000) : null;
  const equityRatioBps =
    totalAssets > 0 ? Math.round((totalEquity / totalAssets) * 10000) : null;

  // Estimate annualized EBIT from daily gross profit / sales run-rate minus estimated opex ratio
  const estAnnualGrossProfit = Math.round((revEarn.mean_daily_gross_profit_minor || 0) * 365);
  const estAnnualOpex =
    glPos.glExpenseMinor > 0
      ? glPos.glExpenseMinor
      : Math.round(estAnnualGrossProfit * 0.65);
  const annualizedEbitMinor =
    glPos.glRevenueMinor > 0
      ? glPos.glRevenueMinor - glPos.glExpenseMinor
      : estAnnualGrossProfit - Math.round(estAnnualGrossProfit * 0.65);

  const leaseInterestMinor = dataset.active_leases.reduce(
    (s, l) =>
      s + Math.round((Math.max(0, l.liability_balance_minor) * Math.max(0, l.discount_rate_bps)) / 10000),
    0
  );
  const estimatedInterestMinor = glPos.glInterestExpenseMinor + leaseInterestMinor;
  const interestCoverageX100 =
    estimatedInterestMinor > 0
      ? Math.round((annualizedEbitMinor / estimatedInterestMinor) * 100)
      : null;

  const dailyNetEarnings =
    revEarn.sample_days > 0
      ? Math.round((revEarn.expected_30d_earnings_minor - Math.round(estAnnualOpex / 12)) / 30)
      : Math.round(annualizedEbitMinor / 365);
  const projectedNet90d = dailyNetEarnings * 90 - extraCreditLossMinor - Math.abs(fxLossMinor);
  const projectedNet12m = dailyNetEarnings * 365 - extraCreditLossMinor - Math.abs(fxLossMinor);

  const projEq90 = totalEquity + projectedNet90d;
  const projEq12m = totalEquity + projectedNet12m;
  const projDte90 =
    projEq90 > 0 ? Math.round((totalLiab / projEq90) * 10000) : totalLiab > 0 ? 99999 : null;
  const projDte12m =
    projEq12m > 0 ? Math.round((totalLiab / projEq12m) * 10000) : totalLiab > 0 ? 99999 : null;

  const maxDte = dataset.policy.max_debt_to_equity_bps;
  const solvencyStatus: SolvencyProjectionSummary['solvency_status'] =
    totalEquity <= 0 || projEq90 <= 0
      ? 'INSOLVENCY_RISK'
      : (debtToEquityBps !== null && debtToEquityBps > maxDte) ||
          (projDte90 !== null && projDte90 > maxDte)
        ? 'STRESSED'
        : debtToEquityBps !== null && debtToEquityBps > Math.round(maxDte * 0.75)
          ? 'WATCH'
          : 'HEALTHY';

  return {
    total_assets_minor: totalAssets,
    total_liabilities_minor: totalLiab,
    lease_liabilities_minor: glPos.leaseLiabilityMinor,
    total_equity_minor: totalEquity,
    debt_to_equity_bps: debtToEquityBps,
    debt_to_assets_bps: debtToAssetsBps,
    equity_ratio_bps: equityRatioBps,
    annualized_ebit_minor: annualizedEbitMinor,
    estimated_interest_minor: estimatedInterestMinor,
    interest_coverage_x100: interestCoverageX100,
    projected_net_earnings_90d_minor: projectedNet90d,
    projected_net_earnings_12m_minor: projectedNet12m,
    projected_equity_90d_minor: projEq90,
    projected_equity_12m_minor: projEq12m,
    projected_dte_90d_bps: projDte90,
    projected_dte_12m_bps: projDte12m,
    solvency_status: solvencyStatus,
    estimate_disclaimer: RISK_ESTIMATE_DISCLAIMER,
  };
}

function computeRevenueAndEarningsRisk(
  dataset: RiskDatasetPayload,
  shocks?: Partial<RiskStressShocks>
): RevenueAndEarningsRiskSummary {
  const revFactor = Math.max(0.05, (10000 - (shocks?.revenue_shock_bps || 0)) / 10000);
  const cogsFactor = Math.max(0.5, (10000 + (shocks?.cogs_shock_bps || 0)) / 10000);

  // Aggregate daily_sales by date across selected branch(es)
  const byDate = new Map<string, { rev: number; cogs: number; gp: number }>();
  for (const row of dataset.daily_sales) {
    const prev = byDate.get(row.business_date) || { rev: 0, cogs: 0, gp: 0 };
    const rev = Math.round(row.revenue_minor * revFactor);
    const cogs = Math.round(row.cogs_minor * revFactor * cogsFactor);
    const gp = rev - cogs;
    prev.rev += rev;
    prev.cogs += cogs;
    prev.gp += gp;
    byDate.set(row.business_date, prev);
  }

  const dailySeries = Array.from(byDate.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([, v]) => v);

  const revs = dailySeries.map((d) => d.rev);
  const gps = dailySeries.map((d) => d.gp);

  const revStats = meanAndSampleStdDev(revs);
  const gpStats = meanAndSampleStdDev(gps);

  const meanDailyRev = Math.round(revStats.mean);
  const revStddev = Math.round(revStats.stddev);
  const revCvBps = meanDailyRev > 0 ? Math.round((revStddev / meanDailyRev) * 10000) : 0;
  const annRevVolBps = Math.round(revCvBps * Math.sqrt(365));

  const expected30dRev = Math.round(revStats.mean * 30);
  const sigma30dRev = revStats.stddev * Math.sqrt(30);
  // Parametric 95% (z=1.6449) & 99% (z=2.3263) downside Revenue-at-Risk relative to expected 30d revenue
  const rar30_95 = Math.min(expected30dRev, Math.max(0, Math.round(1.6449 * sigma30dRev)));
  const rar30_99 = Math.min(expected30dRev, Math.max(rar30_95, Math.round(2.3263 * sigma30dRev)));

  const meanDailyGp = Math.round(gpStats.mean);
  const gpStddev = Math.round(gpStats.stddev);
  const gpCvBps =
    Math.abs(meanDailyGp) > 0 ? Math.round((gpStddev / Math.abs(meanDailyGp)) * 10000) : 0;
  const expected30dEarnings = Math.round(gpStats.mean * 30);
  const ear30_95 = Math.max(0, Math.round(1.6449 * gpStats.stddev * Math.sqrt(30)));

  return {
    sample_days: dailySeries.length,
    mean_daily_revenue_minor: meanDailyRev,
    revenue_stddev_minor: revStddev,
    revenue_cv_bps: revCvBps,
    annualized_rev_volatility_bps: annRevVolBps,
    expected_30d_revenue_minor: expected30dRev,
    revenue_at_risk_30d_95_minor: rar30_95,
    revenue_at_risk_30d_99_minor: rar30_99,
    mean_daily_gross_profit_minor: meanDailyGp,
    earnings_stddev_minor: gpStddev,
    earnings_cv_bps: gpCvBps,
    expected_30d_earnings_minor: expected30dEarnings,
    earnings_at_risk_30d_95_minor: ear30_95,
    estimate_disclaimer: RISK_ESTIMATE_DISCLAIMER,
  };
}

function computeSupplierConcentration(
  dataset: RiskDatasetPayload,
  fxMap: Map<string, { rate_micros: number; verified: boolean }>
): SupplierConcentrationSummary {
  const fnCurrency = (dataset.presentation_currency || 'KES').toUpperCase();
  const map = new Map<
    string,
    {
      supplier_id: string;
      supplier_name: string;
      spend_minor: number;
      open_ap_minor: number;
      open_po_minor: number;
      skus: Set<string>;
    }
  >();

  const ensure = (id: string, name: string) => {
    let row = map.get(id);
    if (!row) {
      row = {
        supplier_id: id,
        supplier_name: name || id,
        spend_minor: 0,
        open_ap_minor: 0,
        open_po_minor: 0,
        skus: new Set(),
      };
      map.set(id, row);
    }
    return row;
  };

  for (const bill of dataset.ap_bills) {
    if (bill.status === 'VOID') continue;
    const totalFn = Math.max(
      0,
      convertToFunctionalMinor(bill.total_minor, bill.currency, bill.fx_rate, fnCurrency, fxMap)
    );
    const balFn = Math.max(
      0,
      convertToFunctionalMinor(bill.balance_minor, bill.currency, bill.fx_rate, fnCurrency, fxMap)
    );
    const entry = ensure(bill.supplier_id, bill.supplier_name || bill.supplier_id);
    entry.spend_minor += totalFn;
    if (bill.status === 'OPEN' || bill.status === 'PARTIAL') {
      entry.open_ap_minor += balFn;
    }
  }

  for (const po of dataset.purchase_orders) {
    if (po.status === 'CANCELLED') continue;
    const entry = ensure(po.supplier_id, po.supplier_name || po.supplier_id);
    const unbilled = Math.max(0, po.total_minor - po.billed_value_minor);
    // Avoid double-counting billed POs if AP bills exist; add unbilled PO commitment
    entry.spend_minor += unbilled > 0 ? unbilled : dataset.ap_bills.length === 0 ? po.total_minor : 0;
    if (po.status !== 'CLOSED' && po.status !== 'RECEIVED') {
      entry.open_po_minor += unbilled;
    }
  }

  const skuSuppliers = new Map<string, Set<string>>();
  for (const snap of dataset.inventory_snapshots) {
    if (!snap.supplier_id) continue;
    const entry = ensure(snap.supplier_id, snap.supplier_name || snap.supplier_id);
    entry.skus.add(snap.sku_id);
    const set = skuSuppliers.get(snap.sku_id) || new Set<string>();
    set.add(snap.supplier_id);
    skuSuppliers.set(snap.sku_id, set);
  }

  let singleSourceSkuCount = 0;
  for (const set of skuSuppliers.values()) {
    if (set.size === 1) singleSourceSkuCount += 1;
  }

  const totalSpend = Array.from(map.values()).reduce((s, r) => s + r.spend_minor, 0);
  const rows: SupplierConcentrationRow[] = Array.from(map.values())
    .map((r) => ({
      supplier_id: r.supplier_id,
      supplier_name: r.supplier_name,
      spend_minor: r.spend_minor,
      share_bps: totalSpend > 0 ? Math.round((r.spend_minor / totalSpend) * 10000) : 0,
      open_ap_minor: r.open_ap_minor,
      open_po_minor: r.open_po_minor,
      sku_count: r.skus.size,
    }))
    .sort((a, b) => b.spend_minor - a.spend_minor);

  // HHI = sum(share_i^2) * 10000 where share_i in [0, 1]
  const hhiBps =
    totalSpend > 0
      ? clampInt(
          rows.reduce((sum, r) => {
            const p = r.spend_minor / totalSpend;
            return sum + p * p * 10000;
          }, 0),
          0,
          10000
        )
      : 0;

  const top1 = rows[0]?.share_bps || 0;
  const top3 = rows.slice(0, 3).reduce((s, r) => s + r.share_bps, 0);
  const top5 = rows.slice(0, 5).reduce((s, r) => s + r.share_bps, 0);

  const warnHhi = dataset.policy.supplier_hhi_warn_bps;
  const tier: SupplierConcentrationSummary['concentration_tier'] =
    hhiBps >= 5000 || top1 >= 6500
      ? 'CRITICAL'
      : hhiBps >= warnHhi || top1 >= 4500
        ? 'CONCENTRATED'
        : hhiBps >= 1500
          ? 'MODERATE'
          : 'DIVERSIFIED';

  return {
    supplier_count: rows.length,
    total_spend_minor: totalSpend,
    hhi_bps: hhiBps,
    top1_share_bps: top1,
    top3_share_bps: Math.min(10000, top3),
    top5_share_bps: Math.min(10000, top5),
    single_source_sku_count: singleSourceSkuCount,
    concentration_tier: tier,
    suppliers: rows.slice(0, 25),
    estimate_disclaimer: RISK_ESTIMATE_DISCLAIMER,
  };
}

function computeInventoryRisk(dataset: RiskDatasetPayload): InventoryRiskSummary {
  let totalStockValueMinor = 0;
  let stockoutSkuCount = 0;
  let stockoutExposureMinor = 0;
  let excessSkuCount = 0;
  let excessStockValueMinor = 0;
  let deadStockValueMinor = 0;
  let nearExpiryValueMinor = 0;
  let shrinkageLossMinor = 0;

  const items: InventoryRiskSkuItem[] = [];

  for (const s of dataset.inventory_snapshots) {
    const stockVal = Math.max(0, Math.round(s.stock_value_minor || 0));
    totalStockValueMinor += stockVal;

    const isStockoutRisk = (s.stockout_prob_bps ?? 0) >= 2500;
    const isExcessRisk = (s.excess_prob_bps ?? 0) >= 3000;
    const deadVal = Math.max(0, Math.round(s.dead_stock_value_minor || 0));
    const expVal = Math.max(0, Math.round(s.expiry_at_risk_value_minor || 0));
    const shrinkVal = Math.max(0, Math.round(s.shrinkage_loss_minor || 0));

    // Estimate 14-day demand cost exposure for stockout-prone SKUs
    const stockoutItemExposure = isStockoutRisk
      ? Math.round(Math.max(0, s.mean_daily_demand) * 14 * Math.max(0, s.unit_cost_minor) * ((s.stockout_prob_bps ?? 0) / 10000))
      : 0;
    const excessItemValue = isExcessRisk
      ? Math.round(stockVal * ((s.excess_prob_bps ?? 0) / 10000))
      : 0;

    if (isStockoutRisk) {
      stockoutSkuCount += 1;
      stockoutExposureMinor += stockoutItemExposure;
    }
    if (isExcessRisk) {
      excessSkuCount += 1;
      excessStockValueMinor += excessItemValue;
    }
    deadStockValueMinor += deadVal;
    nearExpiryValueMinor += expVal;
    shrinkageLossMinor += shrinkVal;

    const skuRiskValue = deadVal + expVal + shrinkVal + stockoutItemExposure;
    if (skuRiskValue > 0 || isStockoutRisk || isExcessRisk) {
      items.push({
        sku_id: s.sku_id,
        sku_name: s.sku_name,
        branch_id: s.branch_id,
        stock_value_minor: stockVal,
        stockout_prob_bps: s.stockout_prob_bps,
        excess_prob_bps: s.excess_prob_bps,
        dead_stock_value_minor: deadVal,
        expiry_at_risk_value_minor: expVal,
        shrinkage_loss_minor: shrinkVal,
        total_risk_value_minor: skuRiskValue,
      });
    }
  }

  items.sort((a, b) => b.total_risk_value_minor - a.total_risk_value_minor);

  return {
    sku_count: dataset.inventory_snapshots.length,
    total_stock_value_minor: totalStockValueMinor,
    stockout_risk_sku_count: stockoutSkuCount,
    stockout_exposure_value_minor: stockoutExposureMinor,
    excess_stock_sku_count: excessSkuCount,
    excess_stock_value_minor: excessStockValueMinor,
    dead_stock_value_minor: deadStockValueMinor,
    near_expiry_value_minor: nearExpiryValueMinor,
    annualized_shrinkage_loss_minor: shrinkageLossMinor * 4, // 90d window annualized
    total_inventory_value_at_risk_minor:
      deadStockValueMinor + nearExpiryValueMinor + shrinkageLossMinor,
    top_at_risk_skus: items.slice(0, 15),
    estimate_disclaimer: RISK_ESTIMATE_DISCLAIMER,
  };
}

function computeFxExposure(
  dataset: RiskDatasetPayload,
  fxMap: Map<string, { rate_micros: number; verified: boolean }>,
  fxShockBps: number
): FxExposureSummary {
  const fnCurrency = (dataset.presentation_currency || 'KES').toUpperCase();
  const byCurr = new Map<
    string,
    { cashMinor: number; arMinor: number; apMinor: number }
  >();

  const touch = (curr: string) => {
    const c = (curr || fnCurrency).toUpperCase();
    let row = byCurr.get(c);
    if (!row) {
      row = { cashMinor: 0, arMinor: 0, apMinor: 0 };
      byCurr.set(c, row);
    }
    return row;
  };

  for (const t of dataset.treasury_accounts) {
    touch(t.currency).cashMinor += Math.round(t.current_balance_minor || 0);
  }
  for (const inv of dataset.ar_invoices) {
    if ((inv.status === 'OPEN' || inv.status === 'PARTIAL') && inv.balance_minor > 0) {
      touch(inv.currency).arMinor += Math.round(inv.balance_minor || 0);
    }
  }
  for (const bill of dataset.ap_bills) {
    if ((bill.status === 'OPEN' || bill.status === 'PARTIAL') && bill.balance_minor > 0) {
      touch(bill.currency).apMinor += Math.round(bill.balance_minor || 0);
    }
  }

  const rows: FxCurrencyExposureRow[] = [];
  const unverified: string[] = [];
  let totalGrossFxMinor = 0;
  let totalNetFxMinor = 0;
  let totalShockImpactMinor = 0;

  for (const [curr, pos] of byCurr.entries()) {
    if (curr === fnCurrency) continue;
    const netOpen = pos.cashMinor + pos.arMinor - pos.apMinor;
    const reg = fxMap.get(curr);
    const rateMicros = reg?.rate_micros ?? 0;
    const verified = Boolean(reg?.verified && rateMicros > 0);
    if (!verified) unverified.push(curr);

    const fnEq = rateMicros > 0 ? Math.round((netOpen * rateMicros) / 1_000_000) : 0;
    // Depreciation of functional currency (KES weakens by fxShockBps) hurts net-short positions and helps net-long positions;
    // Appreciating functional currency hurts net-long; report adverse impact conservatively as -abs(fnEq) * shock
    const adverseImpact = -Math.round((Math.abs(fnEq) * fxShockBps) / 10000);

    totalGrossFxMinor +=
      rateMicros > 0
        ? Math.round(((Math.abs(pos.cashMinor) + Math.abs(pos.arMinor) + Math.abs(pos.apMinor)) * rateMicros) / 1_000_000)
        : 0;
    totalNetFxMinor += fnEq;
    totalShockImpactMinor += adverseImpact;

    rows.push({
      currency: curr,
      cash_minor: pos.cashMinor,
      ar_minor: pos.arMinor,
      ap_minor: pos.apMinor,
      net_open_position_minor: netOpen,
      rate_micros: rateMicros,
      rate_verified: verified,
      functional_equivalent_minor: fnEq,
      shock_impact_minor: adverseImpact,
    });
  }

  rows.sort((a, b) => Math.abs(b.functional_equivalent_minor) - Math.abs(a.functional_equivalent_minor));

  return {
    functional_currency: fnCurrency,
    shock_applied_bps: fxShockBps,
    currencies: rows,
    total_gross_fx_exposure_minor: totalGrossFxMinor,
    total_net_fx_exposure_minor: totalNetFxMinor,
    fx_shock_pnl_impact_minor: totalShockImpactMinor,
    unverified_rate_currencies: unverified,
    estimate_disclaimer: RISK_ESTIMATE_DISCLAIMER,
  };
}

function computeHistoricalAndSimulatedVarCvar(
  dataset: RiskDatasetPayload,
  revEarn: RevenueAndEarningsRiskSummary,
  ecl: CreditRiskEclSummary,
  fxExposure: FxExposureSummary,
  shocks?: Partial<RiskStressShocks>
): VarCvarSummary {
  const trials = clampInt(dataset.policy.simulation_trials, 100, 5000);
  const seed = dataset.seed ?? 20260401;
  const varConfBps = dataset.policy.var_confidence_bps;
  const cvarConfBps = dataset.policy.cvar_confidence_bps;

  // Build 1-day historical P&L / cash flow series from daily_cash & daily_sales
  const histByDate = new Map<string, number>();
  for (const row of dataset.daily_sales) {
    histByDate.set(row.business_date, (histByDate.get(row.business_date) || 0) + row.gross_profit_minor);
  }
  if (histByDate.size === 0) {
    for (const row of dataset.daily_cash) {
      histByDate.set(
        row.business_date,
        (histByDate.get(row.business_date) || 0) + row.net_cash_flow_minor
      );
    }
  }
  const histSeries = Array.from(histByDate.values());

  // Compute loss = max(0, -pnl) or shortfall relative to 0
  const computeQuantileVarCvar = (
    lossesAscendingDescSafe: number[],
    confBps: number
  ): { varMinor: number; cvarMinor: number } => {
    if (lossesAscendingDescSafe.length === 0) return { varMinor: 0, cvarMinor: 0 };
    const sorted = [...lossesAscendingDescSafe].sort((a, b) => a - b); // ascending losses
    const alpha = clampInt(confBps, 5000, 9990) / 10000;
    const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor(alpha * (sorted.length - 1))));
    const varVal = Math.max(0, Math.round(sorted[idx]));
    const tail = sorted.slice(idx);
    const cvarVal =
      tail.length > 0
        ? Math.max(varVal, Math.round(tail.reduce((s, v) => s + v, 0) / tail.length))
        : varVal;
    return { varMinor: varVal, cvarMinor: cvarVal };
  };

  const histLosses1d = histSeries.map((pnl) => Math.max(0, -pnl));
  const hist95 = computeQuantileVarCvar(histLosses1d, 9500);

  // Monte Carlo simulation (1-day & 30-day P&L losses)
  const { mean: meanDailyPnl, stddev: stdDailyPnlBase } =
    histSeries.length > 0
      ? meanAndSampleStdDev(histSeries)
      : { mean: revEarn.mean_daily_gross_profit_minor, stddev: revEarn.earnings_stddev_minor };

  const revFactor = Math.max(0.05, (10000 - (shocks?.revenue_shock_bps || 0)) / 10000);
  const cogsSurgeDrag = Math.round(
    (revEarn.mean_daily_revenue_minor * 0.6 * (shocks?.cogs_shock_bps || 0)) / 10000
  );
  const stressedMeanDailyPnl = meanDailyPnl * revFactor - cogsSurgeDrag;
  const stdDailyPnl = Math.max(stdDailyPnlBase, Math.abs(stressedMeanDailyPnl) * 0.25, 100);

  const rand = createSeededPrng(seed);
  const sim1dLosses: number[] = [];
  const sim30dPnls: number[] = [];
  const sim30dLosses: number[] = [];

  // Credit tail shock & FX tail shock factor per 30d path
  const eclTailScale = Math.round(ecl.total_el_minor * 0.35);
  const fxVolScale = Math.round(Math.abs(fxExposure.total_net_fx_exposure_minor) * 0.08);

  for (let t = 0; t < trials; t++) {
    const z1 = sampleStandardNormal(rand);
    const pnl1d = Math.round(stressedMeanDailyPnl + z1 * stdDailyPnl);
    sim1dLosses.push(Math.max(0, -pnl1d));

    const z30 = sampleStandardNormal(rand);
    // Rare credit/FX tail jump with ~8% probability
    const uTail = rand();
    const creditJump = uTail < 0.08 ? Math.round(eclTailScale * (0.5 + rand())) : 0;
    const fxShockNoise = Math.round(sampleStandardNormal(rand) * fxVolScale);
    const pnl30d = Math.round(
      stressedMeanDailyPnl * 30 + z30 * stdDailyPnl * Math.sqrt(30) - creditJump + fxShockNoise
    );
    sim30dPnls.push(pnl30d);
    // Loss defined conservatively relative to 0 (capital erosion) + shortfall below 0
    sim30dLosses.push(Math.max(0, -pnl30d));
  }

  const sim1dStats = computeQuantileVarCvar(sim1dLosses, varConfBps);
  const sim30_95 = computeQuantileVarCvar(sim30dLosses, 9500);
  const sim30_99 = computeQuantileVarCvar(sim30dLosses, 9900);
  const sim30_confVar = computeQuantileVarCvar(sim30dLosses, varConfBps);
  const sim30_confCvar = computeQuantileVarCvar(sim30dLosses, cvarConfBps);

  const sortedPnls = [...sim30dPnls].sort((a, b) => a - b);
  const minPnl = sortedPnls[0] ?? 0;
  const maxPnl = sortedPnls[sortedPnls.length - 1] ?? 0;
  const expectedPnl30d =
    sim30dPnls.length > 0
      ? Math.round(sim30dPnls.reduce((s, v) => s + v, 0) / sim30dPnls.length)
      : 0;

  // Build 10-bin histogram for P&L visualization
  const binCount = 10;
  const span = Math.max(100, maxPnl - minPnl);
  const step = Math.ceil(span / binCount);
  const varThresholdPnl = -sim30_confVar.varMinor;
  const histogram: VarDistributionBin[] = [];
  for (let b = 0; b < binCount; b++) {
    const bMin = minPnl + b * step;
    const bMax = b === binCount - 1 ? maxPnl : minPnl + (b + 1) * step - 1;
    const count = sim30dPnls.filter((v) => v >= bMin && v <= bMax).length;
    histogram.push({
      label: `${Math.round(bMin / 100)}`,
      min_minor: bMin,
      max_minor: bMax,
      count,
      is_tail: bMax <= varThresholdPnl,
    });
  }

  return {
    method: 'HISTORICAL_AND_MONTE_CARLO',
    trials,
    seed,
    var_confidence_bps: varConfBps,
    cvar_confidence_bps: cvarConfBps,
    historical_sample_days: histSeries.length,
    hist_1d_var_95_minor: hist95.varMinor,
    hist_1d_cvar_95_minor: hist95.cvarMinor,
    sim_1d_var_minor: sim1dStats.varMinor,
    sim_1d_cvar_minor: Math.max(sim1dStats.varMinor, sim1dStats.cvarMinor),
    sim_30d_var_95_minor: sim30_95.varMinor,
    sim_30d_cvar_95_minor: Math.max(sim30_95.varMinor, sim30_95.cvarMinor),
    sim_30d_var_99_minor: sim30_99.varMinor,
    sim_30d_cvar_99_minor: Math.max(sim30_99.varMinor, sim30_99.cvarMinor),
    sim_30d_var_configured_minor: sim30_confVar.varMinor,
    sim_30d_cvar_configured_minor: Math.max(
      sim30_confVar.varMinor,
      sim30_confCvar.cvarMinor
    ),
    expected_30d_pnl_minor: expectedPnl30d,
    worst_simulated_30d_pnl_minor: minPnl,
    best_simulated_30d_pnl_minor: maxPnl,
    histogram_30d_pnl: histogram,
    estimate_disclaimer: RISK_ESTIMATE_DISCLAIMER,
  };
}

export function runRiskStressTest(
  dataset: RiskDatasetPayload,
  baseline: RiskEngineResult,
  shocks: RiskStressShocks
): StressScenarioComparison {
  const fxMap = buildFxRateLookup(dataset);
  const stressedEcl = computeCreditRiskEcl(
    dataset,
    fxMap,
    shocks.ar_pd_shock_bps,
    shocks.ar_lgd_shock_bps
  );
  const stressedFx = computeFxExposure(dataset, fxMap, shocks.fx_shock_bps);
  const stressedRevEarn = computeRevenueAndEarningsRisk(dataset, shocks);

  const glPos = summarizeGlPosition(dataset, stressedEcl, fxMap);
  const elDelta = Math.max(0, stressedEcl.total_el_minor - baseline.ecl.total_el_minor);
  const supplierDisruptionRevLoss = Math.round(
    (stressedRevEarn.expected_30d_revenue_minor *
      (baseline.supplier_concentration.top1_share_bps / 10000) *
      (shocks.supplier_disruption_bps / 10000))
  );

  const stressedLiquidity = computeLiquidityAndCar(dataset, glPos, shocks);
  const stressedSolvency = computeSolvencyProjections(
    dataset,
    glPos,
    stressedRevEarn,
    elDelta + supplierDisruptionRevLoss,
    stressedFx.fx_shock_pnl_impact_minor
  );
  const stressedVar = computeHistoricalAndSimulatedVarCvar(
    dataset,
    stressedRevEarn,
    stressedEcl,
    stressedFx,
    shocks
  );

  const stressedEarnings30d =
    stressedRevEarn.expected_30d_earnings_minor -
    elDelta -
    Math.abs(stressedFx.fx_shock_pnl_impact_minor) -
    Math.round(supplierDisruptionRevLoss * 0.3);

  const stressedCashDelta =
    -elDelta -
    Math.abs(stressedFx.fx_shock_pnl_impact_minor) -
    Math.round((stressedLiquidity.avg_daily_outflow_minor * 30 * shocks.outflow_surge_bps) / 10000);
  const stressedCashMinor = baseline.liquidity.cash_and_equivalents_minor + stressedCashDelta;

  const stressedRevenue30d = Math.max(
    0,
    stressedRevEarn.expected_30d_revenue_minor - supplierDisruptionRevLoss
  );

  const survivalDays =
    stressedLiquidity.avg_daily_outflow_minor > 0
      ? Math.max(
          0,
          Math.round((Math.max(0, stressedCashMinor) / stressedLiquidity.avg_daily_outflow_minor) * 10) / 10
        )
      : null;

  const severity: StressScenarioComparison['stress_severity'] =
    stressedCashMinor < 0 || stressedSolvency.solvency_status === 'INSOLVENCY_RISK'
      ? 'SEVERE'
      : (survivalDays !== null && survivalDays < 14) || stressedSolvency.solvency_status === 'STRESSED'
        ? 'HIGH'
        : elDelta > 0 || stressedEarnings30d < baseline.revenue_earnings.expected_30d_earnings_minor * 0.7
          ? 'MODERATE'
          : 'LOW';

  return {
    shocks,
    baseline: {
      total_el_minor: baseline.ecl.total_el_minor,
      expected_30d_revenue_minor: baseline.revenue_earnings.expected_30d_revenue_minor,
      expected_30d_earnings_minor: baseline.revenue_earnings.expected_30d_earnings_minor,
      cash_and_equivalents_minor: baseline.liquidity.cash_and_equivalents_minor,
      cash_at_risk_30d_95_minor: baseline.liquidity.cash_at_risk_30d_95_minor,
      current_ratio_bps: baseline.liquidity.current_ratio_bps,
      debt_to_equity_bps: baseline.solvency.debt_to_equity_bps,
      projected_equity_90d_minor: baseline.solvency.projected_equity_90d_minor,
      var_30d_95_minor: baseline.var_cvar.sim_30d_var_95_minor,
      cvar_30d_95_minor: baseline.var_cvar.sim_30d_cvar_95_minor,
    },
    stressed: {
      total_el_minor: stressedEcl.total_el_minor,
      expected_30d_revenue_minor: stressedRevenue30d,
      expected_30d_earnings_minor: stressedEarnings30d,
      cash_and_equivalents_minor: stressedCashMinor,
      cash_at_risk_30d_95_minor: stressedLiquidity.cash_at_risk_30d_95_minor,
      current_ratio_bps: stressedLiquidity.current_ratio_bps,
      debt_to_equity_bps: stressedSolvency.debt_to_equity_bps,
      projected_equity_90d_minor: stressedSolvency.projected_equity_90d_minor,
      var_30d_95_minor: stressedVar.sim_30d_var_95_minor,
      cvar_30d_95_minor: stressedVar.sim_30d_cvar_95_minor,
      fx_shock_pnl_impact_minor: stressedFx.fx_shock_pnl_impact_minor,
      supplier_disruption_revenue_loss_minor: supplierDisruptionRevLoss,
    },
    deltas: {
      el_increase_minor: elDelta,
      revenue_delta_minor: stressedRevenue30d - baseline.revenue_earnings.expected_30d_revenue_minor,
      earnings_delta_minor: stressedEarnings30d - baseline.revenue_earnings.expected_30d_earnings_minor,
      cash_delta_minor: stressedCashMinor - baseline.liquidity.cash_and_equivalents_minor,
      equity_delta_minor:
        stressedSolvency.projected_equity_90d_minor - baseline.solvency.projected_equity_90d_minor,
      var_increase_minor: Math.max(
        0,
        stressedVar.sim_30d_var_95_minor - baseline.var_cvar.sim_30d_var_95_minor
      ),
      cvar_increase_minor: Math.max(
        0,
        stressedVar.sim_30d_cvar_95_minor - baseline.var_cvar.sim_30d_cvar_95_minor
      ),
    },
    survival_days_under_stress: survivalDays,
    stress_severity: severity,
    estimate_disclaimer: RISK_ESTIMATE_DISCLAIMER,
  };
}

export function computeRiskEngine(
  dataset: RiskDatasetPayload,
  overrideShocks?: Partial<RiskStressShocks>
): RiskEngineResult {
  const fxMap = buildFxRateLookup(dataset);
  const ecl = computeCreditRiskEcl(dataset, fxMap, 0, 0);
  const glPos = summarizeGlPosition(dataset, ecl, fxMap);
  const revenueEarnings = computeRevenueAndEarningsRisk(dataset);
  const liquidity = computeLiquidityAndCar(dataset, glPos);
  const solvency = computeSolvencyProjections(dataset, glPos, revenueEarnings);
  const supplierConcentration = computeSupplierConcentration(dataset, fxMap);
  const inventoryRisk = computeInventoryRisk(dataset);
  const fxExposure = computeFxExposure(dataset, fxMap, dataset.policy.default_shocks.fx_shock_bps);
  const varCvar = computeHistoricalAndSimulatedVarCvar(
    dataset,
    revenueEarnings,
    ecl,
    fxExposure
  );

  const baseline: RiskEngineResult = {
    business_id: dataset.business_id,
    branch_id: dataset.branch_id,
    as_of_date: dataset.as_of_date,
    horizon_days: dataset.horizon_days,
    presentation_currency: dataset.presentation_currency || 'KES',
    estimate_disclaimer: RISK_ESTIMATE_DISCLAIMER,
    policy: dataset.policy,
    ecl,
    liquidity,
    solvency,
    revenue_earnings: revenueEarnings,
    supplier_concentration: supplierConcentration,
    inventory_risk: inventoryRisk,
    fx_exposure: fxExposure,
    var_cvar: varCvar,
    stress_test: {
      shocks: dataset.policy.default_shocks,
      baseline: {
        total_el_minor: ecl.total_el_minor,
        expected_30d_revenue_minor: revenueEarnings.expected_30d_revenue_minor,
        expected_30d_earnings_minor: revenueEarnings.expected_30d_earnings_minor,
        cash_and_equivalents_minor: liquidity.cash_and_equivalents_minor,
        cash_at_risk_30d_95_minor: liquidity.cash_at_risk_30d_95_minor,
        current_ratio_bps: liquidity.current_ratio_bps,
        debt_to_equity_bps: solvency.debt_to_equity_bps,
        projected_equity_90d_minor: solvency.projected_equity_90d_minor,
        var_30d_95_minor: varCvar.sim_30d_var_95_minor,
        cvar_30d_95_minor: varCvar.sim_30d_cvar_95_minor,
      },
      stressed: {
        total_el_minor: ecl.total_el_minor,
        expected_30d_revenue_minor: revenueEarnings.expected_30d_revenue_minor,
        expected_30d_earnings_minor: revenueEarnings.expected_30d_earnings_minor,
        cash_and_equivalents_minor: liquidity.cash_and_equivalents_minor,
        cash_at_risk_30d_95_minor: liquidity.cash_at_risk_30d_95_minor,
        current_ratio_bps: liquidity.current_ratio_bps,
        debt_to_equity_bps: solvency.debt_to_equity_bps,
        projected_equity_90d_minor: solvency.projected_equity_90d_minor,
        var_30d_95_minor: varCvar.sim_30d_var_95_minor,
        cvar_30d_95_minor: varCvar.sim_30d_cvar_95_minor,
        fx_shock_pnl_impact_minor: 0,
        supplier_disruption_revenue_loss_minor: 0,
      },
      deltas: {
        el_increase_minor: 0,
        revenue_delta_minor: 0,
        earnings_delta_minor: 0,
        cash_delta_minor: 0,
        equity_delta_minor: 0,
        var_increase_minor: 0,
        cvar_increase_minor: 0,
      },
      survival_days_under_stress: liquidity.operating_cash_buffer_days,
      stress_severity: 'LOW',
      estimate_disclaimer: RISK_ESTIMATE_DISCLAIMER,
    },
    computed_at: new Date().toISOString(),
  };

  const shocks: RiskStressShocks = {
    ...dataset.policy.default_shocks,
    ...(overrideShocks || {}),
  };
  baseline.stress_test = runRiskStressTest(dataset, baseline, shocks);
  return baseline;
}

/**
 * Builds a balanced internal-management ECL allowance adjustment journal through src/shared/erpAccounting.ts.
 */
export function buildEclAllowanceAdjustmentJournal(opts: {
  id: string;
  business_id: string;
  legal_entity_id?: string;
  branch_id?: string;
  entry_date: string;
  delta_minor: number;
  expense_account_code?: string;
  allowance_account_code?: string;
  created_by?: string;
}): JournalEntryRecord {
  const absDeltaKes = Math.round((Math.abs(opts.delta_minor) / 100) * 100) / 100;
  if (absDeltaKes <= 0) {
    throw new Error('ECL allowance adjustment delta must be non-zero.');
  }
  const expCode = opts.expense_account_code || '5250';
  const allowCode = opts.allowance_account_code || '1150';
  const isIncrease = opts.delta_minor > 0;

  return buildBalancedJournalEntry({
    id: opts.id,
    business_id: opts.business_id,
    legal_entity_id: opts.legal_entity_id,
    branch_id: opts.branch_id,
    entry_date: opts.entry_date,
    source_type: 'PROVISION',
    source_id: `ecl_mgmt_${opts.entry_date}`,
    memo: `Internal management ECL estimate adjustment (${isIncrease ? 'increase' : 'release'})`,
    created_by: opts.created_by,
    lines: isIncrease
      ? [
          {
            account_code: expCode,
            debit_kes: absDeltaKes,
            credit_kes: 0,
            line_memo: 'Internal management ECL provision expense (EL = PD × LGD × EAD)',
          },
          {
            account_code: allowCode,
            debit_kes: 0,
            credit_kes: absDeltaKes,
            line_memo: 'Allowance for Expected Credit Loss (Contra-AR)',
          },
        ]
      : [
          {
            account_code: allowCode,
            debit_kes: absDeltaKes,
            credit_kes: 0,
            line_memo: 'Internal management ECL allowance release',
          },
          {
            account_code: expCode,
            debit_kes: 0,
            credit_kes: absDeltaKes,
            line_memo: 'Internal management ECL provision reversal',
          },
        ],
  });
}
