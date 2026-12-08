import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildGrnJournalInput,
  buildReorderDraftPoSuggestions,
  buildSupplierPriceComparison,
  buildThreeWayMatchJournalInput,
  computePurchaseOrderLines,
  computeSupplierEvaluationScore,
  evaluatePoApprovalRequirement,
  evaluatePoHumanApproval,
  evaluatePoSubmitTransition,
  evaluateThreeWayMatch,
  ProcurementDomainError,
  resolveProcurementPolicyBundle,
  validateGrnReceiptLines,
  validateRequisitionLines,
} from './engine.ts';
import type {
  GrnLineRecord,
  ProcurementRuleRecord,
  PurchaseOrderLineRecord,
  SupplierPriceHistoryRecord,
} from './types.ts';
import type { TaxRateRuleRow } from '../migration/normalizeVendorState.ts';

const BIZ_ID = 'biz_proc_test';

function makeRules(): ProcurementRuleRecord[] {
  const ts = '2026-01-01T00:00:00.000Z';
  const rows: Array<{
    key: ProcurementRuleRecord['rule_key'];
    val: number;
    unit: ProcurementRuleRecord['unit'];
  }> = [
    { key: 'PO_APPROVAL_LIMIT_L1_MINOR', val: 1_000_000, unit: 'minor' },
    { key: 'PO_APPROVAL_LIMIT_L2_MINOR', val: 5_000_000, unit: 'minor' },
    { key: 'MATCH_QTY_TOLERANCE_BPS', val: 200, unit: 'bps' },
    { key: 'MATCH_PRICE_TOLERANCE_BPS', val: 100, unit: 'bps' },
    { key: 'SUPPLIER_WEIGHT_DELIVERY_BPS', val: 3500, unit: 'bps' },
    { key: 'SUPPLIER_WEIGHT_ACCURACY_BPS', val: 3500, unit: 'bps' },
    { key: 'SUPPLIER_WEIGHT_PRICE_BPS', val: 3000, unit: 'bps' },
    { key: 'REORDER_MAX_DRAFT_LINES', val: 50, unit: 'count' },
  ];
  return rows.map((r, i) => ({
    id: `pr_${i}`,
    business_id: BIZ_ID,
    branch_id: '*',
    rule_key: r.key,
    value_int: r.val,
    unit: r.unit,
    effective_from: '2025-01-01',
    effective_to: null,
    verification_status: 'NEEDS_VERIFICATION',
    active: 1,
    created_at: ts,
    updated_at: ts,
  }));
}

const TAX_RULES: TaxRateRuleRow[] = [
  {
    id: 'tax_b',
    tax_ty_cd: 'B',
    rate_bps: 1600,
    effective_from: '2025-01-01',
    effective_to: null,
    verification_status: 'NEEDS_VERIFICATION',
  },
  {
    id: 'tax_a',
    tax_ty_cd: 'A',
    rate_bps: 0,
    effective_from: '2025-01-01',
    effective_to: null,
    verification_status: 'NEEDS_VERIFICATION',
  },
];

test('requisition validation & PO tax calculations use integer minor units', () => {
  const req = validateRequisitionLines([
    {
      sku_id: 'sku_sugar',
      item_name: 'Kabras Sugar 2kg',
      qty_requested: 20,
      estimated_unit_cost_minor: 25_000,
    },
    {
      sku_id: 'sku_flour',
      item_name: 'Pembe Maize Meal 2kg',
      qty_requested: 10,
      estimated_unit_cost_minor: 14_000,
    },
  ]);
  assert.equal(req.estimated_total_minor, 640_000);

  const poCalc = computePurchaseOrderLines({
    poDate: '2026-06-15',
    taxRules: TAX_RULES,
    lines: [
      {
        sku_id: 'sku_sugar',
        item_name: 'Kabras Sugar 2kg',
        qty_ordered: 20,
        unit_cost_minor: 25_000,
        tax_ty_cd: 'B',
        tax_inclusive: false,
      },
    ],
  });
  assert.equal(poCalc.subtotal_minor, 500_000);
  assert.equal(poCalc.tax_minor, 80_000);
  assert.equal(poCalc.total_minor, 580_000);
});

