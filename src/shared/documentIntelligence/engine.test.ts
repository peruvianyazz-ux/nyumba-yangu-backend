import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildProposedJournalForApprovedDocument,
  calibrateFieldConfidences,
  diffExtractionFields,
  extractJsonObjectFromModelText,
  normalizeDraftPayload,
  recomputeDraftTotalsMinor,
  resolveEffectiveDocIntelQuotaRule,
} from './engine.ts';
import type { CoaAccountPostable } from '../accounting/posting.ts';
import type { TaxRateRuleRow } from '../migration/normalizeVendorState.ts';
import type {
  DocIntelConfidenceStatRow,
  DocIntelQuotaRuleRow,
} from './types.ts';

const SAMPLE_TAX_RULES: TaxRateRuleRow[] = [
  {
    id: 'tax_b_16',
    tax_ty_cd: 'B',
    rate_bps: 1600,
    effective_from: '2020-01-01',
    effective_to: null,
    verification_status: 'VERIFIED',
  },
  {
    id: 'tax_d_0',
    tax_ty_cd: 'D',
    rate_bps: 0,
    effective_from: '2020-01-01',
    effective_to: null,
    verification_status: 'VERIFIED',
  },
];

const SAMPLE_COA: CoaAccountPostable[] = [
  { business_id: 'biz_1', account_code: '1010', name: 'Cash on Hand', account_type: 'ASSET', normal_side: 'DEBIT', is_system: 1, active: 1, is_postable: 1 },
  { business_id: 'biz_1', account_code: '1020', name: 'M-Pesa Till', account_type: 'ASSET', normal_side: 'DEBIT', is_system: 1, active: 1, is_postable: 1 },
  { business_id: 'biz_1', account_code: '1030', name: 'Bank Current', account_type: 'ASSET', normal_side: 'DEBIT', is_system: 1, active: 1, is_postable: 1 },
  { business_id: 'biz_1', account_code: '1300', name: 'Inventory', account_type: 'ASSET', normal_side: 'DEBIT', is_system: 1, active: 1, is_postable: 1 },
  { business_id: 'biz_1', account_code: '1350', name: 'Input VAT Receivable', account_type: 'ASSET', normal_side: 'DEBIT', is_system: 1, active: 1, is_postable: 1 },
  { business_id: 'biz_1', account_code: '2010', name: 'Accounts Payable', account_type: 'LIABILITY', normal_side: 'CREDIT', is_system: 1, active: 1, is_postable: 1 },
  { business_id: 'biz_1', account_code: '2015', name: 'GRN Accrued Payable', account_type: 'LIABILITY', normal_side: 'CREDIT', is_system: 1, active: 1, is_postable: 1 },
  { business_id: 'biz_1', account_code: '2990', name: 'Suspense / Clearing', account_type: 'LIABILITY', normal_side: 'CREDIT', is_system: 1, active: 1, is_postable: 1 },
  { business_id: 'biz_1', account_code: '5230', name: 'General Operating Expense', account_type: 'EXPENSE', normal_side: 'DEBIT', is_system: 1, active: 1, is_postable: 1 },
  { business_id: 'biz_1', account_code: '5270', name: 'Bank Charges', account_type: 'EXPENSE', normal_side: 'DEBIT', is_system: 1, active: 1, is_postable: 1 },
];

test('resolveEffectiveDocIntelQuotaRule prioritizes business-specific verified rules and effective dates', () => {
  const rules: DocIntelQuotaRuleRow[] = [
    {
      id: 'seed_free',
      business_id: '*',
      tier_id: 'free',
      daily_scan_limit: 5,
      daily_cache_hit_limit: 100,
      max_file_bytes: 2_097_152,
      cache_ttl_days: 30,
      effective_from: '2026-01-01',
      effective_to: null,
      verification_status: 'NEEDS_VERIFICATION',
      active: 1,
      note: 'Global seed',
      updated_at: '2026-01-01T00:00:00Z',
    },
    {
      id: 'biz_override',
      business_id: 'biz_1',
      tier_id: '*',
      daily_scan_limit: 40,
      daily_cache_hit_limit: 400,
      max_file_bytes: 4_194_304,
      cache_ttl_days: 45,
      effective_from: '2026-06-01',
      effective_to: null,
      verification_status: 'VERIFIED',
      active: 1,
      note: 'Verified override',
      updated_at: '2026-06-01T00:00:00Z',
    },
  ];

  const resolvedEarly = resolveEffectiveDocIntelQuotaRule(rules, 'biz_1', 'free', '2026-03-15');
  assert.equal(resolvedEarly?.id, 'seed_free');
  assert.equal(resolvedEarly?.verification_status, 'NEEDS_VERIFICATION');

  const resolvedLater = resolveEffectiveDocIntelQuotaRule(rules, 'biz_1', 'free', '2026-06-15');
  assert.equal(resolvedLater?.id, 'biz_override');
  assert.equal(resolvedLater?.daily_scan_limit, 40);
});

test('extractJsonObjectFromModelText strips markdown fences and parses JSON cleanly', () => {
  const parsed = extractJsonObjectFromModelText(
    '```json\n{"supplier_name": "Bidco Africa", "total_major": 1160}\n```'
  );
  assert.equal(parsed.supplier_name, 'Bidco Africa');
  assert.equal(parsed.total_major, 1160);
});

