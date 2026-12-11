import assert from 'node:assert/strict';
import test from 'node:test';
import {
  AgrovetDomainError,
  buildAgrovetBatchIntakeJournal,
  buildAgrovetBatchSaleJournal,
  buildAgrovetBatchWriteoffJournal,
  buildAgrovetCreditRepaymentJournal,
  buildAgrovetRecallReturnJournal,
  computeBatchSaleCheckAndTotals,
  computeSeasonalDemandView,
  evaluateBatchStatus,
  evaluateSeasonalCredits,
  resolveEffectiveAgrovetPolicy,
} from './engine.ts';
import type {
  AgrovetBatchRecord,
  AgrovetFarmerRecord,
  AgrovetPlantingPlanRecord,
  AgrovetPolicyRuleRecord,
  AgrovetProductRecord,
  AgrovetSaleRecord,
  AgrovetSeasonalCreditRecord,
} from './types.ts';

function sumJournal(lines: readonly { debit_minor?: number; credit_minor?: number }[]) {
  const debit = lines.reduce((acc, l) => acc + Number(l.debit_minor || 0), 0);
  const credit = lines.reduce((acc, l) => acc + Number(l.credit_minor || 0), 0);
  return { debit, credit };
}

function makeProduct(overrides: Partial<AgrovetProductRecord> = {}): AgrovetProductRecord {
  return {
    id: 'prod_1',
    business_id: 'biz_1',
    branch_id: 'main',
    product_code: 'AGP-001',
    product_name: 'Hybrid Maize Seed 2kg',
    category: 'SEED',
    unit_name: '2kg bag',
    pack_size_label: '2kg',
    manufacturer_or_brand: 'SeedCo',
    registration_body: '',
    registration_no: '',
    legality_status: 'UNVERIFIED',
    verification_status: 'NEEDS_VERIFICATION',
    restricted_flag: 0,
    permit_required: 0,
    restriction_note: null,
    storage_condition: 'COOL_DRY_15_25C',
    storage_instructions: null,
    seed_crop: 'Maize',
    seed_variety: 'H614',
    seed_maturity_days: 150,
    seed_altitude_zone: 'HIGHLAND',
    seed_germination_pct: 92,
    seed_rate_kg_per_acre_x100: 1000,
    npk_ratio: null,
    fertiliser_form: null,
    bag_weight_kg_x100: 200,
    application_stage: null,
    active_ingredient: null,
    target_species_or_crop: 'Maize',
    withdrawal_phi_note: null,
    preferred_season: 'LONG_RAINS_MAM',
    default_cost_minor: 50000,
    default_price_minor: 68000,
    apply_vat: 0,
    reorder_level_qty: 10,
    active: 1,
    idempotency_key: 'ik_p1',
    created_by: 'u1',
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    ...overrides,
  };
}

function makeBatch(overrides: Partial<AgrovetBatchRecord> = {}): AgrovetBatchRecord {
  return {
    id: 'bat_1',
    business_id: 'biz_1',
    branch_id: 'main',
    product_id: 'prod_1',
    batch_no: 'MZ-B01',
    lot_no: 'LOT-01',
    supplier_name: 'Depot',
    received_date: '2026-02-01',
    manufacture_date: '2026-01-01',
    expiry_date: '2026-12-31',
    storage_condition: 'COOL_DRY_15_25C',
    storage_location: 'Rack A1',
    initial_qty: 50,
    remaining_qty: 50,
    unit_cost_minor: 50000,
    unit_price_minor: 68000,
    total_cost_minor: 2500000,
    payment_method: 'mpesa',
    status: 'ACTIVE',
    recall_id: null,
    intake_journal_id: null,
    notes: null,
    idempotency_key: 'ik_b1',
    created_by: 'u1',
    created_at: '2026-02-01T00:00:00Z',
    updated_at: '2026-02-01T00:00:00Z',
    ...overrides,
  };
}