test('PO approval limits enforce 0/1/2 approvals and maker-checker, and REORDER_DRAFT always requires human approval', () => {
  const policy = resolveProcurementPolicyBundle(makeRules(), {
    business_id: BIZ_ID,
    branch_id: 'main',
    as_of_date: '2026-06-15',
  });

  // Below L1 manual PO -> auto-approved on submit
  const lowReq = evaluatePoApprovalRequirement({
    po_total_minor: 500_000,
    source_mode: 'MANUAL',
    policy,
  });
  assert.equal(lowReq.required_approvals, 0);

  // Below L1 REORDER_DRAFT -> STILL requires human approval
  const draftReq = evaluatePoApprovalRequirement({
    po_total_minor: 500_000,
    source_mode: 'REORDER_DRAFT',
    policy,
  });
  assert.equal(draftReq.required_approvals, 1);
  assert.equal(draftReq.tier, 'SYSTEM_DRAFT_REQUIRES_HUMAN');

  const draftSubmit = evaluatePoSubmitTransition({
    po: {
      id: 'po_draft_1',
      status: 'DRAFT',
      total_minor: 500_000,
      source_mode: 'REORDER_DRAFT',
      required_approvals: 1,
    },
    policy,
  });
  assert.equal(draftSubmit.next_status, 'PENDING_APPROVAL');

  // Above L2 -> requires 2 distinct approvers
  const highSubmit = evaluatePoSubmitTransition({
    po: {
      id: 'po_high_1',
      status: 'DRAFT',
      total_minor: 6_000_000,
      source_mode: 'MANUAL',
      required_approvals: 0,
    },
    policy,
  });
  assert.equal(highSubmit.next_status, 'PENDING_APPROVAL');
  assert.equal(highSubmit.required_approvals, 2);

  // Self approval rejected without owner override
  assert.throws(
    () =>
      evaluatePoHumanApproval({
        po: {
          id: 'po_high_1',
          status: 'PENDING_APPROVAL',
          source_mode: 'MANUAL',
          required_approvals: 2,
          approval_count: 0,
          approver_uids_json: '[]',
          submitted_by: 'u_buyer',
          created_by: 'u_buyer',
        },
        approver_uid: 'u_buyer',
        decision: 'APPROVE',
      }),
    ProcurementDomainError
  );

  // First signature -> stays PENDING_APPROVAL
  const sig1 = evaluatePoHumanApproval({
    po: {
      id: 'po_high_1',
      status: 'PENDING_APPROVAL',
      source_mode: 'MANUAL',
      required_approvals: 2,
      approval_count: 0,
      approver_uids_json: '[]',
      submitted_by: 'u_buyer',
      created_by: 'u_buyer',
    },
    approver_uid: 'u_mgr_1',
    decision: 'APPROVE',
  });
  assert.equal(sig1.next_status, 'PENDING_APPROVAL');
  assert.equal(sig1.next_approval_count, 1);

  // Duplicate same approver rejected
  assert.throws(
    () =>
      evaluatePoHumanApproval({
        po: {
          id: 'po_high_1',
          status: 'PENDING_APPROVAL',
          source_mode: 'MANUAL',
          required_approvals: 2,
          approval_count: 1,
          approver_uids_json: JSON.stringify(sig1.next_approver_uids),
          submitted_by: 'u_buyer',
          created_by: 'u_buyer',
        },
        approver_uid: 'u_mgr_1',
        decision: 'APPROVE',
      }),
    ProcurementDomainError
  );

  // Second distinct approver -> APPROVED
  const sig2 = evaluatePoHumanApproval({
    po: {
      id: 'po_high_1',
      status: 'PENDING_APPROVAL',
      source_mode: 'MANUAL',
      required_approvals: 2,
      approval_count: 1,
      approver_uids_json: JSON.stringify(sig1.next_approver_uids),
      submitted_by: 'u_buyer',
      created_by: 'u_buyer',
    },
    approver_uid: 'u_owner_2',
    decision: 'APPROVE',
  });
  assert.equal(sig2.next_status, 'APPROVED');
  assert.equal(sig2.completed, true);
});

