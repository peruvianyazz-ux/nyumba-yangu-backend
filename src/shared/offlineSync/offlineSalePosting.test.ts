import assert from 'node:assert/strict';
import test from 'node:test';
import type { TaxRateRuleRow } from '../migration/normalizeVendorState.ts';
import { kesToMinor } from '../migration/normalizeVendorState.ts';
import { buildOfflineSaleWithEffectiveTaxAndPosting } from './offlineSalePosting.ts';

const SAMPLE_DB_TAX_RULES: TaxRateRuleRow[] = [
  {
    id: 'kra_tax_b_2020',
    tax_ty_cd: 'B',
    rate_bps: 1400,
    effective_from: '2020-04-01',
    effective_to: '2020-12-31',
    verification_status: 'NEEDS_VERIFICATION',
  },
  {
    id: 'kra_tax_b_2021',
    tax_ty_cd: 'B',
    rate_bps: 1600,
    effective_from: '2021-01-01',
    effective_to: null,
    verification_status: 'NEEDS_VERIFICATION',
  },
  {
    id: 'kra_tax_a_exempt',
    tax_ty_cd: 'A',
    rate_bps: 0,
    effective_from: '2020-01-01',
    effective_to: null,
    verification_status: 'NEEDS_VERIFICATION',
  },
];

test('offline sale stores integer minor units, applies effective-dated tax rules, and posts balanced journal', () => {
  const result = buildOfflineSaleWithEffectiveTaxAndPosting({
    sale: {
      sale_id: 'rcpt_off_1',
      sale_uuid: '11111111-2222-4333-8444-555555555555',
      business_id: 'biz_nairobi_01',
      branch_id: 'main',
      receipt_no: 'MZ-OFF-001',
      sale_date: '2026-12-06',
      device_id: 'till_01',
      payment_method: 'split',
      cash_amount_minor: 20000,
      mpesa_amount_minor: 36400,
      lines: [
        {
          sku_id: 'sku_1',
          sku_name: 'Cooking Oil 2L',
          qty: 1,
          unit_price_minor: 46400,
          cost_price_minor: 35000,
          tax_ty_cd: 'B',
          tax_inclusive: true,
        },
        {
          sku_id: 'sku_2',
          sku_name: 'Fresh Milk 500ml',
          qty: 2,
          unit_price_minor: 5000,
          cost_price_minor: 3800,
          tax_ty_cd: 'A',
          tax_inclusive: true,
        },
      ],
    },
    taxRules: SAMPLE_DB_TAX_RULES,
    businessType: 'Groceries',
    journalId: 'j_off_1',
    createdBy: 'cashier_1',
  });

  assert.equal(Number.isInteger(result.saleHeader.total_minor), true);
  assert.equal(Number.isInteger(result.saleHeader.taxable_amount_minor), true);
  assert.equal(Number.isInteger(result.saleHeader.tax_amount_minor), true);
  assert.equal(result.saleHeader.total_minor, 56400);
  assert.equal(result.saleHeader.taxable_amount_minor, 50000);
  assert.equal(result.saleHeader.tax_amount_minor, 6400);
  assert.equal(
    result.saleHeader.taxable_amount_minor + result.saleHeader.tax_amount_minor,
    result.saleHeader.total_minor
  );
  assert.equal(result.saleHeader.profit_minor, 56400 - (35000 + 7600));

  assert.ok(result.entry);
  assert.equal(result.debitMinor, result.creditMinor);
  assert.equal(
    kesToMinor(result.entry!.total_debit_kes),
    kesToMinor(result.entry!.total_credit_kes)
  );
});

test('historical effective-dated tax rule selects 14% in 2020 rather than 16%', () => {
  const result = buildOfflineSaleWithEffectiveTaxAndPosting({
    sale: {
      sale_id: 'rcpt_off_2020',
      sale_uuid: '22222222-3333-4444-8555-666666666666',
      business_id: 'biz_nairobi_01',
      sale_date: '2020-07-15',
      payment_method: 'cash',
      lines: [
        {
          sku_id: 'sku_1',
          sku_name: 'Sugar 2kg',
          qty: 1,
          unit_price_minor: 22800,
          cost_price_minor: 18000,
          tax_ty_cd: 'B',
          tax_inclusive: true,
        },
      ],
    },
    taxRules: SAMPLE_DB_TAX_RULES,
    journalId: 'j_off_2020',
  });

  assert.equal(result.saleHeader.total_minor, 22800);
  assert.equal(result.saleHeader.taxable_amount_minor, 20000);
  assert.equal(result.saleHeader.tax_amount_minor, 2800);
  assert.equal(result.debitMinor, result.creditMinor);
});
