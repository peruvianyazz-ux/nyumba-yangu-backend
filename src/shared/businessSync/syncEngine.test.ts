import assert from 'node:assert/strict';
import test from 'node:test';
import type {
  NormalizedRestockLineRow,
  NormalizedRestockRow,
  NormalizedSaleLineRow,
  NormalizedSaleRow,
  TaxRateRuleRow,
} from '../migration/normalizeVendorState.ts';
import { kesToMinor } from '../migration/normalizeVendorState.ts';
import {
  buildRestockPostingFromNormalizedRows,
  buildSaleLineWithEffectiveTaxRule,
  buildSalePostingFromNormalizedRows,
  normalizePushRow,
} from './syncEngine.ts';

test('normalizePushRow stores integer minor units for sales and restocks', () => {
  const { row: saleRow } = normalizePushRow({
    table: 'vendor_sales',
    businessId: 'biz_1',
    allowedBranchIds: ['main'],
    rawRow: {
      id: 'rcpt_200',
      receipt_no: 'MZ-20261206-BB',
      sale_date: '2026-12-06',
      payment_method: 'split',
      cash_amount_minor: 15000,
      mpesa_amount_minor: 25600,
      taxable_amount_minor: 35000,
      tax_amount_minor: 5600,
      total_minor: 40600,
      profit_minor: 8600,
    },
    nextRev: 2,
    nowIso: '2026-12-06T10:00:00Z',
    isDelete: false,
  });

  const typedSale = saleRow as NormalizedSaleRow;
  assert.equal(typedSale.total_minor, 40600);
  assert.equal(typedSale.taxable_amount_minor, 35000);
  assert.equal(typedSale.tax_amount_minor, 5600);
  assert.equal(Number.isInteger(typedSale.total_minor), true);

  const { row: restockRow } = normalizePushRow({
    table: 'vendor_restocks',
    businessId: 'biz_1',
    allowedBranchIds: ['main'],
    rawRow: {
      id: 'rst_200',
      supplier: 'Nairobi Millers',
      total_cost: 1160.5,
      vat_eligible: true,
      input_vat_amount: 160.07,
      payment_status: 'credit',
      paid: false,
      restock_date: '2026-12-06',
    },
    nextRev: 2,
    nowIso: '2026-12-06T10:00:00Z',
    isDelete: false,
  });

  const typedRestock = restockRow as NormalizedRestockRow;
  assert.equal(typedRestock.total_cost_minor, 116050);
  assert.equal(typedRestock.input_vat_amount_minor, 16007);
  assert.equal(Number.isInteger(typedRestock.total_cost_minor), true);
});

test('buildSaleLineWithEffectiveTaxRule uses effective-dated tax rows and preserves total = taxable + tax', () => {
  const dbRules: TaxRateRuleRow[] = [
    {
      id: 'vat_std_2020',
      tax_ty_cd: 'B',
      rate_bps: 1400,
      effective_from: '2020-04-01',
      effective_to: '2020-12-31',
      verification_status: 'NEEDS_VERIFICATION',
    },
    {
      id: 'vat_std_2021',
      tax_ty_cd: 'B',
      rate_bps: 1600,
      effective_from: '2021-01-01',
      effective_to: null,
      verification_status: 'NEEDS_VERIFICATION',
    },
  ];

  const calc = buildSaleLineWithEffectiveTaxRule({
    taxRules: dbRules,
    taxTyCd: 'B',
    asOfDate: '2026-12-06',
    qty: 2,
    unitPriceMinor: 23200,
    taxInclusive: true,
  });

  assert.equal(calc.rule?.id, 'vat_std_2021');
  assert.equal(calc.rule?.verification_status, 'NEEDS_VERIFICATION');
  assert.equal(calc.totalMinor, 46400);
  assert.equal(calc.taxableMinor, 40000);
  assert.equal(calc.taxMinor, 6400);
  assert.equal(calc.taxableMinor + calc.taxMinor, calc.totalMinor);
});

