// Note: Existing AdminSaasErpResponse (src/shared/types.ts) stores platform amounts in KES rather than minor units; preserve KES here for compatibility.
import { normalizeBusinessVerticalId } from './businessVerticals.ts';
import type { VendorUsageSummaryInput } from './adminBilling.ts';
import { resolveEffectiveBusinessEntitlements } from './subscriptionEntitlements.ts';
import { resolveSubscriptionTierSpec } from './syncCore.ts';
import type {
  AdminSaasExpense,
  BusinessSubscriptionPayment,
  PlatformPricingConfig,
} from './types.ts';

function round2(n: number): number {
  return Math.round((Number(n || 0) + Number.EPSILON) * 100) / 100;
}

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

function parseYm(ym: string): { year: number; month: number } {
  const m = /^(\d{4})-(\d{2})/.exec(String(ym || ''));
  if (!m) {
    const d = new Date();
    return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1 };
  }
  return {
    year: Number(m[1]),
    month: clamp(Number(m[2]), 1, 12),
  };
}

function formatYm(year: number, month: number): string {
  const normalizedYear = year + Math.floor((month - 1) / 12);
  const normalizedMonth = (((month - 1) % 12) + 12) % 12 + 1;
  return `${String(normalizedYear).padStart(4, '0')}-${String(normalizedMonth).padStart(2, '0')}`;
}

function addMonthsYm(ym: string, delta: number): string {
  const { year, month } = parseYm(ym);
  return formatYm(year, month + delta);
}

function diffMonthsYm(earlierYm: string, laterYm: string): number {
  const a = parseYm(earlierYm);
  const b = parseYm(laterYm);
  return (b.year - a.year) * 12 + (b.month - a.month);
}

export interface SaaSMrrWaterfall {
  period_ym: string;
  starting_mrr_kes: number;
  new_mrr_kes: number;
  expansion_mrr_kes: number;
  contraction_mrr_kes: number;
  churned_mrr_kes: number;
  ending_mrr_kes: number;
  net_new_mrr_kes: number;
  starting_active_logos: number;
  new_logos: number;
  churned_logos: number;
  ending_active_logos: number;
}

export interface SaaSMonthlyMetricPoint {
  period_ym: string;
  mrr_kes: number;
  arr_kes: number;
  mrr_growth_pct: number;
  new_mrr_kes: number;
  expansion_mrr_kes: number;
  contraction_mrr_kes: number;
  churned_mrr_kes: number;
  grr_pct: number;
  nrr_pct: number;
  logo_churn_pct: number;
  revenue_churn_pct: number;
  active_logos: number;
}

export interface SaaSCohortPeriodCell {
  offset_month: number;
  period_ym: string;
  retained_logos: number;
  logo_retention_pct: number;
  retained_mrr_kes: number;
  revenue_retention_pct: number;
}

export interface SaaSCohortRow {
  cohort_month: string;
  initial_logos: number;
  initial_mrr_kes: number;
  periods: SaaSCohortPeriodCell[];
}

export interface VendorRenewalProbabilityRow {
  uid: string;
  username: string;
  shop_name: string;
  tier: string;
  billing: 'monthly' | 'annual';
  current_mrr_kes: number;
  paid_until: string | null;
  downgrade_stage: string;
  renewal_probability_pct: number;
  confidence_level: 'LOW' | 'MEDIUM' | 'HIGH';
  risk_drivers: string[];
}

export interface AdminPlatformSaaSMetrics {
  period_ym: string;
  mrr_kes: number;
  arr_kes: number;
  prev_mrr_kes: number;
  mrr_growth_kes: number;
  mrr_growth_pct: number;
  arpa_kes: number;
  cac_kes: number;
  cac_spend_kes: number;
  new_acquired_logos: number;
  ltv_kes: number;
  ltv_to_cac_ratio: number | null;
  logo_churn_pct: number;
  revenue_churn_pct: number;
  grr_pct: number;
  nrr_pct: number;
  mrr_waterfall: SaaSMrrWaterfall;
  monthly_trend: SaaSMonthlyMetricPoint[];
  cohorts: SaaSCohortRow[];
  renewal_probability: {
    logo_weighted_pct: number;
    mrr_weighted_pct: number;
    at_risk_mrr_kes: number;
    at_risk_count: number;
    vendors: VendorRenewalProbabilityRow[];
  };
}

