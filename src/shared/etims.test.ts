import assert from 'node:assert/strict';
import test from 'node:test';
import { BUSINESS_VERTICALS } from './businessVerticals.ts';
import {
  ETIMS_TAX_TYPE_LABELS,
  ETIMS_VERTICAL_DEFAULTS,
  buildKraQrVerificationUrl,
  buildSaveItemPayload,
  buildSaveTrnsSalesOsdcPayload,
  calculateEtimsLineTax,
  calculateEtimsReceiptTotals,
  effectiveTaxTypeForSku,
  formatKraDateAndTime,
  formatKraHyphenatedCode,
  getKraRefundReasonSpec,
  isValidKraPin,
  mapPaymentMethodToKraCode,
  resolveSplitPrimaryKraCode,
  roundHalfUp2,
} from './etims.ts';
import {
  decryptEtimsCmcKey,
  encryptEtimsCmcKey,
  findDuplicatePaymentReference,
  maskEtimsCmcKey,
  sanitizeBankSettlementStatus,
  sanitizeBankTransferRail,
  sanitizeCaptureMode,
  sanitizePublicEtimsConfig,
  sanitizeSalePaymentMethod,
} from './etimsCrypto.ts';
import {
  buildCbkKeQrPayload,
  buildStaticMpesaQrPayload,
  computeEmvCrc16Ccitt,
  parseDarajaC2bWebhook,
} from './darajaCrypto.ts';
import {
  computeCashDenominationsTotal,
  formatZReportWhatsAppDigest,
  summarizeBusiness,
  summarizeElaborateZReport,
  summarizeShiftPayments,
} from './summaryCore.ts';
import type {
  C2bPoolTransaction,
  PosAuditEvent,
  RegisterShift,
  ShiftCashMovement,
  VendorRestockPurchase,
  VendorSale,
  VendorSku,
} from './types.ts';

test('roundHalfUp2 and calculateEtimsLineTax maintain 2-decimal precision and KRA taxblAmt + taxAmt === totAmt invariant', () => {
  assert.equal(roundHalfUp2(10.005), 10.01);
  assert.equal(roundHalfUp2(99.994), 99.99);
  assert.equal(roundHalfUp2(-12.345), -12.35);

  // VAT 16% inclusive (Band B)
  const incB = calculateEtimsLineTax({ qty: 3, unitPrice: 116, taxTyCd: 'B', taxInclusive: true });
  assert.equal(incB.totAmt, 348);
  assert.equal(incB.taxblAmt, 300);
  assert.equal(incB.taxAmt, 48);
  assert.equal(roundHalfUp2(incB.taxblAmt + incB.taxAmt), incB.totAmt);

  // Odd shilling inclusive price where rounding precision matters
  const oddB = calculateEtimsLineTax({ qty: 1, unitPrice: 199, taxTyCd: 'B', taxInclusive: true });
  assert.equal(oddB.totAmt, 199);
  assert.equal(roundHalfUp2(oddB.taxblAmt + oddB.taxAmt), oddB.totAmt);

  // Tax-exclusive 16%
  const excB = calculateEtimsLineTax({ qty: 2, unitPrice: 500, taxTyCd: 'B', taxInclusive: false });
  assert.equal(excB.taxblAmt, 1000);
  assert.equal(excB.taxAmt, 160);
  assert.equal(excB.totAmt, 1160);

  // Band E Special 8%
  const incE = calculateEtimsLineTax({ qty: 1, unitPrice: 108, taxTyCd: 'E', taxInclusive: true });
  assert.equal(incE.taxblAmt, 100);
  assert.equal(incE.taxAmt, 8);
  assert.equal(incE.totAmt, 108);

  // Bands A (Exempt), C (Zero-Rated), D (Non-VAT) yield 0 tax
  for (const band of ['A', 'C', 'D'] as const) {
    const line = calculateEtimsLineTax({ qty: 2, unitPrice: 250, taxTyCd: band, taxInclusive: true });
    assert.equal(line.taxAmt, 0);
    assert.equal(line.taxblAmt, 500);
    assert.equal(line.totAmt, 500);
  }

  const receiptTotals = calculateEtimsReceiptTotals([incB, incE]);
  assert.equal(receiptTotals.taxblAmtB, 300);
  assert.equal(receiptTotals.taxAmtB, 48);
  assert.equal(receiptTotals.taxblAmtE, 100);
  assert.equal(receiptTotals.taxAmtE, 8);
  assert.equal(receiptTotals.totTaxblAmt, 400);
  assert.equal(receiptTotals.totTaxAmt, 56);
  assert.equal(receiptTotals.totAmt, 456);
});

