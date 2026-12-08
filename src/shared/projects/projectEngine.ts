import {
  makeJournalId,
  type PostingJournalInput,
} from '../accounting/posting.ts';
import { buildBalancedJournalEntry } from '../erpAccounting.ts';
import { minorToKes } from '../migration/normalizeVendorState.ts';
import type { JournalEntryRecord } from '../types.ts';

export type ProjectBillingType =
  | 'FIXED_PRICE'
  | 'TIME_AND_MATERIALS'
  | 'MILESTONE'
  | 'INTERNAL';

export type ProjectStatus =
  | 'DRAFT'
  | 'ACTIVE'
  | 'ON_HOLD'
  | 'COMPLETED'
  | 'CLOSED'
  | 'CANCELLED';

export type ProjectBudgetCategory =
  | 'MATERIAL'
  | 'LABOUR'
  | 'SUBCONTRACT'
  | 'OVERHEAD'
  | 'EQUIPMENT'
  | 'OTHER';

export type ProjectMilestoneStatus =
  | 'PENDING'
  | 'IN_PROGRESS'
  | 'COMPLETED'
  | 'BILLED'
  | 'CANCELLED';

export type ProjectCostEntryType =
  | 'MATERIAL'
  | 'LABOUR'
  | 'SUBCONTRACT'
  | 'OVERHEAD'
  | 'WIP_CLOSE'
  | 'REVENUE_BILLING';

export class ProjectDomainError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, message: string, status = 400) {
    super(message);
    this.name = 'ProjectDomainError';
    this.code = code;
    this.status = status;
  }
}

export interface ProjectRecord {
  id: string;
  business_id: string;
  legal_entity_id: string;
  branch_id: string;
  project_code: string;
  name: string;
  customer_id?: string | null;
  customer_name?: string | null;
  cost_centre_id?: string | null;
  vertical_tag?: string | null;
  billing_type: ProjectBillingType;
  status: ProjectStatus;
  start_date: string;
  target_end_date?: string | null;
  actual_end_date?: string | null;
  contract_revenue_minor: number;
  budget_material_minor: number;
  budget_labour_minor: number;
  budget_subcontract_minor: number;
  budget_overhead_minor: number;
  budget_total_cost_minor: number;
  actual_material_minor: number;
  actual_labour_minor: number;
  actual_subcontract_minor: number;
  actual_overhead_minor: number;
  actual_wip_minor: number;
  actual_cogs_minor: number;
  billed_revenue_minor: number;
  wip_account_code: string;
  cogs_account_code: string;
  revenue_account_code: string;
  manager_staff_id?: string | null;
  notes?: string | null;
  created_by: string;
  idempotency_key: string;
  created_at: string;
  updated_at: string;
}

export interface ProjectBudgetLineRecord {
  id: string;
  project_id: string;
  business_id: string;
  category: ProjectBudgetCategory;
  description: string;
  sku_id?: string | null;
  budgeted_qty_milli: number;
  budgeted_unit_cost_minor: number;
  budgeted_amount_minor: number;
  notes?: string | null;
  created_by: string;
  idempotency_key: string;
  created_at: string;
  updated_at: string;
}

export interface ProjectMilestoneRecord {
  id: string;
  project_id: string;
  business_id: string;
  seq_no: number;
  title: string;
  description?: string | null;
  due_date?: string | null;
  completed_at?: string | null;
  completion_pct_bps: number;
  billing_amount_minor: number;
  status: ProjectMilestoneStatus;
  invoice_journal_id?: string | null;
  billed_at?: string | null;
  notes?: string | null;
  created_by: string;
  idempotency_key: string;
  created_at: string;
  updated_at: string;
}

export interface ProjectCostEntryRecord {
  id: string;
  project_id: string;
  business_id: string;
  branch_id: string;
  warehouse_id?: string | null;
  milestone_id?: string | null;
  entry_type: ProjectCostEntryType;
  entry_date: string;
  period_ym: string;
  sku_id?: string | null;
  staff_id?: string | null;
  worker_name?: string | null;
  supplier_name?: string | null;
  qty_milli: number;
  hours_milli: number;
  unit_cost_minor: number;
  amount_minor: number;
  billable: number;
  description: string;
  journal_id?: string | null;
  created_by: string;
  idempotency_key: string;
  created_at: string;
}

