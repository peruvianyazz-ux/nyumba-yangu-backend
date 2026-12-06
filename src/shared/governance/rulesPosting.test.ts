import assert from 'node:assert/strict';
import test from 'node:test';
import type { TaxRateRuleRow } from '../migration/normalizeVendorState.ts';
import {
  buildDefaultSeedBusinessRules,
  enforceRules,
} from '../rules.ts';
import {
  ApprovalRuleError,
  assertExpenseNotSelfApproved,
  assertSupplierInvoicePayable,
  buildJournalForApprovedExpense,
  buildJournalForSupplierInvoiceApproval,
  buildJournalForSupplierInvoicePayment,
  computeEffectiveMinorTaxBreakdown,
  type BusinessExpenseRecord,
  type SupplierInvoiceRecord,
} from './approvals.ts';

const SAMPLE_TAX_RULES: TaxRateRuleRow[] = [
  {
    id: 'vat_2020',
    tax_ty_cd: 'B',
    rate_bps: 1400,
    effective_from: '2020-04-01',
    effective_to: '2020-12-31',
    verification_status: 'VERIFIED',
  },
  {
    id: 'vat_current',
    tax_ty_cd: 'B',
    rate_bps: 1600,
    effective_from: '2021-01-01',
    effective_to: null,
    verification_status: 'NEEDS_VERIFICATION',
  },
  {
    id: 'vat_exempt',
    tax_ty_cd: 'D',
    rate_bps: 0,
    effective_from: '2020-01-01',
    effective_to: null,
    verification_status: 'NEEDS_VERIFICATION',
  },
];

test('effective-dated tax breakdown uses integer minor units without float drift', () => {
  const legacy = computeEffectiveMinorTaxBreakdown({
    totalMinor: 114000,
    taxRules: SAMPLE_TAX_RULES,
    taxTyCd: 'B',
    asOfDate: '2020-08-01',
    taxInclusive: true,
  });
  assert.equal(legacy.rateBps, 1400);
  assert.equal(legacy.subtotalMinor, 100000);
  assert.equal(legacy.taxMinor, 14000);
  assert.equal(legacy.totalMinor, 114000);

  const current = computeEffectiveMinorTaxBreakdown({
    totalMinor: 116000,
    taxRules: SAMPLE_TAX_RULES,
    taxTyCd: 'B',
    asOfDate: '2026-06-15',
    taxInclusive: true,
  });
  assert.equal(current.rateBps, 1600);
  assert.equal(current.subtotalMinor, 100000);
  assert.equal(current.taxMinor, 16000);
  assert.equal(current.totalMinor, 116000);

  const exempt = computeEffectiveMinorTaxBreakdown({
    totalMinor: 50050,
    taxRules: SAMPLE_TAX_RULES,
    taxTyCd: 'D',
    asOfDate: '2026-06-15',
    taxInclusive: true,
  });
  assert.equal(exempt.rateBps, 0);
  assert.equal(exempt.subtotalMinor, 50050);
  assert.equal(exempt.taxMinor, 0);
});

test('monetary rule thresholds evaluate discount bps, sale minor, and PO 2-approver minor amounts', () => {
  const rules = buildDefaultSeedBusinessRules('biz_1', '2026-12-06T00:00:00Z');

  const highDisc = enforceRules(rules, {
    business_id: 'biz_1',
    branch_id: 'main',
    flow: 'pos_discount',
    as_of_date: '2026-12-06',
    actor_uid: 'cashier_1',
    metrics: { discount_pct_bps: 2000, sale_total_minor: 50000 },
  });
  assert.equal(highDisc.decision, 'require_approval');
  assert.equal(highDisc.required_approvals, 1);

  const highSale = enforceRules(rules, {
    business_id: 'biz_1',
    branch_id: 'main',
    flow: 'pos_sale',
    as_of_date: '2026-12-06',
    actor_uid: 'cashier_1',
    metrics: { sale_total_minor: 15000000 },
  });
  assert.equal(highSale.decision, 'flag');
  assert.equal(highSale.flagged, true);

  const largePo = enforceRules(rules, {
    business_id: 'biz_1',
    branch_id: 'main',
    flow: 'purchase_order',
    as_of_date: '2026-12-06',
    actor_uid: 'buyer_1',
    metrics: { po_total_minor: 7500000 },
  });
  assert.equal(largePo.decision, 'require_approval');
  assert.equal(largePo.required_approvals, 2);
});