test('buildSalePostingFromNormalizedRows and buildRestockPostingFromNormalizedRows produce balanced erpAccounting journals', () => {
  const saleHeader = normalizePushRow({
    table: 'vendor_sales',
    businessId: 'biz_1',
    allowedBranchIds: ['main'],
    rawRow: {
      id: 'rcpt_300',
      receipt_no: 'MZ-20261206-CC',
      sale_date: '2026-12-06',
      payment_method: 'split',
      cash_amount_minor: 20000,
      mpesa_amount_minor: 26400,
      taxable_amount_minor: 40000,
      tax_amount_minor: 6400,
      total_minor: 46400,
      profit_minor: 10400,
    },
    nextRev: 3,
    nowIso: '2026-12-06T10:00:00Z',
    isDelete: false,
  }).row as NormalizedSaleRow;

  const saleLine = normalizePushRow({
    table: 'vendor_sale_lines',
    businessId: 'biz_1',
    allowedBranchIds: ['main'],
    rawRow: {
      id: 'sl_300',
      sale_id: 'rcpt_300',
      sku_id: 'sku_1',
      sku_name: 'Cooking Oil 1L',
      qty: 2,
      unit_price_minor: 23200,
      cost_price_minor: 18000,
      tax_ty_cd: 'B',
      taxable_amount_minor: 40000,
      tax_amount_minor: 6400,
      total_minor: 46400,
      profit_minor: 10400,
    },
    nextRev: 3,
    nowIso: '2026-12-06T10:00:00Z',
    isDelete: false,
  }).row as NormalizedSaleLineRow;

  const salePosting = buildSalePostingFromNormalizedRows({
    journalId: 'j_sync_sale_300',
    businessId: 'biz_1',
    businessType: 'Shopping',
    saleHeader,
    saleLines: [saleLine],
  });

  assert.ok(salePosting.entry);
  assert.equal(salePosting.debitMinor, salePosting.creditMinor);
  assert.equal(kesToMinor(salePosting.entry.total_debit_kes), salePosting.debitMinor);

  const restockHeader = normalizePushRow({
    table: 'vendor_restocks',
    businessId: 'biz_1',
    allowedBranchIds: ['main'],
    rawRow: {
      id: 'rst_300',
      supplier: 'Pwani Oil',
      expense_mode: 'resale_stock',
      payment_status: 'credit',
      paid: false,
      vat_eligible: true,
      input_vat_amount_minor: 32000,
      total_cost_minor: 232000,
      restock_date: '2026-12-06',
    },
    nextRev: 4,
    nowIso: '2026-12-06T10:00:00Z',
    isDelete: false,
  }).row as NormalizedRestockRow;

  const restockLine = normalizePushRow({
    table: 'vendor_restock_lines',
    businessId: 'biz_1',
    allowedBranchIds: ['main'],
    rawRow: {
      id: 'rst_300',
      restock_id: 'rst_300',
      sku_id: 'sku_1',
      item_name: 'Cooking Oil 1L',
      category: 'Pantry & Kitchen',
      qty: 10,
      unit_cost_minor: 23200,
      total_cost_minor: 232000,
      vat_eligible: true,
      input_vat_amount_minor: 32000,
    },
    nextRev: 4,
    nowIso: '2026-12-06T10:00:00Z',
    isDelete: false,
  }).row as NormalizedRestockLineRow;

  const restockPosting = buildRestockPostingFromNormalizedRows({
    journalId: 'j_sync_rst_300',
    businessId: 'biz_1',
    restockHeader,
    restockLines: [restockLine],
  });

  assert.ok(restockPosting.entry);
  assert.equal(restockPosting.debitMinor, restockPosting.creditMinor);
  assert.equal(kesToMinor(restockPosting.entry.total_credit_kes), restockPosting.creditMinor);
});
