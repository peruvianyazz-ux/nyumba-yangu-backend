import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildPlanPurchaseLedgerPosting,
  computeLineTotalMinor,
  computeNextScheduleDate,
  computeProjectPlanRollup,
  computeTransportWithContingencyMinor,
  kesToMinorInt,
  mapPlanTypeToLedgerCategory,
  PROJECT_PLAN_TYPES,
  resolveEffectivePlannerPolicy,
} from './engine.ts';
import type {
  HouseholdProjectPlan,
  HouseholdProjectPlanItem,
  ProjectPlanEffectiveRule,
} from './types.ts';

test('supports all 8 household project types with valid expense ledger category defaults', () => {
  assert.equal(PROJECT_PLAN_TYPES.length, 8);
  assert.equal(mapPlanTypeToLedgerCategory('groceries'), 'Groceries & Pantry');
  assert.equal(mapPlanTypeToLedgerCategory('monthly_provisioning'), 'Groceries & Pantry');
  assert.equal(mapPlanTypeToLedgerCategory('school_shopping'), 'Education & Books');
  assert.equal(mapPlanTypeToLedgerCategory('furniture'), 'Cleaning & Home');
  assert.equal(mapPlanTypeToLedgerCategory('building_projects'), 'Rent & Housing');
  assert.equal(mapPlanTypeToLedgerCategory('events'), 'Dining & Takeaways');
  assert.equal(mapPlanTypeToLedgerCategory('travel'), 'Transport & Fuel');
  assert.equal(mapPlanTypeToLedgerCategory('home_improvement'), 'Cleaning & Home');
});

test('computes integer minor-unit rollups, budget health, and completion tracking', () => {
  const plan: HouseholdProjectPlan = {
    id: 'p1',
    household_id: 'hh_1',
    owner_uid: 'u1',
    title: 'Term 2 School Kit',
    plan_type: 'school_shopping',
    status: 'ACTIVE',
    budget_limit_minor: kesToMinorInt(10_000),
    transport_est_minor: kesToMinorInt(500),
    transport_actual_minor: kesToMinorInt(400),
    estimated_items_minor: 0,
    actual_items_minor: 0,
    estimated_total_minor: 0,
    actual_total_minor: 0,
    item_count: 0,
    purchased_count: 0,
    completion_bps: 0,
    budget_category: 'Education & Books',
    budget_period_ym: '2026-05',
    auto_reconcile_budget: 1,
    recurrence_cadence: 'TERMLY',
    round_trip: 1,
    created_at: '2026-05-01T00:00:00Z',
    updated_at: '2026-05-01T00:00:00Z',
  };

  const items: HouseholdProjectPlanItem[] = [
    {
      id: 'i1',
      household_id: 'hh_1',
      plan_id: 'p1',
      product_name: 'Uniform Set',
      quantity: 2,
      unit: 'set',
      est_unit_price_minor: kesToMinorInt(2500),
      actual_unit_price_minor: kesToMinorInt(2400),
      est_line_total_minor: kesToMinorInt(5000),
      actual_line_total_minor: kesToMinorInt(4800),
      purchase_status: 'purchased',
      sort_order: 0,
      created_at: '2026-05-01T00:00:00Z',
      updated_at: '2026-05-01T00:00:00Z',
    },
    {
      id: 'i2',
      household_id: 'hh_1',
      plan_id: 'p1',
      product_name: 'Textbooks Bundle',
      quantity: 1,
      unit: 'bundle',
      est_unit_price_minor: kesToMinorInt(3500),
      actual_unit_price_minor: kesToMinorInt(3400),
      est_line_total_minor: kesToMinorInt(3500),
      actual_line_total_minor: kesToMinorInt(3400),
      purchase_status: 'purchased',
      sort_order: 1,
      created_at: '2026-05-01T00:00:00Z',
      updated_at: '2026-05-01T00:00:00Z',
    },
    {
      id: 'i3',
      household_id: 'hh_1',
      plan_id: 'p1',
      product_name: 'Optional Raincoat',
      quantity: 1,
      unit: 'pc',
      est_unit_price_minor: kesToMinorInt(1200),
      actual_unit_price_minor: null,
      est_line_total_minor: kesToMinorInt(1200),
      actual_line_total_minor: 0,
      purchase_status: 'skipped',
      sort_order: 2,
      created_at: '2026-05-01T00:00:00Z',
      updated_at: '2026-05-01T00:00:00Z',
    },
  ];

  const rollup = computeProjectPlanRollup({ plan, items });
  assert.equal(rollup.active_item_count, 2);
  assert.equal(rollup.skipped_item_count, 1);
  assert.equal(rollup.purchased_count, 2);
  assert.equal(rollup.completion_bps, 10000);
  assert.equal(rollup.suggested_status, 'COMPLETED');
  assert.equal(rollup.estimated_items_minor, kesToMinorInt(8500));
  assert.equal(rollup.estimated_total_minor, kesToMinorInt(9000));
  assert.equal(rollup.actual_items_minor, kesToMinorInt(8200));
  assert.equal(rollup.actual_total_minor, kesToMinorInt(8600));
  assert.equal(rollup.remaining_budget_minor, kesToMinorInt(1400));
  assert.equal(rollup.budget_utilization_bps, 8600);
  assert.equal(rollup.budget_health, 'WATCH');
});

