import assert from 'node:assert/strict';
import test from 'node:test';
import {
  prepareJournalPosting,
  seedExtendedAccountingCoa,
} from '../accounting/posting.ts';
import type { TaxRateRuleRow } from '../migration/normalizeVendorState.ts';
import {
  buildApBillJournalInput,
  buildApCreditNoteJournalInput,
  buildApPaymentJournalInput,
  buildSupplierStatement,
  calculateApDocumentTotalsMinor,
  calculateSingleApTaxBreakdownMinor,
  computeApAgeingReport,
  computeApBillBalanceAndStatus,
  computeCreditTermDates,
  computeEligibleEarlyDiscountMinor,
  findDuplicateBill,
  resolveDiscountReceivedAccountCode,
  resolvePayableAccountCode,
  SupplierLedgerDomainError,
  validateApPaymentAllocations,
} from './apEngine.ts';
import type {
  ApBillRecord,
  ApCreditNoteRecord,
  ApPaymentAllocationRecord,
  ApPaymentRecord,
  ApSupplierRecord,
} from './types.ts';

const TAX_RULES: TaxRateRuleRow[] = [
  {
    id: 'tax_b_2026',
    tax_ty_cd: 'B',
    rate_bps: 1600,
    effective_from: '2026-01-01',
    effective_to: null,
    verification_status: 'NEEDS_VERIFICATION',
  },
  {
    id: 'tax_c_2026',
    tax_ty_cd: 'C',
    rate_bps: 0,
    effective_from: '2026-01-01',
    effective_to: null,
    verification_status: 'NEEDS_VERIFICATION',
  },
];

const COA = seedExtendedAccountingCoa('biz_ap_test', 'wholesaler');

test('calculates supplier bill and credit note minor totals using effective-dated DB tax rules', () => {
  const calc = calculateApDocumentTotalsMinor({
    asOfDate: '2026-12-01',
    taxRules: TAX_RULES,
    defaultExpenseOrAssetAccountCode: '1300',
    lines: [
      {
        description: 'Cooking Oil 20L Jerrycan',
        qty: 5,
        unit_cost_minor: 580000,
        tax_ty_cd: 'B',
        tax_inclusive: true,
        account_code: '1300',
      },
      {
        description: 'Transport Freight Charge',
        qty: 1,
        unit_cost_minor: 200000,
        tax_ty_cd: 'C',
        tax_inclusive: false,
        account_code: '5220',
      },
    ],
  });

  assert.equal(calc.total_minor, 3100000);
  assert.equal(calc.subtotal_minor + calc.tax_minor, calc.total_minor);
  assert.equal(calc.lines[0].taxable_minor, 2500000);
  assert.equal(calc.lines[0].tax_minor, 400000);
  assert.equal(calc.lines[1].taxable_minor, 200000);
  assert.equal(calc.lines[1].tax_minor, 0);

  const cnTax = calculateSingleApTaxBreakdownMinor({
    amountMinor: 100000,
    taxTyCd: 'B',
    taxInclusive: false,
    taxRules: TAX_RULES,
    asOfDate: '2026-12-01',
  });
  assert.equal(cnTax.subtotal_minor, 100000);
  assert.equal(cnTax.tax_minor, 16000);
  assert.equal(cnTax.total_minor, 116000);
});