test('partial GRNs track open quantities, prevent over-receipt, and post balanced Inventory/GRNI journals', () => {
  const poLines: PurchaseOrderLineRecord[] = [
    {
      id: 'pol_1',
      po_id: 'po_1',
      business_id: BIZ_ID,
      line_no: 1,
      sku_id: 'sku_sugar',
      item_name: 'Kabras Sugar 2kg',
      qty_ordered: 100,
      qty_received: 0,
      qty_rejected: 0,
      qty_billed: 0,
      unit_cost_minor: 25_000,
      tax_ty_cd: 'B',
      tax_inclusive: 0,
      tax_rate_bps: 1600,
      taxable_minor: 2_500_000,
      tax_minor: 400_000,
      line_total_minor: 2_900_000,
      created_at: '2026-06-01',
      updated_at: '2026-06-01',
    },
  ];

  // First partial delivery: 42 delivered, 40 accepted, 2 damaged/rejected
  const grn1 = validateGrnReceiptLines({
    po: { id: 'po_1', status: 'ISSUED', po_no: 'PO-2026-0001' },
    poLines,
    grnInputs: [{ po_line_id: 'pol_1', qty_delivered: 42, qty_accepted: 40, qty_rejected: 2, rejection_reason: 'Torn bags' }],
  });
  assert.equal(grn1.is_partial, true);
  assert.equal(grn1.next_po_status, 'PARTIALLY_RECEIVED');
  assert.equal(grn1.accepted_value_minor, 1_000_000);

  const j1 = buildGrnJournalInput({
    grn_id: 'grn_1',
    grn_no: 'GRN-001',
    po_no: 'PO-2026-0001',
    business_id: BIZ_ID,
    branch_id: 'main',
    received_date: '2026-06-05',
    supplier_name: 'Nairobi Distributors Ltd',
    accepted_value_minor: grn1.accepted_value_minor,
  });
  assert.equal(j1.lines[0].account_code, '1300');
  assert.equal(j1.lines[0].debit_minor, 1_000_000);
  assert.equal(j1.lines[1].account_code, '2015');
  assert.equal(j1.lines[1].credit_minor, 1_000_000);

  // Over-receipt blocked (remaining open is 60, trying 65)
  const updatedPoLines = [{ ...poLines[0], qty_received: 40, qty_rejected: 2 }];
  assert.throws(
    () =>
      validateGrnReceiptLines({
        po: { id: 'po_1', status: 'PARTIALLY_RECEIVED', po_no: 'PO-2026-0001' },
        poLines: updatedPoLines,
        grnInputs: [{ po_line_id: 'pol_1', qty_delivered: 65, qty_accepted: 65 }],
      }),
    ProcurementDomainError
  );

  // Second partial delivery completes PO (remaining 60)
  const grn2 = validateGrnReceiptLines({
    po: { id: 'po_1', status: 'PARTIALLY_RECEIVED', po_no: 'PO-2026-0001' },
    poLines: updatedPoLines,
    grnInputs: [{ po_line_id: 'pol_1', qty_delivered: 60, qty_accepted: 60 }],
  });
  assert.equal(grn2.is_partial, false);
  assert.equal(grn2.next_po_status, 'RECEIVED');
  assert.equal(grn2.accepted_value_minor, 1_500_000);
});