test('All 21 business verticals expose KRA eTIMS UNSPSC defaults and respect tax regimes', () => {
  assert.equal(Object.keys(ETIMS_VERTICAL_DEFAULTS).length, 21);
  for (const vertical of BUSINESS_VERTICALS) {
    const def = ETIMS_VERTICAL_DEFAULTS[vertical.id];
    assert.ok(def, `Missing eTIMS defaults for ${vertical.id}`);
    assert.match(def.itemClsCd, /^\d{8}$/);
    assert.ok(['A', 'B', 'C', 'D', 'E'].includes(def.defaultTaxTyCd));
    assert.ok(ETIMS_TAX_TYPE_LABELS[def.defaultTaxTyCd]);
  }
  assert.equal(ETIMS_VERTICAL_DEFAULTS.Energy.defaultTaxTyCd, 'E');
  assert.equal(ETIMS_VERTICAL_DEFAULTS.ISPs.defaultTaxTyCd, 'B');
  assert.equal(ETIMS_VERTICAL_DEFAULTS['Wholesalers & Distributors'].pkgUnitCd, 'CT');
  assert.equal(ETIMS_VERTICAL_DEFAULTS['Wholesalers & Distributors'].defaultTaxTyCd, 'B');
  assert.equal(ETIMS_VERTICAL_DEFAULTS['Agrovet & Farm'].defaultTaxTyCd, 'A');
  assert.equal(ETIMS_VERTICAL_DEFAULTS['Pharmacy & Chemists'].defaultTaxTyCd, 'A');

  // Tax regime overrides SKU band to D for turnover_tax and non_vat
  assert.equal(effectiveTaxTypeForSku({ tax_ty_cd: 'B', category: 'Shopping' }, 'vat_registered'), 'B');
  assert.equal(effectiveTaxTypeForSku({ tax_ty_cd: 'B', category: 'Shopping' }, 'turnover_tax'), 'D');
  assert.equal(effectiveTaxTypeForSku({ tax_ty_cd: 'E', category: 'Utilities & Tools' }, 'non_vat'), 'D');
  assert.equal(effectiveTaxTypeForSku({ category: 'Groceries' }, 'vat_registered'), 'C');
  assert.equal(effectiveTaxTypeForSku({ category: 'Energy' }, 'vat_registered'), 'E');
});

test('KRA PIN validation, QR URL builder, and OSCU saveTrnsSalesOsdc / saveItem payload construction', () => {
  assert.equal(isValidKraPin('P051234567A'), true);
  assert.equal(isValidKraPin('A009876543Z'), true);
  assert.equal(isValidKraPin('12345'), false);

  const qrProd = buildKraQrVerificationUrl('P051234567A', '00', 'ABCD1234SIG', 'production');
  assert.ok(qrProd.startsWith('https://etims.kra.go.ke/common/link/etims/receipt/indexEtimsReceiptData?Data='));
  assert.ok(qrProd.includes('P051234567A00ABCD1234SIG'));

  const qrSbx = buildKraQrVerificationUrl('P051234567A', '1', 'XYZ99', 'sandbox');
  assert.ok(qrSbx.startsWith('https://etims-sbx.kra.go.ke/'));
  assert.ok(qrSbx.includes('P051234567A01XYZ99'));

  assert.equal(mapPaymentMethodToKraCode('cash'), '01');
  assert.equal(mapPaymentMethodToKraCode('credit'), '02');
  assert.equal(mapPaymentMethodToKraCode('card'), '04');
  assert.equal(mapPaymentMethodToKraCode('wallet_qr'), '05');
  assert.equal(mapPaymentMethodToKraCode('bank_transfer'), '06');
  assert.equal(mapPaymentMethodToKraCode('mpesa'), '05');
  assert.equal(mapPaymentMethodToKraCode('split'), '06');
  assert.equal(resolveSplitPrimaryKraCode({ mpesa: 600, wallet: 100 }), '05');
  assert.equal(resolveSplitPrimaryKraCode({ card: 900 }), '04');
  assert.equal(resolveSplitPrimaryKraCode({ bank: 500 }), '06');
  assert.equal(resolveSplitPrimaryKraCode({ card: 900, bank: 100 }), '06');
  assert.equal(resolveSplitPrimaryKraCode({ cash: 500 }), '01');
  assert.equal(resolveSplitPrimaryKraCode({ mpesa: 600, cash: 200 }), '06');
  assert.equal(resolveSplitPrimaryKraCode({}), '06');

  const sku: VendorSku = {
    id: 'sku_unga',
    sku_code: 'UNGA-2KG',
    name: 'Pembe Maize Meal 2kg',
    barcode: '6161100012345',
    category: 'Shopping',
    unit: '2kg',
    cost_price: 145,
    sell_price: 232,
    units_remaining: 25,
    reorder_level: 5,
    published: true,
    updated: '2026-12-03T08:00:00Z',
    tax_ty_cd: 'B',
  };

  const saleBuilt = buildSaveTrnsSalesOsdcPayload({
    tin: 'P051234567A',
    bhfId: '00',
    invcNo: 42,
    rcptTyCd: 'S',
    paymentMethod: 'card',
    salesDateIso: '2026-12-03',
    customerName: 'Wanjiku Corp',
    customerKraPin: 'P059998887K',
    taxInclusive: true,
    lines: [{ sku, qty: 2, unitPrice: 232, taxTyCd: 'B' }],
  });

  assert.equal(saleBuilt.payload.rcptTyCd, 'S');
  assert.equal(saleBuilt.payload.orgInvcNo, 0);
  assert.equal(saleBuilt.payload.pmtTyCd, '04');
  assert.equal(saleBuilt.payload.invcNo, 42);
  assert.equal(saleBuilt.totals.totAmt, 464);
  assert.equal(saleBuilt.totals.taxblAmtB, 400);
  assert.equal(saleBuilt.totals.taxAmtB, 64);

  const cnBuilt = buildSaveTrnsSalesOsdcPayload({
    tin: 'P051234567A',
    bhfId: '00',
    invcNo: 43,
    orgInvcNo: 42,
    rcptTyCd: 'R',
    paymentMethod: 'mpesa',
    salesDateIso: '2026-12-03',
    taxInclusive: true,
    lines: [{ sku, qty: 2, unitPrice: 232, taxTyCd: 'B' }],
  });
  assert.equal(cnBuilt.payload.rcptTyCd, 'R');
  assert.equal(cnBuilt.payload.orgInvcNo, 42);
  assert.equal(cnBuilt.payload.pmtTyCd, '05');

  const itemPayload = buildSaveItemPayload({
    tin: 'P051234567A',
    bhfId: '00',
    sku,
    taxTyCd: 'B',
  });
  assert.equal(itemPayload.taxTyCd, 'B');
  assert.equal(itemPayload.orgnNatCd, 'KE');
  assert.equal(itemPayload.bcd, '6161100012345');
});

