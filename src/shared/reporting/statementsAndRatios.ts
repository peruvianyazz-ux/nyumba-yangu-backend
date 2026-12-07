import type { CoaAccount, ErpAccountType, ErpNormalSide } from '../types.ts';

export type ReportingFramework = 'IFRS_SME' | 'FULL_IFRS' | 'MANAGEMENT';
export type CashFlowMethod = 'INDIRECT' | 'DIRECT';
export type CompareMode = 'PRIOR_PERIOD' | 'PRIOR_YEAR';
export type VerificationStatus = 'VERIFIED' | 'NEEDS_VERIFICATION';
export type RatioCategory =
  | 'LIQUIDITY'
  | 'PROFITABILITY'
  | 'EFFICIENCY'
  | 'SOLVENCY'
  | 'WORKING_CAPITAL';

export interface EntityAccountingPolicyRecord {
  id: string;
  business_id: string;
  legal_entity_id: string;
  reporting_framework: ReportingFramework;
  ifrs18_preview_enabled: boolean;
  ifrs18_effective_from: string; // YYYY-MM-DD, e.g. '2027-01-01'
  fiscal_year_start_month: number; // 1..12
  presentation_currency: string;
  cash_flow_default_method: CashFlowMethod;
  include_comparatives: boolean;
  effective_from: string;
  effective_to: string | null;
  verification_status: VerificationStatus;
  notes?: string | null;
}

export interface ReportingPolicyRuleRecord {
  id: string;
  business_id: string;
  legal_entity_id: string | null;
  rule_code: string;
  rule_value_text: string | null;
  rule_value_bps: number | null;
  rule_value_int: number | null;
  rule_json: string | null;
  effective_from: string;
  effective_to: string | null;
  verification_status: VerificationStatus;
  description?: string | null;
}

export interface EntityNoteDisclosureRecord {
  id?: string;
  business_id: string;
  legal_entity_id: string;
  period_ym: string;
  note_code: string;
  title: string;
  framework: ReportingFramework;
  narrative: string;
  verification_status: VerificationStatus;
}

export interface GlAccountMinorBalance {
  account_code: string;
  debit_total_minor: number;
  credit_total_minor: number;
  net_balance_minor: number;
}

export interface CashCounterpartFlowRow {
  counterpart_account_code: string;
  source_type?: string | null;
  cash_delta_minor: number; // positive = cash inflow, negative = cash outflow
}

export interface ComparativeStatementLine {
  line_key: string;
  label: string;
  section: string;
  account_codes: string[];
  current_minor: number;
  comparative_minor: number;
  variance_minor: number;
  variance_bps: number | null;
  is_subtotal?: boolean;
  is_total?: boolean;
  indent?: number;
  note_ref?: string | null;
}

export interface ComparativePnlSummaryMinor {
  revenue_minor: number;
  cogs_minor: number;
  gross_profit_minor: number;
  other_operating_income_minor: number;
  operating_expenses_minor: number;
  operating_profit_minor: number;
  investing_net_minor: number;
  profit_before_financing_and_tax_minor: number;
  financing_net_minor: number;
  profit_before_tax_minor: number;
  income_tax_minor: number;
  net_profit_minor: number;
  oci_minor: number;
  total_comprehensive_income_minor: number;
}

export interface ComparativePnlStatement {
  framework: ReportingFramework;
  is_ifrs18_active: boolean;
  ifrs18_effective_from: string;
  ifrs18_activation_reason: string;
  lines: ComparativeStatementLine[];
  current_summary_minor: ComparativePnlSummaryMinor;
  comparative_summary_minor: ComparativePnlSummaryMinor;
}

export interface ComparativeBalanceSheetSummaryMinor {
  current_assets_minor: number;
  non_current_assets_minor: number;
  total_assets_minor: number;
  current_liabilities_minor: number;
  non_current_liabilities_minor: number;
  total_liabilities_minor: number;
  equity_minor: number;
  total_liabilities_and_equity_minor: number;
  imbalance_minor: number;
  balanced: boolean;
}

export interface ComparativeBalanceSheet {
  framework: ReportingFramework;
  lines: ComparativeStatementLine[];
  current_summary_minor: ComparativeBalanceSheetSummaryMinor;
  comparative_summary_minor: ComparativeBalanceSheetSummaryMinor;
}

export interface IndirectCashFlowStatement {
  method: 'INDIRECT';
  lines: ComparativeStatementLine[];
  current_summary_minor: {
    operating_cash_minor: number;
    investing_cash_minor: number;
    financing_cash_minor: number;
    net_cash_change_minor: number;
    opening_cash_minor: number;
    closing_cash_computed_minor: number;
    closing_cash_ledger_minor: number;
    reconciliation_diff_minor: number;
  };
  comparative_summary_minor: {
    operating_cash_minor: number;
    investing_cash_minor: number;
    financing_cash_minor: number;
    net_cash_change_minor: number;
    opening_cash_minor: number;
    closing_cash_computed_minor: number;
    closing_cash_ledger_minor: number;
    reconciliation_diff_minor: number;
  };
}

export interface DirectCashFlowStatement {
  method: 'DIRECT';
  lines: ComparativeStatementLine[];
  current_summary_minor: {
    operating_inflows_minor: number;
    operating_outflows_minor: number;
    operating_cash_minor: number;
    investing_cash_minor: number;
    financing_cash_minor: number;
    net_cash_change_minor: number;
    opening_cash_minor: number;
    closing_cash_computed_minor: number;
    closing_cash_ledger_minor: number;
    reconciliation_diff_minor: number;
  };
  comparative_summary_minor: {
    operating_inflows_minor: number;
    operating_outflows_minor: number;
    operating_cash_minor: number;
    investing_cash_minor: number;
    financing_cash_minor: number;
    net_cash_change_minor: number;
    opening_cash_minor: number;
    closing_cash_computed_minor: number;
    closing_cash_ledger_minor: number;
    reconciliation_diff_minor: number;
  };
}

export interface NotePackBreakdownRow {
  account_code: string;
  label: string;
  current_minor: number;
  comparative_minor: number;
}

export interface NotePackItem {
  note_code: string;
  title: string;
  framework: ReportingFramework;
  narrative: string;
  verification_status: VerificationStatus;
  is_customized: boolean;
  account_codes: string[];
  total_current_minor: number;
  total_comparative_minor: number;
  rows: NotePackBreakdownRow[];
}

export interface FinancialRatioItem {
  key: string;
  category: RatioCategory;
  name: string;
  unit: 'ratio' | 'pct' | 'days' | 'minor';
  formula: string;
  definition: string;
  interpretation: string;
  current_value: number | null;
  comparative_value: number | null;
  variance_value: number | null;
  numerator_minor: number;
  denominator_minor: number;
  period_days: number;
  day_count_basis: number;
  annualization_multiplier: number;
  drilldown_account_codes: string[];
}

export interface ReportingPackageInput {
  business_id: string;
  legal_entity_id: string;
  legal_entity_name?: string;
  branch_id?: string | null;
  from_period_ym: string;
  to_period_ym: string;
  compare_from_period_ym: string;
  compare_to_period_ym: string;
  compare_mode: CompareMode;
  coa: readonly Partial<CoaAccount>[];
  policies: readonly EntityAccountingPolicyRecord[];
  rules: readonly ReportingPolicyRuleRecord[];
  note_disclosures?: readonly EntityNoteDisclosureRecord[];
  // P&L period activity balances (for selected range and comparative range)
  current_period_balances: readonly GlAccountMinorBalance[];
  comparative_period_balances: readonly GlAccountMinorBalance[];
  // Cumulative BS balances up to end of period, and prior cumulative up to day before period start
  current_cumulative_balances: readonly GlAccountMinorBalance[];
  prior_to_current_cumulative_balances: readonly GlAccountMinorBalance[];
  comparative_cumulative_balances: readonly GlAccountMinorBalance[];
  prior_to_comparative_cumulative_balances: readonly GlAccountMinorBalance[];
  // Direct Cash Flow counterpart aggregates
  current_cash_flows: readonly CashCounterpartFlowRow[];
  comparative_cash_flows: readonly CashCounterpartFlowRow[];
  framework_override?: ReportingFramework | null;
  ifrs18_preview_override?: boolean | null;
  period_days_override?: number | null;
}

export interface ReportingPackageResult {
  business_id: string;
  legal_entity_id: string;
  legal_entity_name: string;
  branch_id: string | null;
  from_period_ym: string;
  to_period_ym: string;
  compare_from_period_ym: string;
  compare_to_period_ym: string;
  compare_mode: CompareMode;
  presentation_currency: string;
  active_policy: EntityAccountingPolicyRecord;
  effective_rules: {
    ifrs18_effective_from: string;
    ifrs18_rule_verification: VerificationStatus;
    day_count_basis: number;
    day_count_verification: VerificationStatus;
    statutory_income_tax_rate_bps: number;
    statutory_tax_verification: VerificationStatus;
  };
  period_days: number;
  comparative_period_days: number;
  profit_and_loss: ComparativePnlStatement;
  balance_sheet: ComparativeBalanceSheet;
  cash_flow_indirect: IndirectCashFlowStatement;
  cash_flow_direct: DirectCashFlowStatement;
  notes_pack: NotePackItem[];
  ratios: FinancialRatioItem[];
}

export const MAX_REPORTING_RANGE_MONTHS = 24;

export function roundTo2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

export function minorToMajorNumber(minor: number): number {
  return Math.trunc(minor || 0) / 100;
}

export function majorToMinorInt(major: number): number {
  if (!Number.isFinite(major)) return 0;
  return Math.round(major * 100);
}

