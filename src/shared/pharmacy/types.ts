export type PharmacyVerificationStatus = 'VERIFIED' | 'NEEDS_VERIFICATION';

export type PharmacyDosageForm =
  | 'TABLET'
  | 'CAPSULE'
  | 'SYRUP_SUSPENSION'
  | 'INJECTION'
  | 'CREAM_OINTMENT'
  | 'DROPS'
  | 'INHALER'
  | 'SUPPOSITORY'
  | 'POWDER_SACHET'
  | 'MEDICAL_DEVICE'
  | 'SUPPLEMENT'
  | 'OTHER';

export type PharmacyDispenseSchedule =
  | 'OTC'
  | 'PHARMACY_ONLY'
  | 'RX_ONLY'
  | 'CONTROLLED';

export type PharmacyStorageCondition =
  | 'AMBIENT_15_25C'
  | 'COOL_8_15C'
  | 'COLD_CHAIN_2_8C'
  | 'FROZEN_BELOW_0C'
  | 'CONTROLLED_SAFE';

export type PharmacyBatchStatus =
  | 'ACTIVE'
  | 'NEAR_EXPIRY'
  | 'EXPIRED'
  | 'QUARANTINED'
  | 'RECALLED'
  | 'EXHAUSTED';

export type PharmacyCashMethod = 'cash' | 'mpesa' | 'bank';
export type PharmacyIntakePaymentMethod = PharmacyCashMethod | 'credit';
export type PharmacyDispensePaymentMethod = PharmacyCashMethod | 'credit';

export type PharmacyPractitionerRoleCode =
  | 'pharmacist'
  | 'pharm_tech'
  | 'cashier'
  | 'manager'
  | 'owner';

export type PharmacyInteractionSeverity =
  | 'CONTRAINDICATED'
  | 'MAJOR'
  | 'MODERATE'
  | 'MINOR';

export type PharmacyPrescriptionStatus =
  | 'ACTIVE'
  | 'PARTIAL'
  | 'COMPLETED'
  | 'EXPIRED'
  | 'CANCELLED';

export type PharmacyControlledTxType =
  | 'RECEIPT'
  | 'DISPENSE'
  | 'RETURN'
  | 'WRITEOFF';

export type PharmacyRecallStatus = 'ACTIVE' | 'RESOLVED';

export type PharmacyRecallNotifStatus =
  | 'PENDING'
  | 'CONTACTED'
  | 'RETURNED_REPLACED'
  | 'UNREACHABLE';

export type PharmacyWriteoffReason =
  | 'EXPIRED'
  | 'DAMAGED'
  | 'RECALLED_DISPOSAL'
  | 'COLD_CHAIN_FAILURE';

export type PharmacyPolicyRuleKey =
  | 'PHARMACY_DISPENSE_VAT_RATE_BPS'
  | 'PHARMACY_DISPENSE_VAT_TAX_TY_CD'
  | 'PHARMACY_NEAR_EXPIRY_ALERT_DAYS'
  | 'PHARMACY_COLD_CHAIN_MIN_TEMP_C_X10'
  | 'PHARMACY_COLD_CHAIN_MAX_TEMP_C_X10'
  | 'PHARMACY_LICENCE_EXPIRY_ALERT_DAYS'
  | 'PHARMACY_REQUIRE_PHARMACIST_FOR_RX'
  | 'PHARMACY_REQUIRE_PHARMACIST_FOR_CONTROLLED'
  | 'PHARMACY_ALLOW_CASHIER_OTC_ONLY'
  | 'PHARMACY_REQUIRE_PRESCRIPTION_FOR_RX'
  | 'PHARMACY_ENFORCE_FEFO_AT_CHECKOUT';

export interface PharmacyPolicyRuleRecord {
  id: string;
  business_id: string;
  branch_id: string;
  rule_key: PharmacyPolicyRuleKey;
  value_int: number;
  text_value: string | null;
  effective_from: string;
  effective_to: string | null;
  verification_status: PharmacyVerificationStatus;
  active: number;
  notes?: string | null;
  updated_by?: string | null;
  created_at: string;
  updated_at: string;
}

export interface ResolvedPharmacyPolicy {
  as_of_date: string;
  dispense_vat_rate_bps: number;
  dispense_vat_tax_ty_cd: string;
  near_expiry_alert_days: number;
  cold_chain_min_temp_c_x10: number;
  cold_chain_max_temp_c_x10: number;
  licence_expiry_alert_days: number;
  require_pharmacist_for_rx: boolean;
  require_pharmacist_for_controlled: boolean;
  allow_cashier_otc_only: boolean;
  require_prescription_for_rx: boolean;
  enforce_fefo_at_checkout: boolean;
  rule_statuses: Record<PharmacyPolicyRuleKey, PharmacyVerificationStatus>;
}