test('XChaCha20-Poly1305 eTIMS cmcKey encryption round-trips and sanitizePublicEtimsConfig never exposes plaintext key', () => {
  const secret = 'test_kek_secret_2026';
  const rawCmc = 'KRA-OSCU-CMC-KEY-9988776655';
  const encrypted = encryptEtimsCmcKey(rawCmc, secret);
  assert.ok(encrypted.startsWith('etims_v1:'));
  assert.equal(encrypted.includes(rawCmc), false);
  assert.equal(decryptEtimsCmcKey(encrypted, secret), rawCmc);
  assert.equal(decryptEtimsCmcKey(encrypted, 'wrong_secret'), null);

  const masked = maskEtimsCmcKey(rawCmc);
  assert.ok(masked && masked.endsWith('6655') && !masked.includes('KRA-OSCU'));

  const publicCfg = sanitizePublicEtimsConfig({ mode: 'oscu', tin: 'p051234567a' }, true, masked);
  assert.equal(publicCfg.has_cmc_key, true);
  assert.equal(publicCfg.cmc_key_masked, masked);
  assert.equal(publicCfg.tin, 'P051234567A');
  assert.equal(sanitizeSalePaymentMethod('wallet_qr'), 'wallet_qr');
  assert.equal(sanitizeSalePaymentMethod('unknown_tender', 'cash'), 'cash');
});

test('summarizeBusiness and summarizeShiftPayments calculate VAT payable, TOT, levies, credit notes, and 7 payment channels accurately', () => {
  const skus: VendorSku[] = [
    {
      id: 's1',
      sku_code: 'VAT16',
      name: 'Cooking Oil 2L',
      category: 'Shopping',
      unit: '2L',
      cost_price: 400,
      sell_price: 580,
      units_remaining: 10,
      reorder_level: 2,
      published: true,
      updated: '2026-12-03',
      tax_ty_cd: 'B',
    },
    {
      id: 's2',
      sku_code: 'EXEMPT',
      name: 'School Exercise Book',
      category: 'School',
      unit: 'pc',
      cost_price: 50,
      sell_price: 100,
      units_remaining: 20,
      reorder_level: 5,
      published: true,
      updated: '2026-12-03',
      tax_ty_cd: 'A',
    },
  ];

  const restocks: VendorRestockPurchase[] = [
    {
      id: 'r1',
      sku_id: 's1',
      item_name: 'Cooking Oil 2L',
      supplier: 'Bidco Depot',
      category: 'Shopping',
      qty: 10,
      unit_cost: 464,
      total_cost: 4640, // 4000 base + 640 input VAT
      date: '2026-12-01',
      vat_eligible: true,
      tax_ty_cd: 'B',
    },
  ];

  const sales: VendorSale[] = [
    {
      id: 'sale1',
      receipt_id: 'rcpt_1',
      sku_id: 's1',
      sku_name: 'Cooking Oil 2L',
      qty: 10,
      unit_price: 580,
      cost_price: 400,
      total: 5800, // 5000 base + 800 output VAT
      profit: 1800,
      channel: 'manual',
      date: '2026-12-03',
      payment_method: 'card',
      card_amount: 5800,
      tax_ty_cd: 'B',
      taxable_amount: 5000,
      tax_amount: 800,
      rcpt_ty_cd: 'S',
      etims: {
        mode: 'oscu',
        status: 'fiscalized',
        tin: 'P051234567A',
        bhf_id: '00',
        invc_no: 1,
        rcpt_ty_cd: 'S',
      },
    },
    {
      id: 'sale2',
      receipt_id: 'rcpt_2',
      sku_id: 's2',
      sku_name: 'School Exercise Book',
      qty: 5,
      unit_price: 100,
      cost_price: 50,
      total: 500,
      profit: 250,
      channel: 'manual',
      date: '2026-12-03',
      payment_method: 'wallet_qr',
      wallet_amount: 500,
      tax_ty_cd: 'A',
      taxable_amount: 500,
      tax_amount: 0,
      rcpt_ty_cd: 'S',
    },
    {
      id: 'sale3',
      receipt_id: 'rcpt_3',
      sku_id: 's1',
      sku_name: 'Cooking Oil 2L',
      qty: 2,
      unit_price: 580,
      cost_price: 400,
      total: 1160,
      profit: 360,
      channel: 'manual',
      date: '2026-12-03',
      payment_method: 'bank_transfer',
      bank_amount: 1160,
      tax_ty_cd: 'B',
      taxable_amount: 1000,
      tax_amount: 160,
      rcpt_ty_cd: 'S',
    },
    {
      id: 'cn1',
      receipt_id: 'rcpt_cn_1',
      sku_id: 's1',
      sku_name: 'Cooking Oil 2L',
      qty: 2,
      unit_price: 580,
      cost_price: 400,
      total: 1160,
      profit: 360,
      channel: 'manual',
      date: '2026-12-03',
      payment_method: 'bank_transfer',
      tax_ty_cd: 'B',
      taxable_amount: 1000,
      tax_amount: 160,
      rcpt_ty_cd: 'R',
      etims: {
        mode: 'vscu',
        status: 'vscu_queued',
        tin: 'P051234567A',
        bhf_id: '00',
        invc_no: 2,
        org_invc_no: 1,
        rcpt_ty_cd: 'R',
      },
    },
  ];

  // Shift summary across channels + credit note deduction + Z-Report audit breakdown
  const shift = summarizeShiftPayments(sales);
  assert.equal(shift.cardTotal, 5800);
  assert.equal(shift.walletQrTotal, 500);
  assert.equal(shift.bankTransferTotal, 0); // 1160 sale3 - 1160 cn1
  assert.equal(shift.kraMobileMoney05, 500); // wallet_qr maps to KRA 05
  assert.equal(shift.kraBankCard04, 5800); // card only
  assert.equal(shift.kraMixed06, 0); // bank_transfer 1160 - cn1 1160 maps to KRA 06
  assert.equal(shift.creditNotesTotal, 1160);
  assert.equal(shift.totalRevenue, 6300);
  assert.equal(shift.manualAuditTotal, 6300);
  assert.equal(shift.autoVerifiedTotal, 0);
  assert.ok((shift.breakdown || []).length >= 2);

  // VAT-registered summary
  const vatSummary = summarizeBusiness(skus, restocks, sales, new Date(2026, 11, 3), {
    taxRegime: 'vat_registered',
    etimsConfig: { mode: 'oscu', tax_regime: 'vat_registered', catering_or_levy_pct: 2 },
  });
  assert.equal(vatSummary.revenue_total, 6300);
  assert.equal(vatSummary.tax.output_vat_total, 800); // 800 + 0 + 160 - 160
  assert.equal(vatSummary.tax.input_vat_total, 640);
  assert.equal(vatSummary.tax.net_vat_payable, 160); // 800 - 640
  assert.equal(vatSummary.tax.revenue_net_ex_vat, 5500); // 5000 + 500
  assert.equal(vatSummary.tax.other_levies_total, 110); // 2% of 5500
  assert.equal(vatSummary.tax.total_tax_obligation, 270); // 160 + 110
  assert.equal(vatSummary.tax.credit_notes_total, 1160);
  assert.equal(vatSummary.tax.fiscalized_count, 1);
  assert.equal(vatSummary.tax.queued_fiscal_count, 1);
  assert.equal(vatSummary.tax.unfiscalized_count, 2);

  // Turnover Tax (1.5% TOT) regime
  const totSummary = summarizeBusiness(skus, restocks, sales, new Date(2026, 11, 3), {
    taxRegime: 'turnover_tax',
    etimsConfig: { mode: 'disabled', tax_regime: 'turnover_tax', catering_or_levy_pct: 0 },
  });
  assert.equal(totSummary.tax.output_vat_total, 0);
  assert.equal(totSummary.tax.net_vat_payable, 0);
  assert.equal(totSummary.tax.turnover_tax_payable, roundHalfUp2(6300 * 0.015));
});