test('computes credit terms, early-payment discount windows, duplicate bills, and balanced GL postings', () => {
  const payableCode = resolvePayableAccountCode(COA, '2010');
  const discountCode = resolveDiscountReceivedAccountCode(COA, '4110');
  assert.equal(payableCode, '2010');
  assert.equal(discountCode, '4110');

  const terms = computeCreditTermDates({
    billDate: '2026-12-01',
    paymentTermsDays: 30,
    earlyDiscountDays: 10,
    discountBps: 200,
    totalMinor: 1000000,
  });
  assert.equal(terms.due_date, '2026-12-31');
  assert.equal(terms.discount_due_date, '2026-12-11');
  assert.equal(terms.max_discount_minor, 20000);

  const dup = findDuplicateBill({
    supplierId: 'sup_1',
    billReference: ' sup-inv  001 ',
    totalMinor: 1000000,
    existingBills: [
      {
        id: 'bill_1',
        supplier_id: 'sup_1',
        bill_no: 'SUP-INV 001',
        bill_reference_norm: 'SUP-INV 001',
        total_minor: 1000000,
        status: 'OPEN',
      },
    ],
  });
  assert.equal(dup?.id, 'bill_1');

  const billJournal = prepareJournalPosting({
    idempotencyKey: 'idem-ap-bill-1',
    coa: COA,
    input: buildApBillJournalInput({
      business_id: 'biz_ap_test',
      branch_id: 'main',
      bill_id: 'bill_1',
      bill_no: 'SUP-INV-001',
      bill_date: '2026-12-01',
      supplier_id: 'sup_1',
      supplier_name: 'Bidco Wholesalers',
      payable_account_code: payableCode,
      expense_or_asset_account_code: '1300',
      subtotal_minor: 2700000,
      tax_minor: 400000,
      total_minor: 3100000,
    }),
  });
  assert.equal(billJournal.total_debit_minor, 3100000);
  assert.equal(billJournal.total_credit_minor, 3100000);

  const payJournal = prepareJournalPosting({
    idempotencyKey: 'idem-ap-pay-1',
    coa: COA,
    input: buildApPaymentJournalInput({
      business_id: 'biz_ap_test',
      branch_id: 'main',
      payment_id: 'pay_1',
      payment_no: 'APPAY-001',
      payment_date: '2026-12-08',
      payment_method: 'mpesa_b2c',
      cash_account_code: '1020',
      discount_account_code: discountCode,
      supplier_label: 'Bidco Wholesalers',
      allocations: [
        {
          bill_no: 'SUP-INV-001',
          supplier_id: 'sup_1',
          payable_account_code: '2010',
          cash_paid_minor: 980000,
          discount_taken_minor: 20000,
          settled_gross_minor: 1000000,
        },
      ],
    }),
  });
  assert.equal(payJournal.total_debit_minor, 1000000);
  assert.equal(payJournal.total_credit_minor, 1000000);

  const cnJournal = prepareJournalPosting({
    idempotencyKey: 'idem-ap-cn-1',
    coa: COA,
    input: buildApCreditNoteJournalInput({
      business_id: 'biz_ap_test',
      branch_id: 'main',
      note_id: 'apcn_1',
      note_no: 'APCN-001',
      note_date: '2026-12-09',
      supplier_id: 'sup_1',
      supplier_name: 'Bidco Wholesalers',
      credit_account_code: '1300',
      payable_account_code: '2010',
      subtotal_minor: 100000,
      tax_minor: 16000,
      total_minor: 116000,
      reason: 'Damaged cartons returned',
    }),
  });
  assert.equal(cnJournal.total_debit_minor, 116000);
  assert.equal(cnJournal.total_credit_minor, 116000);
});

