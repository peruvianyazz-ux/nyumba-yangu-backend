import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildRentalDepositHoldJournalInput,
  buildRentalMaintenanceJournalInput,
  buildRentalReturnSettlementJournalInput,
  computeEquipmentRentalReports,
  computeLateReturnFeeMinor,
  computeRentalChargeMinor,
  evaluateMaintenanceAlert,
  findAvailabilityConflicts,
  resolveEffectiveRentalPolicy,
} from './engine.ts';
import type {
  RentalContractRecord,
  RentalEquipmentRecord,
  RentalMaintenanceLogRecord,
  RentalPolicyRuleRecord,
} from './types.ts';
import type { TaxRateRuleRow } from '../migration/normalizeVendorState.ts';

const SAMPLE_TAX_RULES: TaxRateRuleRow[] = [
  {
    id: 'tax_b',
    tax_ty_cd: 'B',
    rate_bps: 1600,
    effective_from: '2024-01-01',
    effective_to: null,
    verification_status: 'VERIFIED',
  },
];

const SAMPLE_EQUIPMENT: RentalEquipmentRecord = {
  id: 'req_1',
  business_id: 'biz_1',
  branch_id: 'main',
  equipment_code: 'EQ-001',
  serial_no: 'BOSCH-GHB-9910',
  name: 'Bosch Rotary Hammer Drill 1500W',
  category: 'Power Tools',
  brand_model: 'GBH 8-45 DV',
  hourly_rate_minor: 400_00,
  daily_rate_minor: 2_000_00,
  weekly_rate_minor: 10_000_00,
  deposit_minor: 5_000_00,
  tax_ty_cd: 'B',
  meter_unit: 'HOURS',
  current_meter_reading: 85,
  maintenance_interval_meter: 100,
  next_maintenance_meter: 100,
  maintenance_interval_days: 90,
  next_maintenance_date: '2026-12-20',
  purchase_cost_minor: 85_000_00,
  fixed_asset_id: 'fa_1',
  sku_id: null,
  status: 'AVAILABLE',
  condition_grade: 'GOOD',
  notes: null,
  created_by: 'usr_1',
  created_at: '2026-12-01T08:00:00.000Z',
  updated_at: '2026-12-01T08:00:00.000Z',
};

test('resolves effective-dated policy rules prioritizing branch over main', () => {
  const rules: RentalPolicyRuleRecord[] = [
    {
      id: 'r1',
      business_id: 'biz_1',
      branch_id: 'main',
      rule_key: 'DEFAULT_DEPOSIT_PCT_BPS',
      value_int: 5000,
      text_value: null,
      effective_from: '2024-01-01',
      effective_to: null,
      verification_status: 'NEEDS_VERIFICATION',
      active: 1,
      created_at: '2024-01-01',
      updated_at: '2024-01-01',
    },
    {
      id: 'r2',
      business_id: 'biz_1',
      branch_id: 'westlands',
      rule_key: 'DEFAULT_DEPOSIT_PCT_BPS',
      value_int: 7500,
      text_value: null,
      effective_from: '2026-06-01',
      effective_to: null,
      verification_status: 'VERIFIED',
      active: 1,
      created_at: '2026-06-01',
      updated_at: '2026-06-01',
    },
  ];
  const resolvedWestlands = resolveEffectiveRentalPolicy(rules, {
    branch_id: 'westlands',
    rule_key: 'DEFAULT_DEPOSIT_PCT_BPS',
    as_of_date: '2026-12-10',
  });
  assert.equal(resolvedWestlands?.value_int, 7500);
  const resolvedMain = resolveEffectiveRentalPolicy(rules, {
    branch_id: 'main',
    rule_key: 'DEFAULT_DEPOSIT_PCT_BPS',
    as_of_date: '2026-12-10',
  });
  assert.equal(resolvedMain?.value_int, 5000);
});

