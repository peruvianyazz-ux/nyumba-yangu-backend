import type { ErpCurrencyCode } from '../types.ts';

export type ProcurementRuleKey =
  | 'PO_APPROVAL_LIMIT_L1_MINOR'
  | 'PO_APPROVAL_LIMIT_L2_MINOR'
  | 'MATCH_QTY_TOLERANCE_BPS'
  | 'MATCH_PRICE_TOLERANCE_BPS'
  | 'SUPPLIER_WEIGHT_DELIVERY_BPS'
  | 'SUPPLIER_WEIGHT_ACCURACY_BPS'
  | 'SUPPLIER_WEIGHT_PRICE_BPS'
  | 'REORDER_MAX_DRAFT_LINES';

export type ProcurementRuleUnit = 'minor' | 'bps' | 'count';

export interface ProcurementRuleRecord {
  id: string;
  business_id: string;
  branch_id: string;
  rule_key: ProcurementRuleKey;
  value_int: number;
  unit: ProcurementRuleUnit;
  effective_from: string;
  effective_to?: string | null;
  verification_status: 'VERIFIED' | 'NEEDS_VERIFICATION';
  active: number | boolean;
  note?: string | null;
  created_by?: string | null;
  created_at: string;
  updated_at: string;
}

export interface ProcurementPolicyBundle {
  po_approval_limit_l1_minor: number;
  po_approval_limit_l2_minor: number;
  match_qty_tolerance_bps: number;
  match_price_tolerance_bps: number;
  supplier_weight_delivery_bps: number;
  supplier_weight_accuracy_bps: number;
  supplier_weight_price_bps: number;
  reorder_max_draft_lines: number;
  verification_status_by_key: Record<ProcurementRuleKey, 'VERIFIED' | 'NEEDS_VERIFICATION'>;
}

export type PurchaseRequisitionStatus =
  | 'DRAFT'
  | 'SUBMITTED'
  | 'APPROVED'
  | 'REJECTED'
  | 'CONVERTED'
  | 'CANCELLED';

export interface PurchaseRequisitionLineInput {
  sku_id?: string | null;
  item_name: string;
  qty_requested: number;
  estimated_unit_cost_minor: number;
  preferred_supplier_id?: string | null;
  notes?: string | null;
}

export interface PurchaseRequisitionLineRecord {
  id: string;
  requisition_id: string;
  business_id: string;
  line_no: number;
  sku_id?: string | null;
  item_name: string;
  qty_requested: number;
  estimated_unit_cost_minor: number;
  estimated_total_minor: number;
  preferred_supplier_id?: string | null;
  notes?: string | null;
  created_at: string;
}

export interface PurchaseRequisitionRecord {
  id: string;
  business_id: string;
  branch_id: string;
  warehouse_id: string;
  req_no: string;
  req_date: string;
  needed_by_date?: string | null;
  department?: string | null;
  preferred_supplier_id?: string | null;
  status: PurchaseRequisitionStatus;
  currency: ErpCurrencyCode;
  estimated_total_minor: number;
  requested_by: string;
  approved_by?: string | null;
  approved_at?: string | null;
  rejection_reason?: string | null;
  converted_po_id?: string | null;
  notes?: string | null;
  idempotency_key: string;
  created_at: string;
  updated_at: string;
  lines?: PurchaseRequisitionLineRecord[];
}

export type PurchaseOrderStatus =
  | 'DRAFT'
  | 'PENDING_APPROVAL'
  | 'APPROVED'
  | 'ISSUED'
  | 'PARTIALLY_RECEIVED'
  | 'RECEIVED'
  | 'CLOSED'
  | 'CANCELLED';

export type PurchaseOrderSourceMode = 'MANUAL' | 'REQUISITION' | 'REORDER_DRAFT';

export interface PurchaseOrderLineInput {
  sku_id?: string | null;
  item_name: string;
  qty_ordered: number;
  unit_cost_minor: number;
  tax_ty_cd?: 'A' | 'B' | 'C' | 'D' | 'E' | string;
  tax_inclusive?: boolean;
}

export interface PurchaseOrderLineRecord {
  id: string;
  po_id: string;
  business_id: string;
  line_no: number;
  sku_id?: string | null;
  item_name: string;
  qty_ordered: number;
  qty_received: number;
  qty_rejected: number;
  qty_billed: number;
  unit_cost_minor: number;
  tax_ty_cd: string;
  tax_inclusive: number | boolean;
  tax_rate_bps: number;
  taxable_minor: number;
  tax_minor: number;
  line_total_minor: number;
  created_at: string;
  updated_at: string;
}

