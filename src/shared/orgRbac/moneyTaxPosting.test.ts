import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildSaleLineWithEffectiveTaxRule,
  buildSalePostingFromNormalizedRows,
} from '../businessSync/syncEngine.ts';
import {
  assertBalancedJournalLines,
  buildBalancedJournalEntry,
  buildJournalForCreditNote,
  buildJournalForDeniPayment,
  buildJournalForPosSalesBatch,
} from '../erpAccounting.ts';
import {
  computeLineTaxMinor,
  kesToMinor,
  minorToKes,
  resolveEffectiveTaxRule,
  type TaxRateRuleRow,
} from '../migration/normalizeVendorState.ts';
import { buildOfflineSaleWithEffectiveTaxAndPosting } from '../offlineSync/offlineSalePosting.ts';

const EFFECTIVE_TAX_RULES: TaxRateRuleRow[] = [
  {
    id: 'vat_std_legacy',
    tax_ty_cd: 'B',
    rate_bps: 1400,
    effective_from: '2020-04-01',
    effective_to: '2020-12-31',
    verification_status: 'VERIFIED',
  },
  {
    id: 'vat_std_current',
    tax_ty_cd: 'B',
    rate_bps: 1600,
    effective_from: '2021-01-01',
    effective_to: null,
    verification_status: 'NEEDS_VERIFICATION',
  },
  {
    id: 'vat_zero',
    tax_ty_cd: 'C',
    rate_bps: 0,
    effective_from: '2020-01-01',
    effective_to: null,
    verification_status: 'NEEDS_VERIFICATION',
  },
];

test('money minor-unit conversion round-trips cleanly without float drift', () => {
  assert.equal(kesToMinor(125.5), 12550);
  assert.equal(kesToMinor(19.99), 1999);
  assert.equal(kesToMinor(-42.15), -4215);
  assert.equal(minorToKes(12550), 125.5);
  assert.equal(minorToKes(1999), 19.99);
});

test('effective-dated database tax rules select the rule active on sale_date', () => {
  const legacyRule = resolveEffectiveTaxRule(EFFECTIVE_TAX_RULES, 'B', '2020-08-15');
  assert.equal(legacyRule?.id, 'vat_std_legacy');
  assert.equal(legacyRule?.rate_bps, 1400);

  const currentRule = resolveEffectiveTaxRule(EFFECTIVE_TAX_RULES, 'B', '2026-05-01');
  assert.equal(currentRule?.id, 'vat_std_current');
  assert.equal(currentRule?.rate_bps, 1600);
  assert.equal(currentRule?.verification_status, 'NEEDS_VERIFICATION');

  const futurePreLaunch = resolveEffectiveTaxRule(EFFECTIVE_TAX_RULES, 'B', '2019-12-31');
  assert.equal(futurePreLaunch, null);
});

test('tax calculation computes exact integer minor units for inclusive and exclusive lines', () => {
  const inclusive = computeLineTaxMinor({
    qty: 2,
    unitPriceMinor: 11600,
    rateBps: 1600,
    taxInclusive: true,
  });
  assert.equal(inclusive.totalMinor, 23200);
  assert.equal(inclusive.taxableMinor, 20000);
  assert.equal(inclusive.taxMinor, 3200);

  const exclusive = buildSaleLineWithEffectiveTaxRule({
    taxRules: EFFECTIVE_TAX_RULES,
    taxTyCd: 'B',
    asOfDate: '2026-05-01',
    qty: 1,
    unitPriceMinor: 10000,
    taxInclusive: false,
  });
  assert.equal(exclusive.taxableMinor, 10000);
  assert.equal(exclusive.taxMinor, 1600);
  assert.equal(exclusive.totalMinor, 11600);
});