test('computes rental charges and late return fees in integer minor units', () => {
  const charge = computeRentalChargeMinor({
    unit_rate_minor: 2_000_00,
    rate_qty: 3,
    tax_ty_cd: 'B',
    tax_inclusive: true,
    tax_rules: SAMPLE_TAX_RULES,
    as_of_date: '2026-12-10',
  });
  assert.equal(charge.total_minor, 6_000_00);
  assert.equal(charge.subtotal_minor + charge.tax_minor, 6_000_00);

  const late = computeLateReturnFeeMinor({
    due_return_at: '2026-12-10T10:00:00.000Z',
    actual_return_at: '2026-12-11T15:00:00.000Z',
    daily_rate_minor: 2_000_00,
    late_fee_pct_per_day_bps: 10_000,
  });
  assert.equal(late.late_days, 2);
  assert.equal(late.suggested_late_fee_minor, 4_000_00);
});

test('detects overlapping contracts and scheduled maintenance on availability calendar', () => {
  const activeContract: RentalContractRecord = {
    id: 'rc_1',
    business_id: 'biz_1',
    branch_id: 'main',
    contract_no: 'RNT-0001',
    equipment_id: 'req_1',
    customer_name: 'Kiprop Builders',
    rate_unit: 'DAY',
    rate_qty: 2,
    unit_rate_minor: 2_000_00,
    start_at: '2026-12-10T08:00:00.000Z',
    due_return_at: '2026-12-12T08:00:00.000Z',
    checkout_meter_reading: 85,
    rental_subtotal_minor: 3_448_28,
    tax_minor: 551_72,
    rental_total_minor: 4_000_00,
    consumables_total_minor: 0,
    damage_fee_minor: 0,
    cleaning_fee_minor: 0,
    late_fee_minor: 0,
    deposit_required_minor: 5_000_00,
    deposit_held_minor: 5_000_00,
    deposit_applied_minor: 0,
    deposit_refunded_minor: 0,
    deposit_method: 'mpesa',
    tax_ty_cd: 'B',
    status: 'ACTIVE_OUT',
    idempotency_key: 'idem_1',
    created_by: 'usr_1',
    created_at: '2026-12-10T08:00:00.000Z',
    updated_at: '2026-12-10T08:00:00.000Z',
  };

  const conflicts = findAvailabilityConflicts({
    equipment: SAMPLE_EQUIPMENT,
    contracts: [activeContract],
    maintenance_logs: [],
    start_at: '2026-12-11T09:00:00.000Z',
    end_at: '2026-12-13T09:00:00.000Z',
  });
  assert.equal(conflicts.length, 1);
  assert.equal(conflicts[0].kind, 'CONTRACT');

  const noConflicts = findAvailabilityConflicts({
    equipment: SAMPLE_EQUIPMENT,
    contracts: [activeContract],
    maintenance_logs: [],
    start_at: '2026-12-12T09:00:00.000Z',
    end_at: '2026-12-14T09:00:00.000Z',
  });
  assert.equal(noConflicts.length, 0);
});

