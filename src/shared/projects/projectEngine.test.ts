import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildProjectBillingJournalInput,
  buildProjectCostJournalInput,
  buildProjectWipCloseJournalInput,
  computeProjectProfitability,
} from './projectEngine.ts';

test('project engine computes profitability and balanced WIP, billing, and COGS journals', () => {
  const costJ = buildProjectCostJournalInput({
    business_id: 'biz_1',
    branch_id: 'main',
    project_id: 'prj_1',
    project_code: 'PRJ-01',
    entry_type: 'LABOUR',
    entry_date: '2026-12-08',
    amount_minor: 200_000,
    overhead_minor: 20_000,
    description: 'Site technician hours',
    created_by: 'u1',
  });
  assert.equal(costJ.journal_entry.total_debit_kes, 2200);
  assert.equal(costJ.journal_entry.total_credit_kes, 2200);

  const billJ = buildProjectBillingJournalInput({
    business_id: 'biz_1',
    branch_id: 'main',
    project_id: 'prj_1',
    project_code: 'PRJ-01',
    entry_date: '2026-12-08',
    amount_minor: 500_000,
    memo: 'Phase 1 handover',
    created_by: 'u1',
  });
  assert.equal(billJ.journal_entry.total_debit_kes, 5000);

  const wipClose = buildProjectWipCloseJournalInput({
    business_id: 'biz_1',
    branch_id: 'main',
    project_id: 'prj_1',
    project_code: 'PRJ-01',
    entry_date: '2026-12-08',
    amount_minor: 220_000,
    created_by: 'u1',
  });
  assert.equal(wipClose.journal_entry.total_debit_kes, 2200);

  const prof = computeProjectProfitability({
    project: {
      id: 'prj_1',
      business_id: 'biz_1',
      legal_entity_id: 'ent_1',
      branch_id: 'main',
      project_code: 'PRJ-01',
      name: 'Solar Mini-Grid',
      billing_type: 'MILESTONE',
      status: 'ACTIVE',
      start_date: '2026-12-01',
      contract_revenue_minor: 1_000_000,
      budget_material_minor: 300_000,
      budget_labour_minor: 200_000,
      budget_subcontract_minor: 0,
      budget_overhead_minor: 0,
      budget_total_cost_minor: 500_000,
      actual_material_minor: 250_000,
      actual_labour_minor: 200_000,
      actual_subcontract_minor: 0,
      actual_overhead_minor: 20_000,
      actual_wip_minor: 250_000,
      actual_cogs_minor: 220_000,
      billed_revenue_minor: 500_000,
      wip_account_code: '1345',
      cogs_account_code: '5010',
      revenue_account_code: '4020',
      created_by: 'u1',
      idempotency_key: 'ik1',
      created_at: '2026-12-01T00:00:00Z',
      updated_at: '2026-12-08T00:00:00Z',
    },
    milestones: [
      { status: 'BILLED', completion_pct_bps: 10_000 },
      { status: 'PENDING', completion_pct_bps: 0 },
    ],
    budget_alert_bps: 9000,
  });

  assert.equal(prof.actual_total_cost_minor, 470_000);
  assert.equal(prof.budget_burn_bps, 9400);
  assert.equal(prof.budget_alert_triggered, true);
  assert.equal(prof.gross_profit_billed_minor, 30_000);
  assert.equal(prof.unbilled_revenue_minor, 500_000);
});
