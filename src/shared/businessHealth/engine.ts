import type {
  BusinessHealthAssessment,
  CommentarySeverity,
  HealthDatasetPayload,
  HealthGlBalanceRow,
  HealthIndicatorEvaluation,
  HealthJournalRefRow,
  HealthPillarEvaluation,
  HealthPillarKey,
  HealthRuleKey,
  HealthRuleRecord,
  HealthVerificationStatus,
  ManagementCommentaryItem,
  ResolvedHealthPolicyBundle,
  TransactionEvidenceLink,
} from './types.ts';

export const HEALTH_RULE_UNITS: Record<HealthRuleKey, HealthRuleRecord['unit']> = {
  WEIGHT_LIQUIDITY_BPS: 'bps',
  WEIGHT_PROFITABILITY_BPS: 'bps',
  WEIGHT_SOLVENCY_BPS: 'bps',
  WEIGHT_EFFICIENCY_BPS: 'bps',
  WEIGHT_INVENTORY_HEALTH_BPS: 'bps',
  WEIGHT_CUSTOMER_RETENTION_BPS: 'bps',
  WEIGHT_COMPLIANCE_BPS: 'bps',
  WEIGHT_CONTINUITY_BPS: 'bps',
  TARGET_CURRENT_RATIO_BPS: 'bps',
  TARGET_QUICK_RATIO_BPS: 'bps',
  TARGET_CASH_BUFFER_DAYS: 'days',
  TARGET_GROSS_MARGIN_BPS: 'bps',
  TARGET_NET_MARGIN_BPS: 'bps',
  TARGET_MAX_DEBT_TO_EQUITY_BPS: 'bps',
  TARGET_MIN_EQUITY_RATIO_BPS: 'bps',
  TARGET_MAX_CCC_DAYS: 'days',
  TARGET_ASSET_TURNOVER_X100: 'x100',
  TARGET_INVENTORY_TURNOVER_X100: 'x100',
  TARGET_REPEAT_CUSTOMER_BPS: 'bps',
  TARGET_MAX_SYNC_AGE_HOURS: 'hours',
};

export const FALLBACK_HEALTH_RULE_VALUES: Record<HealthRuleKey, number> = {
  WEIGHT_LIQUIDITY_BPS: 1500,
  WEIGHT_PROFITABILITY_BPS: 1500,
  WEIGHT_SOLVENCY_BPS: 1200,
  WEIGHT_EFFICIENCY_BPS: 1200,
  WEIGHT_INVENTORY_HEALTH_BPS: 1200,
  WEIGHT_CUSTOMER_RETENTION_BPS: 1200,
  WEIGHT_COMPLIANCE_BPS: 1200,
  WEIGHT_CONTINUITY_BPS: 1000,
  TARGET_CURRENT_RATIO_BPS: 15000,
  TARGET_QUICK_RATIO_BPS: 10000,
  TARGET_CASH_BUFFER_DAYS: 30,
  TARGET_GROSS_MARGIN_BPS: 2500,
  TARGET_NET_MARGIN_BPS: 1000,
  TARGET_MAX_DEBT_TO_EQUITY_BPS: 20000,
  TARGET_MIN_EQUITY_RATIO_BPS: 3500,
  TARGET_MAX_CCC_DAYS: 45,
  TARGET_ASSET_TURNOVER_X100: 120,
  TARGET_INVENTORY_TURNOVER_X100: 600,
  TARGET_REPEAT_CUSTOMER_BPS: 3500,
  TARGET_MAX_SYNC_AGE_HOURS: 48,
};

export const PILLAR_WEIGHT_RULE_MAP: Record<HealthPillarKey, HealthRuleKey> = {
  LIQUIDITY: 'WEIGHT_LIQUIDITY_BPS',
  PROFITABILITY: 'WEIGHT_PROFITABILITY_BPS',
  SOLVENCY: 'WEIGHT_SOLVENCY_BPS',
  EFFICIENCY: 'WEIGHT_EFFICIENCY_BPS',
  INVENTORY_HEALTH: 'WEIGHT_INVENTORY_HEALTH_BPS',
  CUSTOMER_RETENTION: 'WEIGHT_CUSTOMER_RETENTION_BPS',
  COMPLIANCE: 'WEIGHT_COMPLIANCE_BPS',
  CONTINUITY: 'WEIGHT_CONTINUITY_BPS',
};

export const PILLAR_META: Record<HealthPillarKey, { label: string; description: string }> = {
  LIQUIDITY: {
    label: 'Liquidity',
    description: 'Short-term cash coverage and ability to meet obligations falling due.',
  },
  PROFITABILITY: {
    label: 'Profitability',
    description: 'Gross and net earnings generated per unit of sales revenue.',
  },
  SOLVENCY: {
    label: 'Solvency',
    description: 'Long-term capital cushion and leverage balance relative to equity.',
  },
  EFFICIENCY: {
    label: 'Efficiency',
    description: 'Working capital speed (Cash Conversion Cycle) and asset productivity.',
  },
  INVENTORY_HEALTH: {
    label: 'Inventory Health',
    description: 'Reorder adequacy, stock turnover velocity, and dead/expiring stock exposure.',
  },
  CUSTOMER_RETENTION: {
    label: 'Customer Retention',
    description: 'Repeat purchase momentum, active recency, and credit collection discipline.',
  },
  COMPLIANCE: {
    label: 'Compliance',
    description: 'Regulatory licence readiness, KRA eTIMS transmission health, and tax profile completeness.',
  },
  CONTINUITY: {
    label: 'Continuity',
    description: 'POS device sync freshness, shift close cash discipline, period close & staff coverage.',
  },
};

