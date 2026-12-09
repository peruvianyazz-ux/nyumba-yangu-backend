// Pure Cost Accounting, Profitability, Variance, CVP/Break-Even, Segment & Transfer Pricing Engine (zero I/O).
// All monetary values are integer minor units (*_minor); rates are basis points (100 bps = 1%);
// quantities use milli-units (*_milli, 1000 = 1.000) where fractional units occur.

import { buildBalancedJournalEntry, periodYmFromDate } from '../erpAccounting.ts';
import { makeJournalId, type PostingJournalInput } from '../accounting/posting.ts';
import { minorToKes } from '../migration/normalizeVendorState.ts';
import type { JournalEntryRecord, JournalLineInput } from '../types.ts';

export type VerificationStatus = 'VERIFIED' | 'NEEDS_VERIFICATION';
export type CostCentreType = 'PROFIT' | 'COST' | 'REVENUE' | 'INVESTMENT' | 'SERVICE';
export type JobStatus = 'PLANNED' | 'ACTIVE' | 'ON_HOLD' | 'COMPLETED' | 'CLOSED';
export type JobEntryType = 'MATERIAL' | 'LABOUR' | 'OVERHEAD' | 'SUBCONTRACT' | 'REVENUE' | 'WIP_CLOSE';
export type AbcTargetType = 'PRODUCT' | 'SERVICE' | 'JOB' | 'CUSTOMER' | 'DEPARTMENT';
export type TransferPricingMethod = 'COST' | 'COST_PLUS_MARKUP' | 'MARKET_PRICE' | 'NEGOTIATED';

export interface CostAccountingRuleRecord {
  id: string;
  business_id: string;
  legal_entity_id: string | null;
  rule_code: string;
  rule_value_text: string | null;
  rule_value_bps: number | null;
  rule_value_minor: number | null;
  effective_from: string;
  effective_to: string | null;
  verification_status: VerificationStatus;
  description?: string | null;
}

export interface CostCentreRecord {
  id: string;
  business_id: string;
  legal_entity_id: string;
  branch_id: string;
  department_id: string | null;
  code: string;
  name: string;
  centre_type: CostCentreType;
  manager_staff_id: string | null;
  overhead_account_code: string;
  active: boolean;
}

export interface GlTotalsMinor {
  revenue_minor: number;
  cogs_minor: number;
  opex_minor: number;
  net_profit_minor: number;
  total_debit_minor: number;
  total_credit_minor: number;
}

export interface DimensionProfitabilityRow {
  key: string;
  label: string;
  sublabel?: string | null;
  branch_id?: string | null;
  revenue_minor: number;
  cogs_minor: number;
  direct_cost_minor: number;
  allocated_overhead_minor: number;
  gross_profit_minor: number;
  net_profit_minor: number;
  gross_margin_bps: number | null;
  net_margin_bps: number | null;
  tx_count: number;
  units_sold_milli?: number;
}

export interface GlReconciliationBlock {
  gl_revenue_minor: number;
  gl_cogs_minor: number;
  gl_opex_minor: number;
  gl_net_profit_minor: number;
  dimension_revenue_minor: number;
  dimension_cogs_minor: number;
  dimension_direct_cost_minor: number;
  dimension_net_profit_minor: number;
  unallocated_or_reconciling_revenue_minor: number;
  unallocated_or_reconciling_cogs_minor: number;
  unallocated_or_reconciling_opex_minor: number;
  unallocated_or_reconciling_net_profit_minor: number;
  reconciled: boolean;
}

export interface DimensionProfitabilityReport {
  dimension: 'BRANCH' | 'DEPARTMENT' | 'COST_CENTRE' | 'PRODUCT' | 'SERVICE' | 'EMPLOYEE' | 'CUSTOMER' | 'SUPPLIER';
  rows: DimensionProfitabilityRow[];
  reconciliation: GlReconciliationBlock;
}

export interface CostJobRecord {
  id: string;
  business_id: string;
  legal_entity_id: string;
  branch_id: string;
  cost_centre_id: string | null;
  job_code: string;
  name: string;
  customer_id: string | null;
  status: JobStatus;
  contract_price_minor: number;
  budget_material_minor: number;
  budget_labour_minor: number;
  budget_overhead_minor: number;
  wip_account_code: string;
  cogs_account_code: string;
  revenue_account_code: string;
  start_date: string;
  end_date: string | null;
}

export interface CostJobEntryRecord {
  id: string;
  job_id: string;
  entry_type: JobEntryType;
  entry_date: string;
  period_ym: string;
  qty_milli: number;
  unit_cost_minor: number;
  amount_minor: number;
  description: string;
  journal_id: string | null;
}

export interface JobCostingSummary {
  job: CostJobRecord;
  material_minor: number;
  labour_minor: number;
  overhead_minor: number;
  subcontract_minor: number;
  total_cost_incurred_minor: number;
  wip_closed_minor: number;
  wip_balance_minor: number;
  recognized_revenue_minor: number;
  total_budget_minor: number;
  cost_variance_minor: number;
  gross_margin_minor: number;
  gross_margin_bps: number | null;
}

export interface AbcTargetInput {
  target_type: AbcTargetType;
  target_id: string;
  target_name: string;
  driver_qty_milli: number;
}

export interface AbcAllocationResultLine {
  target_type: AbcTargetType;
  target_id: string;
  target_name: string;
  driver_qty_milli: number;
  share_bps: number;
  allocated_minor: number;
}

export interface AbcPoolEvaluation {
  pool_cost_minor: number;
  total_driver_qty_milli: number;
  rate_per_driver_unit_minor: number;
  allocations: AbcAllocationResultLine[];
  total_allocated_minor: number;
  reconciled: boolean;
}

export interface StandardCostCardInput {
  sku_id: string;
  sku_name: string;
  std_material_qty_milli: number;
  std_material_price_minor: number;
  std_labour_hours_milli: number;
  std_labour_rate_minor: number;
  std_var_oh_rate_minor: number;
  std_fixed_oh_rate_minor: number;
  std_budgeted_units_milli: number;
}

export interface ActualCostObservationInput {
  actual_units_milli: number;
  actual_material_qty_milli: number;
  actual_material_price_minor: number;
  actual_labour_hours_milli: number;
  actual_labour_rate_minor: number;
  actual_var_oh_minor: number;
  actual_fixed_oh_minor: number;
}

export type VarianceClassification = 'FAVOURABLE' | 'UNFAVOURABLE' | 'ON_STANDARD';

export interface StandardCostVarianceBreakdown {
  standard_unit_cost_minor: number;
  standard_total_cost_for_actual_minor: number;
  actual_total_cost_minor: number;
  material_price_var_minor: number;
  material_usage_var_minor: number;
  labour_rate_var_minor: number;
  labour_efficiency_var_minor: number;
  var_oh_spend_var_minor: number;
  var_oh_eff_var_minor: number;
  fixed_oh_budget_var_minor: number;
  fixed_oh_volume_var_minor: number;
  total_variance_minor: number;
  variance_bps: number | null;
  classification: VarianceClassification;
  alert_triggered: boolean;
}

