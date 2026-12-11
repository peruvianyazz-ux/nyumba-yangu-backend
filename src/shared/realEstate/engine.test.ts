import assert from 'node:assert/strict';
import test from 'node:test';
import {
  allocateServiceChargePoolMinor,
  buildDepositApplyJournalInput,
  buildDepositHoldJournalInput,
  buildDepositRefundJournalInput,
  buildLandlordPayoutJournalInput,
  buildLandlordStatementJournalInput,
  buildMaintenanceJournalInput,
  buildRentalIncomeTaxJournalInput,
  buildRentInvoiceJournalInput,
  buildRentPaymentJournalInput,
  classifyArrearsBucket,
  computeArrearsAging,
  computeLandlordStatementNumbers,
  computeLeaseExpiryAlerts,
  computeMeterUtilityCharge,
  computeRealEstateReports,
  computeRentalIncomeTax,
  kesToMinorInt,
  minorToKesDisplay,
  RealEstateDomainError,
  resolveEffectiveRealEstatePolicy,
} from './engine.ts';
import type {
  RealEstateInvoiceRecord,
  RealEstateLeaseRecord,
  RealEstateMaintenanceRequestRecord,
  RealEstatePaymentRecord,
  RealEstatePolicyRuleRecord,
  RealEstatePropertyRecord,
  RealEstateTenantRecord,
  RealEstateUnitRecord,
} from './types.ts';

function sumJournal(entry: ReturnType<typeof buildRentInvoiceJournalInput>) {
  assert.ok(entry);
  const dr = entry.lines.reduce((s, l) => s + (l.debit_minor ?? 0), 0);
  const cr = entry.lines.reduce((s, l) => s + (l.credit_minor ?? 0), 0);
  assert.equal(dr, cr);
  assert.ok(dr > 0);
  return { dr, cr };
}

test('Real Estate policy rules resolve effective-dated rows and flag NEEDS_VERIFICATION tax defaults', () => {
  const rules: RealEstatePolicyRuleRecord[] = [
    {
      id: 'p1',
      business_id: '*',
      branch_id: 'main',
      rule_key: 'RENTAL_TAX_RESIDENTIAL_BPS',
      value_int: 0,
      text_value: null,
      effective_from: '2024-01-01',
      effective_to: null,
      verification_status: 'NEEDS_VERIFICATION',
      active: 1,
      created_at: '2024-01-01T00:00:00Z',
      updated_at: '2024-01-01T00:00:00Z',
    },
    {
      id: 'p2',
      business_id: 'biz_1',
      branch_id: 'main',
      rule_key: 'RENTAL_TAX_RESIDENTIAL_BPS',
      value_int: 750,
      text_value: null,
      effective_from: '2026-01-01',
      effective_to: null,
      verification_status: 'VERIFIED',
      active: 1,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    },
    {
      id: 'p3',
      business_id: 'biz_1',
      branch_id: 'westlands',
      rule_key: 'LEASE_EXPIRY_ALERT_DAYS',
      value_int: 45,
      text_value: null,
      effective_from: '2026-01-01',
      effective_to: null,
      verification_status: 'VERIFIED',
      active: 1,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    },
  ];

  // Empty/default policy preserves NEEDS_VERIFICATION
  const unverified = resolveEffectiveRealEstatePolicy([], 'biz_1', 'main', '2026-05-01');
  assert.equal(unverified.rental_tax_residential_bps, 0);
  assert.equal(unverified.has_unverified_tax_rules, true);
  assert.equal(unverified.deposit_liability_account_code, '2310');

  // Effective-dated tenant + branch override picks 750 bps and 45 alert days
  const resolved = resolveEffectiveRealEstatePolicy(rules, 'biz_1', 'westlands', '2026-05-01');
  assert.equal(resolved.rental_tax_residential_bps, 750);
  assert.equal(resolved.lease_expiry_alert_days, 45);
  assert.equal(resolved.rule_statuses.RENTAL_TAX_RESIDENTIAL_BPS, 'VERIFIED');
  assert.equal(resolved.has_unverified_tax_rules, true); // commercial & thresholds still NEEDS_VERIFICATION

  // Before effective_from falls back to wildcard rule
  const prior = resolveEffectiveRealEstatePolicy(rules, 'biz_1', 'westlands', '2025-12-15');
  assert.equal(prior.rental_tax_residential_bps, 0);
  assert.equal(prior.rule_statuses.RENTAL_TAX_RESIDENTIAL_BPS, 'NEEDS_VERIFICATION');
});

