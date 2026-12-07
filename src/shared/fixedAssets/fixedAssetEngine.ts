import {
  ASSET_DISPOSAL_GAIN_CODE,
  ASSET_DISPOSAL_LOSS_CODE,
  ASSET_IMPAIRMENT_LOSS_CODE,
  DEFERRED_TAX_ASSET_CODE,
  DEFERRED_TAX_EXPENSE_CODE,
  DEFERRED_TAX_LIABILITY_CODE,
  isValidIsoDate,
  JournalPostingError,
  LEASE_INTEREST_EXPENSE_CODE,
  LEASE_LIABILITY_CODE,
  makeJournalId,
  PPE_ACCUM_IMPAIRMENT_CODE,
  RETAINED_EARNINGS_CODE,
  REVALUATION_RESERVE_CODE,
  ROU_ACCUM_DEP_CODE,
  ROU_LEASE_ASSET_CODE,
  type PostingJournalInput,
  type PostingLineInput,
} from '../accounting/posting.ts';
import { periodYmFromDate } from '../erpAccounting.ts';

export type DepreciationMethod =
  | 'STRAIGHT_LINE'
  | 'REDUCING_BALANCE'
  | 'UNITS_OF_PRODUCTION'
  | 'NONE';

export type FixedAssetStatus =
  | 'ACTIVE'
  | 'FULLY_DEPRECIATED'
  | 'DISPOSED'
  | 'IMPAIRED';

export type LeaseFrequency = 'monthly' | 'quarterly';

export interface FixedAssetRuleRow {
  id: string;
  business_id: string;
  rule_code: string;
  rule_name: string;
  numeric_value: number;
  effective_from: string;
  effective_to?: string | null;
  verification_status: 'VERIFIED' | 'NEEDS_VERIFICATION';
  active: number | boolean;
  note?: string | null;
}

export interface FixedAssetCategoryRow {
  id: string;
  business_id: string;
  code: string;
  name: string;
  default_method: DepreciationMethod;
  default_life_months: number;
  default_rb_rate_bps: number;
  tax_allowance_rate_bps: number;
  asset_account_code: string;
  accum_dep_account_code: string;
  dep_expense_account_code: string;
  verification_status: 'VERIFIED' | 'NEEDS_VERIFICATION';
  active: number | boolean;
}

export interface FixedAssetLocationRow {
  id: string;
  business_id: string;
  branch_id: string;
  code: string;
  name: string;
  custodian?: string | null;
  active: number | boolean;
}

export interface FixedAssetEntityRow {
  id: string;
  business_id: string;
  branch_id: string;
  asset_code?: string | null;
  serial_no?: string | null;
  name: string;
  asset_category: string;
  category_id?: string | null;
  location_id?: string | null;
  purchase_date: string;
  in_service_date?: string | null;
  depreciation_method: DepreciationMethod;
  reducing_balance_rate_bps: number;
  total_estimated_units: number;
  units_produced_total: number;
  cost_minor: number;
  salvage_value_minor: number;
  useful_life_months: number;
  accumulated_dep_minor: number;
  net_revaluation_minor: number;
  revaluation_reserve_minor: number;
  impairment_loss_minor: number;
  carrying_amount_minor: number;
  tax_wdv_minor: number;
  last_depreciated_ym?: string | null;
  status: FixedAssetStatus;
  asset_account_code: string;
  accum_dep_account_code: string;
  dep_expense_account_code: string;
  disposal_date?: string | null;
  disposal_proceeds_minor?: number;
  disposal_gain_loss_minor?: number;
}

export interface LeaseEntityRow {
  id: string;
  business_id: string;
  branch_id: string;
  location_id?: string | null;
  lease_code: string;
  lessor_name: string;
  asset_description: string;
  start_date: string;
  term_months: number;
  payment_frequency: LeaseFrequency;
  payment_minor: number;
  discount_rate_bps: number;
  initial_direct_costs_minor: number;
  initial_rou_minor: number;
  initial_liability_minor: number;
  rou_accum_dep_minor: number;
  liability_balance_minor: number;
  status: 'ACTIVE' | 'COMPLETED' | 'TERMINATED';
  verification_status: 'VERIFIED' | 'NEEDS_VERIFICATION';
}

export interface LeaseScheduleLineGenerated {
  seq: number;
  period_ym: string;
  due_date: string;
  opening_liability_minor: number;
  payment_minor: number;
  interest_minor: number;
  principal_minor: number;
  closing_liability_minor: number;
  rou_dep_minor: number;
}

export interface FixedAssetSettingsRow {
  business_id: string;
  deferred_tax_enabled: number | boolean;
  revaluation_model_enabled: number | boolean;
  auto_monthly_dep_job: number | boolean;
}

export function resolveEffectiveFixedAssetRule(
  rules: readonly FixedAssetRuleRow[],
  ruleCode: string,
  asOfDate: string
): FixedAssetRuleRow | null {
  const dateKey = String(asOfDate || '').slice(0, 10);
  const matching = rules
    .filter((r) => {
      if (r.rule_code !== ruleCode) return false;
      const isActive = typeof r.active === 'boolean' ? r.active : Number(r.active) !== 0;
      if (!isActive) return false;
      if (r.effective_from && dateKey < r.effective_from.slice(0, 10)) return false;
      if (r.effective_to && dateKey > r.effective_to.slice(0, 10)) return false;
      return true;
    })
    .sort((a, b) => b.effective_from.localeCompare(a.effective_from));
  return matching[0] ?? null;
}

export function computeAssetGrossCarryingMinor(asset: {
  cost_minor: number;
  net_revaluation_minor?: number;
}): number {
  return Math.max(
    0,
    Math.trunc(Number(asset.cost_minor || 0)) + Math.trunc(Number(asset.net_revaluation_minor || 0))
  );
}

export function computeAssetCarryingAmountMinor(asset: {
  cost_minor: number;
  net_revaluation_minor?: number;
  accumulated_dep_minor?: number;
  impairment_loss_minor?: number;
}): number {
  const gross = computeAssetGrossCarryingMinor(asset);
  const accumDep = Math.max(0, Math.trunc(Number(asset.accumulated_dep_minor || 0)));
  const imp = Math.max(0, Math.trunc(Number(asset.impairment_loss_minor || 0)));
  return Math.max(0, gross - accumDep - imp);
}

export function addMonthsToIsoDate(isoDate: string, monthsToAdd: number): string {
  const clean = String(isoDate || '').slice(0, 10);
  if (!isValidIsoDate(clean)) {
    throw new JournalPostingError('INVALID_DATE', `Invalid ISO date '${isoDate}'.`, 400);
  }
  const [y, m, d] = clean.split('-').map((n) => Number.parseInt(n, 10));
  const totalMonths = y * 12 + (m - 1) + Math.trunc(monthsToAdd);
  const targetY = Math.floor(totalMonths / 12);
  const targetM = totalMonths % 12;
  const maxDay = new Date(Date.UTC(targetY, targetM + 1, 0)).getUTCDate();
  const safeDay = Math.max(1, Math.min(maxDay, d));
  return new Date(Date.UTC(targetY, targetM, safeDay)).toISOString().slice(0, 10);
}