function makeFarmer(overrides: Partial<AgrovetFarmerRecord> = {}): AgrovetFarmerRecord {
  return {
    id: 'frm_1',
    business_id: 'biz_1',
    branch_id: 'main',
    farmer_no: 'FRM-001',
    full_name: 'Mary Wanjiku',
    phone: '0712345678',
    national_id_or_ref: '28112233',
    ward_location: 'Gilgil',
    farm_size_acres_x100: 400,
    primary_crops: 'Maize',
    preferred_season: 'LONG_RAINS_MAM',
    expected_harvest_date: '2026-08-15',
    credit_limit_minor: 5_000_000,
    outstanding_credit_minor: 0,
    status: 'ACTIVE',
    notes: null,
    idempotency_key: 'ik_f1',
    created_by: 'u1',
    created_at: '2026-02-01T00:00:00Z',
    updated_at: '2026-02-01T00:00:00Z',
    ...overrides,
  };
}

test('resolveEffectiveAgrovetPolicy enforces effective dates and defaults NEEDS_VERIFICATION', () => {
  const rules: AgrovetPolicyRuleRecord[] = [
    {
      id: 'r1',
      business_id: 'biz_1',
      branch_id: 'main',
      rule_key: 'AGROVET_NEAR_EXPIRY_ALERT_DAYS',
      value_int: 60,
      text_value: null,
      effective_from: '2026-01-01',
      effective_to: null,
      verification_status: 'VERIFIED',
      active: 1,
      notes: null,
      updated_by: 'u1',
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    },
    {
      id: 'r2',
      business_id: 'biz_1',
      branch_id: 'eldoret',
      rule_key: 'AGROVET_NEAR_EXPIRY_ALERT_DAYS',
      value_int: 30,
      text_value: null,
      effective_from: '2026-03-01',
      effective_to: null,
      verification_status: 'NEEDS_VERIFICATION',
      active: 1,
      notes: null,
      updated_by: 'u1',
      created_at: '2026-03-01T00:00:00Z',
      updated_at: '2026-03-01T00:00:00Z',
    },
  ];

  const mainPolicy = resolveEffectiveAgrovetPolicy(rules, 'biz_1', 'main', '2026-04-01');
  assert.equal(mainPolicy.agrovet_near_expiry_alert_days, 60);
  assert.equal(mainPolicy.rule_statuses.AGROVET_NEAR_EXPIRY_ALERT_DAYS, 'VERIFIED');
  assert.equal(mainPolicy.has_unverified_rules, true);

  const eldPolicy = resolveEffectiveAgrovetPolicy(rules, 'biz_1', 'eldoret', '2026-04-01');
  assert.equal(eldPolicy.agrovet_near_expiry_alert_days, 30);
  assert.equal(eldPolicy.rule_statuses.AGROVET_NEAR_EXPIRY_ALERT_DAYS, 'NEEDS_VERIFICATION');
});

test('evaluateBatchStatus detects EXPIRED, NEAR_EXPIRY, EXHAUSTED and preserves RECALLED/QUARANTINED', () => {
  assert.equal(
    evaluateBatchStatus({
      expiry_date: '2026-12-31',
      remaining_qty: 10,
      current_status: 'RECALLED',
      near_expiry_alert_days: 45,
      as_of_date: '2026-03-01',
    }),
    'RECALLED'
  );
  assert.equal(
    evaluateBatchStatus({
      expiry_date: '2026-02-28',
      remaining_qty: 10,
      current_status: 'ACTIVE',
      near_expiry_alert_days: 45,
      as_of_date: '2026-03-01',
    }),
    'EXPIRED'
  );
  assert.equal(
    evaluateBatchStatus({
      expiry_date: '2026-03-20',
      remaining_qty: 10,
      current_status: 'ACTIVE',
      near_expiry_alert_days: 45,
      as_of_date: '2026-03-01',
    }),
    'NEAR_EXPIRY'
  );
  assert.equal(
    evaluateBatchStatus({
      expiry_date: '2026-12-31',
      remaining_qty: 0,
      current_status: 'ACTIVE',
      near_expiry_alert_days: 45,
      as_of_date: '2026-03-01',
    }),
    'EXHAUSTED'
  );
});