export function computePlatformSaaSMetrics(opts: {
  periodYm: string;
  subscriptionPayments: BusinessSubscriptionPayment[];
  expenses: AdminSaasExpense[];
  vendorsInput: VendorUsageSummaryInput[];
  pricing: PlatformPricingConfig;
  nowIso: string;
}): AdminPlatformSaaSMetrics {
  const targetYm = /^\d{4}-\d{2}$/.test(opts.periodYm)
    ? opts.periodYm
    : opts.nowIso.slice(0, 7);

  // Exclude internal/dev-exempt accounts from SaaS commercial metrics
  const entitlementsByUid = new Map<
    string,
    {
      vendor: VendorUsageSummaryInput;
      ent: ReturnType<typeof resolveEffectiveBusinessEntitlements>;
      monthlyEquivalentKes: number;
    }
  >();

  const exemptUids = new Set<string>();
  for (const v of opts.vendorsInput) {
    if (v.admin) {
      exemptUids.add(v.uid);
      continue;
    }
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
    if (ent.exempt) {
      exemptUids.add(v.uid);
      continue;
    }
    const spec = resolveSubscriptionTierSpec(ent.effective_tier, opts.pricing);
    const discountFactor = 1 - clamp(ent.discount_pct || 0, 0, 100) / 100;
    const baseMonthlyKes =
      v.billing === 'annual' && spec.annual_kes > 0
        ? spec.annual_kes / 12
        : spec.monthly_kes;
    const monthlyEquivalentKes =
      ent.is_paid_active && !ent.comped ? round2(baseMonthlyKes * discountFactor) : 0;

    entitlementsByUid.set(v.uid, { vendor: v, ent, monthlyEquivalentKes });
  }

  // Build normalized payment ledger per vendor & month
  const paidPayments = opts.subscriptionPayments
    .filter((p) => p.status === 'paid' && !exemptUids.has(p.uid))
    .sort((a, b) =>
      String(a.paid_at || a.created_at).localeCompare(String(b.paid_at || b.created_at))
    );

  // Map<uid, Map<ym, { subMrr: number; addonMrr: number }>>
  const vendorMonthPlan = new Map<
    string,
    Map<string, { subMrr: number; addonMrr: number }>
  >();
  const paidCountByUid = new Map<string, number>();
  const failedCountByUid = new Map<string, number>();

  let earliestYm = addMonthsYm(targetYm, -5);

  for (const p of opts.subscriptionPayments) {
    if (exemptUids.has(p.uid)) continue;
    if (p.status === 'failed' || p.status === 'cancelled') {
      failedCountByUid.set(p.uid, (failedCountByUid.get(p.uid) || 0) + 1);
    }
  }

  for (const p of paidPayments) {
    const startYm = String(p.paid_at || p.created_at || opts.nowIso).slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(startYm)) continue;
    if (startYm > targetYm) continue;
    if (startYm < earliestYm) earliestYm = startYm;

    paidCountByUid.set(p.uid, (paidCountByUid.get(p.uid) || 0) + 1);

    const isAnnual = p.billing === 'annual';
    const spanMonths = isAnnual ? 12 : 1;
    const rawAmt = Math.max(0, Number(p.amount_kes || 0));
    const monthlyAmt = round2(isAnnual ? rawAmt / 12 : rawAmt);
    if (monthlyAmt <= 0) continue;

    let vMap = vendorMonthPlan.get(p.uid);
    if (!vMap) {
      vMap = new Map();
      vendorMonthPlan.set(p.uid, vMap);
    }

    for (let offset = 0; offset < spanMonths; offset += 1) {
      const mYm = addMonthsYm(startYm, offset);
      if (mYm > targetYm) break;
      const cell = vMap.get(mYm) || { subMrr: 0, addonMrr: 0 };
      if (p.payment_purpose === 'ETIMS_ADDON') {
        cell.addonMrr = monthlyAmt;
      } else {
        cell.subMrr = monthlyAmt;
      }
      vMap.set(mYm, cell);
    }
  }

  // Reconcile vendors whose current active paid entitlement isn't reflected by a payment row in targetYm
  for (const [uid, info] of entitlementsByUid.entries()) {
    if (info.monthlyEquivalentKes <= 0) continue;
    let vMap = vendorMonthPlan.get(uid);
    if (!vMap) {
      vMap = new Map();
      vendorMonthPlan.set(uid, vMap);
    }
    const existingCur = vMap.get(targetYm);
    if (!existingCur || (existingCur.subMrr === 0 && existingCur.addonMrr === 0)) {
      vMap.set(targetYm, {
        subMrr: info.monthlyEquivalentKes,
        addonMrr: existingCur?.addonMrr || 0,
      });
    }
  }

  // Limit window to max 12 months ending at targetYm (minimum 2 months so MoM waterfall works cleanly)
  const rawSpan = diffMonthsYm(earliestYm, targetYm);
  const clampedStartYm = rawSpan > 11 ? addMonthsYm(targetYm, -11) : earliestYm;
  const totalMonths = Math.max(2, diffMonthsYm(clampedStartYm, targetYm) + 1);
  const months: string[] = [];
  for (let i = totalMonths - 1; i >= 0; i -= 1) {
    months.push(addMonthsYm(targetYm, -i));
  }

  const getVendorMrr = (uid: string, ym: string): number => {
    const cell = vendorMonthPlan.get(uid)?.get(ym);
    if (!cell) return 0;
    return round2(cell.subMrr + cell.addonMrr);
  };

  const allUids = Array.from(
    new Set([...vendorMonthPlan.keys(), ...entitlementsByUid.keys()])
  );

  // First paid month ever per vendor (for Cohort table)
  const firstPaidYmByUid = new Map<string, string>();
  for (const uid of allUids) {
    const vMap = vendorMonthPlan.get(uid);
    if (!vMap) continue;
    const paidMonths = Array.from(vMap.entries())
      .filter(([, v]) => v.subMrr + v.addonMrr > 0)
      .map(([m]) => m)
      .sort();
    if (paidMonths.length > 0) {
      firstPaidYmByUid.set(uid, paidMonths[0]);
    }
  }

  const waterfallsByMonth = new Map<string, SaaSMrrWaterfall>();
  const monthlyTrend: SaaSMonthlyMetricPoint[] = [];

  for (let i = 0; i < months.length; i += 1) {
    const ym = months[i];
    const prevYm = i > 0 ? months[i - 1] : addMonthsYm(ym, -1);

    let startingMrr = 0;
    let newMrr = 0;
    let expansionMrr = 0;
    let contractionMrr = 0;
    let churnedMrr = 0;
    let endingMrr = 0;
    let startingLogos = 0;
    let newLogos = 0;
    let churnedLogos = 0;
    let endingLogos = 0;

    for (const uid of allUids) {
      const mPrev = i > 0 ? getVendorMrr(uid, prevYm) : 0;
      const mCur = getVendorMrr(uid, ym);

      if (mPrev > 0) {
        startingMrr = round2(startingMrr + mPrev);
        startingLogos += 1;
      }
      if (mCur > 0) {
        endingMrr = round2(endingMrr + mCur);
        endingLogos += 1;
      }

      if (mPrev === 0 && mCur > 0) {
        newMrr = round2(newMrr + mCur);
        newLogos += 1;
      } else if (mPrev > 0 && mCur === 0) {
        churnedMrr = round2(churnedMrr + mPrev);
        churnedLogos += 1;
      } else if (mPrev > 0 && mCur > mPrev) {
        expansionMrr = round2(expansionMrr + (mCur - mPrev));
      } else if (mPrev > 0 && mCur < mPrev) {
        contractionMrr = round2(contractionMrr + (mPrev - mCur));
      }
    }

    const wf: SaaSMrrWaterfall = {
      period_ym: ym,
      starting_mrr_kes: startingMrr,
      new_mrr_kes: newMrr,
      expansion_mrr_kes: expansionMrr,
      contraction_mrr_kes: contractionMrr,
      churned_mrr_kes: churnedMrr,
      ending_mrr_kes: endingMrr,
      net_new_mrr_kes: round2(endingMrr - startingMrr),
      starting_active_logos: startingLogos,
      new_logos: newLogos,
      churned_logos: churnedLogos,
      ending_active_logos: endingLogos,
    };
    waterfallsByMonth.set(ym, wf);

    const logoChurnPct =
      startingLogos > 0 ? round2((churnedLogos / startingLogos) * 100) : 0;
    const revChurnPct =
      startingMrr > 0 ? round2(((churnedMrr + contractionMrr) / startingMrr) * 100) : 0;
    const grrPct =
      startingMrr > 0
        ? round2(clamp(((startingMrr - contractionMrr - churnedMrr) / startingMrr) * 100, 0, 100))
        : endingMrr > 0
          ? 100
          : 0;
    const nrrPct =
      startingMrr > 0
        ? round2(((startingMrr + expansionMrr - contractionMrr - churnedMrr) / startingMrr) * 100)
        : endingMrr > 0
          ? 100
          : 0;
    const growthPct =
      startingMrr > 0
        ? round2(((endingMrr - startingMrr) / startingMrr) * 100)
        : endingMrr > 0
          ? 100
          : 0;

    monthlyTrend.push({
      period_ym: ym,
      mrr_kes: endingMrr,
      arr_kes: round2(endingMrr * 12),
      mrr_growth_pct: growthPct,
      new_mrr_kes: newMrr,
      expansion_mrr_kes: expansionMrr,
      contraction_mrr_kes: contractionMrr,
      churned_mrr_kes: churnedMrr,
      grr_pct: grrPct,
      nrr_pct: nrrPct,
      logo_churn_pct: logoChurnPct,
      revenue_churn_pct: revChurnPct,
      active_logos: endingLogos,
    });
  }

  const latestWf = waterfallsByMonth.get(targetYm)!;
  const latestPoint = monthlyTrend[monthlyTrend.length - 1];

  const mrrKes = latestPoint.mrr_kes;
  const arrKes = round2(mrrKes * 12);
  const prevMrrKes = latestWf.starting_mrr_kes;
  const mrrGrowthKes = round2(mrrKes - prevMrrKes);
  const mrrGrowthPct = latestPoint.mrr_growth_pct;
  const arpaKes =
    latestWf.ending_active_logos > 0 ? round2(mrrKes / latestWf.ending_active_logos) : 0;

  // Snapshot fallback churn from downgraded/grace vendors if payment series lacks historical churn
  let snapshotDowngraded = 0;
  let snapshotTotalPaidPool = 0;
  for (const { ent } of entitlementsByUid.values()) {
    if (ent.is_paid_active && !ent.comped) snapshotTotalPaidPool += 1;
    else if (ent.downgrade_stage === 'downgraded' || ent.downgrade_stage === 'grace_period') {
      snapshotDowngraded += 1;
      snapshotTotalPaidPool += 1;
    }
  }
  const snapshotChurnPct =
    snapshotTotalPaidPool > 0 ? round2((snapshotDowngraded / snapshotTotalPaidPool) * 100) : 0;

  const effectiveLogoChurnPct =
    latestPoint.logo_churn_pct > 0 || latestWf.starting_active_logos > 0
      ? latestPoint.logo_churn_pct
      : snapshotChurnPct;
  const effectiveRevChurnPct =
    latestPoint.revenue_churn_pct > 0 || latestWf.starting_mrr_kes > 0
      ? latestPoint.revenue_churn_pct
      : snapshotChurnPct;

  // CAC = Field Agent Commissions (5220) + Acquisition Marketing Opex (5230 matching keywords) / Newly Acquired Paid Logos
  const isAcquisitionExpense = (ex: AdminSaasExpense): boolean => {
    if (ex.category_code === '5220') return true;
    if (ex.category_code === '5230') {
      return /(market|cac|acqui|campaign|promo|onboard|advert|referral)/i.test(
        `${ex.title} ${ex.notes || ''}`
      );
    }
    return false;
  };

  const periodAcqSpend = round2(
    opts.expenses
      .filter((e) => (e.expense_date || '').slice(0, 7) === targetYm && isAcquisitionExpense(e))
      .reduce((s, e) => s + Math.max(0, Number(e.amount_kes || 0)), 0)
  );
  const totalAcqSpend = round2(
    opts.expenses
      .filter((e) => isAcquisitionExpense(e))
      .reduce((s, e) => s + Math.max(0, Number(e.amount_kes || 0)), 0)
  );

  let cacSpendKes = periodAcqSpend;
  let newAcquiredLogos = latestWf.new_logos;
  if (newAcquiredLogos === 0 && totalAcqSpend > 0) {
    // Fallback to cumulative cohort acquisition if current month has 0 newly converted logos
    cacSpendKes = totalAcqSpend;
    newAcquiredLogos = firstPaidYmByUid.size;
  } else if (periodAcqSpend === 0 && totalAcqSpend > 0 && latestWf.new_logos > 0) {
    cacSpendKes = totalAcqSpend;
    newAcquiredLogos = Math.max(latestWf.new_logos, firstPaidYmByUid.size);
  }

  const cacKes = newAcquiredLogos > 0 ? round2(cacSpendKes / newAcquiredLogos) : 0;
  const monthlyChurnForLtv = Math.max(
    0.03,
    (effectiveRevChurnPct > 0 ? effectiveRevChurnPct : effectiveLogoChurnPct) / 100
  );
  const ltvKes = arpaKes > 0 ? round2(arpaKes / monthlyChurnForLtv) : 0;
  const ltvToCacRatio = cacKes > 0 && ltvKes > 0 ? round2(ltvKes / cacKes) : null;

  // Cohort retention table (last 8 cohorts up to targetYm)
  const cohortUids = new Map<string, string[]>();
  for (const [uid, cohortYm] of firstPaidYmByUid.entries()) {
    const arr = cohortUids.get(cohortYm) || [];
    arr.push(uid);
    cohortUids.set(cohortYm, arr);
  }
  const sortedCohorts = Array.from(cohortUids.keys()).sort().slice(-8);
  const cohorts: SaaSCohortRow[] = sortedCohorts.map((cohortYm) => {
    const uids = cohortUids.get(cohortYm) || [];
    const initialLogos = uids.length;
    const initialMrr = round2(uids.reduce((s, uid) => s + getVendorMrr(uid, cohortYm), 0));
    const maxOffset = Math.min(11, Math.max(0, diffMonthsYm(cohortYm, targetYm)));
    const periods: SaaSCohortPeriodCell[] = [];
    for (let offset = 0; offset <= maxOffset; offset += 1) {
      const pYm = addMonthsYm(cohortYm, offset);
      let retainedLogos = 0;
      let retainedMrr = 0;
      for (const uid of uids) {
        const m = getVendorMrr(uid, pYm);
        if (m > 0) {
          retainedLogos += 1;
          retainedMrr = round2(retainedMrr + m);
        }
      }
      periods.push({
        offset_month: offset,
        period_ym: pYm,
        retained_logos: retainedLogos,
        logo_retention_pct: initialLogos > 0 ? round2((retainedLogos / initialLogos) * 100) : 0,
        retained_mrr_kes: retainedMrr,
        revenue_retention_pct: initialMrr > 0 ? round2((retainedMrr / initialMrr) * 100) : 0,
      });
    }
    return {
      cohort_month: cohortYm,
      initial_logos: initialLogos,
      initial_mrr_kes: initialMrr,
      periods,
    };
  });

  // Renewal probability per paying / recently active vendor
  const vendorRenewals: VendorRenewalProbabilityRow[] = [];
  for (const [uid, info] of entitlementsByUid.entries()) {
    const paidHist = paidCountByUid.get(uid) || 0;
    const currentMrr = Math.max(getVendorMrr(uid, targetYm), info.monthlyEquivalentKes);
    const stage = info.ent.downgrade_stage;

    // Include paid vendors, grace/soft-warning, or previously paying downgraded vendors
    if (currentMrr <= 0 && paidHist === 0 && stage !== 'grace_period' && stage !== 'soft_warning') {
      continue;
    }

    const drivers: string[] = [];
    let prob = 68;
    if (paidHist >= 3) {
      prob += 16;
      drivers.push(`${paidHist} prior paid cycles`);
    } else if (paidHist === 2) {
      prob += 9;
      drivers.push('2 prior paid cycles');
    } else if (paidHist === 1) {
      drivers.push('1st paid cycle');
    }

    if (info.vendor.billing === 'annual') {
      prob += 8;
      drivers.push('Annual billing commitment');
    }
    if (info.vendor.skuCount >= 10) {
      prob += 6;
      drivers.push(`${info.vendor.skuCount} active SKUs`);
    } else if (info.vendor.skuCount === 0) {
      prob -= 14;
      drivers.push('0 SKUs onboarded');
    }
    if (info.vendor.staffCount >= 1) {
      prob += 4;
    }

    const failedCnt = failedCountByUid.get(uid) || 0;
    if (failedCnt > 0) {
      prob -= Math.min(24, failedCnt * 10);
      drivers.push(`${failedCnt} failed payment attempt(s)`);
    }

    if (stage === 'soft_warning') {
      prob -= 18;
      drivers.push('Renewal window nearing expiry');
    } else if (stage === 'grace_period') {
      prob -= 40;
      drivers.push('In overdue grace period');
    } else if (stage === 'downgraded') {
      prob = Math.min(prob - 48, 28);
      drivers.push('Already downgraded');
    }

    if (info.ent.comped) {
      prob = 92;
      drivers.push('Comped / partner grant');
    }

    const finalProb = clamp(Math.round(prob), 5, 97);
    const conf: 'LOW' | 'MEDIUM' | 'HIGH' =
      paidHist >= 3 || info.vendor.skuCount >= 10 ? 'HIGH' : paidHist >= 1 ? 'MEDIUM' : 'LOW';

    vendorRenewals.push({
      uid,
      username: info.vendor.username,
      shop_name: info.vendor.vendorProfile?.shop_name || info.vendor.username,
      tier: info.ent.effective_tier,
      billing: info.vendor.billing === 'annual' ? 'annual' : 'monthly',
      current_mrr_kes: currentMrr,
      paid_until: info.vendor.paidUntil || null,
      downgrade_stage: stage,
      renewal_probability_pct: finalProb,
      confidence_level: conf,
      risk_drivers: drivers.length > 0 ? drivers : ['Active standing'],
    });
  }

  vendorRenewals.sort((a, b) => {
    if (a.renewal_probability_pct !== b.renewal_probability_pct) {
      return a.renewal_probability_pct - b.renewal_probability_pct;
    }
    return b.current_mrr_kes - a.current_mrr_kes;
  });

  const renewalPool = vendorRenewals.filter((v) => v.current_mrr_kes > 0 || v.downgrade_stage === 'grace_period' || v.downgrade_stage === 'soft_warning');
  const logoWeightedPct =
    renewalPool.length > 0
      ? round2(
          renewalPool.reduce((s, v) => s + v.renewal_probability_pct, 0) / renewalPool.length
        )
      : 0;
  const totalPoolMrr = renewalPool.reduce((s, v) => s + v.current_mrr_kes, 0);
  const mrrWeightedPct =
    totalPoolMrr > 0
      ? round2(
          renewalPool.reduce((s, v) => s + v.current_mrr_kes * v.renewal_probability_pct, 0) /
            totalPoolMrr
        )
      : logoWeightedPct;

  const atRiskVendors = vendorRenewals.filter(
    (v) =>
      v.renewal_probability_pct < 65 ||
      v.downgrade_stage === 'grace_period' ||
      v.downgrade_stage === 'soft_warning'
  );
  const atRiskMrrKes = round2(atRiskVendors.reduce((s, v) => s + v.current_mrr_kes, 0));

  return {
    period_ym: targetYm,
    mrr_kes: mrrKes,
    arr_kes: arrKes,
    prev_mrr_kes: prevMrrKes,
    mrr_growth_kes: mrrGrowthKes,
    mrr_growth_pct: mrrGrowthPct,
    arpa_kes: arpaKes,
    cac_kes: cacKes,
    cac_spend_kes: cacSpendKes,
    new_acquired_logos: newAcquiredLogos,
    ltv_kes: ltvKes,
    ltv_to_cac_ratio: ltvToCacRatio,
    logo_churn_pct: effectiveLogoChurnPct,
    revenue_churn_pct: effectiveRevChurnPct,
    grr_pct: latestPoint.grr_pct,
    nrr_pct: latestPoint.nrr_pct,
    mrr_waterfall: latestWf,
    monthly_trend: monthlyTrend,
    cohorts,
    renewal_probability: {
      logo_weighted_pct: logoWeightedPct,
      mrr_weighted_pct: mrrWeightedPct,
      at_risk_mrr_kes: atRiskMrrKes,
      at_risk_count: atRiskVendors.length,
      vendors: vendorRenewals.slice(0, 60),
    },
  };
}