export function periodEndIsoDate(periodYm: string): string {
  if (!/^\d{4}-\d{2}$/.test(periodYm)) {
    throw new JournalPostingError('INVALID_DATE', `Invalid period_ym '${periodYm}'.`, 400);
  }
  const [y, m] = periodYm.split('-').map((n) => Number.parseInt(n, 10));
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${periodYm}-${String(lastDay).padStart(2, '0')}`;
}

export function monthsElapsedBetweenYm(startDate: string, periodYm: string): number {
  const startYm = periodYmFromDate(startDate);
  const [sy, sm] = startYm.split('-').map((n) => Number.parseInt(n, 10));
  const [py, pm] = periodYm.split('-').map((n) => Number.parseInt(n, 10));
  return (py - sy) * 12 + (pm - sm);
}

export function computeMonthlyDepreciationMinor(opts: {
  asset: FixedAssetEntityRow;
  periodYm: string;
  periodUnits?: number;
  ruleFallbackRbRateBps?: number;
}): {
  depreciation_minor: number;
  opening_nbv_minor: number;
  closing_nbv_minor: number;
  units_used: number;
  fully_depreciated: boolean;
} {
  const { asset } = opts;
  const openingNbv = computeAssetCarryingAmountMinor(asset);
  const salvageMinor = Math.max(0, Math.trunc(Number(asset.salvage_value_minor || 0)));

  if (
    asset.status === 'DISPOSED' ||
    asset.status === 'FULLY_DEPRECIATED' ||
    asset.depreciation_method === 'NONE'
  ) {
    return {
      depreciation_minor: 0,
      opening_nbv_minor: openingNbv,
      closing_nbv_minor: openingNbv,
      units_used: 0,
      fully_depreciated: asset.status === 'FULLY_DEPRECIATED',
    };
  }

  const inServiceDate = (asset.in_service_date || asset.purchase_date).slice(0, 10);
  const startYm = periodYmFromDate(inServiceDate);
  if (opts.periodYm < startYm) {
    return {
      depreciation_minor: 0,
      opening_nbv_minor: openingNbv,
      closing_nbv_minor: openingNbv,
      units_used: 0,
      fully_depreciated: false,
    };
  }

  const depreciableCeiling = Math.max(0, openingNbv - salvageMinor);
  if (depreciableCeiling <= 0) {
    return {
      depreciation_minor: 0,
      opening_nbv_minor: openingNbv,
      closing_nbv_minor: openingNbv,
      units_used: 0,
      fully_depreciated: true,
    };
  }

  let rawDep = 0;
  let unitsUsed = 0;

  if (asset.depreciation_method === 'STRAIGHT_LINE') {
    const lifeMonths = Math.max(1, Math.trunc(Number(asset.useful_life_months || 36)));
    const grossCarrying = computeAssetGrossCarryingMinor(asset);
    const totalDepreciableAfterImp = Math.max(
      0,
      grossCarrying - salvageMinor - Math.max(0, Math.trunc(Number(asset.impairment_loss_minor || 0)))
    );
    const monthlyStd = Math.round(totalDepreciableAfterImp / lifeMonths);
    const elapsed = monthsElapsedBetweenYm(inServiceDate, opts.periodYm);
    if (elapsed >= lifeMonths - 1) {
      rawDep = depreciableCeiling;
    } else {
      rawDep = monthlyStd > 0 ? monthlyStd : Math.min(1, depreciableCeiling);
    }
  } else if (asset.depreciation_method === 'REDUCING_BALANCE') {
    const rateBps =
      Math.trunc(Number(asset.reducing_balance_rate_bps || 0)) ||
      Math.trunc(Number(opts.ruleFallbackRbRateBps || 0));
    if (rateBps <= 0) {
      throw new JournalPostingError(
        'MISSING_SOURCE_REFERENCE',
        `Reducing-balance asset '${asset.name}' requires reducing_balance_rate_bps > 0.`,
        400
      );
    }
    rawDep = Math.round((openingNbv * rateBps) / (10_000 * 12));
    if (rawDep === 0 && depreciableCeiling > 0 && rateBps > 0) {
      rawDep = 1;
    }
  } else if (asset.depreciation_method === 'UNITS_OF_PRODUCTION') {
    const totalEstUnits = Math.max(0, Math.trunc(Number(asset.total_estimated_units || 0)));
    const producedBefore = Math.max(0, Math.trunc(Number(asset.units_produced_total || 0)));
    unitsUsed = Math.max(0, Math.trunc(Number(opts.periodUnits || 0)));
    if (totalEstUnits <= 0) {
      throw new JournalPostingError(
        'MISSING_SOURCE_REFERENCE',
        `Units-of-production asset '${asset.name}' requires total_estimated_units > 0.`,
        400
      );
    }
    if (unitsUsed <= 0) {
      rawDep = 0;
    } else if (producedBefore + unitsUsed >= totalEstUnits) {
      rawDep = depreciableCeiling;
    } else {
      const remainingUnits = Math.max(1, totalEstUnits - producedBefore);
      rawDep = Math.round((depreciableCeiling * unitsUsed) / remainingUnits);
    }
  }

  const depMinor = Math.max(0, Math.min(depreciableCeiling, rawDep));
  const closingNbv = openingNbv - depMinor;
  const fullyDep = closingNbv <= salvageMinor;

  return {
    depreciation_minor: depMinor,
    opening_nbv_minor: openingNbv,
    closing_nbv_minor: closingNbv,
    units_used: unitsUsed,
    fully_depreciated: fullyDep,
  };
}

export function buildAssetAcquisitionJournalInput(opts: {
  journalId?: string;
  business_id: string;
  branch_id: string;
  asset_id: string;
  asset_name: string;
  purchase_date: string;
  cost_minor: number;
  asset_account_code?: string;
  funding_account_code: string;
  created_by?: string;
  created_at?: string;
}): PostingJournalInput {
  const costMinor = Math.trunc(Number(opts.cost_minor || 0));
  if (!Number.isInteger(costMinor) || costMinor <= 0) {
    throw new JournalPostingError(
      'UNBALANCED_JOURNAL',
      'Asset cost_minor must be a positive integer.',
      400
    );
  }
  const assetAcct = (opts.asset_account_code || '1500').trim();
  const fundingAcct = opts.funding_account_code.trim();
  return {
    id: opts.journalId || makeJournalId('j_fa_acq'),
    business_id: opts.business_id,
    branch_id: opts.branch_id,
    entry_date: opts.purchase_date.slice(0, 10),
    source_type: 'FIXED_ASSET_ACQ',
    source_id: opts.asset_id,
    memo: `Capitalize Fixed Asset: ${opts.asset_name}`.slice(0, 200),
    created_by: opts.created_by,
    created_at: opts.created_at,
    lines: [
      {
        account_code: assetAcct,
        branch_id: opts.branch_id,
        debit_minor: costMinor,
        credit_minor: 0,
        line_memo: `Acquire ${opts.asset_name}`.slice(0, 140),
        dimension_tag: `asset:${opts.asset_id}`,
      },
      {
        account_code: fundingAcct,
        branch_id: opts.branch_id,
        debit_minor: 0,
        credit_minor: costMinor,
        line_memo: `Funding for ${opts.asset_name}`.slice(0, 140),
        dimension_tag: `asset:${opts.asset_id}`,
      },
    ],
  };
}

export function buildAssetDepreciationJournalInput(opts: {
  journalId?: string;
  business_id: string;
  branch_id: string;
  asset_id: string;
  asset_name: string;
  period_ym: string;
  entry_date?: string;
  depreciation_minor: number;
  dep_expense_account_code?: string;
  accum_dep_account_code?: string;
  created_by?: string;
  created_at?: string;
}): PostingJournalInput {
  const depMinor = Math.trunc(Number(opts.depreciation_minor || 0));
  if (!Number.isInteger(depMinor) || depMinor <= 0) {
    throw new JournalPostingError(
      'UNBALANCED_JOURNAL',
      'Depreciation amount_minor must be a positive integer.',
      400
    );
  }
  const entryDate = opts.entry_date || periodEndIsoDate(opts.period_ym);
  return {
    id: opts.journalId || makeJournalId('j_fa_dep'),
    business_id: opts.business_id,
    branch_id: opts.branch_id,
    entry_date: entryDate,
    source_type: 'DEPRECIATION',
    source_id: opts.asset_id,
    memo: `Monthly Depreciation ${opts.period_ym}: ${opts.asset_name}`.slice(0, 200),
    entry_kind: 'ADJUSTING',
    created_by: opts.created_by,
    created_at: opts.created_at,
    lines: [
      {
        account_code: (opts.dep_expense_account_code || '5240').trim(),
        branch_id: opts.branch_id,
        debit_minor: depMinor,
        credit_minor: 0,
        line_memo: `Depreciation (${opts.period_ym}) ${opts.asset_name}`.slice(0, 140),
        dimension_tag: `asset:${opts.asset_id}`,
      },
      {
        account_code: (opts.accum_dep_account_code || '1510').trim(),
        branch_id: opts.branch_id,
        debit_minor: 0,
        credit_minor: depMinor,
        line_memo: `Accumulated Dep (${opts.period_ym}) ${opts.asset_name}`.slice(0, 140),
        dimension_tag: `asset:${opts.asset_id}`,
      },
    ],
  };
}

export function computeRevaluationAdjustment(opts: {
  asset: FixedAssetEntityRow;
  fair_value_minor: number;
}): {
  carrying_before_minor: number;
  fair_value_minor: number;
  delta_minor: number;
  impairment_reversal_minor: number;
  reserve_delta_minor: number;
  pnl_loss_minor: number;
  gross_asset_adjustment_minor: number;
  new_net_revaluation_minor: number;
  new_revaluation_reserve_minor: number;
  new_impairment_loss_minor: number;
} {
  const fairValueMinor = Math.trunc(Number(opts.fair_value_minor || 0));
  if (!Number.isInteger(fairValueMinor) || fairValueMinor < 0) {
    throw new JournalPostingError(
      'UNBALANCED_JOURNAL',
      'Revaluation fair_value_minor must be a non-negative integer.',
      400
    );
  }
  const carryingBefore = computeAssetCarryingAmountMinor(opts.asset);
  const delta = fairValueMinor - carryingBefore;
  const currentReserve = Math.max(0, Math.trunc(Number(opts.asset.revaluation_reserve_minor || 0)));
  const currentImp = Math.max(0, Math.trunc(Number(opts.asset.impairment_loss_minor || 0)));
  const currentNetReval = Math.trunc(Number(opts.asset.net_revaluation_minor || 0));

  if (delta === 0) {
    return {
      carrying_before_minor: carryingBefore,
      fair_value_minor: fairValueMinor,
      delta_minor: 0,
      impairment_reversal_minor: 0,
      reserve_delta_minor: 0,
      pnl_loss_minor: 0,
      gross_asset_adjustment_minor: 0,
      new_net_revaluation_minor: currentNetReval,
      new_revaluation_reserve_minor: currentReserve,
      new_impairment_loss_minor: currentImp,
    };
  }

  if (delta > 0) {
    const impReversal = Math.min(delta, currentImp);
    const surplusGain = delta - impReversal;
    return {
      carrying_before_minor: carryingBefore,
      fair_value_minor: fairValueMinor,
      delta_minor: delta,
      impairment_reversal_minor: impReversal,
      reserve_delta_minor: surplusGain,
      pnl_loss_minor: 0,
      gross_asset_adjustment_minor: surplusGain,
      new_net_revaluation_minor: currentNetReval + surplusGain,
      new_revaluation_reserve_minor: currentReserve + surplusGain,
      new_impairment_loss_minor: currentImp - impReversal,
    };
  }

  // Downward revaluation
  const deficit = -delta;
  const reserveAbsorbed = Math.min(deficit, currentReserve);
  const pnlLoss = deficit - reserveAbsorbed;

  return {
    carrying_before_minor: carryingBefore,
    fair_value_minor: fairValueMinor,
    delta_minor: delta,
    impairment_reversal_minor: 0,
    reserve_delta_minor: -reserveAbsorbed,
    pnl_loss_minor: pnlLoss,
    gross_asset_adjustment_minor: -deficit,
    new_net_revaluation_minor: currentNetReval - deficit,
    new_revaluation_reserve_minor: currentReserve - reserveAbsorbed,
    new_impairment_loss_minor: currentImp,
  };
}

export function buildAssetRevaluationJournalInput(opts: {
  journalId?: string;
  asset: FixedAssetEntityRow;
  reval_date: string;
  fair_value_minor: number;
  reason?: string;
  created_by?: string;
  created_at?: string;
}): {
  calc: ReturnType<typeof computeRevaluationAdjustment>;
  journal: PostingJournalInput | null;
} {
  const calc = computeRevaluationAdjustment({
    asset: opts.asset,
    fair_value_minor: opts.fair_value_minor,
  });

  if (calc.delta_minor === 0) {
    return { calc, journal: null };
  }

  const lines: PostingLineInput[] = [];
  const assetAcct = (opts.asset.asset_account_code || '1500').trim();
  const branchId = opts.asset.branch_id || 'main';
  const dim = `asset:${opts.asset.id}`;

  if (calc.delta_minor > 0) {
    if (calc.impairment_reversal_minor > 0) {
      lines.push(
        {
          account_code: PPE_ACCUM_IMPAIRMENT_CODE,
          branch_id: branchId,
          debit_minor: calc.impairment_reversal_minor,
          credit_minor: 0,
          line_memo: `Reverse prior impairment: ${opts.asset.name}`.slice(0, 140),
          dimension_tag: dim,
        },
        {
          account_code: ASSET_DISPOSAL_GAIN_CODE,
          branch_id: branchId,
          debit_minor: 0,
          credit_minor: calc.impairment_reversal_minor,
          line_memo: `Impairment reversal income: ${opts.asset.name}`.slice(0, 140),
          dimension_tag: dim,
        }
      );
    }
    if (calc.reserve_delta_minor > 0) {
      lines.push(
        {
          account_code: assetAcct,
          branch_id: branchId,
          debit_minor: calc.reserve_delta_minor,
          credit_minor: 0,
          line_memo: `Upward revaluation: ${opts.asset.name}`.slice(0, 140),
          dimension_tag: dim,
        },
        {
          account_code: REVALUATION_RESERVE_CODE,
          branch_id: branchId,
          debit_minor: 0,
          credit_minor: calc.reserve_delta_minor,
          line_memo: `Revaluation surplus reserve: ${opts.asset.name}`.slice(0, 140),
          dimension_tag: dim,
        }
      );
    }
  } else {
    const deficit = -calc.delta_minor;
    const reserveUsed = -calc.reserve_delta_minor;
    if (reserveUsed > 0) {
      lines.push({
        account_code: REVALUATION_RESERVE_CODE,
        branch_id: branchId,
        debit_minor: reserveUsed,
        credit_minor: 0,
        line_memo: `Draw revaluation reserve: ${opts.asset.name}`.slice(0, 140),
        dimension_tag: dim,
      });
    }
    if (calc.pnl_loss_minor > 0) {
      lines.push({
        account_code: ASSET_IMPAIRMENT_LOSS_CODE,
        branch_id: branchId,
        debit_minor: calc.pnl_loss_minor,
        credit_minor: 0,
        line_memo: `Downward revaluation loss: ${opts.asset.name}`.slice(0, 140),
        dimension_tag: dim,
      });
    }
    lines.push({
      account_code: assetAcct,
      branch_id: branchId,
      debit_minor: 0,
      credit_minor: deficit,
      line_memo: `Write down carrying cost: ${opts.asset.name}`.slice(0, 140),
      dimension_tag: dim,
    });
  }

  return {
    calc,
    journal: {
      id: opts.journalId || makeJournalId('j_fa_rev'),
      business_id: opts.asset.business_id,
      branch_id: branchId,
      entry_date: opts.reval_date.slice(0, 10),
      source_type: 'FIXED_ASSET_REVAL',
      source_id: opts.asset.id,
      memo: `Revaluation (${opts.asset.name})${opts.reason ? `: ${opts.reason}` : ''}`.slice(0, 200),
      entry_kind: 'ADJUSTING',
      created_by: opts.created_by,
      created_at: opts.created_at,
      lines,
    },
  };
}

export function computeImpairmentTest(opts: {
  asset: FixedAssetEntityRow;
  recoverable_amount_minor: number;
  allow_reversal?: boolean;
}): {
  carrying_before_minor: number;
  recoverable_amount_minor: number;
  outcome: 'NO_IMPAIRMENT' | 'IMPAIRED' | 'REVERSED';
  impairment_loss_delta_minor: number;
  reserve_absorbed_minor: number;
  pnl_impact_minor: number;
  new_impairment_loss_minor: number;
  new_revaluation_reserve_minor: number;
  carrying_after_minor: number;
} {
  const recoverable = Math.trunc(Number(opts.recoverable_amount_minor || 0));
  if (!Number.isInteger(recoverable) || recoverable < 0) {
    throw new JournalPostingError(
      'UNBALANCED_JOURNAL',
      'Recoverable amount must be a non-negative integer minor amount.',
      400
    );
  }
  const carryingBefore = computeAssetCarryingAmountMinor(opts.asset);
  const currentImp = Math.max(0, Math.trunc(Number(opts.asset.impairment_loss_minor || 0)));
  const currentReserve = Math.max(0, Math.trunc(Number(opts.asset.revaluation_reserve_minor || 0)));

  if (recoverable < carryingBefore) {
    const loss = carryingBefore - recoverable;
    const reserveUsed = Math.min(loss, currentReserve);
    const pnlLoss = loss - reserveUsed;
    return {
      carrying_before_minor: carryingBefore,
      recoverable_amount_minor: recoverable,
      outcome: 'IMPAIRED',
      impairment_loss_delta_minor: loss,
      reserve_absorbed_minor: reserveUsed,
      pnl_impact_minor: -pnlLoss,
      new_impairment_loss_minor: currentImp + loss,
      new_revaluation_reserve_minor: currentReserve - reserveUsed,
      carrying_after_minor: recoverable,
    };
  }

  if (opts.allow_reversal && recoverable > carryingBefore && currentImp > 0) {
    const reversal = Math.min(currentImp, recoverable - carryingBefore);
    return {
      carrying_before_minor: carryingBefore,
      recoverable_amount_minor: recoverable,
      outcome: 'REVERSED',
      impairment_loss_delta_minor: -reversal,
      reserve_absorbed_minor: 0,
      pnl_impact_minor: reversal,
      new_impairment_loss_minor: currentImp - reversal,
      new_revaluation_reserve_minor: currentReserve,
      carrying_after_minor: carryingBefore + reversal,
    };
  }

  return {
    carrying_before_minor: carryingBefore,
    recoverable_amount_minor: recoverable,
    outcome: 'NO_IMPAIRMENT',
    impairment_loss_delta_minor: 0,
    reserve_absorbed_minor: 0,
    pnl_impact_minor: 0,
    new_impairment_loss_minor: currentImp,
    new_revaluation_reserve_minor: currentReserve,
    carrying_after_minor: carryingBefore,
  };
}

export function buildAssetImpairmentJournalInput(opts: {
  journalId?: string;
  asset: FixedAssetEntityRow;
  test_date: string;
  recoverable_amount_minor: number;
  allow_reversal?: boolean;
  notes?: string;
  created_by?: string;
  created_at?: string;
}): {
  calc: ReturnType<typeof computeImpairmentTest>;
  journal: PostingJournalInput | null;
} {
  const calc = computeImpairmentTest({
    asset: opts.asset,
    recoverable_amount_minor: opts.recoverable_amount_minor,
    allow_reversal: opts.allow_reversal,
  });

  if (calc.outcome === 'NO_IMPAIRMENT') {
    return { calc, journal: null };
  }

  const branchId = opts.asset.branch_id || 'main';
  const dim = `asset:${opts.asset.id}`;
  const lines: PostingLineInput[] = [];

  if (calc.outcome === 'IMPAIRED') {
    const loss = calc.impairment_loss_delta_minor;
    const pnlLoss = -calc.pnl_impact_minor;
    if (calc.reserve_absorbed_minor > 0) {
      lines.push({
        account_code: REVALUATION_RESERVE_CODE,
        branch_id: branchId,
        debit_minor: calc.reserve_absorbed_minor,
        credit_minor: 0,
        line_memo: `Impairment offset against revaluation reserve`.slice(0, 140),
        dimension_tag: dim,
      });
    }
    if (pnlLoss > 0) {
      lines.push({
        account_code: ASSET_IMPAIRMENT_LOSS_CODE,
        branch_id: branchId,
        debit_minor: pnlLoss,
        credit_minor: 0,
        line_memo: `Impairment loss: ${opts.asset.name}`.slice(0, 140),
        dimension_tag: dim,
      });
    }
    lines.push({
      account_code: PPE_ACCUM_IMPAIRMENT_CODE,
      branch_id: branchId,
      debit_minor: 0,
      credit_minor: loss,
      line_memo: `Accumulated impairment: ${opts.asset.name}`.slice(0, 140),
      dimension_tag: dim,
    });
  } else {
    const rev = -calc.impairment_loss_delta_minor;
    lines.push(
      {
        account_code: PPE_ACCUM_IMPAIRMENT_CODE,
        branch_id: branchId,
        debit_minor: rev,
        credit_minor: 0,
        line_memo: `Impairment reversal: ${opts.asset.name}`.slice(0, 140),
        dimension_tag: dim,
      },
      {
        account_code: ASSET_DISPOSAL_GAIN_CODE,
        branch_id: branchId,
        debit_minor: 0,
        credit_minor: rev,
        line_memo: `Impairment recovery income: ${opts.asset.name}`.slice(0, 140),
        dimension_tag: dim,
      }
    );
  }

  return {
    calc,
    journal: {
      id: opts.journalId || makeJournalId('j_fa_imp'),
      business_id: opts.asset.business_id,
      branch_id: branchId,
      entry_date: opts.test_date.slice(0, 10),
      source_type: 'FIXED_ASSET_IMPAIRMENT',
      source_id: opts.asset.id,
      memo: `Impairment ${calc.outcome} (${opts.asset.name})${opts.notes ? `: ${opts.notes}` : ''}`.slice(0, 200),
      entry_kind: 'ADJUSTING',
      created_by: opts.created_by,
      created_at: opts.created_at,
      lines,
    },
  };
}

export function computeAssetDisposal(opts: {
  asset: FixedAssetEntityRow;
  proceeds_minor: number;
}): {
  gross_carrying_minor: number;
  accumulated_dep_minor: number;
  impairment_loss_minor: number;
  carrying_amount_minor: number;
  proceeds_minor: number;
  gain_loss_minor: number;
  reserve_release_minor: number;
} {
  const proceedsMinor = Math.trunc(Number(opts.proceeds_minor || 0));
  if (!Number.isInteger(proceedsMinor) || proceedsMinor < 0) {
    throw new JournalPostingError(
      'UNBALANCED_JOURNAL',
      'Disposal proceeds_minor must be a non-negative integer.',
      400
    );
  }
  if (opts.asset.status === 'DISPOSED') {
    throw new JournalPostingError(
      'DUPLICATE_IDEMPOTENCY_KEY',
      `Fixed asset '${opts.asset.name}' is already disposed.`,
      409
    );
  }
  const gross = computeAssetGrossCarryingMinor(opts.asset);
  const accumDep = Math.max(0, Math.trunc(Number(opts.asset.accumulated_dep_minor || 0)));
  const imp = Math.max(0, Math.trunc(Number(opts.asset.impairment_loss_minor || 0)));
  const carrying = Math.max(0, gross - accumDep - imp);
  const reserve = Math.max(0, Math.trunc(Number(opts.asset.revaluation_reserve_minor || 0)));

  return {
    gross_carrying_minor: gross,
    accumulated_dep_minor: accumDep,
    impairment_loss_minor: imp,
    carrying_amount_minor: carrying,
    proceeds_minor: proceedsMinor,
    gain_loss_minor: proceedsMinor - carrying,
    reserve_release_minor: reserve,
  };
}

export function buildAssetDisposalJournalInput(opts: {
  journalId?: string;
  asset: FixedAssetEntityRow;
  disposal_date: string;
  proceeds_minor: number;
  proceeds_account_code?: string;
  notes?: string;
  created_by?: string;
  created_at?: string;
}): {
  calc: ReturnType<typeof computeAssetDisposal>;
  journal: PostingJournalInput;
} {
  const calc = computeAssetDisposal({
    asset: opts.asset,
    proceeds_minor: opts.proceeds_minor,
  });
  const branchId = opts.asset.branch_id || 'main';
  const dim = `asset:${opts.asset.id}`;
  const proceedsAcct = (opts.proceeds_account_code || '1030').trim();
  const assetAcct = (opts.asset.asset_account_code || '1500').trim();
  const accumAcct = (opts.asset.accum_dep_account_code || '1510').trim();

  const lines: PostingLineInput[] = [];

  if (calc.proceeds_minor > 0) {
    lines.push({
      account_code: proceedsAcct,
      branch_id: branchId,
      debit_minor: calc.proceeds_minor,
      credit_minor: 0,
      line_memo: `Disposal proceeds: ${opts.asset.name}`.slice(0, 140),
      dimension_tag: dim,
    });
  }
  if (calc.accumulated_dep_minor > 0) {
    lines.push({
      account_code: accumAcct,
      branch_id: branchId,
      debit_minor: calc.accumulated_dep_minor,
      credit_minor: 0,
      line_memo: `Derecognize accum dep: ${opts.asset.name}`.slice(0, 140),
      dimension_tag: dim,
    });
  }
  if (calc.impairment_loss_minor > 0) {
    lines.push({
      account_code: PPE_ACCUM_IMPAIRMENT_CODE,
      branch_id: branchId,
      debit_minor: calc.impairment_loss_minor,
      credit_minor: 0,
      line_memo: `Derecognize impairment: ${opts.asset.name}`.slice(0, 140),
      dimension_tag: dim,
    });
  }
  if (calc.gross_carrying_minor > 0) {
    lines.push({
      account_code: assetAcct,
      branch_id: branchId,
      debit_minor: 0,
      credit_minor: calc.gross_carrying_minor,
      line_memo: `Derecognize asset cost: ${opts.asset.name}`.slice(0, 140),
      dimension_tag: dim,
    });
  }
  if (calc.gain_loss_minor > 0) {
    lines.push({
      account_code: ASSET_DISPOSAL_GAIN_CODE,
      branch_id: branchId,
      debit_minor: 0,
      credit_minor: calc.gain_loss_minor,
      line_memo: `Gain on disposal: ${opts.asset.name}`.slice(0, 140),
      dimension_tag: dim,
    });
  } else if (calc.gain_loss_minor < 0) {
    lines.push({
      account_code: ASSET_DISPOSAL_LOSS_CODE,
      branch_id: branchId,
      debit_minor: -calc.gain_loss_minor,
      credit_minor: 0,
      line_memo: `Loss on disposal: ${opts.asset.name}`.slice(0, 140),
      dimension_tag: dim,
    });
  }

  // IAS 16: Transfer remaining revaluation surplus to retained earnings directly in equity on disposal
  if (calc.reserve_release_minor > 0) {
    lines.push(
      {
        account_code: REVALUATION_RESERVE_CODE,
        branch_id: branchId,
        debit_minor: calc.reserve_release_minor,
        credit_minor: 0,
        line_memo: `Transfer revaluation surplus on disposal`.slice(0, 140),
        dimension_tag: dim,
      },
      {
        account_code: RETAINED_EARNINGS_CODE,
        branch_id: branchId,
        debit_minor: 0,
        credit_minor: calc.reserve_release_minor,
        line_memo: `Realized revaluation surplus from ${opts.asset.name}`.slice(0, 140),
        dimension_tag: dim,
      }
    );
  }

  return {
    calc,
    journal: {
      id: opts.journalId || makeJournalId('j_fa_disp'),
      business_id: opts.asset.business_id,
      branch_id: branchId,
      entry_date: opts.disposal_date.slice(0, 10),
      source_type: 'FIXED_ASSET_DISPOSAL',
      source_id: opts.asset.id,
      memo: `Dispose Fixed Asset (${opts.asset.name})${opts.notes ? `: ${opts.notes}` : ''}`.slice(0, 200),
      created_by: opts.created_by,
      created_at: opts.created_at,
      lines,
    },
  };
}

export function generateProjectedDepreciationSchedule(opts: {
  asset: FixedAssetEntityRow;
  startPeriodYm: string;
  horizonMonths?: number;
  ruleFallbackRbRateBps?: number;
}): Array<{
  period_ym: string;
  opening_nbv_minor: number;
  depreciation_minor: number;
  closing_nbv_minor: number;
}> {
  const horizon = Math.max(1, Math.min(120, Math.trunc(Number(opts.horizonMonths || 12))));
  const rows: Array<{
    period_ym: string;
    opening_nbv_minor: number;
    depreciation_minor: number;
    closing_nbv_minor: number;
  }> = [];

  if (opts.asset.status === 'DISPOSED' || opts.asset.depreciation_method === 'NONE') {
    return rows;
  }

  let simAsset: FixedAssetEntityRow = { ...opts.asset };
  const [sy, sm] = opts.startPeriodYm.split('-').map((n) => Number.parseInt(n, 10));

  for (let i = 0; i < horizon; i += 1) {
    const totalM = sy * 12 + (sm - 1) + i;
    const py = Math.floor(totalM / 12);
    const pm = (totalM % 12) + 1;
    const periodYm = `${py}-${String(pm).padStart(2, '0')}`;

    const step = computeMonthlyDepreciationMinor({
      asset: simAsset,
      periodYm,
      periodUnits:
        simAsset.depreciation_method === 'UNITS_OF_PRODUCTION'
          ? Math.max(
              0,
              Math.round(
                (simAsset.total_estimated_units - simAsset.units_produced_total) /
                  Math.max(1, horizon - i)
              )
            )
          : undefined,
      ruleFallbackRbRateBps: opts.ruleFallbackRbRateBps,
    });

    if (step.depreciation_minor <= 0 && step.fully_depreciated) {
      break;
    }

    rows.push({
      period_ym: periodYm,
      opening_nbv_minor: step.opening_nbv_minor,
      depreciation_minor: step.depreciation_minor,
      closing_nbv_minor: step.closing_nbv_minor,
    });

    simAsset = {
      ...simAsset,
      accumulated_dep_minor: simAsset.accumulated_dep_minor + step.depreciation_minor,
      units_produced_total: simAsset.units_produced_total + step.units_used,
      carrying_amount_minor: step.closing_nbv_minor,
      status: step.fully_depreciated ? 'FULLY_DEPRECIATED' : simAsset.status,
    };

    if (step.fully_depreciated) break;
  }

  return rows;
}

// ---------------- Simplified IFRS 16 Lease Accounting ----------------

export function computeLeaseInitialRecognition(opts: {
  term_months: number;
  payment_frequency: LeaseFrequency;
  payment_minor: number;
  discount_rate_bps: number;
  initial_direct_costs_minor?: number;
}): {
  periods_count: number;
  months_per_period: number;
  periodic_rate: number;
  initial_liability_minor: number;
  initial_rou_minor: number;
} {
  const termMonths = Math.max(1, Math.trunc(Number(opts.term_months || 0)));
  const monthsPerPeriod = opts.payment_frequency === 'quarterly' ? 3 : 1;
  const periodsCount = Math.max(1, Math.ceil(termMonths / monthsPerPeriod));
  const paymentMinor = Math.trunc(Number(opts.payment_minor || 0));
  if (!Number.isInteger(paymentMinor) || paymentMinor <= 0) {
    throw new JournalPostingError(
      'UNBALANCED_JOURNAL',
      'Lease payment_minor must be a positive integer.',
      400
    );
  }
  const rateBps = Math.max(0, Math.trunc(Number(opts.discount_rate_bps || 0)));
  const periodsPerYear = opts.payment_frequency === 'quarterly' ? 4 : 12;
  const periodicRate = rateBps / 10_000 / periodsPerYear;
  const directCosts = Math.max(0, Math.trunc(Number(opts.initial_direct_costs_minor || 0)));

  let pvMinor = 0;
  if (periodicRate === 0) {
    pvMinor = paymentMinor * periodsCount;
  } else {
    pvMinor = Math.round(
      paymentMinor * ((1 - Math.pow(1 + periodicRate, -periodsCount)) / periodicRate)
    );
  }
  pvMinor = Math.max(1, pvMinor);

  return {
    periods_count: periodsCount,
    months_per_period: monthsPerPeriod,
    periodic_rate: periodicRate,
    initial_liability_minor: pvMinor,
    initial_rou_minor: pvMinor + directCosts,
  };
}

export function generateLeaseAmortisationSchedule(opts: {
  start_date: string;
  term_months: number;
  payment_frequency: LeaseFrequency;
  payment_minor: number;
  discount_rate_bps: number;
  initial_direct_costs_minor?: number;
}): {
  recognition: ReturnType<typeof computeLeaseInitialRecognition>;
  lines: LeaseScheduleLineGenerated[];
} {
  const recognition = computeLeaseInitialRecognition(opts);
  const lines: LeaseScheduleLineGenerated[] = [];
  const baseRouDep = Math.floor(recognition.initial_rou_minor / recognition.periods_count);
  let rouDepSoFar = 0;
  let opening = recognition.initial_liability_minor;

  for (let i = 1; i <= recognition.periods_count; i += 1) {
    const dueDate = addMonthsToIsoDate(
      opts.start_date.slice(0, 10),
      i * recognition.months_per_period
    );
    const periodYm = periodYmFromDate(dueDate);
    const isLast = i === recognition.periods_count;

    const interest = Math.round(opening * recognition.periodic_rate);
    const principal = isLast
      ? opening
      : Math.max(0, Math.min(opening, opts.payment_minor - interest));
    const actualPayment = isLast ? principal + interest : opts.payment_minor;
    const closing = Math.max(0, opening - principal);

    const rouDep = isLast
      ? Math.max(0, recognition.initial_rou_minor - rouDepSoFar)
      : baseRouDep;
    rouDepSoFar += rouDep;

    lines.push({
      seq: i,
      period_ym: periodYm,
      due_date: dueDate,
      opening_liability_minor: opening,
      payment_minor: actualPayment,
      interest_minor: interest,
      principal_minor: principal,
      closing_liability_minor: closing,
      rou_dep_minor: rouDep,
    });

    opening = closing;
  }

  return { recognition, lines };
}

export function buildLeaseRecognitionJournalInput(opts: {
  journalId?: string;
  business_id: string;
  branch_id: string;
  lease_id: string;
  lease_code: string;
  asset_description: string;
  start_date: string;
  initial_rou_minor: number;
  initial_liability_minor: number;
  initial_direct_costs_minor?: number;
  direct_costs_account_code?: string;
  created_by?: string;
  created_at?: string;
}): PostingJournalInput {
  const directCosts = Math.max(0, Math.trunc(Number(opts.initial_direct_costs_minor || 0)));
  const lines: PostingLineInput[] = [
    {
      account_code: ROU_LEASE_ASSET_CODE,
      branch_id: opts.branch_id,
      debit_minor: opts.initial_rou_minor,
      credit_minor: 0,
      line_memo: `ROU Asset recognition: ${opts.lease_code}`.slice(0, 140),
      dimension_tag: `lease:${opts.lease_id}`,
    },
    {
      account_code: LEASE_LIABILITY_CODE,
      branch_id: opts.branch_id,
      debit_minor: 0,
      credit_minor: opts.initial_liability_minor,
      line_memo: `Lease liability PV: ${opts.lease_code}`.slice(0, 140),
      dimension_tag: `lease:${opts.lease_id}`,
    },
  ];
  if (directCosts > 0) {
    lines.push({
      account_code: (opts.direct_costs_account_code || '1030').trim(),
      branch_id: opts.branch_id,
      debit_minor: 0,
      credit_minor: directCosts,
      line_memo: `Initial direct lease costs: ${opts.lease_code}`.slice(0, 140),
      dimension_tag: `lease:${opts.lease_id}`,
    });
  }

  return {
    id: opts.journalId || makeJournalId('j_lse_rec'),
    business_id: opts.business_id,
    branch_id: opts.branch_id,
    entry_date: opts.start_date.slice(0, 10),
    source_type: 'LEASE_RECOGNITION',
    source_id: opts.lease_id,
    memo: `IFRS 16 Lease Recognition (${opts.lease_code}): ${opts.asset_description}`.slice(0, 200),
    created_by: opts.created_by,
    created_at: opts.created_at,
    lines,
  };
}

export function buildLeasePeriodPostingInputs(opts: {
  business_id: string;
  branch_id: string;
  lease_id: string;
  lease_code: string;
  line: LeaseScheduleLineGenerated;
  cash_account_code?: string;
  created_by?: string;
  created_at?: string;
}): {
  paymentJournal: PostingJournalInput;
  rouDepJournal: PostingJournalInput | null;
} {
  const cashAcct = (opts.cash_account_code || '1030').trim();
  const dim = `lease:${opts.lease_id}`;
  const paymentLines: PostingLineInput[] = [];

  if (opts.line.principal_minor > 0) {
    paymentLines.push({
      account_code: LEASE_LIABILITY_CODE,
      branch_id: opts.branch_id,
      debit_minor: opts.line.principal_minor,
      credit_minor: 0,
      line_memo: `Lease principal #${opts.line.seq} (${opts.lease_code})`.slice(0, 140),
      dimension_tag: dim,
    });
  }
  if (opts.line.interest_minor > 0) {
    paymentLines.push({
      account_code: LEASE_INTEREST_EXPENSE_CODE,
      branch_id: opts.branch_id,
      debit_minor: opts.line.interest_minor,
      credit_minor: 0,
      line_memo: `Lease interest #${opts.line.seq} (${opts.lease_code})`.slice(0, 140),
      dimension_tag: dim,
    });
  }
  paymentLines.push({
    account_code: cashAcct,
    branch_id: opts.branch_id,
    debit_minor: 0,
    credit_minor: opts.line.payment_minor,
    line_memo: `Lease payment #${opts.line.seq} (${opts.lease_code})`.slice(0, 140),
    dimension_tag: dim,
  });

  const paymentJournal: PostingJournalInput = {
    id: makeJournalId('j_lse_pay'),
    business_id: opts.business_id,
    branch_id: opts.branch_id,
    entry_date: opts.line.due_date.slice(0, 10),
    source_type: 'LEASE_PAYMENT',
    source_id: opts.lease_id,
    memo: `Lease Payment #${opts.line.seq} (${opts.lease_code} · ${opts.line.period_ym})`.slice(0, 200),
    created_by: opts.created_by,
    created_at: opts.created_at,
    lines: paymentLines,
  };

  const rouDepJournal: PostingJournalInput | null =
    opts.line.rou_dep_minor > 0
      ? {
          id: makeJournalId('j_lse_dep'),
          business_id: opts.business_id,
          branch_id: opts.branch_id,
          entry_date: opts.line.due_date.slice(0, 10),
          source_type: 'DEPRECIATION',
          source_id: opts.lease_id,
          memo: `ROU Asset Depreciation #${opts.line.seq} (${opts.lease_code} · ${opts.line.period_ym})`.slice(0, 200),
          entry_kind: 'ADJUSTING',
          created_by: opts.created_by,
          created_at: opts.created_at,
          lines: [
            {
              account_code: '5240',
              branch_id: opts.branch_id,
              debit_minor: opts.line.rou_dep_minor,
              credit_minor: 0,
              line_memo: `ROU depreciation (${opts.lease_code})`.slice(0, 140),
              dimension_tag: dim,
            },
            {
              account_code: ROU_ACCUM_DEP_CODE,
              branch_id: opts.branch_id,
              debit_minor: 0,
              credit_minor: opts.line.rou_dep_minor,
              line_memo: `Accum ROU depreciation (${opts.lease_code})`.slice(0, 140),
              dimension_tag: dim,
            },
          ],
        }
      : null;

  return { paymentJournal, rouDepJournal };
}

