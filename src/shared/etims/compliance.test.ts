import assert from 'node:assert/strict';
import test from 'node:test';
import { prepareJournalPosting } from '../accounting/posting.ts';
import { seedChartOfAccountsForBusiness } from '../erpAccounting.ts';
import { seedTaxCoaAccounts, type TaxRateRow } from '../tax/engine.ts';
import {
  assertValidSubmissionTransition,
  buildBuyerInitiatedTrnsPurchasePayload,
  buildEtimsStockMovementJournalInput,
  buildKraStockIoPayload,
  buildKraStockMasterPayload,
  buildReverseInvoiceJournalInput,
  calculateReverseInvoiceMinor,
  computeMovementCostMinor,
  computeNextRetryIso,
  getEtimsComplianceBadge,
  normalizeSubmissionStatus,
  reconcileEtimsSubmissionsAgainstLedger,
} from './compliance.ts';

const TEST_BIZ = 'biz_etims_test';
const TEST_COA = [...seedChartOfAccountsForBusiness(TEST_BIZ, 'Shopping'), ...seedTaxCoaAccounts(TEST_BIZ)].map((a) => ({
  ...a,
  is_system: 1,
  active: 1,
  is_postable: a.is_postable !== false ? 1 : 0,
}));

function makeTaxRate(overrides: Partial<TaxRateRow>): TaxRateRow {
  return {
    id: 'tr_test',
    business_id: TEST_BIZ,
    jurisdiction_id: 'jur_ke',
    tax_category_id: 'tcat_vat_std',
    rule_version: 'ke-vat-v1-2026-01-01',
    rate_bps: 1600,
    specific_minor_per_unit: 0,
    calculation_method: 'PERCENTAGE',
    compound_on_excise: 0,
    effective_from: '2026-01-01',
    effective_to: null,
    verification_status: 'VERIFIED',
    active: 1,
    note: null,
    ...overrides,
  };
}

test('getEtimsComplianceBadge strictly denies Tax Invoice label until KRA status is accepted with cuInvcNo', () => {
  // Queued offline -> NEVER compliant tax invoice
  const queued = getEtimsComplianceBadge({
    mode: 'oscu',
    status: 'pending_oscu',
    queuedOffline: true,
    rcptTyCd: 'S',
  });
  assert.equal(queued.canonicalStatus, 'queued');
  assert.equal(queued.isCompliantTaxInvoice, false);
  assert.equal(queued.isProvisionalOffline, true);
  assert.match(queued.documentTitle, /PROVISIONAL/i);
  assert.match(queued.bannerText, /NOT A COMPLIANT TAX INVOICE/i);

  // Sent / retrying / rejected -> NEVER compliant
  for (const st of ['sent', 'retrying', 'rejected', 'failed'] as const) {
    const res = getEtimsComplianceBadge({
      mode: 'oscu',
      status: st,
      cuInvcNo: 'SDC01/44',
      rcptTyCd: 'S',
    });
    assert.equal(res.isCompliantTaxInvoice, false);
    assert.equal(res.isProvisionalOffline, true);
  }

  // Accepted WITHOUT cuInvcNo -> still NOT compliant
  const missingCu = getEtimsComplianceBadge({
    mode: 'oscu',
    status: 'accepted',
    cuInvcNo: '',
    queuedOffline: false,
    rcptTyCd: 'S',
  });
  assert.equal(missingCu.isCompliantTaxInvoice, false);
  assert.equal(missingCu.isProvisionalOffline, true);

  // Accepted WITH cuInvcNo and not queuedOffline -> COMPLIANT TAX INVOICE
  const okSale = getEtimsComplianceBadge({
    mode: 'oscu',
    status: 'fiscalized',
    cuInvcNo: 'KRACU010000123/42',
    queuedOffline: false,
    rcptTyCd: 'S',
  });
  assert.equal(okSale.canonicalStatus, 'accepted');
  assert.equal(okSale.isCompliantTaxInvoice, true);
  assert.equal(okSale.isProvisionalOffline, false);
  assert.equal(okSale.documentTitle, 'COMPLIANT KRA TAX INVOICE');

  // Accepted Credit Note WITH cuInvcNo -> KRA COMPLIANT CREDIT NOTE
  const okCn = getEtimsComplianceBadge({
    mode: 'vscu',
    status: 'accepted',
    cuInvcNo: 'KRACU010000123/43',
    queuedOffline: false,
    rcptTyCd: 'R',
  });
  assert.equal(okCn.isCompliantTaxInvoice, true);
  assert.equal(okCn.documentTitle, 'KRA COMPLIANT CREDIT NOTE');
});