test('validates single and batch allocations, early discount eligibility, ageing buckets, and statement running balance in minor units', () => {
  const supplier: ApSupplierRecord = {
    id: 'sup_1',
    business_id: 'biz_ap_test',
    branch_id: 'main',
    name: 'Bidco Wholesalers',
    phone: '0722000111',
    email: null,
    kra_pin: 'P051111111A',
    mpesa_paybill: '247247',
    mpesa_till: null,
    mpesa_account_no: 'BIDCO01',
    payable_account_code: '2010',
    payment_terms_days: 30,
    early_discount_days: 10,
    early_discount_bps: 200,
    credit_limit_minor: 5000000,
    status: 'ACTIVE',
    notes: null,
    rev: 1,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  };

  const bill1: ApBillRecord = {
    id: 'bill_1',
    business_id: 'biz_ap_test',
    branch_id: 'main',
    supplier_id: 'sup_1',
    bill_no: 'SUP-001',
    bill_reference_norm: 'SUP-001',
    bill_date: '2026-09-01',
    due_date: '2026-10-01',
    discount_due_date: '2026-09-11',
    discount_bps: 200,
    max_discount_minor: 20000,
    currency: 'KES',
    fx_rate: 1,
    payable_account_code: '2010',
    expense_or_asset_account_code: '1300',
    subtotal_minor: 862069,
    tax_minor: 137931,
    total_minor: 1000000,
    paid_minor: 400000,
    discount_taken_minor: 0,
    credited_minor: 0,
    balance_minor: 600000,
    status: 'PARTIAL',
    idempotency_key: 'b1',
    created_at: '2026-09-01T00:00:00Z',
    updated_at: '2026-09-01T00:00:00Z',
  };

  const bill2: ApBillRecord = {
    id: 'bill_2',
    business_id: 'biz_ap_test',
    branch_id: 'main',
    supplier_id: 'sup_1',
    bill_no: 'SUP-002',
    bill_reference_norm: 'SUP-002',
    bill_date: '2026-12-01',
    due_date: '2026-12-31',
    discount_due_date: '2026-12-11',
    discount_bps: 200,
    max_discount_minor: 10000,
    currency: 'KES',
    fx_rate: 1,
    payable_account_code: '2010',
    expense_or_asset_account_code: '1300',
    subtotal_minor: 431034,
    tax_minor: 68966,
    total_minor: 500000,
    paid_minor: 0,
    discount_taken_minor: 0,
    credited_minor: 0,
    balance_minor: 500000,
    status: 'OPEN',
    idempotency_key: 'b2',
    created_at: '2026-12-01T00:00:00Z',
    updated_at: '2026-12-01T00:00:00Z',
  };

  // Expired discount check on bill1 at 2026-12-06
  const expiredDisc = computeEligibleEarlyDiscountMinor({
    bill: bill1,
    paymentDate: '2026-12-06',
  });
  assert.equal(expiredDisc.eligible, false);
  assert.equal(expiredDisc.available_discount_minor, 0);

  assert.throws(
    () =>
      validateApPaymentAllocations({
        paymentDate: '2026-12-06',
        allocations: [{ bill_id: 'bill_1', cash_paid_minor: 590000, discount_taken_minor: 10000 }],
        billsById: new Map([
          [bill1.id, bill1],
          [bill2.id, bill2],
        ]),
      }),
    (err: unknown) =>
      err instanceof SupplierLedgerDomainError && err.code === 'DISCOUNT_WINDOW_EXPIRED'
  );

  // Batch settlement across bill1 (no discount) + bill2 (early-payment discount applied)
  const batchAlloc = validateApPaymentAllocations({
    paymentDate: '2026-12-06',
    allocations: [
      { bill_id: 'bill_1', cash_paid_minor: 600000 },
      { bill_id: 'bill_2', apply_early_discount: true },
    ],
    billsById: new Map([
      [bill1.id, bill1],
      [bill2.id, bill2],
    ]),
  });
  assert.equal(batchAlloc.is_batch, true);
  assert.equal(batchAlloc.cash_paid_minor, 1090000);
  assert.equal(batchAlloc.discount_taken_minor, 10000);
  assert.equal(batchAlloc.settled_gross_minor, 1100000);
  assert.equal(batchAlloc.normalized[0].new_status, 'PAID');
  assert.equal(batchAlloc.normalized[1].new_status, 'PAID');

  const postCreditState = computeApBillBalanceAndStatus({
    total_minor: 500000,
    paid_minor: 0,
    discount_taken_minor: 0,
    credited_minor: 100000,
  });
  assert.equal(postCreditState.balance_minor, 400000);
  assert.equal(postCreditState.status, 'PARTIAL');

  const ageing = computeApAgeingReport({
    suppliers: [supplier],
    bills: [bill1, bill2],
    asOfDate: '2026-12-06',
  });
  assert.equal(ageing.totals.days_61_90_minor, 600000);
  assert.equal(ageing.totals.current_minor, 500000);
  assert.equal(ageing.totals.total_outstanding_minor, 1100000);

  const payments: ApPaymentRecord[] = [
    {
      id: 'pay_hist',
      business_id: 'biz_ap_test',
      branch_id: 'main',
      supplier_id: 'sup_1',
      payment_no: 'APPAY-000',
      payment_date: '2026-09-20',
      payment_method: 'bank_transfer',
      cash_account_code: '1030',
      payable_account_code: '2010',
      discount_account_code: '4110',
      cash_paid_minor: 400000,
      discount_taken_minor: 0,
      settled_gross_minor: 400000,
      is_batch: 0,
      idempotency_key: 'p0',
      created_at: '2026-09-20T00:00:00Z',
    },
  ];
  const allocs: ApPaymentAllocationRecord[] = [
    {
      id: 'alloc_hist',
      business_id: 'biz_ap_test',
      payment_id: 'pay_hist',
      bill_id: 'bill_1',
      supplier_id: 'sup_1',
      payable_account_code: '2010',
      cash_paid_minor: 400000,
      discount_taken_minor: 0,
      settled_gross_minor: 400000,
      created_at: '2026-09-20T00:00:00Z',
    },
  ];
  const creditNotes: ApCreditNoteRecord[] = [];
  const stmt = buildSupplierStatement({
    supplier,
    bills: [bill1, bill2],
    payments,
    allocations: allocs,
    creditNotes,
    fromDate: '2026-09-15',
    toDate: '2026-12-31',
    asOfDate: '2026-12-06',
  });
  assert.equal(stmt.opening_balance_minor, 1000000);
  assert.equal(stmt.closing_balance_minor, 1100000);
});