// ---------------- Deferred Tax Placeholders (Behind Setting + DB Effective-Dated Rule) ----------------

export interface DeferredTaxItemBreakdown {
  entity_type: 'ASSET' | 'LEASE';
  entity_id: string;
  label: string;
  accounting_nbv_minor: number;
  tax_base_minor: number;
  temporary_diff_minor: number;
  classification: 'TAXABLE_DTL' | 'DEDUCTIBLE_DTA' | 'NONE';
}

export interface DeferredTaxComputationResult {
  enabled: boolean;
  period_ym: string;
  as_of_date: string;
  tax_rate_bps: number;
  verification_status: 'VERIFIED' | 'NEEDS_VERIFICATION';
  verification_warning: string | null;
  total_accounting_nbv_minor: number;
  total_tax_wdv_minor: number;
  total_rou_net_minor: number;
  taxable_temp_diff_minor: number;
  deductible_temp_diff_minor: number;
  dtl_minor: number;
  dta_minor: number;
  net_dtl_minor: number;
  items: DeferredTaxItemBreakdown[];
}

export function computeDeferredTaxPlaceholder(opts: {
  enabled: boolean;
  period_ym: string;
  as_of_date: string;
  assets: readonly FixedAssetEntityRow[];
  leases: readonly LeaseEntityRow[];
  rules: readonly FixedAssetRuleRow[];
}): DeferredTaxComputationResult {
  const rateRule = resolveEffectiveFixedAssetRule(
    opts.rules,
    'DEFERRED_TAX_RATE_BPS',
    opts.as_of_date
  );
  const taxRateBps = rateRule ? Math.max(0, Math.trunc(Number(rateRule.numeric_value || 0))) : 0;
  const verificationStatus: 'VERIFIED' | 'NEEDS_VERIFICATION' =
    rateRule?.verification_status === 'VERIFIED' ? 'VERIFIED' : 'NEEDS_VERIFICATION';

  if (!opts.enabled) {
    return {
      enabled: false,
      period_ym: opts.period_ym,
      as_of_date: opts.as_of_date,
      tax_rate_bps: taxRateBps,
      verification_status: verificationStatus,
      verification_warning: 'Deferred tax placeholder calculation is disabled in settings.',
      total_accounting_nbv_minor: 0,
      total_tax_wdv_minor: 0,
      total_rou_net_minor: 0,
      taxable_temp_diff_minor: 0,
      deductible_temp_diff_minor: 0,
      dtl_minor: 0,
      dta_minor: 0,
      net_dtl_minor: 0,
      items: [],
    };
  }

  let totalAccountingNbv = 0;
  let totalTaxWdv = 0;
  let totalRouNet = 0;
  let taxableDiff = 0;
  let deductibleDiff = 0;
  const items: DeferredTaxItemBreakdown[] = [];

  for (const asset of opts.assets) {
    if (asset.status === 'DISPOSED') continue;
    const acctNbv = computeAssetCarryingAmountMinor(asset);
    const taxWdv = Math.max(0, Math.trunc(Number(asset.tax_wdv_minor ?? acctNbv)));
    totalAccountingNbv += acctNbv;
    totalTaxWdv += taxWdv;

    const diff = acctNbv - taxWdv;
    if (diff > 0) {
      taxableDiff += diff;
    } else if (diff < 0) {
      deductibleDiff += -diff;
    }
    items.push({
      entity_type: 'ASSET',
      entity_id: asset.id,
      label: asset.name,
      accounting_nbv_minor: acctNbv,
      tax_base_minor: taxWdv,
      temporary_diff_minor: diff,
      classification: diff > 0 ? 'TAXABLE_DTL' : diff < 0 ? 'DEDUCTIBLE_DTA' : 'NONE',
    });
  }

  for (const lease of opts.leases) {
    if (lease.status !== 'ACTIVE') continue;
    const rouNet = Math.max(0, lease.initial_rou_minor - lease.rou_accum_dep_minor);
    const leaseLiab = Math.max(0, lease.liability_balance_minor);
    totalRouNet += rouNet;

    // Under IFRS 16 / IAS 12 amendments, net ROU vs Lease Liability temporary difference
    const netDiff = rouNet - leaseLiab;
    if (netDiff > 0) {
      taxableDiff += netDiff;
    } else if (netDiff < 0) {
      deductibleDiff += -netDiff;
    }
    items.push({
      entity_type: 'LEASE',
      entity_id: lease.id,
      label: `${lease.lease_code} (${lease.asset_description})`,
      accounting_nbv_minor: rouNet,
      tax_base_minor: leaseLiab,
      temporary_diff_minor: netDiff,
      classification: netDiff > 0 ? 'TAXABLE_DTL' : netDiff < 0 ? 'DEDUCTIBLE_DTA' : 'NONE',
    });
  }

  const dtlMinor = Math.round((taxableDiff * taxRateBps) / 10_000);
  const dtaMinor = Math.round((deductibleDiff * taxRateBps) / 10_000);

  let warning: string | null = null;
  if (!rateRule || taxRateBps === 0) {
    warning =
      'DEFERRED_TAX_RATE_BPS is 0 (placeholder). Configure an effective-dated corporate tax rate in Fixed Asset Rules.';
  } else if (verificationStatus === 'NEEDS_VERIFICATION') {
    warning =
      'DEFERRED_TAX_RATE_BPS is marked NEEDS_VERIFICATION; verify statutory tax rate before final financial statements.';
  }

  return {
    enabled: true,
    period_ym: opts.period_ym,
    as_of_date: opts.as_of_date,
    tax_rate_bps: taxRateBps,
    verification_status: verificationStatus,
    verification_warning: warning,
    total_accounting_nbv_minor: totalAccountingNbv,
    total_tax_wdv_minor: totalTaxWdv,
    total_rou_net_minor: totalRouNet,
    taxable_temp_diff_minor: taxableDiff,
    deductible_temp_diff_minor: deductibleDiff,
    dtl_minor: dtlMinor,
    dta_minor: dtaMinor,
    net_dtl_minor: dtlMinor - dtaMinor,
    items,
  };
}

