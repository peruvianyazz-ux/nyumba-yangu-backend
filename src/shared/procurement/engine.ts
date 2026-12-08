import {
  GRNI_CLEARING_CODE,
  PURCHASE_PRICE_VARIANCE_CODE,
  makeJournalId,
  type PostingJournalInput,
  type PostingLineInput,
} from '../accounting/posting.ts';
import {
  computeLineTaxMinor,
  resolveEffectiveTaxRule,
  type TaxRateRuleRow,
} from '../migration/normalizeVendorState.ts';
import type { ErpCurrencyCode } from '../types.ts';
import type {
  GrnLineInput,
  GrnLineRecord,
  ProcurementPolicyBundle,
  ProcurementRuleKey,
  ProcurementRuleRecord,
  PurchaseOrderLineInput,
  PurchaseOrderLineRecord,
  PurchaseOrderRecord,
  PurchaseOrderSourceMode,
  PurchaseRequisitionLineInput,
  ReorderCandidateInput,
  ReorderDraftLineSuggestion,
  ReorderDraftPoPlan,
  SupplierPriceComparisonRow,
  SupplierPriceComparisonSupplierEntry,
  SupplierPriceHistoryRecord,
  SupplierScoreMetricsInput,
  SupplierScoreSnapshot,
  ThreeWayMatchBillLineInput,
  ThreeWayMatchLineResult,
  ThreeWayMatchLineStatus,
  ThreeWayMatchStatus,
} from './types.ts';

export class ProcurementDomainError extends Error {
  readonly code: string;
  readonly status: number;
  readonly details?: Record<string, unknown>;