test('normalizeDraftPayload and recomputeDraftTotalsMinor use integer minor units cleanly', () => {
  const { draft, rawConfidencesBps } = normalizeDraftPayload({
    raw: {
      supplier_name: 'Kapa Oil Refineries',
      supplier_kra_pin: 'P000592110Z',
      document_no: 'INV-9021',
      document_date: '2026-05-10',
      currency: 'KES',
      tax_ty_cd: 'B',
      tax_inclusive: true,
      line_items: [
        {
          description: 'Cooking Oil 20L Jerrycan',
          qty: 2,
          unit_cost_major: 5800,
          tax_ty_cd: 'B',
          tax_inclusive: true,
        },
      ],
      field_confidences: {
        supplier_name: 0.94,
        document_no: 0.89,
        total_minor: 0.91,
      },
    },
    documentType: 'supplier_invoice',
  });

  const totals = recomputeDraftTotalsMinor({ draft, taxRules: SAMPLE_TAX_RULES });
  assert.equal(totals.total_minor, 1_160_000);
  assert.equal(totals.subtotal_minor, 1_000_000);
  assert.equal(totals.tax_minor, 160_000);
  assert.equal(rawConfidencesBps.supplier_name, 9400);
});

test('calibrateFieldConfidences lowers confidence and flags fields with historical corrections', () => {
  const stats: DocIntelConfidenceStatRow[] = [
    {
      business_id: 'biz_1',
      document_type: 'supplier_invoice',
      vision_model: 'gemini-2.5-flash',
      field_name: 'supplier_kra_pin',
      sample_count: 5,
      exact_match_count: 1,
      correction_count: 4,
      sum_raw_confidence_bps: 45_000,
      last_accuracy_bps: 2000,
      updated_at: '2026-05-10T00:00:00Z',
    },
    {
      business_id: 'biz_1',
      document_type: 'supplier_invoice',
      vision_model: 'gemini-2.5-flash',
      field_name: 'total_minor',
      sample_count: 5,
      exact_match_count: 5,
      correction_count: 0,
      sum_raw_confidence_bps: 45_000,
      last_accuracy_bps: 10_000,
      updated_at: '2026-05-10T00:00:00Z',
    },
  ];

  const calibrated = calibrateFieldConfidences({
    documentType: 'supplier_invoice',
    rawConfidencesBps: {
      supplier_kra_pin: 9000,
      total_minor: 8200,
    },
    statsRows: stats,
  });

  assert.equal(calibrated.fields.supplier_kra_pin.needs_attention, true);
  assert.ok(calibrated.fields.supplier_kra_pin.calibrated_confidence_bps < 6000);
  assert.equal(calibrated.fields.supplier_kra_pin.historical_accuracy_bps, 2000);

  assert.equal(calibrated.fields.total_minor.needs_attention, false);
  assert.ok(calibrated.fields.total_minor.calibrated_confidence_bps > 9000);
});

test('diffExtractionFields detects exact matches vs edits and buildProposedJournal balances for invoices and bank statements', () => {
  const { draft: rawDraft, rawConfidencesBps } = normalizeDraftPayload({
    raw: {
      supplier_name: 'Pwani Oil Products',
      document_no: 'INV-100',
      document_date: '2026-05-11',
      tax_ty_cd: 'B',
      tax_inclusive: true,
      subtotal_major: 1000,
      tax_major: 160,
      total_major: 1160,
    },
    documentType: 'supplier_invoice',
  });

  const conf = calibrateFieldConfidences({
    documentType: 'supplier_invoice',
    rawConfidencesBps,
    statsRows: [],
  });

  const editedDraft = {
    ...rawDraft,
    supplier_kra_pin: 'P051111222A',
    document_no: 'INV-100A',
  };

  const diffs = diffExtractionFields({
    rawDraft,
    approvedDraft: editedDraft,
    confidenceSummary: conf,
  });

  const pinDiff = diffs.find((d) => d.field_name === 'supplier_kra_pin');
  const nameDiff = diffs.find((d) => d.field_name === 'supplier_name');
  assert.equal(pinDiff?.was_corrected, true);
  assert.equal(nameDiff?.was_corrected, false);

  const proposedInvoice = buildProposedJournalForApprovedDocument({
    businessId: 'biz_1',
    branchId: 'main',
    extractionId: 'ext_1',
    targetChoice: 'bill',
    targetRecordId: 'supinv_draft_1',
    draft: editedDraft,
    taxRules: SAMPLE_TAX_RULES,
    coa: SAMPLE_COA,
    actorUid: 'owner_1',
  });
  assert.equal(proposedInvoice.total_debit_minor, proposedInvoice.total_credit_minor);
  assert.equal(proposedInvoice.total_debit_minor, 116_000);
  assert.equal(proposedInvoice.approval_target_type, 'SUPPLIER_INVOICE_DRAFT');

  const { draft: bankDraft } = normalizeDraftPayload({
    raw: {
      supplier_name: 'KCB Bank Kenya',
      document_no: 'STMT-MAY-2026',
      document_date: '2026-05-31',
      statement_lines: [
        {
          tx_date: '2026-05-15',
          reference: 'FEE-01',
          description: 'Monthly Ledger Fee',
          debit_major: 550,
          credit_major: 0,
          suggested_account_code: '5270',
        },
        {
          tx_date: '2026-05-18',
          reference: 'MPESA-SETTLE',
          description: 'M-Pesa Till Settlement',
          debit_major: 0,
          credit_major: 15000,
          suggested_account_code: '2990',
        },
      ],
    },
    documentType: 'bank_statement',
  });

  const proposedStmt = buildProposedJournalForApprovedDocument({
    businessId: 'biz_1',
    branchId: 'main',
    extractionId: 'ext_2',
    targetChoice: 'expense',
    targetRecordId: 'exp_draft_1',
    draft: bankDraft,
    taxRules: SAMPLE_TAX_RULES,
    coa: SAMPLE_COA,
    actorUid: 'owner_1',
  });
  assert.equal(proposedStmt.total_debit_minor, proposedStmt.total_credit_minor);
  assert.equal(proposedStmt.total_debit_minor, 1_555_000);
});