export interface ProjectProfitabilitySummary {
  project_id: string;
  project_code: string;
  name: string;
  status: ProjectStatus;
  billing_type: ProjectBillingType;
  contract_revenue_minor: number;
  billed_revenue_minor: number;
  unbilled_revenue_minor: number;
  budget_material_minor: number;
  budget_labour_minor: number;
  budget_subcontract_minor: number;
  budget_overhead_minor: number;
  budget_total_cost_minor: number;
  actual_material_minor: number;
  actual_labour_minor: number;
  actual_subcontract_minor: number;
  actual_overhead_minor: number;
  actual_total_cost_minor: number;
  actual_wip_minor: number;
  actual_cogs_minor: number;
  budget_variance_minor: number; // positive = under budget (favorable), negative = over budget
  budget_burn_bps: number;
  budget_alert_triggered: boolean;
  gross_profit_billed_minor: number;
  gross_margin_billed_bps: number;
  projected_margin_contract_minor: number;
  milestones_total: number;
  milestones_completed_or_billed: number;
  milestones_completion_avg_bps: number;
}

export function assertBalancedProjectJournal(
  input: PostingJournalInput
): JournalEntryRecord {
  let debitMinor = 0;
  let creditMinor = 0;
  for (const ln of input.lines) {
    debitMinor += Math.trunc(Number(ln.debit_minor || 0));
    creditMinor += Math.trunc(Number(ln.credit_minor || 0));
  }
  if (debitMinor <= 0 || debitMinor !== creditMinor) {
    throw new ProjectDomainError(
      'UNBALANCED_JOURNAL',
      `Project journal debits (${debitMinor}) must equal credits (${creditMinor}).`,
      400
    );
  }
  return buildBalancedJournalEntry({
    id: input.id || makeJournalId('prjj'),
    business_id: input.business_id,
    legal_entity_id: input.legal_entity_id,
    branch_id: input.branch_id,
    entry_date: input.entry_date,
    source_type: input.source_type,
    source_id: input.source_id,
    memo: input.memo,
    created_by: input.created_by,
    lines: input.lines.map((l) => ({
      account_code: l.account_code,
      debit_kes: minorToKes(l.debit_minor),
      credit_kes: minorToKes(l.credit_minor),
      line_memo: l.line_memo,
      dimension_tag: l.dimension_tag,
    })),
  });
}

export function buildProjectCostJournalInput(opts: {
  business_id: string;
  legal_entity_id?: string;
  branch_id: string;
  project_id: string;
  project_code: string;
  entry_type: 'MATERIAL' | 'LABOUR' | 'SUBCONTRACT' | 'OVERHEAD';
  entry_date: string;
  amount_minor: number;
  overhead_minor?: number;
  wip_account_code?: string;
  inventory_account_code?: string;
  labour_clearing_code?: string;
  ap_account_code?: string;
  overhead_credit_code?: string;
  description: string;
  created_by: string;
}): { journal_input: PostingJournalInput; journal_entry: JournalEntryRecord } {
  const baseMinor = Math.trunc(Number(opts.amount_minor || 0));
  const ohMinor = Math.max(0, Math.trunc(Number(opts.overhead_minor || 0)));
  const totalWipMinor = baseMinor + ohMinor;
  if (baseMinor <= 0 || totalWipMinor <= 0) {
    throw new ProjectDomainError(
      'INVALID_AMOUNT',
      'Project cost amount must be > 0.'
    );
  }

  const wipAcct = (opts.wip_account_code || '1345').trim() || '1345';
  const invAcct = (opts.inventory_account_code || '1300').trim() || '1300';
  const labCredit = (opts.labour_clearing_code || '2250').trim() || '2250';
  const apCredit = (opts.ap_account_code || '2010').trim() || '2010';
  const ohCredit = (opts.overhead_credit_code || '5238').trim() || '5238';

  const creditAcct =
    opts.entry_type === 'MATERIAL'
      ? invAcct
      : opts.entry_type === 'LABOUR'
        ? labCredit
        : opts.entry_type === 'SUBCONTRACT'
          ? apCredit
          : ohCredit;

  const lines: PostingJournalInput['lines'] = [
    {
      account_code: wipAcct,
      debit_minor: totalWipMinor,
      credit_minor: 0,
      line_memo: `${opts.entry_type}: ${opts.description}`.slice(0, 140),
      dimension_tag: `project:${opts.project_id}`,
    },
    {
      account_code: creditAcct,
      debit_minor: 0,
      credit_minor: baseMinor,
      line_memo: `Project ${opts.project_code} ${opts.entry_type.toLowerCase()}`,
      dimension_tag: `project:${opts.project_id}`,
    },
  ];

  if (ohMinor > 0) {
    lines.push({
      account_code: ohCredit,
      debit_minor: 0,
      credit_minor: ohMinor,
      line_memo: `Project ${opts.project_code} overhead burden`,
      dimension_tag: `project:${opts.project_id}`,
    });
  }

  const journalInput: PostingJournalInput = {
    id: makeJournalId('pcst'),
    business_id: opts.business_id,
    legal_entity_id: opts.legal_entity_id,
    branch_id: opts.branch_id,
    entry_date: opts.entry_date,
    source_type: 'PROJECT_COST',
    source_id: opts.project_id,
    memo: `Project ${opts.project_code}: ${opts.description}`.slice(0, 200),
    created_by: opts.created_by,
    lines,
  };

  return {
    journal_input: journalInput,
    journal_entry: assertBalancedProjectJournal(journalInput),
  };
}

