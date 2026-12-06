import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildJournalForCreditNote,
  buildJournalForDeniPayment,
} from '../erpAccounting.ts';
import type { VendorRestockPurchase, VendorSale } from '../types.ts';
import {
  computeLineTaxMinor,
  kesToMinor,
  minorToKes,
  normalizeVendorStateToRows,
  resolveEffectiveTaxRule,
  verifyNormalizedRestockPosting,
  verifyNormalizedSalePosting,
  type TaxRateRuleRow,
} from './normalizeVendorState.ts';

test('kesToMinor and minorToKes convert decimal money to exact integer minor units', () => {
  assert.equal(kesToMinor(19.99), 1999);
  assert.equal(kesToMinor(0.1 + 0.2), 30);
  assert.equal(kesToMinor(-250.55), -25055);
  assert.equal(kesToMinor(undefined), 0);
  assert.equal(minorToKes(1999), 19.99);
  assert.equal(minorToKes(-25055), -250.55);
});

test('resolveEffectiveTaxRule picks effective-dated DB rows and computeLineTaxMinor keeps taxable + tax === total', () => {
  const rules: TaxRateRuleRow[] = [
    {
      id: 'rule_b_old',
      tax_ty_cd: 'B',
      rate_bps: 1400,
      effective_from: '2020-04-01',
      effective_to: '2020-12-31',
      verification_status: 'NEEDS_VERIFICATION',
    },
    {
      id: 'rule_b_cur',
      tax_ty_cd: 'B',
      rate_bps: 1600,
      effective_from: '2021-01-01',
      effective_to: null,
      verification_status: 'NEEDS_VERIFICATION',
    },
    {
      id: 'rule_e_cur',
      tax_ty_cd: 'E',
      rate_bps: 800,
      effective_from: '2023-07-01',
      effective_to: null,
      verification_status: 'NEEDS_VERIFICATION',
    },
  ];

  const oldRule = resolveEffectiveTaxRule(rules, 'B', '2020-06-15');
  assert.equal(oldRule?.id, 'rule_b_old');
  assert.equal(oldRule?.rate_bps, 1400);
  assert.equal(oldRule?.verification_status, 'NEEDS_VERIFICATION');

  const curRule = resolveEffectiveTaxRule(rules, 'B', '2026-12-06');
  assert.equal(curRule?.id, 'rule_b_cur');
  assert.equal(curRule?.rate_bps, 1600);

  const missingFuture = resolveEffectiveTaxRule(rules, 'E', '2022-01-01');
  assert.equal(missingFuture, null);

  const inclusive = computeLineTaxMinor({
    qty: 3,
    unitPriceMinor: 11600,
    rateBps: curRule!.rate_bps,
    taxInclusive: true,
  });
  assert.equal(inclusive.totalMinor, 34800);
  assert.equal(inclusive.taxableMinor, 30000);
  assert.equal(inclusive.taxMinor, 4800);
  assert.equal(inclusive.taxableMinor + inclusive.taxMinor, inclusive.totalMinor);

  const exclusive = computeLineTaxMinor({
    qty: 2,
    unitPriceMinor: 10000,
    rateBps: curRule!.rate_bps,
    taxInclusive: false,
  });
  assert.equal(exclusive.taxableMinor, 20000);
  assert.equal(exclusive.taxMinor, 3200);
  assert.equal(exclusive.totalMinor, 23200);
  assert.equal(exclusive.taxableMinor + exclusive.taxMinor, exclusive.totalMinor);
});