export interface MarginalAbsorptionInput {
  opening_inventory_units: number;
  units_produced: number;
  units_sold: number;
  selling_price_per_unit_minor: number;
  variable_prod_cost_per_unit_minor: number;
  variable_selling_per_unit_minor: number;
  fixed_prod_overhead_total_minor: number;
  budgeted_prod_units: number;
  fixed_selling_admin_minor: number;
  target_profit_minor?: number;
}

export interface MarginalVsAbsorptionResult {
  closing_inventory_units: number;
  fixed_oh_absorption_rate_minor: number;
  revenue_minor: number;
  marginal: {
    variable_cogs_minor: number;
    variable_selling_minor: number;
    total_variable_cost_minor: number;
    contribution_margin_minor: number;
    contribution_margin_per_unit_minor: number;
    contribution_margin_ratio_bps: number | null;
    fixed_costs_minor: number;
    operating_profit_minor: number;
  };
  absorption: {
    absorption_cost_per_unit_minor: number;
    opening_inventory_value_minor: number;
    production_cost_minor: number;
    closing_inventory_value_minor: number;
    unadjusted_cogs_minor: number;
    fixed_oh_absorbed_minor: number;
    under_or_over_absorbed_oh_minor: number;
    adjusted_cogs_minor: number;
    gross_profit_minor: number;
    selling_admin_minor: number;
    operating_profit_minor: number;
  };
  reconciliation: {
    inventory_change_units: number;
    absorption_minus_marginal_profit_minor: number;
    expected_inventory_fixed_oh_diff_minor: number;
    rounding_residual_minor: number;
    reconciled: boolean;
  };
  break_even: {
    break_even_units: number | null;
    break_even_revenue_minor: number | null;
    margin_of_safety_units: number | null;
    margin_of_safety_revenue_minor: number | null;
    margin_of_safety_bps: number | null;
    target_profit_units: number | null;
    target_profit_revenue_minor: number | null;
  };
}

export interface TransferPricingPolicyRecord {
  id: string;
  business_id: string;
  legal_entity_id: string | null;
  code: string;
  name: string;
  method: TransferPricingMethod;
  markup_bps: number;
  effective_from: string;
  effective_to: string | null;
  verification_status: VerificationStatus;
}

export interface SegmentInputRow {
  segment_id: string;
  segment_name: string;
  external_revenue_minor: number;
  internal_transfer_revenue_minor: number;
  external_cogs_minor: number;
  internal_transfer_cost_minor: number;
  opex_minor: number;
  assets_minor: number;
}

export interface SegmentReportRow extends SegmentInputRow {
  total_segment_revenue_minor: number;
  total_segment_cost_minor: number;
  segment_profit_minor: number;
  revenue_share_bps: number;
  profit_share_bps: number;
  is_reportable_material: boolean;
}

export interface SegmentReportResult {
  materiality_threshold_bps: number;
  segments: SegmentReportRow[];
  total_segment_revenue_minor: number;
  inter_segment_revenue_elimination_minor: number;
  consolidated_revenue_minor: number;
  total_segment_profit_minor: number;
  inter_segment_cost_elimination_minor: number;
  inter_segment_profit_elimination_minor: number;
  consolidated_segment_profit_minor: number;
  gl_reconciliation: GlReconciliationBlock;
}

function toInt(val: unknown, fallback = 0): number {
  const n = Number(val);
  return Number.isFinite(n) ? Math.trunc(n) : fallback;
}

function computeBps(numerator: number, denominator: number): number | null {
  if (denominator === 0) return null;
  return Math.round((numerator / Math.abs(denominator)) * 10_000);
}

/**
 * Ensures any built journal entry passes through src/shared/erpAccounting.ts's
 * buildBalancedJournalEntry engine and produces a PostingJournalInput for prepareJournalPosting/postJournal.
 */
function buildAndVerifyJournalThroughErpEngine(opts: {
  journalId: string;
  business_id: string;
  legal_entity_id?: string;
  branch_id: string;
  entry_date: string;
  source_type: PostingJournalInput['source_type'];
  source_id: string;
  memo: string;
  entry_kind?: PostingJournalInput['entry_kind'];
  parent_journal_id?: string;
  created_by?: string;
  lines: Array<{
    account_code: string;
    debit_minor: number;
    credit_minor: number;
    branch_id?: string;
    line_memo?: string;
    dimension_tag?: string;
  }>;
}): {
  erpEntry: JournalEntryRecord;
  postingInput: PostingJournalInput;
} {
  const cleanLines = opts.lines.filter((l) => l.debit_minor > 0 || l.credit_minor > 0);
  const erpLines: JournalLineInput[] = cleanLines.map((l) => ({
    account_code: l.account_code.trim(),
    debit_kes: minorToKes(l.debit_minor),
    credit_kes: minorToKes(l.credit_minor),
    ...(l.line_memo ? { line_memo: l.line_memo.slice(0, 140) } : {}),
    ...(l.dimension_tag ? { dimension_tag: l.dimension_tag.slice(0, 80) } : {}),
  }));

  const erpEntry = buildBalancedJournalEntry({
    id: opts.journalId,
    business_id: opts.business_id,
    legal_entity_id: opts.legal_entity_id,
    branch_id: opts.branch_id,
    entry_date: opts.entry_date,
    source_type: opts.source_type,
    source_id: opts.source_id,
    memo: opts.memo,
    currency: 'KES',
    fx_rate: 1,
    created_by: opts.created_by,
    lines: erpLines,
  });

  const postingInput: PostingJournalInput = {
    id: erpEntry.id,
    business_id: erpEntry.business_id,
    legal_entity_id: erpEntry.legal_entity_id,
    branch_id: opts.branch_id,
    entry_date: erpEntry.entry_date,
    source_type: erpEntry.source_type,
    source_id: erpEntry.source_id || opts.source_id,
    memo: erpEntry.memo,
    currency: 'KES',
    fx_rate: 1,
    entry_kind: opts.entry_kind || 'STANDARD',
    parent_journal_id: opts.parent_journal_id,
    created_by: opts.created_by,
    created_at: erpEntry.created_at,
    lines: cleanLines.map((l) => ({
      account_code: l.account_code.trim(),
      debit_minor: Math.trunc(l.debit_minor),
      credit_minor: Math.trunc(l.credit_minor),
      branch_id: l.branch_id || opts.branch_id,
      ...(l.line_memo ? { line_memo: l.line_memo.slice(0, 140) } : {}),
      ...(l.dimension_tag ? { dimension_tag: l.dimension_tag.slice(0, 80) } : {}),
    })),
  };

  return { erpEntry, postingInput };
}