export interface PurchaseOrderRecord {
  id: string;
  business_id: string;
  legal_entity_id?: string | null;
  branch_id: string;
  warehouse_id: string;
  po_no: string;
  supplier_id: string;
  supplier_name: string;
  requisition_id?: string | null;
  source_mode: PurchaseOrderSourceMode;
  po_date: string;
  expected_delivery_date?: string | null;
  status: PurchaseOrderStatus;
  required_approvals: number;
  approval_count: number;
  approval_id?: string | null;
  approver_uids_json: string;
  currency: ErpCurrencyCode;
  fx_rate: number;
  subtotal_minor: number;
  tax_minor: number;
  total_minor: number;
  received_value_minor: number;
  billed_value_minor: number;
  notes?: string | null;
  created_by: string;
  submitted_by?: string | null;
  submitted_at?: string | null;
  approved_by?: string | null;
  approved_at?: string | null;
  issued_by?: string | null;
  issued_at?: string | null;
  idempotency_key: string;
  created_at: string;
  updated_at: string;
  lines?: PurchaseOrderLineRecord[];
}

export type GrnStatus = 'POSTED' | 'MATCHED' | 'PARTIALLY_MATCHED' | 'VOID';

export interface GrnLineInput {
  po_line_id: string;
  qty_delivered: number;
  qty_accepted?: number;
  qty_rejected?: number;
  rejection_reason?: string | null;
  batch_no?: string | null;
  expiry_date?: string | null;
}

export interface GrnLineRecord {
  id: string;
  grn_id: string;
  po_id: string;
  po_line_id: string;
  business_id: string;
  line_no: number;
  sku_id?: string | null;
  item_name: string;
  qty_delivered: number;
  qty_accepted: number;
  qty_rejected: number;
  rejection_reason?: string | null;
  unit_cost_minor: number;
  accepted_value_minor: number;
  qty_matched: number;
  batch_no?: string | null;
  expiry_date?: string | null;
  created_at: string;
}

export interface GoodsReceivedNoteRecord {
  id: string;
  business_id: string;
  legal_entity_id?: string | null;
  branch_id: string;
  warehouse_id: string;
  grn_no: string;
  po_id: string;
  supplier_id: string;
  supplier_name: string;
  received_date: string;
  promised_date?: string | null;
  delivery_note_ref?: string | null;
  is_partial: number | boolean;
  status: GrnStatus;
  total_received_qty: number;
  total_accepted_qty: number;
  total_rejected_qty: number;
  accepted_value_minor: number;
  grni_account_code: string;
  inventory_account_code: string;
  journal_id: string;
  received_by: string;
  notes?: string | null;
  idempotency_key: string;
  created_at: string;
  lines?: GrnLineRecord[];
}

export type ThreeWayMatchStatus =
  | 'MATCHED'
  | 'VARIANCE_WITHIN_TOLERANCE'
  | 'BLOCKED_VARIANCE'
  | 'APPROVED_OVERRIDE';

export type ThreeWayMatchLineStatus =
  | 'MATCHED'
  | 'WITHIN_TOLERANCE'
  | 'VARIANCE_HOLD'
  | 'OVERRIDE';

export interface ThreeWayMatchBillLineInput {
  po_line_id: string;
  grn_line_id?: string | null;
  bill_qty: number;
  bill_unit_cost_minor: number;
  tax_ty_cd?: 'A' | 'B' | 'C' | 'D' | 'E' | string;
  tax_inclusive?: boolean;
}

export interface ThreeWayMatchLineResult {
  id: string;
  match_id: string;
  business_id: string;
  po_line_id: string;
  grn_line_id?: string | null;
  sku_id?: string | null;
  item_name: string;
  po_qty: number;
  grn_qty: number;
  bill_qty: number;
  qty_variance: number;
  po_unit_cost_minor: number;
  bill_unit_cost_minor: number;
  price_variance_minor: number;
  bill_taxable_minor: number;
  bill_tax_minor: number;
  bill_line_total_minor: number;
  grni_clear_minor: number;
  line_status: ThreeWayMatchLineStatus;
}