test('3-way match validates tolerances, blocks excess variance, and builds balanced GRNI/VAT/PPV/AP journals', () => {
  const policy = resolveProcurementPolicyBundle(makeRules(), {
    business_id: BIZ_ID,
    branch_id: 'main',
    as_of_date: '2026-06-15',
  });
  const poLines: PurchaseOrderLineRecord[] = [
    {
      id: 'pol_1',
      po_id: 'po_1',
      business_id: BIZ_ID,
      line_no: 1,
      sku_id: 'sku_sugar',
      item_name: 'Kabras Sugar 2kg',
      qty_ordered: 100,
      qty_received: 100,
      qty_rejected: 0,
      qty_billed: 0,
      unit_cost_minor: 25_000,
      tax_ty_cd: 'B',
      tax_inclusive: 0,
      tax_rate_bps: 1600,
      taxable_minor: 2_500_000,
      tax_minor: 400_000,
      line_total_minor: 2_900_000,
      created_at: '2026-06-01',
      updated_at: '2026-06-01',
    },
  ];
  const grnLines: GrnLineRecord[] = [
    {
      id: 'grnl_1',
      grn_id: 'grn_1',
      po_id: 'po_1',
      po_line_id: 'pol_1',
      business_id: BIZ_ID,
      line_no: 1,
      sku_id: 'sku_sugar',
      item_name: 'Kabras Sugar 2kg',
      qty_delivered: 100,
      qty_accepted: 100,
      qty_rejected: 0,
      unit_cost_minor: 25_000,
      accepted_value_minor: 2_500_000,
      qty_matched: 0,
      created_at: '2026-06-05',
    },
  ];

  // Case 1: Excess price variance (+5% vs 1% tolerance) -> BLOCKED_VARIANCE
  const blocked = evaluateThreeWayMatch({
    match_id: 'm_blocked',
    business_id: BIZ_ID,
    po: { id: 'po_1', po_no: 'PO-001', supplier_id: 'sup_1', supplier_name: 'Sup 1', currency: 'KES' },
    poLines,
    grnLines,
    billLines: [{ po_line_id: 'pol_1', bill_qty: 100, bill_unit_cost_minor: 26_250, tax_ty_cd: 'B', tax_inclusive: false }],
    matchDate: '2026-06-10',
    taxRules: TAX_RULES,
    policy,
  });
  assert.equal(blocked.match_status, 'BLOCKED_VARIANCE');
  assert.equal(blocked.should_post_journal, false);

  // Case 2: Within tolerance (+0.8% = +200 minor/unit -> 20,000 minor PPV) -> VARIANCE_WITHIN_TOLERANCE
  const within = evaluateThreeWayMatch({
    match_id: 'm_within',
    business_id: BIZ_ID,
    po: { id: 'po_1', po_no: 'PO-001', supplier_id: 'sup_1', supplier_name: 'Sup 1', currency: 'KES' },
    poLines,
    grnLines,
    billLines: [{ po_line_id: 'pol_1', bill_qty: 100, bill_unit_cost_minor: 25_200, tax_ty_cd: 'B', tax_inclusive: false }],
    matchDate: '2026-06-10',
    taxRules: TAX_RULES,
    policy,
  });
  assert.equal(within.match_status, 'VARIANCE_WITHIN_TOLERANCE');
  assert.equal(within.should_post_journal, true);
  assert.equal(within.grni_cleared_minor, 2_500_000);
  assert.equal(within.ppv_minor, 20_000);
  assert.equal(within.input_vat_minor, 403_200);
  assert.equal(within.bill_total_minor, 2_923_200);

  const journal = buildThreeWayMatchJournalInput({
    match_id: 'm_within',
    match_no: 'MATCH-001',
    bill_no: 'INV-889',
    po_no: 'PO-001',
    business_id: BIZ_ID,
    branch_id: 'main',
    match_date: '2026-06-10',
    supplier_name: 'Sup 1',
    grni_cleared_minor: within.grni_cleared_minor,
    input_vat_minor: within.input_vat_minor,
    ppv_minor: within.ppv_minor,
    bill_total_minor: within.bill_total_minor,
  });
  const totalDebit = journal.lines.reduce((s, l) => s + Number(l.debit_minor || 0), 0);
  const totalCredit = journal.lines.reduce((s, l) => s + Number(l.credit_minor || 0), 0);
  assert.equal(totalDebit, totalCredit);
  assert.equal(totalDebit, 2_923_200);
});