export function resolveEffectiveCostRule(
  rules: readonly CostAccountingRuleRecord[],
  ruleCode: string,
  asOfDate: string,
  legalEntityId?: string | null
): CostAccountingRuleRecord | null {
  const cleanDate = String(asOfDate || '').slice(0, 10) || '2026-01-01';
  const candidates = rules
    .filter((r) => {
      if (r.rule_code !== ruleCode) return false;
      if (r.legal_entity_id && legalEntityId && r.legal_entity_id !== legalEntityId) return false;
      if (r.effective_from > cleanDate) return false;
      if (r.effective_to && r.effective_to < cleanDate) return false;
      return true;
    })
    .sort((a, b) => {
      const entA = a.legal_entity_id ? 1 : 0;
      const entB = b.legal_entity_id ? 1 : 0;
      if (entB !== entA) return entB - entA;
      return b.effective_from.localeCompare(a.effective_from);
    });
  return candidates[0] ?? null;
}

export function reconcileDimensionToGl(opts: {
  rows: readonly DimensionProfitabilityRow[];
  gl: GlTotalsMinor;
}): GlReconciliationBlock {
  let dimRev = 0;
  let dimCogs = 0;
  let dimDirect = 0;
  let dimNet = 0;

  for (const r of opts.rows) {
    dimRev += Math.trunc(r.revenue_minor);
    dimCogs += Math.trunc(r.cogs_minor);
    dimDirect += Math.trunc(r.direct_cost_minor + r.allocated_overhead_minor);
    dimNet += Math.trunc(r.net_profit_minor);
  }

  const glRev = Math.trunc(opts.gl.revenue_minor);
  const glCogs = Math.trunc(opts.gl.cogs_minor);
  const glOpex = Math.trunc(opts.gl.opex_minor);
  const glNet = Math.trunc(opts.gl.net_profit_minor);

  const recRev = glRev - dimRev;
  const recCogs = glCogs - dimCogs;
  const recOpex = glOpex - (dimDirect - dimCogs);
  const recNet = glNet - dimNet;

  return {
    gl_revenue_minor: glRev,
    gl_cogs_minor: glCogs,
    gl_opex_minor: glOpex,
    gl_net_profit_minor: glNet,
    dimension_revenue_minor: dimRev,
    dimension_cogs_minor: dimCogs,
    dimension_direct_cost_minor: dimDirect,
    dimension_net_profit_minor: dimNet,
    unallocated_or_reconciling_revenue_minor: recRev,
    unallocated_or_reconciling_cogs_minor: recCogs,
    unallocated_or_reconciling_opex_minor: recOpex,
    unallocated_or_reconciling_net_profit_minor: recNet,
    reconciled:
      recRev === 0 &&
      recCogs === 0 &&
      recOpex === 0 &&
      recNet === 0 &&
      glNet === glRev - glCogs - glOpex &&
      dimNet === dimRev - dimDirect &&
      Math.trunc(opts.gl.total_debit_minor) === Math.trunc(opts.gl.total_credit_minor),
  };
}

export function computeProfitabilityReport(opts: {
  dimension: DimensionProfitabilityReport['dimension'];
  rows: Array<{
    key: string;
    label: string;
    sublabel?: string | null;
    branch_id?: string | null;
    revenue_minor: number;
    cogs_minor: number;
    direct_cost_minor?: number;
    allocated_overhead_minor?: number;
    tx_count?: number;
    units_sold_milli?: number;
  }>;
  gl: GlTotalsMinor;
}): DimensionProfitabilityReport {
  const computedRows: DimensionProfitabilityRow[] = opts.rows
    .map((r) => {
      const rev = Math.trunc(Number(r.revenue_minor || 0));
      const cogs = Math.trunc(Number(r.cogs_minor || 0));
      const direct = Math.trunc(Number(r.direct_cost_minor ?? cogs));
      const oh = Math.trunc(Number(r.allocated_overhead_minor || 0));
      const grossProfit = rev - cogs;
      const netProfit = rev - direct - oh;
      return {
        key: r.key,
        label: r.label,
        sublabel: r.sublabel ?? null,
        branch_id: r.branch_id ?? null,
        revenue_minor: rev,
        cogs_minor: cogs,
        direct_cost_minor: direct,
        allocated_overhead_minor: oh,
        gross_profit_minor: grossProfit,
        net_profit_minor: netProfit,
        gross_margin_bps: computeBps(grossProfit, rev),
        net_margin_bps: computeBps(netProfit, rev),
        tx_count: Math.trunc(Number(r.tx_count || 0)),
        units_sold_milli: r.units_sold_milli !== undefined ? Math.trunc(r.units_sold_milli) : undefined,
      };
    })
    .sort((a, b) => b.net_profit_minor - a.net_profit_minor);

  return {
    dimension: opts.dimension,
    rows: computedRows,
    reconciliation: reconcileDimensionToGl({ rows: computedRows, gl: opts.gl }),
  };
}

export function buildCostCentreAllocationJournalInput(opts: {
  journalId?: string;
  business_id: string;
  legal_entity_id?: string;
  branch_id: string;
  entry_date: string;
  allocation_id: string;
  from_cost_centre_id: string;
  to_cost_centre_id: string;
  from_account_code: string;
  to_account_code: string;
  amount_minor: number;
  memo: string;
  created_by?: string;
}): PostingJournalInput {
  const amt = Math.trunc(Number(opts.amount_minor || 0));
  if (amt <= 0) {
    throw new Error('Cost centre allocation amount_minor must be a positive integer.');
  }
  const { postingInput } = buildAndVerifyJournalThroughErpEngine({
    journalId: opts.journalId || makeJournalId('j_cca'),
    business_id: opts.business_id,
    legal_entity_id: opts.legal_entity_id,
    branch_id: opts.branch_id,
    entry_date: opts.entry_date,
    source_type: 'COST_ALLOCATION',
    source_id: opts.allocation_id,
    memo: opts.memo,
    created_by: opts.created_by,
    lines: [
      {
        account_code: opts.to_account_code,
        debit_minor: amt,
        credit_minor: 0,
        branch_id: opts.branch_id,
        line_memo: `Overhead absorbed by ${opts.to_cost_centre_id}`,
        dimension_tag: `cc:${opts.to_cost_centre_id}`,
      },
      {
        account_code: opts.from_account_code,
        debit_minor: 0,
        credit_minor: amt,
        branch_id: opts.branch_id,
        line_memo: `Overhead reallocated from ${opts.from_cost_centre_id}`,
        dimension_tag: `cc:${opts.from_cost_centre_id}`,
      },
    ],
  });
  return postingInput;
}

