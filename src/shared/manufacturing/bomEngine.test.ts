import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildProductionCompletionJournalPlan,
  buildProductionIssueJournalInput,
  buildProductionLabourJournalInput,
  computeProductionVariances,
  explodeBomRequirements,
} from './bomEngine.ts';

test('explodeBomRequirements scales quantities with scrap and builds Raw->WIP->FG + variance journals', () => {
  const explosion = explodeBomRequirements({
    bom: {
      output_qty: 2,
      std_labour_cost_minor: 40_000,
      std_overhead_cost_minor: 10_000,
    },
    components: [
      {
        material_sku_id: 'raw_flour',
        material_sku_code: 'FLOUR',
        material_sku_name: 'Wheat Flour 2kg',
        unit: 'bag',
        qty_per_batch_milli: 2000,
        scrap_bps: 1000, // +10%
        std_unit_cost_minor: 15_000,
      },
    ],
    planned_qty: 4, // 2x batch
  });

  // 2x batch * 2 bags = 4 base + 0.4 scrap = 4.4 bags * 15000 = 66000
  assert.equal(explosion.batch_multiplier, 2);
  assert.equal(explosion.lines[0].required_qty, 4.4);
  assert.equal(explosion.std_material_minor, 66_000);
  assert.equal(explosion.std_labour_minor, 80_000);
  assert.equal(explosion.std_overhead_minor, 20_000);

  const iss = buildProductionIssueJournalInput({
    business_id: 'biz_1',
    branch_id: 'main',
    production_order_id: 'pro_1',
    order_no: 'PRO-1',
    entry_date: '2026-12-08',
    material_cost_minor: 70_000,
    created_by: 'u1',
  });
  assert.equal(iss.journal_entry.total_debit_kes, 700);
  assert.equal(iss.journal_entry.total_credit_kes, 700);

  const lab = buildProductionLabourJournalInput({
    business_id: 'biz_1',
    branch_id: 'main',
    production_order_id: 'pro_1',
    order_no: 'PRO-1',
    entry_date: '2026-12-08',
    labour_cost_minor: 85_000,
    overhead_cost_minor: 20_000,
    created_by: 'u1',
  });
  assert.equal(lab.journal_entry.total_debit_kes, 1050);

  const vars = computeProductionVariances({
    planned_qty: 4,
    produced_qty: 4,
    materials: [
      {
        required_qty: 4.4,
        issued_qty: 4.4,
        std_unit_cost_minor: 15_000,
        actual_unit_cost_minor: 15_909,
        actual_total_minor: 70_000,
      },
    ],
    labour_logs: [],
    std_material_minor: 66_000,
    std_labour_minor: 80_000,
    std_overhead_minor: 20_000,
    actual_material_minor: 70_000,
    actual_labour_minor: 85_000,
    actual_overhead_minor: 20_000,
  });
  assert.equal(vars.material_price_var_minor, 4_000);
  assert.equal(vars.labour_efficiency_var_minor, 5_000);
  assert.equal(vars.total_variance_minor, 9_000);

  const comp = buildProductionCompletionJournalPlan({
    business_id: 'biz_1',
    branch_id: 'main',
    production_order_id: 'pro_1',
    order_no: 'PRO-1',
    entry_date: '2026-12-08',
    produced_qty: 4,
    wip_balance_minor: 175_000,
    standard_absorbed_minor: 166_000,
    post_variance: true,
    created_by: 'u1',
  });
  assert.equal(comp.finished_goods_value_minor, 166_000);
  assert.equal(comp.variance_minor, 9_000);
  assert.equal(comp.completion_journal.journal_entry.total_debit_kes, 1660);
  assert.ok(comp.variance_journal);
  assert.equal(comp.variance_journal!.journal_entry.total_debit_kes, 90);
});
