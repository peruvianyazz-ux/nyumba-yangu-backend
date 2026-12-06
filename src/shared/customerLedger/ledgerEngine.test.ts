import assert from 'node:assert/strict';
import test from 'node:test';
import {
  prepareJournalPosting,
  seedExtendedAccountingCoa,
} from '../accounting/posting.ts';
import type { TaxRateRuleRow } from '../migration/normalizeVendorState.ts';
import {
  buildArCreditNoteJournalInput,
  buildArDebitNoteJournalInput,
  buildArInvoiceJournalInput,
  buildArReceiptJournalInput,
  buildArWriteOffJournalInput,
  buildCustomerStatement,
  calculateArDocumentTotalsMinor,
  calculateSingleTaxBreakdownMinor,
  computeArAgeingReport,
  evaluateCustomerCreditLimit,
  resolveReceivableAccountCode,
  validateReceiptAllocations,
} from './ledgerEngine.ts';
import type {
  ArCustomerRecord,
  ArInvoiceRecord,
  ArNoteRecord,
  ArReceiptRecord,
  ArWriteOffRecord,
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

const COA = seedExtendedAccountingCoa('biz_test', 'wholesaler');

test('calculates non-till credit invoice minor totals using effective-dated DB tax rules', () => {
  const calc = calculateArDocumentTotalsMinor({
    asOfDate: '2026-12-01',
    taxRules: TAX_RULES,
    lines: [
      { description: 'Maize Flour 2kg Bale', qty: 2, unit_price_minor: 116000, tax_ty_cd: 'B', tax_inclusive: true },
      { description: 'Fresh Milk Crate', qty: 1, unit_price_minor: 50000, tax_ty_cd: 'C', tax_inclusive: false },
    ],
  });

  assert.equal(calc.total_minor, 282000);
  assert.equal(calc.subtotal_minor + calc.tax_minor, calc.total_minor);
  assert.equal(calc.lines[0].taxable_minor, 200000);
  assert.equal(calc.lines[0].tax_minor, 32000);
  assert.equal(calc.lines[1].tax_minor, 0);

  const taxExcl = calculateSingleTaxBreakdownMinor({
    amountMinor: 100000,
    taxTyCd: 'B',
    taxInclusive: false,
    taxRules: TAX_RULES,
    asOfDate: '2026-12-01',
  });
  assert.equal(taxExcl.subtotal_minor, 100000);
  assert.equal(taxExcl.tax_minor, 16000);
  assert.equal(taxExcl.total_minor, 116000);
});

test('posts balanced journals via prepareJournalPosting with receivables role accounts for invoice, receipt, notes, and write-off', () => {
  const arCode = resolveReceivableAccountCode(COA, '1100');
  assert.equal(arCode, '1100');

  const invJournal = prepareJournalPosting({
    idempotencyKey: 'idem-ar-inv-1',
    coa: COA,
    input: buildArInvoiceJournalInput({
      business_id: 'biz_test',
      branch_id: 'main',
      invoice_id: 'inv_1',
      invoice_no: 'INV-001',
      invoice_date: '2026-12-01',
      customer_id: 'cust_1',
      customer_name: 'Kibera Traders',
      receivable_account_code: arCode,
      revenue_account_code: '4010',
      subtotal_minor: 250000,
      tax_minor: 32000,
      total_minor: 282000,
    }),
  });
  assert.equal(invJournal.total_debit_minor, 282000);
  assert.equal(invJournal.total_credit_minor, 282000);
  assert.equal(invJournal.lines[0].account_code, '1100');

  const rcptJournal = prepareJournalPosting({
    idempotencyKey: 'idem-ar-rcpt-1',
    coa: COA,
    input: buildArReceiptJournalInput({
      business_id: 'biz_test',
      receipt_id: 'rcpt_1',
      receipt_no: 'RCPT-001',
      receipt_date: '2026-12-05',
      customer_id: 'cust_1',
      customer_name: 'Kibera Traders',
      cash_account_code: '1020',
      receivable_account_code: arCode,
      amount_minor: 150000,
      payment_method: 'mpesa',
    }),
  });
  assert.equal(rcptJournal.total_debit_minor, 150000);
  assert.equal(rcptJournal.total_credit_minor, 150000);

  const cnJournal = prepareJournalPosting({
    idempotencyKey: 'idem-ar-cn-1',
    coa: COA,
    input: buildArCreditNoteJournalInput({
      business_id: 'biz_test',
      note_id: 'cn_1',
      note_no: 'CN-001',
      note_date: '2026-12-06',
      customer_id: 'cust_1',
      customer_name: 'Kibera Traders',
      contra_revenue_account_code: '4030',
      receivable_account_code: arCode,
      subtotal_minor: 10000,
      tax_minor: 1600,
      total_minor: 11600,
      reason: 'Damaged cartons returned',
    }),
  });
  assert.equal(cnJournal.total_debit_minor, 11600);
  assert.equal(cnJournal.total_credit_minor, 11600);

  const dnJournal = prepareJournalPosting({
    idempotencyKey: 'idem-ar-dn-1',
    coa: COA,
    input: buildArDebitNoteJournalInput({
      business_id: 'biz_test',
      note_id: 'dn_1',
      note_no: 'DN-001',
      note_date: '2026-12-07',
      customer_id: 'cust_1',
      customer_name: 'Kibera Traders',
      revenue_account_code: '4010',
      receivable_account_code: arCode,
      subtotal_minor: 5000,
      tax_minor: 800,
      total_minor: 5800,
      reason: 'Delivery surcharge adjustment',
    }),
  });
  assert.equal(dnJournal.total_debit_minor, 5800);
  assert.equal(dnJournal.total_credit_minor, 5800);

  const woJournal = prepareJournalPosting({
    idempotencyKey: 'idem-ar-wo-1',
    coa: COA,
    input: buildArWriteOffJournalInput({
      business_id: 'biz_test',
      write_off_id: 'wo_1',
      write_off_date: '2026-12-08',
      customer_id: 'cust_1',
      customer_name: 'Kibera Traders',
      invoice_no: 'INV-001',
      expense_or_allowance_account_code: '5250',
      receivable_account_code: arCode,
      amount_minor: 20000,
      reason: 'Irrecoverable dispute balance',
    }),
  });
  assert.equal(woJournal.total_debit_minor, 20000);
  assert.equal(woJournal.total_credit_minor, 20000);
});

test('enforces credit limits, receipt allocations, ageing buckets, and running statement balances in minor units', () => {
  const customer: ArCustomerRecord = {
    id: 'cust_1',
    business_id: 'biz_test',
    branch_id: 'main',
    name: 'Kibera Traders',
    phone: '0712345678',
    email: null,
    kra_pin: null,
    credit_limit_minor: 500000,
    credit_limit_enforced: 1,
    payment_terms_days: 30,
    receivable_account_code: '1100',
    status: 'ACTIVE',
    notes: null,
    rev: 1,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  };

  const blockedLimit = evaluateCustomerCreditLimit({
    customer,
    currentOpenBalanceMinor: 420000,
    pendingChargeMinor: 100000,
  });
  assert.equal(blockedLimit.allowed, false);
  assert.equal(blockedLimit.code, 'CREDIT_LIMIT_EXCEEDED');
  assert.equal(blockedLimit.excess_minor, 20000);

  const invoices: ArInvoiceRecord[] = [
    {
      id: 'inv_1',
      business_id: 'biz_test',
      branch_id: 'main',
      customer_id: 'cust_1',
      invoice_no: 'INV-001',
      invoice_date: '2026-08-01',
      due_date: '2026-08-31',
      currency: 'KES',
      fx_rate: 1,
      receivable_account_code: '1100',
      revenue_account_code: '4010',
      subtotal_minor: 100000,
      tax_minor: 16000,
      total_minor: 116000,
      paid_minor: 16000,
      credited_minor: 0,
      debited_minor: 0,
      written_off_minor: 0,
      balance_minor: 100000,
      status: 'PARTIAL',
      source_kind: 'AR_INVOICE',
      idempotency_key: 'k1',
      created_at: '2026-08-01T00:00:00Z',
      updated_at: '2026-08-01T00:00:00Z',
    },
    {
      id: 'inv_2',
      business_id: 'biz_test',
      branch_id: 'main',
      customer_id: 'cust_1',
      invoice_no: 'INV-002',
      invoice_date: '2026-11-25',
      due_date: '2026-12-25',
      currency: 'KES',
      fx_rate: 1,
      receivable_account_code: '1100',
      revenue_account_code: '4010',
      subtotal_minor: 50000,
      tax_minor: 8000,
      total_minor: 58000,
      paid_minor: 0,
      credited_minor: 0,
      debited_minor: 0,
      written_off_minor: 0,
      balance_minor: 58000,
      status: 'OPEN',
      source_kind: 'AR_INVOICE',
      idempotency_key: 'k2',
      created_at: '2026-11-25T00:00:00Z',
      updated_at: '2026-11-25T00:00:00Z',
    },
  ];

  const invMap = new Map(invoices.map((i) => [i.id, i]));
  const alloc = validateReceiptAllocations({
    receiptAmountMinor: 120000,
    customerId: 'cust_1',
    allocations: [{ invoice_id: 'inv_1', amount_minor: 100000 }],
    invoicesById: invMap,
  });
  assert.equal(alloc.allocated_minor, 100000);
  assert.equal(alloc.unallocated_minor, 20000);
  assert.equal(alloc.normalized[0].new_status, 'PAID');
  assert.equal(alloc.normalized[0].new_balance_minor, 0);

  const ageing = computeArAgeingReport({
    customers: [customer],
    invoices,
    asOfDate: '2026-12-06',
  });
  assert.equal(ageing.totals.days_90_plus_minor, 100000);
  assert.equal(ageing.totals.current_minor, 58000);
  assert.equal(ageing.totals.total_outstanding_minor, 158000);

  const receipts: ArReceiptRecord[] = [
    {
      id: 'rcpt_1',
      business_id: 'biz_test',
      branch_id: 'main',
      customer_id: 'cust_1',
      receipt_no: 'RCPT-001',
      receipt_date: '2026-09-10',
      payment_method: 'mpesa',
      cash_account_code: '1020',
      receivable_account_code: '1100',
      amount_minor: 16000,
      allocated_minor: 16000,
      unallocated_minor: 0,
      idempotency_key: 'r1',
      created_at: '2026-09-10T00:00:00Z',
    },
  ];
  const notes: ArNoteRecord[] = [];
  const writeOffs: ArWriteOffRecord[] = [];
  const stmt = buildCustomerStatement({
    customer,
    invoices,
    receipts,
    notes,
    writeOffs,
    fromDate: '2026-09-01',
    toDate: '2026-12-31',
    asOfDate: '2026-12-06',
  });
  assert.equal(stmt.opening_balance_minor, 116000);
  assert.equal(stmt.closing_balance_minor, 158000);
});