export function summarizeJobCosting(
  job: CostJobRecord,
  entries: readonly CostJobEntryRecord[]
): JobCostingSummary {
  let material = 0;
  let labour = 0;
  let overhead = 0;
  let subcontract = 0;
  let wipClosed = 0;
  let revenue = 0;

  for (const e of entries) {
    if (e.job_id !== job.id) continue;
    const amt = Math.trunc(Number(e.amount_minor || 0));
    if (e.entry_type === 'MATERIAL') material += amt;
    else if (e.entry_type === 'LABOUR') labour += amt;
    else if (e.entry_type === 'OVERHEAD') overhead += amt;
    else if (e.entry_type === 'SUBCONTRACT') subcontract += amt;
    else if (e.entry_type === 'WIP_CLOSE') wipClosed += amt;
    else if (e.entry_type === 'REVENUE') revenue += amt;
  }

  const totalCost = material + labour + overhead + subcontract;
  const totalBudget =
    Math.trunc(job.budget_material_minor) +
    Math.trunc(job.budget_labour_minor) +
    Math.trunc(job.budget_overhead_minor);
  const grossMargin = revenue - totalCost;

  return {
    job,
    material_minor: material,
    labour_minor: labour,
    overhead_minor: overhead,
    subcontract_minor: subcontract,
    total_cost_incurred_minor: totalCost,
    wip_closed_minor: wipClosed,
    wip_balance_minor: Math.max(0, totalCost - wipClosed),
    recognized_revenue_minor: revenue,
    total_budget_minor: totalBudget,
    cost_variance_minor: totalCost - totalBudget,
    gross_margin_minor: grossMargin,
    gross_margin_bps: computeBps(grossMargin, revenue),
  };
}

export function buildJobCostJournalInput(opts: {
  journalId?: string;
  business_id: string;
  legal_entity_id?: string;
  branch_id: string;
  job_id: string;
  job_code: string;
  entry_id: string;
  entry_type: JobEntryType;
  entry_date: string;
  amount_minor: number;
  wip_account_code: string;
  cogs_account_code: string;
  revenue_account_code: string;
  counterpart_account_code?: string;
  memo: string;
  created_by?: string;
}): PostingJournalInput {
  const amt = Math.trunc(Number(opts.amount_minor || 0));
  if (amt <= 0) {
    throw new Error('Job entry amount_minor must be a positive integer.');
  }

  const tag = `job:${opts.job_code}`;
  let debitAcct = opts.wip_account_code;
  let creditAcct = opts.counterpart_account_code || '1300';

  if (opts.entry_type === 'MATERIAL') {
    debitAcct = opts.wip_account_code;
    creditAcct = opts.counterpart_account_code || '1300';
  } else if (opts.entry_type === 'LABOUR') {
    debitAcct = opts.wip_account_code;
    creditAcct = opts.counterpart_account_code || '5210';
  } else if (opts.entry_type === 'OVERHEAD') {
    debitAcct = opts.wip_account_code;
    creditAcct = opts.counterpart_account_code || '5238';
  } else if (opts.entry_type === 'SUBCONTRACT') {
    debitAcct = opts.wip_account_code;
    creditAcct = opts.counterpart_account_code || '2010';
  } else if (opts.entry_type === 'WIP_CLOSE') {
    debitAcct = opts.cogs_account_code || '5010';
    creditAcct = opts.wip_account_code;
  } else if (opts.entry_type === 'REVENUE') {
    debitAcct = opts.counterpart_account_code || '1100';
    creditAcct = opts.revenue_account_code || '4020';
  }

  const { postingInput } = buildAndVerifyJournalThroughErpEngine({
    journalId: opts.journalId || makeJournalId('j_job'),
    business_id: opts.business_id,
    legal_entity_id: opts.legal_entity_id,
    branch_id: opts.branch_id,
    entry_date: opts.entry_date,
    source_type: 'JOB_COSTING',
    source_id: opts.entry_id,
    memo: opts.memo,
    created_by: opts.created_by,
    lines: [
      {
        account_code: debitAcct,
        debit_minor: amt,
        credit_minor: 0,
        branch_id: opts.branch_id,
        line_memo: `${opts.entry_type} · ${opts.job_code}`,
        dimension_tag: tag,
      },
      {
        account_code: creditAcct,
        debit_minor: 0,
        credit_minor: amt,
        branch_id: opts.branch_id,
        line_memo: `${opts.entry_type} · ${opts.job_code}`,
        dimension_tag: tag,
      },
    ],
  });
  return postingInput;
}

export function computeAbcPoolAllocations(opts: {
  pool_cost_minor: number;
  targets: readonly AbcTargetInput[];
}): AbcPoolEvaluation {
  const poolCost = Math.max(0, Math.trunc(Number(opts.pool_cost_minor || 0)));
  const cleanTargets = opts.targets.filter((t) => Math.trunc(Number(t.driver_qty_milli || 0)) > 0);
  const totalDriverMilli = cleanTargets.reduce(
    (s, t) => s + Math.trunc(Number(t.driver_qty_milli || 0)),
    0
  );

  if (totalDriverMilli <= 0 || cleanTargets.length === 0) {
    return {
      pool_cost_minor: poolCost,
      total_driver_qty_milli: 0,
      rate_per_driver_unit_minor: 0,
      allocations: [],
      total_allocated_minor: 0,
      reconciled: poolCost === 0,
    };
  }

  const ratePerUnitMinor = Math.round((poolCost * 1000) / totalDriverMilli);
  const allocations: AbcAllocationResultLine[] = cleanTargets.map((t) => {
    const qty = Math.trunc(Number(t.driver_qty_milli));
    const exactMinor = Math.floor((poolCost * qty) / totalDriverMilli);
    return {
      target_type: t.target_type,
      target_id: t.target_id,
      target_name: t.target_name,
      driver_qty_milli: qty,
      share_bps: Math.round((qty * 10_000) / totalDriverMilli),
      allocated_minor: exactMinor,
    };
  });

  // Zero-sum residual adjustment on highest-driver target so sum === poolCost
  const allocatedSum = allocations.reduce((s, a) => s + a.allocated_minor, 0);
  const residual = poolCost - allocatedSum;
  if (residual !== 0 && allocations.length > 0) {
    let maxIdx = 0;
    for (let i = 1; i < allocations.length; i += 1) {
      if (allocations[i].driver_qty_milli > allocations[maxIdx].driver_qty_milli) {
        maxIdx = i;
      }
    }
    allocations[maxIdx].allocated_minor += residual;
  }

  const finalSum = allocations.reduce((s, a) => s + a.allocated_minor, 0);
  return {
    pool_cost_minor: poolCost,
    total_driver_qty_milli: totalDriverMilli,
    rate_per_driver_unit_minor: ratePerUnitMinor,
    allocations,
    total_allocated_minor: finalSum,
    reconciled: finalSum === poolCost,
  };
}