export function buildProjectBillingJournalInput(opts: {
  business_id: string;
  legal_entity_id?: string;
  branch_id: string;
  project_id: string;
  project_code: string;
  entry_date: string;
  amount_minor: number;
  ar_account_code?: string;
  revenue_account_code?: string;
  memo: string;
  created_by: string;
}): { journal_input: PostingJournalInput; journal_entry: JournalEntryRecord } {
  const amountMinor = Math.trunc(Number(opts.amount_minor || 0));
  if (amountMinor <= 0) {
    throw new ProjectDomainError(
      'INVALID_AMOUNT',
      'Project billing amount must be > 0.'
    );
  }
  const arAcct = (opts.ar_account_code || '1100').trim() || '1100';
  const revAcct = (opts.revenue_account_code || '4020').trim() || '4020';

  const journalInput: PostingJournalInput = {
    id: makeJournalId('pbil'),
    business_id: opts.business_id,
    legal_entity_id: opts.legal_entity_id,
    branch_id: opts.branch_id,
    entry_date: opts.entry_date,
    source_type: 'PROJECT_BILLING',
    source_id: opts.project_id,
    memo: `Project ${opts.project_code}: ${opts.memo}`.slice(0, 200),
    created_by: opts.created_by,
    lines: [
      {
        account_code: arAcct,
        debit_minor: amountMinor,
        credit_minor: 0,
        line_memo: `Project receivable (${opts.project_code})`,
        dimension_tag: `project:${opts.project_id}`,
      },
      {
        account_code: revAcct,
        debit_minor: 0,
        credit_minor: amountMinor,
        line_memo: `Project revenue recognized (${opts.project_code})`,
        dimension_tag: `project:${opts.project_id}`,
      },
    ],
  };

  return {
    journal_input: journalInput,
    journal_entry: assertBalancedProjectJournal(journalInput),
  };
}

export function buildProjectWipCloseJournalInput(opts: {
  business_id: string;
  legal_entity_id?: string;
  branch_id: string;
  project_id: string;
  project_code: string;
  entry_date: string;
  amount_minor: number;
  cogs_account_code?: string;
  wip_account_code?: string;
  memo?: string;
  created_by: string;
}): { journal_input: PostingJournalInput; journal_entry: JournalEntryRecord } {
  const amountMinor = Math.trunc(Number(opts.amount_minor || 0));
  if (amountMinor <= 0) {
    throw new ProjectDomainError(
      'INVALID_AMOUNT',
      'WIP close amount must be > 0.'
    );
  }
  const cogsAcct = (opts.cogs_account_code || '5010').trim() || '5010';
  const wipAcct = (opts.wip_account_code || '1345').trim() || '1345';

  const journalInput: PostingJournalInput = {
    id: makeJournalId('pwip'),
    business_id: opts.business_id,
    legal_entity_id: opts.legal_entity_id,
    branch_id: opts.branch_id,
    entry_date: opts.entry_date,
    source_type: 'PROJECT_WIP_CLOSE',
    source_id: opts.project_id,
    memo: opts.memo || `Project ${opts.project_code}: Recognize WIP to Project COGS`,
    created_by: opts.created_by,
    lines: [
      {
        account_code: cogsAcct,
        debit_minor: amountMinor,
        credit_minor: 0,
        line_memo: `Project COGS (${opts.project_code})`,
        dimension_tag: `project:${opts.project_id}`,
      },
      {
        account_code: wipAcct,
        debit_minor: 0,
        credit_minor: amountMinor,
        line_memo: `Relieve project WIP (${opts.project_code})`,
        dimension_tag: `project:${opts.project_id}`,
      },
    ],
  };

  return {
    journal_input: journalInput,
    journal_entry: assertBalancedProjectJournal(journalInput),
  };
}