export function normalizePeriodYm(raw: string | null | undefined, fallback?: string): string {
  const clean = String(raw || '').trim();
  if (/^\d{4}-(0[1-9]|1[0-2])$/.test(clean)) return clean;
  if (fallback && /^\d{4}-(0[1-9]|1[0-2])$/.test(fallback)) return fallback;
  const d = new Date();
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

export function shiftPeriodYm(periodYm: string, deltaMonths: number): string {
  const clean = normalizePeriodYm(periodYm);
  const [yStr, mStr] = clean.split('-');
  const y = Number.parseInt(yStr, 10);
  const m = Number.parseInt(mStr, 10) - 1;
  const dt = new Date(Date.UTC(y, m + deltaMonths, 1));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}`;
}

export function countMonthsInclusive(fromYm: string, toYm: string): number {
  const [fy, fm] = normalizePeriodYm(fromYm).split('-').map(Number);
  const [ty, tm] = normalizePeriodYm(toYm).split('-').map(Number);
  return Math.max(1, (ty - fy) * 12 + (tm - fm) + 1);
}

export function enumeratePeriodsInRange(fromYm: string, toYm: string): string[] {
  const start = normalizePeriodYm(fromYm);
  const end = normalizePeriodYm(toYm, start);
  const actualStart = start <= end ? start : end;
  const actualEnd = start <= end ? end : start;
  const count = Math.min(MAX_REPORTING_RANGE_MONTHS, countMonthsInclusive(actualStart, actualEnd));
  const out: string[] = [];
  for (let i = 0; i < count; i += 1) {
    out.push(shiftPeriodYm(actualStart, i));
  }
  return out;
}

export function computeComparativeRange(
  fromYm: string,
  toYm: string,
  mode: CompareMode
): { compareFromYm: string; compareToYm: string } {
  const start = normalizePeriodYm(fromYm);
  const end = normalizePeriodYm(toYm, start);
  const actualStart = start <= end ? start : end;
  const actualEnd = start <= end ? end : start;
  if (mode === 'PRIOR_YEAR') {
    return {
      compareFromYm: shiftPeriodYm(actualStart, -12),
      compareToYm: shiftPeriodYm(actualEnd, -12),
    };
  }
  const span = countMonthsInclusive(actualStart, actualEnd);
  return {
    compareFromYm: shiftPeriodYm(actualStart, -span),
    compareToYm: shiftPeriodYm(actualEnd, -span),
  };
}

export function estimatePeriodDays(fromYm: string, toYm: string, dayCountBasis = 365): number {
  const periods = enumeratePeriodsInRange(fromYm, toYm);
  if (periods.length >= 12 && periods.length % 12 === 0) {
    return Math.round((periods.length / 12) * dayCountBasis);
  }
  let total = 0;
  for (const ym of periods) {
    const [y, m] = ym.split('-').map(Number);
    total += new Date(Date.UTC(y, m, 0)).getUTCDate();
  }
  return Math.max(1, total);
}

export function periodEndDate(periodYm: string): string {
  const [y, m] = normalizePeriodYm(periodYm).split('-').map(Number);
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${y}-${String(m).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
}

export function computeVarianceBps(currentMinor: number, comparativeMinor: number): number | null {
  if (comparativeMinor === 0) return null;
  return Math.round(((currentMinor - comparativeMinor) * 10_000) / Math.abs(comparativeMinor));
}

export function resolveEffectiveAccountingPolicy(
  policies: readonly EntityAccountingPolicyRecord[],
  legalEntityId: string,
  asOfDate: string,
  businessId = ''
): EntityAccountingPolicyRecord {
  const candidates = policies
    .filter((p) => {
      if (p.legal_entity_id !== legalEntityId) return false;
      if (p.effective_from > asOfDate) return false;
      if (p.effective_to && p.effective_to < asOfDate) return false;
      return true;
    })
    .sort((a, b) => b.effective_from.localeCompare(a.effective_from));

  if (candidates.length > 0) {
    return candidates[0];
  }

  return {
    id: `fallback_${legalEntityId}`,
    business_id: businessId,
    legal_entity_id: legalEntityId,
    reporting_framework: 'IFRS_SME',
    ifrs18_preview_enabled: false,
    ifrs18_effective_from: '2027-01-01',
    fiscal_year_start_month: 1,
    presentation_currency: 'KES',
    cash_flow_default_method: 'INDIRECT',
    include_comparatives: true,
    effective_from: '2024-01-01',
    effective_to: null,
    verification_status: 'NEEDS_VERIFICATION',
    notes: 'Fallback default IFRS for SMEs policy (no DB row found; verify configuration).',
  };
}

export function resolveEffectiveReportingRule(
  rules: readonly ReportingPolicyRuleRecord[],
  ruleCode: string,
  asOfDate: string,
  legalEntityId?: string | null
): ReportingPolicyRuleRecord | null {
  const matching = rules
    .filter((r) => {
      if (r.rule_code !== ruleCode) return false;
      if (r.legal_entity_id && legalEntityId && r.legal_entity_id !== legalEntityId) return false;
      if (r.legal_entity_id && !legalEntityId) return false;
      if (r.effective_from > asOfDate) return false;
      if (r.effective_to && r.effective_to < asOfDate) return false;
      return true;
    })
    .sort((a, b) => {
      const aEnt = a.legal_entity_id ? 1 : 0;
      const bEnt = b.legal_entity_id ? 1 : 0;
      if (aEnt !== bEnt) return bEnt - aEnt;
      return b.effective_from.localeCompare(a.effective_from);
    });
  return matching[0] || null;
}

export function shouldUseIfrs18Presentation(opts: {
  policy: EntityAccountingPolicyRecord;
  periodEndDate: string;
  ifrs18EffectiveFromRule?: string | null;
  explicitPreviewOverride?: boolean | null;
}): { active: boolean; effectiveFrom: string; reason: string } {
  const effectiveFrom =
    opts.ifrs18EffectiveFromRule || opts.policy.ifrs18_effective_from || '2027-01-01';

  if (opts.explicitPreviewOverride === true) {
    return {
      active: true,
      effectiveFrom,
      reason: 'Preview enabled for IFRS 18 presentation categories (Operating / Investing / Financing).',
    };
  }
  if (opts.explicitPreviewOverride === false) {
    return {
      active: false,
      effectiveFrom,
      reason: 'Standard layout forced via view setting.',
    };
  }
  if (opts.periodEndDate >= effectiveFrom) {
    return {
      active: true,
      effectiveFrom,
      reason: `Period ends on/after IFRS 18 effective date (${effectiveFrom}).`,
    };
  }
  if (opts.policy.ifrs18_preview_enabled) {
    return {
      active: true,
      effectiveFrom,
      reason: `Entity policy IFRS 18 preview enabled ahead of ${effectiveFrom}.`,
    };
  }
  return {
    active: false,
    effectiveFrom,
    reason: `Pre-${effectiveFrom} period using ${opts.policy.reporting_framework} layout.`,
  };
}

interface NormalizedCoaInfo {
  account_code: string;
  name: string;
  account_type: ErpAccountType;
  normal_side: ErpNormalSide;
  subtype: string;
  is_postable: boolean;
}

function normalizeCoaMap(coa: readonly Partial<CoaAccount>[]): Map<string, NormalizedCoaInfo> {
  const map = new Map<string, NormalizedCoaInfo>();
  for (const raw of coa) {
    const code = String(raw.account_code || '').trim();
    if (!code) continue;
    const isPostable =
      raw.is_postable === undefined ? true : Boolean(raw.is_postable);
    const acType = (raw.account_type || inferAccountTypeFromCode(code)) as ErpAccountType;
    const normalSide: ErpNormalSide =
      raw.normal_side ||
      (acType === 'ASSET' || acType === 'EXPENSE' ? 'DEBIT' : 'CREDIT');
    map.set(code, {
      account_code: code,
      name: String(raw.name || `Account ${code}`),
      account_type: acType,
      normal_side: normalSide,
      subtype: String(raw.subtype || '').toLowerCase(),
      is_postable: isPostable,
    });
  }
  return map;
}

function inferAccountTypeFromCode(code: string): ErpAccountType {
  if (code.startsWith('1')) return 'ASSET';
  if (code.startsWith('2')) return 'LIABILITY';
  if (code.startsWith('3')) return 'EQUITY';
  if (code.startsWith('4')) return 'REVENUE';
  return 'EXPENSE';
}

function buildBalanceMap(
  rows: readonly GlAccountMinorBalance[],
  coaMap: Map<string, NormalizedCoaInfo>
): Map<string, { debit: number; credit: number; natural: number }> {
  const out = new Map<string, { debit: number; credit: number; natural: number }>();
  for (const r of rows) {
    const code = String(r.account_code || '').trim();
    if (!code) continue;
    const info = coaMap.get(code);
    const normal = info?.normal_side || (inferAccountTypeFromCode(code) === 'ASSET' || inferAccountTypeFromCode(code) === 'EXPENSE' ? 'DEBIT' : 'CREDIT');
    const dr = Math.trunc(r.debit_total_minor || 0);
    const cr = Math.trunc(r.credit_total_minor || 0);
    const prev = out.get(code) || { debit: 0, credit: 0, natural: 0 };
    const newDr = prev.debit + dr;
    const newCr = prev.credit + cr;
    const natural = normal === 'DEBIT' ? newDr - newCr : newCr - newDr;
    out.set(code, { debit: newDr, credit: newCr, natural });
  }
  return out;
}

function getNaturalBalance(
  map: Map<string, { debit: number; credit: number; natural: number }>,
  code: string
): number {
  return map.get(code)?.natural || 0;
}

function parseCategoryRuleSubtypes(rule: ReportingPolicyRuleRecord | null): {
  investing: Set<string>;
  financing: Set<string>;
} {
  const defaultInvesting = new Set([
    'asset_disposal_gain',
    'asset_disposal_loss',
    'investment_income',
    'associate_income',
  ]);
  const defaultFinancing = new Set([
    'finance_cost',
    'lease_interest',
    'debt_interest',
    'financing_fx',
  ]);
  if (!rule?.rule_json) {
    return { investing: defaultInvesting, financing: defaultFinancing };
  }
  try {
    const parsed = JSON.parse(rule.rule_json) as {
      investing?: unknown;
      financing?: unknown;
    };
    const inv = Array.isArray(parsed.investing)
      ? new Set(parsed.investing.map((x) => String(x).toLowerCase()))
      : defaultInvesting;
    const fin = Array.isArray(parsed.financing)
      ? new Set(parsed.financing.map((x) => String(x).toLowerCase()))
      : defaultFinancing;
    return { investing: inv, financing: fin };
  } catch {
    return { investing: defaultInvesting, financing: defaultFinancing };
  }
}

type PnlBucketKey =
  | 'GOODS_REVENUE'
  | 'SERVICE_REVENUE'
  | 'SALES_RETURNS'
  | 'OTHER_OPERATING_INCOME'
  | 'COGS'
  | 'PAYROLL_OPEX'
  | 'FLEET_OPEX'
  | 'ADMIN_RENT_OPEX'
  | 'DEPRECIATION_IMPAIRMENT_OPEX'
  | 'ECL_BAD_DEBT_OPEX'
  | 'SELLING_AFFILIATE_OPEX'
  | 'INVESTING_INCOME'
  | 'INVESTING_EXPENSE'
  | 'FINANCE_COST'
  | 'INCOME_TAX';

function classifyPnlAccount(
  info: NormalizedCoaInfo,
  categorySubtypes: { investing: Set<string>; financing: Set<string> }
): PnlBucketKey | null {
  const code = info.account_code;
  const st = info.subtype;
  if (info.account_type !== 'REVENUE' && info.account_type !== 'EXPENSE') {
    return null;
  }
  if (!info.is_postable) return null;

  if (categorySubtypes.investing.has(st) || code === '4140' || code === '5246') {
    return info.account_type === 'REVENUE' ? 'INVESTING_INCOME' : 'INVESTING_EXPENSE';
  }
  if (categorySubtypes.financing.has(st) || code === '5280') {
    return 'FINANCE_COST';
  }
  if (st === 'income_tax' || code === '5290' || code === '5295') {
    return 'INCOME_TAX';
  }

  if (info.account_type === 'REVENUE') {
    if (st === 'contra_revenue' || code.startsWith('403')) return 'SALES_RETURNS';
    if (st === 'other_income' || st === 'fx_realised' || code.startsWith('41')) {
      return 'OTHER_OPERATING_INCOME';
    }
    if (code === '4020' || code === '4025') return 'SERVICE_REVENUE';
    return 'GOODS_REVENUE';
  }

  // EXPENSE
  if (st === 'cogs' || code.startsWith('50') || code.startsWith('51')) return 'COGS';
  if (st === 'non_cash_opex' || code === '5240' || code === '5245') {
    return 'DEPRECIATION_IMPAIRMENT_OPEX';
  }
  if (st === 'provision_opex' || code === '5250') return 'ECL_BAD_DEBT_OPEX';
  if (
    st === 'payroll_statutory_cost' ||
    code === '5210' ||
    code === '5212' ||
    code === '5215'
  ) {
    return 'PAYROLL_OPEX';
  }
  if (code === '5220' || code === '5225') return 'FLEET_OPEX';
  if (st === 'selling_opex' || code === '5260') return 'SELLING_AFFILIATE_OPEX';
  return 'ADMIN_RENT_OPEX';
}

function computePnlSummaryAndBuckets(
  periodMap: Map<string, { debit: number; credit: number; natural: number }>,
  cumMap: Map<string, { debit: number; credit: number; natural: number }>,
  priorCumMap: Map<string, { debit: number; credit: number; natural: number }>,
  coaMap: Map<string, NormalizedCoaInfo>,
  categorySubtypes: { investing: Set<string>; financing: Set<string> }
): {
  buckets: Record<PnlBucketKey, number>;
  bucketCodes: Record<PnlBucketKey, string[]>;
  summary: ComparativePnlSummaryMinor;
} {
  const buckets: Record<PnlBucketKey, number> = {
    GOODS_REVENUE: 0,
    SERVICE_REVENUE: 0,
    SALES_RETURNS: 0,
    OTHER_OPERATING_INCOME: 0,
    COGS: 0,
    PAYROLL_OPEX: 0,
    FLEET_OPEX: 0,
    ADMIN_RENT_OPEX: 0,
    DEPRECIATION_IMPAIRMENT_OPEX: 0,
    ECL_BAD_DEBT_OPEX: 0,
    SELLING_AFFILIATE_OPEX: 0,
    INVESTING_INCOME: 0,
    INVESTING_EXPENSE: 0,
    FINANCE_COST: 0,
    INCOME_TAX: 0,
  };
  const bucketCodeSets: Record<PnlBucketKey, Set<string>> = {
    GOODS_REVENUE: new Set(),
    SERVICE_REVENUE: new Set(),
    SALES_RETURNS: new Set(),
    OTHER_OPERATING_INCOME: new Set(),
    COGS: new Set(),
    PAYROLL_OPEX: new Set(),
    FLEET_OPEX: new Set(),
    ADMIN_RENT_OPEX: new Set(),
    DEPRECIATION_IMPAIRMENT_OPEX: new Set(),
    ECL_BAD_DEBT_OPEX: new Set(),
    SELLING_AFFILIATE_OPEX: new Set(),
    INVESTING_INCOME: new Set(),
    INVESTING_EXPENSE: new Set(),
    FINANCE_COST: new Set(),
    INCOME_TAX: new Set(),
  };

  const allCodes = new Set<string>([...coaMap.keys(), ...periodMap.keys()]);
  for (const code of allCodes) {
    const info = coaMap.get(code) || {
      account_code: code,
      name: `Account ${code}`,
      account_type: inferAccountTypeFromCode(code),
      normal_side: (inferAccountTypeFromCode(code) === 'REVENUE' ? 'CREDIT' : 'DEBIT') as ErpNormalSide,
      subtype: '',
      is_postable: true,
    };
    const b = classifyPnlAccount(info, categorySubtypes);
    if (!b) continue;
    bucketCodeSets[b].add(code);
    const rawNatural = getNaturalBalance(periodMap, code);
    // Sales returns (`4030`) has DEBIT normal side, so natural > 0 reduces revenue
    buckets[b] += rawNatural;
  }

  const revenue_minor =
    buckets.GOODS_REVENUE + buckets.SERVICE_REVENUE - buckets.SALES_RETURNS;
  const cogs_minor = buckets.COGS;
  const gross_profit_minor = revenue_minor - cogs_minor;
  const other_operating_income_minor = buckets.OTHER_OPERATING_INCOME;
  const operating_expenses_minor =
    buckets.PAYROLL_OPEX +
    buckets.FLEET_OPEX +
    buckets.ADMIN_RENT_OPEX +
    buckets.DEPRECIATION_IMPAIRMENT_OPEX +
    buckets.ECL_BAD_DEBT_OPEX +
    buckets.SELLING_AFFILIATE_OPEX;

  const operating_profit_minor =
    gross_profit_minor + other_operating_income_minor - operating_expenses_minor;
  const investing_net_minor = buckets.INVESTING_INCOME - buckets.INVESTING_EXPENSE;
  const profit_before_financing_and_tax_minor =
    operating_profit_minor + investing_net_minor;
  const financing_net_minor = -buckets.FINANCE_COST;
  const profit_before_tax_minor =
    profit_before_financing_and_tax_minor + financing_net_minor;
  const income_tax_minor = buckets.INCOME_TAX;
  const net_profit_minor = profit_before_tax_minor - income_tax_minor;

  // OCI period delta from 3040 (Revaluation Surplus) & 3060 (FX Translation Reserve)
  const ociDelta =
    getNaturalBalance(cumMap, '3040') -
    getNaturalBalance(priorCumMap, '3040') +
    (getNaturalBalance(cumMap, '3060') - getNaturalBalance(priorCumMap, '3060'));

  const bucketCodes = Object.fromEntries(
    (Object.keys(bucketCodeSets) as PnlBucketKey[]).map((k) => [
      k,
      Array.from(bucketCodeSets[k]).sort(),
    ])
  ) as Record<PnlBucketKey, string[]>;

  return {
    buckets,
    bucketCodes,
    summary: {
      revenue_minor,
      cogs_minor,
      gross_profit_minor,
      other_operating_income_minor,
      operating_expenses_minor,
      operating_profit_minor,
      investing_net_minor,
      profit_before_financing_and_tax_minor,
      financing_net_minor,
      profit_before_tax_minor,
      income_tax_minor,
      net_profit_minor,
      oci_minor: ociDelta,
      total_comprehensive_income_minor: net_profit_minor + ociDelta,
    },
  };
}

function makeLine(
  line_key: string,
  label: string,
  section: string,
  current_minor: number,
  comparative_minor: number,
  account_codes: string[],
  opts?: { is_subtotal?: boolean; is_total?: boolean; indent?: number; note_ref?: string | null }
): ComparativeStatementLine {
  return {
    line_key,
    label,
    section,
    account_codes,
    current_minor,
    comparative_minor,
    variance_minor: current_minor - comparative_minor,
    variance_bps: computeVarianceBps(current_minor, comparative_minor),
    is_subtotal: opts?.is_subtotal,
    is_total: opts?.is_total,
    indent: opts?.indent ?? 0,
    note_ref: opts?.note_ref ?? null,
  };
}

function buildComparativePnl(opts: {
  policy: EntityAccountingPolicyRecord;
  framework: ReportingFramework;
  isIfrs18Active: boolean;
  ifrs18EffectiveFrom: string;
  ifrs18Reason: string;
  currPnl: ReturnType<typeof computePnlSummaryAndBuckets>;
  compPnl: ReturnType<typeof computePnlSummaryAndBuckets>;
}): ComparativePnlStatement {
  const { currPnl, compPnl, framework, isIfrs18Active } = opts;
  const cB = currPnl.buckets;
  const pB = compPnl.buckets;
  const cS = currPnl.summary;
  const pS = compPnl.summary;
  const codes = currPnl.bucketCodes;

  const lines: ComparativeStatementLine[] = [];

  if (isIfrs18Active) {
    // IFRS 18 layout: Operating -> Investing -> Financing -> Income Taxes
    lines.push(
      makeLine('op_rev_goods', 'Merchandise & POS Sales Revenue', 'OPERATING', cB.GOODS_REVENUE, pB.GOODS_REVENUE, codes.GOODS_REVENUE, { indent: 1, note_ref: 'NOTE-02' }),
      makeLine('op_rev_svc', 'Service, Route & Subscription Revenue', 'OPERATING', cB.SERVICE_REVENUE, pB.SERVICE_REVENUE, codes.SERVICE_REVENUE, { indent: 1, note_ref: 'NOTE-02' }),
      makeLine('op_rev_ret', 'Less: Sales Returns & Credit Notes', 'OPERATING', -cB.SALES_RETURNS, -pB.SALES_RETURNS, codes.SALES_RETURNS, { indent: 1, note_ref: 'NOTE-02' }),
      makeLine('op_rev_total', 'Net Operating Revenue', 'OPERATING', cS.revenue_minor, pS.revenue_minor, [...codes.GOODS_REVENUE, ...codes.SERVICE_REVENUE, ...codes.SALES_RETURNS], { is_subtotal: true, note_ref: 'NOTE-02' }),
      makeLine('op_cogs', 'Cost of Sales & Shrinkage', 'OPERATING', -cB.COGS, -pB.COGS, codes.COGS, { indent: 1, note_ref: 'NOTE-03' }),
      makeLine('op_gp', 'Gross Profit', 'OPERATING', cS.gross_profit_minor, pS.gross_profit_minor, [...codes.GOODS_REVENUE, ...codes.SERVICE_REVENUE, ...codes.SALES_RETURNS, ...codes.COGS], { is_subtotal: true }),
      makeLine('op_other_inc', 'Other Operating Income & Realised FX', 'OPERATING', cB.OTHER_OPERATING_INCOME, pB.OTHER_OPERATING_INCOME, codes.OTHER_OPERATING_INCOME, { indent: 1 }),
      makeLine('op_payroll', 'Employee Benefits & Commissions', 'OPERATING', -cB.PAYROLL_OPEX, -pB.PAYROLL_OPEX, codes.PAYROLL_OPEX, { indent: 1, note_ref: 'NOTE-03' }),
      makeLine('op_depr', 'Depreciation, Amortization & Impairment', 'OPERATING', -cB.DEPRECIATION_IMPAIRMENT_OPEX, -pB.DEPRECIATION_IMPAIRMENT_OPEX, codes.DEPRECIATION_IMPAIRMENT_OPEX, { indent: 1, note_ref: 'NOTE-03' }),
      makeLine('op_fleet', 'Fleet, Freight & Delivery Expenses', 'OPERATING', -cB.FLEET_OPEX, -pB.FLEET_OPEX, codes.FLEET_OPEX, { indent: 1, note_ref: 'NOTE-03' }),
      makeLine('op_ecl', 'Expected Credit Loss (ECL) Expense', 'OPERATING', -cB.ECL_BAD_DEBT_OPEX, -pB.ECL_BAD_DEBT_OPEX, codes.ECL_BAD_DEBT_OPEX, { indent: 1, note_ref: 'NOTE-06' }),
      makeLine('op_sell', 'Selling & Affiliate Expenses', 'OPERATING', -cB.SELLING_AFFILIATE_OPEX, -pB.SELLING_AFFILIATE_OPEX, codes.SELLING_AFFILIATE_OPEX, { indent: 1, note_ref: 'NOTE-03' }),
      makeLine('op_admin', 'General, Rent, Utilities & Operating FX', 'OPERATING', -cB.ADMIN_RENT_OPEX, -pB.ADMIN_RENT_OPEX, codes.ADMIN_RENT_OPEX, { indent: 1, note_ref: 'NOTE-03' }),
      makeLine('ifrs18_operating_profit', 'Operating Profit / (Loss) [IFRS 18 Subtotal]', 'OPERATING', cS.operating_profit_minor, pS.operating_profit_minor, [...codes.GOODS_REVENUE, ...codes.SERVICE_REVENUE, ...codes.SALES_RETURNS, ...codes.COGS, ...codes.OTHER_OPERATING_INCOME, ...codes.PAYROLL_OPEX, ...codes.DEPRECIATION_IMPAIRMENT_OPEX, ...codes.FLEET_OPEX, ...codes.ECL_BAD_DEBT_OPEX, ...codes.SELLING_AFFILIATE_OPEX, ...codes.ADMIN_RENT_OPEX], { is_subtotal: true }),
      makeLine('inv_income', 'Investing Income & Asset Disposal Gains', 'INVESTING', cB.INVESTING_INCOME, pB.INVESTING_INCOME, codes.INVESTING_INCOME, { indent: 1, note_ref: 'NOTE-04' }),
      makeLine('inv_expense', 'Investing Losses & Asset Disposal Losses', 'INVESTING', -cB.INVESTING_EXPENSE, -pB.INVESTING_EXPENSE, codes.INVESTING_EXPENSE, { indent: 1, note_ref: 'NOTE-04' }),
      makeLine('ifrs18_pbft', 'Profit / (Loss) Before Financing and Income Taxes [IFRS 18 Subtotal]', 'INVESTING', cS.profit_before_financing_and_tax_minor, pS.profit_before_financing_and_tax_minor, [...codes.INVESTING_INCOME, ...codes.INVESTING_EXPENSE], { is_subtotal: true }),
      makeLine('fin_costs', 'Lease & Debt Financing Expenses', 'FINANCING', -cB.FINANCE_COST, -pB.FINANCE_COST, codes.FINANCE_COST, { indent: 1 }),
      makeLine('ifrs18_pbt', 'Profit / (Loss) Before Income Taxes', 'FINANCING', cS.profit_before_tax_minor, pS.profit_before_tax_minor, codes.FINANCE_COST, { is_subtotal: true }),
      makeLine('tax_exp', 'Income, Turnover & Deferred Tax Expense', 'INCOME_TAX', -cB.INCOME_TAX, -pB.INCOME_TAX, codes.INCOME_TAX, { indent: 1, note_ref: 'NOTE-08' }),
      makeLine('net_profit', 'Net Profit / (Loss) for the Period', 'TOTAL', cS.net_profit_minor, pS.net_profit_minor, [], { is_total: true }),
    );
    if (framework !== 'MANAGEMENT') {
      lines.push(
        makeLine('oci_total', 'Other Comprehensive Income (Revaluation & FX Translation)', 'OCI', cS.oci_minor, pS.oci_minor, ['3040', '3060'], { indent: 1, note_ref: 'NOTE-09' }),
        makeLine('tci_total', 'Total Comprehensive Income', 'OCI', cS.total_comprehensive_income_minor, pS.total_comprehensive_income_minor, ['3040', '3060'], { is_total: true })
      );
    }
  } else if (framework === 'MANAGEMENT') {
    // Simplified management P&L layout
    lines.push(
      makeLine('mgmt_rev', 'Total Net Sales & Service Revenue', 'REVENUE', cS.revenue_minor, pS.revenue_minor, [...codes.GOODS_REVENUE, ...codes.SERVICE_REVENUE, ...codes.SALES_RETURNS], { is_subtotal: true, note_ref: 'NOTE-02' }),
      makeLine('mgmt_cogs', 'Cost of Goods Sold', 'COGS', -cS.cogs_minor, -pS.cogs_minor, codes.COGS, { indent: 1, note_ref: 'NOTE-03' }),
      makeLine('mgmt_gp', 'Gross Margin / Profit', 'COGS', cS.gross_profit_minor, pS.gross_profit_minor, [], { is_subtotal: true }),
      makeLine('mgmt_payroll', 'Staff Payroll & Commissions', 'OPEX', -cB.PAYROLL_OPEX, -pB.PAYROLL_OPEX, codes.PAYROLL_OPEX, { indent: 1 }),
      makeLine('mgmt_opex_other', 'Overheads, Rent, Fleet & Selling', 'OPEX', -(cB.ADMIN_RENT_OPEX + cB.FLEET_OPEX + cB.SELLING_AFFILIATE_OPEX + cB.ECL_BAD_DEBT_OPEX), -(pB.ADMIN_RENT_OPEX + pB.FLEET_OPEX + pB.SELLING_AFFILIATE_OPEX + pB.ECL_BAD_DEBT_OPEX), [...codes.ADMIN_RENT_OPEX, ...codes.FLEET_OPEX, ...codes.SELLING_AFFILIATE_OPEX, ...codes.ECL_BAD_DEBT_OPEX], { indent: 1 }),
      makeLine('mgmt_depr', 'Depreciation & Amortization', 'OPEX', -cB.DEPRECIATION_IMPAIRMENT_OPEX, -pB.DEPRECIATION_IMPAIRMENT_OPEX, codes.DEPRECIATION_IMPAIRMENT_OPEX, { indent: 1 }),
      makeLine('mgmt_ebitda_op', 'Operating Profit (EBIT)', 'OPEX', cS.operating_profit_minor, pS.operating_profit_minor, [], { is_subtotal: true }),
      makeLine('mgmt_non_op', 'Other Income, Disposals & Financing Net', 'OTHER', cS.investing_net_minor + cS.financing_net_minor, pS.investing_net_minor + pS.financing_net_minor, [...codes.INVESTING_INCOME, ...codes.INVESTING_EXPENSE, ...codes.FINANCE_COST], { indent: 1 }),
      makeLine('mgmt_tax', 'Income & Turnover Tax', 'INCOME_TAX', -cS.income_tax_minor, -pS.income_tax_minor, codes.INCOME_TAX, { indent: 1 }),
      makeLine('net_profit', 'Net Profit / (Loss)', 'TOTAL', cS.net_profit_minor, pS.net_profit_minor, [], { is_total: true }),
    );
  } else {
    // Standard IFRS_SME or FULL_IFRS layout (pre-IFRS 18)
    lines.push(
      makeLine('rev_goods', 'Sale of Goods Revenue', 'REVENUE', cB.GOODS_REVENUE, pB.GOODS_REVENUE, codes.GOODS_REVENUE, { indent: 1, note_ref: 'NOTE-02' }),
      makeLine('rev_svc', 'Rendering of Services & Subscriptions', 'REVENUE', cB.SERVICE_REVENUE, pB.SERVICE_REVENUE, codes.SERVICE_REVENUE, { indent: 1, note_ref: 'NOTE-02' }),
      makeLine('rev_ret', 'Less: Sales Returns & Allowances', 'REVENUE', -cB.SALES_RETURNS, -pB.SALES_RETURNS, codes.SALES_RETURNS, { indent: 1, note_ref: 'NOTE-02' }),
      makeLine('rev_total', 'Total Revenue', 'REVENUE', cS.revenue_minor, pS.revenue_minor, [...codes.GOODS_REVENUE, ...codes.SERVICE_REVENUE, ...codes.SALES_RETURNS], { is_subtotal: true, note_ref: 'NOTE-02' }),
      makeLine('cogs_total', 'Cost of Sales', 'COGS', -cS.cogs_minor, -pS.cogs_minor, codes.COGS, { indent: 1, note_ref: 'NOTE-03' }),
      makeLine('gross_profit', 'Gross Profit', 'COGS', cS.gross_profit_minor, pS.gross_profit_minor, [], { is_subtotal: true }),
      makeLine('other_income', 'Other Income (FX & Asset Disposals)', 'OTHER_INCOME', cS.other_operating_income_minor + cB.INVESTING_INCOME, pS.other_operating_income_minor + pB.INVESTING_INCOME, [...codes.OTHER_OPERATING_INCOME, ...codes.INVESTING_INCOME], { indent: 1 }),
      makeLine('opex_payroll', 'Employee Benefits Expense', 'OPEX', -cB.PAYROLL_OPEX, -pB.PAYROLL_OPEX, codes.PAYROLL_OPEX, { indent: 1, note_ref: 'NOTE-03' }),
      makeLine('opex_depr', 'Depreciation, Amortization & Impairment', 'OPEX', -(cB.DEPRECIATION_IMPAIRMENT_OPEX + cB.INVESTING_EXPENSE), -(pB.DEPRECIATION_IMPAIRMENT_OPEX + pB.INVESTING_EXPENSE), [...codes.DEPRECIATION_IMPAIRMENT_OPEX, ...codes.INVESTING_EXPENSE], { indent: 1, note_ref: 'NOTE-04' }),
      makeLine('opex_dist', 'Distribution, Fleet & Selling Costs', 'OPEX', -(cB.FLEET_OPEX + cB.SELLING_AFFILIATE_OPEX), -(pB.FLEET_OPEX + pB.SELLING_AFFILIATE_OPEX), [...codes.FLEET_OPEX, ...codes.SELLING_AFFILIATE_OPEX], { indent: 1 }),
      makeLine('opex_admin', 'Administrative, Rent & Credit Loss Expense', 'OPEX', -(cB.ADMIN_RENT_OPEX + cB.ECL_BAD_DEBT_OPEX), -(pB.ADMIN_RENT_OPEX + pB.ECL_BAD_DEBT_OPEX), [...codes.ADMIN_RENT_OPEX, ...codes.ECL_BAD_DEBT_OPEX], { indent: 1 }),
      makeLine('op_profit', 'Results from Operating Activities', 'OPEX', cS.profit_before_financing_and_tax_minor, pS.profit_before_financing_and_tax_minor, [], { is_subtotal: true }),
      makeLine('fin_cost', 'Finance Costs (Leases & Borrowings)', 'FINANCE', cS.financing_net_minor, pS.financing_net_minor, codes.FINANCE_COST, { indent: 1 }),
      makeLine('pbt', 'Profit / (Loss) Before Income Tax', 'FINANCE', cS.profit_before_tax_minor, pS.profit_before_tax_minor, [], { is_subtotal: true }),
      makeLine('income_tax', 'Income Tax Expense', 'TAX', -cS.income_tax_minor, -pS.income_tax_minor, codes.INCOME_TAX, { indent: 1, note_ref: 'NOTE-08' }),
      makeLine('net_profit', 'Profit / (Loss) for the Period', 'TOTAL', cS.net_profit_minor, pS.net_profit_minor, [], { is_total: true }),
    );
    if (framework === 'FULL_IFRS') {
      lines.push(
        makeLine('oci_reval', 'Other Comprehensive Income: Property Revaluation & FX Translation', 'OCI', cS.oci_minor, pS.oci_minor, ['3040', '3060'], { indent: 1, note_ref: 'NOTE-09' }),
        makeLine('tci', 'Total Comprehensive Income for the Period', 'OCI', cS.total_comprehensive_income_minor, pS.total_comprehensive_income_minor, ['3040', '3060'], { is_total: true })
      );
    }
  }

  return {
    framework,
    is_ifrs18_active: isIfrs18Active,
    ifrs18_effective_from: opts.ifrs18EffectiveFrom,
    ifrs18_activation_reason: opts.ifrs18Reason,
    lines,
    current_summary_minor: cS,
    comparative_summary_minor: pS,
  };
}

interface BsBucketTotals {
  cash_minor: number;
  cash_codes: string[];
  receivables_gross_minor: number;
  ecl_allowance_minor: number; // contra-asset positive credit balance
  receivables_net_minor: number;
  receivables_codes: string[];
  inventory_minor: number;
  inventory_codes: string[];
  prepayments_tax_assets_minor: number;
  prepayments_codes: string[];
  current_assets_minor: number;
  ppe_gross_minor: number;
  ppe_accum_dep_imp_minor: number;
  ppe_net_minor: number;
  ppe_codes: string[];
  rou_net_minor: number;
  rou_codes: string[];
  deferred_tax_asset_minor: number;
  non_current_assets_minor: number;
  total_assets_minor: number;
  payables_minor: number;
  payables_codes: string[];
  tax_payables_minor: number;
  tax_payable_codes: string[];
  payroll_liabilities_minor: number;
  payroll_codes: string[];
  accruals_deferred_provisions_minor: number;
  accruals_codes: string[];
  current_liabilities_minor: number;
  lease_liabilities_minor: number;
  deferred_tax_liability_minor: number;
  non_current_liabilities_minor: number;
  total_liabilities_minor: number;
  share_capital_minor: number;
  capital_codes: string[];
  retained_and_prior_reserves_minor: number;
  oci_reserves_minor: number;
  drawings_minor: number;
  nci_minor: number;
  current_earnings_minor: number;
  equity_minor: number;
  total_liabilities_and_equity_minor: number;
  imbalance_minor: number;
  balanced: boolean;
}

function computeBalanceSheetSnapshot(
  cumMap: Map<string, { debit: number; credit: number; natural: number }>,
  coaMap: Map<string, NormalizedCoaInfo>
): BsBucketTotals {
  const allCodes = new Set<string>([...coaMap.keys(), ...cumMap.keys()]);

  let cash_minor = 0;
  let receivables_gross_minor = 0;
  let ecl_allowance_minor = 0;
  let inventory_minor = 0;
  let prepayments_tax_assets_minor = 0;
  let ppe_gross_minor = 0;
  let ppe_accum_dep_imp_minor = 0;
  let rou_net_minor = 0;
  let deferred_tax_asset_minor = 0;

  let payables_minor = 0;
  let tax_payables_minor = 0;
  let payroll_liabilities_minor = 0;
  let accruals_deferred_provisions_minor = 0;
  let lease_liabilities_minor = 0;
  let deferred_tax_liability_minor = 0;

  let share_capital_minor = 0;
  let retained_and_prior_reserves_minor = 0;
  let oci_reserves_minor = 0;
  let drawings_minor = 0;
  let nci_minor = 0;
  let revenueCum = 0;
  let expenseCum = 0;

  const cash_codes = new Set<string>();
  const receivables_codes = new Set<string>();
  const inventory_codes = new Set<string>();
  const prepayments_codes = new Set<string>();
  const ppe_codes = new Set<string>();
  const rou_codes = new Set<string>();
  const payables_codes = new Set<string>();
  const tax_payable_codes = new Set<string>();
  const payroll_codes = new Set<string>();
  const accruals_codes = new Set<string>();
  const capital_codes = new Set<string>();

  for (const code of allCodes) {
    const info = coaMap.get(code) || {
      account_code: code,
      name: `Account ${code}`,
      account_type: inferAccountTypeFromCode(code),
      normal_side: (inferAccountTypeFromCode(code) === 'ASSET' || inferAccountTypeFromCode(code) === 'EXPENSE' ? 'DEBIT' : 'CREDIT') as ErpNormalSide,
      subtype: '',
      is_postable: true,
    };
    if (!info.is_postable) continue;
    const bal = getNaturalBalance(cumMap, code);
    const st = info.subtype;

    if (info.account_type === 'REVENUE') {
      revenueCum += bal; // contra revenue 4030 has DEBIT normal -> positive bal reduces? Wait:
      // Wait: for 4030, normal_side is DEBIT, so natural = Dr - Cr > 0! Revenue should SUBTRACT 4030!
      // Let's handle sign explicitly using debit/credit totals for all P&L accounts in cumulative equity:
      continue;
    }
    if (info.account_type === 'EXPENSE') {
      continue;
    }

    if (info.account_type === 'ASSET') {
      if (st === 'cash' || code.startsWith('10')) {
        cash_minor += bal;
        cash_codes.add(code);
      } else if (st === 'contra_receivable' || code === '1150') {
        ecl_allowance_minor += info.normal_side === 'CREDIT' ? bal : -bal;
        receivables_codes.add(code);
      } else if (
        st === 'receivable' ||
        st === 'staff_receivable' ||
        st === 'inter_branch' ||
        st === 'intercompany' ||
        code.startsWith('11')
      ) {
        receivables_gross_minor += bal;
        receivables_codes.add(code);
      } else if (
        st === 'inventory' ||
        st === 'inventory_transit' ||
        st === 'inventory_consignment' ||
        code.startsWith('12') ||
        (code.startsWith('13') && Number(code) < 1340)
      ) {
        inventory_minor += bal;
        inventory_codes.add(code);
      } else if (st === 'tax_asset' || st === 'prepayment' || code === '1350' || code === '1360') {
        prepayments_tax_assets_minor += bal;
        prepayments_codes.add(code);
      } else if (st === 'fixed_asset_rou' || code === '1530') {
        rou_net_minor += bal;
        rou_codes.add(code);
      } else if (st === 'contra_rou_asset' || code === '1535') {
        rou_net_minor -= info.normal_side === 'CREDIT' ? bal : -bal;
        rou_codes.add(code);
      } else if (st === 'contra_fixed_asset' || code === '1510' || code === '1540') {
        ppe_accum_dep_imp_minor += info.normal_side === 'CREDIT' ? bal : -bal;
        ppe_codes.add(code);
      } else if (st === 'deferred_tax_asset' || code === '1590') {
        deferred_tax_asset_minor += bal;
      } else if (st === 'fixed_asset' || code.startsWith('15')) {
        ppe_gross_minor += bal;
        ppe_codes.add(code);
      } else {
        prepayments_tax_assets_minor += bal;
        prepayments_codes.add(code);
      }
    } else if (info.account_type === 'LIABILITY') {
      if (st === 'lease_liability' || code === '2510') {
        lease_liabilities_minor += bal;
      } else if (st === 'deferred_tax_liability' || code === '2590') {
        deferred_tax_liability_minor += bal;
      } else if (st === 'tax_liability' || code === '2100' || code === '2130' || code === '2140') {
        tax_payables_minor += bal;
        tax_payable_codes.add(code);
      } else if (
        st === 'payroll_liability' ||
        st === 'payroll_statutory' ||
        st === 'payroll_deduction' ||
        (code.startsWith('22') && Number(code) < 2250)
      ) {
        payroll_liabilities_minor += bal;
        payroll_codes.add(code);
      } else if (
        st === 'payable' ||
        st === 'inter_branch' ||
        st === 'intercompany' ||
        code === '2010' ||
        code === '2020' ||
        code === '2190' ||
        code === '2195'
      ) {
        payables_minor += bal;
        payables_codes.add(code);
      } else {
        accruals_deferred_provisions_minor += bal;
        accruals_codes.add(code);
      }
    } else if (info.account_type === 'EQUITY') {
      if (st === 'drawings' || code === '3100') {
        drawings_minor += info.normal_side === 'DEBIT' ? bal : -bal;
        capital_codes.add(code);
      } else if (st === 'minority_interest' || code === '3050') {
        nci_minor += bal;
      } else if (
        st === 'revaluation_reserve' ||
        st === 'fx_translation_reserve' ||
        code === '3040' ||
        code === '3060'
      ) {
        oci_reserves_minor += bal;
      } else if (st === 'capital' || code === '3010') {
        share_capital_minor += bal;
        capital_codes.add(code);
      } else {
        retained_and_prior_reserves_minor += bal;
        capital_codes.add(code);
      }
    }
  }

  // Exact cumulative P&L (Credit - Debit across REVENUE & EXPENSE accounts)
  let pnlCumNetMinor = 0;
  for (const code of allCodes) {
    const info = coaMap.get(code) || {
      account_code: code,
      name: `Account ${code}`,
      account_type: inferAccountTypeFromCode(code),
      normal_side: (inferAccountTypeFromCode(code) === 'REVENUE' ? 'CREDIT' : 'DEBIT') as ErpNormalSide,
      subtype: '',
      is_postable: true,
    };
    if (!info.is_postable) continue;
    if (info.account_type === 'REVENUE' || info.account_type === 'EXPENSE') {
      const entry = cumMap.get(code);
      if (entry) {
        pnlCumNetMinor += entry.credit - entry.debit;
      }
    }
  }
  void revenueCum;
  void expenseCum;

  const receivables_net_minor = receivables_gross_minor - ecl_allowance_minor;
  const current_assets_minor =
    cash_minor + receivables_net_minor + inventory_minor + prepayments_tax_assets_minor;
  const ppe_net_minor = ppe_gross_minor - ppe_accum_dep_imp_minor;
  const non_current_assets_minor =
    ppe_net_minor + rou_net_minor + deferred_tax_asset_minor;
  const total_assets_minor = current_assets_minor + non_current_assets_minor;

  const current_liabilities_minor =
    payables_minor +
    tax_payables_minor +
    payroll_liabilities_minor +
    accruals_deferred_provisions_minor;
  const non_current_liabilities_minor =
    lease_liabilities_minor + deferred_tax_liability_minor;
  const total_liabilities_minor =
    current_liabilities_minor + non_current_liabilities_minor;

  const equity_minor =
    share_capital_minor +
    retained_and_prior_reserves_minor +
    oci_reserves_minor +
    nci_minor +
    pnlCumNetMinor -
    drawings_minor;

  const total_liabilities_and_equity_minor = total_liabilities_minor + equity_minor;
  const imbalance_minor = total_assets_minor - total_liabilities_and_equity_minor;

  return {
    cash_minor,
    cash_codes: Array.from(cash_codes).sort(),
    receivables_gross_minor,
    ecl_allowance_minor,
    receivables_net_minor,
    receivables_codes: Array.from(receivables_codes).sort(),
    inventory_minor,
    inventory_codes: Array.from(inventory_codes).sort(),
    prepayments_tax_assets_minor,
    prepayments_codes: Array.from(prepayments_codes).sort(),
    current_assets_minor,
    ppe_gross_minor,
    ppe_accum_dep_imp_minor,
    ppe_net_minor,
    ppe_codes: Array.from(ppe_codes).sort(),
    rou_net_minor,
    rou_codes: Array.from(rou_codes).sort(),
    deferred_tax_asset_minor,
    non_current_assets_minor,
    total_assets_minor,
    payables_minor,
    payables_codes: Array.from(payables_codes).sort(),
    tax_payables_minor,
    tax_payable_codes: Array.from(tax_payable_codes).sort(),
    payroll_liabilities_minor,
    payroll_codes: Array.from(payroll_codes).sort(),
    accruals_deferred_provisions_minor,
    accruals_codes: Array.from(accruals_codes).sort(),
    current_liabilities_minor,
    lease_liabilities_minor,
    deferred_tax_liability_minor,
    non_current_liabilities_minor,
    total_liabilities_minor,
    share_capital_minor,
    capital_codes: Array.from(capital_codes).sort(),
    retained_and_prior_reserves_minor,
    oci_reserves_minor,
    drawings_minor,
    nci_minor,
    current_earnings_minor: pnlCumNetMinor,
    equity_minor,
    total_liabilities_and_equity_minor,
    imbalance_minor,
    balanced: imbalance_minor === 0,
  };
}

function buildComparativeBalanceSheet(
  framework: ReportingFramework,
  curr: BsBucketTotals,
  comp: BsBucketTotals
): ComparativeBalanceSheet {
  const lines: ComparativeStatementLine[] = [
    makeLine('bs_cash', 'Cash, M-Pesa & Bank Balances', 'CURRENT_ASSETS', curr.cash_minor, comp.cash_minor, curr.cash_codes, { indent: 1, note_ref: 'NOTE-05' }),
    makeLine('bs_ar', 'Trade & Other Receivables (Net of ECL)', 'CURRENT_ASSETS', curr.receivables_net_minor, comp.receivables_net_minor, curr.receivables_codes, { indent: 1, note_ref: 'NOTE-06' }),
    makeLine('bs_inv', 'Inventories', 'CURRENT_ASSETS', curr.inventory_minor, comp.inventory_minor, curr.inventory_codes, { indent: 1, note_ref: 'NOTE-07' }),
    makeLine('bs_prep', 'Prepayments & Input VAT Receivable', 'CURRENT_ASSETS', curr.prepayments_tax_assets_minor, comp.prepayments_tax_assets_minor, curr.prepayments_codes, { indent: 1 }),
    makeLine('bs_cur_assets', 'Total Current Assets', 'CURRENT_ASSETS', curr.current_assets_minor, comp.current_assets_minor, [...curr.cash_codes, ...curr.receivables_codes, ...curr.inventory_codes, ...curr.prepayments_codes], { is_subtotal: true }),
    makeLine('bs_ppe', 'Property, Plant & Equipment (Net)', 'NON_CURRENT_ASSETS', curr.ppe_net_minor, comp.ppe_net_minor, curr.ppe_codes, { indent: 1, note_ref: 'NOTE-04' }),
    makeLine('bs_rou', 'Right-of-Use (ROU) Lease Assets (Net)', 'NON_CURRENT_ASSETS', curr.rou_net_minor, comp.rou_net_minor, curr.rou_codes, { indent: 1, note_ref: 'NOTE-04' }),
    makeLine('bs_dta', 'Deferred Tax Assets', 'NON_CURRENT_ASSETS', curr.deferred_tax_asset_minor, comp.deferred_tax_asset_minor, ['1590'], { indent: 1 }),
    makeLine('bs_non_cur_assets', 'Total Non-Current Assets', 'NON_CURRENT_ASSETS', curr.non_current_assets_minor, comp.non_current_assets_minor, [...curr.ppe_codes, ...curr.rou_codes, '1590'], { is_subtotal: true }),
    makeLine('bs_total_assets', 'Total Assets', 'ASSETS_TOTAL', curr.total_assets_minor, comp.total_assets_minor, [], { is_total: true }),
    makeLine('bs_ap', 'Trade & Consignor Payables', 'CURRENT_LIABILITIES', curr.payables_minor, comp.payables_minor, curr.payables_codes, { indent: 1, note_ref: 'NOTE-08' }),
    makeLine('bs_tax_pay', 'VAT, Turnover & Income Tax Payables', 'CURRENT_LIABILITIES', curr.tax_payables_minor, comp.tax_payables_minor, curr.tax_payable_codes, { indent: 1, note_ref: 'NOTE-08' }),
    makeLine('bs_payroll_pay', 'Payroll & Statutory Liabilities', 'CURRENT_LIABILITIES', curr.payroll_liabilities_minor, comp.payroll_liabilities_minor, curr.payroll_codes, { indent: 1, note_ref: 'NOTE-08' }),
    makeLine('bs_accruals', 'Accruals, Deferred Revenue & Provisions', 'CURRENT_LIABILITIES', curr.accruals_deferred_provisions_minor, comp.accruals_deferred_provisions_minor, curr.accruals_codes, { indent: 1, note_ref: 'NOTE-08' }),
    makeLine('bs_cur_liab', 'Total Current Liabilities', 'CURRENT_LIABILITIES', curr.current_liabilities_minor, comp.current_liabilities_minor, [...curr.payables_codes, ...curr.tax_payable_codes, ...curr.payroll_codes, ...curr.accruals_codes], { is_subtotal: true }),
    makeLine('bs_lease_liab', 'Lease Liabilities (IFRS 16)', 'NON_CURRENT_LIABILITIES', curr.lease_liabilities_minor, comp.lease_liabilities_minor, ['2510'], { indent: 1 }),
    makeLine('bs_dtl', 'Deferred Tax Liabilities', 'NON_CURRENT_LIABILITIES', curr.deferred_tax_liability_minor, comp.deferred_tax_liability_minor, ['2590'], { indent: 1 }),
    makeLine('bs_non_cur_liab', 'Total Non-Current Liabilities', 'NON_CURRENT_LIABILITIES', curr.non_current_liabilities_minor, comp.non_current_liabilities_minor, ['2510', '2590'], { is_subtotal: true }),
    makeLine('bs_total_liab', 'Total Liabilities', 'LIABILITIES_TOTAL', curr.total_liabilities_minor, comp.total_liabilities_minor, [], { is_subtotal: true }),
    makeLine('bs_capital', 'Owner / Share Capital', 'EQUITY', curr.share_capital_minor, comp.share_capital_minor, ['3010'], { indent: 1, note_ref: 'NOTE-09' }),
    makeLine('bs_retained', 'Retained Earnings & Reserves', 'EQUITY', curr.retained_and_prior_reserves_minor + curr.current_earnings_minor, comp.retained_and_prior_reserves_minor + comp.current_earnings_minor, ['3020', '3030'], { indent: 1, note_ref: 'NOTE-09' }),
    makeLine('bs_oci', 'Revaluation & FX Translation Reserves (OCI)', 'EQUITY', curr.oci_reserves_minor, comp.oci_reserves_minor, ['3040', '3060'], { indent: 1, note_ref: 'NOTE-09' }),
    makeLine('bs_nci', 'Non-Controlling Interest (NCI)', 'EQUITY', curr.nci_minor, comp.nci_minor, ['3050'], { indent: 1, note_ref: 'NOTE-09' }),
    makeLine('bs_drawings', 'Less: Owner Drawings', 'EQUITY', -curr.drawings_minor, -comp.drawings_minor, ['3100'], { indent: 1, note_ref: 'NOTE-09' }),
    makeLine('bs_total_equity', 'Total Equity', 'EQUITY', curr.equity_minor, comp.equity_minor, [], { is_subtotal: true }),
    makeLine('bs_total_le', 'Total Liabilities & Equity', 'TOTAL', curr.total_liabilities_and_equity_minor, comp.total_liabilities_and_equity_minor, [], { is_total: true }),
  ];

  return {
    framework,
    lines,
    current_summary_minor: {
      current_assets_minor: curr.current_assets_minor,
      non_current_assets_minor: curr.non_current_assets_minor,
      total_assets_minor: curr.total_assets_minor,
      current_liabilities_minor: curr.current_liabilities_minor,
      non_current_liabilities_minor: curr.non_current_liabilities_minor,
      total_liabilities_minor: curr.total_liabilities_minor,
      equity_minor: curr.equity_minor,
      total_liabilities_and_equity_minor: curr.total_liabilities_and_equity_minor,
      imbalance_minor: curr.imbalance_minor,
      balanced: curr.balanced,
    },
    comparative_summary_minor: {
      current_assets_minor: comp.current_assets_minor,
      non_current_assets_minor: comp.non_current_assets_minor,
      total_assets_minor: comp.total_assets_minor,
      current_liabilities_minor: comp.current_liabilities_minor,
      non_current_liabilities_minor: comp.non_current_liabilities_minor,
      total_liabilities_minor: comp.total_liabilities_minor,
      equity_minor: comp.equity_minor,
      total_liabilities_and_equity_minor: comp.total_liabilities_and_equity_minor,
      imbalance_minor: comp.imbalance_minor,
      balanced: comp.balanced,
    },
  };
}

interface IndirectPeriodCalc {
  net_profit_minor: number;
  depr_impairment_addback_minor: number;
  disposal_gain_loss_adj_minor: number; // -gain + loss
  ecl_non_cash_adj_minor: number; // change in ECL allowance (1150) already reflected in net AR if using net AR delta, or gross AR + ecl
  delta_ar_minor: number; // -(end - start) cash effect
  delta_inv_minor: number; // -(end - start) cash effect
  delta_prep_tax_asset_minor: number;
  delta_ap_minor: number; // +(end - start) cash effect
  delta_tax_payroll_accruals_minor: number;
  operating_cash_minor: number;
  investing_ppe_rou_minor: number;
  investing_cash_minor: number;
  financing_capital_minor: number;
  financing_drawings_minor: number;
  financing_leases_minor: number;
  financing_cash_minor: number;
  net_cash_change_minor: number;
  opening_cash_minor: number;
  closing_cash_computed_minor: number;
  closing_cash_ledger_minor: number;
  reconciliation_diff_minor: number;
}

function computeIndirectPeriod(
  pnl: ReturnType<typeof computePnlSummaryAndBuckets>,
  startBs: BsBucketTotals,
  endBs: BsBucketTotals
): IndirectPeriodCalc {
  const net_profit_minor = pnl.summary.net_profit_minor;
  const depr_impairment_addback_minor = pnl.buckets.DEPRECIATION_IMPAIRMENT_OPEX;
  const disposal_gain_loss_adj_minor =
    pnl.buckets.INVESTING_EXPENSE - pnl.buckets.INVESTING_INCOME;

  // Working capital changes using Net Receivables (incorporates 1150 ECL automatically without double-counting 5250),
  // Inventory, Prepayments/VAT Input, Payables, Tax/Payroll/Accruals
  const delta_ar_minor = -(endBs.receivables_net_minor - startBs.receivables_net_minor);
  const delta_inv_minor = -(endBs.inventory_minor - startBs.inventory_minor);
  const delta_prep_tax_asset_minor = -(
    endBs.prepayments_tax_assets_minor - startBs.prepayments_tax_assets_minor
  );
  const delta_ap_minor = endBs.payables_minor - startBs.payables_minor;
  const delta_tax_payroll_accruals_minor =
    endBs.tax_payables_minor -
    startBs.tax_payables_minor +
    (endBs.payroll_liabilities_minor - startBs.payroll_liabilities_minor) +
    (endBs.accruals_deferred_provisions_minor - startBs.accruals_deferred_provisions_minor) +
    (endBs.deferred_tax_liability_minor - startBs.deferred_tax_liability_minor) -
    (endBs.deferred_tax_asset_minor - startBs.deferred_tax_asset_minor);

  const operating_cash_minor =
    net_profit_minor +
    depr_impairment_addback_minor +
    disposal_gain_loss_adj_minor +
    delta_ar_minor +
    delta_inv_minor +
    delta_prep_tax_asset_minor +
    delta_ap_minor +
    delta_tax_payroll_accruals_minor;

  // Investing cash flow identity: -(Delta Net PPE/ROU ex-reval OCI + Period Depr/Impairment + Loss - Gain)
  const deltaNetFixedAssets =
    endBs.ppe_net_minor +
    endBs.rou_net_minor -
    (startBs.ppe_net_minor + startBs.rou_net_minor);
  const deltaRevalAndOci = endBs.oci_reserves_minor - startBs.oci_reserves_minor;
  const investing_ppe_rou_minor = -(
    deltaNetFixedAssets -
    deltaRevalAndOci +
    depr_impairment_addback_minor +
    disposal_gain_loss_adj_minor
  );
  const investing_cash_minor = investing_ppe_rou_minor;

  // Financing cash flow: Capital + Reserves/NCI + Lease Liability - Drawings
  const financing_capital_minor =
    endBs.share_capital_minor -
    startBs.share_capital_minor +
    (endBs.nci_minor - startBs.nci_minor);
  const financing_drawings_minor = -(endBs.drawings_minor - startBs.drawings_minor);
  const financing_leases_minor =
    endBs.lease_liabilities_minor - startBs.lease_liabilities_minor;
  const financing_cash_minor =
    financing_capital_minor + financing_drawings_minor + financing_leases_minor;

  const net_cash_change_minor =
    operating_cash_minor + investing_cash_minor + financing_cash_minor;
  const opening_cash_minor = startBs.cash_minor;
  const closing_cash_computed_minor = opening_cash_minor + net_cash_change_minor;
  const closing_cash_ledger_minor = endBs.cash_minor;
  const reconciliation_diff_minor =
    closing_cash_ledger_minor - closing_cash_computed_minor;

  return {
    net_profit_minor,
    depr_impairment_addback_minor,
    disposal_gain_loss_adj_minor,
    ecl_non_cash_adj_minor: 0,
    delta_ar_minor,
    delta_inv_minor,
    delta_prep_tax_asset_minor,
    delta_ap_minor,
    delta_tax_payroll_accruals_minor,
    operating_cash_minor,
    investing_ppe_rou_minor,
    investing_cash_minor,
    financing_capital_minor,
    financing_drawings_minor,
    financing_leases_minor,
    financing_cash_minor,
    net_cash_change_minor,
    opening_cash_minor,
    closing_cash_computed_minor,
    closing_cash_ledger_minor,
    reconciliation_diff_minor,
  };
}

function buildIndirectCashFlow(
  curr: IndirectPeriodCalc,
  comp: IndirectPeriodCalc
): IndirectCashFlowStatement {
  const lines: ComparativeStatementLine[] = [
    makeLine('cf_ind_np', 'Net Profit / (Loss) for the Period', 'OPERATING', curr.net_profit_minor, comp.net_profit_minor, [], { indent: 1 }),
    makeLine('cf_ind_depr', 'Add: Depreciation, Amortization & Impairment', 'OPERATING', curr.depr_impairment_addback_minor, comp.depr_impairment_addback_minor, ['5240', '5245'], { indent: 1 }),
    makeLine('cf_ind_disp', 'Adjustment: (Gain) / Loss on Asset Disposals', 'OPERATING', curr.disposal_gain_loss_adj_minor, comp.disposal_gain_loss_adj_minor, ['4140', '5246'], { indent: 1 }),
    makeLine('cf_ind_ar', 'Working Capital: (Increase) / Decrease in Receivables', 'OPERATING', curr.delta_ar_minor, comp.delta_ar_minor, ['1100', '1120', '1140', '1150'], { indent: 1 }),
    makeLine('cf_ind_inv', 'Working Capital: (Increase) / Decrease in Inventories', 'OPERATING', curr.delta_inv_minor, comp.delta_inv_minor, ['1210', '1300', '1320', '1330'], { indent: 1 }),
    makeLine('cf_ind_prep', 'Working Capital: (Increase) / Decrease in Prepayments & Input VAT', 'OPERATING', curr.delta_prep_tax_asset_minor, comp.delta_prep_tax_asset_minor, ['1350', '1360'], { indent: 1 }),
    makeLine('cf_ind_ap', 'Working Capital: Increase / (Decrease) in Trade Payables', 'OPERATING', curr.delta_ap_minor, comp.delta_ap_minor, ['2010', '2020'], { indent: 1 }),
    makeLine('cf_ind_accr', 'Working Capital: Increase / (Decrease) in Tax, Payroll & Accruals', 'OPERATING', curr.delta_tax_payroll_accruals_minor, comp.delta_tax_payroll_accruals_minor, ['2100', '2130', '2140', '2200', '2210', '2250', '2300', '2450'], { indent: 1 }),
    makeLine('cf_ind_op_net', 'Net Cash from Operating Activities (Indirect)', 'OPERATING', curr.operating_cash_minor, comp.operating_cash_minor, [], { is_subtotal: true }),
    makeLine('cf_ind_inv_ppe', 'Net Cash (Used in) / From PPE & ROU Asset Additions/Disposals', 'INVESTING', curr.investing_ppe_rou_minor, comp.investing_ppe_rou_minor, ['1500', '1520', '1530', '4140', '5246'], { indent: 1 }),
    makeLine('cf_ind_inv_net', 'Net Cash from Investing Activities', 'INVESTING', curr.investing_cash_minor, comp.investing_cash_minor, [], { is_subtotal: true }),
    makeLine('cf_ind_fin_cap', 'Capital Contributions & Equity Subscriptions', 'FINANCING', curr.financing_capital_minor, comp.financing_capital_minor, ['3010', '3050'], { indent: 1 }),
    makeLine('cf_ind_fin_draw', 'Owner Drawings / Distributions', 'FINANCING', curr.financing_drawings_minor, comp.financing_drawings_minor, ['3100'], { indent: 1 }),
    makeLine('cf_ind_fin_lease', 'Lease & Debt Financing Principal Movement', 'FINANCING', curr.financing_leases_minor, comp.financing_leases_minor, ['2510'], { indent: 1 }),
    makeLine('cf_ind_fin_net', 'Net Cash from Financing Activities', 'FINANCING', curr.financing_cash_minor, comp.financing_cash_minor, [], { is_subtotal: true }),
    makeLine('cf_ind_net_chg', 'Net Increase / (Decrease) in Cash & Equivalents', 'SUMMARY', curr.net_cash_change_minor, comp.net_cash_change_minor, [], { is_subtotal: true }),
    makeLine('cf_ind_open', 'Opening Cash & Equivalents', 'SUMMARY', curr.opening_cash_minor, comp.opening_cash_minor, ['1010', '1020', '1030'], { indent: 1 }),
    makeLine('cf_ind_close', 'Closing Cash & Equivalents (Ledger Tie-Out)', 'SUMMARY', curr.closing_cash_ledger_minor, comp.closing_cash_ledger_minor, ['1010', '1020', '1030'], { is_total: true }),
  ];

  return {
    method: 'INDIRECT',
    lines,
    current_summary_minor: {
      operating_cash_minor: curr.operating_cash_minor,
      investing_cash_minor: curr.investing_cash_minor,
      financing_cash_minor: curr.financing_cash_minor,
      net_cash_change_minor: curr.net_cash_change_minor,
      opening_cash_minor: curr.opening_cash_minor,
      closing_cash_computed_minor: curr.closing_cash_computed_minor,
      closing_cash_ledger_minor: curr.closing_cash_ledger_minor,
      reconciliation_diff_minor: curr.reconciliation_diff_minor,
    },
    comparative_summary_minor: {
      operating_cash_minor: comp.operating_cash_minor,
      investing_cash_minor: comp.investing_cash_minor,
      financing_cash_minor: comp.financing_cash_minor,
      net_cash_change_minor: comp.net_cash_change_minor,
      opening_cash_minor: comp.opening_cash_minor,
      closing_cash_computed_minor: comp.closing_cash_computed_minor,
      closing_cash_ledger_minor: comp.closing_cash_ledger_minor,
      reconciliation_diff_minor: comp.reconciliation_diff_minor,
    },
  };
}

interface DirectPeriodCalc {
  receipts_customers_minor: number;
  receipts_other_minor: number;
  payments_suppliers_minor: number;
  payments_staff_minor: number;
  payments_opex_minor: number;
  payments_tax_minor: number;
  operating_inflows_minor: number;
  operating_outflows_minor: number;
  operating_cash_minor: number;
  investing_cash_minor: number;
  financing_cash_minor: number;
  net_cash_change_minor: number;
  opening_cash_minor: number;
  closing_cash_computed_minor: number;
  closing_cash_ledger_minor: number;
  reconciliation_diff_minor: number;
}

function classifyDirectCashRow(
  code: string,
  coaMap: Map<string, NormalizedCoaInfo>
):
  | 'CUST_RECEIPT'
  | 'SUPPLIER_PAY'
  | 'STAFF_PAY'
  | 'OPEX_PAY'
  | 'TAX_PAY'
  | 'INVESTING'
  | 'FINANCING'
  | 'OTHER_OP' {
  const st = coaMap.get(code)?.subtype || '';
  if (
    code.startsWith('15') ||
    st === 'fixed_asset' ||
    st === 'fixed_asset_rou' ||
    code === '4140' ||
    code === '5246'
  ) {
    return 'INVESTING';
  }
  if (
    code.startsWith('30') ||
    code.startsWith('31') ||
    code === '2510' ||
    code === '5280' ||
    st === 'lease_liability' ||
    st === 'finance_cost'
  ) {
    return 'FINANCING';
  }
  if (
    code === '2100' ||
    code === '2130' ||
    code === '2140' ||
    code === '5290' ||
    code === '5295' ||
    code === '5296'
  ) {
    return 'TAX_PAY';
  }
  if (
    code === '1140' ||
    code.startsWith('220') ||
    code.startsWith('221') ||
    code.startsWith('222') ||
    code.startsWith('223') ||
    code.startsWith('224') ||
    code === '5210' ||
    code === '5212' ||
    code === '5215'
  ) {
    return 'STAFF_PAY';
  }
  if (
    code.startsWith('40') ||
    code === '1100' ||
    code === '1120' ||
    code === '2300' ||
    code === '2310'
  ) {
    return 'CUST_RECEIPT';
  }
  if (
    code === '1300' ||
    code === '1210' ||
    code === '1320' ||
    code === '1330' ||
    code === '2010' ||
    code === '2020' ||
    code === '5010' ||
    code === '5015' ||
    code === '5110'
  ) {
    return 'SUPPLIER_PAY';
  }
  if (code.startsWith('52') || code === '1350' || code === '1360' || code === '2250' || code === '2260') {
    return 'OPEX_PAY';
  }
  return 'OTHER_OP';
}

function computeDirectPeriod(
  rows: readonly CashCounterpartFlowRow[],
  coaMap: Map<string, NormalizedCoaInfo>,
  openingCashMinor: number,
  closingCashLedgerMinor: number
): DirectPeriodCalc {
  let receipts_customers_minor = 0;
  let receipts_other_minor = 0;
  let payments_suppliers_minor = 0;
  let payments_staff_minor = 0;
  let payments_opex_minor = 0;
  let payments_tax_minor = 0;
  let investing_cash_minor = 0;
  let financing_cash_minor = 0;

  for (const r of rows) {
    const code = String(r.counterpart_account_code || '').trim();
    const amt = Math.trunc(r.cash_delta_minor || 0);
    if (!code || amt === 0) continue;
    // Ignore intra-cash transfers (1010 <-> 1020 <-> 1030) for external cash flow statement
    if (code.startsWith('10')) continue;
    const bucket = classifyDirectCashRow(code, coaMap);
    switch (bucket) {
      case 'CUST_RECEIPT':
        receipts_customers_minor += amt;
        break;
      case 'SUPPLIER_PAY':
        payments_suppliers_minor += amt;
        break;
      case 'STAFF_PAY':
        payments_staff_minor += amt;
        break;
      case 'OPEX_PAY':
        payments_opex_minor += amt;
        break;
      case 'TAX_PAY':
        payments_tax_minor += amt;
        break;
      case 'INVESTING':
        investing_cash_minor += amt;
        break;
      case 'FINANCING':
        financing_cash_minor += amt;
        break;
      default:
        receipts_other_minor += amt;
        break;
    }
  }

  const opComponents = [
    receipts_customers_minor,
    receipts_other_minor,
    payments_suppliers_minor,
    payments_staff_minor,
    payments_opex_minor,
    payments_tax_minor,
  ];
  const operating_inflows_minor = opComponents.reduce((s, v) => (v > 0 ? s + v : s), 0);
  const operating_outflows_minor = opComponents.reduce((s, v) => (v < 0 ? s + Math.abs(v) : s), 0);
  const operating_cash_minor = opComponents.reduce((s, v) => s + v, 0);
  const net_cash_change_minor =
    operating_cash_minor + investing_cash_minor + financing_cash_minor;
  const closing_cash_computed_minor = openingCashMinor + net_cash_change_minor;
  const reconciliation_diff_minor =
    closingCashLedgerMinor - closing_cash_computed_minor;

  return {
    receipts_customers_minor,
    receipts_other_minor,
    payments_suppliers_minor,
    payments_staff_minor,
    payments_opex_minor,
    payments_tax_minor,
    operating_inflows_minor,
    operating_outflows_minor,
    operating_cash_minor,
    investing_cash_minor,
    financing_cash_minor,
    net_cash_change_minor,
    opening_cash_minor: openingCashMinor,
    closing_cash_computed_minor,
    closing_cash_ledger_minor: closingCashLedgerMinor,
    reconciliation_diff_minor,
  };
}

function buildDirectCashFlow(
  curr: DirectPeriodCalc,
  comp: DirectPeriodCalc
): DirectCashFlowStatement {
  const lines: ComparativeStatementLine[] = [
    makeLine('cf_dir_cust', 'Cash Receipts from Customers & Deposits', 'OPERATING', curr.receipts_customers_minor, comp.receipts_customers_minor, ['4010', '4020', '1100', '1120', '2300', '2310'], { indent: 1 }),
    makeLine('cf_dir_other', 'Other Operating Cash Receipts / (Disbursements)', 'OPERATING', curr.receipts_other_minor, comp.receipts_other_minor, ['4100', '4130'], { indent: 1 }),
    makeLine('cf_dir_supp', 'Cash Paid to Suppliers & Inventory', 'OPERATING', curr.payments_suppliers_minor, comp.payments_suppliers_minor, ['1300', '2010', '5010'], { indent: 1 }),
    makeLine('cf_dir_staff', 'Cash Paid to Employees & Statutory Deductions', 'OPERATING', curr.payments_staff_minor, comp.payments_staff_minor, ['2200', '2210', '5210'], { indent: 1 }),
    makeLine('cf_dir_opex', 'Cash Paid for Operating Expenses & Rent', 'OPERATING', curr.payments_opex_minor, comp.payments_opex_minor, ['5220', '5230', '5260', '2250'], { indent: 1 }),
    makeLine('cf_dir_tax', 'Income & Indirect Taxes Settled (Net)', 'OPERATING', curr.payments_tax_minor, comp.payments_tax_minor, ['2100', '2130', '2140', '5295'], { indent: 1 }),
    makeLine('cf_dir_op_net', 'Net Cash from Operating Activities (Direct)', 'OPERATING', curr.operating_cash_minor, comp.operating_cash_minor, [], { is_subtotal: true }),
    makeLine('cf_dir_inv', 'Investing Cash Inflows / (Outflows) [PPE & Disposals]', 'INVESTING', curr.investing_cash_minor, comp.investing_cash_minor, ['1500', '1520', '4140'], { is_subtotal: true }),
    makeLine('cf_dir_fin', 'Financing Cash Inflows / (Outflows) [Capital, Drawings, Leases]', 'FINANCING', curr.financing_cash_minor, comp.financing_cash_minor, ['3010', '3100', '2510', '5280'], { is_subtotal: true }),
    makeLine('cf_dir_net', 'Net Increase / (Decrease) in Cash & Equivalents', 'SUMMARY', curr.net_cash_change_minor, comp.net_cash_change_minor, [], { is_subtotal: true }),
    makeLine('cf_dir_open', 'Opening Cash & Equivalents', 'SUMMARY', curr.opening_cash_minor, comp.opening_cash_minor, ['1010', '1020', '1030'], { indent: 1 }),
    makeLine('cf_dir_close', 'Closing Cash & Equivalents (Ledger Tie-Out)', 'SUMMARY', curr.closing_cash_ledger_minor, comp.closing_cash_ledger_minor, ['1010', '1020', '1030'], { is_total: true }),
  ];

  return {
    method: 'DIRECT',
    lines,
    current_summary_minor: {
      operating_inflows_minor: curr.operating_inflows_minor,
      operating_outflows_minor: curr.operating_outflows_minor,
      operating_cash_minor: curr.operating_cash_minor,
      investing_cash_minor: curr.investing_cash_minor,
      financing_cash_minor: curr.financing_cash_minor,
      net_cash_change_minor: curr.net_cash_change_minor,
      opening_cash_minor: curr.opening_cash_minor,
      closing_cash_computed_minor: curr.closing_cash_computed_minor,
      closing_cash_ledger_minor: curr.closing_cash_ledger_minor,
      reconciliation_diff_minor: curr.reconciliation_diff_minor,
    },
    comparative_summary_minor: {
      operating_inflows_minor: comp.operating_inflows_minor,
      operating_outflows_minor: comp.operating_outflows_minor,
      operating_cash_minor: comp.operating_cash_minor,
      investing_cash_minor: comp.investing_cash_minor,
      financing_cash_minor: comp.financing_cash_minor,
      net_cash_change_minor: comp.net_cash_change_minor,
      opening_cash_minor: comp.opening_cash_minor,
      closing_cash_computed_minor: comp.closing_cash_computed_minor,
      closing_cash_ledger_minor: comp.closing_cash_ledger_minor,
      reconciliation_diff_minor: comp.reconciliation_diff_minor,
    },
  };
}

function buildNotesPackSkeleton(opts: {
  legalEntityName: string;
  policy: EntityAccountingPolicyRecord;
  framework: ReportingFramework;
  isIfrs18Active: boolean;
  ifrs18Reason: string;
  taxRuleVerification: VerificationStatus;
  coaMap: Map<string, NormalizedCoaInfo>;
  currPeriodMap: Map<string, { debit: number; credit: number; natural: number }>;
  compPeriodMap: Map<string, { debit: number; credit: number; natural: number }>;
  currCumMap: Map<string, { debit: number; credit: number; natural: number }>;
  compCumMap: Map<string, { debit: number; credit: number; natural: number }>;
  currBs: BsBucketTotals;
  compBs: BsBucketTotals;
  currPnl: ReturnType<typeof computePnlSummaryAndBuckets>;
  compPnl: ReturnType<typeof computePnlSummaryAndBuckets>;
  customDisclosures: readonly EntityNoteDisclosureRecord[];
}): NotePackItem[] {
  const customByCode = new Map<string, EntityNoteDisclosureRecord>();
  for (const d of opts.customDisclosures) {
    customByCode.set(d.note_code, d);
  }

  const rowsForCodes = (
    codes: string[],
    useCumulative: boolean
  ): NotePackBreakdownRow[] => {
    const cSrc = useCumulative ? opts.currCumMap : opts.currPeriodMap;
    const pSrc = useCumulative ? opts.compCumMap : opts.compPeriodMap;
    return codes
      .map((code) => {
        const info = opts.coaMap.get(code);
        const cur = getNaturalBalance(cSrc, code);
        const cmp = getNaturalBalance(pSrc, code);
        return {
          account_code: code,
          label: info?.name || `Account ${code}`,
          current_minor: cur,
          comparative_minor: cmp,
        };
      })
      .filter((r) => r.current_minor !== 0 || r.comparative_minor !== 0);
  };

  const makeNote = (
    note_code: string,
    title: string,
    defaultNarrative: string,
    account_codes: string[],
    total_current_minor: number,
    total_comparative_minor: number,
    useCumulative: boolean,
    defaultStatus: VerificationStatus = 'NEEDS_VERIFICATION'
  ): NotePackItem => {
    const custom = customByCode.get(note_code);
    return {
      note_code,
      title: custom?.title || title,
      framework: opts.framework,
      narrative: custom?.narrative || defaultNarrative,
      verification_status: custom?.verification_status || defaultStatus,
      is_customized: Boolean(custom),
      account_codes,
      total_current_minor,
      total_comparative_minor,
      rows: rowsForCodes(account_codes, useCumulative),
    };
  };

  const frameworkLabel =
    opts.framework === 'FULL_IFRS'
      ? 'Full IFRS Accounting Standards'
      : opts.framework === 'MANAGEMENT'
      ? 'Internal Management Reporting Basis'
      : 'IFRS for SMEs Accounting Standard';

  return [
    makeNote(
      'NOTE-01',
      'Basis of Preparation & Accounting Policies',
      `Financial statements for ${opts.legalEntityName} are prepared under ${frameworkLabel} in ${opts.policy.presentation_currency} (minor units stored as integer cents). ${opts.ifrs18Reason} Statutory tax rule status: ${opts.taxRuleVerification}.`,
      [],
      0,
      0,
      false,
      opts.policy.verification_status
    ),
    makeNote(
      'NOTE-02',
      'Revenue Disaggregation',
      'Revenue comprises point-of-sale merchandise sales, service/route fees, net of KRA eTIMS credit notes and sales returns.',
      [
        ...opts.currPnl.bucketCodes.GOODS_REVENUE,
        ...opts.currPnl.bucketCodes.SERVICE_REVENUE,
        ...opts.currPnl.bucketCodes.SALES_RETURNS,
      ],
      opts.currPnl.summary.revenue_minor,
      opts.compPnl.summary.revenue_minor,
      false
    ),
    makeNote(
      'NOTE-03',
      'Cost of Sales & Operating Expenses by Nature',
      'Disaggregates direct cost of sales (WAC/FIFO), shrinkage, employee costs, depreciation, fleet logistics, and administrative overheads.',
      [
        ...opts.currPnl.bucketCodes.COGS,
        ...opts.currPnl.bucketCodes.PAYROLL_OPEX,
        ...opts.currPnl.bucketCodes.DEPRECIATION_IMPAIRMENT_OPEX,
        ...opts.currPnl.bucketCodes.FLEET_OPEX,
        ...opts.currPnl.bucketCodes.ADMIN_RENT_OPEX,
        ...opts.currPnl.bucketCodes.SELLING_AFFILIATE_OPEX,
      ],
      opts.currPnl.summary.cogs_minor + opts.currPnl.summary.operating_expenses_minor,
      opts.compPnl.summary.cogs_minor + opts.compPnl.summary.operating_expenses_minor,
      false
    ),
    makeNote(
      'NOTE-04',
      'Property, Plant & Equipment and ROU Lease Assets',
      'PPE and Right-of-Use assets are carried at cost less accumulated depreciation and impairment (or revalued amount under IFRS revaluation model).',
      [...opts.currBs.ppe_codes, ...opts.currBs.rou_codes],
      opts.currBs.ppe_net_minor + opts.currBs.rou_net_minor,
      opts.compBs.ppe_net_minor + compPnlFallbackZero(opts.compBs.rou_net_minor),
      true
    ),
    makeNote(
      'NOTE-05',
      'Cash & Cash Equivalents',
      'Includes physical cash in till, M-Pesa Till/Paybill wallets, and bank/PDQ settlement accounts.',
      opts.currBs.cash_codes,
      opts.currBs.cash_minor,
      opts.compBs.cash_minor,
      true
    ),
    makeNote(
      'NOTE-06',
      'Trade Receivables & Expected Credit Loss (ECL)',
      'Customer credit balances (Deni) and installment receivables presented net of lifetime/12-month Expected Credit Loss allowance.',
      opts.currBs.receivables_codes,
      opts.currBs.receivables_net_minor,
      opts.compBs.receivables_net_minor,
      true
    ),
    makeNote(
      'NOTE-07',
      'Inventories',
      'Inventories are stated at the lower of cost (Weighted Average Cost / FIFO) and net realizable value, including goods in transit.',
      opts.currBs.inventory_codes,
      opts.currBs.inventory_minor,
      opts.compBs.inventory_minor,
      true
    ),
    makeNote(
      'NOTE-08',
      'Trade Payables, Tax Liabilities & Provisions',
      'Includes supplier accounts payable, KRA output VAT, PAYE/NSSF/SHIF/Housing Levy liabilities, accruals, and provisions.',
      [
        ...opts.currBs.payables_codes,
        ...opts.currBs.tax_payable_codes,
        ...opts.currBs.payroll_codes,
        ...opts.currBs.accruals_codes,
      ],
      opts.currBs.current_liabilities_minor,
      opts.compBs.current_liabilities_minor,
      true
    ),
    makeNote(
      'NOTE-09',
      'Equity, Reserves & Non-Controlling Interests',
      'Owner capital, retained earnings, revaluation and foreign currency translation reserves (OCI), and non-controlling interests.',
      [...opts.currBs.capital_codes, '3040', '3050', '3060'],
      opts.currBs.equity_minor,
      opts.compBs.equity_minor,
      true
    ),
  ];
}

function compPnlFallbackZero(v: number): number {
  return v || 0;
}

function safeDivide(numerator: number, denominator: number, scale = 1): number | null {
  if (!Number.isFinite(numerator) || !Number.isFinite(denominator) || denominator === 0) {
    return null;
  }
  return roundTo2((numerator * scale) / denominator);
}

function buildFinancialRatioLibrary(opts: {
  currPnl: ComparativePnlSummaryMinor;
  compPnl: ComparativePnlSummaryMinor;
  currEndBs: BsBucketTotals;
  currStartBs: BsBucketTotals;
  compEndBs: BsBucketTotals;
  compStartBs: BsBucketTotals;
  currPnlFinanceCostMinor: number;
  compPnlFinanceCostMinor: number;
  periodDays: number;
  comparativePeriodDays: number;
  dayCountBasis: number;
}): FinancialRatioItem[] {
  const annCurr = opts.dayCountBasis / Math.max(1, opts.periodDays);
  const annComp = opts.dayCountBasis / Math.max(1, opts.comparativePeriodDays);

  const avgInvCurr = Math.round((opts.currStartBs.inventory_minor + opts.currEndBs.inventory_minor) / 2) || opts.currEndBs.inventory_minor;
  const avgInvComp = Math.round((opts.compStartBs.inventory_minor + opts.compEndBs.inventory_minor) / 2) || opts.compEndBs.inventory_minor;

  const avgArCurr = Math.round((opts.currStartBs.receivables_net_minor + opts.currEndBs.receivables_net_minor) / 2) || opts.currEndBs.receivables_net_minor;
  const avgArComp = Math.round((opts.compStartBs.receivables_net_minor + opts.compEndBs.receivables_net_minor) / 2) || opts.compEndBs.receivables_net_minor;

  const avgApCurr = Math.round((opts.currStartBs.payables_minor + opts.currEndBs.payables_minor) / 2) || opts.currEndBs.payables_minor;
  const avgApComp = Math.round((opts.compStartBs.payables_minor + opts.compEndBs.payables_minor) / 2) || opts.compEndBs.payables_minor;

  const quickAssetsCurr = opts.currEndBs.cash_minor + opts.currEndBs.receivables_net_minor;
  const quickAssetsComp = opts.compEndBs.cash_minor + opts.compEndBs.receivables_net_minor;

  const nwcCurr = opts.currEndBs.current_assets_minor - opts.currEndBs.current_liabilities_minor;
  const nwcComp = opts.compEndBs.current_assets_minor - opts.compEndBs.current_liabilities_minor;

  const dioCurr = safeDivide(opts.currEndBs.inventory_minor * opts.periodDays, opts.currPnl.cogs_minor);
  const dioComp = safeDivide(opts.compEndBs.inventory_minor * opts.comparativePeriodDays, opts.compPnl.cogs_minor);

  const dsoCurr = safeDivide(opts.currEndBs.receivables_net_minor * opts.periodDays, opts.currPnl.revenue_minor);
  const dsoComp = safeDivide(opts.compEndBs.receivables_net_minor * opts.comparativePeriodDays, opts.compPnl.revenue_minor);

  const dpoCurr = safeDivide(opts.currEndBs.payables_minor * opts.periodDays, opts.currPnl.cogs_minor);
  const dpoComp = safeDivide(opts.compEndBs.payables_minor * opts.comparativePeriodDays, opts.compPnl.cogs_minor);

  const cccCurr =
    dioCurr !== null && dsoCurr !== null && dpoCurr !== null
      ? roundTo2(dioCurr + dsoCurr - dpoCurr)
      : null;
  const cccComp =
    dioComp !== null && dsoComp !== null && dpoComp !== null
      ? roundTo2(dioComp + dsoComp - dpoComp)
      : null;

  const makeRatio = (cfg: {
    key: string;
    category: RatioCategory;
    name: string;
    unit: 'ratio' | 'pct' | 'days' | 'minor';
    formula: string;
    definition: string;
    interpretation: string;
    current_value: number | null;
    comparative_value: number | null;
    numerator_minor: number;
    denominator_minor: number;
    annualization_multiplier?: number;
    drilldown_account_codes: string[];
  }): FinancialRatioItem => ({
    key: cfg.key,
    category: cfg.category,
    name: cfg.name,
    unit: cfg.unit,
    formula: cfg.formula,
    definition: cfg.definition,
    interpretation: cfg.interpretation,
    current_value: cfg.current_value,
    comparative_value: cfg.comparative_value,
    variance_value:
      cfg.current_value !== null && cfg.comparative_value !== null
        ? roundTo2(cfg.current_value - cfg.comparative_value)
        : null,
    numerator_minor: Math.trunc(cfg.numerator_minor),
    denominator_minor: Math.trunc(cfg.denominator_minor),
    period_days: opts.periodDays,
    day_count_basis: opts.dayCountBasis,
    annualization_multiplier: roundTo2(cfg.annualization_multiplier ?? 1),
    drilldown_account_codes: cfg.drilldown_account_codes,
  });

  const curAssetCodes = [
    ...opts.currEndBs.cash_codes,
    ...opts.currEndBs.receivables_codes,
    ...opts.currEndBs.inventory_codes,
    ...opts.currEndBs.prepayments_codes,
  ];
  const curLiabCodes = [
    ...opts.currEndBs.payables_codes,
    ...opts.currEndBs.tax_payable_codes,
    ...opts.currEndBs.payroll_codes,
    ...opts.currEndBs.accruals_codes,
  ];

  return [
    // LIQUIDITY
    makeRatio({
      key: 'current_ratio',
      category: 'LIQUIDITY',
      name: 'Current Ratio',
      unit: 'ratio',
      formula: 'Current Assets / Current Liabilities',
      definition: 'Measures short-term obligations coverage using cash, receivables, inventory, and prepayments.',
      interpretation: 'Values >= 1.50x generally indicate comfortable short-term liquidity headroom.',
      current_value: safeDivide(opts.currEndBs.current_assets_minor, opts.currEndBs.current_liabilities_minor),
      comparative_value: safeDivide(opts.compEndBs.current_assets_minor, opts.compEndBs.current_liabilities_minor),
      numerator_minor: opts.currEndBs.current_assets_minor,
      denominator_minor: opts.currEndBs.current_liabilities_minor,
      drilldown_account_codes: [...curAssetCodes, ...curLiabCodes],
    }),
    makeRatio({
      key: 'quick_ratio',
      category: 'LIQUIDITY',
      name: 'Quick Ratio (Acid-Test)',
      unit: 'ratio',
      formula: '(Cash & Equivalents + Net Trade Receivables) / Current Liabilities',
      definition: 'Measures immediate liquidity excluding inventory and prepayments.',
      interpretation: 'Values >= 1.00x show ability to settle current liabilities without liquidating stock.',
      current_value: safeDivide(quickAssetsCurr, opts.currEndBs.current_liabilities_minor),
      comparative_value: safeDivide(quickAssetsComp, opts.compEndBs.current_liabilities_minor),
      numerator_minor: quickAssetsCurr,
      denominator_minor: opts.currEndBs.current_liabilities_minor,
      drilldown_account_codes: [...opts.currEndBs.cash_codes, ...opts.currEndBs.receivables_codes, ...curLiabCodes],
    }),
    makeRatio({
      key: 'cash_ratio',
      category: 'LIQUIDITY',
      name: 'Cash Ratio',
      unit: 'ratio',
      formula: 'Cash & Equivalents / Current Liabilities',
      definition: 'Strictest liquidity test comparing till, M-Pesa, and bank cash directly against current liabilities.',
      interpretation: 'Higher ratios indicate immediate cash coverage for maturing bills and payroll.',
      current_value: safeDivide(opts.currEndBs.cash_minor, opts.currEndBs.current_liabilities_minor),
      comparative_value: safeDivide(opts.compEndBs.cash_minor, opts.compEndBs.current_liabilities_minor),
      numerator_minor: opts.currEndBs.cash_minor,
      denominator_minor: opts.currEndBs.current_liabilities_minor,
      drilldown_account_codes: [...opts.currEndBs.cash_codes, ...curLiabCodes],
    }),

    // PROFITABILITY
    makeRatio({
      key: 'gross_margin_pct',
      category: 'PROFITABILITY',
      name: 'Gross Profit Margin',
      unit: 'pct',
      formula: '(Gross Profit / Net Revenue) x 100',
      definition: 'Percentage of net revenue retained after direct cost of goods sold and stock shrinkage.',
      interpretation: 'Tracks pricing power, supplier purchase cost control, and shrinkage.',
      current_value: safeDivide(opts.currPnl.gross_profit_minor, opts.currPnl.revenue_minor, 100),
      comparative_value: safeDivide(opts.compPnl.gross_profit_minor, opts.compPnl.revenue_minor, 100),
      numerator_minor: opts.currPnl.gross_profit_minor,
      denominator_minor: opts.currPnl.revenue_minor,
      drilldown_account_codes: ['4010', '4020', '4030', '5010', '5105'],
    }),
    makeRatio({
      key: 'operating_margin_pct',
      category: 'PROFITABILITY',
      name: 'Operating Profit Margin (IFRS 18 Operating)',
      unit: 'pct',
      formula: '(Operating Profit / Net Revenue) x 100',
      definition: 'Measures core operating profitability before investing, financing, and income taxes.',
      interpretation: 'Consistent with IFRS 18 Operating Profit subtotal when IFRS 18 presentation is enabled.',
      current_value: safeDivide(opts.currPnl.operating_profit_minor, opts.currPnl.revenue_minor, 100),
      comparative_value: safeDivide(opts.compPnl.operating_profit_minor, opts.compPnl.revenue_minor, 100),
      numerator_minor: opts.currPnl.operating_profit_minor,
      denominator_minor: opts.currPnl.revenue_minor,
      drilldown_account_codes: ['4010', '4020', '5010', '5210', '5220', '5230', '5240'],
    }),
    makeRatio({
      key: 'net_margin_pct',
      category: 'PROFITABILITY',
      name: 'Net Profit Margin',
      unit: 'pct',
      formula: '(Net Profit / Net Revenue) x 100',
      definition: 'Bottom-line percentage of revenue retained after all operating, financing, and tax expenses.',
      interpretation: 'Shows overall business profitability per shilling of revenue.',
      current_value: safeDivide(opts.currPnl.net_profit_minor, opts.currPnl.revenue_minor, 100),
      comparative_value: safeDivide(opts.compPnl.net_profit_minor, opts.compPnl.revenue_minor, 100),
      numerator_minor: opts.currPnl.net_profit_minor,
      denominator_minor: opts.currPnl.revenue_minor,
      drilldown_account_codes: ['4010', '4020', '5010', '5230', '5295'],
    }),
    makeRatio({
      key: 'roa_pct',
      category: 'PROFITABILITY',
      name: 'Return on Assets (Annualized ROA)',
      unit: 'pct',
      formula: '(Annualized Net Profit / Total Assets) x 100',
      definition: 'Net profit annualized using the configured day-count basis divided by closing total assets.',
      interpretation: 'Evaluates how efficiently total assets generate net earnings.',
      current_value: safeDivide(Math.round(opts.currPnl.net_profit_minor * annCurr), opts.currEndBs.total_assets_minor, 100),
      comparative_value: safeDivide(Math.round(opts.compPnl.net_profit_minor * annComp), opts.compEndBs.total_assets_minor, 100),
      numerator_minor: Math.round(opts.currPnl.net_profit_minor * annCurr),
      denominator_minor: opts.currEndBs.total_assets_minor,
      annualization_multiplier: annCurr,
      drilldown_account_codes: [...curAssetCodes, ...opts.currEndBs.ppe_codes],
    }),
    makeRatio({
      key: 'roe_pct',
      category: 'PROFITABILITY',
      name: 'Return on Equity (Annualized ROE)',
      unit: 'pct',
      formula: '(Annualized Net Profit / Total Equity) x 100',
      definition: 'Annualized net profit earned relative to total shareholders/owner equity.',
      interpretation: 'Higher ROE indicates stronger returns on invested owner capital.',
      current_value: safeDivide(Math.round(opts.currPnl.net_profit_minor * annCurr), opts.currEndBs.equity_minor, 100),
      comparative_value: safeDivide(Math.round(opts.compPnl.net_profit_minor * annComp), opts.compEndBs.equity_minor, 100),
      numerator_minor: Math.round(opts.currPnl.net_profit_minor * annCurr),
      denominator_minor: opts.currEndBs.equity_minor,
      annualization_multiplier: annCurr,
      drilldown_account_codes: ['3010', '3020', '3100'],
    }),

    // EFFICIENCY
    makeRatio({
      key: 'asset_turnover',
      category: 'EFFICIENCY',
      name: 'Asset Turnover',
      unit: 'ratio',
      formula: 'Annualized Net Revenue / Total Assets',
      definition: 'Revenue generated per unit of total assets on the balance sheet.',
      interpretation: 'Higher multiples reflect efficient capital deployment across stock and fixed assets.',
      current_value: safeDivide(Math.round(opts.currPnl.revenue_minor * annCurr), opts.currEndBs.total_assets_minor),
      comparative_value: safeDivide(Math.round(opts.compPnl.revenue_minor * annComp), opts.compEndBs.total_assets_minor),
      numerator_minor: Math.round(opts.currPnl.revenue_minor * annCurr),
      denominator_minor: opts.currEndBs.total_assets_minor,
      annualization_multiplier: annCurr,
      drilldown_account_codes: ['4010', '4020', ...curAssetCodes, ...opts.currEndBs.ppe_codes],
    }),
    makeRatio({
      key: 'inventory_turnover',
      category: 'EFFICIENCY',
      name: 'Inventory Turnover',
      unit: 'ratio',
      formula: 'Annualized COGS / Average Inventory',
      definition: 'How many times stock turns over on an annualized basis.',
      interpretation: 'Too low indicates slow-moving or overstocked inventory; too high can signal stockouts.',
      current_value: safeDivide(Math.round(opts.currPnl.cogs_minor * annCurr), avgInvCurr),
      comparative_value: safeDivide(Math.round(opts.compPnl.cogs_minor * annComp), avgInvComp),
      numerator_minor: Math.round(opts.currPnl.cogs_minor * annCurr),
      denominator_minor: avgInvCurr,
      annualization_multiplier: annCurr,
      drilldown_account_codes: ['5010', ...opts.currEndBs.inventory_codes],
    }),
    makeRatio({
      key: 'receivables_turnover',
      category: 'EFFICIENCY',
      name: 'Receivables Turnover',
      unit: 'ratio',
      formula: 'Annualized Net Revenue / Average Net Receivables',
      definition: 'Frequency at which trade receivables are collected during an annualized cycle.',
      interpretation: 'Higher turnover reflects tighter Deni credit control and faster collections.',
      current_value: safeDivide(Math.round(opts.currPnl.revenue_minor * annCurr), avgArCurr),
      comparative_value: safeDivide(Math.round(opts.compPnl.revenue_minor * annComp), avgArComp),
      numerator_minor: Math.round(opts.currPnl.revenue_minor * annCurr),
      denominator_minor: avgArCurr,
      annualization_multiplier: annCurr,
      drilldown_account_codes: ['4010', '4020', ...opts.currEndBs.receivables_codes],
    }),
    makeRatio({
      key: 'payables_turnover',
      category: 'EFFICIENCY',
      name: 'Payables Turnover',
      unit: 'ratio',
      formula: 'Annualized COGS / Average Trade Payables',
      definition: 'Frequency at which supplier trade payables are settled over an annualized period.',
      interpretation: 'Lower turnover reflects longer supplier credit terms.',
      current_value: safeDivide(Math.round(opts.currPnl.cogs_minor * annCurr), avgApCurr),
      comparative_value: safeDivide(Math.round(opts.compPnl.cogs_minor * annComp), avgApComp),
      numerator_minor: Math.round(opts.currPnl.cogs_minor * annCurr),
      denominator_minor: avgApCurr,
      annualization_multiplier: annCurr,
      drilldown_account_codes: ['5010', ...opts.currEndBs.payables_codes],
    }),

    // SOLVENCY
    makeRatio({
      key: 'debt_to_equity',
      category: 'SOLVENCY',
      name: 'Debt-to-Equity (Liabilities / Equity)',
      unit: 'ratio',
      formula: 'Total Liabilities / Total Equity',
      definition: 'Total financial and trade obligations relative to total owner equity.',
      interpretation: 'Lower leverage reduces solvency risk during cash flow shocks.',
      current_value: safeDivide(opts.currEndBs.total_liabilities_minor, opts.currEndBs.equity_minor),
      comparative_value: safeDivide(opts.compEndBs.total_liabilities_minor, opts.compEndBs.equity_minor),
      numerator_minor: opts.currEndBs.total_liabilities_minor,
      denominator_minor: opts.currEndBs.equity_minor,
      drilldown_account_codes: [...curLiabCodes, '2510', '3010', '3020'],
    }),
    makeRatio({
      key: 'debt_to_assets',
      category: 'SOLVENCY',
      name: 'Debt-to-Assets Ratio',
      unit: 'ratio',
      formula: 'Total Liabilities / Total Assets',
      definition: 'Proportion of total assets financed through liabilities.',
      interpretation: 'Below 0.50x indicates majority equity-funded asset base.',
      current_value: safeDivide(opts.currEndBs.total_liabilities_minor, opts.currEndBs.total_assets_minor),
      comparative_value: safeDivide(opts.compEndBs.total_liabilities_minor, opts.compEndBs.total_assets_minor),
      numerator_minor: opts.currEndBs.total_liabilities_minor,
      denominator_minor: opts.currEndBs.total_assets_minor,
      drilldown_account_codes: [...curLiabCodes, ...curAssetCodes, ...opts.currEndBs.ppe_codes],
    }),
    makeRatio({
      key: 'equity_ratio',
      category: 'SOLVENCY',
      name: 'Equity Ratio',
      unit: 'pct',
      formula: '(Total Equity / Total Assets) x 100',
      definition: 'Share of total assets funded by owner equity and retained earnings.',
      interpretation: 'Complements Debt-to-Assets; higher percentage indicates stronger solvency buffer.',
      current_value: safeDivide(opts.currEndBs.equity_minor, opts.currEndBs.total_assets_minor, 100),
      comparative_value: safeDivide(opts.compEndBs.equity_minor, opts.compEndBs.total_assets_minor, 100),
      numerator_minor: opts.currEndBs.equity_minor,
      denominator_minor: opts.currEndBs.total_assets_minor,
      drilldown_account_codes: ['3010', '3020', '3100'],
    }),
    makeRatio({
      key: 'interest_coverage',
      category: 'SOLVENCY',
      name: 'Interest Coverage Ratio',
      unit: 'ratio',
      formula: 'Operating Profit / Finance Costs',
      definition: 'Number of times operating profit covers lease and debt interest expense.',
      interpretation: 'Null when no finance costs were posted; >= 3.00x indicates healthy interest buffer.',
      current_value: safeDivide(opts.currPnl.operating_profit_minor, opts.currPnlFinanceCostMinor),
      comparative_value: safeDivide(opts.compPnl.operating_profit_minor, opts.compPnlFinanceCostMinor),
      numerator_minor: opts.currPnl.operating_profit_minor,
      denominator_minor: opts.currPnlFinanceCostMinor,
      drilldown_account_codes: ['5280'],
    }),

    // WORKING CAPITAL & CASH CONVERSION CYCLE
    makeRatio({
      key: 'net_working_capital_minor',
      category: 'WORKING_CAPITAL',
      name: 'Net Working Capital',
      unit: 'minor',
      formula: 'Current Assets - Current Liabilities',
      definition: 'Net short-term operating capital buffer available in ledger currency.',
      interpretation: 'Positive working capital supports inventory replenishment and payroll cycles.',
      current_value: minorToMajorNumber(nwcCurr),
      comparative_value: minorToMajorNumber(nwcComp),
      numerator_minor: nwcCurr,
      denominator_minor: 100,
      drilldown_account_codes: [...curAssetCodes, ...curLiabCodes],
    }),
    makeRatio({
      key: 'dio_days',
      category: 'WORKING_CAPITAL',
      name: 'Days Inventory Outstanding (DIO)',
      unit: 'days',
      formula: '(Closing Inventory / Period COGS) x Period Days',
      definition: 'Average days stock remains on hand before sale.',
      interpretation: 'Lower DIO reduces holding cost and expiry/spoilage risk.',
      current_value: dioCurr,
      comparative_value: dioComp,
      numerator_minor: opts.currEndBs.inventory_minor,
      denominator_minor: opts.currPnl.cogs_minor,
      drilldown_account_codes: [...opts.currEndBs.inventory_codes, '5010'],
    }),
    makeRatio({
      key: 'dso_days',
      category: 'WORKING_CAPITAL',
      name: 'Days Sales Outstanding (DSO)',
      unit: 'days',
      formula: '(Closing Net Trade Receivables / Period Net Revenue) x Period Days',
      definition: 'Average days required to collect customer credit invoices (Deni).',
      interpretation: 'Lower DSO accelerates cash inflows; compare against customer credit terms.',
      current_value: dsoCurr,
      comparative_value: dsoComp,
      numerator_minor: opts.currEndBs.receivables_net_minor,
      denominator_minor: opts.currPnl.revenue_minor,
      drilldown_account_codes: [...opts.currEndBs.receivables_codes, '4010', '4020'],
    }),
    makeRatio({
      key: 'dpo_days',
      category: 'WORKING_CAPITAL',
      name: 'Days Payables Outstanding (DPO)',
      unit: 'days',
      formula: '(Closing Trade Payables / Period COGS) x Period Days',
      definition: 'Average days taken to settle supplier credit invoices.',
      interpretation: 'Higher DPO retains cash longer, balanced against supplier relationship terms.',
      current_value: dpoCurr,
      comparative_value: dpoComp,
      numerator_minor: opts.currEndBs.payables_minor,
      denominator_minor: opts.currPnl.cogs_minor,
      drilldown_account_codes: [...opts.currEndBs.payables_codes, '5010'],
    }),
    makeRatio({
      key: 'cash_conversion_cycle_days',
      category: 'WORKING_CAPITAL',
      name: 'Cash Conversion Cycle (CCC)',
      unit: 'days',
      formula: 'DIO + DSO - DPO',
      definition: 'Net days cash is tied up in inventory and receivables after accounting for supplier credit.',
      interpretation: 'Shorter or negative CCC indicates faster self-funding working capital turns.',
      current_value: cccCurr,
      comparative_value: cccComp,
      numerator_minor: Math.round((cccCurr ?? 0) * 100),
      denominator_minor: 100,
      drilldown_account_codes: [
        ...opts.currEndBs.inventory_codes,
        ...opts.currEndBs.receivables_codes,
        ...opts.currEndBs.payables_codes,
      ],
    }),
  ];
}

export function buildReportingPackage(input: ReportingPackageInput): ReportingPackageResult {
  const endDate = periodEndDate(input.to_period_ym);
  const coaMap = normalizeCoaMap(input.coa);

  const activePolicy = resolveEffectiveAccountingPolicy(
    input.policies,
    input.legal_entity_id,
    endDate,
    input.business_id
  );
  const framework: ReportingFramework =
    input.framework_override || activePolicy.reporting_framework;

  const ifrs18Rule = resolveEffectiveReportingRule(
    input.rules,
    'IFRS18_EFFECTIVE_DATE',
    endDate,
    input.legal_entity_id
  );
  const dayCountRule = resolveEffectiveReportingRule(
    input.rules,
    'DAY_COUNT_BASIS',
    endDate,
    input.legal_entity_id
  );
  const taxRule = resolveEffectiveReportingRule(
    input.rules,
    'STATUTORY_INCOME_TAX_RATE_BPS',
    endDate,
    input.legal_entity_id
  );
  const categoryRule = resolveEffectiveReportingRule(
    input.rules,
    'IFRS18_CATEGORY_SUBTYPES',
    endDate,
    input.legal_entity_id
  );

  const dayCountBasis = Math.max(
    360,
    Math.min(366, Math.trunc(dayCountRule?.rule_value_int || 365))
  );
  const categorySubtypes = parseCategoryRuleSubtypes(categoryRule);

  const ifrs18Check = shouldUseIfrs18Presentation({
    policy: activePolicy,
    periodEndDate: endDate,
    ifrs18EffectiveFromRule: ifrs18Rule?.rule_value_text || null,
    explicitPreviewOverride: input.ifrs18_preview_override,
  });

  const currPeriodMap = buildBalanceMap(input.current_period_balances, coaMap);
  const compPeriodMap = buildBalanceMap(input.comparative_period_balances, coaMap);
  const currCumMap = buildBalanceMap(input.current_cumulative_balances, coaMap);
  const priorCurrCumMap = buildBalanceMap(input.prior_to_current_cumulative_balances, coaMap);
  const compCumMap = buildBalanceMap(input.comparative_cumulative_balances, coaMap);
  const priorCompCumMap = buildBalanceMap(input.prior_to_comparative_cumulative_balances, coaMap);

  const currPnl = computePnlSummaryAndBuckets(
    currPeriodMap,
    currCumMap,
    priorCurrCumMap,
    coaMap,
    categorySubtypes
  );
  const compPnl = computePnlSummaryAndBuckets(
    compPeriodMap,
    compCumMap,
    priorCompCumMap,
    coaMap,
    categorySubtypes
  );

  const profit_and_loss = buildComparativePnl({
    policy: activePolicy,
    framework,
    isIfrs18Active: ifrs18Check.active,
    ifrs18EffectiveFrom: ifrs18Check.effectiveFrom,
    ifrs18Reason: ifrs18Check.reason,
    currPnl,
    compPnl,
  });

  const currStartBs = computeBalanceSheetSnapshot(priorCurrCumMap, coaMap);
  const currEndBs = computeBalanceSheetSnapshot(currCumMap, coaMap);
  const compStartBs = computeBalanceSheetSnapshot(priorCompCumMap, coaMap);
  const compEndBs = computeBalanceSheetSnapshot(compCumMap, coaMap);

  const balance_sheet = buildComparativeBalanceSheet(framework, currEndBs, compEndBs);

  const indirectCurr = computeIndirectPeriod(currPnl, currStartBs, currEndBs);
  const indirectComp = computeIndirectPeriod(compPnl, compStartBs, compEndBs);
  const cash_flow_indirect = buildIndirectCashFlow(indirectCurr, indirectComp);

  const directCurr = computeDirectPeriod(
    input.current_cash_flows,
    coaMap,
    currStartBs.cash_minor,
    currEndBs.cash_minor
  );
  const directComp = computeDirectPeriod(
    input.comparative_cash_flows,
    coaMap,
    compStartBs.cash_minor,
    compEndBs.cash_minor
  );
  const cash_flow_direct = buildDirectCashFlow(directCurr, directComp);

  const entityName = input.legal_entity_name || 'Legal Entity';
  const notes_pack = buildNotesPackSkeleton({
    legalEntityName: entityName,
    policy: activePolicy,
    framework,
    isIfrs18Active: ifrs18Check.active,
    ifrs18Reason: ifrs18Check.reason,
    taxRuleVerification: taxRule?.verification_status || 'NEEDS_VERIFICATION',
    coaMap,
    currPeriodMap,
    compPeriodMap,
    currCumMap,
    compCumMap,
    currBs: currEndBs,
    compBs: compEndBs,
    currPnl,
    compPnl,
    customDisclosures: input.note_disclosures || [],
  });

  const periodDays =
    input.period_days_override && input.period_days_override > 0
      ? Math.trunc(input.period_days_override)
      : estimatePeriodDays(input.from_period_ym, input.to_period_ym, dayCountBasis);
  const comparativePeriodDays = estimatePeriodDays(
    input.compare_from_period_ym,
    input.compare_to_period_ym,
    dayCountBasis
  );

  const ratios = buildFinancialRatioLibrary({
    currPnl: currPnl.summary,
    compPnl: compPnl.summary,
    currEndBs,
    currStartBs,
    compEndBs,
    compStartBs,
    currPnlFinanceCostMinor: currPnl.buckets.FINANCE_COST,
    compPnlFinanceCostMinor: compPnl.buckets.FINANCE_COST,
    periodDays,
    comparativePeriodDays,
    dayCountBasis,
  });

  return {
    business_id: input.business_id,
    legal_entity_id: input.legal_entity_id,
    legal_entity_name: entityName,
    branch_id: input.branch_id || null,
    from_period_ym: input.from_period_ym,
    to_period_ym: input.to_period_ym,
    compare_from_period_ym: input.compare_from_period_ym,
    compare_to_period_ym: input.compare_to_period_ym,
    compare_mode: input.compare_mode,
    presentation_currency: activePolicy.presentation_currency || 'KES',
    active_policy: activePolicy,
    effective_rules: {
      ifrs18_effective_from: ifrs18Check.effectiveFrom,
      ifrs18_rule_verification: ifrs18Rule?.verification_status || 'NEEDS_VERIFICATION',
      day_count_basis: dayCountBasis,
      day_count_verification: dayCountRule?.verification_status || 'NEEDS_VERIFICATION',
      statutory_income_tax_rate_bps: Math.trunc(taxRule?.rule_value_bps || 0),
      statutory_tax_verification: taxRule?.verification_status || 'NEEDS_VERIFICATION',
    },
    period_days: periodDays,
    comparative_period_days: comparativePeriodDays,
    profit_and_loss,
    balance_sheet,
    cash_flow_indirect,
    cash_flow_direct,
    notes_pack,
    ratios,
  };
}