export function buildAbcAllocationJournalInput(opts: {
  journalId?: string;
  business_id: string;
  legal_entity_id?: string;
  branch_id: string;
  pool_id: string;
  pool_code: string;
  entry_date: string;
  source_overhead_account_code: string;
  target_expense_account_code: string;
  allocations: readonly AbcAllocationResultLine[];
  created_by?: string;
}): PostingJournalInput {
  const nonZero = opts.allocations.filter((a) => a.allocated_minor > 0);
  const totalMinor = nonZero.reduce((s, a) => s + a.allocated_minor, 0);
  if (totalMinor <= 0) {
    throw new Error('ABC allocation total must be positive.');
  }

  const lines = [
    ...nonZero.map((a) => ({
      account_code: opts.target_expense_account_code,
      debit_minor: a.allocated_minor,
      credit_minor: 0,
      branch_id: opts.branch_id,
      line_memo: `ABC ${opts.pool_code} -> ${a.target_name}`.slice(0, 140),
      dimension_tag: `abc:${opts.pool_code}:${a.target_id}`.slice(0, 80),
    })),
    {
      account_code: opts.source_overhead_account_code,
      debit_minor: 0,
      credit_minor: totalMinor,
      branch_id: opts.branch_id,
      line_memo: `ABC overhead pool ${opts.pool_code} absorbed`,
      dimension_tag: `abc:${opts.pool_code}`,
    },
  ];

  const { postingInput } = buildAndVerifyJournalThroughErpEngine({
    journalId: opts.journalId || makeJournalId('j_abc'),
    business_id: opts.business_id,
    legal_entity_id: opts.legal_entity_id,
    branch_id: opts.branch_id,
    entry_date: opts.entry_date,
    source_type: 'COST_ALLOCATION',
    source_id: opts.pool_id,
    memo: `ABC Pool Allocation · ${opts.pool_code}`,
    created_by: opts.created_by,
    lines,
  });
  return postingInput;
}

export function computeStandardCostVariances(opts: {
  card: StandardCostCardInput;
  actual: ActualCostObservationInput;
  alertThresholdBps: number;
}): StandardCostVarianceBreakdown {
  const { card, actual } = opts;
  const actualUnits = Math.max(0, Number(actual.actual_units_milli || 0) / 1000);
  const budgetedUnits = Math.max(0, Number(card.std_budgeted_units_milli || 0) / 1000);

  const stdMatQtyPerUnit = Number(card.std_material_qty_milli || 0) / 1000;
  const stdLabHrsPerUnit = Number(card.std_labour_hours_milli || 0) / 1000;
  const actualMatQty = Number(actual.actual_material_qty_milli || 0) / 1000;
  const actualLabHrs = Number(actual.actual_labour_hours_milli || 0) / 1000;

  const stdMatUnit = Math.round(stdMatQtyPerUnit * card.std_material_price_minor);
  const stdLabUnit = Math.round(stdLabHrsPerUnit * card.std_labour_rate_minor);
  const stdVarOhUnit = Math.round(stdLabHrsPerUnit * card.std_var_oh_rate_minor);
  const stdFixOhUnit = Math.round(stdLabHrsPerUnit * card.std_fixed_oh_rate_minor);
  const standardUnitCostMinor = stdMatUnit + stdLabUnit + stdVarOhUnit + stdFixOhUnit;

  // Standard cost allowed for actual production (exact per-component sum)
  const sqMatTotal = stdMatQtyPerUnit * actualUnits;
  const shLabTotal = stdLabHrsPerUnit * actualUnits;

  const stdMatTotalMinor = Math.round(sqMatTotal * card.std_material_price_minor);
  const stdLabTotalMinor = Math.round(shLabTotal * card.std_labour_rate_minor);
  const stdVarOhTotalMinor = Math.round(shLabTotal * card.std_var_oh_rate_minor);
  const stdFixOhAbsorbedMinor = Math.round(shLabTotal * card.std_fixed_oh_rate_minor);
  const budgetedFixedOhMinor = Math.round(
    budgetedUnits * stdLabHrsPerUnit * card.std_fixed_oh_rate_minor
  );

  // Actual totals
  const actMatTotalMinor = Math.round(actualMatQty * actual.actual_material_price_minor);
  const actLabTotalMinor = Math.round(actualLabHrs * actual.actual_labour_rate_minor);
  const actVarOhMinor = Math.trunc(Number(actual.actual_var_oh_minor || 0));
  const actFixOhMinor = Math.trunc(Number(actual.actual_fixed_oh_minor || 0));

  // Positive = Unfavourable (actual > standard); Negative = Favourable
  const matPriceVar = Math.round(
    (actual.actual_material_price_minor - card.std_material_price_minor) * actualMatQty
  );
  const matUsageVar = actMatTotalMinor - stdMatTotalMinor - matPriceVar;

  const labRateVar = Math.round(
    (actual.actual_labour_rate_minor - card.std_labour_rate_minor) * actualLabHrs
  );
  const labEffVar = actLabTotalMinor - stdLabTotalMinor - labRateVar;

  const stdVarOhAtActualHours = Math.round(actualLabHrs * card.std_var_oh_rate_minor);
  const varOhSpendVar = actVarOhMinor - stdVarOhAtActualHours;
  const varOhEffVar = stdVarOhAtActualHours - stdVarOhTotalMinor;

  const fixOhBudgetVar = actFixOhMinor - budgetedFixedOhMinor;
  const fixOhVolumeVar = budgetedFixedOhMinor - stdFixOhAbsorbedMinor;

  const stdTotalForActual =
    stdMatTotalMinor + stdLabTotalMinor + stdVarOhTotalMinor + stdFixOhAbsorbedMinor;
  const actTotal = actMatTotalMinor + actLabTotalMinor + actVarOhMinor + actFixOhMinor;
  const totalVariance =
    matPriceVar +
    matUsageVar +
    labRateVar +
    labEffVar +
    varOhSpendVar +
    varOhEffVar +
    fixOhBudgetVar +
    fixOhVolumeVar;

  const varianceBps = computeBps(totalVariance, stdTotalForActual);
  const threshold = Math.max(0, Math.trunc(Number(opts.alertThresholdBps || 0)));
  const classification: VarianceClassification =
    totalVariance === 0
      ? 'ON_STANDARD'
      : totalVariance > 0
        ? 'UNFAVOURABLE'
        : 'FAVOURABLE';

  return {
    standard_unit_cost_minor: standardUnitCostMinor,
    standard_total_cost_for_actual_minor: stdTotalForActual,
    actual_total_cost_minor: actTotal,
    material_price_var_minor: matPriceVar,
    material_usage_var_minor: matUsageVar,
    labour_rate_var_minor: labRateVar,
    labour_efficiency_var_minor: labEffVar,
    var_oh_spend_var_minor: varOhSpendVar,
    var_oh_eff_var_minor: varOhEffVar,
    fixed_oh_budget_var_minor: fixOhBudgetVar,
    fixed_oh_volume_var_minor: fixOhVolumeVar,
    total_variance_minor: totalVariance,
    variance_bps: varianceBps,
    classification,
    alert_triggered:
      classification === 'UNFAVOURABLE' &&
      varianceBps !== null &&
      threshold > 0 &&
      Math.abs(varianceBps) >= threshold,
  };
}