test('Submission status normalization, state transitions, and retry backoff scheduling', () => {
  assert.equal(normalizeSubmissionStatus('QUEUED_OFFLINE'), 'queued');
  assert.equal(normalizeSubmissionStatus('pending_oscu'), 'queued');
  assert.equal(normalizeSubmissionStatus('fiscalized'), 'accepted');
  assert.equal(normalizeSubmissionStatus('failed'), 'rejected');
  assert.equal(normalizeSubmissionStatus('retrying'), 'retrying');
  assert.equal(normalizeSubmissionStatus('sent'), 'sent');

  assertValidSubmissionTransition('queued', 'sent');
  assertValidSubmissionTransition('sent', 'accepted');
  assertValidSubmissionTransition('sent', 'retrying');
  assertValidSubmissionTransition('retrying', 'rejected');
  assertValidSubmissionTransition('rejected', 'queued');
  assert.throws(() => assertValidSubmissionTransition('accepted', 'rejected'));

  const retry1 = computeNextRetryIso(1, 60, Date.parse('2026-12-01T10:00:00.000Z'));
  const retry3 = computeNextRetryIso(3, 60, Date.parse('2026-12-01T10:00:00.000Z'));
  assert.equal(retry1, '2026-12-01T10:01:00.000Z');
  assert.equal(retry3, '2026-12-01T10:04:00.000Z');
});

test('Buyer-Initiated & Reverse Invoice minor-unit calculation and balanced journal posting via engine', () => {
  const vatRate = makeTaxRate({ rate_bps: 1600, verification_status: 'VERIFIED' });
  const whtRate = makeTaxRate({
    id: 'tr_wht',
    tax_category_id: 'tcat_wht',
    rule_version: 'ke-wht-v1',
    rate_bps: 500,
    verification_status: 'VERIFIED',
  });

  // 1) Tax-exclusive Buyer-Initiated invoice: 10 bags @ KES 1,000.00 = 100,000 minor + 16% VAT (16,000 minor) - 5% WHT (5,000 minor)
  const biCalc = calculateReverseInvoiceMinor({
    invoiceType: 'BUYER_INITIATED',
    txDate: '2026-12-03',
    vatRateRow: vatRate,
    whtRateRow: whtRate,
    taxInclusive: false,
    lines: [{ sku_id: 'sku_maize', item_nm: 'Dry Maize 90kg', qty: 10, unit_price_minor: 10_000 }],
  });

  assert.equal(biCalc.taxable_minor, 100_000);
  assert.equal(biCalc.tax_minor, 16_000);
  assert.equal(biCalc.wht_minor, 5_000);
  assert.equal(biCalc.total_minor, 116_000);
  assert.equal(biCalc.net_payable_minor, 111_000);
  assert.equal(biCalc.verification_status, 'VERIFIED');

  const biJournalInput = buildReverseInvoiceJournalInput({
    businessId: TEST_BIZ,
    branchId: 'main',
    invoiceId: 'rev_bi_1',
    invoiceNo: 'BI-2026-001',
    supplierName: 'Wanjiku Smallholder Farm',
    settlementMode: 'MPESA',
    calculation: biCalc,
    isStockPurchase: true,
    isVatClaimable: true,
    actorUid: 'u_owner',
  });

  const biValidated = prepareJournalPosting({
    input: biJournalInput,
    idempotencyKey: 'idem_bi_1',
    coa: TEST_COA,
  });
  assert.equal(biValidated.total_debit_minor, biValidated.total_credit_minor);
  assert.equal(biValidated.total_debit_minor, 116_000);

  // 2) Reverse-charge invoice: self-assessed Output VAT (2100) + claimable Input VAT (1350) + AP Payable (2010)
  const rcCalc = calculateReverseInvoiceMinor({
    invoiceType: 'REVERSE_INVOICE',
    txDate: '2026-12-03',
    vatRateRow: vatRate,
    whtRateRow: null,
    taxInclusive: false,
    lines: [{ item_nm: 'Artisanal Timber', qty: 5, unit_price_minor: 20_000 }],
  });
  assert.equal(rcCalc.taxable_minor, 100_000);
  assert.equal(rcCalc.tax_minor, 16_000);

  const rcJournalInput = buildReverseInvoiceJournalInput({
    businessId: TEST_BIZ,
    branchId: 'main',
    invoiceId: 'rev_rc_1',
    invoiceNo: 'RI-2026-001',
    supplierName: 'Kamau Sawmill',
    settlementMode: 'AP_CREDIT',
    calculation: rcCalc,
    isStockPurchase: true,
    isVatClaimable: true,
  });
  const rcValidated = prepareJournalPosting({
    input: rcJournalInput,
    idempotencyKey: 'idem_rc_1',
    coa: TEST_COA,
  });
  assert.equal(rcValidated.total_debit_minor, rcValidated.total_credit_minor);
  assert.equal(rcValidated.total_debit_minor, 116_000);

  // Unverified placeholder rate (0 bps NEEDS_VERIFICATION) preserves zero tax and flags verification_status
  const unverifiedCalc = calculateReverseInvoiceMinor({
    invoiceType: 'BUYER_INITIATED',
    txDate: '2026-12-03',
    vatRateRow: makeTaxRate({ rate_bps: 0, verification_status: 'NEEDS_VERIFICATION' }),
    lines: [{ item_nm: 'Local Beans', qty: 2, unit_price_minor: 50_000 }],
  });
  assert.equal(unverifiedCalc.tax_minor, 0);
  assert.equal(unverifiedCalc.verification_status, 'NEEDS_VERIFICATION');

  // KRA trnsPurchase payload formatting check
  const kraPurch = buildBuyerInitiatedTrnsPurchasePayload({
    tin: 'P051234567A',
    bhfId: '00',
    invcNo: 77,
    supplierName: 'Kamau Sawmill',
    supplierIdNo: '29981122',
    invoiceType: 'BUYER_INITIATED',
    taxTyCd: 'B',
    calc: biCalc,
  });
  assert.equal(kraPurch.invcNo, 77);
  assert.equal(kraPurch.totTaxblAmt, 1000);
  assert.equal(kraPurch.totTaxAmt, 160);
  assert.equal(kraPurch.totAmt, 1160);
});