export function buildDeferredTaxPlaceholderJournalInput(opts: {
  journalId?: string;
  business_id: string;
  branch_id: string;
  snapshot_id: string;
  as_of_date: string;
  target_dtl_minor: number;
  target_dta_minor: number;
  prior_dtl_minor?: number;
  prior_dta_minor?: number;
  created_by?: string;
  created_at?: string;
}): PostingJournalInput | null {
  const deltaDtl =
    Math.trunc(Number(opts.target_dtl_minor || 0)) -
    Math.trunc(Number(opts.prior_dtl_minor || 0));
  const deltaDta =
    Math.trunc(Number(opts.target_dta_minor || 0)) -
    Math.trunc(Number(opts.prior_dta_minor || 0));

  if (deltaDtl === 0 && deltaDta === 0) {
    return null;
  }

  const lines: PostingLineInput[] = [];
  if (deltaDtl > 0) {
    lines.push({
      account_code: DEFERRED_TAX_LIABILITY_CODE,
      branch_id: opts.branch_id,
      debit_minor: 0,
      credit_minor: deltaDtl,
      line_memo: 'Increase Deferred Tax Liability placeholder',
    });
  } else if (deltaDtl < 0) {
    lines.push({
      account_code: DEFERRED_TAX_LIABILITY_CODE,
      branch_id: opts.branch_id,
      debit_minor: -deltaDtl,
      credit_minor: 0,
      line_memo: 'Reduce Deferred Tax Liability placeholder',
    });
  }

  if (deltaDta > 0) {
    lines.push({
      account_code: DEFERRED_TAX_ASSET_CODE,
      branch_id: opts.branch_id,
      debit_minor: deltaDta,
      credit_minor: 0,
      line_memo: 'Increase Deferred Tax Asset placeholder',
    });
  } else if (deltaDta < 0) {
    lines.push({
      account_code: DEFERRED_TAX_ASSET_CODE,
      branch_id: opts.branch_id,
      debit_minor: 0,
      credit_minor: -deltaDta,
      line_memo: 'Reduce Deferred Tax Asset placeholder',
    });
  }

  const netExpenseDelta = deltaDtl - deltaDta;
  if (netExpenseDelta > 0) {
    lines.push({
      account_code: DEFERRED_TAX_EXPENSE_CODE,
      branch_id: opts.branch_id,
      debit_minor: netExpenseDelta,
      credit_minor: 0,
      line_memo: 'Deferred tax expense placeholder',
    });
  } else if (netExpenseDelta < 0) {
    lines.push({
      account_code: DEFERRED_TAX_EXPENSE_CODE,
      branch_id: opts.branch_id,
      debit_minor: 0,
      credit_minor: -netExpenseDelta,
      line_memo: 'Deferred tax credit placeholder',
    });
  }

  if (lines.length < 2) {
    return null;
  }

  return {
    id: opts.journalId || makeJournalId('j_dtax'),
    business_id: opts.business_id,
    branch_id: opts.branch_id,
    entry_date: opts.as_of_date.slice(0, 10),
    source_type: 'DEFERRED_TAX',
    source_id: opts.snapshot_id,
    memo: `Deferred Tax Placeholder (${opts.as_of_date.slice(0, 7)})`.slice(0, 200),
    entry_kind: 'ADJUSTING',
    created_by: opts.created_by,
    created_at: opts.created_at,
    lines,
  };
}