test('builds balanced deposit hold, return settlement with damage + consumables, and maintenance journals', () => {
  const hold = buildRentalDepositHoldJournalInput({
    journal_id: 'j_hold_1',
    business_id: 'biz_1',
    branch_id: 'main',
    contract_id: 'rc_1',
    contract_no: 'RNT-0001',
    equipment_name: SAMPLE_EQUIPMENT.name,
    customer_name: 'Kiprop Builders',
    entry_date: '2026-12-10',
    payment_method: 'mpesa',
    deposit_account_code: '2310',
    deposit_minor: 5_000_00,
    created_by: 'usr_1',
  });
  assert.ok(hold);
  assert.equal(
    hold.lines.reduce((s, l) => s + (l.debit_minor ?? 0), 0),
    hold.lines.reduce((s, l) => s + (l.credit_minor ?? 0), 0)
  );

  // Case A: Total charges exceed deposit -> collects balance due
  const settleCollect = buildRentalReturnSettlementJournalInput({
    journal_id: 'j_set_1',
    business_id: 'biz_1',
    branch_id: 'main',
    contract_id: 'rc_1',
    contract_no: 'RNT-0001',
    equipment_name: SAMPLE_EQUIPMENT.name,
    customer_name: 'Kiprop Builders',
    entry_date: '2026-12-12',
    deposit_held_minor: 5_000_00,
    deposit_account_code: '2310',
    rental_net_minor: 3_448_28,
    rental_tax_minor: 551_72,
    damage_late_net_minor: 1_293_10,
    damage_late_tax_minor: 206_90,
    consumables_net_minor: 862_07,
    consumables_tax_minor: 137_93,
    consumables_cogs_minor: 500_00,
    settlement_method: 'mpesa',
    created_by: 'usr_1',
  });
  assert.equal(settleCollect.total_charges_minor, 6_500_00);
  assert.equal(settleCollect.deposit_applied_minor, 5_000_00);
  assert.equal(settleCollect.deposit_refunded_minor, 0);
  assert.equal(settleCollect.balance_due_minor, 1_500_00);
  assert.ok(settleCollect.journal);
  assert.equal(
    settleCollect.journal.lines.reduce((s, l) => s + (l.debit_minor ?? 0), 0),
    settleCollect.journal.lines.reduce((s, l) => s + (l.credit_minor ?? 0), 0)
  );

  // Case B: Deposit exceeds charges -> refunds unused deposit cleanly
  const settleRefund = buildRentalReturnSettlementJournalInput({
    journal_id: 'j_set_2',
    business_id: 'biz_1',
    branch_id: 'main',
    contract_id: 'rc_2',
    contract_no: 'RNT-0002',
    equipment_name: SAMPLE_EQUIPMENT.name,
    customer_name: 'Wanjiku Contractors',
    entry_date: '2026-12-12',
    deposit_held_minor: 5_000_00,
    deposit_account_code: '2310',
    rental_net_minor: 1_724_14,
    rental_tax_minor: 275_86,
    damage_late_net_minor: 0,
    damage_late_tax_minor: 0,
    consumables_net_minor: 0,
    consumables_tax_minor: 0,
    consumables_cogs_minor: 0,
    settlement_method: 'cash',
    created_by: 'usr_1',
  });
  assert.equal(settleRefund.deposit_applied_minor, 2_000_00);
  assert.equal(settleRefund.deposit_refunded_minor, 3_000_00);
  assert.equal(settleRefund.balance_due_minor, 0);
  assert.ok(settleRefund.journal);
  assert.equal(
    settleRefund.journal.lines.reduce((s, l) => s + (l.debit_minor ?? 0), 0),
    settleRefund.journal.lines.reduce((s, l) => s + (l.credit_minor ?? 0), 0)
  );

  const maint = buildRentalMaintenanceJournalInput({
    journal_id: 'j_maint_1',
    business_id: 'biz_1',
    branch_id: 'main',
    maintenance_id: 'rm_1',
    equipment_id: 'req_1',
    equipment_name: SAMPLE_EQUIPMENT.name,
    description: 'Carbon brush & chuck grease service',
    entry_date: '2026-12-12',
    parts_cost_minor: 1_500_00,
    labor_cost_minor: 500_00,
    tax_ty_cd: 'B',
    tax_rules: SAMPLE_TAX_RULES,
    payment_method: 'cash',
    created_by: 'usr_1',
  });
  assert.ok(maint.journal);
  assert.equal(
    maint.journal.lines.reduce((s, l) => s + (l.debit_minor ?? 0), 0),
    maint.journal.lines.reduce((s, l) => s + (l.credit_minor ?? 0), 0)
  );
});