export function fmtMinorCurrency(minor: number, currency = 'KES'): string {
  const major = Math.round(Number(minor || 0)) / 100;
  return `${currency} ${major.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function fmtBpsPct(bps: number): string {
  return `${(bps / 100).toFixed(2)}%`;
}

export function fmtBpsRatio(bps: number): string {
  return `${(bps / 10000).toFixed(2)}x`;
}

export function fmtX100(valX100: number): string {
  return `${(valX100 / 100).toFixed(2)}x`;
}

function clampBps(val: number): number {
  if (!Number.isFinite(val)) return 0;
  return Math.max(0, Math.min(10000, Math.round(val)));
}

function scoreHigherIsBetter(actual: number, target: number): number {
  if (target <= 0) return actual > 0 ? 10000 : 0;
  if (actual <= 0) return 0;
  return clampBps((actual / target) * 10000);
}

function scoreLowerIsBetter(actual: number, maxHealthy: number): number {
  if (actual <= 0) return 10000;
  if (maxHealthy <= 0) return 0;
  if (actual <= maxHealthy) {
    // At 0 -> 10000 bps; at maxHealthy -> 7000 bps (passing threshold)
    const ratio = actual / maxHealthy;
    return clampBps(10000 - ratio * 3000);
  }
  // Above maxHealthy -> scales down toward 0 at 2.5x maxHealthy
  const excessRatio = (actual - maxHealthy) / Math.max(1, maxHealthy * 1.5);
  return clampBps(7000 * (1 - excessRatio));
}

function pillarStatusFromScore(
  scoreBps: number | null
): HealthPillarEvaluation['status'] {
  if (scoreBps === null) return 'MISSING_DATA';
  if (scoreBps >= 8000) return 'STRONG';
  if (scoreBps >= 6000) return 'MODERATE';
  if (scoreBps >= 4000) return 'ATTENTION';
  return 'CRITICAL';
}

function gradeFromScore(
  scoreBps: number | null,
  completenessBps: number
): BusinessHealthAssessment['overall_grade'] {
  if (scoreBps === null || completenessBps === 0) return 'INCOMPLETE';
  if (scoreBps >= 8000) return 'A';
  if (scoreBps >= 6500) return 'B';
  if (scoreBps >= 5000) return 'C';
  return 'D';
}

export function resolveHealthPolicyBundle(
  rules: HealthRuleRecord[],
  opts: { branch_id: string; as_of_date: string }
): ResolvedHealthPolicyBundle {
  const keys = Object.keys(HEALTH_RULE_UNITS) as HealthRuleKey[];
  const values = { ...FALLBACK_HEALTH_RULE_VALUES };
  const sources = {} as Record<HealthRuleKey, HealthRuleRecord | null>;
  const unverified: HealthRuleKey[] = [];

  for (const key of keys) {
    sources[key] = null;
    const candidates = rules
      .filter(
        (r) =>
          r.rule_key === key &&
          r.active === 1 &&
          (r.branch_id === opts.branch_id || r.branch_id === '*') &&
          r.effective_from <= opts.as_of_date &&
          (!r.effective_to || r.effective_to >= opts.as_of_date)
      )
      .sort((a, b) => {
        const aSpec = a.branch_id === opts.branch_id ? 1 : 0;
        const bSpec = b.branch_id === opts.branch_id ? 1 : 0;
        if (aSpec !== bSpec) return bSpec - aSpec;
        if (a.effective_from !== b.effective_from) {
          return b.effective_from.localeCompare(a.effective_from);
        }
        return b.updated_at.localeCompare(a.updated_at);
      });

    const chosen = candidates[0] || null;
    if (chosen) {
      sources[key] = chosen;
      values[key] = Math.max(0, Math.round(chosen.value_int));
      if (chosen.verification_status !== 'VERIFIED') {
        unverified.push(key);
      }
    } else {
      unverified.push(key);
    }
  }

  const totalWeight = (Object.values(PILLAR_WEIGHT_RULE_MAP) as HealthRuleKey[]).reduce(
    (sum, k) => sum + values[k],
    0
  );

  return {
    as_of_date: opts.as_of_date,
    branch_id: opts.branch_id,
    values,
    sources,
    total_pillar_weight_bps: totalWeight,
    unverified_rule_keys: unverified,
    all_rules_verified: unverified.length === 0,
  };
}

function ruleVerifStatus(
  bundle: ResolvedHealthPolicyBundle,
  ruleKey: HealthRuleKey | null
): HealthVerificationStatus {
  if (!ruleKey) return 'VERIFIED';
  const src = bundle.sources[ruleKey];
  return src?.verification_status === 'VERIFIED' ? 'VERIFIED' : 'NEEDS_VERIFICATION';
}

function sumGlCumulative(
  balances: HealthGlBalanceRow[],
  predicate: (row: HealthGlBalanceRow) => boolean
): number {
  let total = 0;
  for (const row of balances) {
    if (predicate(row)) {
      total += Math.round(Number(row.cumulative_net_minor || 0));
    }
  }
  return total;
}

function sumGlPeriodActivity(
  balances: HealthGlBalanceRow[],
  predicate: (row: HealthGlBalanceRow) => boolean,
  normalSide: 'CREDIT' | 'DEBIT'
): number {
  let total = 0;
  for (const row of balances) {
    if (!predicate(row)) continue;
    const dr = Math.round(Number(row.period_debit_minor || 0));
    const cr = Math.round(Number(row.period_credit_minor || 0));
    total += normalSide === 'CREDIT' ? cr - dr : dr - cr;
  }
  return total;
}

function journalRefsForAccounts(
  journals: HealthJournalRefRow[],
  prefixes: string[],
  limit = 4
): string[] {
  const matched: string[] = [];
  for (const j of journals) {
    if (
      j.account_codes.some((code) => prefixes.some((p) => code.startsWith(p)))
    ) {
      matched.push(j.id);
      if (matched.length >= limit) break;
    }
  }
  return matched;
}

function buildGlLinks(
  dataset: HealthDatasetPayload,
  label: string,
  accountCodes: string[],
  cumulative: boolean,
  journals: HealthJournalRefRow[]
): TransactionEvidenceLink[] {
  const links: TransactionEvidenceLink[] = [
    {
      label,
      link_type: 'gl_drilldown',
      account_codes: accountCodes,
      from_period_ym: dataset.period_ym,
      to_period_ym: dataset.period_ym,
      cumulative,
    },
  ];
  const jIds = journalRefsForAccounts(
    journals,
    accountCodes.map((c) => c.slice(0, 2)),
    3
  );
  if (jIds.length > 0) {
    links.push({
      label: `Recent Journals (${jIds.length})`,
      link_type: 'journal',
      journal_ids: jIds,
    });
  }
  return links;
}

function evaluateIndicatorGroup(
  pillar: HealthPillarKey,
  configuredWeightBps: number,
  weightRuleKey: HealthRuleKey,
  bundle: ResolvedHealthPolicyBundle,
  indicators: HealthIndicatorEvaluation[],
  pillarExtraMissing: string[] = []
): HealthPillarEvaluation {
  const missingSet = new Set<string>(pillarExtraMissing);
  let availableIndicatorWeight = 0;
  let totalIndicatorWeight = 0;
  let weightedSum = 0;

  for (const ind of indicators) {
    totalIndicatorWeight += ind.weight_within_pillar_bps;
    for (const m of ind.missing_data) missingSet.add(m);
    if (ind.score_bps !== null) {
      availableIndicatorWeight += ind.weight_within_pillar_bps;
      weightedSum += ind.score_bps * ind.weight_within_pillar_bps;
    }
  }

  const scoreBps =
    availableIndicatorWeight > 0
      ? clampBps(Math.round(weightedSum / availableIndicatorWeight))
      : null;

  const completenessBps =
    totalIndicatorWeight > 0
      ? clampBps(Math.round((availableIndicatorWeight / totalIndicatorWeight) * 10000))
      : 0;

  return {
    pillar,
    label: PILLAR_META[pillar].label,
    description: PILLAR_META[pillar].description,
    configured_weight_bps: configuredWeightBps,
    effective_weight_bps: scoreBps !== null ? configuredWeightBps : 0,
    weight_rule_key: weightRuleKey,
    weight_verification_status: ruleVerifStatus(bundle, weightRuleKey),
    score_bps: scoreBps,
    status: pillarStatusFromScore(scoreBps),
    data_completeness_bps: completenessBps,
    missing_data: Array.from(missingSet),
    indicators,
  };
}

function hoursBetweenIso(fromIso: string, toIso: string): number | null {
  const t1 = Date.parse(fromIso);
  const t2 = Date.parse(toIso);
  if (!Number.isFinite(t1) || !Number.isFinite(t2)) return null;
  return Math.max(0, (t2 - t1) / 3_600_000);
}

function daysBetweenDates(fromDate: string, toDate: string): number | null {
  const t1 = Date.parse(fromDate.slice(0, 10));
  const t2 = Date.parse(toDate.slice(0, 10));
  if (!Number.isFinite(t1) || !Number.isFinite(t2)) return null;
  return Math.round((t2 - t1) / 86_400_000);
}

export function computeBusinessHealthAssessment(
  dataset: HealthDatasetPayload,
  rules: HealthRuleRecord[]
): BusinessHealthAssessment {
  const bundle = resolveHealthPolicyBundle(rules, {
    branch_id: dataset.branch_id,
    as_of_date: dataset.as_of_date,
  });

  const ccy = dataset.currency || 'KES';
  const periodDays = Math.max(1, Math.round(dataset.period_days || 30));
  const annualizationFactor = 365 / periodDays;
  const gl = dataset.gl_balances;
  const hasGlRows = gl.length > 0;

  // Core GL Aggregates (integer minor units)
  const cashMinor = sumGlCumulative(
    gl,
    (r) => r.account_type === 'ASSET' && /^10/.test(r.account_code)
  );
  const arMinor = sumGlCumulative(
    gl,
    (r) => r.account_type === 'ASSET' && /^11/.test(r.account_code)
  );
  const invGlMinor = sumGlCumulative(
    gl,
    (r) => r.account_type === 'ASSET' && /^13/.test(r.account_code)
  );
  const otherCurrentAssetMinor = sumGlCumulative(
    gl,
    (r) => r.account_type === 'ASSET' && /^1[24]/.test(r.account_code)
  );
  const currentAssetsMinor = cashMinor + arMinor + invGlMinor + otherCurrentAssetMinor;
  const nonCurrentAssetsMinor = sumGlCumulative(
    gl,
    (r) => r.account_type === 'ASSET' && /^1[5-9]/.test(r.account_code)
  );
  const totalAssetsMinor = sumGlCumulative(gl, (r) => r.account_type === 'ASSET');

  const apMinor = sumGlCumulative(
    gl,
    (r) => r.account_type === 'LIABILITY' && /^20/.test(r.account_code)
  );
  const currentLiabilitiesMinor = sumGlCumulative(
    gl,
    (r) => r.account_type === 'LIABILITY' && /^2[0-4]/.test(r.account_code)
  );
  const totalLiabilitiesMinor = sumGlCumulative(
    gl,
    (r) => r.account_type === 'LIABILITY'
  );
  const equityPostedMinor = sumGlCumulative(
    gl,
    (r) => r.account_type === 'EQUITY'
  );
  // Cumulative unclosed net earnings = cum revenue - cum expenses
  const cumRevenueMinor = sumGlCumulative(gl, (r) => r.account_type === 'REVENUE');
  const cumExpenseMinor = sumGlCumulative(gl, (r) => r.account_type === 'EXPENSE');
  const totalEquityMinor = equityPostedMinor + (cumRevenueMinor - cumExpenseMinor);

  const glPeriodRevenueMinor = sumGlPeriodActivity(
    gl,
    (r) => r.account_type === 'REVENUE' && /^40/.test(r.account_code),
    'CREDIT'
  );
  const glPeriodOtherIncMinor = sumGlPeriodActivity(
    gl,
    (r) => r.account_type === 'REVENUE' && !/^40/.test(r.account_code),
    'CREDIT'
  );
  const glPeriodCogsMinor = sumGlPeriodActivity(
    gl,
    (r) => r.account_type === 'EXPENSE' && /^5[01]/.test(r.account_code),
    'DEBIT'
  );
  const glPeriodOpexMinor = sumGlPeriodActivity(
    gl,
    (r) => r.account_type === 'EXPENSE' && !/^5[01]/.test(r.account_code),
    'DEBIT'
  );

  // Fallback to operational daily_sku_branch_summary if GL revenue hasn't posted yet
  const salesRevMinor =
    glPeriodRevenueMinor !== 0
      ? glPeriodRevenueMinor
      : Math.round(dataset.period_sales_revenue_minor || 0);
  const totalRevMinor = salesRevMinor + glPeriodOtherIncMinor;
  const cogsMinor =
    glPeriodCogsMinor !== 0
      ? glPeriodCogsMinor
      : Math.round(dataset.period_sales_cogs_minor || 0);
  const opexMinor = glPeriodOpexMinor;
  const grossProfitMinor = salesRevMinor - cogsMinor;
  const netProfitMinor = totalRevMinor - cogsMinor - opexMinor;

  // -------------------------------------------------------------------------
  // 1. LIQUIDITY
  // -------------------------------------------------------------------------
  const currentRatioMissing: string[] = [];
  if (!hasGlRows) currentRatioMissing.push('No General Ledger balances found for liquidity accounts (10xx–24xx).');
  else if (currentAssetsMinor === 0 && currentLiabilitiesMinor === 0) {
    currentRatioMissing.push('Both Current Assets (10xx–14xx) and Current Liabilities (20xx–24xx) are zero.');
  }

  let currentRatioBps: number | null = null;
  let currentRatioScore: number | null = null;
  if (currentRatioMissing.length === 0) {
    if (currentLiabilitiesMinor <= 0) {
      currentRatioBps = currentAssetsMinor > 0 ? 30000 : 10000;
      currentRatioScore = currentAssetsMinor > 0 ? 10000 : 5000;
    } else {
      currentRatioBps = Math.round((currentAssetsMinor / currentLiabilitiesMinor) * 10000);
      currentRatioScore = scoreHigherIsBetter(
        currentRatioBps,
        bundle.values.TARGET_CURRENT_RATIO_BPS
      );
    }
  }

  const quickAssetsMinor = cashMinor + arMinor;
  let quickRatioBps: number | null = null;
  let quickRatioScore: number | null = null;
  const quickMissing: string[] = [...currentRatioMissing];
  if (quickMissing.length === 0) {
    if (currentLiabilitiesMinor <= 0) {
      quickRatioBps = quickAssetsMinor > 0 ? 25000 : 10000;
      quickRatioScore = quickAssetsMinor > 0 ? 10000 : 5000;
    } else {
      quickRatioBps = Math.round((quickAssetsMinor / currentLiabilitiesMinor) * 10000);
      quickRatioScore = scoreHigherIsBetter(
        quickRatioBps,
        bundle.values.TARGET_QUICK_RATIO_BPS
      );
    }
  }

  const periodOutflowMinor = Math.max(0, cogsMinor + opexMinor);
  const dailyOutflowMinor = periodOutflowMinor > 0 ? periodOutflowMinor / periodDays : 0;
  const cashBufferMissing: string[] = [];
  if (!hasGlRows) cashBufferMissing.push('No cash/bank GL postings (10xx) available for cash buffer.');
  if (periodOutflowMinor <= 0) cashBufferMissing.push('No period COGS or OPEX postings found to estimate daily cash burn.');
  let cashBufferDays: number | null = null;
  let cashBufferScore: number | null = null;
  if (cashBufferMissing.length === 0 && dailyOutflowMinor > 0) {
    cashBufferDays = Math.max(0, Math.round(cashMinor / dailyOutflowMinor));
    cashBufferScore = scoreHigherIsBetter(
      cashBufferDays,
      bundle.values.TARGET_CASH_BUFFER_DAYS
    );
  }

  const liquidityPillar = evaluateIndicatorGroup(
    'LIQUIDITY',
    bundle.values.WEIGHT_LIQUIDITY_BPS,
    'WEIGHT_LIQUIDITY_BPS',
    bundle,
    [
      {
        indicator_key: 'current_ratio',
        pillar: 'LIQUIDITY',
        label: 'Current Ratio',
        formula: 'Current Assets (10xx–14xx) / Current Liabilities (20xx–24xx)',
        weight_within_pillar_bps: 4000,
        score_bps: currentRatioScore,
        raw_metric_value: currentRatioBps,
        raw_metric_display:
          currentRatioBps !== null ? fmtBpsRatio(currentRatioBps) : 'Missing Data',
        target_display: `>= ${fmtBpsRatio(bundle.values.TARGET_CURRENT_RATIO_BPS)}`,
        rule_key: 'TARGET_CURRENT_RATIO_BPS',
        verification_status: ruleVerifStatus(bundle, 'TARGET_CURRENT_RATIO_BPS'),
        operands: [
          {
            label: 'Current Assets (10xx–14xx)',
            value_text: fmtMinorCurrency(currentAssetsMinor, ccy),
            raw_value: currentAssetsMinor,
          },
          {
            label: 'Current Liabilities (20xx–24xx)',
            value_text: fmtMinorCurrency(currentLiabilitiesMinor, ccy),
            raw_value: currentLiabilitiesMinor,
          },
        ],
        missing_data: currentRatioMissing,
        tx_links: buildGlLinks(
          dataset,
          'Drill into Current Assets & Liabilities',
          ['1010', '1020', '1030', '1040', '1100', '1300', '2010', '2110'],
          true,
          dataset.recent_journals
        ),
      },
      {
        indicator_key: 'quick_ratio',
        pillar: 'LIQUIDITY',
        label: 'Quick Ratio (Acid-Test)',
        formula: '(Cash & Bank 10xx + Receivables 11xx) / Current Liabilities (20xx–24xx)',
        weight_within_pillar_bps: 3500,
        score_bps: quickRatioScore,
        raw_metric_value: quickRatioBps,
        raw_metric_display:
          quickRatioBps !== null ? fmtBpsRatio(quickRatioBps) : 'Missing Data',
        target_display: `>= ${fmtBpsRatio(bundle.values.TARGET_QUICK_RATIO_BPS)}`,
        rule_key: 'TARGET_QUICK_RATIO_BPS',
        verification_status: ruleVerifStatus(bundle, 'TARGET_QUICK_RATIO_BPS'),
        operands: [
          {
            label: 'Cash & Bank (10xx)',
            value_text: fmtMinorCurrency(cashMinor, ccy),
            raw_value: cashMinor,
          },
          {
            label: 'Receivables (11xx)',
            value_text: fmtMinorCurrency(arMinor, ccy),
            raw_value: arMinor,
          },
          {
            label: 'Current Liabilities (20xx–24xx)',
            value_text: fmtMinorCurrency(currentLiabilitiesMinor, ccy),
            raw_value: currentLiabilitiesMinor,
          },
        ],
        missing_data: quickMissing,
        tx_links: buildGlLinks(
          dataset,
          'Drill into Cash & Receivables',
          ['1010', '1020', '1030', '1040', '1100', '2010'],
          true,
          dataset.recent_journals
        ),
      },
      {
        indicator_key: 'cash_buffer_days',
        pillar: 'LIQUIDITY',
        label: 'Cash Operating Buffer',
        formula: 'Liquid Cash (10xx) / ((Period COGS + Period OPEX) / Period Days)',
        weight_within_pillar_bps: 2500,
        score_bps: cashBufferScore,
        raw_metric_value: cashBufferDays,
        raw_metric_display: cashBufferDays !== null ? `${cashBufferDays} days` : 'Missing Data',
        target_display: `>= ${bundle.values.TARGET_CASH_BUFFER_DAYS} days`,
        rule_key: 'TARGET_CASH_BUFFER_DAYS',
        verification_status: ruleVerifStatus(bundle, 'TARGET_CASH_BUFFER_DAYS'),
        operands: [
          {
            label: 'Liquid Cash (10xx)',
            value_text: fmtMinorCurrency(cashMinor, ccy),
            raw_value: cashMinor,
          },
          {
            label: 'Daily Operating Outflow',
            value_text: fmtMinorCurrency(Math.round(dailyOutflowMinor), ccy),
            raw_value: Math.round(dailyOutflowMinor),
          },
        ],
        missing_data: cashBufferMissing,
        tx_links: buildGlLinks(
          dataset,
          'Inspect Cash & Operating Outflows',
          ['1010', '1020', '1030', '5010', '5200'],
          false,
          dataset.recent_journals
        ),
      },
    ]
  );

  // -------------------------------------------------------------------------
  // 2. PROFITABILITY
  // -------------------------------------------------------------------------
  const revMissing: string[] = [];
  if (salesRevMinor <= 0) {
    revMissing.push('No revenue posted in GL (40xx) or daily sales summary for the selected period.');
  }

  let grossMarginBps: number | null = null;
  let grossMarginScore: number | null = null;
  if (revMissing.length === 0) {
    grossMarginBps = Math.round((grossProfitMinor / salesRevMinor) * 10000);
    grossMarginScore = scoreHigherIsBetter(
      grossMarginBps,
      bundle.values.TARGET_GROSS_MARGIN_BPS
    );
  }

  const netMissing: string[] = [];
  if (totalRevMinor <= 0) {
    netMissing.push('No total revenue recorded to calculate net profit margin.');
  } else if (opexMinor === 0 && !hasGlRows) {
    netMissing.push('Operating expenses (52xx) not posted in GL yet; Net Margin cannot be verified.');
  }

  let netMarginBps: number | null = null;
  let netMarginScore: number | null = null;
  if (netMissing.length === 0 && totalRevMinor > 0) {
    netMarginBps = Math.round((netProfitMinor / totalRevMinor) * 10000);
    netMarginScore = scoreHigherIsBetter(netMarginBps, bundle.values.TARGET_NET_MARGIN_BPS);
  }

  const profitabilityPillar = evaluateIndicatorGroup(
    'PROFITABILITY',
    bundle.values.WEIGHT_PROFITABILITY_BPS,
    'WEIGHT_PROFITABILITY_BPS',
    bundle,
    [
      {
        indicator_key: 'gross_margin',
        pillar: 'PROFITABILITY',
        label: 'Gross Profit Margin',
        formula: '(Sales Revenue 40xx - COGS 50xx–51xx) / Sales Revenue 40xx',
        weight_within_pillar_bps: 5000,
        score_bps: grossMarginScore,
        raw_metric_value: grossMarginBps,
        raw_metric_display:
          grossMarginBps !== null ? fmtBpsPct(grossMarginBps) : 'Missing Data',
        target_display: `>= ${fmtBpsPct(bundle.values.TARGET_GROSS_MARGIN_BPS)}`,
        rule_key: 'TARGET_GROSS_MARGIN_BPS',
        verification_status: ruleVerifStatus(bundle, 'TARGET_GROSS_MARGIN_BPS'),
        operands: [
          {
            label: 'Period Sales Revenue',
            value_text: fmtMinorCurrency(salesRevMinor, ccy),
            raw_value: salesRevMinor,
          },
          {
            label: 'Period COGS',
            value_text: fmtMinorCurrency(cogsMinor, ccy),
            raw_value: cogsMinor,
          },
          {
            label: 'Gross Profit',
            value_text: fmtMinorCurrency(grossProfitMinor, ccy),
            raw_value: grossProfitMinor,
          },
        ],
        missing_data: revMissing,
        tx_links: buildGlLinks(
          dataset,
          'Drill into Revenue & COGS Journals',
          ['4010', '4020', '5010', '5110'],
          false,
          dataset.recent_journals
        ),
      },
      {
        indicator_key: 'net_margin',
        pillar: 'PROFITABILITY',
        label: 'Net Operating Margin',
        formula: '(Total Revenue - COGS - Operating Expenses 52xx) / Total Revenue',
        weight_within_pillar_bps: 5000,
        score_bps: netMarginScore,
        raw_metric_value: netMarginBps,
        raw_metric_display:
          netMarginBps !== null ? fmtBpsPct(netMarginBps) : 'Missing Data',
        target_display: `>= ${fmtBpsPct(bundle.values.TARGET_NET_MARGIN_BPS)}`,
        rule_key: 'TARGET_NET_MARGIN_BPS',
        verification_status: ruleVerifStatus(bundle, 'TARGET_NET_MARGIN_BPS'),
        operands: [
          {
            label: 'Total Revenue',
            value_text: fmtMinorCurrency(totalRevMinor, ccy),
            raw_value: totalRevMinor,
          },
          {
            label: 'Operating Expenses (52xx)',
            value_text: fmtMinorCurrency(opexMinor, ccy),
            raw_value: opexMinor,
          },
          {
            label: 'Net Profit',
            value_text: fmtMinorCurrency(netProfitMinor, ccy),
            raw_value: netProfitMinor,
          },
        ],
        missing_data: netMissing,
        tx_links: buildGlLinks(
          dataset,
          'Drill into Revenue & OPEX Journals',
          ['4010', '4100', '5010', '5200', '5210'],
          false,
          dataset.recent_journals
        ),
      },
    ]
  );

  // -------------------------------------------------------------------------
  // 3. SOLVENCY
  // -------------------------------------------------------------------------
  const solvencyMissing: string[] = [];
  if (!hasGlRows || totalAssetsMinor === 0) {
    solvencyMissing.push('No Balance Sheet asset/liability/equity postings found in General Ledger.');
  }

  let debtToEquityBps: number | null = null;
  let dteScore: number | null = null;
  const dteMissing = [...solvencyMissing];
  if (dteMissing.length === 0) {
    if (totalEquityMinor <= 0) {
      if (totalLiabilitiesMinor > 0) {
        debtToEquityBps = 99900;
        dteScore = 0;
      } else {
        dteMissing.push('Both Total Equity and Total Liabilities are zero or unposted.');
      }
    } else {
      debtToEquityBps = Math.round((totalLiabilitiesMinor / totalEquityMinor) * 10000);
      dteScore = scoreLowerIsBetter(
        debtToEquityBps,
        bundle.values.TARGET_MAX_DEBT_TO_EQUITY_BPS
      );
    }
  }

  let equityRatioBps: number | null = null;
  let equityRatioScore: number | null = null;
  if (solvencyMissing.length === 0 && totalAssetsMinor > 0) {
    equityRatioBps = Math.round((totalEquityMinor / totalAssetsMinor) * 10000);
    equityRatioScore = scoreHigherIsBetter(
      equityRatioBps,
      bundle.values.TARGET_MIN_EQUITY_RATIO_BPS
    );
  }

  const solvencyPillar = evaluateIndicatorGroup(
    'SOLVENCY',
    bundle.values.WEIGHT_SOLVENCY_BPS,
    'WEIGHT_SOLVENCY_BPS',
    bundle,
    [
      {
        indicator_key: 'debt_to_equity',
        pillar: 'SOLVENCY',
        label: 'Debt-to-Equity Ratio',
        formula: 'Total Liabilities (20xx–29xx) / Total Equity (30xx–39xx + Retained Earnings)',
        weight_within_pillar_bps: 5500,
        score_bps: dteScore,
        raw_metric_value: debtToEquityBps,
        raw_metric_display:
          debtToEquityBps !== null ? fmtBpsRatio(debtToEquityBps) : 'Missing Data',
        target_display: `<= ${fmtBpsRatio(bundle.values.TARGET_MAX_DEBT_TO_EQUITY_BPS)}`,
        rule_key: 'TARGET_MAX_DEBT_TO_EQUITY_BPS',
        verification_status: ruleVerifStatus(bundle, 'TARGET_MAX_DEBT_TO_EQUITY_BPS'),
        operands: [
          {
            label: 'Total Liabilities (20xx–29xx)',
            value_text: fmtMinorCurrency(totalLiabilitiesMinor, ccy),
            raw_value: totalLiabilitiesMinor,
          },
          {
            label: 'Total Equity (30xx + Earnings)',
            value_text: fmtMinorCurrency(totalEquityMinor, ccy),
            raw_value: totalEquityMinor,
          },
        ],
        missing_data: dteMissing,
        tx_links: buildGlLinks(
          dataset,
          'Drill into Liabilities & Equity',
          ['2010', '2400', '2500', '3010', '3020'],
          true,
          dataset.recent_journals
        ),
      },
      {
        indicator_key: 'equity_ratio',
        pillar: 'SOLVENCY',
        label: 'Equity Cushion Ratio',
        formula: 'Total Equity / Total Assets (10xx–19xx)',
        weight_within_pillar_bps: 4500,
        score_bps: equityRatioScore,
        raw_metric_value: equityRatioBps,
        raw_metric_display:
          equityRatioBps !== null ? fmtBpsPct(equityRatioBps) : 'Missing Data',
        target_display: `>= ${fmtBpsPct(bundle.values.TARGET_MIN_EQUITY_RATIO_BPS)}`,
        rule_key: 'TARGET_MIN_EQUITY_RATIO_BPS',
        verification_status: ruleVerifStatus(bundle, 'TARGET_MIN_EQUITY_RATIO_BPS'),
        operands: [
          {
            label: 'Total Equity',
            value_text: fmtMinorCurrency(totalEquityMinor, ccy),
            raw_value: totalEquityMinor,
          },
          {
            label: 'Total Assets',
            value_text: fmtMinorCurrency(totalAssetsMinor, ccy),
            raw_value: totalAssetsMinor,
          },
          {
            label: 'Non-Current Assets (15xx–19xx)',
            value_text: fmtMinorCurrency(nonCurrentAssetsMinor, ccy),
            raw_value: nonCurrentAssetsMinor,
          },
        ],
        missing_data: solvencyMissing,
        tx_links: buildGlLinks(
          dataset,
          'Drill into Equity & Fixed Assets',
          ['1500', '1510', '3010', '3020'],
          true,
          dataset.recent_journals
        ),
      },
    ]
  );

  // -------------------------------------------------------------------------
  // 4. EFFICIENCY
  // -------------------------------------------------------------------------
  const cccMissing: string[] = [];
  if (salesRevMinor <= 0) cccMissing.push('Period Sales Revenue missing for DSO calculation.');
  if (cogsMinor <= 0) cccMissing.push('Period COGS missing for DIO and DPO calculation.');
  if (!hasGlRows) cccMissing.push('Working capital GL balances (11xx AR, 13xx Inventory, 20xx AP) missing.');

  const inventoryValueFallbackMinor = dataset.inventory_skus.reduce(
    (sum, sku) => sum + Math.round(Math.max(0, sku.qty) * Math.max(0, sku.cost_price_minor)),
    0
  );
  const workingInvMinor = invGlMinor > 0 ? invGlMinor : inventoryValueFallbackMinor;

  let cccDays: number | null = null;
  let cccScore: number | null = null;
  let dioDays = 0;
  let dsoDays = 0;
  let dpoDays = 0;
  if (cccMissing.length === 0) {
    dioDays = Math.round((workingInvMinor / cogsMinor) * periodDays);
    dsoDays = Math.round((arMinor / salesRevMinor) * periodDays);
    dpoDays = Math.round((apMinor / cogsMinor) * periodDays);
    cccDays = dioDays + dsoDays - dpoDays;
    cccScore = scoreLowerIsBetter(Math.max(0, cccDays), bundle.values.TARGET_MAX_CCC_DAYS);
  }

  const assetTurnMissing: string[] = [];
  if (totalAssetsMinor <= 0) assetTurnMissing.push('Total Assets (10xx–19xx) zero or missing.');
  if (totalRevMinor <= 0) assetTurnMissing.push('Period Revenue zero or missing for Asset Turnover.');
  let assetTurnoverX100: number | null = null;
  let assetTurnoverScore: number | null = null;
  if (assetTurnMissing.length === 0) {
    const annualizedRevMinor = totalRevMinor * annualizationFactor;
    assetTurnoverX100 = Math.round((annualizedRevMinor / totalAssetsMinor) * 100);
    assetTurnoverScore = scoreHigherIsBetter(
      assetTurnoverX100,
      bundle.values.TARGET_ASSET_TURNOVER_X100
    );
  }

  const efficiencyPillar = evaluateIndicatorGroup(
    'EFFICIENCY',
    bundle.values.WEIGHT_EFFICIENCY_BPS,
    'WEIGHT_EFFICIENCY_BPS',
    bundle,
    [
      {
        indicator_key: 'cash_conversion_cycle',
        pillar: 'EFFICIENCY',
        label: 'Cash Conversion Cycle (CCC)',
        formula: 'DIO (Inv/COGS * d) + DSO (AR/Rev * d) - DPO (AP/COGS * d)',
        weight_within_pillar_bps: 5500,
        score_bps: cccScore,
        raw_metric_value: cccDays,
        raw_metric_display: cccDays !== null ? `${cccDays} days` : 'Missing Data',
        target_display: `<= ${bundle.values.TARGET_MAX_CCC_DAYS} days`,
        rule_key: 'TARGET_MAX_CCC_DAYS',
        verification_status: ruleVerifStatus(bundle, 'TARGET_MAX_CCC_DAYS'),
        operands: [
          { label: 'DIO (Days Inventory)', value_text: `${dioDays} d`, raw_value: dioDays },
          { label: 'DSO (Days Sales Outstanding)', value_text: `${dsoDays} d`, raw_value: dsoDays },
          { label: 'DPO (Days Payable)', value_text: `${dpoDays} d`, raw_value: dpoDays },
        ],
        missing_data: cccMissing,
        tx_links: buildGlLinks(
          dataset,
          'Drill into AR, Inventory & AP',
          ['1100', '1300', '2010', '4010', '5010'],
          true,
          dataset.recent_journals
        ),
      },
      {
        indicator_key: 'asset_turnover',
        pillar: 'EFFICIENCY',
        label: 'Annualized Asset Turnover',
        formula: '(Period Revenue * (365 / Period Days)) / Total Assets',
        weight_within_pillar_bps: 4500,
        score_bps: assetTurnoverScore,
        raw_metric_value: assetTurnoverX100,
        raw_metric_display:
          assetTurnoverX100 !== null ? fmtX100(assetTurnoverX100) : 'Missing Data',
        target_display: `>= ${fmtX100(bundle.values.TARGET_ASSET_TURNOVER_X100)}`,
        rule_key: 'TARGET_ASSET_TURNOVER_X100',
        verification_status: ruleVerifStatus(bundle, 'TARGET_ASSET_TURNOVER_X100'),
        operands: [
          {
            label: 'Annualized Revenue',
            value_text: fmtMinorCurrency(Math.round(totalRevMinor * annualizationFactor), ccy),
            raw_value: Math.round(totalRevMinor * annualizationFactor),
          },
          {
            label: 'Total Assets',
            value_text: fmtMinorCurrency(totalAssetsMinor, ccy),
            raw_value: totalAssetsMinor,
          },
        ],
        missing_data: assetTurnMissing,
        tx_links: buildGlLinks(
          dataset,
          'Drill into Revenue & Assets',
          ['1010', '1300', '1500', '4010'],
          true,
          dataset.recent_journals
        ),
      },
    ]
  );

  // -------------------------------------------------------------------------
  // 5. INVENTORY HEALTH
  // -------------------------------------------------------------------------
  const skus = dataset.inventory_skus;
  const invSci = dataset.inventory_science;
  const skuCount = skus.length;
  const healthySkus = skus.filter(
    (s) => s.qty > 0 && s.qty >= Math.max(0, s.reorder_level)
  ).length;
  const outOfStockSkus = skus.filter((s) => s.qty <= 0).length;

  const adequacyMissing: string[] = [];
  if (skuCount === 0) {
    adequacyMissing.push('No active SKUs or stock levels recorded in vendor_skus / vendor_stock_levels.');
  }
  const adequacyBps =
    skuCount > 0 ? Math.round((healthySkus / skuCount) * 10000) : null;

  const invTurnMissing: string[] = [];
  if (workingInvMinor <= 0) invTurnMissing.push('Inventory stock value (GL 13xx or SKU cost valuation) is zero.');
  if (cogsMinor <= 0) invTurnMissing.push('Period COGS missing for Inventory Turnover.');

  let invTurnoverX100: number | null = null;
  let invTurnoverScore: number | null = null;
  if (invTurnMissing.length === 0) {
    const annCogsMinor = cogsMinor * annualizationFactor;
    invTurnoverX100 = Math.round((annCogsMinor / workingInvMinor) * 100);
    invTurnoverScore = scoreHigherIsBetter(
      invTurnoverX100,
      bundle.values.TARGET_INVENTORY_TURNOVER_X100
    );
  } else if (invSci.length > 0) {
    const validTurns = invSci
      .map((r) => r.turnover_ratio_x100)
      .filter((v): v is number => v !== null && Number.isFinite(v));
    if (validTurns.length > 0) {
      invTurnoverX100 = Math.round(
        validTurns.reduce((a, b) => a + b, 0) / validTurns.length
      );
      invTurnoverScore = scoreHigherIsBetter(
        invTurnoverX100,
        bundle.values.TARGET_INVENTORY_TURNOVER_X100
      );
      invTurnMissing.length = 0;
    }
  }

  const invExposureMissing: string[] = [];
  let invCleanRatioBps: number | null = null;
  let deadStockMinor = 0;
  let expiryRiskMinor = 0;
  if (invSci.length === 0 || workingInvMinor <= 0) {
    invExposureMissing.push(
      'Inventory Science dead-stock & expiry snapshots have not been computed yet.'
    );
  } else {
    deadStockMinor = invSci.reduce((s, r) => s + Math.max(0, r.dead_stock_value_minor), 0);
    expiryRiskMinor = invSci.reduce(
      (s, r) => s + Math.max(0, r.expiry_at_risk_value_minor),
      0
    );
    const atRiskMinor = Math.min(workingInvMinor, deadStockMinor + expiryRiskMinor);
    invCleanRatioBps = clampBps(
      Math.round(((workingInvMinor - atRiskMinor) / workingInvMinor) * 10000)
    );
  }

  const inventoryPillar = evaluateIndicatorGroup(
    'INVENTORY_HEALTH',
    bundle.values.WEIGHT_INVENTORY_HEALTH_BPS,
    'WEIGHT_INVENTORY_HEALTH_BPS',
    bundle,
    [
      {
        indicator_key: 'in_stock_adequacy',
        pillar: 'INVENTORY_HEALTH',
        label: 'In-Stock & Reorder Adequacy',
        formula: 'SKUs Above Reorder Level / Total Active SKUs',
        weight_within_pillar_bps: 4000,
        score_bps: adequacyBps,
        raw_metric_value: adequacyBps,
        raw_metric_display:
          adequacyBps !== null ? fmtBpsPct(adequacyBps) : 'Missing Data',
        target_display: '>= 90.00% SKUs healthy',
        rule_key: null,
        verification_status: 'VERIFIED',
        operands: [
          { label: 'Healthy SKUs', value_text: `${healthySkus}`, raw_value: healthySkus },
          { label: 'Out-of-Stock SKUs', value_text: `${outOfStockSkus}`, raw_value: outOfStockSkus },
          { label: 'Total Active SKUs', value_text: `${skuCount}`, raw_value: skuCount },
        ],
        missing_data: adequacyMissing,
        tx_links: [
          {
            label: `Inspect Stock Levels (${skuCount} SKUs)`,
            link_type: 'inventory',
            source_ids: skus.slice(0, 8).map((s) => s.sku_id),
          },
        ],
      },
      {
        indicator_key: 'inventory_turnover',
        pillar: 'INVENTORY_HEALTH',
        label: 'Annualized Inventory Turnover',
        formula: '(Period COGS * (365 / Period Days)) / Inventory Carrying Value',
        weight_within_pillar_bps: 3500,
        score_bps: invTurnoverScore,
        raw_metric_value: invTurnoverX100,
        raw_metric_display:
          invTurnoverX100 !== null ? fmtX100(invTurnoverX100) : 'Missing Data',
        target_display: `>= ${fmtX100(bundle.values.TARGET_INVENTORY_TURNOVER_X100)}`,
        rule_key: 'TARGET_INVENTORY_TURNOVER_X100',
        verification_status: ruleVerifStatus(bundle, 'TARGET_INVENTORY_TURNOVER_X100'),
        operands: [
          {
            label: 'Working Inventory Value',
            value_text: fmtMinorCurrency(workingInvMinor, ccy),
            raw_value: workingInvMinor,
          },
          {
            label: 'Period COGS',
            value_text: fmtMinorCurrency(cogsMinor, ccy),
            raw_value: cogsMinor,
          },
        ],
        missing_data: invTurnMissing,
        tx_links: buildGlLinks(
          dataset,
          'Drill into Inventory & COGS Ledger',
          ['1300', '5010', '5110'],
          true,
          dataset.recent_journals
        ),
      },
      {
        indicator_key: 'clean_stock_share',
        pillar: 'INVENTORY_HEALTH',
        label: 'Non-Dead / Non-Expiring Stock Share',
        formula: '1 - ((Dead Stock Value + Expiry Risk Value) / Total Inventory Value)',
        weight_within_pillar_bps: 2500,
        score_bps: invCleanRatioBps,
        raw_metric_value: invCleanRatioBps,
        raw_metric_display:
          invCleanRatioBps !== null ? fmtBpsPct(invCleanRatioBps) : 'Missing Data',
        target_display: '>= 90.00% clean stock',
        rule_key: null,
        verification_status: 'VERIFIED',
        operands: [
          {
            label: 'Dead Stock Value',
            value_text: fmtMinorCurrency(deadStockMinor, ccy),
            raw_value: deadStockMinor,
          },
          {
            label: 'Expiry-at-Risk Value',
            value_text: fmtMinorCurrency(expiryRiskMinor, ccy),
            raw_value: expiryRiskMinor,
          },
        ],
        missing_data: invExposureMissing,
        tx_links: [
          {
            label: `Inventory Science Items (${invSci.length})`,
            link_type: 'inventory',
            source_ids: invSci.slice(0, 8).map((s) => s.sku_id),
          },
        ],
      },
    ]
  );

  // -------------------------------------------------------------------------
  // 6. CUSTOMER RETENTION
  // -------------------------------------------------------------------------
  const customers = dataset.customer_snapshots;
  const custCount = customers.length;
  const repeatCustomers = customers.filter((c) => c.order_count >= 2).length;
  const recentActiveCustomers = customers.filter((c) => {
    const d = daysBetweenDates(c.last_purchase_date, dataset.as_of_date);
    return d !== null && d <= 60;
  }).length;

  const custMissing: string[] = [];
  if (custCount === 0) {
    custMissing.push('No customer retention snapshots available yet (customer_analytics_snapshots empty).');
  }

  let repeatRateBps: number | null = null;
  let repeatScore: number | null = null;
  let recencyBps: number | null = null;
  if (custCount > 0) {
    repeatRateBps = Math.round((repeatCustomers / custCount) * 10000);
    repeatScore = scoreHigherIsBetter(
      repeatRateBps,
      bundle.values.TARGET_REPEAT_CUSTOMER_BPS
    );
    recencyBps = Math.round((recentActiveCustomers / custCount) * 10000);
  }

  const openArInvoices = dataset.ar_invoices.filter(
    (inv) => inv.balance_minor > 0 && inv.status !== 'PAID' && inv.status !== 'VOID'
  );
  const totalOpenArMinor = openArInvoices.reduce((s, i) => s + i.balance_minor, 0);
  const overdueArMinor = openArInvoices
    .filter((i) => i.due_date < dataset.as_of_date)
    .reduce((s, i) => s + i.balance_minor, 0);

  const arMissing: string[] = [];
  let arOnTimeBps: number | null = null;
  if (openArInvoices.length === 0 || totalOpenArMinor <= 0) {
    arMissing.push('No open credit customer invoices (ar_invoices) in scope.');
  } else {
    arOnTimeBps = clampBps(
      Math.round(((totalOpenArMinor - overdueArMinor) / totalOpenArMinor) * 10000)
    );
  }

  const retentionPillar = evaluateIndicatorGroup(
    'CUSTOMER_RETENTION',
    bundle.values.WEIGHT_CUSTOMER_RETENTION_BPS,
    'WEIGHT_CUSTOMER_RETENTION_BPS',
    bundle,
    [
      {
        indicator_key: 'repeat_customer_rate',
        pillar: 'CUSTOMER_RETENTION',
        label: 'Repeat Customer Share',
        formula: 'Customers with >= 2 Orders / Total Tracked Customers',
        weight_within_pillar_bps: 4500,
        score_bps: repeatScore,
        raw_metric_value: repeatRateBps,
        raw_metric_display:
          repeatRateBps !== null ? fmtBpsPct(repeatRateBps) : 'Missing Data',
        target_display: `>= ${fmtBpsPct(bundle.values.TARGET_REPEAT_CUSTOMER_BPS)}`,
        rule_key: 'TARGET_REPEAT_CUSTOMER_BPS',
        verification_status: ruleVerifStatus(bundle, 'TARGET_REPEAT_CUSTOMER_BPS'),
        operands: [
          {
            label: 'Repeat Customers (>=2 orders)',
            value_text: `${repeatCustomers}`,
            raw_value: repeatCustomers,
          },
          {
            label: 'Tracked Customers',
            value_text: `${custCount}`,
            raw_value: custCount,
          },
        ],
        missing_data: custMissing,
        tx_links: [
          {
            label: `Tracked Customers (${custCount})`,
            link_type: 'ar_invoices',
            source_ids: customers.slice(0, 6).map((c) => c.customer_key),
          },
        ],
      },
      {
        indicator_key: 'active_recency_rate',
        pillar: 'CUSTOMER_RETENTION',
        label: '60-Day Customer Recency',
        formula: 'Customers Purchasing Within 60 Days / Total Tracked Customers',
        weight_within_pillar_bps: 3000,
        score_bps: recencyBps,
        raw_metric_value: recencyBps,
        raw_metric_display: recencyBps !== null ? fmtBpsPct(recencyBps) : 'Missing Data',
        target_display: '>= 60.00% active within 60d',
        rule_key: null,
        verification_status: 'VERIFIED',
        operands: [
          {
            label: 'Active Within 60d',
            value_text: `${recentActiveCustomers}`,
            raw_value: recentActiveCustomers,
          },
          {
            label: 'Tracked Customers',
            value_text: `${custCount}`,
            raw_value: custCount,
          },
        ],
        missing_data: custMissing,
        tx_links: [
          {
            label: 'Customer Activity List',
            link_type: 'ar_invoices',
            source_ids: customers.slice(0, 6).map((c) => c.customer_key),
          },
        ],
      },
      {
        indicator_key: 'ar_current_ratio',
        pillar: 'CUSTOMER_RETENTION',
        label: 'Receivables Current (Non-Overdue)',
        formula: '(Total Open AR - Overdue AR) / Total Open AR',
        weight_within_pillar_bps: 2500,
        score_bps: arOnTimeBps,
        raw_metric_value: arOnTimeBps,
        raw_metric_display: arOnTimeBps !== null ? fmtBpsPct(arOnTimeBps) : 'Missing Data',
        target_display: '>= 85.00% current',
        rule_key: null,
        verification_status: 'VERIFIED',
        operands: [
          {
            label: 'Total Open AR',
            value_text: fmtMinorCurrency(totalOpenArMinor, ccy),
            raw_value: totalOpenArMinor,
          },
          {
            label: 'Overdue AR',
            value_text: fmtMinorCurrency(overdueArMinor, ccy),
            raw_value: overdueArMinor,
          },
        ],
        missing_data: arMissing,
        tx_links: [
          {
            label: `Open AR Invoices (${openArInvoices.length})`,
            link_type: 'ar_invoices',
            source_ids: openArInvoices.slice(0, 8).map((i) => i.id),
          },
          ...buildGlLinks(dataset, 'AR Control GL (1100)', ['1100'], true, dataset.recent_journals),
        ],
      },
    ]
  );

  // -------------------------------------------------------------------------
  // 7. COMPLIANCE
  // -------------------------------------------------------------------------
  const applicablePacks = dataset.compliance_packs.filter(
    (p) => p.applicability_status === 'APPLICABLE' || p.applicability_status === 'CONDITIONAL'
  );
  const compliantPacks = applicablePacks.filter(
    (p) =>
      (p.licence_status === 'ACTIVE' || p.licence_status === 'EXEMPT') &&
      p.validation_passed === 1
  ).length;

  const packMissing: string[] = [];
  if (dataset.compliance_packs.length === 0) {
    packMissing.push('Compliance registry packs not initialised for this branch.');
  }
  const packScoreBps =
    applicablePacks.length > 0
      ? Math.round((compliantPacks / applicablePacks.length) * 10000)
      : dataset.compliance_packs.length > 0
      ? 10000
      : null;

  const etimsRows = dataset.etims_queue;
  const etimsMissing: string[] = [];
  let etimsScoreBps: number | null = null;
  let etimsHealthyCount = 0;
  if (etimsRows.length === 0) {
    etimsMissing.push('No eTIMS fiscalization receipts recorded in etims_queue.');
  } else {
    etimsHealthyCount = etimsRows.filter(
      (r) => r.status !== 'FAILED' && r.status !== 'ERROR'
    ).length;
    etimsScoreBps = Math.round((etimsHealthyCount / etimsRows.length) * 10000);
  }

  const hasKraPin = Boolean(dataset.legal_entity_kra_pin && dataset.legal_entity_kra_pin.trim());
  const entityVerified = dataset.legal_entity_verification_status === 'VERIFIED';
  const entityProfileScoreBps =
    (hasKraPin ? 6000 : 0) + (entityVerified ? 4000 : 0);
  const entityMissing: string[] = [];
  if (!hasKraPin) entityMissing.push('Legal entity KRA PIN is not configured.');
  if (!entityVerified) entityMissing.push('Legal entity registration status is still NEEDS_VERIFICATION.');

  const compliancePillar = evaluateIndicatorGroup(
    'COMPLIANCE',
    bundle.values.WEIGHT_COMPLIANCE_BPS,
    'WEIGHT_COMPLIANCE_BPS',
    bundle,
    [
      {
        indicator_key: 'regulatory_pack_readiness',
        pillar: 'COMPLIANCE',
        label: 'Applicable Licence & Pack Readiness',
        formula: 'Active & Validated Applicable Packs / Total Applicable Compliance Packs',
        weight_within_pillar_bps: 4500,
        score_bps: packScoreBps,
        raw_metric_value: packScoreBps,
        raw_metric_display:
          packScoreBps !== null ? fmtBpsPct(packScoreBps) : 'Missing Data',
        target_display: '100.00% active & validated',
        rule_key: null,
        verification_status: 'VERIFIED',
        operands: [
          { label: 'Active & Validated Packs', value_text: `${compliantPacks}`, raw_value: compliantPacks },
          { label: 'Applicable Packs', value_text: `${applicablePacks.length}`, raw_value: applicablePacks.length },
        ],
        missing_data: packMissing,
        tx_links: [
          {
            label: `Inspect Compliance Packs (${applicablePacks.length})`,
            link_type: 'compliance',
            source_ids: applicablePacks.slice(0, 8).map((p) => p.id),
          },
        ],
      },
      {
        indicator_key: 'etims_transmission_health',
        pillar: 'COMPLIANCE',
        label: 'KRA eTIMS Queue Health',
        formula: '(Total eTIMS Receipts - Failed Receipts) / Total eTIMS Receipts',
        weight_within_pillar_bps: 3000,
        score_bps: etimsScoreBps,
        raw_metric_value: etimsScoreBps,
        raw_metric_display:
          etimsScoreBps !== null ? fmtBpsPct(etimsScoreBps) : 'Missing Data',
        target_display: '>= 98.00% clean queue',
        rule_key: null,
        verification_status: 'VERIFIED',
        operands: [
          { label: 'Healthy / Submitted', value_text: `${etimsHealthyCount}`, raw_value: etimsHealthyCount },
          { label: 'Total eTIMS Receipts', value_text: `${etimsRows.length}`, raw_value: etimsRows.length },
        ],
        missing_data: etimsMissing,
        tx_links: [
          {
            label: `eTIMS Queue Entries (${etimsRows.length})`,
            link_type: 'compliance',
            source_ids: etimsRows.slice(0, 8).map((r) => r.id),
          },
        ],
      },
      {
        indicator_key: 'entity_tax_profile',
        pillar: 'COMPLIANCE',
        label: 'Entity Tax Identity & Verification',
        formula: '(KRA PIN Present ? 60% : 0%) + (Entity Verified ? 40% : 0%)',
        weight_within_pillar_bps: 2500,
        score_bps: entityProfileScoreBps,
        raw_metric_value: entityProfileScoreBps,
        raw_metric_display: fmtBpsPct(entityProfileScoreBps),
        target_display: '100.00% verified entity',
        rule_key: null,
        verification_status: dataset.legal_entity_verification_status,
        operands: [
          {
            label: 'KRA PIN',
            value_text: hasKraPin ? String(dataset.legal_entity_kra_pin) : 'Missing',
            raw_value: hasKraPin ? 1 : 0,
          },
          {
            label: 'Verification Status',
            value_text: dataset.legal_entity_verification_status,
            raw_value: entityVerified ? 1 : 0,
          },
          {
            label: 'VAT Returns Filed/Drafted',
            value_text: `${dataset.vat_returns_count}`,
            raw_value: dataset.vat_returns_count,
          },
        ],
        missing_data: entityMissing,
        tx_links: [
          {
            label: 'Tax & Entity Evidence',
            link_type: 'compliance',
            source_ids: dataset.compliance_packs.slice(0, 5).map((p) => p.id),
          },
        ],
      },
    ]
  );

  // -------------------------------------------------------------------------
  // 8. CONTINUITY
  // -------------------------------------------------------------------------
  const devices = dataset.devices;
  const maxAgeHours = Math.max(1, bundle.values.TARGET_MAX_SYNC_AGE_HOURS);
  const referenceIso = `${dataset.as_of_date}T23:59:59Z`;
  const devMissing: string[] = [];
  let freshDevices = 0;
  let devScoreBps: number | null = null;
  if (devices.length === 0) {
    devMissing.push('No POS till devices registered in devices table.');
  } else {
    freshDevices = devices.filter((d) => {
      const ts = d.last_sync_at || d.last_seen;
      const age = hoursBetweenIso(ts, referenceIso);
      return age !== null && age <= maxAgeHours;
    }).length;
    devScoreBps = Math.round((freshDevices / devices.length) * 10000);
  }

  const shifts = dataset.shifts;
  const closedShifts = shifts.filter((s) => s.status === 'CLOSED');
  const shiftMissing: string[] = [];
  let lowVarShifts = 0;
  let shiftScoreBps: number | null = null;
  if (dataset.cash_variance_restricted) {
    shiftMissing.push('Cash variance is restricted: it requires the till.variance_view permission.');
  } else if (closedShifts.length === 0) {
    shiftMissing.push('No closed POS register shifts found for cash variance audit.');
  } else {
    lowVarShifts = closedShifts.filter((s) => {
      const absVar = Math.abs(s.cash_variance_minor);
      const tolerance = Math.max(20000, Math.round(Math.abs(s.expected_cash_minor) * 0.01));
      return absVar <= tolerance;
    }).length;
    shiftScoreBps = Math.round((lowVarShifts / closedShifts.length) * 10000);
  }

  const lockedOrSoftClosed = dataset.accounting_periods.filter(
    (p) => p.status === 'LOCKED' || p.status === 'SOFT_LOCKED'
  ).length;
  const staffCount = Math.max(0, dataset.active_staff_count);
  const govScoreBps =
    (lockedOrSoftClosed > 0 ? 5000 : 0) + (staffCount >= 2 ? 5000 : staffCount === 1 ? 2500 : 0);
  const govMissing: string[] = [];
  if (lockedOrSoftClosed === 0) {
    govMissing.push('No accounting periods are soft-locked or closed yet.');
  }
  if (staffCount < 2) {
    govMissing.push('Fewer than 2 active staff roles configured for operational continuity backup.');
  }

  const continuityPillar = evaluateIndicatorGroup(
    'CONTINUITY',
    bundle.values.WEIGHT_CONTINUITY_BPS,
    'WEIGHT_CONTINUITY_BPS',
    bundle,
    [
      {
        indicator_key: 'device_sync_freshness',
        pillar: 'CONTINUITY',
        label: 'Device Sync Freshness',
        formula: `Devices Synced Within ${maxAgeHours}h / Total Registered Devices`,
        weight_within_pillar_bps: 3500,
        score_bps: devScoreBps,
        raw_metric_value: devScoreBps,
        raw_metric_display:
          devScoreBps !== null ? fmtBpsPct(devScoreBps) : 'Missing Data',
        target_display: `100.00% within ${maxAgeHours}h`,
        rule_key: 'TARGET_MAX_SYNC_AGE_HOURS',
        verification_status: ruleVerifStatus(bundle, 'TARGET_MAX_SYNC_AGE_HOURS'),
        operands: [
          { label: 'Freshly Synced Devices', value_text: `${freshDevices}`, raw_value: freshDevices },
          { label: 'Registered Devices', value_text: `${devices.length}`, raw_value: devices.length },
        ],
        missing_data: devMissing,
        tx_links: [
          {
            label: `Inspect Devices (${devices.length})`,
            link_type: 'continuity',
            source_ids: devices.slice(0, 8).map((d) => d.device_id),
          },
        ],
      },
      {
        indicator_key: 'shift_close_discipline',
        pillar: 'CONTINUITY',
        label: 'Shift Close Cash Control',
        formula: 'Closed Shifts Within Variance Tolerance (max KES 200 or 1%) / Closed Shifts',
        weight_within_pillar_bps: 3500,
        score_bps: shiftScoreBps,
        raw_metric_value: shiftScoreBps,
        raw_metric_display:
          shiftScoreBps !== null ? fmtBpsPct(shiftScoreBps) : 'Missing Data',
        target_display: '>= 95.00% balanced closes',
        rule_key: null,
        verification_status: 'VERIFIED',
        operands: [
          { label: 'Within Tolerance Shifts', value_text: `${lowVarShifts}`, raw_value: lowVarShifts },
          { label: 'Total Closed Shifts', value_text: `${closedShifts.length}`, raw_value: closedShifts.length },
        ],
        missing_data: shiftMissing,
        tx_links: [
          {
            label: `Inspect Closed Shifts (${closedShifts.length})`,
            link_type: 'continuity',
            source_ids: closedShifts.slice(0, 8).map((s) => s.id),
          },
        ],
      },
      {
        indicator_key: 'governance_and_staff_backup',
        pillar: 'CONTINUITY',
        label: 'Period Lock & Staff Backup Readiness',
        formula: '(Closed Period Exists ? 50% : 0%) + (Active Staff >= 2 ? 50% : 25%/0%)',
        weight_within_pillar_bps: 3000,
        score_bps: govScoreBps,
        raw_metric_value: govScoreBps,
        raw_metric_display: fmtBpsPct(govScoreBps),
        target_display: '100.00% closed period + >=2 staff',
        rule_key: null,
        verification_status: 'VERIFIED',
        operands: [
          { label: 'Locked / Soft-Locked Periods', value_text: `${lockedOrSoftClosed}`, raw_value: lockedOrSoftClosed },
          { label: 'Active Staff Accounts', value_text: `${staffCount}`, raw_value: staffCount },
        ],
        missing_data: govMissing,
        tx_links: [
          {
            label: 'Accounting Periods & Staff Coverage',
            link_type: 'continuity',
            source_ids: dataset.accounting_periods.slice(0, 6).map((p) => p.period_ym),
          },
        ],
      },
    ]
  );

  const pillars: HealthPillarEvaluation[] = [
    liquidityPillar,
    profitabilityPillar,
    solvencyPillar,
    efficiencyPillar,
    inventoryPillar,
    retentionPillar,
    compliancePillar,
    continuityPillar,
  ];

  let evaluatedWeightBps = 0;
  let totalConfiguredWeightBps = 0;
  let weightedScoreSum = 0;

  for (const p of pillars) {
    totalConfiguredWeightBps += p.configured_weight_bps;
    if (p.score_bps !== null) {
      evaluatedWeightBps += p.configured_weight_bps;
      weightedScoreSum += p.score_bps * p.configured_weight_bps;
    }
  }

  const overallScoreBps =
    evaluatedWeightBps > 0
      ? clampBps(Math.round(weightedScoreSum / evaluatedWeightBps))
      : null;

  const dataCompletenessBps =
    totalConfiguredWeightBps > 0
      ? clampBps(Math.round((evaluatedWeightBps / totalConfiguredWeightBps) * 10000))
      : 0;

  const missingDataSummary = pillars
    .filter((p) => p.missing_data.length > 0)
    .map((p) => ({
      pillar: p.pillar,
      pillar_label: p.label,
      items: p.missing_data,
    }));

  const commentary = generateDeterministicCommentary({
    dataset,
    pillars,
    ccy,
    currentAssetsMinor,
    currentLiabilitiesMinor,
    cashMinor,
    salesRevMinor,
    grossProfitMinor,
    netProfitMinor,
    totalLiabilitiesMinor,
    totalEquityMinor,
    cccDays,
    dioDays,
    dsoDays,
    dpoDays,
    healthySkus,
    outOfStockSkus,
    skuCount,
    repeatCustomers,
    custCount,
    overdueArMinor,
    compliantPacks,
    applicablePacksCount: applicablePacks.length,
    etimsCount: etimsRows.length,
    etimsHealthyCount,
    freshDevices,
    devicesCount: devices.length,
    lowVarShifts,
    closedShiftsCount: closedShifts.length,
    currentRatioBps,
    grossMarginBps,
    netMarginBps,
    debtToEquityBps,
    repeatRateBps,
  });

  return {
    business_id: dataset.business_id,
    branch_id: dataset.branch_id,
    as_of_date: dataset.as_of_date,
    period_ym: dataset.period_ym,
    currency: ccy,
    business_vertical: dataset.business_vertical,
    county: dataset.county,
    overall_score_bps: overallScoreBps,
    overall_grade: gradeFromScore(overallScoreBps, dataCompletenessBps),
    data_completeness_bps: dataCompletenessBps,
    evaluated_weight_bps: evaluatedWeightBps,
    total_configured_weight_bps: totalConfiguredWeightBps,
    rules_verified: bundle.all_rules_verified,
    unverified_rule_keys: bundle.unverified_rule_keys,
    pillars,
    missing_data_summary: missingDataSummary,
    commentary,
    benchmark_metrics: {
      overall_score_bps: overallScoreBps,
      liquidity_score_bps: liquidityPillar.score_bps,
      profitability_score_bps: profitabilityPillar.score_bps,
      solvency_score_bps: solvencyPillar.score_bps,
      efficiency_score_bps: efficiencyPillar.score_bps,
      inventory_health_score_bps: inventoryPillar.score_bps,
      customer_retention_score_bps: retentionPillar.score_bps,
      compliance_score_bps: compliancePillar.score_bps,
      continuity_score_bps: continuityPillar.score_bps,
      current_ratio_bps: currentRatioBps,
      gross_margin_bps: grossMarginBps,
      net_margin_bps: netMarginBps,
      debt_to_equity_bps: debtToEquityBps,
      cash_conversion_days: cccDays,
      inventory_turnover_x100: invTurnoverX100,
      repeat_customer_bps: repeatRateBps,
    },
  };
}

function severityFromPillarStatus(
  status: HealthPillarEvaluation['status']
): CommentarySeverity {
  if (status === 'STRONG') return 'POSITIVE';
  if (status === 'MODERATE' || status === 'ATTENTION') return 'WATCH';
  if (status === 'CRITICAL') return 'CRITICAL';
  return 'MISSING_DATA';
}

function generateDeterministicCommentary(ctx: {
  dataset: HealthDatasetPayload;
  pillars: HealthPillarEvaluation[];
  ccy: string;
  currentAssetsMinor: number;
  currentLiabilitiesMinor: number;
  cashMinor: number;
  salesRevMinor: number;
  grossProfitMinor: number;
  netProfitMinor: number;
  totalLiabilitiesMinor: number;
  totalEquityMinor: number;
  cccDays: number | null;
  dioDays: number;
  dsoDays: number;
  dpoDays: number;
  healthySkus: number;
  outOfStockSkus: number;
  skuCount: number;
  repeatCustomers: number;
  custCount: number;
  overdueArMinor: number;
  compliantPacks: number;
  applicablePacksCount: number;
  etimsCount: number;
  etimsHealthyCount: number;
  freshDevices: number;
  devicesCount: number;
  lowVarShifts: number;
  closedShiftsCount: number;
  currentRatioBps: number | null;
  grossMarginBps: number | null;
  netMarginBps: number | null;
  debtToEquityBps: number | null;
  repeatRateBps: number | null;
}): ManagementCommentaryItem[] {
  const byPillar = new Map(ctx.pillars.map((p) => [p.pillar, p]));
  const items: ManagementCommentaryItem[] = [];

  // 1. Liquidity commentary
  const liq = byPillar.get('LIQUIDITY')!;
  if (ctx.currentRatioBps === null) {
    items.push({
      id: 'comm_liquidity_missing',
      pillar: 'LIQUIDITY',
      severity: 'MISSING_DATA',
      headline: 'Liquidity cannot be verified from GL balances yet',
      narrative: `No current asset (10xx–14xx) or current liability (20xx–24xx) balances were found for ${ctx.dataset.period_ym}. Post opening cash/bank and payable entries to activate liquidity scoring.`,
      cited_figures: [
        { label: 'Cash & Bank (10xx)', value_text: fmtMinorCurrency(ctx.cashMinor, ctx.ccy) },
      ],
      tx_links: liq.indicators[0].tx_links,
    });
  } else {
    items.push({
      id: 'comm_liquidity',
      pillar: 'LIQUIDITY',
      severity: severityFromPillarStatus(liq.status),
      headline:
        ctx.currentRatioBps >= 15000
          ? `Short-term liquidity is covered at ${fmtBpsRatio(ctx.currentRatioBps)}`
          : `Liquidity cover is tight at ${fmtBpsRatio(ctx.currentRatioBps)}`,
      narrative: `Verified GL balances show Current Assets of ${fmtMinorCurrency(
        ctx.currentAssetsMinor,
        ctx.ccy
      )} (including ${fmtMinorCurrency(ctx.cashMinor, ctx.ccy)} in cash/M-Pesa/bank) against Current Liabilities of ${fmtMinorCurrency(
        ctx.currentLiabilitiesMinor,
        ctx.ccy
      )}, producing a Current Ratio of ${fmtBpsRatio(ctx.currentRatioBps)}.`,
      cited_figures: [
        { label: 'Current Ratio', value_text: fmtBpsRatio(ctx.currentRatioBps) },
        { label: 'Liquid Cash', value_text: fmtMinorCurrency(ctx.cashMinor, ctx.ccy) },
        { label: 'Current Liabilities', value_text: fmtMinorCurrency(ctx.currentLiabilitiesMinor, ctx.ccy) },
      ],
      tx_links: liq.indicators[0].tx_links,
    });
  }

  // 2. Profitability commentary
  const prf = byPillar.get('PROFITABILITY')!;
  if (ctx.grossMarginBps === null) {
    items.push({
      id: 'comm_profitability_missing',
      pillar: 'PROFITABILITY',
      severity: 'MISSING_DATA',
      headline: 'Period revenue postings missing for profitability',
      narrative: `No revenue was observed in GL account 40xx or daily sales summaries during ${ctx.dataset.period_ym}.`,
      cited_figures: [{ label: 'Period Sales Revenue', value_text: fmtMinorCurrency(0, ctx.ccy) }],
      tx_links: prf.indicators[0].tx_links,
    });
  } else {
    items.push({
      id: 'comm_profitability',
      pillar: 'PROFITABILITY',
      severity: severityFromPillarStatus(prf.status),
      headline: `Gross margin stands at ${fmtBpsPct(ctx.grossMarginBps)}${
        ctx.netMarginBps !== null ? ` with ${fmtBpsPct(ctx.netMarginBps)} net margin` : ''
      }`,
      narrative: `On period sales revenue of ${fmtMinorCurrency(
        ctx.salesRevMinor,
        ctx.ccy
      )}, gross profit reached ${fmtMinorCurrency(
        ctx.grossProfitMinor,
        ctx.ccy
      )} (${fmtBpsPct(ctx.grossMarginBps)}).${
        ctx.netMarginBps !== null
          ? ` After operating expenses, net operating result is ${fmtMinorCurrency(
              ctx.netProfitMinor,
              ctx.ccy
            )} (${fmtBpsPct(ctx.netMarginBps)}).`
          : ''
      }`,
      cited_figures: [
        { label: 'Sales Revenue', value_text: fmtMinorCurrency(ctx.salesRevMinor, ctx.ccy) },
        { label: 'Gross Profit', value_text: fmtMinorCurrency(ctx.grossProfitMinor, ctx.ccy) },
        { label: 'Net Profit', value_text: fmtMinorCurrency(ctx.netProfitMinor, ctx.ccy) },
      ],
      tx_links: prf.indicators[1].tx_links,
    });
  }

  // 3. Solvency commentary
  const sol = byPillar.get('SOLVENCY')!;
  if (ctx.debtToEquityBps !== null) {
    items.push({
      id: 'comm_solvency',
      pillar: 'SOLVENCY',
      severity: severityFromPillarStatus(sol.status),
      headline:
        ctx.totalEquityMinor <= 0
          ? 'Negative or zero equity increases solvency risk'
          : `Debt-to-Equity ratio is ${fmtBpsRatio(ctx.debtToEquityBps)}`,
      narrative: `Total Liabilities stand at ${fmtMinorCurrency(
        ctx.totalLiabilitiesMinor,
        ctx.ccy
      )} compared with Total Equity (posted capital plus cumulative earnings) of ${fmtMinorCurrency(
        ctx.totalEquityMinor,
        ctx.ccy
      )}.`,
      cited_figures: [
        { label: 'Total Liabilities', value_text: fmtMinorCurrency(ctx.totalLiabilitiesMinor, ctx.ccy) },
        { label: 'Total Equity', value_text: fmtMinorCurrency(ctx.totalEquityMinor, ctx.ccy) },
        { label: 'Debt / Equity', value_text: fmtBpsRatio(ctx.debtToEquityBps) },
      ],
      tx_links: sol.indicators[0].tx_links,
    });
  }

  // 4. Efficiency commentary
  const eff = byPillar.get('EFFICIENCY')!;
  if (ctx.cccDays !== null) {
    items.push({
      id: 'comm_efficiency',
      pillar: 'EFFICIENCY',
      severity: severityFromPillarStatus(eff.status),
      headline: `Cash Conversion Cycle is ${ctx.cccDays} days`,
      narrative: `Working capital takes ${ctx.dioDays} inventory days plus ${ctx.dsoDays} receivable collection days, offset by ${ctx.dpoDays} supplier payable days (net CCC ${ctx.cccDays} days).`,
      cited_figures: [
        { label: 'DIO', value_text: `${ctx.dioDays} days` },
        { label: 'DSO', value_text: `${ctx.dsoDays} days` },
        { label: 'DPO', value_text: `${ctx.dpoDays} days` },
      ],
      tx_links: eff.indicators[0].tx_links,
    });
  }

  // 5. Inventory Health commentary
  const inv = byPillar.get('INVENTORY_HEALTH')!;
  if (ctx.skuCount > 0) {
    items.push({
      id: 'comm_inventory',
      pillar: 'INVENTORY_HEALTH',
      severity: severityFromPillarStatus(inv.status),
      headline: `${ctx.healthySkus} of ${ctx.skuCount} SKUs are above reorder level`,
      narrative: `Stock audit shows ${ctx.healthySkus} adequately stocked SKUs and ${ctx.outOfStockSkus} out-of-stock items out of ${ctx.skuCount} active SKUs.`,
      cited_figures: [
        { label: 'Healthy SKUs', value_text: `${ctx.healthySkus}/${ctx.skuCount}` },
        { label: 'Out of Stock', value_text: `${ctx.outOfStockSkus}` },
      ],
      tx_links: inv.indicators[0].tx_links,
    });
  } else {
    items.push({
      id: 'comm_inventory_missing',
      pillar: 'INVENTORY_HEALTH',
      severity: 'MISSING_DATA',
      headline: 'No SKU stock records available for Inventory Health',
      narrative: 'Add products and stock quantities in Inventory to score stockout risk and turnover.',
      cited_figures: [{ label: 'Active SKUs', value_text: '0' }],
      tx_links: inv.indicators[0].tx_links,
    });
  }

  // 6. Customer Retention commentary
  const ret = byPillar.get('CUSTOMER_RETENTION')!;
  if (ctx.custCount > 0 && ctx.repeatRateBps !== null) {
    items.push({
      id: 'comm_retention',
      pillar: 'CUSTOMER_RETENTION',
      severity: severityFromPillarStatus(ret.status),
      headline: `${fmtBpsPct(ctx.repeatRateBps)} repeat customer rate across ${ctx.custCount} tracked buyers`,
      narrative: `${ctx.repeatCustomers} of ${ctx.custCount} tracked customers have placed 2 or more orders.${
        ctx.overdueArMinor > 0
          ? ` Overdue receivables currently stand at ${fmtMinorCurrency(ctx.overdueArMinor, ctx.ccy)}.`
          : ''
      }`,
      cited_figures: [
        { label: 'Repeat Rate', value_text: fmtBpsPct(ctx.repeatRateBps) },
        { label: 'Overdue AR', value_text: fmtMinorCurrency(ctx.overdueArMinor, ctx.ccy) },
      ],
      tx_links: ret.indicators[2].tx_links,
    });
  } else {
    items.push({
      id: 'comm_retention_missing',
      pillar: 'CUSTOMER_RETENTION',
      severity: 'MISSING_DATA',
      headline: 'Customer retention data incomplete',
      narrative: 'Record customer-linked sales or open AR invoices so repeat rate and collection timeliness can be scored.',
      cited_figures: [{ label: 'Tracked Customers', value_text: `${ctx.custCount}` }],
      tx_links: ret.indicators[0].tx_links,
    });
  }

  // 7. Compliance commentary
  const cmp = byPillar.get('COMPLIANCE')!;
  items.push({
    id: 'comm_compliance',
    pillar: 'COMPLIANCE',
    severity: severityFromPillarStatus(cmp.status),
    headline: `${ctx.compliantPacks} of ${ctx.applicablePacksCount} applicable compliance packs active & validated`,
    narrative:
      ctx.applicablePacksCount > 0
        ? `Compliance registry reports ${ctx.compliantPacks}/${ctx.applicablePacksCount} applicable licences active and validated, alongside ${ctx.etimsHealthyCount}/${ctx.etimsCount} healthy eTIMS queue entries.`
        : `Compliance registry packs are not initialised yet; ${ctx.etimsHealthyCount}/${ctx.etimsCount} eTIMS queue entries are healthy.`,
    cited_figures: [
      {
        label: 'Validated Packs',
        value_text: `${ctx.compliantPacks}/${ctx.applicablePacksCount}`,
      },
      {
        label: 'eTIMS Queue',
        value_text: `${ctx.etimsHealthyCount}/${ctx.etimsCount}`,
      },
    ],
    tx_links: cmp.indicators[0].tx_links,
  });

  // 8. Continuity commentary
  const cnt = byPillar.get('CONTINUITY')!;
  items.push({
    id: 'comm_continuity',
    pillar: 'CONTINUITY',
    severity: severityFromPillarStatus(cnt.status),
    headline: `${ctx.freshDevices}/${ctx.devicesCount} devices synced recently; ${ctx.lowVarShifts}/${ctx.closedShiftsCount} shifts balanced`,
    narrative: `Operational continuity shows ${ctx.freshDevices} of ${ctx.devicesCount} registered devices synced within policy, ${ctx.lowVarShifts} of ${ctx.closedShiftsCount} closed shifts within cash variance tolerance, and ${ctx.dataset.active_staff_count} active staff accounts.`,
    cited_figures: [
      { label: 'Fresh Devices', value_text: `${ctx.freshDevices}/${ctx.devicesCount}` },
      { label: 'Balanced Shifts', value_text: `${ctx.lowVarShifts}/${ctx.closedShiftsCount}` },
      { label: 'Active Staff', value_text: `${ctx.dataset.active_staff_count}` },
    ],
    tx_links: cnt.indicators[1].tx_links,
  });

  return items;
}