test('supplier invoice and expense postings produce balanced erpAccounting journals and block invalid states', () => {
  const pendingInvoice: SupplierInvoiceRecord = {
    id: 'sinv_1',
    business_id: 'biz_1',
    legal_entity_id: 'ent_1',
    branch_id: 'main',
    invoice_no: 'INV-9001',
    supplier_name: 'Nairobi Distributors Ltd',
    invoice_date: '2026-12-06',
    subtotal_minor: 100000,
    tax_minor: 16000,
    total_minor: 116000,
    tax_ty_cd: 'B',
    approval_status: 'PENDING_APPROVAL',
    payment_status: 'UNPAID',
    paid_minor: 0,
    created_by_uid: 'staff_1',
    created_at: '2026-12-06T08:00:00Z',
    updated_at: '2026-12-06T08:00:00Z',
  };

  assert.throws(
    () => assertSupplierInvoicePayable(pendingInvoice),
    (err: unknown) =>
      err instanceof ApprovalRuleError && err.code === 'SUPPLIER_INVOICE_UNAPPROVED'
  );

  const approvedInvoice: SupplierInvoiceRecord = {
    ...pendingInvoice,
    approval_status: 'APPROVED',
  };
  assert.doesNotThrow(() => assertSupplierInvoicePayable(approvedInvoice));

  const approvalJournal = buildJournalForSupplierInvoiceApproval({
    journalId: 'j_sinv_1',
    invoice: approvedInvoice,
    createdBy: 'manager_1',
    createdAt: '2026-12-06T09:00:00Z',
  });
  assert.ok(approvalJournal?.lines);
  assert.equal(approvalJournal.total_debit_kes, 1160);
  assert.equal(approvalJournal.total_credit_kes, 1160);
  assert.equal(approvalJournal.lines.length, 3);
  assert.equal(approvalJournal.lines[0].account_code, '1300');
  assert.equal(approvalJournal.lines[0].debit_kes, 1000);
  assert.equal(approvalJournal.lines[1].account_code, '1350');
  assert.equal(approvalJournal.lines[1].debit_kes, 160);
  assert.equal(approvalJournal.lines[2].account_code, '2010');
  assert.equal(approvalJournal.lines[2].credit_kes, 1160);

  const paymentJournal = buildJournalForSupplierInvoicePayment({
    journalId: 'j_sinv_pay_1',
    invoice: approvedInvoice,
    paymentMethod: 'mpesa',
    paidMinor: 116000,
    entryDate: '2026-12-06',
    createdBy: 'accountant_1',
    createdAt: '2026-12-06T09:30:00Z',
  });
  assert.ok(paymentJournal?.lines);
  assert.equal(paymentJournal.total_debit_kes, 1160);
  assert.equal(paymentJournal.total_credit_kes, 1160);
  assert.equal(paymentJournal.lines[0].account_code, '2010');
  assert.equal(paymentJournal.lines[1].account_code, '1020');

  assert.throws(
    () => assertExpenseNotSelfApproved('staff_1', 'staff_1'),
    (err: unknown) =>
      err instanceof ApprovalRuleError && err.code === 'SELF_APPROVAL_FORBIDDEN'
  );

  const expense: BusinessExpenseRecord = {
    id: 'exp_1',
    business_id: 'biz_1',
    legal_entity_id: 'ent_1',
    branch_id: 'main',
    expense_date: '2026-12-06',
    category_code: '5230',
    title: 'Fuel generator',
    payment_method: 'cash',
    subtotal_minor: 50000,
    tax_minor: 8000,
    total_minor: 58000,
    tax_ty_cd: 'B',
    approval_status: 'APPROVED',
    submitted_by_uid: 'staff_1',
    approved_by_uid: 'manager_1',
    created_at: '2026-12-06T10:00:00Z',
    updated_at: '2026-12-06T10:00:00Z',
  };
  assert.doesNotThrow(() =>
    assertExpenseNotSelfApproved(expense.submitted_by_uid, expense.approved_by_uid || '')
  );

  const expenseJournal = buildJournalForApprovedExpense({
    journalId: 'j_exp_1',
    expense,
    createdBy: 'manager_1',
    createdAt: '2026-12-06T10:00:00Z',
  });
  assert.ok(expenseJournal?.lines);
  assert.equal(expenseJournal.total_debit_kes, 580);
  assert.equal(expenseJournal.total_credit_kes, 580);
  assert.equal(expenseJournal.lines[0].debit_kes, 500);
  assert.equal(expenseJournal.lines[1].debit_kes, 80);
  assert.equal(expenseJournal.lines[2].credit_kes, 580);
});