test('Meter utility charges and exact integer service charge allocation preserve minor-unit invariants', () => {
  const charge = computeMeterUtilityCharge({
    previous_reading: 120,
    current_reading: 155,
    rate_per_unit_minor: 15_000, // KES 150/m3
  });
  assert.equal(charge.consumption_units, 35);
  assert.equal(charge.total_charge_minor, 525_000);

  assert.throws(
    () =>
      computeMeterUtilityCharge({
        previous_reading: 200,
        current_reading: 195,
        rate_per_unit_minor: 15_000,
      }),
    RealEstateDomainError
  );

  // Odd pool amount across non-uniform areas: exact integer sum MUST equal total_pool_minor
  const alloc = allocateServiceChargePoolMinor({
    total_pool_minor: 1_000_003,
    method: 'AREA_SQFT',
    units: [
      { unit_id: 'u1', lease_id: 'l1', area_sqft: 850, service_charge_minor: 0 },
      { unit_id: 'u2', lease_id: 'l2', area_sqft: 1120, service_charge_minor: 0 },
      { unit_id: 'u3', lease_id: 'l3', area_sqft: 630, service_charge_minor: 0 },
    ],
  });
  const totalAllocated = alloc.reduce((s, r) => s + r.allocated_minor, 0);
  assert.equal(totalAllocated, 1_000_003);
  assert.ok(alloc[1].allocated_minor > alloc[0].allocated_minor);
  assert.ok(alloc[0].allocated_minor > alloc[2].allocated_minor);
});