test('KRA Stock Master, StockIO movement math, and balanced shrinkage journal posting', () => {
  const master = buildKraStockMasterPayload({
    tin: 'P051234567A',
    bhfId: '00',
    sku: {
      sku_code: 'SUGAR-2KG',
      name: 'Kabras Sugar 2kg',
      category: 'Shopping',
      unit: 'bag',
      tax_ty_cd: 'B',
      item_cls_cd: '50161509',
    },
    currentQtyMilli: 12_500, // 12.500 units
    dftPrcMinor: 34_800, // KES 348.00
  });
  assert.equal(master.saveStockMasterPayload.rsdQty, 12.5);
  assert.equal(master.saveItemPayload.dftPrc, 348);

  const costMinor = computeMovementCostMinor(2_500, 20_000); // 2.5 units @ KES 200.00 = KES 500.00 (50,000 minor)
  assert.equal(costMinor, 50_000);

  const stockIoPayload = buildKraStockIoPayload({
    tin: 'P051234567A',
    bhfId: '00',
    sarNo: 14,
    sarTyCd: '15', // Spoilage / Damaged Write-off
    ocrnDt: '2026-12-04',
    itemCd: master.itemCd,
    itemNm: 'Kabras Sugar 2kg',
    qtyMilli: -2_500,
    unitCostMinor: 20_000,
    taxblMinor: costMinor,
    taxMinor: 0,
    totMinor: costMinor,
  });
  assert.equal(stockIoPayload.sarTyCd, '15');
  assert.equal(stockIoPayload.totAmt, 500);

  const spoilJournal = buildEtimsStockMovementJournalInput({
    businessId: TEST_BIZ,
    branchId: 'main',
    movementId: 'stk_mv_15',
    ocrnDt: '2026-12-04',
    sarTyCd: '15',
    itemNm: 'Kabras Sugar 2kg',
    costValueMinor: costMinor,
  });
  assert.ok(spoilJournal);
  const validatedSpoil = prepareJournalPosting({
    input: spoilJournal,
    idempotencyKey: 'idem_spoil_15',
    coa: TEST_COA,
  });
  assert.equal(validatedSpoil.total_debit_minor, validatedSpoil.total_credit_minor);
  assert.equal(validatedSpoil.total_debit_minor, 50_000);

  // Stocktake surplus (06) debits Inventory 1300 and credits Shrinkage recovery 5105
  const gainJournal = buildEtimsStockMovementJournalInput({
    businessId: TEST_BIZ,
    branchId: 'main',
    movementId: 'stk_mv_06',
    ocrnDt: '2026-12-04',
    sarTyCd: '06',
    itemNm: 'Kabras Sugar 2kg',
    costValueMinor: 20_000,
  });
  assert.ok(gainJournal);
  const validatedGain = prepareJournalPosting({
    input: gainJournal,
    idempotencyKey: 'idem_gain_06',
    coa: TEST_COA,
  });
  assert.equal(validatedGain.total_debit_minor, validatedGain.total_credit_minor);
  assert.equal(validatedGain.total_debit_minor, 20_000);
});