  constructor(
    code: string,
    message: string,
    status = 400,
    details?: Record<string, unknown>
  ) {
    super(message);
    this.name = 'ProcurementDomainError';
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

function asIntMinor(val: unknown): number {
  const n = Number(val ?? 0);
  if (!Number.isFinite(n)) return 0;
  return Math.trunc(n);
}

function roundQty(val: number): number {
  return Math.round(val * 10000) / 10000;
}

export function isIsoDate(val: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(val)) return false;
  const [y, m, d] = val.split('-').map((n) => Number.parseInt(n, 10));
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

export function addIsoDays(baseDate: string, days: number): string {
  if (!isIsoDate(baseDate)) {
    throw new ProcurementDomainError('INVALID_DATE', `Expected YYYY-MM-DD date, got '${baseDate}'.`);
  }
  const [y, m, d] = baseDate.split('-').map((n) => Number.parseInt(n, 10));
  const dt = new Date(Date.UTC(y, m - 1, d + Math.max(0, Math.trunc(days))));
  return dt.toISOString().slice(0, 10);
}

export function resolveEffectiveProcurementRule(
  rules: readonly ProcurementRuleRecord[],
  opts: {
    business_id: string;
    branch_id: string;
    rule_key: ProcurementRuleKey;
    as_of_date: string;
  }
): ProcurementRuleRecord {
  const cleanDate = String(opts.as_of_date || '').slice(0, 10);
  if (!isIsoDate(cleanDate)) {
    throw new ProcurementDomainError(
      'INVALID_DATE',
      `Invalid rule effective lookup date '${opts.as_of_date}'.`
    );
  }
  const branchCandidates = rules.filter((r) => {
    if (r.business_id !== opts.business_id) return false;
    if (r.rule_key !== opts.rule_key) return false;
    if (!r.active || Number(r.active) === 0) return false;
    if (r.branch_id !== opts.branch_id && r.branch_id !== '*') return false;
    const from = String(r.effective_from || '').slice(0, 10);
    const to = r.effective_to ? String(r.effective_to).slice(0, 10) : null;
    if (from && cleanDate < from) return false;
    if (to && cleanDate > to) return false;
    return true;
  });

  if (branchCandidates.length === 0) {
    throw new ProcurementDomainError(
      'MISSING_PROCUREMENT_RULE',
      `No effective-dated procurement rule '${opts.rule_key}' configured for ${cleanDate}.`,
      400
    );
  }

  branchCandidates.sort((a, b) => {
    const aBranchScore = a.branch_id === opts.branch_id ? 1 : 0;
    const bBranchScore = b.branch_id === opts.branch_id ? 1 : 0;
    if (aBranchScore !== bBranchScore) return bBranchScore - aBranchScore;
    if (a.effective_from !== b.effective_from) {
      return b.effective_from.localeCompare(a.effective_from);
    }
    return String(b.updated_at || '').localeCompare(String(a.updated_at || ''));
  });

  return branchCandidates[0];
}

export function resolveProcurementPolicyBundle(
  rules: readonly ProcurementRuleRecord[],
  opts: {
    business_id: string;
    branch_id: string;
    as_of_date: string;
  }
): ProcurementPolicyBundle {
  const keys: ProcurementRuleKey[] = [
    'PO_APPROVAL_LIMIT_L1_MINOR',
    'PO_APPROVAL_LIMIT_L2_MINOR',
    'MATCH_QTY_TOLERANCE_BPS',
    'MATCH_PRICE_TOLERANCE_BPS',
    'SUPPLIER_WEIGHT_DELIVERY_BPS',
    'SUPPLIER_WEIGHT_ACCURACY_BPS',
    'SUPPLIER_WEIGHT_PRICE_BPS',
    'REORDER_MAX_DRAFT_LINES',
  ];

  const resolved = new Map<ProcurementRuleKey, ProcurementRuleRecord>();
  const verificationByKey = {} as Record<
    ProcurementRuleKey,
    'VERIFIED' | 'NEEDS_VERIFICATION'
  >;

  for (const key of keys) {
    const r = resolveEffectiveProcurementRule(rules, {
      business_id: opts.business_id,
      branch_id: opts.branch_id,
      rule_key: key,
      as_of_date: opts.as_of_date,
    });
    resolved.set(key, r);
    verificationByKey[key] = r.verification_status;
  }

  const l1 = Math.trunc(resolved.get('PO_APPROVAL_LIMIT_L1_MINOR')!.value_int);
  const l2 = Math.trunc(resolved.get('PO_APPROVAL_LIMIT_L2_MINOR')!.value_int);

  return {
    po_approval_limit_l1_minor: l1,
    po_approval_limit_l2_minor: Math.max(l1, l2),
    match_qty_tolerance_bps: Math.trunc(resolved.get('MATCH_QTY_TOLERANCE_BPS')!.value_int),
    match_price_tolerance_bps: Math.trunc(resolved.get('MATCH_PRICE_TOLERANCE_BPS')!.value_int),
    supplier_weight_delivery_bps: Math.trunc(
      resolved.get('SUPPLIER_WEIGHT_DELIVERY_BPS')!.value_int
    ),
    supplier_weight_accuracy_bps: Math.trunc(
      resolved.get('SUPPLIER_WEIGHT_ACCURACY_BPS')!.value_int
    ),
    supplier_weight_price_bps: Math.trunc(
      resolved.get('SUPPLIER_WEIGHT_PRICE_BPS')!.value_int
    ),
    reorder_max_draft_lines: Math.max(
      1,
      Math.trunc(resolved.get('REORDER_MAX_DRAFT_LINES')!.value_int)
    ),
    verification_status_by_key: verificationByKey,
  };
}

export function validateRequisitionLines(
  lines: readonly PurchaseRequisitionLineInput[]
): {
  lines: Array<{
    line_no: number;
    sku_id: string | null;
    item_name: string;
    qty_requested: number;
    estimated_unit_cost_minor: number;
    estimated_total_minor: number;
    preferred_supplier_id: string | null;
    notes: string | null;
  }>;
  estimated_total_minor: number;
} {
  if (!Array.isArray(lines) || lines.length === 0) {
    throw new ProcurementDomainError(
      'EMPTY_REQUISITION_LINES',
      'Purchase requisition requires at least one line item.'
    );
  }
  let estimatedTotalMinor = 0;
  const computed = lines.map((ln, idx) => {
    const itemName = String(ln.item_name || '').trim().slice(0, 160);
    if (!itemName) {
      throw new ProcurementDomainError(
        'INVALID_REQUISITION_LINE',
        `Line ${idx + 1}: item_name is required.`
      );
    }
    const qty = Number(ln.qty_requested);
    if (!Number.isFinite(qty) || qty <= 0) {
      throw new ProcurementDomainError(
        'INVALID_REQUISITION_LINE',
        `Line ${idx + 1}: qty_requested must be positive.`
      );
    }
    const unitCostMinor = asIntMinor(ln.estimated_unit_cost_minor);
    if (unitCostMinor < 0) {
      throw new ProcurementDomainError(
        'INVALID_REQUISITION_LINE',
        `Line ${idx + 1}: estimated_unit_cost_minor cannot be negative.`
      );
    }
    const lineTotal = Math.round(qty * unitCostMinor);
    estimatedTotalMinor += lineTotal;
    return {
      line_no: idx + 1,
      sku_id: ln.sku_id ? String(ln.sku_id).trim() : null,
      item_name: itemName,
      qty_requested: roundQty(qty),
      estimated_unit_cost_minor: unitCostMinor,
      estimated_total_minor: lineTotal,
      preferred_supplier_id: ln.preferred_supplier_id
        ? String(ln.preferred_supplier_id).trim()
        : null,
      notes: ln.notes ? String(ln.notes).trim().slice(0, 200) : null,
    };
  });

  return { lines: computed, estimated_total_minor: estimatedTotalMinor };
}

export function computePurchaseOrderLines(opts: {
  lines: readonly PurchaseOrderLineInput[];
  poDate: string;
  taxRules: readonly TaxRateRuleRow[];
}): {
  lines: Array<{
    line_no: number;
    sku_id: string | null;
    item_name: string;
    qty_ordered: number;
    unit_cost_minor: number;
    tax_ty_cd: string;
    tax_inclusive: boolean;
    tax_rate_bps: number;
    taxable_minor: number;
    tax_minor: number;
    line_total_minor: number;
  }>;
  subtotal_minor: number;
  tax_minor: number;
  total_minor: number;
} {
  if (!Array.isArray(opts.lines) || opts.lines.length === 0) {
    throw new ProcurementDomainError(
      'EMPTY_PO_LINES',
      'Purchase order requires at least one line item.'
    );
  }
  const cleanDate = String(opts.poDate || '').slice(0, 10);
  if (!isIsoDate(cleanDate)) {
    throw new ProcurementDomainError('INVALID_DATE', `Invalid PO date '${opts.poDate}'.`);
  }

  let subtotalMinor = 0;
  let taxTotalMinor = 0;
  let grandTotalMinor = 0;

  const computed = opts.lines.map((ln, idx) => {
    const itemName = String(ln.item_name || '').trim().slice(0, 160);
    if (!itemName) {
      throw new ProcurementDomainError(
        'INVALID_PO_LINE',
        `Line ${idx + 1}: item_name is required.`
      );
    }
    const qty = Number(ln.qty_ordered);
    if (!Number.isFinite(qty) || qty <= 0) {
      throw new ProcurementDomainError(
        'INVALID_PO_LINE',
        `Line ${idx + 1}: qty_ordered must be positive.`
      );
    }
    const unitCostMinor = asIntMinor(ln.unit_cost_minor);
    if (unitCostMinor < 0) {
      throw new ProcurementDomainError(
        'INVALID_PO_LINE',
        `Line ${idx + 1}: unit_cost_minor cannot be negative.`
      );
    }
    const taxTyCd = String(ln.tax_ty_cd || 'B').trim().toUpperCase() || 'B';
    const taxInclusive = Boolean(ln.tax_inclusive);
    const effectiveRule = resolveEffectiveTaxRule(
      [...opts.taxRules],
      taxTyCd,
      cleanDate
    );
    if (!effectiveRule) {
      throw new ProcurementDomainError(
        'MISSING_TAX_RULE',
        `No effective tax_rate_rule found for tax_ty_cd '${taxTyCd}' on ${cleanDate}.`
      );
    }
    const taxCalc = computeLineTaxMinor({
      qty,
      unitPriceMinor: unitCostMinor,
      rateBps: effectiveRule.rate_bps,
      taxInclusive,
    });

    subtotalMinor += taxCalc.taxableMinor;
    taxTotalMinor += taxCalc.taxMinor;
    grandTotalMinor += taxCalc.totalMinor;

    return {
      line_no: idx + 1,
      sku_id: ln.sku_id ? String(ln.sku_id).trim() : null,
      item_name: itemName,
      qty_ordered: roundQty(qty),
      unit_cost_minor: unitCostMinor,
      tax_ty_cd: taxTyCd,
      tax_inclusive: taxInclusive,
      tax_rate_bps: effectiveRule.rate_bps,
      taxable_minor: taxCalc.taxableMinor,
      tax_minor: taxCalc.taxMinor,
      line_total_minor: taxCalc.totalMinor,
    };
  });

  return {
    lines: computed,
    subtotal_minor: subtotalMinor,
    tax_minor: taxTotalMinor,
    total_minor: grandTotalMinor,
  };
}

export function evaluatePoApprovalRequirement(opts: {
  po_total_minor: number;
  source_mode: PurchaseOrderSourceMode;
  policy: ProcurementPolicyBundle;
}): {
  required_approvals: number;
  tier: 'AUTO_WITHIN_LIMIT' | 'SINGLE_APPROVAL' | 'DUAL_APPROVAL' | 'SYSTEM_DRAFT_REQUIRES_HUMAN';
  reason: string;
} {
  const totalMinor = asIntMinor(opts.po_total_minor);
  if (totalMinor > opts.policy.po_approval_limit_l2_minor) {
    return {
      required_approvals: 2,
      tier: 'DUAL_APPROVAL',
      reason: `PO total (${totalMinor} minor) exceeds Level-2 dual-approval limit (${opts.policy.po_approval_limit_l2_minor} minor).`,
    };
  }
  if (totalMinor > opts.policy.po_approval_limit_l1_minor) {
    return {
      required_approvals: 1,
      tier: 'SINGLE_APPROVAL',
      reason: `PO total (${totalMinor} minor) exceeds Level-1 approval limit (${opts.policy.po_approval_limit_l1_minor} minor).`,
    };
  }
  if (opts.source_mode === 'REORDER_DRAFT') {
    return {
      required_approvals: 1,
      tier: 'SYSTEM_DRAFT_REQUIRES_HUMAN',
      reason: 'System reorder draft requires explicit human purchasing approval before issuance.',
    };
  }
  return {
    required_approvals: 0,
    tier: 'AUTO_WITHIN_LIMIT',
    reason: `PO total (${totalMinor} minor) is within Level-1 approval limit (${opts.policy.po_approval_limit_l1_minor} minor).`,
  };
}

export function evaluatePoSubmitTransition(opts: {
  po: Pick<
    PurchaseOrderRecord,
    'id' | 'status' | 'total_minor' | 'source_mode' | 'required_approvals'
  >;
  policy: ProcurementPolicyBundle;
}): {
  next_status: 'PENDING_APPROVAL' | 'APPROVED';
  required_approvals: number;
  tier: string;
} {
  if (opts.po.status !== 'DRAFT') {
    throw new ProcurementDomainError(
      'INVALID_PO_STATUS',
      `Only DRAFT purchase orders can be submitted (current: ${opts.po.status}).`,
      409
    );
  }
  const req = evaluatePoApprovalRequirement({
    po_total_minor: opts.po.total_minor,
    source_mode: opts.po.source_mode,
    policy: opts.policy,
  });

  if (req.required_approvals === 0 && opts.po.source_mode !== 'REORDER_DRAFT') {
    return {
      next_status: 'APPROVED',
      required_approvals: 0,
      tier: req.tier,
    };
  }

  return {
    next_status: 'PENDING_APPROVAL',
    required_approvals: Math.max(1, req.required_approvals),
    tier: req.tier,
  };
}

export function evaluatePoHumanApproval(opts: {
  po: Pick<
    PurchaseOrderRecord,
    | 'id'
    | 'status'
    | 'source_mode'
    | 'required_approvals'
    | 'approval_count'
    | 'approver_uids_json'
    | 'submitted_by'
    | 'created_by'
  >;
  approver_uid: string;
  decision: 'APPROVE' | 'REJECT';
  allow_owner_override?: boolean;
}): {
  next_status: 'PENDING_APPROVAL' | 'APPROVED' | 'CANCELLED';
  next_approval_count: number;
  next_approver_uids: string[];
  completed: boolean;
} {
  if (opts.po.status !== 'PENDING_APPROVAL') {
    throw new ProcurementDomainError(
      'INVALID_PO_STATUS',
      `PO must be PENDING_APPROVAL to approve or reject (current: ${opts.po.status}).`,
      409
    );
  }
  const cleanApprover = String(opts.approver_uid || '').trim();
  if (!cleanApprover || cleanApprover.startsWith('system:')) {
    throw new ProcurementDomainError(
      'HUMAN_APPROVER_REQUIRED',
      'Purchase order approval requires an authenticated human user.',
      403
    );
  }

  if (opts.decision === 'REJECT') {
    return {
      next_status: 'CANCELLED',
      next_approval_count: opts.po.approval_count,
      next_approver_uids: parseUidArray(opts.po.approver_uids_json),
      completed: true,
    };
  }

  const requester = opts.po.submitted_by || opts.po.created_by;
  if (requester === cleanApprover && !opts.allow_owner_override) {
    throw new ProcurementDomainError(
      'SELF_APPROVAL_FORBIDDEN',
      'Maker-checker policy: submitter cannot approve their own purchase order.',
      403
    );
  }

  const existingApprovers = parseUidArray(opts.po.approver_uids_json);
  if (existingApprovers.includes(cleanApprover)) {
    throw new ProcurementDomainError(
      'DUPLICATE_APPROVER',
      'This approver has already signed this purchase order.',
      409
    );
  }

  const nextApprovers = [...existingApprovers, cleanApprover];
  const required = Math.max(1, asIntMinor(opts.po.required_approvals));
  const completed = nextApprovers.length >= required;

  return {
    next_status: completed ? 'APPROVED' : 'PENDING_APPROVAL',
    next_approval_count: nextApprovers.length,
    next_approver_uids: nextApprovers,
    completed,
  };
}

function parseUidArray(rawJson: string): string[] {
  if (!rawJson) return [];
  try {
    const arr = JSON.parse(rawJson);
    return Array.isArray(arr) ? arr.map((v) => String(v)) : [];
  } catch {
    return [];
  }
}

export function validateGrnReceiptLines(opts: {
  po: Pick<PurchaseOrderRecord, 'id' | 'status' | 'po_no'>;
  poLines: readonly PurchaseOrderLineRecord[];
  grnInputs: readonly GrnLineInput[];
}): {
  lines: Array<{
    line_no: number;
    po_line_id: string;
    sku_id: string | null;
    item_name: string;
    qty_delivered: number;
    qty_accepted: number;
    qty_rejected: number;
    rejection_reason: string | null;
    unit_cost_minor: number;
    accepted_value_minor: number;
    next_po_qty_received: number;
    next_po_qty_rejected: number;
    batch_no: string | null;
    expiry_date: string | null;
  }>;
  total_delivered_qty: number;
  total_accepted_qty: number;
  total_rejected_qty: number;
  accepted_value_minor: number;
  is_partial: boolean;
  next_po_status: 'PARTIALLY_RECEIVED' | 'RECEIVED';
} {
  if (opts.po.status !== 'ISSUED' && opts.po.status !== 'PARTIALLY_RECEIVED') {
    throw new ProcurementDomainError(
      'PO_NOT_RECEIVABLE',
      `PO ${opts.po.po_no} must be ISSUED or PARTIALLY_RECEIVED before recording a GRN (current: ${opts.po.status}).`,
      409
    );
  }
  if (!Array.isArray(opts.grnInputs) || opts.grnInputs.length === 0) {
    throw new ProcurementDomainError('EMPTY_GRN_LINES', 'GRN requires at least one received line.');
  }

  const poLineMap = new Map(opts.poLines.map((l) => [l.id, l]));
  const seenPoLines = new Set<string>();
  const updatedReceivedByLine = new Map<string, number>(
    opts.poLines.map((l) => [l.id, Number(l.qty_received || 0)])
  );

  let totalDelivered = 0;
  let totalAccepted = 0;
  let totalRejected = 0;
  let acceptedValueMinor = 0;

  const lines = opts.grnInputs.map((inp, idx) => {
    const poLine = poLineMap.get(inp.po_line_id);
    if (!poLine) {
      throw new ProcurementDomainError(
        'PO_LINE_NOT_FOUND',
        `PO line '${inp.po_line_id}' does not belong to PO ${opts.po.po_no}.`,
        404
      );
    }
    if (seenPoLines.has(poLine.id)) {
      throw new ProcurementDomainError(
        'DUPLICATE_GRN_PO_LINE',
        `PO line '${poLine.id}' appears more than once in this GRN.`
      );
    }
    seenPoLines.add(poLine.id);

    const qtyDelivered = roundQty(Number(inp.qty_delivered));
    if (!Number.isFinite(qtyDelivered) || qtyDelivered <= 0) {
      throw new ProcurementDomainError(
        'INVALID_GRN_QTY',
        `Line ${idx + 1}: qty_delivered must be positive.`
      );
    }
    const qtyRejected = roundQty(Number(inp.qty_rejected ?? 0));
    const qtyAccepted =
      inp.qty_accepted !== undefined
        ? roundQty(Number(inp.qty_accepted))
        : roundQty(qtyDelivered - qtyRejected);

    if (
      !Number.isFinite(qtyAccepted) ||
      !Number.isFinite(qtyRejected) ||
      qtyAccepted < 0 ||
      qtyRejected < 0 ||
      Math.abs(qtyAccepted + qtyRejected - qtyDelivered) > 0.001
    ) {
      throw new ProcurementDomainError(
        'INVALID_GRN_QTY',
        `Line ${idx + 1}: qty_accepted + qty_rejected must equal qty_delivered.`
      );
    }

    const remainingBefore = roundQty(
      Number(poLine.qty_ordered) - Number(poLine.qty_received || 0)
    );
    if (qtyAccepted - remainingBefore > 0.001) {
      throw new ProcurementDomainError(
        'OVER_RECEIPT_FORBIDDEN',
        `Line ${idx + 1} (${poLine.item_name}): accepted qty (${qtyAccepted}) exceeds remaining open PO qty (${remainingBefore}).`,
        409
      );
    }

    const lineValueMinor = Math.round(qtyAccepted * asIntMinor(poLine.unit_cost_minor));
    const nextReceived = roundQty(Number(poLine.qty_received || 0) + qtyAccepted);
    const nextRejected = roundQty(Number(poLine.qty_rejected || 0) + qtyRejected);
    updatedReceivedByLine.set(poLine.id, nextReceived);

    totalDelivered = roundQty(totalDelivered + qtyDelivered);
    totalAccepted = roundQty(totalAccepted + qtyAccepted);
    totalRejected = roundQty(totalRejected + qtyRejected);
    acceptedValueMinor += lineValueMinor;

    return {
      line_no: idx + 1,
      po_line_id: poLine.id,
      sku_id: poLine.sku_id ?? null,
      item_name: poLine.item_name,
      qty_delivered: qtyDelivered,
      qty_accepted: qtyAccepted,
      qty_rejected: qtyRejected,
      rejection_reason: inp.rejection_reason
        ? String(inp.rejection_reason).trim().slice(0, 200)
        : null,
      unit_cost_minor: asIntMinor(poLine.unit_cost_minor),
      accepted_value_minor: lineValueMinor,
      next_po_qty_received: nextReceived,
      next_po_qty_rejected: nextRejected,
      batch_no: inp.batch_no ? String(inp.batch_no).trim().slice(0, 64) : null,
      expiry_date: inp.expiry_date ? String(inp.expiry_date).trim().slice(0, 10) : null,
    };
  });

  if (acceptedValueMinor <= 0 && totalAccepted <= 0) {
    throw new ProcurementDomainError(
      'ZERO_ACCEPTED_GRN',
      'GRN must accept at least one unit of inventory.'
    );
  }

  let allLinesFullyReceived = true;
  for (const pl of opts.poLines) {
    const rec = updatedReceivedByLine.get(pl.id) ?? 0;
    if (Number(pl.qty_ordered) - rec > 0.001) {
      allLinesFullyReceived = false;
      break;
    }
  }

  return {
    lines,
    total_delivered_qty: totalDelivered,
    total_accepted_qty: totalAccepted,
    total_rejected_qty: totalRejected,
    accepted_value_minor: acceptedValueMinor,
    is_partial: !allLinesFullyReceived,
    next_po_status: allLinesFullyReceived ? 'RECEIVED' : 'PARTIALLY_RECEIVED',
  };
}

export function buildGrnJournalInput(opts: {
  grn_id: string;
  grn_no: string;
  po_no: string;
  business_id: string;
  legal_entity_id?: string | null;
  branch_id: string;
  received_date: string;
  supplier_name: string;
  accepted_value_minor: number;
  inventory_account_code?: string;
  grni_account_code?: string;
  currency?: ErpCurrencyCode;
  created_by?: string;
}): PostingJournalInput {
  const valMinor = asIntMinor(opts.accepted_value_minor);
  if (valMinor <= 0) {
    throw new ProcurementDomainError(
      'ZERO_GRN_JOURNAL',
      'Cannot post GRN receipt journal with zero value.'
    );
  }
  const invCode = opts.inventory_account_code || '1300';
  const grniCode = opts.grni_account_code || GRNI_CLEARING_CODE;
  return {
    id: makeJournalId('j_grn'),
    business_id: opts.business_id,
    legal_entity_id: opts.legal_entity_id || undefined,
    branch_id: opts.branch_id || 'main',
    entry_date: opts.received_date,
    source_type: 'PROCUREMENT_GRN',
    source_id: opts.grn_id,
    memo: `GRN ${opts.grn_no} (${opts.po_no}) - ${opts.supplier_name}`.slice(0, 200),
    currency: opts.currency || 'KES',
    fx_rate: 1,
    created_by: opts.created_by || undefined,
    lines: [
      {
        account_code: invCode,
        debit_minor: valMinor,
        credit_minor: 0,
        branch_id: opts.branch_id || 'main',
        line_memo: `Inventory receipt ${opts.grn_no}`,
      },
      {
        account_code: grniCode,
        debit_minor: 0,
        credit_minor: valMinor,
        branch_id: opts.branch_id || 'main',
        line_memo: `GRNI accrual ${opts.grn_no}`,
      },
    ],
  };
}

export function evaluateThreeWayMatch(opts: {
  match_id: string;
  business_id: string;
  po: Pick<PurchaseOrderRecord, 'id' | 'po_no' | 'supplier_id' | 'supplier_name' | 'currency'>;
  poLines: readonly PurchaseOrderLineRecord[];
  grnLines: readonly GrnLineRecord[];
  billLines: readonly ThreeWayMatchBillLineInput[];
  matchDate: string;
  taxRules: readonly TaxRateRuleRow[];
  policy: ProcurementPolicyBundle;
  allowOverride?: boolean;
  overrideApprovedBy?: string | null;
  varianceReason?: string | null;
}): {
  match_status: ThreeWayMatchStatus;
  lines: ThreeWayMatchLineResult[];
  total_qty_variance: number;
  total_price_variance_minor: number;
  grni_cleared_minor: number;
  input_vat_minor: number;
  ppv_minor: number;
  bill_subtotal_minor: number;
  bill_total_minor: number;
  should_post_journal: boolean;
} {
  if (!Array.isArray(opts.billLines) || opts.billLines.length === 0) {
    throw new ProcurementDomainError(
      'EMPTY_MATCH_LINES',
      'Three-way match requires at least one supplier bill line.'
    );
  }
  const cleanDate = String(opts.matchDate || '').slice(0, 10);
  if (!isIsoDate(cleanDate)) {
    throw new ProcurementDomainError('INVALID_DATE', `Invalid match date '${opts.matchDate}'.`);
  }

  const poLineMap = new Map(opts.poLines.map((l) => [l.id, l]));
  const grnQtyByPoLine = new Map<string, number>();
  const firstGrnLineByPoLine = new Map<string, string>();
  for (const gl of opts.grnLines) {
    const prev = grnQtyByPoLine.get(gl.po_line_id) ?? 0;
    const unmatched = Math.max(0, roundQty(Number(gl.qty_accepted) - Number(gl.qty_matched || 0)));
    grnQtyByPoLine.set(gl.po_line_id, roundQty(prev + unmatched));
    if (!firstGrnLineByPoLine.has(gl.po_line_id) && unmatched > 0) {
      firstGrnLineByPoLine.set(gl.po_line_id, gl.id);
    }
  }

  let hasAnyVariance = false;
  let hasBlockingVariance = false;
  let totalQtyVariance = 0;
  let totalPriceVarianceMinor = 0;
  let grniClearedMinor = 0;
  let inputVatMinor = 0;
  let billSubtotalMinor = 0;
  let billTotalMinor = 0;

  const lines: ThreeWayMatchLineResult[] = opts.billLines.map((bl, idx) => {
    const poLine = poLineMap.get(bl.po_line_id);
    if (!poLine) {
      throw new ProcurementDomainError(
        'PO_LINE_NOT_FOUND',
        `Bill line ${idx + 1}: PO line '${bl.po_line_id}' not found on PO ${opts.po.po_no}.`,
        404
      );
    }
    const billQty = roundQty(Number(bl.bill_qty));
    if (!Number.isFinite(billQty) || billQty <= 0) {
      throw new ProcurementDomainError(
        'INVALID_BILL_QTY',
        `Bill line ${idx + 1}: bill_qty must be positive.`
      );
    }
    const billUnitCostMinor = asIntMinor(bl.bill_unit_cost_minor);
    if (billUnitCostMinor < 0) {
      throw new ProcurementDomainError(
        'INVALID_BILL_COST',
        `Bill line ${idx + 1}: bill_unit_cost_minor cannot be negative.`
      );
    }

    const availableGrnQty = grnQtyByPoLine.get(poLine.id) ?? 0;
    const poUnitCostMinor = asIntMinor(poLine.unit_cost_minor);

    // Qty variance compares billed qty vs received-unmatched GRN qty (and checks against PO ordered qty)
    const qtyVariance = roundQty(billQty - availableGrnQty);
    const maxQtyAllowed = roundQty(
      availableGrnQty * (1 + opts.policy.match_qty_tolerance_bps / 10000)
    );
    const poOpenQty = roundQty(Number(poLine.qty_ordered) - Number(poLine.qty_billed || 0));

    const priceDeltaPerUnit = billUnitCostMinor - poUnitCostMinor;
    const absPriceBps =
      poUnitCostMinor > 0
        ? Math.round((Math.abs(priceDeltaPerUnit) * 10000) / poUnitCostMinor)
        : billUnitCostMinor > 0
          ? 10000
          : 0;

    const taxTyCd = String(bl.tax_ty_cd || poLine.tax_ty_cd || 'B').trim().toUpperCase();
    const taxInclusive = bl.tax_inclusive ?? Boolean(poLine.tax_inclusive);
    const taxRule = resolveEffectiveTaxRule([...opts.taxRules], taxTyCd, cleanDate);
    if (!taxRule) {
      throw new ProcurementDomainError(
        'MISSING_TAX_RULE',
        `No effective tax_rate_rule found for tax_ty_cd '${taxTyCd}' on ${cleanDate}.`
      );
    }
    const taxCalc = computeLineTaxMinor({
      qty: billQty,
      unitPriceMinor: billUnitCostMinor,
      rateBps: taxRule.rate_bps,
      taxInclusive,
    });

    // GRNI clearing amount corresponds to the net GRN value received at PO unit cost for the matched qty
    const matchedGrnQty = Math.min(billQty, availableGrnQty);
    const grniClearLineMinor = Math.round(matchedGrnQty * poUnitCostMinor);

    // Price variance (including any net ex-VAT difference between billed net amount and GRNI cleared)
    const linePriceVarianceMinor = taxCalc.taxableMinor - grniClearLineMinor;

    const qtyOutOfTolerance =
      availableGrnQty <= 0 ||
      billQty - maxQtyAllowed > 0.001 ||
      billQty - poOpenQty > 0.001;
    const priceOutOfTolerance = absPriceBps > opts.policy.match_price_tolerance_bps;

    let lineStatus: ThreeWayMatchLineStatus = 'MATCHED';
    if (qtyOutOfTolerance || priceOutOfTolerance) {
      hasAnyVariance = true;
      if (opts.allowOverride && opts.overrideApprovedBy) {
        lineStatus = 'OVERRIDE';
      } else {
        hasBlockingVariance = true;
        lineStatus = 'VARIANCE_HOLD';
      }
    } else if (Math.abs(qtyVariance) > 0.001 || linePriceVarianceMinor !== 0) {
      hasAnyVariance = true;
      lineStatus = 'WITHIN_TOLERANCE';
    }

    totalQtyVariance = roundQty(totalQtyVariance + qtyVariance);
    totalPriceVarianceMinor += linePriceVarianceMinor;
    grniClearedMinor += grniClearLineMinor;
    inputVatMinor += taxCalc.taxMinor;
    billSubtotalMinor += taxCalc.taxableMinor;
    billTotalMinor += taxCalc.totalMinor;

    return {
      id: `twml_${opts.match_id}_${idx + 1}`,
      match_id: opts.match_id,
      business_id: opts.business_id,
      po_line_id: poLine.id,
      grn_line_id: bl.grn_line_id || firstGrnLineByPoLine.get(poLine.id) || null,
      sku_id: poLine.sku_id ?? null,
      item_name: poLine.item_name,
      po_qty: Number(poLine.qty_ordered),
      grn_qty: availableGrnQty,
      bill_qty: billQty,
      qty_variance: qtyVariance,
      po_unit_cost_minor: poUnitCostMinor,
      bill_unit_cost_minor: billUnitCostMinor,
      price_variance_minor: linePriceVarianceMinor,
      bill_taxable_minor: taxCalc.taxableMinor,
      bill_tax_minor: taxCalc.taxMinor,
      bill_line_total_minor: taxCalc.totalMinor,
      grni_clear_minor: grniClearLineMinor,
      line_status: lineStatus,
    };
  });

  let matchStatus: ThreeWayMatchStatus = 'MATCHED';
  if (hasBlockingVariance) {
    matchStatus = 'BLOCKED_VARIANCE';
  } else if (opts.allowOverride && opts.overrideApprovedBy && hasAnyVariance) {
    matchStatus = 'APPROVED_OVERRIDE';
  } else if (hasAnyVariance) {
    matchStatus = 'VARIANCE_WITHIN_TOLERANCE';
  }

  return {
    match_status: matchStatus,
    lines,
    total_qty_variance: totalQtyVariance,
    total_price_variance_minor: totalPriceVarianceMinor,
    grni_cleared_minor: grniClearedMinor,
    input_vat_minor: inputVatMinor,
    ppv_minor: totalPriceVarianceMinor,
    bill_subtotal_minor: billSubtotalMinor,
    bill_total_minor: billTotalMinor,
    should_post_journal: matchStatus !== 'BLOCKED_VARIANCE',
  };
}

export function buildThreeWayMatchJournalInput(opts: {
  match_id: string;
  match_no: string;
  bill_no: string;
  po_no: string;
  business_id: string;
  legal_entity_id?: string | null;
  branch_id: string;
  match_date: string;
  supplier_name: string;
  grni_cleared_minor: number;
  input_vat_minor: number;
  ppv_minor: number;
  bill_total_minor: number;
  grni_account_code?: string;
  input_vat_account_code?: string;
  ppv_account_code?: string;
  payable_account_code?: string;
  currency?: ErpCurrencyCode;
  created_by?: string;
}): PostingJournalInput {
  const grniMinor = asIntMinor(opts.grni_cleared_minor);
  const vatMinor = asIntMinor(opts.input_vat_minor);
  const ppvMinor = asIntMinor(opts.ppv_minor);
  const billTotalMinor = asIntMinor(opts.bill_total_minor);

  // Verify accounting identity: grniMinor + ppvMinor + vatMinor === billTotalMinor
  if (grniMinor + ppvMinor + vatMinor !== billTotalMinor) {
    throw new ProcurementDomainError(
      'UNBALANCED_3WAY_CLEARING',
      `3-way clearing mismatch: GRNI (${grniMinor}) + PPV (${ppvMinor}) + VAT (${vatMinor}) != Bill Total (${billTotalMinor}).`,
      400
    );
  }
  if (billTotalMinor <= 0) {
    throw new ProcurementDomainError(
      'ZERO_3WAY_BILL',
      'Cannot post 3-way match journal for zero bill total.'
    );
  }

  const lines: PostingLineInput[] = [];
  if (grniMinor > 0) {
    lines.push({
      account_code: opts.grni_account_code || GRNI_CLEARING_CODE,
      debit_minor: grniMinor,
      credit_minor: 0,
      branch_id: opts.branch_id || 'main',
      line_memo: `Clear GRNI ${opts.po_no} vs ${opts.bill_no}`,
    });
  }
  if (vatMinor > 0) {
    lines.push({
      account_code: opts.input_vat_account_code || '1350',
      debit_minor: vatMinor,
      credit_minor: 0,
      branch_id: opts.branch_id || 'main',
      line_memo: `Input VAT ${opts.bill_no}`,
    });
  }
  if (ppvMinor > 0) {
    lines.push({
      account_code: opts.ppv_account_code || PURCHASE_PRICE_VARIANCE_CODE,
      debit_minor: ppvMinor,
      credit_minor: 0,
      branch_id: opts.branch_id || 'main',
      line_memo: `Unfavourable PPV ${opts.bill_no}`,
    });
  } else if (ppvMinor < 0) {
    lines.push({
      account_code: opts.ppv_account_code || PURCHASE_PRICE_VARIANCE_CODE,
      debit_minor: 0,
      credit_minor: Math.abs(ppvMinor),
      branch_id: opts.branch_id || 'main',
      line_memo: `Favourable PPV ${opts.bill_no}`,
    });
  }
  lines.push({
    account_code: opts.payable_account_code || '2010',
    debit_minor: 0,
    credit_minor: billTotalMinor,
    branch_id: opts.branch_id || 'main',
    line_memo: `AP ${opts.supplier_name} (${opts.bill_no})`,
  });

  return {
    id: makeJournalId('j_3way'),
    business_id: opts.business_id,
    legal_entity_id: opts.legal_entity_id || undefined,
    branch_id: opts.branch_id || 'main',
    entry_date: opts.match_date,
    source_type: 'PROCUREMENT_3WAY_MATCH',
    source_id: opts.match_id,
    memo: `3-Way Match ${opts.match_no}: ${opts.po_no} / ${opts.bill_no} (${opts.supplier_name})`.slice(0, 200),
    currency: opts.currency || 'KES',
    fx_rate: 1,
    created_by: opts.created_by || undefined,
    lines,
  };
}

export function computeSupplierEvaluationScore(opts: {
  business_id: string;
  as_of_date: string;
  metrics: SupplierScoreMetricsInput;
  policy: ProcurementPolicyBundle;
  updated_at?: string;
}): SupplierScoreSnapshot {
  const m = opts.metrics;
  const wDel = Math.max(0, opts.policy.supplier_weight_delivery_bps);
  const wAcc = Math.max(0, opts.policy.supplier_weight_accuracy_bps);
  const wPrc = Math.max(0, opts.policy.supplier_weight_price_bps);
  const weightSum = wDel + wAcc + wPrc;
  if (weightSum <= 0) {
    throw new ProcurementDomainError(
      'INVALID_SCORE_WEIGHTS',
      'Supplier evaluation scoring weights must sum to greater than zero.'
    );
  }

  // Delivery time score (0-10000 bps): on-time GRNs / total GRNs (neutral 5000 if no GRNs yet)
  const deliveryScoreBps =
    m.grn_count > 0
      ? Math.min(10000, Math.max(0, Math.round((m.on_time_count * 10000) / m.grn_count)))
      : 5000;

  // Accuracy score (0-10000 bps): 50% acceptance rate (qty_accepted / qty_delivered) + 50% clean 3-way match rate
  const acceptanceRatioBps =
    m.total_delivered_qty > 0
      ? Math.min(10000, Math.max(0, Math.round((m.total_accepted_qty * 10000) / m.total_delivered_qty)))
      : 5000;
  const matchAccuracyBps =
    m.match_count > 0
      ? Math.min(10000, Math.max(0, Math.round((m.clean_match_count * 10000) / m.match_count)))
      : acceptanceRatioBps;
  const accuracyScoreBps = Math.round((acceptanceRatioBps + matchAccuracyBps) / 2);

  // Price score (0-10000 bps): compared vs market/historical benchmark average.
  // At benchmark = 7500 bps (75.00); cheaper than benchmark boosts up to 10000; costlier lowers toward 0.
  let priceScoreBps = 7500;
  if (m.avg_quoted_or_po_unit_cost_minor > 0 && m.benchmark_avg_unit_cost_minor > 0) {
    const ratio = m.benchmark_avg_unit_cost_minor / m.avg_quoted_or_po_unit_cost_minor;
    priceScoreBps = Math.min(10000, Math.max(0, Math.round(7500 * ratio)));
  }

  const compositeScoreBps = Math.round(
    (deliveryScoreBps * wDel + accuracyScoreBps * wAcc + priceScoreBps * wPrc) / weightSum
  );

  return {
    id: `supscore_${opts.business_id}_${m.supplier_id}`,
    business_id: opts.business_id,
    supplier_id: m.supplier_id,
    supplier_name: m.supplier_name,
    as_of_date: opts.as_of_date,
    grn_count: m.grn_count,
    on_time_count: m.on_time_count,
    total_delivered_qty: roundQty(m.total_delivered_qty),
    total_accepted_qty: roundQty(m.total_accepted_qty),
    match_count: m.match_count,
    clean_match_count: m.clean_match_count,
    delivery_score_bps: deliveryScoreBps,
    accuracy_score_bps: accuracyScoreBps,
    price_score_bps: priceScoreBps,
    composite_score_bps: compositeScoreBps,
    weights_json: JSON.stringify({
      delivery_bps: wDel,
      accuracy_bps: wAcc,
      price_bps: wPrc,
    }),
    updated_at: opts.updated_at || new Date().toISOString(),
  };
}

export function buildSupplierPriceComparison(opts: {
  history: readonly SupplierPriceHistoryRecord[];
  scoresBySupplierId?: ReadonlyMap<string, number>;
}): SupplierPriceComparisonRow[] {
  const bySku = new Map<
    string,
    {
      sku_id: string;
      item_name: string;
      bySupplier: Map<string, SupplierPriceHistoryRecord[]>;
    }
  >();

  for (const row of opts.history) {
    let skuBucket = bySku.get(row.sku_id);
    if (!skuBucket) {
      skuBucket = {
        sku_id: row.sku_id,
        item_name: row.item_name,
        bySupplier: new Map(),
      };
      bySku.set(row.sku_id, skuBucket);
    }
    const supList = skuBucket.bySupplier.get(row.supplier_id) || [];
    supList.push(row);
    skuBucket.bySupplier.set(row.supplier_id, supList);
  }

  const results: SupplierPriceComparisonRow[] = [];
  for (const bucket of bySku.values()) {
    const suppliers: SupplierPriceComparisonSupplierEntry[] = [];
    for (const [supId, entries] of bucket.bySupplier.entries()) {
      const sorted = [...entries].sort((a, b) => {
        if (a.effective_date !== b.effective_date) {
          return b.effective_date.localeCompare(a.effective_date);
        }
        return String(b.created_at || '').localeCompare(String(a.created_at || ''));
      });
      const latest = sorted[0];
      let minCost = Infinity;
      let maxCost = 0;
      let sumCost = 0;
      for (const e of sorted) {
        const c = asIntMinor(e.unit_cost_minor);
        if (c < minCost) minCost = c;
        if (c > maxCost) maxCost = c;
        sumCost += c;
      }
      suppliers.push({
        supplier_id: supId,
        supplier_name: latest.supplier_name,
        latest_unit_cost_minor: asIntMinor(latest.unit_cost_minor),
        min_unit_cost_minor: Number.isFinite(minCost) ? minCost : 0,
        max_unit_cost_minor: maxCost,
        avg_unit_cost_minor: Math.round(sumCost / sorted.length),
        last_effective_date: latest.effective_date,
        last_source_type: latest.source_type,
        lead_time_days: latest.lead_time_days ?? null,
        sample_count: sorted.length,
        composite_score_bps: opts.scoresBySupplierId?.get(supId) ?? null,
      });
    }

    suppliers.sort((a, b) => {
      if (a.latest_unit_cost_minor !== b.latest_unit_cost_minor) {
        return a.latest_unit_cost_minor - b.latest_unit_cost_minor;
      }
      return (b.composite_score_bps ?? 0) - (a.composite_score_bps ?? 0);
    });

    const lowest = suppliers[0];
    const highest = suppliers[suppliers.length - 1];
    const spreadMinor = highest.latest_unit_cost_minor - lowest.latest_unit_cost_minor;
    const spreadBps =
      lowest.latest_unit_cost_minor > 0
        ? Math.round((spreadMinor * 10000) / lowest.latest_unit_cost_minor)
        : 0;

    results.push({
      sku_id: bucket.sku_id,
      item_name: bucket.item_name,
      lowest_unit_cost_minor: lowest.latest_unit_cost_minor,
      highest_unit_cost_minor: highest.latest_unit_cost_minor,
      spread_minor: spreadMinor,
      spread_bps: spreadBps,
      best_price_supplier_id: lowest.supplier_id,
      best_price_supplier_name: lowest.supplier_name,
      suppliers,
    });
  }

  results.sort((a, b) => a.item_name.localeCompare(b.item_name));
  return results;
}

export function buildReorderDraftPoSuggestions(opts: {
  candidates: readonly ReorderCandidateInput[];
  priceComparisons: readonly SupplierPriceComparisonRow[];
  policy: ProcurementPolicyBundle;
  asOfDate: string;
}): ReorderDraftPoPlan[] {
  const compBySku = new Map(opts.priceComparisons.map((c) => [c.sku_id, c]));
  const suggestions: ReorderDraftLineSuggestion[] = [];

  for (const cand of opts.candidates) {
    const availableQty = roundQty(Number(cand.qty_on_hand || 0) - Number(cand.reserved_qty || 0));
    const openPoQty = roundQty(Math.max(0, Number(cand.open_po_qty || 0)));
    const projectedQty = roundQty(availableQty + openPoQty);

    if (projectedQty > Number(cand.reorder_point || 0)) {
      continue;
    }

    let orderQty = Number(cand.reorder_qty || 0);
    if (orderQty <= 0) {
      const target =
        cand.max_qty && cand.max_qty > cand.reorder_point
          ? Number(cand.max_qty)
          : Math.max(Number(cand.min_qty || 0), Number(cand.reorder_point || 0)) * 2;
      orderQty = Math.max(1, roundQty(target - projectedQty));
    }
    if (cand.max_qty && cand.max_qty > 0) {
      const capOrder = Math.max(0, roundQty(Number(cand.max_qty) - projectedQty));
      orderQty = Math.min(orderQty, capOrder);
    }
    if (orderQty <= 0) continue;

    const comp = compBySku.get(cand.sku_id);
    let supplierId = cand.preferred_supplier_id ? String(cand.preferred_supplier_id).trim() : '';
    let supplierName = cand.preferred_supplier_name
      ? String(cand.preferred_supplier_name).trim()
      : '';
    let unitCostMinor = asIntMinor(cand.fallback_unit_cost_minor);
    let priceSource: 'HISTORY' | 'SKU_COST' = 'SKU_COST';
    let leadTimeDays = Math.max(0, Math.trunc(cand.lead_time_days || 0));

    if (comp && comp.suppliers.length > 0) {
      const preferredEntry = supplierId
        ? comp.suppliers.find(
            (s) => s.supplier_id === supplierId || s.supplier_name === supplierId
          )
        : undefined;
      const chosen = preferredEntry || comp.suppliers[0];
      supplierId = chosen.supplier_id;
      supplierName = chosen.supplier_name;
      unitCostMinor = chosen.latest_unit_cost_minor;
      priceSource = 'HISTORY';
      if (chosen.lead_time_days !== null && chosen.lead_time_days !== undefined) {
        leadTimeDays = chosen.lead_time_days;
      }
    }

    if (!supplierId) {
      // Skip SKUs that have neither a preferred supplier nor supplier price history
      continue;
    }

    suggestions.push({
      sku_id: cand.sku_id,
      item_name: cand.sku_name,
      branch_id: cand.branch_id,
      warehouse_id: cand.warehouse_id,
      available_qty: availableQty,
      open_po_qty: openPoQty,
      projected_qty: projectedQty,
      reorder_point: Number(cand.reorder_point || 0),
      suggested_order_qty: roundQty(orderQty),
      supplier_id: supplierId,
      supplier_name: supplierName || supplierId,
      unit_cost_minor: unitCostMinor,
      estimated_line_minor: Math.round(orderQty * unitCostMinor),
      lead_time_days: leadTimeDays,
      price_source: priceSource,
      tax_ty_cd: cand.tax_ty_cd || 'B',
    });
  }

  const capped = suggestions.slice(0, opts.policy.reorder_max_draft_lines);
  const grouped = new Map<string, ReorderDraftLineSuggestion[]>();
  for (const s of capped) {
    const key = `${s.branch_id}::${s.warehouse_id}::${s.supplier_id}`;
    const list = grouped.get(key) || [];
    list.push(s);
    grouped.set(key, list);
  }

  const plans: ReorderDraftPoPlan[] = [];
  for (const lines of grouped.values()) {
    const first = lines[0];
    const maxLead = lines.reduce((m, l) => Math.max(m, l.lead_time_days), 0);
    const estSubtotal = lines.reduce((sum, l) => sum + l.estimated_line_minor, 0);
    plans.push({
      supplier_id: first.supplier_id,
      supplier_name: first.supplier_name,
      branch_id: first.branch_id,
      warehouse_id: first.warehouse_id,
      source_mode: 'REORDER_DRAFT',
      initial_status: 'DRAFT',
      requires_human_approval: true,
      expected_delivery_date: addIsoDays(opts.asOfDate, maxLead),
      estimated_subtotal_minor: estSubtotal,
      lines,
    });
  }

  return plans;
}