test('Arrears aging, lease expiry alerts, landlord statement, rental tax & portfolio NOI/yield/occupancy', () => {
  assert.equal(classifyArrearsBucket(0), 'CURRENT');
  assert.equal(classifyArrearsBucket(14), '1_30');
  assert.equal(classifyArrearsBucket(45), '31_60');
  assert.equal(classifyArrearsBucket(75), '61_90');
  assert.equal(classifyArrearsBucket(95), '90_PLUS');

  const properties: RealEstatePropertyRecord[] = [
    {
      id: 'prop_rent',
      business_id: 'biz_re',
      branch_id: 'main',
      landlord_id: 'll_1',
      property_code: 'PROP-01',
      name: 'Kilimani Heights',
      property_type: 'RESIDENTIAL',
      listing_mode: 'MANAGED_RENTAL',
      market_value_minor: 2_400_000_000, // KES 24,000,000
      asking_price_minor: 0,
      listing_status: 'NONE',
      default_service_charge_minor: 300_000,
      default_agent_commission_bps: 1000,
      total_area_sqft: 3000,
      active: 1,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    },
    {
      id: 'prop_sale',
      business_id: 'biz_re',
      branch_id: 'main',
      property_code: 'LIST-01',
      name: 'Karen Half Acre Plot',
      property_type: 'LAND',
      listing_mode: 'SALE_LISTING_ONLY',
      market_value_minor: 0,
      asking_price_minor: 4_500_000_000,
      listing_status: 'FOR_SALE',
      default_service_charge_minor: 0,
      default_agent_commission_bps: 0,
      total_area_sqft: 21780,
      active: 1,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    },
  ];

  const units: RealEstateUnitRecord[] = [
    {
      id: 'u_a1',
      business_id: 'biz_re',
      branch_id: 'main',
      property_id: 'prop_rent',
      unit_code: 'A1',
      unit_name: 'Unit A1',
      unit_type: 'APARTMENT',
      area_sqft: 1200,
      bedrooms: 2,
      occupancy_status: 'OCCUPIED',
      monthly_rent_minor: 6_000_000, // KES 60,000
      service_charge_minor: 500_000,
      deposit_required_minor: 6_000_000,
      valuation_minor: 1_200_000_000,
      listing_price_minor: 0,
      active: 1,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    },
    {
      id: 'u_a2',
      business_id: 'biz_re',
      branch_id: 'main',
      property_id: 'prop_rent',
      unit_code: 'A2',
      unit_name: 'Unit A2',
      unit_type: 'APARTMENT',
      area_sqft: 1200,
      bedrooms: 2,
      occupancy_status: 'VACANT',
      monthly_rent_minor: 6_000_000,
      service_charge_minor: 500_000,
      deposit_required_minor: 6_000_000,
      valuation_minor: 1_200_000_000,
      listing_price_minor: 0,
      active: 1,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    },
  ];

  const tenants: RealEstateTenantRecord[] = [
    {
      id: 'ten_1',
      business_id: 'biz_re',
      branch_id: 'main',
      tenant_code: 'TEN-01',
      full_name: 'Amina Wanjiku',
      phone: '+254712345678',
      active: 1,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    },
  ];

  const leases: RealEstateLeaseRecord[] = [
    {
      id: 'l_1',
      business_id: 'biz_re',
      branch_id: 'main',
      lease_no: 'LSE-01',
      property_id: 'prop_rent',
      unit_id: 'u_a1',
      tenant_id: 'ten_1',
      start_date: '2025-07-01',
      end_date: '2026-06-30',
      billing_day: 5,
      monthly_rent_minor: 6_000_000,
      service_charge_minor: 500_000,
      deposit_required_minor: 6_000_000,
      deposit_held_minor: 6_000_000,
      tax_ty_cd: 'D',
      escalation_pct_bps: 0,
      status: 'ACTIVE',
      idempotency_key: 'idem_l1',
      created_by: 'usr_1',
      created_at: '2025-07-01T00:00:00Z',
      updated_at: '2025-07-01T00:00:00Z',
    },
  ];

  const invoices: RealEstateInvoiceRecord[] = [
    {
      id: 'inv_1',
      business_id: 'biz_re',
      branch_id: 'main',
      invoice_no: 'RINV-01',
      property_id: 'prop_rent',
      unit_id: 'u_a1',
      lease_id: 'l_1',
      tenant_id: 'ten_1',
      period_ym: '2026-06',
      issue_date: '2026-06-05',
      due_date: '2026-06-10',
      invoice_kind: 'RENT',
      source: 'JOB_AUTO',
      rent_minor: 6_000_000,
      service_charge_minor: 500_000,
      utility_minor: 100_000,
      tax_minor: 0,
      total_minor: 6_600_000,
      paid_minor: 4_000_000,
      balance_minor: 2_600_000,
      status: 'PARTIAL',
      idempotency_key: 'idem_inv1',
      created_by: 'usr_1',
      created_at: '2026-06-05T00:00:00Z',
      updated_at: '2026-06-05T00:00:00Z',
    },
  ];

  const payments: RealEstatePaymentRecord[] = [
    {
      id: 'pay_1',
      business_id: 'biz_re',
      branch_id: 'main',
      receipt_no: 'RRCT-01',
      invoice_id: 'inv_1',
      lease_id: 'l_1',
      tenant_id: 'ten_1',
      payment_date: '2026-06-08',
      amount_minor: 4_000_000,
      payment_method: 'mpesa',
      idempotency_key: 'p1',
      created_by: 'usr_1',
      created_at: '2026-06-08T00:00:00Z',
    },
  ];

  const maintenance: RealEstateMaintenanceRequestRecord[] = [
    {
      id: 'mnt_1',
      business_id: 'biz_re',
      branch_id: 'main',
      request_no: 'MNT-01',
      property_id: 'prop_rent',
      unit_id: 'u_a1',
      lease_id: 'l_1',
      title: 'Burst kitchen pipe',
      category: 'PLUMBING',
      priority: 'HIGH',
      reported_date: '2026-06-12',
      completed_date: '2026-06-13',
      estimated_cost_minor: 600_000,
      actual_cost_minor: 600_000,
      charge_to: 'LANDLORD',
      payment_method: 'mpesa',
      status: 'COMPLETED',
      idempotency_key: 'idem_mnt1',
      created_by: 'usr_1',
      created_at: '2026-06-12T00:00:00Z',
      updated_at: '2026-06-13T00:00:00Z',
    },
  ];

  const verifiedPolicyRules: RealEstatePolicyRuleRecord[] = [
    {
      id: 'r1',
      business_id: 'biz_re',
      branch_id: 'main',
      rule_key: 'RENTAL_TAX_RESIDENTIAL_BPS',
      value_int: 750,
      effective_from: '2026-01-01',
      verification_status: 'VERIFIED',
      active: 1,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    },
    {
      id: 'r2',
      business_id: 'biz_re',
      branch_id: 'main',
      rule_key: 'RENTAL_TAX_COMMERCIAL_BPS',
      value_int: 0,
      effective_from: '2026-01-01',
      verification_status: 'VERIFIED',
      active: 1,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    },
    {
      id: 'r3',
      business_id: 'biz_re',
      branch_id: 'main',
      rule_key: 'RENTAL_TAX_ANNUAL_MIN_MINOR',
      value_int: 28_800_000,
      effective_from: '2026-01-01',
      verification_status: 'VERIFIED',
      active: 1,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    },
    {
      id: 'r4',
      business_id: 'biz_re',
      branch_id: 'main',
      rule_key: 'RENTAL_TAX_ANNUAL_MAX_MINOR',
      value_int: 1_500_000_000,
      effective_from: '2026-01-01',
      verification_status: 'VERIFIED',
      active: 1,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    },
  ];
  const policy = resolveEffectiveRealEstatePolicy(verifiedPolicyRules, 'biz_re', 'main', '2026-06-20');

  const report = computeRealEstateReports({
    properties,
    units,
    tenants,
    leases,
    invoices,
    payments,
    maintenance,
    policy,
    period_ym: '2026-06',
    as_of_date: '2026-06-20',
  });

  // Occupancy = 1/2 = 50%
  assert.equal(report.totals.rentable_units_count, 2);
  assert.equal(report.totals.occupied_units_count, 1);
  assert.equal(report.totals.vacant_units_count, 1);
  assert.equal(report.totals.occupancy_rate_pct, 50);
  assert.equal(report.totals.sale_listings_count, 1);
  assert.equal(report.totals.sale_listings_asking_value_minor, 4_500_000_000);

  // Gross operating income = 6,000,000 + 500,000 + 100,000 = 6,600,000; maint = 600,000; NOI = 6,000,000
  assert.equal(report.totals.gross_operating_income_minor, 6_600_000);
  assert.equal(report.totals.operating_maintenance_expense_minor, 600_000);
  assert.equal(report.totals.net_operating_income_minor, 6_000_000);
  // Gross rental yield = (6,000,000 * 12) / 2,400,000,000 * 100 = 3%
  assert.equal(report.totals.gross_rental_yield_pct, 3);
  assert.equal(report.totals.net_rental_yield_pct, 3);

  // Arrears (due 2026-06-10, as of 2026-06-20 => 10 days overdue, bucket 1_30)
  assert.equal(report.arrears.length, 1);
  assert.equal(report.arrears[0].days_overdue, 10);
  assert.equal(report.arrears[0].bucket, '1_30');
  assert.equal(report.arrears[0].grace_elapsed, true);

  // Lease expiry alert (end_date 2026-06-30, as of 2026-06-20 => 10 days remaining <= 60)
  assert.equal(report.lease_expiry_alerts.length, 1);
  assert.equal(report.lease_expiry_alerts[0].severity, 'EXPIRING_SOON');
  assert.equal(report.lease_expiry_alerts[0].days_remaining, 10);

  // Tax preview (annualized 6,000,000 * 12 = 72,000,000 within 28.8M..1.5B -> 7.5% of 6,000,000 = 450,000)
  assert.equal(report.tax_preview.verification_status, 'VERIFIED');
  assert.equal(report.tax_preview.residential_eligible, true);
  assert.equal(report.tax_preview.residential_tax_minor, 450_000);

  // Below threshold check
  const lowTax = computeRentalIncomeTax({
    period_ym: '2026-06',
    residential_rent_minor: 1_500_000, // 18M annualized < 28.8M min
    commercial_rent_minor: 0,
    policy,
  });
  assert.equal(lowTax.residential_eligible, false);
  assert.equal(lowTax.total_tax_minor, 0);

  // Landlord statement math
  const stmt = computeLandlordStatementNumbers({
    gross_rent_collected_minor: 6_000_000,
    service_charge_collected_minor: 500_000,
    maintenance_deduction_minor: 600_000,
    commission_bps: 1000, // 10%
    rental_tax_withheld_minor: 0,
  });
  assert.equal(stmt.agent_commission_minor, 600_000);
  assert.equal(stmt.net_payable_minor, 4_800_000);

  // Minor/KES helpers
  assert.equal(kesToMinorInt(1234.56), 123456);
  assert.equal(minorToKesDisplay(123456), 1234.56);

  // Standalone arrears & expiry alert calls
  const extraArrears = computeArrearsAging({
    invoices,
    propertiesById: new Map(properties.map((p) => [p.id, p])),
    unitsById: new Map(units.map((u) => [u.id, u])),
    tenantsById: new Map(tenants.map((t) => [t.id, t])),
    asOfDate: '2026-06-20',
    graceDays: 5,
  });
  assert.equal(extraArrears.length, 1);

  const extraExpiry = computeLeaseExpiryAlerts({
    leases,
    propertiesById: new Map(properties.map((p) => [p.id, p])),
    unitsById: new Map(units.map((u) => [u.id, u])),
    tenantsById: new Map(tenants.map((t) => [t.id, t])),
    asOfDate: '2026-07-05',
    alertLeadDays: 60,
  });
  assert.equal(extraExpiry[0].severity, 'EXPIRED');
});