test('computes line totals, transport contingency, recurring dates, and effective policy precedence', () => {
  assert.equal(computeLineTotalMinor(2.5, 10000), 25000);
  assert.equal(computeTransportWithContingencyMinor(10000, 1000), 11000);

  assert.equal(computeNextScheduleDate('2026-05-01', 'WEEKLY'), '2026-05-08');
  assert.equal(computeNextScheduleDate('2026-05-01', 'MONTHLY'), '2026-06-01');
  assert.equal(computeNextScheduleDate('2026-01-01', 'TERMLY', 90), '2026-04-01');
  assert.equal(computeNextScheduleDate('2026-01-01', 'NONE'), null);

  const rules: ProjectPlanEffectiveRule[] = [
    {
      id: 'def_1',
      household_id: '__default__',
      rule_key: 'BUDGET_WATCH_THRESHOLD_BPS',
      value_int: 8000,
      unit: 'bps',
      effective_from: '2025-01-01',
      effective_to: null,
      verification_status: 'NEEDS_VERIFICATION',
      created_at: '2025-01-01T00:00:00Z',
      updated_at: '2025-01-01T00:00:00Z',
    },
    {
      id: 'hh_1',
      household_id: 'hh_custom',
      rule_key: 'BUDGET_WATCH_THRESHOLD_BPS',
      value_int: 7500,
      unit: 'bps',
      effective_from: '2026-01-01',
      effective_to: null,
      verification_status: 'VERIFIED',
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    },
  ];
  const policy = resolveEffectivePlannerPolicy(rules, '2026-05-01');
  assert.equal(policy.budget_watch_threshold_bps, 7500);
  assert.equal(policy.has_unverified_rules, true);
});

test('builds balanced GL journal entry via erpAccounting for plan purchases', () => {
  const res = buildPlanPurchaseLedgerPosting({
    journalId: 'j_plan_1',
    coaBusinessId: 'pf_hh_1',
    txId: 'tx_1',
    txDate: '2026-05-10',
    amountMinor: kesToMinorInt(4500),
    wallet: {
      id: 'w_mpesa',
      name: 'M-Pesa Wallet',
      coa_account_code: '1020',
      wallet_type: 'mpesa',
    },
    category: 'Rent & Housing',
    merchantOrVendor: 'Hardware Yard',
    actorUid: 'u1',
  });
  assert.equal(res.balancedEntry.total_debit_kes, 4500);
  assert.equal(res.balancedEntry.total_credit_kes, 4500);
  assert.equal(res.journalInput.lines[0].debit_minor, kesToMinorInt(4500));
  assert.equal(res.journalInput.lines[1].credit_minor, kesToMinorInt(4500));
  assert.equal(res.balancedEntry.lines?.[0]?.account_code, '5230');
  assert.equal(res.balancedEntry.lines?.[1]?.account_code, '1020');
});