export interface ThreeWayMatchRecord {
  id: string;
  business_id: string;
  legal_entity_id?: string | null;
  branch_id: string;
  match_no: string;
  po_id: string;
  supplier_id: string;
  bill_id?: string | null;
  bill_no: string;
  match_date: string;
  grn_ids_json: string;
  match_status: ThreeWayMatchStatus;
  qty_variance: number;
  price_variance_minor: number;
  tax_variance_minor: number;
  grni_cleared_minor: number;
  input_vat_minor: number;
  ppv_minor: number;
  bill_total_minor: number;
  variance_reason?: string | null;
  override_approved_by?: string | null;
  journal_id?: string | null;
  created_by: string;
  idempotency_key: string;
  created_at: string;
  lines?: ThreeWayMatchLineResult[];
}

export type SupplierPriceSourceType = 'QUOTE' | 'PO' | 'GRN' | 'BILL';

export interface SupplierPriceHistoryRecord {
  id: string;
  business_id: string;
  branch_id: string;
  supplier_id: string;
  supplier_name: string;
  sku_id: string;
  item_name: string;
  unit_cost_minor: number;
  currency: ErpCurrencyCode;
  source_type: SupplierPriceSourceType;
  source_id?: string | null;
  effective_date: string;
  lead_time_days?: number | null;
  min_order_qty?: number | null;
  notes?: string | null;
  created_by?: string | null;
  idempotency_key?: string | null;
  created_at: string;
}

export interface SupplierPriceComparisonSupplierEntry {
  supplier_id: string;
  supplier_name: string;
  latest_unit_cost_minor: number;
  min_unit_cost_minor: number;
  max_unit_cost_minor: number;
  avg_unit_cost_minor: number;
  last_effective_date: string;
  last_source_type: SupplierPriceSourceType;
  lead_time_days?: number | null;
  sample_count: number;
  composite_score_bps?: number | null;
}

export interface SupplierPriceComparisonRow {
  sku_id: string;
  item_name: string;
  lowest_unit_cost_minor: number;
  highest_unit_cost_minor: number;
  spread_minor: number;
  spread_bps: number;
  best_price_supplier_id: string;
  best_price_supplier_name: string;
  suppliers: SupplierPriceComparisonSupplierEntry[];
}

export interface SupplierScoreMetricsInput {
  supplier_id: string;
  supplier_name: string;
  grn_count: number;
  on_time_count: number;
  total_delivered_qty: number;
  total_accepted_qty: number;
  match_count: number;
  clean_match_count: number;
  avg_quoted_or_po_unit_cost_minor: number;
  benchmark_avg_unit_cost_minor: number;
}

export interface SupplierScoreSnapshot {
  id: string;
  business_id: string;
  supplier_id: string;
  supplier_name: string;
  as_of_date: string;
  grn_count: number;
  on_time_count: number;
  total_delivered_qty: number;
  total_accepted_qty: number;
  match_count: number;
  clean_match_count: number;
  delivery_score_bps: number;
  accuracy_score_bps: number;
  price_score_bps: number;
  composite_score_bps: number;
  weights_json: string;
  updated_at: string;
}

export interface ReorderCandidateInput {
  sku_id: string;
  sku_name: string;
  branch_id: string;
  warehouse_id: string;
  qty_on_hand: number;
  reserved_qty: number;
  min_qty: number;
  reorder_point: number;
  reorder_qty: number;
  max_qty?: number | null;
  open_po_qty: number;
  preferred_supplier_id?: string | null;
  preferred_supplier_name?: string | null;
  fallback_unit_cost_minor: number;
  lead_time_days: number;
  tax_ty_cd?: string;
}

export interface ReorderDraftLineSuggestion {
  sku_id: string;
  item_name: string;
  branch_id: string;
  warehouse_id: string;
  available_qty: number;
  open_po_qty: number;
  projected_qty: number;
  reorder_point: number;
  suggested_order_qty: number;
  supplier_id: string;
  supplier_name: string;
  unit_cost_minor: number;
  estimated_line_minor: number;
  lead_time_days: number;
  price_source: 'HISTORY' | 'SKU_COST';
  tax_ty_cd: string;
}

export interface ReorderDraftPoPlan {
  supplier_id: string;
  supplier_name: string;
  branch_id: string;
  warehouse_id: string;
  source_mode: 'REORDER_DRAFT';
  initial_status: 'DRAFT';
  requires_human_approval: true;
  expected_delivery_date: string;
  estimated_subtotal_minor: number;
  lines: ReorderDraftLineSuggestion[];
}