test('normalized sale and restock minor-unit rows balance with erpAccounting postings', () => {
  const sales: VendorSale[] = [
    {
      id: 'sl_1',
      receipt_id: 'rcpt_100',
      receipt_no: 'MZ-20261206-AA',
      sku_id: 'sku_1',
      sku_name: 'Maize Meal 2kg',
      qty: 2,
      unit_price: 232,
      cost_price: 180,
      total: 464,
      profit: 104,
      channel: 'pos',
      date: '2026-12-06',
      payment_method: 'split',
      cash_amount: 200,
      mpesa_amount: 264,
      tax_ty_cd: 'B',
      taxable_amount: 400,
      tax_amount: 64,
      rcpt_ty_cd: 'S',
    },
    {
      id: 'sl_2',
      receipt_id: 'rcpt_100',
      receipt_no: 'MZ-20261206-AA',
      sku_id: 'sku_2',
      sku_name: 'Fresh Milk 500ml',
      qty: 1,
      unit_price: 65,
      cost_price: 50,
      total: 65,
      profit: 15,
      channel: 'pos',
      date: '2026-12-06',
      payment_method: 'split',
      cash_amount: 65,
      mpesa_amount: 0,
      tax_ty_cd: 'A',
      taxable_amount: 65,
      tax_amount: 0,
      rcpt_ty_cd: 'S',
    },
  ];

  const restocks: VendorRestockPurchase[] = [
    {
      id: 'rst_1',
      sku_id: 'sku_1',
      item_name: 'Maize Meal 2kg',
      supplier: 'Unga Depot',
      category: 'Groceries',
      qty: 10,
      unit_cost: 180,
      total_cost: 1800,
      date: '2026-12-06',
      payment_status: 'credit',
      paid: false,
      vat_eligible: true,
      input_vat_amount: 248.28,
    },
  ];

  const normalized = normalizeVendorStateToRows({
    businessId: 'biz_1',
    state: { sales, restocks },
    fallbackTimestamp: '2026-12-06T00:00:00Z',
  });

  assert.equal(normalized.sales.length, 1);
  assert.equal(normalized.sale_lines.length, 2);
  assert.equal(normalized.sales[0].total_minor, 52900);
  assert.equal(normalized.sales[0].tax_amount_minor, 6400);
  assert.equal(normalized.sales[0].cash_amount_minor, 26500);
  assert.equal(normalized.sales[0].mpesa_amount_minor, 26400);
  assert.equal(normalized.restocks[0].total_cost_minor, 180000);
  assert.equal(normalized.restocks[0].input_vat_amount_minor, 24828);

  const salePosting = verifyNormalizedSalePosting({
    journalId: 'j_sale_100',
    businessId: 'biz_1',
    businessType: 'Shopping',
    entryDate: '2026-12-06',
    receiptId: 'rcpt_100',
    receiptNo: 'MZ-20261206-AA',
    sales,
  });
  assert.ok(salePosting.entry);
  assert.equal(salePosting.debitMinor, salePosting.creditMinor);

  const restockPosting = verifyNormalizedRestockPosting({
    journalId: 'j_rst_1',
    businessId: 'biz_1',
    entryDate: '2026-12-06',
    restocks,
  });
  assert.ok(restockPosting.entry);
  assert.equal(restockPosting.debitMinor, restockPosting.creditMinor);

  const creditNote = buildJournalForCreditNote({
    journalId: 'j_cn_1',
    businessId: 'biz_1',
    entryDate: '2026-12-06',
    cnReceiptId: 'cn_100',
    cnReceiptNo: 'CN-100',
    cnSales: [{ ...sales[0], rcpt_ty_cd: 'R', payment_method: 'cash' }],
    restockInventory: true,
  });
  assert.ok(creditNote);
  assert.equal(kesToMinor(creditNote.total_debit_kes), kesToMinor(creditNote.total_credit_kes));

  const deniRepayment = buildJournalForDeniPayment({
    journalId: 'j_deni_1',
    businessId: 'biz_1',
    entryDate: '2026-12-06',
    saleId: 'sl_credit_1',
    amountKes: 529,
    method: 'mpesa',
  });
  assert.ok(deniRepayment);
  assert.equal(kesToMinor(deniRepayment.total_debit_kes), kesToMinor(deniRepayment.total_credit_kes));
});