test('computeBatchSaleCheckAndTotals blocks recalled/expired batches, enforces restricted permit notes, and computes seasonal harvest credit', () => {
  const policy = resolveEffectiveAgrovetPolicy([], 'biz_1', 'main', '2026-03-01');
  const product = makeProduct();
  const farmer = makeFarmer();

  // Recalled batch blocked
  assert.throws(
    () =>
      computeBatchSaleCheckAndTotals({
        product,
        batch: makeBatch({ status: 'RECALLED', recall_id: 'rec_1' }),
        qty: 2,
        payment_method: 'mpesa',
        farmer: null,
        customer_name: 'John',
        sale_date: '2026-03-01',
        policy,
      }),
    (err: unknown) => err instanceof AgrovetDomainError && err.code === 'BATCH_RECALLED'
  );

  // Expired batch blocked
  assert.throws(
    () =>
      computeBatchSaleCheckAndTotals({
        product,
        batch: makeBatch({ expiry_date: '2026-02-01' }),
        qty: 2,
        payment_method: 'cash',
        farmer: null,
        customer_name: 'John',
        sale_date: '2026-03-01',
        policy,
      }),
    (err: unknown) => err instanceof AgrovetDomainError && err.code === 'BATCH_EXPIRED'
  );

  // Restricted product requires permit/ID note
  const restrictedProd = makeProduct({ restricted_flag: 1, permit_required: 1 });
  assert.throws(
    () =>
      computeBatchSaleCheckAndTotals({
        product: restrictedProd,
        batch: makeBatch(),
        qty: 1,
        payment_method: 'mpesa',
        farmer: null,
        customer_name: 'Walk-in',
        sale_date: '2026-03-01',
        policy,
      }),
    (err: unknown) =>
      err instanceof AgrovetDomainError && err.code === 'RESTRICTED_PERMIT_NOTE_REQUIRED'
  );

  // Seasonal credit tied to expected_harvest_date + 14 day grace window
  const sale = computeBatchSaleCheckAndTotals({
    product: restrictedProd,
    batch: makeBatch(),
    qty: 5,
    payment_method: 'seasonal_credit',
    farmer,
    customer_name: farmer.full_name,
    permit_ref_note: 'Permit-882',
    sale_date: '2026-03-01',
    policy,
  });
  assert.equal(sale.total_minor, 340000);
  assert.equal(sale.cogs_minor, 250000);
  assert.equal(sale.expected_harvest_date, '2026-08-15');
  assert.equal(sale.due_date, '2026-08-29');
  assert.equal(sale.new_remaining_qty, 45);
});

test('evaluateSeasonalCredits transitions HARVEST_DUE and OVERDUE accurately', () => {
  const credits: AgrovetSeasonalCreditRecord[] = [
    {
      id: 'c1',
      business_id: 'biz_1',
      branch_id: 'main',
      credit_no: 'AGC-1',
      farmer_id: 'frm_1',
      sale_id: 's1',
      season_code: 'LONG_RAINS_MAM',
      crop_name: 'Maize',
      issue_date: '2026-03-01',
      expected_harvest_date: '2026-08-15',
      due_date: '2026-08-29',
      principal_minor: 340000,
      paid_minor: 0,
      balance_minor: 340000,
      status: 'ACTIVE',
      last_payment_date: null,
      journal_id: null,
      notes: null,
      idempotency_key: 'ik1',
      created_by: 'u1',
      created_at: '2026-03-01T00:00:00Z',
      updated_at: '2026-03-01T00:00:00Z',
    },
  ];

  const dueSoon = evaluateSeasonalCredits(credits, '2026-08-10');
  assert.equal(dueSoon[0].status, 'HARVEST_DUE');

  const overdue = evaluateSeasonalCredits(credits, '2026-09-05');
  assert.equal(overdue[0].status, 'OVERDUE');
  assert.equal(overdue[0].days_past_due, 7);
});

