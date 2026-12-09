import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSalonAppointmentSaleJournalInput,
  buildSalonCommissionAccrualJournalInput,
  buildSalonConsumableCogsJournalInput,
  buildSalonDepositJournalInput,
  buildSalonNoShowForfeitureJournalInput,
  buildSalonPackagePurchaseJournalInput,
  computeAppointmentPricingTotals,
  computeCommissionMinor,
  computeServiceConsumableCostMinor,
  computeTaxSplitMinor,
  resolveEffectiveCommissionRule,
  resolveEffectiveSalonTaxRule,
} from './engine.ts';
import type { SalonCommissionRuleRecord, SalonTaxRuleRecord } from './types.ts';

test('effective-dated salon tax rule resolution and inclusive/exclusive minor-unit tax split', () => {
  const taxRules: SalonTaxRuleRecord[] = [
    {
      id: 'str_old',
      business_id: 'biz_sal',
      branch_id: '*',
      tax_code: 'SALON_STD',
      label: 'Old Rate',
      rate_bps: 1400,
      tax_inclusive: 1,
      output_account_code: '2100',
      effective_from: '2024-01-01',
      effective_to: '2024-12-31',
      verification_status: 'VERIFIED',
      active: 1,
      created_at: '2024-01-01T00:00:00Z',
      updated_at: '2024-01-01T00:00:00Z',
    },
    {
      id: 'str_branch',
      business_id: 'biz_sal',
      branch_id: 'kilimani',
      tax_code: 'SALON_STD',
      label: 'Kilimani Verified VAT',
      rate_bps: 1600,
      tax_inclusive: 1,
      output_account_code: '2100',
      effective_from: '2025-01-01',
      effective_to: null,
      verification_status: 'VERIFIED',
      active: 1,
      created_at: '2025-01-01T00:00:00Z',
      updated_at: '2025-01-01T00:00:00Z',
    },
  ];

  const resolved = resolveEffectiveSalonTaxRule(taxRules, {
    business_id: 'biz_sal',
    branch_id: 'kilimani',
    tax_code: 'SALON_STD',
    as_of_date: '2025-05-12',
  });
  assert.equal(resolved?.id, 'str_branch');
  assert.equal(resolved?.rate_bps, 1600);

  const inclusive = computeTaxSplitMinor({
    amount_minor: 348_000, // KES 3,480.00
    rate_bps: 1600,
    tax_inclusive: true,
  });
  assert.equal(inclusive.net_minor, 300_000);
  assert.equal(inclusive.tax_minor, 48_000);
  assert.equal(inclusive.gross_minor, 348_000);

  const exclusive = computeTaxSplitMinor({
    amount_minor: 300_000,
    rate_bps: 1600,
    tax_inclusive: false,
  });
  assert.equal(exclusive.net_minor, 300_000);
  assert.equal(exclusive.tax_minor, 48_000);
  assert.equal(exclusive.gross_minor, 348_000);
});

test('effective-dated commission resolution prioritizes staff+service specificity and computes exact minor commission', () => {
  const rules: SalonCommissionRuleRecord[] = [
    {
      id: 'cr_global',
      business_id: 'biz_sal',
      branch_id: '*',
      staff_id: '*',
      service_id: '*',
      commission_type: 'PERCENT_BPS',
      rate_bps: 2000, // 20%
      flat_minor: 0,
      effective_from: '2025-01-01',
      effective_to: null,
      verification_status: 'VERIFIED',
      active: 1,
      created_at: '2025-01-01T00:00:00Z',
      updated_at: '2025-01-01T00:00:00Z',
    },
    {
      id: 'cr_staff_svc',
      business_id: 'biz_sal',
      branch_id: 'kilimani',
      staff_id: 'stf_amina',
      service_id: 'srv_braids',
      commission_type: 'PERCENT_BPS',
      rate_bps: 3500, // 35%
      flat_minor: 0,
      effective_from: '2025-01-01',
      effective_to: null,
      verification_status: 'VERIFIED',
      active: 1,
      created_at: '2025-01-01T00:00:00Z',
      updated_at: '2025-01-01T00:00:00Z',
    },
  ];

  const matched = resolveEffectiveCommissionRule(rules, {
    business_id: 'biz_sal',
    branch_id: 'kilimani',
    staff_id: 'stf_amina',
    service_id: 'srv_braids',
    as_of_date: '2025-05-12',
  });
  assert.equal(matched?.id, 'cr_staff_svc');

  const comm = computeCommissionMinor({
    net_service_minor: 200_000, // KES 2,000.00 net
    rule: matched,
  });
  assert.equal(comm.commission_bps, 3500);
  assert.equal(comm.commission_minor, 70_000); // KES 700.00

  const consumableCost = computeServiceConsumableCostMinor([
    {
      material_sku_id: 'sku_gel',
      material_sku_code: 'GEL-1',
      material_sku_name: 'Braiding Gel',
      unit: 'ml',
      qty_per_service_milli: 250_000, // 250 ml
      std_unit_cost_minor: 150, // KES 1.50 per ml -> KES 375.00
    },
  ]);
  assert.equal(consumableCost, 37_500);
});

