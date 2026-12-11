import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildEnergyFuelShiftJournal,
  buildEnergyLpgTransactionJournal,
  buildEnergyMaintenanceVisitJournal,
  buildEnergyPaygCollectionJournal,
  buildEnergyPaygOriginationJournal,
  buildEnergyProjectBillingJournal,
  buildEnergyProjectLabourJournal,
  buildEnergyWarrantyClaimJournal,
  computeFuelShiftReconciliation,
  computePaybackRoiLcoe,
  computeSolarBomQuoteTotals,
  evaluatePaygArrears,
  generatePaygScheduleMinor,
  resolveEffectiveEnergyPolicy,
} from './engine.ts';
import type {
  EnergyPaygInstallmentRecord,
  EnergyPaygPlanRecord,
  EnergyPolicyRuleRecord,
} from './types.ts';

function sumJournal(lines: readonly { debit_minor?: number; credit_minor?: number }[]) {
  const debit = lines.reduce((acc, l) => acc + Number(l.debit_minor || 0), 0);
  const credit = lines.reduce((acc, l) => acc + Number(l.credit_minor || 0), 0);
  return { debit, credit };
}

test('resolveEffectiveEnergyPolicy enforces effective dates and defaults NEEDS_VERIFICATION', () => {
  const rules: EnergyPolicyRuleRecord[] = [
    {
      id: 'r1',
      business_id: 'biz_1',
      branch_id: 'main',
      rule_key: 'ENERGY_SOLAR_VAT_RATE_BPS',
      value_int: 1600,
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
      branch_id: 'west',
      rule_key: 'ENERGY_SOLAR_VAT_RATE_BPS',
      value_int: 0,
      text_value: null,
      effective_from: '2026-06-01',
      effective_to: null,
      verification_status: 'NEEDS_VERIFICATION',
      active: 1,
      notes: null,
      updated_by: 'u1',
      created_at: '2026-06-01T00:00:00Z',
      updated_at: '2026-06-01T00:00:00Z',
    },
  ];

  const mainResolved = resolveEffectiveEnergyPolicy(rules, 'biz_1', 'main', '2026-07-01');
  assert.equal(mainResolved.energy_solar_vat_rate_bps, 1600);
  assert.equal(mainResolved.rule_statuses.ENERGY_SOLAR_VAT_RATE_BPS, 'VERIFIED');
  assert.equal(mainResolved.has_unverified_rules, true);

  const westResolved = resolveEffectiveEnergyPolicy(rules, 'biz_1', 'west', '2026-07-01');
  assert.equal(westResolved.energy_solar_vat_rate_bps, 0);
  assert.equal(westResolved.rule_statuses.ENERGY_SOLAR_VAT_RATE_BPS, 'NEEDS_VERIFICATION');
});

test('computeSolarBomQuoteTotals aggregates Wp, kVA, kWh, labour, discount, VAT and margin', () => {
  const totals = computeSolarBomQuoteTotals({
    bom_lines: [
      {
        component_type: 'PANEL',
        item_name: '550W Mono PERC Panel',
        qty: 10,
        rated_wp: 550,
        unit_cost_minor: 1_200_000,
        unit_price_minor: 1_600_000,
      },
      {
        component_type: 'INVERTER',
        item_name: '5kVA Hybrid Inverter',
        qty: 1,
        inverter_kva: 5,
        unit_cost_minor: 8_500_000,
        unit_price_minor: 11_000_000,
      },
      {
        component_type: 'BATTERY',
        item_name: '5.12kWh LiFePO4',
        qty: 2,
        battery_kwh: 5.12,
        unit_cost_minor: 11_000_000,
        unit_price_minor: 14_500_000,
      },
    ],
    labour_minor: 4_000_000,
    discount_minor: 1_000_000,
    solar_vat_rate_bps: 1600,
  });

  assert.equal(totals.total_panel_wp, 5500);
  assert.equal(totals.total_inverter_kva_x100, 500);
  assert.equal(totals.total_battery_kwh_x100, 1024);
  assert.equal(totals.bom_subtotal_minor, 56_000_000);
  assert.equal(totals.total_cost_minor, 42_500_000);
  assert.equal(totals.tax_minor, Math.round((59_000_000 * 1600) / 10000));
  assert.equal(totals.total_minor, 59_000_000 + totals.tax_minor);
});

