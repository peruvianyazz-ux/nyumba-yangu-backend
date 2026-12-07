export type RuleOperator = 'gt' | 'gte' | 'lt' | 'lte' | 'eq' | 'neq';
export type RuleAction = 'require_approval' | 'block' | 'flag';

export type RuleFlow =
  | 'pos_discount'
  | 'pos_sale'
  | 'pos_void'
  | 'pos_refund'
  | 'purchase_order'
  | 'stock_adjustment'
  | 'supplier_invoice_payment'
  | 'expense'
  | 'ar_write_off'
  | 'pos_credit_limit'
  | 'ap_bill_payment'
  | 'stocktake_variance';

export interface BusinessRuleRow {
  id: string;
  business_id: string;
  branch_id: string;
  flow: RuleFlow | string;
  name: string;
  metric: string;
  op: RuleOperator;
  threshold: number;
  action: RuleAction;
  required_approvals: number;
  effective_from: string;
  effective_to: string | null;
  verification_status: 'VERIFIED' | 'NEEDS_VERIFICATION';
  active: number | boolean;
  note?: string | null;
  created_by?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface RuleEvalContext {
  business_id: string;
  branch_id: string;
  flow: RuleFlow | string;
  as_of_date: string;
  actor_uid: string;
  metrics: Record<string, number>;
  entity_type?: string;
  entity_id?: string;
  summary?: string;
  amount_minor?: number;
}

export interface RuleMatchResult {
  rule_id: string;
  rule_name: string;
  flow: string;
  metric: string;
  actual_value: number;
  op: RuleOperator;
  threshold: number;
  action: RuleAction;
  required_approvals: number;
  verification_status: 'VERIFIED' | 'NEEDS_VERIFICATION';
}

export interface RuleEvaluationOutcome {
  decision: 'allow' | 'flag' | 'require_approval' | 'block';
  blocked: boolean;
  requires_approval: boolean;
  flagged: boolean;
  required_approvals: number;
  matches: RuleMatchResult[];
  blocking_rule?: RuleMatchResult;
  approval_rule?: RuleMatchResult;
  flagged_rules: RuleMatchResult[];
  reason?: string;
}

export function compareMetricOp(
  actual: number,
  op: RuleOperator,
  threshold: number
): boolean {
  if (!Number.isFinite(actual) || !Number.isFinite(threshold)) return false;
  switch (op) {
    case 'gt':
      return actual > threshold;
    case 'gte':
      return actual >= threshold;
    case 'lt':
      return actual < threshold;
    case 'lte':
      return actual <= threshold;
    case 'eq':
      return actual === threshold;
    case 'neq':
      return actual !== threshold;
    default:
      return false;
  }
}

export function isRuleEffectiveOnDate(
  rule: Pick<BusinessRuleRow, 'active' | 'effective_from' | 'effective_to' | 'branch_id'>,
  branchId: string,
  asOfDate: string
): boolean {
  if (!rule.active || rule.active === 0) return false;
  const ruleBranch = String(rule.branch_id || '*').trim();
  if (ruleBranch !== '*' && ruleBranch !== branchId) return false;
  const cleanDate = String(asOfDate || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) return false;
  const from = String(rule.effective_from || '').slice(0, 10);
  const to = rule.effective_to ? String(rule.effective_to).slice(0, 10) : null;
  if (from && cleanDate < from) return false;
  if (to && cleanDate > to) return false;
  return true;
}

export function evaluateBusinessRules(
  rules: readonly BusinessRuleRow[],
  ctx: RuleEvalContext
): RuleEvaluationOutcome {
  const matches: RuleMatchResult[] = [];
  const flaggedRules: RuleMatchResult[] = [];
  let blockingRule: RuleMatchResult | undefined;
  let approvalRule: RuleMatchResult | undefined;
  let maxRequiredApprovals = 0;

  for (const rule of rules) {
    if (rule.business_id !== ctx.business_id) continue;
    if (rule.flow !== ctx.flow) continue;
    if (!isRuleEffectiveOnDate(rule, ctx.branch_id, ctx.as_of_date)) continue;

    const rawActual = ctx.metrics[rule.metric];
    if (typeof rawActual !== 'number' || !Number.isFinite(rawActual)) continue;

    if (!compareMetricOp(rawActual, rule.op, Number(rule.threshold))) continue;

    const requiredApprovals = Math.max(1, Math.trunc(Number(rule.required_approvals || 1)));
    const match: RuleMatchResult = {
      rule_id: rule.id,
      rule_name: rule.name,
      flow: rule.flow,
      metric: rule.metric,
      actual_value: rawActual,
      op: rule.op,
      threshold: Number(rule.threshold),
      action: rule.action,
      required_approvals: requiredApprovals,
      verification_status: rule.verification_status,
    };
    matches.push(match);

    if (rule.action === 'block') {
      if (!blockingRule) blockingRule = match;
    } else if (rule.action === 'require_approval') {
      if (requiredApprovals > maxRequiredApprovals) {
        maxRequiredApprovals = requiredApprovals;
        approvalRule = match;
      } else if (!approvalRule) {
        approvalRule = match;
      }
    } else if (rule.action === 'flag') {
      flaggedRules.push(match);
    }
  }

  if (blockingRule) {
    return {
      decision: 'block',
      blocked: true,
      requires_approval: false,
      flagged: flaggedRules.length > 0,
      required_approvals: 0,
      matches,
      blocking_rule: blockingRule,
      approval_rule: approvalRule,
      flagged_rules: flaggedRules,
      reason: `${blockingRule.rule_name} (${blockingRule.metric} ${blockingRule.op} ${blockingRule.threshold})`,
    };
  }

  if (approvalRule) {
    return {
      decision: 'require_approval',
      blocked: false,
      requires_approval: true,
      flagged: flaggedRules.length > 0,
      required_approvals: Math.max(1, maxRequiredApprovals),
      matches,
      approval_rule: approvalRule,
      flagged_rules: flaggedRules,
      reason: `${approvalRule.rule_name} (requires ${Math.max(1, maxRequiredApprovals)} approver${maxRequiredApprovals > 1 ? 's' : ''})`,
    };
  }

  if (flaggedRules.length > 0) {
    return {
      decision: 'flag',
      blocked: false,
      requires_approval: false,
      flagged: true,
      required_approvals: 0,
      matches,
      flagged_rules: flaggedRules,
      reason: flaggedRules.map((f) => f.rule_name).join('; '),
    };
  }

  return {
    decision: 'allow',
    blocked: false,
    requires_approval: false,
    flagged: false,
    required_approvals: 0,
    matches: [],
    flagged_rules: [],
  };
}

export function enforceRules(
  rules: readonly BusinessRuleRow[],
  ctx: RuleEvalContext
): RuleEvaluationOutcome {
  return evaluateBusinessRules(rules, ctx);
}

export function buildDefaultSeedBusinessRules(
  businessId: string,
  nowIso = '2026-12-06T00:00:00Z'
): BusinessRuleRow[] {
  return [
    {
      id: `rule_disc_${businessId}`,
      business_id: businessId,
      branch_id: '*',
      flow: 'pos_discount',
      name: 'POS discount above threshold requires approval',
      metric: 'discount_pct_bps',
      op: 'gt',
      threshold: 1500,
      action: 'require_approval',
      required_approvals: 1,
      effective_from: '2026-01-01',
      effective_to: null,
      verification_status: 'NEEDS_VERIFICATION',
      active: 1,
      note: 'Editable example: discount above 15% (1500 bps)',
      created_by: businessId,
      created_at: nowIso,
      updated_at: nowIso,
    },
    {
      id: `rule_sale_${businessId}`,
      business_id: businessId,
      branch_id: '*',
      flow: 'pos_sale',
      name: 'High-value POS sale flagged for review',
      metric: 'sale_total_minor',
      op: 'gt',
      threshold: 10000000,
      action: 'flag',
      required_approvals: 1,
      effective_from: '2026-01-01',
      effective_to: null,
      verification_status: 'NEEDS_VERIFICATION',
      active: 1,
      note: 'Editable example: sale above KES 100,000 (10000000 minor)',
      created_by: businessId,
      created_at: nowIso,
      updated_at: nowIso,
    },
    {
      id: `rule_po2_${businessId}`,
      business_id: businessId,
      branch_id: '*',
      flow: 'purchase_order',
      name: 'Large purchase order requires two approvers',
      metric: 'po_total_minor',
      op: 'gt',
      threshold: 5000000,
      action: 'require_approval',
      required_approvals: 2,
      effective_from: '2026-01-01',
      effective_to: null,
      verification_status: 'NEEDS_VERIFICATION',
      active: 1,
      note: 'Editable example: purchase above KES 50,000 (5000000 minor) needs 2 approvers',
      created_by: businessId,
      created_at: nowIso,
      updated_at: nowIso,
    },
    {
      id: `rule_stk_${businessId}`,
      business_id: businessId,
      branch_id: '*',
      flow: 'stock_adjustment',
      name: 'Stock adjustment above threshold requires approval',
      metric: 'stock_adjust_abs_units',
      op: 'gt',
      threshold: 50,
      action: 'require_approval',
      required_approvals: 1,
      effective_from: '2026-01-01',
      effective_to: null,
      verification_status: 'NEEDS_VERIFICATION',
      active: 1,
      note: 'Editable example: stock variance above 50 units',
      created_by: businessId,
      created_at: nowIso,
      updated_at: nowIso,
    },
    {
      id: `rule_supinv_${businessId}`,
      business_id: businessId,
      branch_id: '*',
      flow: 'supplier_invoice_payment',
      name: 'Supplier invoice unpayable until approved',
      metric: 'supplier_invoice_unapproved',
      op: 'eq',
      threshold: 1,
      action: 'block',
      required_approvals: 1,
      effective_from: '2026-01-01',
      effective_to: null,
      verification_status: 'NEEDS_VERIFICATION',
      active: 1,
      note: 'Editable example: block payment when invoice approval_status != APPROVED',
      created_by: businessId,
      created_at: nowIso,
      updated_at: nowIso,
    },
    {
      id: `rule_exp_${businessId}`,
      business_id: businessId,
      branch_id: '*',
      flow: 'expense',
      name: 'Block self-approved expenses',
      metric: 'expense_self_approval',
      op: 'eq',
      threshold: 1,
      action: 'block',
      required_approvals: 1,
      effective_from: '2026-01-01',
      effective_to: null,
      verification_status: 'NEEDS_VERIFICATION',
      active: 1,
      note: 'Editable example: submitter cannot approve own expense',
      created_by: businessId,
      created_at: nowIso,
      updated_at: nowIso,
    },
    {
      id: `rule_arwo_${businessId}`,
      business_id: businessId,
      branch_id: '*',
      flow: 'ar_write_off',
      name: 'Customer write-off requires maker-checker approval',
      metric: 'write_off_amount_minor',
      op: 'gt',
      threshold: 0,
      action: 'require_approval',
      required_approvals: 1,
      effective_from: '2026-01-01',
      effective_to: null,
      verification_status: 'NEEDS_VERIFICATION',
      active: 1,
      note: 'Editable policy: every AR bad-debt write-off routes through maker-checker approvals',
      created_by: businessId,
      created_at: nowIso,
      updated_at: nowIso,
    },
    {
      id: `rule_arclim_${businessId}`,
      business_id: businessId,
      branch_id: '*',
      flow: 'pos_credit_limit',
      name: 'Block credit sale when customer credit limit exceeded',
      metric: 'credit_excess_minor',
      op: 'gt',
      threshold: 0,
      action: 'block',
      required_approvals: 1,
      effective_from: '2026-01-01',
      effective_to: null,
      verification_status: 'NEEDS_VERIFICATION',
      active: 1,
      note: 'Editable policy: blocks POS credit sale if open exposure + sale exceeds customer limit',
      created_by: businessId,
      created_at: nowIso,
      updated_at: nowIso,
    },
    {
      id: `rule_appay_${businessId}`,
      business_id: businessId,
      branch_id: '*',
      flow: 'ap_bill_payment',
      name: 'Supplier bill payment requires rules-engine approval',
      metric: 'payment_amount_minor',
      op: 'gt',
      threshold: 0,
      action: 'require_approval',
      required_approvals: 1,
      effective_from: '2026-01-01',
      effective_to: null,
      verification_status: 'NEEDS_VERIFICATION',
      active: 1,
      note: 'Editable policy: all AP supplier bill payments (single & batch) require approval before settlement.',
      created_by: businessId,
      created_at: nowIso,
      updated_at: nowIso,
    },
    {
      id: `rule_stkv_${businessId}`,
      business_id: businessId,
      branch_id: '*',
      flow: 'stocktake_variance',
      name: 'Stocktake variance requires approval before posting adjustment',
      metric: 'abs_variance_minor',
      op: 'gte',
      threshold: 0,
      action: 'require_approval',
      required_approvals: 1,
      effective_from: '2026-01-01',
      effective_to: null,
      verification_status: 'NEEDS_VERIFICATION',
      active: 1,
      note: 'Editable policy: all stocktake variances require checker approval before stock & GL adjustment.',
      created_by: businessId,
      created_at: nowIso,
      updated_at: nowIso,
    },
  ];
}