test('All Real Estate balanced journal builders produce strictly balanced DR === CR minor entries', () => {
  const base = {
    business_id: 'biz_re',
    branch_id: 'main',
    entry_date: '2026-06-05',
    created_by: 'usr_1',
  };

  sumJournal(
    buildRentInvoiceJournalInput({
      ...base,
      journal_id: 'j1',
      invoice_id: 'inv_1',
      invoice_no: 'RINV-1',
      tenant_name: 'Amina',
      unit_name: 'A1',
      period_ym: '2026-06',
      rent_minor: 6_000_000,
      service_charge_minor: 500_000,
      utility_minor: 150_000,
      tax_minor: 0,
    })
  );

  sumJournal(
    buildRentPaymentJournalInput({
      ...base,
      journal_id: 'j2',
      payment_id: 'pay_1',
      receipt_no: 'RRCT-1',
      invoice_no: 'RINV-1',
      tenant_name: 'Amina',
      amount_minor: 6_650_000,
      payment_method: 'mpesa',
    })
  );

  sumJournal(
    buildDepositHoldJournalInput({
      ...base,
      journal_id: 'j3',
      movement_id: 'dep_1',
      lease_no: 'LSE-1',
      tenant_name: 'Amina',
      amount_minor: 6_000_000,
      payment_method: 'bank',
      deposit_account_code: '2310',
    })
  );

  sumJournal(
    buildDepositApplyJournalInput({
      ...base,
      journal_id: 'j4',
      movement_id: 'dep_2',
      lease_no: 'LSE-1',
      tenant_name: 'Amina',
      amount_minor: 1_500_000,
      apply_target: 'INVOICE',
      deposit_account_code: '2310',
    })
  );

  sumJournal(
    buildDepositRefundJournalInput({
      ...base,
      journal_id: 'j5',
      movement_id: 'dep_3',
      lease_no: 'LSE-1',
      tenant_name: 'Amina',
      amount_minor: 4_500_000,
      payment_method: 'bank',
      deposit_account_code: '2310',
    })
  );

  sumJournal(
    buildMaintenanceJournalInput({
      ...base,
      journal_id: 'j6',
      request_id: 'mnt_1',
      request_no: 'MNT-1',
      title: 'Roof waterproofing',
      charge_to: 'LANDLORD',
      actual_cost_minor: 800_000,
      payment_method: 'mpesa',
    })
  );

  sumJournal(
    buildLandlordStatementJournalInput({
      ...base,
      journal_id: 'j7',
      statement_id: 'lst_1',
      statement_no: 'LST-1',
      landlord_name: 'Mzee Kamau',
      property_name: 'Kilimani Heights',
      period_ym: '2026-06',
      gross_rent_collected_minor: 6_000_000,
      maintenance_deduction_minor: 800_000,
      agent_commission_minor: 600_000,
      rental_tax_withheld_minor: 0,
      net_payable_minor: 4_600_000,
    })
  );

  sumJournal(
    buildLandlordPayoutJournalInput({
      ...base,
      journal_id: 'j8',
      statement_id: 'lst_1',
      statement_no: 'LST-1',
      landlord_name: 'Mzee Kamau',
      net_payable_minor: 4_600_000,
      settlement_method: 'bank',
    })
  );

  sumJournal(
    buildRentalIncomeTaxJournalInput({
      ...base,
      journal_id: 'j9',
      assessment_id: 'tax_1',
      period_ym: '2026-06',
      total_tax_minor: 450_000,
    })
  );
});