test('computePaybackRoiLcoe computes realistic solar Payback, ROI and LCOE', () => {
  const res = computePaybackRoiLcoe({
    system_kwp: 10,
    capex_kes: 1_200_000,
    annual_opex_kes: 20_000,
    replacement_kes: 250_000,
    replacement_year: 12,
    annual_yield_kwh: 15_500,
    degradation_pct: 0.5,
    discount_rate_pct: 10,
    project_life_years: 25,
    grid_tariff_kes_per_kwh: 26,
    grid_escalation_pct: 3,
  });

  assert.ok(res.simple_payback_years !== null && res.simple_payback_years > 2 && res.simple_payback_years < 5);
  assert.ok(res.discounted_payback_years !== null && res.discounted_payback_years > res.simple_payback_years);
  assert.ok(res.roi_pct > 500);
  assert.ok(res.lcoe_kes_per_kwh > 5 && res.lcoe_kes_per_kwh < 15);
  assert.ok(res.npv_kes > 0);
  assert.equal(res.year_rows.length, 25);
});

test('generatePaygScheduleMinor & evaluatePaygArrears lock overdue plans and accrue late fees', () => {
  const schedule = generatePaygScheduleMinor({
    financed_minor: 10_000_000,
    installment_count: 3,
    interval_days: 30,
    start_date: '2026-01-01',
  });
  assert.equal(schedule.length, 3);
  assert.equal(
    schedule.reduce((sum, s) => sum + s.principal_due_minor, 0),
    10_000_000
  );

  const plan: EnergyPaygPlanRecord = {
    id: 'plan_1',
    business_id: 'biz_1',
    branch_id: 'main',
    account_no: 'PAYG-0001',
    customer_name: 'Wanjiku Solar',
    customer_phone: '0712000001',
    equipment_serial: 'SUN-123',
    device_lock_id: 'LOCK-123',
    principal_minor: 12_000_000,
    deposit_minor: 2_000_000,
    tax_minor: 0,
    cost_minor: 6_000_000,
    financed_minor: 10_000_000,
    installment_count: 3,
    interval_days: 30,
    installment_amount_minor: schedule[0].principal_due_minor,
    paid_minor: 0,
    late_fee_accrued_minor: 0,
    balance_minor: 10_000_000,
    grace_days: 3,
    lockout_days: 7,
    late_fee_bps: 500,
    arrears_days: 0,
    lock_status: 'UNLOCKED',
    last_token_code: 'INIT-001',
    start_date: '2026-01-01',
    next_due_date: schedule[0].due_date,
    last_arrears_eval_at: null,
    origination_journal_id: 'j1',
    notes: null,
    idempotency_key: 'k1',
    created_by: 'u1',
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  };
  const installments: EnergyPaygInstallmentRecord[] = schedule.map((s, idx) => ({
    id: `inst_${idx + 1}`,
    plan_id: 'plan_1',
    business_id: 'biz_1',
    branch_id: 'main',
    installment_seq: s.installment_seq,
    due_date: s.due_date,
    principal_due_minor: s.principal_due_minor,
    late_fee_minor: 0,
    paid_minor: 0,
    status: 'PENDING',
  }));

  // 10 days after 2026-01-31 -> 2026-02-10 => overdue 10 days -> exceeds 7-day lockout + 3-day grace
  const evalRes = evaluatePaygArrears({
    plans: [plan],
    installments,
    asOfDate: '2026-02-10',
  });
  assert.equal(evalRes.newly_locked_count, 1);
  assert.equal(evalRes.plan_patches.length, 1);
  assert.equal(evalRes.plan_patches[0].lock_status, 'LOCKED');
  assert.equal(evalRes.plan_patches[0].arrears_days, 10);
  const expectedFee = Math.round((schedule[0].principal_due_minor * 500) / 10000);
  assert.equal(evalRes.late_fee_total_minor, expectedFee);
});

test('computeFuelShiftReconciliation deducts calibration test returns and flags variance', () => {
  const recon = computeFuelShiftReconciliation({
    opening_meter_ml: 100_000,
    closing_meter_ml: 205_000,
    test_return_ml: 5_000, // net 100L
    unit_price_minor: 18_500, // KES 185/L
    cost_price_minor: 16_000,
    fuel_vat_rate_bps: 1600,
    tolerance_bps: 50,
    cash_collected_minor: 1_000_000,
    mpesa_collected_minor: 800_000,
    card_collected_minor: 0,
    credit_collected_minor: 0,
  });

  assert.equal(recon.metered_ml, 100_000);
  assert.equal(recon.expected_gross_minor, 1_850_000);
  assert.equal(recon.collected_total_minor, 1_800_000);
  assert.equal(recon.variance_minor, -50_000);
  assert.equal(recon.variance_status, 'FLAGGED_VARIANCE');
});