test('supplier evaluation scoring, price comparison, and reorder-driven draft POs work accurately', () => {
  const policy = resolveProcurementPolicyBundle(makeRules(), {
    business_id: BIZ_ID,
    branch_id: 'main',
    as_of_date: '2026-06-15',
  });

  const score = computeSupplierEvaluationScore({
    business_id: BIZ_ID,
    as_of_date: '2026-06-15',
    policy,
    metrics: {
      supplier_id: 'sup_a',
      supplier_name: 'Alpha Foods',
      grn_count: 10,
      on_time_count: 9,
      total_delivered_qty: 1000,
      total_accepted_qty: 980,
      match_count: 10,
      clean_match_count: 9,
      avg_quoted_or_po_unit_cost_minor: 24_000,
      benchmark_avg_unit_cost_minor: 25_000,
    },
  });
  assert.equal(score.delivery_score_bps, 9000);
  assert.equal(score.accuracy_score_bps, 9400);
  assert.ok(score.price_score_bps > 7500);
  assert.ok(score.composite_score_bps > 8500);

  const history: SupplierPriceHistoryRecord[] = [
    {
      id: 'ph_1',
      business_id: BIZ_ID,
      branch_id: 'main',
      supplier_id: 'sup_a',
      supplier_name: 'Alpha Foods',
      sku_id: 'sku_sugar',
      item_name: 'Kabras Sugar 2kg',
      unit_cost_minor: 24_000,
      currency: 'KES',
      source_type: 'QUOTE',
      effective_date: '2026-06-01',
      lead_time_days: 2,
      created_at: '2026-06-01T08:00:00.000Z',
    },
    {
      id: 'ph_2',
      business_id: BIZ_ID,
      branch_id: 'main',
      supplier_id: 'sup_b',
      supplier_name: 'Beta Wholesale',
      sku_id: 'sku_sugar',
      item_name: 'Kabras Sugar 2kg',
      unit_cost_minor: 26_000,
      currency: 'KES',
      source_type: 'PO',
      effective_date: '2026-06-02',
      lead_time_days: 3,
      created_at: '2026-06-02T08:00:00.000Z',
    },
  ];

  const comparison = buildSupplierPriceComparison({
    history,
    scoresBySupplierId: new Map([['sup_a', score.composite_score_bps]]),
  });
  assert.equal(comparison.length, 1);
  assert.equal(comparison[0].best_price_supplier_id, 'sup_a');
  assert.equal(comparison[0].spread_minor, 2_000);

  const plans = buildReorderDraftPoSuggestions({
    asOfDate: '2026-06-15',
    policy,
    priceComparisons: comparison,
    candidates: [
      {
        sku_id: 'sku_sugar',
        sku_name: 'Kabras Sugar 2kg',
        branch_id: 'main',
        warehouse_id: 'default',
        qty_on_hand: 8,
        reserved_qty: 3, // available = 5
        min_qty: 10,
        reorder_point: 15,
        reorder_qty: 40,
        max_qty: 80,
        open_po_qty: 0,
        preferred_supplier_id: null,
        fallback_unit_cost_minor: 25_000,
        lead_time_days: 2,
      },
      {
        sku_id: 'sku_covered',
        sku_name: 'Covered Item',
        branch_id: 'main',
        warehouse_id: 'default',
        qty_on_hand: 5,
        reserved_qty: 0,
        min_qty: 5,
        reorder_point: 10,
        reorder_qty: 20,
        max_qty: 50,
        open_po_qty: 20, // projected = 25 > 10 -> skipped!
        preferred_supplier_id: 'sup_a',
        fallback_unit_cost_minor: 10_000,
        lead_time_days: 1,
      },
    ],
  });

  assert.equal(plans.length, 1);
  assert.equal(plans[0].initial_status, 'DRAFT');
  assert.equal(plans[0].source_mode, 'REORDER_DRAFT');
  assert.equal(plans[0].requires_human_approval, true);
  assert.equal(plans[0].supplier_id, 'sup_a');
  assert.equal(plans[0].lines.length, 1);
  assert.equal(plans[0].lines[0].suggested_order_qty, 40);
  assert.equal(plans[0].lines[0].unit_cost_minor, 24_000);
});