test('computes maintenance alert status and utilisation, rental yield & maintenance cost reports', () => {
  const alertSoon = evaluateMaintenanceAlert(SAMPLE_EQUIPMENT, {
    as_of_date: '2026-12-10',
    lead_hours: 25,
  });
  assert.equal(alertSoon.alert_level, 'DUE_SOON');

  const settledContract: RentalContractRecord = {
    id: 'rc_10',
    business_id: 'biz_1',
    branch_id: 'main',
    contract_no: 'RNT-0010',
    equipment_id: 'req_1',
    customer_name: 'Rift Civils',
    rate_unit: 'DAY',
    rate_qty: 6,
    unit_rate_minor: 2_000_00,
    start_at: '2026-12-01T08:00:00.000Z',
    due_return_at: '2026-12-07T08:00:00.000Z',
    actual_return_at: '2026-12-07T08:00:00.000Z',
    checkout_meter_reading: 60,
    return_meter_reading: 85,
    rental_subtotal_minor: 10_344_83,
    tax_minor: 1_655_17,
    rental_total_minor: 12_000_00,
    consumables_total_minor: 0,
    damage_fee_minor: 1_000_00,
    cleaning_fee_minor: 0,
    late_fee_minor: 0,
    deposit_required_minor: 5_000_00,
    deposit_held_minor: 5_000_00,
    deposit_applied_minor: 5_000_00,
    deposit_refunded_minor: 0,
    deposit_method: 'mpesa',
    settlement_method: 'mpesa',
    tax_ty_cd: 'B',
    status: 'RETURNED_SETTLED',
    idempotency_key: 'idem_10',
    created_by: 'usr_1',
    created_at: '2026-12-01T08:00:00.000Z',
    updated_at: '2026-12-07T08:00:00.000Z',
  };

  const maintLog: RentalMaintenanceLogRecord = {
    id: 'rm_10',
    business_id: 'biz_1',
    branch_id: 'main',
    equipment_id: 'req_1',
    maintenance_type: 'PREVENTIVE',
    description: '100h service',
    parts_cost_minor: 1_200_00,
    labor_cost_minor: 800_00,
    tax_minor: 275_86,
    total_cost_minor: 2_000_00,
    tax_ty_cd: 'B',
    payment_method: 'cash',
    meter_at_service: 85,
    scheduled_date: '2026-12-08',
    completed_date: '2026-12-08',
    status: 'COMPLETED',
    idempotency_key: 'idem_rm_10',
    created_by: 'usr_1',
    created_at: '2026-12-08T10:00:00.000Z',
    updated_at: '2026-12-08T10:00:00.000Z',
  };

  const report = computeEquipmentRentalReports({
    equipment: [SAMPLE_EQUIPMENT],
    contracts: [settledContract],
    consumables: [],
    maintenance_logs: [maintLog],
    fixed_assets: [
      {
        id: 'fa_1',
        name: SAMPLE_EQUIPMENT.name,
        purchase_date: '2026-01-15',
        depreciation_method: 'STRAIGHT_LINE',
        useful_life_months: 48,
        cost_minor: 85_000_00,
        salvage_value_minor: 5_000_00,
        accumulated_dep_minor: 18_333_33,
        carrying_amount_minor: 66_666_67,
        last_depreciated_ym: '2026-11',
        status: 'ACTIVE',
      },
    ],
    lead_hours: 25,
    window_start_date: '2026-12-01',
    window_end_date: '2026-12-10',
  });

  assert.equal(report.totals.equipment_count, 1);
  assert.equal(report.totals.total_hire_revenue_minor, 10_344_83);
  assert.equal(report.totals.total_damage_late_minor, 1_000_00);
  assert.equal(report.totals.total_maintenance_cost_minor, 2_000_00);
  assert.equal(report.utilisation[0].rented_hours, 144);
  assert.equal(report.utilisation[0].utilisation_pct, 60);
  assert.equal(report.yield[0].accumulated_dep_minor, 18_333_33);
  assert.ok(report.yield[0].net_yield_pct > 0);
  assert.equal(report.maintenance_costs[0].preventive_count, 1);
});