test('salon deposit, package purchase, completion sale, COGS, commission, and no-show journals balance via ERP engine', () => {
  // 1. Booking deposit collected (M-Pesa -> Deferred Revenue 2300)
  const dep = buildSalonDepositJournalInput({
    businessId: 'biz_sal',
    branchId: 'kilimani',
    entryDate: '2025-05-12',
    appointmentId: 'apt_1',
    appointmentNo: 'SAL-250512-ABCD',
    depositId: 'dep_1',
    paymentMethod: 'mpesa',
    amountMinor: 50_000,
  });
  assert.equal(dep.journal_entry.total_debit_kes, 500);
  assert.equal(dep.journal_entry.total_credit_kes, 500);

  // 2. Package purchase (Cash -> Deferred Revenue 2300 + VAT 2100)
  const pkg = buildSalonPackagePurchaseJournalInput({
    businessId: 'biz_sal',
    branchId: 'kilimani',
    entryDate: '2025-05-12',
    customerPackageId: 'cpkg_1',
    packageName: '5x Silk Press Pack',
    paymentMethod: 'cash',
    priceMinor: 116_000,
    taxMinor: 16_000,
  });
  assert.equal(pkg.journal_entry.total_debit_kes, 1160);
  assert.equal(pkg.journal_entry.total_credit_kes, 1160);

  // 3. Appointment pricing & completion settlement (deposit + package + balance paid)
  const pricing = computeAppointmentPricingTotals({
    service_prices_minor: [232_000], // KES 2,320.00 tax-inclusive
    discount_minor: 0,
    package_redeemed_minor: 100_000,
    deposit_paid_minor: 50_000,
    tax_rate_bps: 1600,
    tax_inclusive: true,
  });
  assert.equal(pricing.net_revenue_minor, 200_000);
  assert.equal(pricing.tax_minor, 32_000);
  assert.equal(pricing.balance_due_minor, 82_000);

  const sale = buildSalonAppointmentSaleJournalInput({
    businessId: 'biz_sal',
    branchId: 'kilimani',
    entryDate: '2025-05-12',
    appointmentId: 'apt_1',
    appointmentNo: 'SAL-250512-ABCD',
    totalMinor: pricing.total_minor,
    taxMinor: pricing.tax_minor,
    depositAppliedMinor: pricing.deposit_applied_minor,
    packageRedeemedMinor: pricing.package_redeemed_minor,
    balancePaymentMethod: 'mpesa',
    balancePaidMinor: pricing.balance_due_minor,
  });
  assert.equal(sale.journal_entry.total_debit_kes, 2320);
  assert.equal(sale.journal_entry.total_credit_kes, 2320);

  // 4. Backbar consumable COGS journal (Dr 5010 / Cr 1300)
  const cogs = buildSalonConsumableCogsJournalInput({
    businessId: 'biz_sal',
    branchId: 'kilimani',
    entryDate: '2025-05-12',
    appointmentId: 'apt_1',
    appointmentNo: 'SAL-250512-ABCD',
    cogsMinor: 24_500,
  });
  assert.equal(cogs.journal_entry.total_debit_kes, 245);
  assert.equal(cogs.journal_entry.total_credit_kes, 245);

  // 5. Stylist commission accrual journal (Dr 5215 / Cr 2200)
  const comm = buildSalonCommissionAccrualJournalInput({
    businessId: 'biz_sal',
    branchId: 'kilimani',
    entryDate: '2025-05-12',
    appointmentId: 'apt_1',
    appointmentNo: 'SAL-250512-ABCD',
    staffName: 'Amina W.',
    commissionMinor: 70_000,
  });
  assert.equal(comm.journal_entry.total_debit_kes, 700);
  assert.equal(comm.journal_entry.total_credit_kes, 700);

  // 6. No-show forfeiture journal (Dr 2300 / Cr 4020 + Cr 2100)
  const noshow = buildSalonNoShowForfeitureJournalInput({
    businessId: 'biz_sal',
    branchId: 'kilimani',
    entryDate: '2025-05-12',
    appointmentId: 'apt_2',
    appointmentNo: 'SAL-250512-NS02',
    forfeitedMinor: 58_000,
    taxRateBps: 1600,
    taxInclusive: true,
  });
  assert.equal(noshow.journal_entry.total_debit_kes, 580);
  assert.equal(noshow.journal_entry.total_credit_kes, 580);
});