export function buildStandardVarianceJournalInput(opts: {
  journalId?: string;
  business_id: string;
  legal_entity_id?: string;
  branch_id: string;
  variance_id: string;
  sku_id: string;
  entry_date: string;
  breakdown: StandardCostVarianceBreakdown;
  variance_account_code?: string;
  offset_account_code?: string;
  memo: string;
  created_by?: string;
}): PostingJournalInput {
  const totalVar = Math.trunc(opts.breakdown.total_variance_minor);
  if (totalVar === 0) {
    throw new Error('Zero standard cost variance does not require a variance journal.');
  }
  const absVar = Math.abs(totalVar);
  const varAcct = opts.variance_account_code || '5112';
  const offsetAcct = opts.offset_account_code || '1300';
  const tag = `stdvar:${opts.sku_id}`;

  // Unfavourable (>0) increases variance expense (DR 5112, CR 1300/5010)
  // Favourable (<0) reduces variance expense (DR 1300/5010, CR 5112)
  const lines =
    totalVar > 0
      ? [
          {
            account_code: varAcct,
            debit_minor: absVar,
            credit_minor: 0,
            branch_id: opts.branch_id,
            line_memo: `Unfavourable std cost variance (${opts.sku_id})`,
            dimension_tag: tag,
          },
          {
            account_code: offsetAcct,
            debit_minor: 0,
            credit_minor: absVar,
            branch_id: opts.branch_id,
            line_memo: `Standard inventory/COGS adjustment`,
            dimension_tag: tag,
          },
        ]
      : [
          {
            account_code: offsetAcct,
            debit_minor: absVar,
            credit_minor: 0,
            branch_id: opts.branch_id,
            line_memo: `Standard inventory/COGS adjustment`,
            dimension_tag: tag,
          },
          {
            account_code: varAcct,
            debit_minor: 0,
            credit_minor: absVar,
            branch_id: opts.branch_id,
            line_memo: `Favourable std cost variance (${opts.sku_id})`,
            dimension_tag: tag,
          },
        ];

  const { postingInput } = buildAndVerifyJournalThroughErpEngine({
    journalId: opts.journalId || makeJournalId('j_stdv'),
    business_id: opts.business_id,
    legal_entity_id: opts.legal_entity_id,
    branch_id: opts.branch_id,
    entry_date: opts.entry_date,
    source_type: 'STANDARD_VARIANCE',
    source_id: opts.variance_id,
    memo: opts.memo,
    created_by: opts.created_by,
    lines,
  });
  return postingInput;
}

export function computeMarginalVsAbsorptionAndBreakEven(
  input: MarginalAbsorptionInput
): MarginalVsAbsorptionResult {
  const openingUnits = Math.max(0, Math.trunc(input.opening_inventory_units));
  const producedUnits = Math.max(0, Math.trunc(input.units_produced));
  const soldUnits = Math.max(0, Math.trunc(input.units_sold));
  const closingUnits = Math.max(0, openingUnits + producedUnits - soldUnits);

  const sellPrice = Math.max(0, Math.trunc(input.selling_price_per_unit_minor));
  const varProd = Math.max(0, Math.trunc(input.variable_prod_cost_per_unit_minor));
  const varSell = Math.max(0, Math.trunc(input.variable_selling_per_unit_minor));
  const fixedProdTotal = Math.max(0, Math.trunc(input.fixed_prod_overhead_total_minor));
  const budgetedUnits = Math.max(1, Math.trunc(input.budgeted_prod_units));
  const fixedSellAdmin = Math.max(0, Math.trunc(input.fixed_selling_admin_minor));

  const fixedOhRate = Math.round(fixedProdTotal / budgetedUnits);
  const revenue = soldUnits * sellPrice;

  // Marginal Costing
  const marginalVarCogs = soldUnits * varProd;
  const marginalVarSell = soldUnits * varSell;
  const totalVarCost = marginalVarCogs + marginalVarSell;
  const contributionMargin = revenue - totalVarCost;
  const unitContribution = sellPrice - (varProd + varSell);
  const cmRatioBps = computeBps(contributionMargin, revenue);
  const totalFixedCosts = fixedProdTotal + fixedSellAdmin;
  const marginalProfit = contributionMargin - totalFixedCosts;

  // Absorption Costing
  const absUnitCost = varProd + fixedOhRate;
  const openingInvVal = openingUnits * absUnitCost;
  const prodCostAbs = producedUnits * absUnitCost;
  const closingInvVal = closingUnits * absUnitCost;
  const unadjustedCogs = openingInvVal + prodCostAbs - closingInvVal;
  const fixedOhAbsorbed = producedUnits * fixedOhRate;
  // Positive = under-absorbed (increases COGS), Negative = over-absorbed (reduces COGS)
  const underOverAbsorbed = fixedProdTotal - fixedOhAbsorbed;
  const adjustedCogs = unadjustedCogs + underOverAbsorbed;
  const grossProfit = revenue - adjustedCogs;
  const absSellingAdmin = marginalVarSell + fixedSellAdmin;
  const absorptionProfit = grossProfit - absSellingAdmin;

  const invChange = closingUnits - openingUnits;
  const actualDiff = absorptionProfit - marginalProfit;
  const expectedDiff = invChange * fixedOhRate;
  const roundingResidual = actualDiff - expectedDiff;

  // Break-even & CVP
  let breakEvenUnits: number | null = null;
  let breakEvenRev: number | null = null;
  let mosUnits: number | null = null;
  let mosRev: number | null = null;
  let mosBps: number | null = null;
  let targetUnits: number | null = null;
  let targetRev: number | null = null;

  if (unitContribution > 0) {
    breakEvenUnits = Math.ceil(totalFixedCosts / unitContribution);
    breakEvenRev =
      cmRatioBps && cmRatioBps > 0
        ? Math.round((totalFixedCosts * 10_000) / cmRatioBps)
        : breakEvenUnits * sellPrice;
    mosUnits = soldUnits - breakEvenUnits;
    mosRev = revenue - breakEvenRev;
    mosBps = computeBps(mosRev, revenue);

    if (input.target_profit_minor !== undefined && input.target_profit_minor !== null) {
      const targetProfit = Math.trunc(Number(input.target_profit_minor));
      targetUnits = Math.ceil((totalFixedCosts + targetProfit) / unitContribution);
      targetRev =
        cmRatioBps && cmRatioBps > 0
          ? Math.round(((totalFixedCosts + targetProfit) * 10_000) / cmRatioBps)
          : targetUnits * sellPrice;
    }
  }

  return {
    closing_inventory_units: closingUnits,
    fixed_oh_absorption_rate_minor: fixedOhRate,
    revenue_minor: revenue,
    marginal: {
      variable_cogs_minor: marginalVarCogs,
      variable_selling_minor: marginalVarSell,
      total_variable_cost_minor: totalVarCost,
      contribution_margin_minor: contributionMargin,
      contribution_margin_per_unit_minor: unitContribution,
      contribution_margin_ratio_bps: cmRatioBps,
      fixed_costs_minor: totalFixedCosts,
      operating_profit_minor: marginalProfit,
    },
    absorption: {
      absorption_cost_per_unit_minor: absUnitCost,
      opening_inventory_value_minor: openingInvVal,
      production_cost_minor: prodCostAbs,
      closing_inventory_value_minor: closingInvVal,
      unadjusted_cogs_minor: unadjustedCogs,
      fixed_oh_absorbed_minor: fixedOhAbsorbed,
      under_or_over_absorbed_oh_minor: underOverAbsorbed,
      adjusted_cogs_minor: adjustedCogs,
      gross_profit_minor: grossProfit,
      selling_admin_minor: absSellingAdmin,
      operating_profit_minor: absorptionProfit,
    },
    reconciliation: {
      inventory_change_units: invChange,
      absorption_minus_marginal_profit_minor: actualDiff,
      expected_inventory_fixed_oh_diff_minor: expectedDiff,
      rounding_residual_minor: roundingResidual,
      reconciled: Math.abs(roundingResidual) <= Math.max(1, budgetedUnits),
    },
    break_even: {
      break_even_units: breakEvenUnits,
      break_even_revenue_minor: breakEvenRev,
      margin_of_safety_units: mosUnits,
      margin_of_safety_revenue_minor: mosRev,
      margin_of_safety_bps: mosBps,
      target_profit_units: targetUnits,
      target_profit_revenue_minor: targetRev,
    },
  };
}