test('computeSeasonalDemandView computes farmer acreage demand, plan demand, buffer, and shortfall', () => {
  const policy = resolveEffectiveAgrovetPolicy([], 'biz_1', 'main', '2026-03-01');
  const product = makeProduct({
    seed_rate_kg_per_acre_x100: 1000, // 10 kg/acre
    bag_weight_kg_x100: 200, // 2 kg bag -> 5 bags/acre
    default_cost_minor: 50000,
  });
  const farmers = [makeFarmer({ farm_size_acres_x100: 600 })]; // 6 acres -> 30 bags
  const batches = [makeBatch({ remaining_qty: 10, status: 'ACTIVE' })];
  const plans: AgrovetPlantingPlanRecord[] = [];
  const sales: AgrovetSaleRecord[] = [];

  const rows = computeSeasonalDemandView({
    products: [product],
    batches,
    farmers,
    sales,
    planting_plans: plans,
    policy,
  });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].farmer_acreage_demand_qty, 30);
  // 30 * 1.15 safety buffer = 35
  assert.equal(rows[0].buffered_required_qty, 35);
  assert.equal(rows[0].restock_shortfall_qty, 25);
  assert.equal(rows[0].estimated_restock_cost_minor, 25 * 50000);
});

test('all agrovet journal builders produce balanced minor-unit debits and credits', () => {
  const j1 = buildAgrovetBatchIntakeJournal({
    journal_id: 'j1',
    business_id: 'biz_1',
    branch_id: 'main',
    entry_date: '2026-03-01',
    batch_id: 'b1',
    batch_no: 'MZ-B01',
    product_name: 'Maize Seed',
    total_cost_minor: 2_500_000,
    payment_method: 'mpesa',
    created_by: 'u1',
  });
  assert.ok(j1);
  assert.deepEqual(sumJournal(j1.lines), { debit: 2_500_000, credit: 2_500_000 });

  const j2 = buildAgrovetBatchSaleJournal({
    journal_id: 'j2',
    business_id: 'biz_1',
    branch_id: 'main',
    entry_date: '2026-03-02',
    sale_id: 's1',
    sale_no: 'AGS-1',
    batch_id: 'b1',
    batch_no: 'MZ-B01',
    customer_name: 'Mary',
    subtotal_minor: 300_000,
    tax_minor: 48_000,
    total_minor: 348_000,
    cogs_minor: 200_000,
    payment_method: 'seasonal_credit',
    created_by: 'u1',
  });
  assert.ok(j2);
  assert.deepEqual(sumJournal(j2.lines), { debit: 548_000, credit: 548_000 });

  const j3 = buildAgrovetBatchWriteoffJournal({
    journal_id: 'j3',
    business_id: 'biz_1',
    branch_id: 'main',
    entry_date: '2026-03-03',
    writeoff_id: 'w1',
    writeoff_no: 'AGW-1',
    batch_id: 'b1',
    batch_no: 'MZ-B01',
    reason_code: 'EXPIRED',
    loss_value_minor: 150_000,
    created_by: 'u1',
  });
  assert.ok(j3);
  assert.deepEqual(sumJournal(j3.lines), { debit: 150_000, credit: 150_000 });

  const j4 = buildAgrovetRecallReturnJournal({
    journal_id: 'j4',
    business_id: 'biz_1',
    branch_id: 'main',
    entry_date: '2026-03-04',
    notification_id: 'n1',
    recall_no: 'AGR-1',
    batch_id: 'b1',
    batch_no: 'MZ-B01',
    customer_name: 'Mary',
    refund_net_minor: 68_000,
    refund_tax_minor: 0,
    refund_total_minor: 68_000,
    refund_method: 'mpesa',
    created_by: 'u1',
  });
  assert.ok(j4);
  assert.deepEqual(sumJournal(j4.lines), { debit: 68_000, credit: 68_000 });

  const j5 = buildAgrovetCreditRepaymentJournal({
    journal_id: 'j5',
    business_id: 'biz_1',
    branch_id: 'main',
    entry_date: '2026-08-18',
    payment_id: 'p1',
    receipt_no: 'AGRCP-1',
    credit_no: 'AGC-1',
    farmer_name: 'Mary',
    amount_minor: 348_000,
    payment_method: 'mpesa',
    created_by: 'u1',
  });
  assert.ok(j5);
  assert.deepEqual(sumJournal(j5.lines), { debit: 348_000, credit: 348_000 });
});