test('CBK KE-QR EMVCo payload generation, Daraja C2B parsing, duplicate ref lock, and Z-Report capture modes', () => {
  const qrString = buildCbkKeQrPayload({
    shortcode: '554433',
    shortcodeType: 'till',
    shopName: 'Kileleshwa Mart',
    city: 'Nairobi',
    amount: 450,
    reference: 'INV-901',
  });
  assert.ok(qrString.startsWith('000201'));
  assert.ok(qrString.includes('5303404')); // ISO 4217 KES
  assert.ok(qrString.includes('5802KE'));
  assert.ok(qrString.includes('ke.go.cbk.qr'));
  assert.ok(qrString.includes('5403450'));
  const crcIndex = qrString.lastIndexOf('6304');
  assert.ok(crcIndex > 0);
  assert.equal(qrString.slice(crcIndex + 4), computeEmvCrc16Ccitt(qrString.slice(0, crcIndex + 4)));

  const staticQr = buildStaticMpesaQrPayload({
    shortcode: '174379',
    shortcodeType: 'paybill',
    shopName: 'Test Shop',
    amount: 120,
    reference: 'POS-1',
  });
  assert.equal(staticQr.mode, 'static');
  assert.ok(staticQr.qr_payload.includes('ke.go.cbk.qr'));

  const parsedC2b = parseDarajaC2bWebhook(
    {
      TransID: 'slk82a91q2',
      TransAmount: '750.00',
      BusinessShortCode: '174379',
      BillRefNumber: 'INV-42',
      FirstName: 'Amina',
      LastName: 'Ochieng',
      MSISDN: '254712345678',
    },
    '2026-12-03T12:00:00Z'
  );
  assert.ok(parsedC2b);
  assert.equal(parsedC2b.trans_id, 'SLK82A91Q2');
  assert.equal(parsedC2b.amount, 750);
  assert.equal(parsedC2b.status, 'UNCLAIMED');
  assert.equal(parsedC2b.payer_name, 'Amina Ochieng');

  const existingSales: VendorSale[] = [
    {
      id: 's_1',
      receipt_id: 'rcpt_a',
      sku_id: 'sku_1',
      sku_name: 'Milk',
      qty: 1,
      unit_price: 750,
      cost_price: 500,
      total: 750,
      profit: 250,
      channel: 'pos',
      date: '2026-12-03',
      payment_method: 'mpesa',
      payment_provider: 'M-Pesa C2B Verified',
      payment_reference: 'SLK82A91Q2',
      capture_mode: 'DARAJA_AUTO',
      c2b_trans_id: 'SLK82A91Q2',
      rcpt_ty_cd: 'S',
    },
    {
      id: 's_2',
      receipt_id: 'rcpt_b',
      sku_id: 'sku_2',
      sku_name: 'Bread',
      qty: 1,
      unit_price: 100,
      cost_price: 80,
      total: 100,
      profit: 20,
      channel: 'manual',
      date: '2026-12-03',
      payment_method: 'cash',
      capture_mode: 'OFFLINE_MANUAL',
      rcpt_ty_cd: 'S',
    },
  ];

  // Duplicate reference check blocks a second receipt, ignores same receipt idempotently
  assert.ok(findDuplicatePaymentReference(existingSales, 'slk82a91q2', 'rcpt_new'));
  assert.equal(findDuplicatePaymentReference(existingSales, 'slk82a91q2', 'rcpt_a'), undefined);
  assert.equal(sanitizeCaptureMode('DARAJA_AUTO'), 'DARAJA_AUTO');
  assert.equal(sanitizeCaptureMode('INVALID_MODE', 'MANUAL'), 'MANUAL');

  const zSummary = summarizeShiftPayments(existingSales);
  assert.equal(zSummary.autoVerifiedTotal, 750);
  assert.equal(zSummary.offlineManualTotal, 100);
  assert.equal(zSummary.manualAuditTotal, 0);
  assert.equal((zSummary.breakdown || []).length, 2);
});