test('all Energy & Solar accounting journal builders produce balanced debits and credits', () => {
  const journals = [
    buildEnergyProjectLabourJournal({
      journal_id: 'j_lab',
      business_id: 'biz_1',
      branch_id: 'main',
      entry_date: '2026-03-01',
      labour_log_id: 'lab_1',
      project_id: 'proj_1',
      project_no: 'SPRJ-001',
      technician_name: 'Kamau',
      total_cost_minor: 150_000,
      created_by: 'u1',
    }),
    buildEnergyProjectBillingJournal({
      journal_id: 'j_bill',
      business_id: 'biz_1',
      branch_id: 'main',
      entry_date: '2026-03-02',
      milestone_id: 'ms_1',
      project_id: 'proj_1',
      project_no: 'SPRJ-001',
      milestone_title: 'Commissioning',
      amount_minor: 5_000_000,
      tax_minor: 800_000,
      wip_cost_release_minor: 3_200_000,
      created_by: 'u1',
    }),
    buildEnergyMaintenanceVisitJournal({
      journal_id: 'j_om',
      business_id: 'biz_1',
      branch_id: 'main',
      entry_date: '2026-03-03',
      visit_id: 'vis_1',
      contract_no: 'OM-001',
      billed_minor: 500_000,
      tax_minor: 80_000,
      payment_method: 'mpesa',
      created_by: 'u1',
    }),
    buildEnergyWarrantyClaimJournal({
      journal_id: 'j_war',
      business_id: 'biz_1',
      branch_id: 'main',
      entry_date: '2026-03-04',
      claim_id: 'clm_1',
      claim_no: 'WCLM-001',
      claim_cost_minor: 450_000,
      draw_from_stock: true,
      use_warranty_reserve: true,
      created_by: 'u1',
    }),
    buildEnergyPaygOriginationJournal({
      journal_id: 'j_payg_orig',
      business_id: 'biz_1',
      branch_id: 'main',
      entry_date: '2026-03-05',
      plan_id: 'pl_1',
      account_no: 'PAYG-001',
      principal_minor: 10_000_000,
      deposit_minor: 2_000_000,
      tax_minor: 0,
      cost_minor: 6_000_000,
      deposit_method: 'mpesa',
      warranty_provision_bps: 200,
      created_by: 'u1',
    }),
    buildEnergyPaygCollectionJournal({
      journal_id: 'j_payg_col',
      business_id: 'biz_1',
      branch_id: 'main',
      entry_date: '2026-03-06',
      payment_id: 'pp_1',
      plan_id: 'pl_1',
      receipt_no: 'PRCP-001',
      account_no: 'PAYG-001',
      principal_collected_minor: 1_000_000,
      late_fee_collected_minor: 50_000,
      payment_method: 'cash',
      created_by: 'u1',
    }),
    buildEnergyLpgTransactionJournal({
      journal_id: 'j_lpg_dep',
      business_id: 'biz_1',
      branch_id: 'main',
      entry_date: '2026-03-07',
      tx_id: 'ltx_1',
      tx_no: 'LPG-001',
      tx_type: 'ISSUE_DEPOSIT',
      cylinder_label: 'Total 13kg',
      deposit_amount_minor: 350_000,
      gas_revenue_minor: 280_000,
      tax_minor: 44_800,
      cogs_minor: 220_000,
      payment_method: 'mpesa',
      created_by: 'u1',
    }),
    buildEnergyLpgTransactionJournal({
      journal_id: 'j_lpg_ref',
      business_id: 'biz_1',
      branch_id: 'main',
      entry_date: '2026-03-08',
      tx_id: 'ltx_2',
      tx_no: 'LPG-002',
      tx_type: 'RETURN_REFUND',
      cylinder_label: 'Total 13kg',
      deposit_amount_minor: 350_000,
      gas_revenue_minor: 0,
      tax_minor: 0,
      cogs_minor: 0,
      payment_method: 'cash',
      created_by: 'u1',
    }),
    buildEnergyFuelShiftJournal({
      journal_id: 'j_fuel',
      business_id: 'biz_1',
      branch_id: 'main',
      entry_date: '2026-03-09',
      shift_id: 'sh_1',
      shift_no: 'FUEL-001',
      pump_label: 'P1/N1',
      cash_collected_minor: 1_000_000,
      mpesa_collected_minor: 800_000,
      card_collected_minor: 0,
      credit_collected_minor: 0,
      expected_net_minor: 1_594_828,
      tax_minor: 255_172,
      expected_cogs_minor: 1_600_000,
      variance_minor: -50_000,
      created_by: 'u1',
    }),
  ];

  for (const j of journals) {
    assert.ok(j !== null);
    const { debit, credit } = sumJournal(j.lines);
    assert.equal(debit, credit, `Journal ${j.id} out of balance: ${debit} vs ${credit}`);
    assert.ok(debit > 0);
  }
});
