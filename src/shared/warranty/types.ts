import type { ProvisionRow } from '../../lib/accountingCloseApi.ts';
import type { ItemSerialUnitRecord } from '../inventory/itemModel.ts';

export type VerificationStatus = 'VERIFIED' | 'NEEDS_VERIFICATION';

export type WarrantyPolicyRuleKey =
  | 'DEFAULT_WARRANTY_MONTHS'
  | 'EXPECTED_CLAIM_RATE_BPS'
  | 'AVG_WARRANTY_CLAIM_COST_MINOR'
  | 'PROVISION_PROBABILITY_BPS'
  | 'REPAIR_TAX_RATE_BPS'
  | 'REFURB_GRADE_A_VALUE_BPS'
  | 'REFURB_GRADE_B_VALUE_BPS'
  | 'REFURB_GRADE_C_VALUE_BPS'
  | 'WARRANTY_CLAIM_WINDOW_DAYS';

export interface WarrantyPolicyRuleRecord {
  id: string;
  business_id: string;
  branch_id: string;
  rule_key: WarrantyPolicyRuleKey;
  value_int: number;
  value_text: string | null;
  unit: string;
  effective_from: string;
  effective_to: string | null;
  verification_status: VerificationStatus;
  notes: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface ExtendedSerialUnitRecord extends ItemSerialUnitRecord {
  item_name: string | null;
  restock_id: string | null;
  receipt_date: string | null;
  supplier_id: string | null;
  supplier_name: string | null;
  unit_cost_minor: number;
  sale_date: string | null;
  receipt_no: string | null;
  customer_id: string | null;
  customer_name: string | null;
  customer_phone: string | null;
  refurb_grade: RefurbConditionGrade | null;
  refurb_cost_minor: number;
  resale_price_minor: number;
  replacement_for_serial_id: string | null;
}

export type AccessoryCompatibilityType =
  | 'RECOMMENDED'
  | 'REQUIRED'
  | 'SPARE_PART'
  | 'CABLE_ADAPTER'
  | 'BATTERY_CHARGER'
  | 'CASE_PROTECTION';

export interface AccessoryCompatibilityLinkRecord {
  id: string;
  business_id: string;
  branch_id: string;
  primary_sku_id: string;
  primary_sku_name: string;
  accessory_sku_id: string;
  accessory_sku_name: string;
  compatibility_type: AccessoryCompatibilityType;
  notes: string | null;
  active: boolean;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export type WarrantyStatus = 'ACTIVE' | 'EXPIRED' | 'CLAIMED' | 'REPLACED' | 'VOIDED';

export interface WarrantyRegistrationRecord {
  id: string;
  business_id: string;
  branch_id: string;
  serial_unit_id: string;
  serial_no: string;
  imei_1: string | null;
  imei_2: string | null;
  sku_id: string;
  item_name: string;
  sale_id: string | null;
  receipt_no: string | null;
  customer_id: string | null;
  customer_name: string;
  customer_phone: string | null;
  purchase_date: string;
  warranty_start_date: string;
  warranty_months: number;
  warranty_expiry_date: string;
  coverage_terms: string | null;
  status: WarrantyStatus;
  effective_status?: WarrantyStatus;
  days_remaining?: number;
  provision_id: string | null;
  notes: string | null;
  idempotency_key: string;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export type RepairOrderStatus =
  | 'INTAKE'
  | 'DIAGNOSED'
  | 'AWAITING_PARTS'
  | 'IN_REPAIR'
  | 'QA_READY'
  | 'COMPLETED'
  | 'CANCELLED';

export type RepairLineType = 'PART' | 'LABOUR' | 'DIAGNOSTIC' | 'OTHER';

export interface RepairOrderLineRecord {
  id: string;
  business_id: string;
  repair_order_id: string;
  line_type: RepairLineType;
  sku_id: string | null;
  description: string;
  qty: number;
  unit_cost_minor: number;
  unit_price_minor: number;
  line_cost_minor: number;
  line_charge_minor: number;
  deduct_stock: boolean;
  created_at: string;
}

export interface RepairOrderRecord {
  id: string;
  business_id: string;
  branch_id: string;
  legal_entity_id: string | null;
  ticket_no: string;
  serial_unit_id: string | null;
  serial_no: string | null;
  imei_1: string | null;
  sku_id: string | null;
  item_name: string;
  customer_id: string | null;
  customer_name: string;
  customer_phone: string | null;
  warranty_registration_id: string | null;
  is_warranty_covered: boolean;
  provision_id: string | null;
  fault_description: string;
  diagnosis_notes: string | null;
  technician_name: string | null;
  status: RepairOrderStatus;
  opened_date: string;
  completed_date: string | null;
  parts_cost_minor: number;
  labour_cost_minor: number;
  parts_charge_minor: number;
  labour_charge_minor: number;
  tax_rate_bps: number;
  tax_minor: number;
  total_charge_minor: number;
  payment_method: string;
  cost_journal_id: string | null;
  revenue_journal_id: string | null;
  provision_movement_id: string | null;
  idempotency_key: string;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  lines?: RepairOrderLineRecord[];
}

export type RefurbConditionGrade = 'GRADE_A' | 'GRADE_B' | 'GRADE_C' | 'SALVAGE';

export interface RefurbishedGradingRecord {
  id: string;
  business_id: string;
  branch_id: string;
  legal_entity_id: string | null;
  serial_unit_id: string;
  serial_no: string;
  sku_id: string;
  item_name: string;
  repair_order_id: string | null;
  condition_grade: RefurbConditionGrade;
  grading_date: string;
  inspector_name: string | null;
  checklist_notes: string | null;
  original_cost_minor: number;
  refurb_cost_minor: number;
  assessed_value_minor: number;
  resale_price_minor: number;
  write_down_minor: number;
  journal_id: string | null;
  idempotency_key: string;
  created_by: string | null;
  created_at: string;
}

export interface WarrantyReplacementRecord {
  id: string;
  business_id: string;
  branch_id: string;
  legal_entity_id: string | null;
  warranty_registration_id: string | null;
  repair_order_id: string | null;
  original_serial_unit_id: string;
  original_serial_no: string;
  replacement_serial_unit_id: string;
  replacement_serial_no: string;
  sku_id: string;
  item_name: string;
  replacement_date: string;
  replacement_reason: string;
  replacement_cost_minor: number;
  defective_disposition: 'RETURNED' | 'MAINTENANCE' | 'WRITTEN_OFF';
  provision_id: string | null;
  provision_movement_id: string | null;
  journal_id: string | null;
  idempotency_key: string;
  created_by: string | null;
  created_at: string;
}

export type SupplierClaimStatus =
  | 'DRAFT'
  | 'SUBMITTED'
  | 'APPROVED'
  | 'PARTIAL_RECOVERY'
  | 'SETTLED'
  | 'REJECTED'
  | 'WRITTEN_OFF';

export type SupplierClaimSettlementMethod =
  | 'CREDIT_NOTE'
  | 'CASH_REFUND'
  | 'REPLACEMENT_UNIT';

export interface SupplierWarrantyClaimRecord {
  id: string;
  business_id: string;
  branch_id: string;
  legal_entity_id: string | null;
  rma_no: string;
  supplier_id: string | null;
  supplier_name: string;
  serial_unit_id: string | null;
  serial_no: string | null;
  sku_id: string | null;
  item_name: string;
  warranty_registration_id: string | null;
  repair_order_id: string | null;
  claim_date: string;
  defect_summary: string;
  expected_recovery_minor: number;
  approved_recovery_minor: number;
  recovered_minor: number;
  written_off_minor: number;
  settlement_method: SupplierClaimSettlementMethod | null;
  settlement_account_code: string | null;
  settled_date: string | null;
  status: SupplierClaimStatus;
  submit_journal_id: string | null;
  settlement_journal_id: string | null;
  notes: string | null;
  idempotency_key: string;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface FailureRateByProductRow {
  sku_id: string;
  item_name: string;
  tracked_units_count: number;
  sold_or_active_count: number;
  repair_count: number;
  replacement_count: number;
  supplier_claim_count: number;
  distinct_failed_units: number;
  failure_rate_bps: number;
}

export interface RepairCostAnalysisSummary {
  total_orders: number;
  completed_orders: number;
  open_orders: number;
  warranty_covered_orders: number;
  customer_paid_orders: number;
  parts_cost_minor: number;
  labour_cost_minor: number;
  total_repair_cost_minor: number;
  warranty_absorbed_cost_minor: number;
  customer_billed_net_minor: number;
  customer_tax_minor: number;
  customer_billed_total_minor: number;
  supplier_recovered_minor: number;
  supplier_expected_recovery_minor: number;
  net_service_margin_minor: number;
  avg_repair_cost_minor: number;
}

export interface WarrantyLiabilityEstimateSummary {
  as_of_date: string;
  active_warranties_count: number;
  expiring_within_30d_count: number;
  expired_warranties_count: number;
  expected_claim_rate_bps: number;
  avg_claim_cost_minor: number;
  expected_claims_count_milli: number;
  gross_estimated_liability_minor: number;
  open_supplier_expected_recovery_minor: number;
  net_estimated_liability_minor: number;
  current_active_provision_remaining_minor: number;
  suggested_provision_adjustment_minor: number;
  active_provisions_count: number;
  rules_need_verification: boolean;
}

export interface WarrantyReportsBundle {
  failure_rates_by_product: FailureRateByProductRow[];
  repair_cost_analysis: RepairCostAnalysisSummary;
  warranty_liability_estimate: WarrantyLiabilityEstimateSummary;
}

export interface WarrantyBootstrapResponse {
  ok: boolean;
  business_id: string;
  branch_id: string;
  as_of_date: string;
  rules: WarrantyPolicyRuleRecord[];
  serial_units: ExtendedSerialUnitRecord[];
  warranties: WarrantyRegistrationRecord[];
  accessory_links: AccessoryCompatibilityLinkRecord[];
  repair_orders: RepairOrderRecord[];
  refurb_gradings: RefurbishedGradingRecord[];
  replacements: WarrantyReplacementRecord[];
  supplier_claims: SupplierWarrantyClaimRecord[];
  provisions: ProvisionRow[];
  reports: WarrantyReportsBundle;
}