test('Bank Transfer rail/settlement sanitization, scoped duplicate external_ref lock, and Credit Debt summary tracking', () => {
  assert.equal(sanitizeBankTransferRail('PesaLink'), 'PesaLink');
  assert.equal(sanitizeBankTransferRail('EFT'), 'EFT');
  assert.equal(sanitizeBankTransferRail('unknown'), undefined);
  assert.equal(sanitizeBankSettlementStatus('pending_clearance'), 'pending_clearance');
  assert.equal(sanitizeBankSettlementStatus('bad'), undefined);

  const bankAndCreditSales: VendorSale[] = [
    {
      id: 'bk_1',
      receipt_id: 'rcpt_bk_1',
      sku_id: 'sku_1',
      sku_name: 'Cement 50kg',
      qty: 10,
      unit_price: 850,
      cost_price: 700,
      total: 8500,
      profit: 1500,
      channel: 'pos',
      date: '2026-12-03',
      payment_method: 'bank_transfer',
      payment_provider: 'KCB Main (KCB Bank) · EFT',
      payment_reference: 'FT261203ABC',
      bank_rail: 'EFT',
      settlement_status: 'pending_clearance',
      rcpt_ty_cd: 'S',
    },
    {
      id: 'bk_2',
      receipt_id: 'rcpt_bk_2',
      sku_id: 'sku_1',
      sku_name: 'Cement 50kg',
      qty: 2,
      unit_price: 850,
      cost_price: 700,
      total: 1700,
      profit: 300,
      channel: 'pos',
      date: '2026-12-03',
      payment_method: 'bank_transfer',
      payment_provider: 'Equity Till (Equity Bank) · PesaLink',
      payment_reference: 'PLK99001122',
      bank_rail: 'PesaLink',
      settlement_status: 'verified',
      rcpt_ty_cd: 'S',
    },
    {
      id: 'cr_1',
      receipt_id: 'rcpt_cr_1',
      sku_id: 'sku_2',
      sku_name: 'Steel Bars Y12',
      qty: 5,
      unit_price: 1200,
      cost_price: 950,
      total: 6000,
      profit: 1250,
      channel: 'pos',
      date: '2026-11-01',
      payment_method: 'credit',
      customer_name: 'Njoroge Builders Ltd',
      customer_phone: '0712345678',
      credit_due_date: '2020-01-01',
      paid: false,
      credit_paid_amount: 2000,
      rcpt_ty_cd: 'S',
    },
  ];

  // Scoped duplicate check: blocks same bank_transfer ref, allows different method or same receiptId
  assert.ok(
    findDuplicatePaymentReference(bankAndCreditSales, 'ft261203abc', 'rcpt_other', 'bank_transfer')
  );
  assert.ok(
    findDuplicatePaymentReference(bankAndCreditSales, 'ft261203abc', 'rcpt_other', 'split')
  );
  assert.equal(
    findDuplicatePaymentReference(bankAndCreditSales, 'ft261203abc', 'rcpt_other', 'mpesa'),
    undefined
  );
  assert.equal(
    findDuplicatePaymentReference(bankAndCreditSales, 'ft261203abc', 'rcpt_bk_1', 'bank_transfer'),
    undefined
  );

  const summary = summarizeShiftPayments(bankAndCreditSales);
  assert.equal(summary.bankTransferTotal, 10200);
  assert.equal(summary.kraMixed06, 10200);
  assert.equal(summary.kraBankCard04, 0);
  assert.equal(summary.pendingBankClearanceCount, 1);
  assert.equal(summary.pendingBankClearanceTotal, 8500);
  assert.equal(summary.creditTotal, 6000);
  assert.equal(summary.unpaidCreditCount, 1);
  assert.equal(summary.creditReceivableBalance, 4000); // 6000 - 2000 repaid
  assert.equal(summary.overdueCreditCount, 1);
});