export interface PharmacyMedicineRecord {
  id: string;
  business_id: string;
  branch_id: string;
  medicine_code: string;
  generic_name: string;
  brand_name: string;
  strength: string;
  dosage_form: PharmacyDosageForm;
  pack_size_label: string;
  base_unit_name: string;
  units_per_pack: number;
  therapeutic_class: string;
  dispense_schedule: PharmacyDispenseSchedule;
  cold_chain_required: number;
  storage_condition: PharmacyStorageCondition;
  storage_instructions: string | null;
  registration_body: string;
  registration_no: string;
  verification_status: PharmacyVerificationStatus;
  default_cost_minor: number;
  default_price_minor: number;
  apply_vat: number;
  reorder_level_qty: number;
  active: number;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface PharmacyBatchRecord {
  id: string;
  business_id: string;
  branch_id: string;
  medicine_id: string;
  batch_no: string;
  lot_no: string;
  supplier_name: string | null;
  received_date: string;
  manufacture_date: string | null;
  expiry_date: string;
  storage_condition: PharmacyStorageCondition;
  storage_unit_name: string;
  initial_qty: number;
  remaining_qty: number;
  unit_cost_minor: number;
  unit_price_minor: number;
  total_cost_minor: number;
  payment_method: PharmacyIntakePaymentMethod;
  status: PharmacyBatchStatus;
  recall_id: string | null;
  intake_journal_id: string | null;
  notes: string | null;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface PharmacyPatientRecord {
  id: string;
  business_id: string;
  branch_id: string;
  patient_no: string;
  full_name: string;
  phone: string | null;
  national_id_or_ref: string | null;
  date_of_birth: string | null;
  allergy_notes: string;
  allergens_csv: string;
  chronic_conditions: string;
  notes: string | null;
  status: 'ACTIVE' | 'INACTIVE';
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface PharmacyPractitionerRecord {
  id: string;
  business_id: string;
  branch_id: string;
  staff_id: string;
  staff_name: string;
  role_code: PharmacyPractitionerRoleCode;
  credential_body: string;
  licence_no: string;
  issue_date: string | null;
  expiry_date: string | null;
  verification_status: PharmacyVerificationStatus;
  active: number;
  notes: string | null;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface PharmacyLicenceRecord {
  id: string;
  business_id: string;
  branch_id: string;
  licence_type: string;
  authority_name: string;
  licence_no: string;
  holder_name: string;
  issue_date: string | null;
  expiry_date: string | null;
  document_id: string | null;
  r2_key: string | null;
  verification_status: PharmacyVerificationStatus;
  active: number;
  notes: string | null;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface PharmacyPrescriptionItemRecord {
  id: string;
  business_id: string;
  branch_id: string;
  prescription_id: string;
  medicine_id: string;
  prescribed_qty: number;
  dispensed_qty: number;
  dosage_instructions: string;
  created_at: string;
  updated_at: string;
}

export interface PharmacyPrescriptionRecord {
  id: string;
  business_id: string;
  branch_id: string;
  rx_no: string;
  patient_id: string;
  patient_name: string;
  prescriber_name: string;
  prescriber_reg_no: string;
  prescriber_facility: string;
  rx_date: string;
  expiry_date: string | null;
  max_refills: number;
  refills_used: number;
  next_refill_date: string | null;
  attachment_doc_id: string | null;
  attachment_r2_key: string | null;
  attachment_filename: string | null;
  attachment_mime_type: string | null;
  status: PharmacyPrescriptionStatus;
  notes: string | null;
  items?: PharmacyPrescriptionItemRecord[];
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface PharmacyDispenseLineRecord {
  id: string;
  business_id: string;
  branch_id: string;
  dispense_id: string;
  medicine_id: string;
  generic_name: string;
  brand_name: string;
  batch_id: string;
  batch_no: string;
  lot_no: string;
  expiry_date: string;
  qty: number;
  unit_price_minor: number;
  unit_cost_minor: number;
  line_subtotal_minor: number;
  line_tax_minor: number;
  line_total_minor: number;
  cogs_minor: number;
  created_at: string;
}

export interface PharmacyDispenseWarning {
  warning_type: 'ALLERGY' | 'DRUG_INTERACTION';
  severity: PharmacyInteractionSeverity | 'HIGH';
  title: string;
  detail: string;
  medicine_ids: string[];
  source_reference?: string;
}

export interface PharmacyDispenseRecord {
  id: string;
  business_id: string;
  branch_id: string;
  dispense_no: string;
  dispense_date: string;
  patient_id: string | null;
  patient_name: string;
  patient_phone: string | null;
  prescription_id: string | null;
  prescription_no: string | null;
  is_refill: number;
  refill_number: number;
  dispensed_by_staff_id: string;
  dispensed_by_staff_name: string;
  dispensed_by_role: string;
  pharmacist_confirmed: number;
  pharmacist_confirm_staff_id: string | null;
  pharmacist_confirm_by: string | null;
  pharmacist_confirm_note: string | null;
  warnings_snapshot_json: string;
  payment_method: PharmacyDispensePaymentMethod;
  subtotal_minor: number;
  tax_minor: number;
  total_minor: number;
  cogs_minor: number;
  journal_id: string | null;
  notes: string | null;
  lines?: PharmacyDispenseLineRecord[];
  created_by: string;
  created_at: string;
}

export interface PharmacyControlledRegisterRecord {
  id: string;
  business_id: string;
  branch_id: string;
  entry_no: string;
  entry_date: string;
  medicine_id: string;
  batch_id: string;
  batch_no: string;
  transaction_type: PharmacyControlledTxType;
  qty_delta: number;
  balance_after: number;
  patient_id: string | null;
  patient_name: string | null;
  prescriber_name: string | null;
  prescription_no: string | null;
  dispensed_by_staff_id: string;
  dispensed_by_staff_name: string;
  verified_by_pharmacist: string | null;
  ref_id: string | null;
  notes: string | null;
  created_at: string;
}

export interface PharmacyDrugInteractionRecord {
  id: string;
  business_id: string;
  branch_id: string;
  molecule_a: string;
  molecule_b: string;
  severity: PharmacyInteractionSeverity;
  clinical_summary: string;
  management_note: string;
  source_reference: string;
  import_batch_id: string | null;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface PharmacyColdChainLogRecord {
  id: string;
  business_id: string;
  branch_id: string;
  storage_unit_name: string;
  recorded_at: string;
  temperature_c_x10: number;
  min_threshold_c_x10: number;
  max_threshold_c_x10: number;
  out_of_range: number;
  alert_acknowledged: number;
  acknowledged_by: string | null;
  acknowledged_at: string | null;
  corrective_action: string | null;
  affected_batch_ids_json: string;
  recorded_by_staff_id: string;
  recorded_by_name: string;
  notes: string | null;
  created_at: string;
}

export interface PharmacyRecallRecord {
  id: string;
  business_id: string;
  branch_id: string;
  recall_no: string;
  batch_id: string;
  medicine_id: string;
  batch_no: string;
  recall_date: string;
  recall_source: string;
  recall_reason: string;
  affected_patients_count: number;
  affected_qty: number;
  status: PharmacyRecallStatus;
  notes: string | null;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface PharmacyRecallNotificationRecord {
  id: string;
  business_id: string;
  branch_id: string;
  recall_id: string;
  dispense_id: string;
  dispense_line_id: string;
  patient_id: string | null;
  patient_name: string;
  patient_phone: string | null;
  qty_dispensed: number;
  returned_qty: number;
  refund_minor: number;
  status: PharmacyRecallNotifStatus;
  return_journal_id: string | null;
  notes: string | null;
  updated_at: string;
}

export interface PharmacyBatchWriteoffRecord {
  id: string;
  business_id: string;
  branch_id: string;
  writeoff_no: string;
  batch_id: string;
  medicine_id: string;
  writeoff_date: string;
  qty: number;
  unit_cost_minor: number;
  loss_value_minor: number;
  reason_code: PharmacyWriteoffReason;
  journal_id: string | null;
  notes: string | null;
  created_by: string;
  created_at: string;
}

export interface PharmacyExpiryOrCredentialAlert {
  id: string;
  category: 'LICENCE' | 'PRACTITIONER';
  label: string;
  holder_or_authority: string;
  licence_no: string;
  expiry_date: string | null;
  days_remaining: number | null;
  alert_level: 'MISSING_NUMBER' | 'EXPIRED' | 'EXPIRING_SOON' | 'NEEDS_VERIFICATION';
  verification_status: PharmacyVerificationStatus;
}

export interface PharmacyReportsSummary {
  medicines_count: number;
  unverified_medicines_count: number;
  controlled_medicines_count: number;
  active_batches_count: number;
  near_expiry_batches_count: number;
  expired_batches_count: number;
  quarantined_batches_count: number;
  recalled_batches_count: number;
  stock_value_minor: number;
  total_dispenses_count: number;
  total_dispense_revenue_minor: number;
  writeoff_loss_minor: number;
  cold_chain_out_of_range_unack_count: number;
  active_recalls_count: number;
  pending_recall_notifs_count: number;
  interactions_count: number;
  credential_or_licence_alerts_count: number;
  unverified_policies_count: number;
}

export interface PharmacyBootstrapPayload {
  ok: boolean;
  business_id: string;
  branch_id: string;
  as_of_date: string;
  policy_rules: PharmacyPolicyRuleRecord[];
  resolved_policy: ResolvedPharmacyPolicy;
  medicines: PharmacyMedicineRecord[];
  batches: PharmacyBatchRecord[];
  patients: PharmacyPatientRecord[];
  practitioners: PharmacyPractitionerRecord[];
  licences: PharmacyLicenceRecord[];
  prescriptions: PharmacyPrescriptionRecord[];
  dispenses: PharmacyDispenseRecord[];
  controlled_register: PharmacyControlledRegisterRecord[];
  interactions: PharmacyDrugInteractionRecord[];
  cold_chain_logs: PharmacyColdChainLogRecord[];
  recalls: PharmacyRecallRecord[];
  recall_notifications: PharmacyRecallNotificationRecord[];
  writeoffs: PharmacyBatchWriteoffRecord[];
  credential_licence_alerts: PharmacyExpiryOrCredentialAlert[];
  summary: PharmacyReportsSummary;
}