export function computeTransferPricingAmounts(opts: {
  base_cost_minor: number;
  method: TransferPricingMethod;
  markup_bps: number;
  negotiated_or_market_price_minor?: number | null;
  markup_cap_bps?: number | null;
  tax_rate_bps: number;
}): {
  base_cost_minor: number;
  transfer_price_minor: number;
  markup_minor: number;
  effective_markup_bps: number;
  tax_rate_bps: number;
  tax_minor: number;
  total_minor: number;
  capped_by_rule: boolean;
} {
  const baseCost = Math.max(0, Math.trunc(Number(opts.base_cost_minor || 0)));
  const taxRateBps = Math.max(0, Math.trunc(Number(opts.tax_rate_bps || 0)));
  const capBps =
    opts.markup_cap_bps && opts.markup_cap_bps > 0
      ? Math.trunc(opts.markup_cap_bps)
      : null;

  let transferPrice = baseCost;
  let capped = false;

  if (opts.method === 'COST') {
    transferPrice = baseCost;
  } else if (opts.method === 'COST_PLUS_MARKUP') {
    let effBps = Math.max(0, Math.trunc(Number(opts.markup_bps || 0)));
    if (capBps !== null && effBps > capBps) {
      effBps = capBps;
      capped = true;
    }
    transferPrice = baseCost + Math.round((baseCost * effBps) / 10_000);
  } else {
    transferPrice = Math.max(0, Math.trunc(Number(opts.negotiated_or_market_price_minor ?? baseCost)));
    if (capBps !== null && baseCost > 0) {
      const maxPrice = baseCost + Math.round((baseCost * capBps) / 10_000);
      if (transferPrice > maxPrice) {
        transferPrice = maxPrice;
        capped = true;
      }
    }
  }

  const markupMinor = transferPrice - baseCost;
  const effectiveMarkupBps = baseCost > 0 ? Math.round((markupMinor * 10_000) / baseCost) : 0;
  const taxMinor = Math.round((transferPrice * taxRateBps) / 10_000);
  const totalMinor = transferPrice + taxMinor;

  return {
    base_cost_minor: baseCost,
    transfer_price_minor: transferPrice,
    markup_minor: markupMinor,
    effective_markup_bps: effectiveMarkupBps,
    tax_rate_bps: taxRateBps,
    tax_minor: taxMinor,
    total_minor: totalMinor,
    capped_by_rule: capped,
  };
}