test('Multi-cashier and manager Z-Report breakdown merges all checkouts cleanly with credit-note deductions', () => {
  const multiCashierSales: VendorSale[] = [
    {
      id: 'mc_1',
      receipt_id: 'rcpt_c1_a',
      sku_id: 'sku_1',
      sku_name: 'Maize Flour 2kg',
      qty: 3,
      unit_price: 200,
      cost_price: 150,
      total: 600,
      profit: 150,
      channel: 'pos',
      date: '2026-12-03',
      payment_method: 'cash',
      cashier_id: 'staff_1',
      cashier_name: 'Faith Wanjiku',
      rcpt_ty_cd: 'S',
    },
    {
      id: 'mc_2',
      receipt_id: 'rcpt_c1_b',
      sku_id: 'sku_2',
      sku_name: 'Sugar 1kg',
      qty: 2,
      unit_price: 250,
      cost_price: 200,
      total: 500,
      profit: 100,
      channel: 'pos',
      date: '2026-12-03',
      payment_method: 'split',
      cash_amount: 200,
      mpesa_amount: 300,
      cashier_id: 'staff_1',
      cashier_name: 'Faith Wanjiku',
      rcpt_ty_cd: 'S',
    },
    {
      id: 'mc_3',
      receipt_id: 'rcpt_c2_a',
      sku_id: 'sku_3',
      sku_name: 'Cooking Oil 1L',
      qty: 4,
      unit_price: 350,
      cost_price: 280,
      total: 1400,
      profit: 280,
      channel: 'pos',
      date: '2026-12-03',
      payment_method: 'mpesa',
      cashier_id: 'staff_2',
      cashier_name: 'Kevin Omondi',
      rcpt_ty_cd: 'S',
    },
    {
      id: 'mc_4',
      receipt_id: 'rcpt_c2_cn',
      sku_id: 'sku_3',
      sku_name: 'Cooking Oil 1L',
      qty: 1,
      unit_price: 350,
      cost_price: 280,
      total: 350,
      profit: 70,
      channel: 'pos',
      date: '2026-12-03',
      payment_method: 'mpesa',
      cashier_id: 'staff_2',
      cashier_name: 'Kevin Omondi',
      rcpt_ty_cd: 'R',
    },
    {
      id: 'mc_5',
      receipt_id: 'rcpt_mgr_1',
      sku_id: 'sku_4',
      sku_name: 'Wholesale Rice 25kg',
      qty: 1,
      unit_price: 3800,
      cost_price: 3200,
      total: 3800,
      profit: 600,
      channel: 'manual',
      date: '2026-12-03',
      payment_method: 'bank_transfer',
      bank_amount: 3800,
      rcpt_ty_cd: 'S',
    },
  ];

  const shift = summarizeShiftPayments(multiCashierSales);
  const rows = shift.cashierBreakdown || [];
  assert.equal(rows.length, 3);

  const mgr = rows.find((r) => r.cashier_name === 'Owner / Manager');
  const faith = rows.find((r) => r.cashier_id === 'staff_1');
  const kevin = rows.find((r) => r.cashier_id === 'staff_2');

  assert.ok(mgr);
  assert.equal(mgr.tx_count, 1);
  assert.equal(mgr.bank_amount, 3800);
  assert.equal(mgr.total_amount, 3800);

  assert.ok(faith);
  assert.equal(faith.tx_count, 2);
  assert.equal(faith.cash_amount, 800); // 600 + 200 split
  assert.equal(faith.mpesa_amount, 300);
  assert.equal(faith.total_amount, 1100);

  assert.ok(kevin);
  assert.equal(kevin.tx_count, 2);
  assert.equal(kevin.mpesa_amount, 1050); // 1400 - 350 credit note
  assert.equal(kevin.credit_notes_total, 350);
  assert.equal(kevin.total_amount, 1050);

  const sumTotals = roundHalfUp2(rows.reduce((acc, r) => acc + r.total_amount, 0));
  const sumCash = roundHalfUp2(rows.reduce((acc, r) => acc + r.cash_amount, 0));
  const sumMpesa = roundHalfUp2(rows.reduce((acc, r) => acc + r.mpesa_amount, 0));
  const sumBank = roundHalfUp2(rows.reduce((acc, r) => acc + r.bank_amount, 0));
  assert.equal(sumTotals, shift.totalRevenue); // 5950
  assert.equal(sumCash, shift.cashTotal); // 800
  assert.equal(sumMpesa, shift.mpesaTotal); // 1350
  assert.equal(sumBank, shift.bankTransferTotal); // 3800
});