export function computeProjectProfitability(opts: {
  project: ProjectRecord;
  milestones?: readonly Pick<ProjectMilestoneRecord, 'status' | 'completion_pct_bps'>[];
  budget_alert_bps?: number;
}): ProjectProfitabilitySummary {
  const p = opts.project;
  const actualTotal =
    Math.trunc(Number(p.actual_material_minor || 0)) +
    Math.trunc(Number(p.actual_labour_minor || 0)) +
    Math.trunc(Number(p.actual_subcontract_minor || 0)) +
    Math.trunc(Number(p.actual_overhead_minor || 0));

  const budgetTotal =
    Math.trunc(Number(p.budget_total_cost_minor || 0)) > 0
      ? Math.trunc(Number(p.budget_total_cost_minor || 0))
      : Math.trunc(Number(p.budget_material_minor || 0)) +
        Math.trunc(Number(p.budget_labour_minor || 0)) +
        Math.trunc(Number(p.budget_subcontract_minor || 0)) +
        Math.trunc(Number(p.budget_overhead_minor || 0));

  const billed = Math.trunc(Number(p.billed_revenue_minor || 0));
  const contract = Math.trunc(Number(p.contract_revenue_minor || 0));
  const budgetVariance = budgetTotal - actualTotal;
  const burnBps = budgetTotal > 0 ? Math.round((actualTotal * 10_000) / budgetTotal) : 0;
  const alertThresholdBps = Math.max(0, Math.trunc(Number(opts.budget_alert_bps ?? 9000)));
  const grossProfitBilled = billed - actualTotal;
  const grossMarginBilledBps =
    billed > 0 ? Math.round((grossProfitBilled * 10_000) / billed) : 0;

  const milestones = opts.milestones || [];
  const completedOrBilled = milestones.filter(
    (m) => m.status === 'COMPLETED' || m.status === 'BILLED'
  ).length;
  const avgCompletion =
    milestones.length > 0
      ? Math.round(
          milestones.reduce((s, m) => s + Math.trunc(Number(m.completion_pct_bps || 0)), 0) /
            milestones.length
        )
      : 0;

  return {
    project_id: p.id,
    project_code: p.project_code,
    name: p.name,
    status: p.status,
    billing_type: p.billing_type,
    contract_revenue_minor: contract,
    billed_revenue_minor: billed,
    unbilled_revenue_minor: Math.max(0, contract - billed),
    budget_material_minor: Math.trunc(Number(p.budget_material_minor || 0)),
    budget_labour_minor: Math.trunc(Number(p.budget_labour_minor || 0)),
    budget_subcontract_minor: Math.trunc(Number(p.budget_subcontract_minor || 0)),
    budget_overhead_minor: Math.trunc(Number(p.budget_overhead_minor || 0)),
    budget_total_cost_minor: budgetTotal,
    actual_material_minor: Math.trunc(Number(p.actual_material_minor || 0)),
    actual_labour_minor: Math.trunc(Number(p.actual_labour_minor || 0)),
    actual_subcontract_minor: Math.trunc(Number(p.actual_subcontract_minor || 0)),
    actual_overhead_minor: Math.trunc(Number(p.actual_overhead_minor || 0)),
    actual_total_cost_minor: actualTotal,
    actual_wip_minor: Math.trunc(Number(p.actual_wip_minor || 0)),
    actual_cogs_minor: Math.trunc(Number(p.actual_cogs_minor || 0)),
    budget_variance_minor: budgetVariance,
    budget_burn_bps: burnBps,
    budget_alert_triggered: budgetTotal > 0 && burnBps >= alertThresholdBps,
    gross_profit_billed_minor: grossProfitBilled,
    gross_margin_billed_bps: grossMarginBilledBps,
    projected_margin_contract_minor: contract - Math.max(budgetTotal, actualTotal),
    milestones_total: milestones.length,
    milestones_completed_or_billed: completedOrBilled,
    milestones_completion_avg_bps: avgCompletion,
  };
}