test('POS sale, offline sync sale, credit note, and deni journals are balanced and carry entity/branch scope', () => {
  const offlinePosted = buildOfflineSaleWithEffectiveTaxAndPosting({
    sale: {
      sale_id: 'rcpt_101',
      sale_uuid: 'uuid-101',
      business_id: 'biz_1',
      legal_entity_id: 'ent_biz_1',
      branch_id: 'br_westlands',
      receipt_no: 'MZ-101',
      sale_date: '2026-05-01',
      payment_method: 'mpesa',
      lines: [
        {
          sku_id: 'sku_milk',
          sku_name: 'Fresh Milk 500ml',
          qty: 2,
          unit_price_minor: 11600,
          cost_price_minor: 8000,
          tax_ty_cd: 'B',
          tax_inclusive: true,
        },
      ],
    },
    taxRules: EFFECTIVE_TAX_RULES,
    journalId: 'j_pos_101',
    createdBy: 'cashier_1',
    nowIso: '2026-05-01T10:00:00.000Z',
  });

  assert.ok(offlinePosted.entry);
  assert.equal(offlinePosted.debitMinor, offlinePosted.creditMinor);
  assert.equal(offlinePosted.entry.total_debit_kes, offlinePosted.entry.total_credit_kes);
  assert.equal(offlinePosted.entry.legal_entity_id, 'ent_biz_1');
  assert.equal(offlinePosted.entry.branch_id, 'br_westlands');
  assert.equal(offlinePosted.saleHeader.legal_entity_id, 'ent_biz_1');
  assert.equal(offlinePosted.saleHeader.branch_id, 'br_westlands');

  const reposted = buildSalePostingFromNormalizedRows({
    journalId: 'j_pos_101_sync',
    businessId: 'biz_1',
    legalEntityId: 'ent_biz_1',
    saleHeader: offlinePosted.saleHeader,
    saleLines: offlinePosted.saleLines,
  });
  assert.ok(reposted.entry);
  assert.equal(reposted.debitMinor, reposted.creditMinor);
  assert.equal(reposted.entry.legal_entity_id, 'ent_biz_1');
  assert.equal(reposted.entry.branch_id, 'br_westlands');

  const posBatch = buildJournalForPosSalesBatch({
    journalId: 'j_batch_1',
    businessId: 'biz_1',
    legalEntityId: 'ent_biz_1',
    branchId: 'br_westlands',
    entryDate: '2026-05-01',
    receiptId: 'rcpt_102',
    receiptNo: 'MZ-102',
    sales: [
      {
        id: 'sale_ln_1',
        sku_id: 'sku_bread',
        sku_name: 'Bread 400g',
        qty: 1,
        unit_price: 65,
        cost_price: 50,
        total: 65,
        profit: 15,
        channel: 'pos',
        date: '2026-05-01',
        payment_method: 'cash',
        paid: true,
        tax_amount: 0,
      },
    ],
  });
  assert.ok(posBatch);
  assert.equal(posBatch.total_debit_kes, posBatch.total_credit_kes);
  assert.equal(posBatch.legal_entity_id, 'ent_biz_1');
  assert.equal(posBatch.branch_id, 'br_westlands');

  const creditNote = buildJournalForCreditNote({
    journalId: 'j_cn_1',
    businessId: 'biz_1',
    legalEntityId: 'ent_biz_1',
    branchId: 'br_westlands',
    entryDate: '2026-05-02',
    cnReceiptId: 'cn_1',
    cnReceiptNo: 'CN-101',
    restockInventory: true,
    cnSales: [
      {
        id: 'sale_cn_ln_1',
        sku_id: 'sku_milk',
        sku_name: 'Fresh Milk 500ml',
        qty: 1,
        unit_price: 116,
        cost_price: 80,
        total: 116,
        profit: 36,
        channel: 'pos',
        date: '2026-05-02',
        payment_method: 'cash',
        paid: true,
        rcpt_ty_cd: 'R',
        tax_amount: 16,
      },
    ],
  });
  assert.ok(creditNote);
  assert.equal(creditNote.total_debit_kes, creditNote.total_credit_kes);
  assert.equal(creditNote.branch_id, 'br_westlands');

  const deni = buildJournalForDeniPayment({
    journalId: 'j_deni_1',
    businessId: 'biz_1',
    legalEntityId: 'ent_biz_1',
    branchId: 'br_westlands',
    entryDate: '2026-05-03',
    saleId: 'rcpt_100',
    amountKes: 500,
    method: 'mpesa',
  });
  assert.ok(deni);
  assert.equal(deni.total_debit_kes, 500);
  assert.equal(deni.total_credit_kes, 500);
  assert.equal(deni.legal_entity_id, 'ent_biz_1');
});

test('erpAccounting rejects unbalanced journal postings', () => {
  assert.throws(
    () =>
      assertBalancedJournalLines([
        { account_code: '1010', debit_kes: 100, credit_kes: 0 },
        { account_code: '4010', debit_kes: 0, credit_kes: 90 },
      ]),
    /Unbalanced journal entry/
  );

  const balanced = buildBalancedJournalEntry({
    id: 'j_bal_1',
    business_id: 'biz_1',
    legal_entity_id: 'ent_biz_1',
    branch_id: 'main',
    entry_date: '2026-05-01',
    source_type: 'MANUAL',
    memo: 'Opening float',
    lines: [
      { account_code: '1010', debit_kes: 2500, credit_kes: 0 },
      { account_code: '3010', debit_kes: 0, credit_kes: 2500 },
    ],
  });
  assert.equal(balanced.total_debit_kes, 2500);
  assert.equal(balanced.total_credit_kes, 2500);
});