test('computeCashDenominationsTotal and summarizeElaborateZReport compute blind close variance, waterfall, debt collections, and loss prevention metrics', () => {
  const denomTotal = computeCashDenominationsTotal({
    kes_1000: 3,
    kes_500: 2,
    kes_200: 1,
    kes_100: 4,
    kes_50: 1,
    coins_kes: 75,
  });
  assert.equal(denomTotal, 4725);

  const skus: VendorSku[] = [
    {
      id: 'sku_food',
      sku_code: 'FD-01',
      name: 'Rice 5kg',
      category: 'Groceries',
      unit: 'bag',
      cost_price: 700,
      sell_price: 900,
      units_remaining: 3,
      reorder_level: 5,
      published: true,
      updated: '2026-12-03',
    },
    {
      id: 'sku_drink',
      sku_code: 'DR-01',
      name: 'Juice 1L',
      category: 'Beverages',
      unit: 'btl',
      cost_price: 180,
      sell_price: 250,
      units_remaining: 12,
      reorder_level: 5,
      published: true,
      updated: '2026-12-03',
    },
  ];

  const shift: RegisterShift = {
    id: 'sh_1',
    register_name: 'Counter 1',
    z_report_seq: 'Z-0007',
    status: 'CLOSED',
    opened_by_name: 'Faith',
    closed_by_name: 'Faith',
    opened_at: '2026-12-03T07:30:00.000Z',
    closed_at: '2026-12-03T19:00:00.000Z',
    opening_float_kes: 2000,
    declared_cash_kes: 4725,
    denominations: {
      kes_1000: 3,
      kes_500: 2,
      kes_200: 1,
      kes_100: 4,
      kes_50: 1,
      coins_kes: 75,
    },
  };

  const movements: ShiftCashMovement[] = [
    {
      id: 'mv_1',
      shift_id: 'sh_1',
      type: 'FLOAT_TOPUP',
      amount_kes: 500,
      reason: 'Coins change added',
      recorded_by_name: 'Owner',
      created_at: '2026-12-03T10:00:00.000Z',
    },
    {
      id: 'mv_2',
      shift_id: 'sh_1',
      type: 'PAYOUT_EXPENSE',
      amount_kes: 300,
      reason: 'Packing bags',
      recorded_by_name: 'Faith',
      created_at: '2026-12-03T11:00:00.000Z',
    },
    {
      id: 'mv_3',
      shift_id: 'sh_1',
      type: 'SAFE_DROP',
      amount_kes: 1000,
      reason: 'Midday drop to safe',
      recorded_by_name: 'Owner',
      created_at: '2026-12-03T15:00:00.000Z',
    },
  ];

  const shiftSales: VendorSale[] = [
    {
      id: 's_1',
      shift_id: 'sh_1',
      receipt_id: 'rcpt_a',
      receipt_no: 'MZ-001',
      sku_id: 'sku_food',
      sku_name: 'Rice 5kg',
      qty: 2,
      unit_price: 850,
      catalog_unit_price: 900,
      discount_amount: 100,
      cost_price: 700,
      total: 1700,
      profit: 300,
      channel: 'pos',
      date: '2026-12-03',
      payment_method: 'cash',
      capture_mode: 'MANUAL',
      cashier_name: 'Faith',
      customer_kra_pin: 'P051234567X',
      rcpt_ty_cd: 'S',
    },
    {
      id: 's_2',
      shift_id: 'sh_1',
      receipt_id: 'rcpt_b',
      receipt_no: 'MZ-002',
      sku_id: 'sku_drink',
      sku_name: 'Juice 1L',
      qty: 4,
      unit_price: 250,
      cost_price: 180,
      total: 1000,
      profit: 280,
      channel: 'pos',
      date: '2026-12-03',
      payment_method: 'mpesa',
      capture_mode: 'MANUAL',
      payment_provider: 'M-Pesa Till',
      payment_reference: 'SLK8812AB',
      cashier_name: 'Faith',
      rcpt_ty_cd: 'S',
    },
    {
      id: 's_3',
      shift_id: 'sh_1',
      receipt_id: 'rcpt_c',
      receipt_no: 'MZ-003',
      sku_id: 'sku_food',
      sku_name: 'Rice 5kg',
      qty: 1,
      unit_price: 900,
      cost_price: 700,
      total: 900,
      profit: 200,
      channel: 'pos',
      date: '2026-12-03',
      payment_method: 'credit',
      paid: false,
      customer_name: 'Hotel Alpha',
      cashier_name: 'Faith',
      rcpt_ty_cd: 'S',
    },
    {
      id: 's_4',
      shift_id: 'sh_1',
      receipt_id: 'rcpt_cn',
      receipt_no: 'MZ-CN1',
      sku_id: 'sku_drink',
      sku_name: 'Juice 1L',
      qty: 1,
      unit_price: 250,
      cost_price: 180,
      total: 250,
      profit: 70,
      channel: 'pos',
      date: '2026-12-03',
      payment_method: 'cash',
      cashier_name: 'Faith',
      rcpt_ty_cd: 'R',
    },
  ];

  // Prior day credit sale collected in cash today (KES 2,200)
  const priorCreditSale: VendorSale = {
    id: 's_old_credit',
    receipt_id: 'rcpt_old',
    sku_id: 'sku_food',
    sku_name: 'Rice 5kg',
    qty: 3,
    unit_price: 900,
    cost_price: 700,
    total: 2700,
    profit: 600,
    channel: 'manual',
    date: '2026-12-01',
    payment_method: 'credit',
    paid: false,
    credit_paid_amount: 2200,
    credit_payments: [
      {
        id: 'rep_today_1',
        date: '2026-12-03',
        amount: 2200,
        method: 'cash',
      },
    ],
  };

  const auditEvents: PosAuditEvent[] = [
    {
      id: 'aud_1',
      shift_id: 'sh_1',
      event_type: 'CART_LINE_REMOVED',
      sku_id: 'sku_drink',
      sku_name: 'Juice 1L',
      qty: 2,
      original_amount: 500,
      adjusted_amount: 0,
      delta_amount: 500,
      staff_name: 'Faith',
      created_at: '2026-12-03T12:00:00.000Z',
    },
    {
      id: 'aud_2',
      shift_id: 'sh_1',
      event_type: 'PRICE_OVERRIDE',
      sku_id: 'sku_food',
      sku_name: 'Rice 5kg',
      qty: 2,
      original_amount: 1800,
      adjusted_amount: 1700,
      delta_amount: 100,
      staff_name: 'Faith',
      created_at: '2026-12-03T12:05:00.000Z',
    },
    {
      id: 'aud_3',
      shift_id: 'sh_1',
      event_type: 'NO_SALE_DRAWER_OPEN',
      staff_name: 'Faith',
      created_at: '2026-12-03T13:00:00.000Z',
    },
  ];

  const unclaimedPool: C2bPoolTransaction[] = [
    {
      trans_id: 'SLK_POOL_99',
      amount: 650,
      msisdn: '2547XX***901',
      payer_name: 'JANE DOE',
      short_code: '174379',
      trans_time: '20261203141000',
      received_at: '2026-12-03T14:10:00.000Z',
      status: 'UNCLAIMED',
    },
  ];

  const report = summarizeElaborateZReport({
    skus,
    restocks: [],
    sales: shiftSales,
    allSalesForDebtCollections: [...shiftSales, priorCreditSale],
    shift,
    movements,
    auditEvents,
    unclaimedMpesaPool: unclaimedPool,
    printedBy: 'Manager Dan',
  });

  // Waterfall check:
  // Positive lines: 1700 + 1000 + 900 = 3600; Discounts = 100 -> Gross = 3700
  // Net sales = 3600 - 250 (CN) = 3350
  // Credit given = 900; Debt collected = 2200 -> Expected Collections = 3350 - 900 + 2200 = 4650
  assert.equal(report.waterfall.gross_sales_incl_vat, 3700);
  assert.equal(report.waterfall.discounts_given, 100);
  assert.equal(report.waterfall.credit_notes_issued, 250);
  assert.equal(report.waterfall.net_sales_incl_vat, 3350);
  assert.equal(report.waterfall.credit_sales_on_account, 900);
  assert.equal(report.waterfall.debt_collections_cash, 2200);
  assert.equal(report.waterfall.expected_total_collections, 4650);

  // Cash drawer math:
  // Opening Float 2000 + Cash Sales (1700 - 250 CN = 1450) + Cash Debt (2200) + Topup (500) - Payout (300) - Drop (1000)
  // = 2000 + 1450 + 2200 + 500 - 300 - 1000 = 4850
  // Declared = 4725 -> Variance = 4725 - 4850 = -125 (SHORT)
  assert.equal(report.cash_drawer.expected_cash_in_drawer, 4850);
  assert.equal(report.cash_drawer.declared_cash, 4725);
  assert.equal(report.cash_drawer.cash_variance, -125);
  assert.equal(report.cash_drawer.variance_status, 'SHORT');

  // Digital & manual entries & unclaimed pool
  assert.equal(report.digital_audit.mpesa_daraja_auto, 0);
  assert.equal(report.digital_audit.mpesa_manual_til, 1000);
  assert.equal(report.manual_audit_entries.length, 1);
  assert.equal(report.manual_audit_entries[0].reference, 'SLK8812AB');
  assert.equal(report.digital_audit.mpesa_unclaimed_pool_count, 1);
  assert.equal(report.digital_audit.mpesa_unclaimed_pool_total, 650);

  // KRA B2B Buyer-PIN count
  assert.equal(report.kra_tax.b2b_pin_invoice_count, 1);
  assert.equal(report.kra_tax.b2b_pin_invoice_total, 1700);

  // Loss prevention
  assert.equal(report.loss_prevention.cart_removal_count, 1);
  assert.equal(report.loss_prevention.cart_removal_total, 500);
  assert.equal(report.loss_prevention.price_override_count, 1);
  assert.equal(report.loss_prevention.price_override_delta, 100);
  assert.equal(report.loss_prevention.no_sale_drawer_opens, 1);
  assert.equal(report.low_stock_sku_count, 1);

  // WhatsApp digest privacy check
  const cashierDigest = formatZReportWhatsAppDigest('Mwananchi Minimart', report, {
    hideProfit: true,
  });
  const ownerDigest = formatZReportWhatsAppDigest('Mwananchi Minimart', report, {
    hideProfit: false,
  });
  assert.ok(cashierDigest.includes('Z-0007'));
  assert.ok(!cashierDigest.includes('Gross Profit:'));
  assert.ok(ownerDigest.includes('Gross Profit:'));
});

test('KRA receipt formatting helpers hyphenate SCU codes, split 14-digit timestamps, and enforce refund restock rules', () => {
  assert.equal(formatKraHyphenatedCode('ABCD1234EFGH5678'), 'ABCD-1234-EFGH-5678');
  assert.equal(formatKraHyphenatedCode(''), '—');

  const dt = formatKraDateAndTime('20261205143522');
  assert.equal(dt.dateLabel, '05/12/2026');
  assert.equal(dt.timeLabel, '14:35:22');

  assert.equal(getKraRefundReasonSpec('03').restocksInventory, false);
  assert.equal(getKraRefundReasonSpec('04').restocksInventory, false);
  assert.equal(getKraRefundReasonSpec('06').restocksInventory, true);
});