test('reconcileEtimsSubmissionsAgainstLedger tracks accepted, provisional pending, rejected, and variance in minor units', () => {
  const report = reconcileEtimsSubmissionsAgainstLedger({
    periodYm: '2026-12',
    ledgerRows: [
      { source_id: 'rcpt_1', receipt_no: 'MZ-001', tx_date: '2026-12-01', doc_type: 'POS_SALE', direction: 'OUTPUT', taxable_minor: 100_000, tax_minor: 16_000, total_minor: 116_000 },
      { source_id: 'rcpt_2', receipt_no: 'MZ-002', tx_date: '2026-12-02', doc_type: 'POS_SALE', direction: 'OUTPUT', taxable_minor: 50_000, tax_minor: 8_000, total_minor: 58_000 },
      { source_id: 'rcpt_3', receipt_no: 'MZ-003', tx_date: '2026-12-03', doc_type: 'POS_SALE', direction: 'OUTPUT', taxable_minor: 25_000, tax_minor: 4_000, total_minor: 29_000 },
      { source_id: 'rcpt_4', receipt_no: 'MZ-004', tx_date: '2026-12-04', doc_type: 'POS_SALE', direction: 'OUTPUT', taxable_minor: 10_000, tax_minor: 1_600, total_minor: 11_600 },
    ],
    submissions: [
      { id: 'sub_1', receipt_id: 'rcpt_1', receipt_no: 'MZ-001', invc_no: 1, doc_kind: 'POS_SALE', rcpt_ty_cd: 'S', status: 'accepted', cu_invc_no: 'CU/1', sales_date: '2026-12-01', taxable_minor: 100_000, tax_minor: 16_000, total_minor: 116_000 },
      { id: 'sub_2', receipt_id: 'rcpt_2', receipt_no: 'MZ-002', invc_no: 2, doc_kind: 'POS_SALE', rcpt_ty_cd: 'S', status: 'queued', cu_invc_no: null, sales_date: '2026-12-02', taxable_minor: 50_000, tax_minor: 8_000, total_minor: 58_000 },
      { id: 'sub_3', receipt_id: 'rcpt_3', receipt_no: 'MZ-003', invc_no: 3, doc_kind: 'POS_SALE', rcpt_ty_cd: 'S', status: 'rejected', cu_invc_no: null, sales_date: '2026-12-03', taxable_minor: 25_000, tax_minor: 4_000, total_minor: 29_000, rejection_reason: '912: Invalid buyer PIN' },
    ],
  });

  assert.equal(report.accepted_count, 1);
  assert.equal(report.queued_or_retrying_count, 1);
  assert.equal(report.rejected_count, 1);
  assert.equal(report.matched_accepted_count, 1);
  assert.equal(report.ledger_only_count, 1);
  assert.equal(report.ledger_output_tax_minor, 29_600);
  assert.equal(report.accepted_etims_tax_minor, 16_000);
  assert.equal(report.provisional_pending_tax_minor, 8_000);
  assert.equal(report.rejected_etims_tax_minor, 4_000);
  assert.equal(report.accepted_vs_ledger_variance_minor, 13_600);
});