export function buildTransferPricingJournalInputs(opts: {
  business_id: string;
  legal_entity_id?: string;
  transfer_id: string;
  entry_date: string;
  from_branch_id: string;
  to_branch_id: string;
  base_cost_minor: number;
  transfer_price_minor: number;
  tax_minor: number;
  total_minor: number;
  memo: string;
  created_by?: string;
}): {
  fromBranchEntry: PostingJournalInput;
  toBranchEntry: PostingJournalInput;
} {
  if (!opts.from_branch_id || !opts.to_branch_id || opts.from_branch_id === opts.to_branch_id) {
    throw new Error('Transfer pricing requires two distinct branch IDs.');
  }
  const baseCost = Math.trunc(opts.base_cost_minor);
  const transferPrice = Math.trunc(opts.transfer_price_minor);
  const taxMinor = Math.max(0, Math.trunc(opts.tax_minor));
  const totalMinor = Math.trunc(opts.total_minor);
  if (transferPrice <= 0 || totalMinor !== transferPrice + taxMinor) {
    throw new Error('Transfer price + tax must equal total_minor and be positive.');
  }

  const fromId = makeJournalId('j_tpf');
  const toId = makeJournalId('j_tpt');
  const tag = `tp:${opts.from_branch_id}->${opts.to_branch_id}`;

  const fromLines: Array<{
    account_code: string;
    debit_minor: number;
    credit_minor: number;
    branch_id?: string;
    line_memo?: string;
    dimension_tag?: string;
  }> = [
    {
      account_code: '1190',
      debit_minor: totalMinor,
      credit_minor: 0,
      branch_id: opts.from_branch_id,
      line_memo: `Due from branch ${opts.to_branch_id}`,
      dimension_tag: tag,
    },
    {
      account_code: '4190',
      debit_minor: 0,
      credit_minor: transferPrice,
      branch_id: opts.from_branch_id,
      line_memo: `Inter-branch transfer revenue`,
      dimension_tag: tag,
    },
  ];
  if (taxMinor > 0) {
    fromLines.push({
      account_code: '2100',
      debit_minor: 0,
      credit_minor: taxMinor,
      branch_id: opts.from_branch_id,
      line_memo: 'Inter-branch transfer output tax',
      dimension_tag: tag,
    });
  }
  if (baseCost > 0) {
    fromLines.push(
      {
        account_code: '5090',
        debit_minor: baseCost,
        credit_minor: 0,
        branch_id: opts.from_branch_id,
        line_memo: 'Inter-branch transfer cost',
        dimension_tag: tag,
      },
      {
        account_code: '1300',
        debit_minor: 0,
        credit_minor: baseCost,
        branch_id: opts.from_branch_id,
        line_memo: 'Inventory transferred out',
        dimension_tag: tag,
      }
    );
  }

  const toLines: Array<{
    account_code: string;
    debit_minor: number;
    credit_minor: number;
    branch_id?: string;
    line_memo?: string;
    dimension_tag?: string;
  }> = [
    {
      account_code: '1300',
      debit_minor: transferPrice,
      credit_minor: 0,
      branch_id: opts.to_branch_id,
      line_memo: `Inventory received from ${opts.from_branch_id}`,
      dimension_tag: tag,
    },
  ];
  if (taxMinor > 0) {
    toLines.push({
      account_code: '1350',
      debit_minor: taxMinor,
      credit_minor: 0,
      branch_id: opts.to_branch_id,
      line_memo: 'Inter-branch transfer input tax',
      dimension_tag: tag,
    });
  }
  toLines.push({
    account_code: '2190',
    debit_minor: 0,
    credit_minor: totalMinor,
    branch_id: opts.to_branch_id,
    line_memo: `Due to branch ${opts.from_branch_id}`,
    dimension_tag: tag,
  });

  const fromBuilt = buildAndVerifyJournalThroughErpEngine({
    journalId: fromId,
    business_id: opts.business_id,
    legal_entity_id: opts.legal_entity_id,
    branch_id: opts.from_branch_id,
    entry_date: opts.entry_date,
    source_type: 'TRANSFER_PRICING',
    source_id: opts.transfer_id,
    memo: `${opts.memo} (From ${opts.from_branch_id})`,
    entry_kind: 'INTER_BRANCH',
    parent_journal_id: toId,
    created_by: opts.created_by,
    lines: fromLines,
  });

  const toBuilt = buildAndVerifyJournalThroughErpEngine({
    journalId: toId,
    business_id: opts.business_id,
    legal_entity_id: opts.legal_entity_id,
    branch_id: opts.to_branch_id,
    entry_date: opts.entry_date,
    source_type: 'TRANSFER_PRICING',
    source_id: opts.transfer_id,
    memo: `${opts.memo} (To ${opts.to_branch_id})`,
    entry_kind: 'INTER_BRANCH',
    parent_journal_id: fromId,
    created_by: opts.created_by,
    lines: toLines,
  });

  return {
    fromBranchEntry: fromBuilt.postingInput,
    toBranchEntry: toBuilt.postingInput,
  };
}

export function buildSegmentReportWithEliminations(opts: {
  segments: readonly SegmentInputRow[];
  gl: GlTotalsMinor;
  materialityThresholdBps: number;
}): SegmentReportResult {
  let totalSegRev = 0;
  let totalInternalRev = 0;
  let totalInternalCost = 0;
  let totalSegProfit = 0;

  for (const s of opts.segments) {
    const rev = Math.trunc(s.external_revenue_minor) + Math.trunc(s.internal_transfer_revenue_minor);
    const cost =
      Math.trunc(s.external_cogs_minor) +
      Math.trunc(s.internal_transfer_cost_minor) +
      Math.trunc(s.opex_minor);
    totalSegRev += rev;
    totalInternalRev += Math.trunc(s.internal_transfer_revenue_minor);
    totalInternalCost += Math.trunc(s.internal_transfer_cost_minor);
    totalSegProfit += rev - cost;
  }

  const threshold = Math.max(0, Math.trunc(Number(opts.materialityThresholdBps || 1000)));
  const rows: SegmentReportRow[] = opts.segments.map((s) => {
    const totalRev = Math.trunc(s.external_revenue_minor) + Math.trunc(s.internal_transfer_revenue_minor);
    const totalCost =
      Math.trunc(s.external_cogs_minor) +
      Math.trunc(s.internal_transfer_cost_minor) +
      Math.trunc(s.opex_minor);
    const profit = totalRev - totalCost;
    const revShare = computeBps(totalRev, totalSegRev) ?? 0;
    const profitShare = computeBps(Math.abs(profit), Math.abs(totalSegProfit)) ?? 0;
    return {
      ...s,
      total_segment_revenue_minor: totalRev,
      total_segment_cost_minor: totalCost,
      segment_profit_minor: profit,
      revenue_share_bps: revShare,
      profit_share_bps: profitShare,
      is_reportable_material: revShare >= threshold || profitShare >= threshold,
    };
  });

  const interSegProfitElim = totalInternalRev - totalInternalCost;
  const consolidatedRev = totalSegRev - totalInternalRev;
  const consolidatedProfit = totalSegProfit - interSegProfitElim;

  const dimRowsForRecon: DimensionProfitabilityRow[] = rows.map((r) => ({
    key: r.segment_id,
    label: r.segment_name,
    branch_id: r.segment_id,
    revenue_minor: r.external_revenue_minor,
    cogs_minor: r.external_cogs_minor,
    direct_cost_minor: r.external_cogs_minor + r.opex_minor,
    allocated_overhead_minor: 0,
    gross_profit_minor: r.external_revenue_minor - r.external_cogs_minor,
    net_profit_minor: r.external_revenue_minor - r.external_cogs_minor - r.opex_minor,
    gross_margin_bps: computeBps(
      r.external_revenue_minor - r.external_cogs_minor,
      r.external_revenue_minor
    ),
    net_margin_bps: computeBps(
      r.external_revenue_minor - r.external_cogs_minor - r.opex_minor,
      r.external_revenue_minor
    ),
    tx_count: 0,
  }));

  return {
    materiality_threshold_bps: threshold,
    segments: rows,
    total_segment_revenue_minor: totalSegRev,
    inter_segment_revenue_elimination_minor: totalInternalRev,
    consolidated_revenue_minor: consolidatedRev,
    total_segment_profit_minor: totalSegProfit,
    inter_segment_cost_elimination_minor: totalInternalCost,
    inter_segment_profit_elimination_minor: interSegProfitElim,
    consolidated_segment_profit_minor: consolidatedProfit,
    gl_reconciliation: reconcileDimensionToGl({ rows: dimRowsForRecon, gl: opts.gl }),
  };
}

export function normalizePeriodYmCost(val?: string | null): string {
  const clean = String(val || '').trim();
  if (/^\d{4}-\d{2}$/.test(clean)) return clean;
  return periodYmFromDate();
}

export { toInt };
