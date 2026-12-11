export const COMPLIANCE_DISCLAIMER =
  'Informational governance tracker only. Using Maze or marking rules/checklists complete never guarantees or establishes legal or regulatory compliance. Verify all requirements, fees, thresholds, and deadlines directly with the relevant Kenyan authority or qualified counsel.';

export const COMPLIANCE_PACK_CODES = [
  'KRA',
  'ODPC',
  'NSSF',
  'SHIF',
  'HOUSING_LEVY',
  'PPB',
  'PCPB',
  'CA',
  'EPRA',
  'NTSA',
  'COUNTY_PERMIT',
] as const;

export type CompliancePackCode = (typeof COMPLIANCE_PACK_CODES)[number];

export type ComplianceVerificationStatus = 'NEEDS_VERIFICATION' | 'VERIFIED';

export type ComplianceLegalEntityType =
  | 'SOLE_PROPRIETOR'
  | 'PARTNERSHIP'
  | 'LIMITED_COMPANY'
  | 'SACCO_COOP'
  | 'NGO_TRUST'
  | 'UNREGISTERED_INFORMAL';

export type ComplianceLicenceStatus =
  | 'NOT_REGISTERED'
  | 'APPLICATION_PENDING'
  | 'ACTIVE'
  | 'EXPIRING_SOON'
  | 'EXPIRED'
  | 'SUSPENDED'
  | 'EXEMPT'
  | 'NOT_REQUIRED';

export type ComplianceApplicabilityStatus =
  | 'APPLICABLE'
  | 'CONDITIONAL'
  | 'EXEMPT'
  | 'NOT_APPLICABLE';

export type ComplianceDueCadence =
  | 'NEEDS_VERIFICATION'
  | 'MONTHLY'
  | 'QUARTERLY'
  | 'ANNUAL'
  | 'BIENNIAL'
  | 'ONE_OFF'
  | 'EVENT_DRIVEN';

export type ComplianceChecklistStatus =
  | 'OPEN'
  | 'IN_PROGRESS'
  | 'SUBMITTED'
  | 'EXEMPT'
  | 'BLOCKED';

export interface ComplianceRequiredFieldDef {
  key: string;
  label: string;
  field_type: 'text' | 'date' | 'boolean' | 'number' | 'select';
  required: boolean;
  options?: string[];
  help_text?: string;
}

export interface ComplianceEvidenceRequirementDef {
  code: string;
  label: string;
  required: boolean;
  description?: string;
}

export type ComplianceValidationAtomicRule =
  | { kind: 'REQUIRED_FIELDS'; fields: string[]; message?: string }
  | { kind: 'REGEX_MATCH'; field: string; pattern: string; message?: string }
  | { kind: 'EXPIRY_NOT_PASSED'; field?: string; message?: string }
  | { kind: 'MIN_EVIDENCE'; count: number; message?: string }
  | { kind: 'LICENCE_STATUS_NOT_IN'; disallowed: ComplianceLicenceStatus[]; message?: string }
  | { kind: 'RULE_VERIFIED'; message?: string };

export interface ComplianceValidationRuleSpec {
  mode: 'ALL_OF' | 'ANY_OF';
  rules: ComplianceValidationAtomicRule[];
}

export interface ComplianceApplicabilityCriteria {
  industries: string[]; // ['*'] or BusinessVerticalId[]
  conditional_industries?: string[]; // Verticals where pack may apply conditionally
  counties: string[]; // ['*'] or specific Kenyan county names
  legal_entity_types: ComplianceLegalEntityType[] | ['*'];
  licence_statuses: ComplianceLicenceStatus[] | ['*'];
  requires_employees?: boolean;
  requires_fleet_or_transport?: boolean;
  requires_personal_data_processing?: boolean;
  requires_controlled_or_regulated_goods?: boolean;
}

export interface ComplianceRuleHistoryEntry {
  version: number;
  action:
    | 'SEEDED_NEEDS_VERIFICATION'
    | 'CREATED'
    | 'UPDATED'
    | 'NEW_VERSION'
    | 'VERIFIED'
    | 'REVERTED_TO_NEEDS_VERIFICATION'
    | 'RETIRED';
  actor_uid: string;
  actor_name: string;
  actor_role: string;
  at: string;
  note: string;
  changed_fields?: string[];
}

export interface ComplianceChecklistTemplateItem {
  item_key: string;
  title: string;
  description: string;
  required_evidence_code?: string | null;
  due_offset_days?: number | null;
}

export interface RegulatoryRuleRow {
  id: string;
  business_id: string;
  pack_code: CompliancePackCode;
  identifier: string;
  title: string;
  authority: string;
  jurisdiction: string;
  industry: string;
  effective_from: string; // YYYY-MM-DD
  expiry_date: string | null; // YYYY-MM-DD | null
  version: number;
  is_active: number; // 1 | 0
  verification_status: ComplianceVerificationStatus;
  verified_by_uid?: string | null;
  verified_by_name?: string | null;
  verified_at?: string | null;
  due_cadence: ComplianceDueCadence;
  due_day_of_month: number | null;
  lead_alert_days: number;
  fee_minor: number;
  required_data_json: string;
  validation_rule_json: string;
  evidence_required_json: string;
  applicability_criteria_json: string;
  checklist_template_json: string;
  update_history_json: string;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

export interface RegulatoryRuleHistoryRow {
  id: string;
  business_id: string;
  rule_id: string;
  identifier: string;
  version: number;
  action: string;
  actor_uid: string;
  actor_name: string;
  actor_role: string;
  change_summary: string;
  snapshot_json: string;
  created_at: string;
}

export interface ComplianceBusinessProfile {
  business_id: string;
  branch_id: string;
  business_vertical: string;
  county: string;
  town: string;
  legal_entity_type: ComplianceLegalEntityType;
  employee_count: number;
  handles_personal_data: number; // 0 | 1
  operates_delivery_fleet: number; // 0 | 1
  sells_agrochemicals_or_pesticides: number; // 0 | 1
  handles_energy_or_fuel_lpg: number; // 0 | 1
  operates_isp_or_telecom: number; // 0 | 1
  handles_pharmaceuticals: number; // 0 | 1
  updated_by_uid?: string | null;
  updated_at: string;
}

export interface CompliancePackRecord {
  id: string;
  business_id: string;
  branch_id: string;
  pack_code: CompliancePackCode;
  rule_id: string;
  rule_identifier: string;
  rule_version: number;
  authority: string;
  applicability_status: ComplianceApplicabilityStatus;
  applicability_reason: string;
  licence_status: ComplianceLicenceStatus;
  registration_no: string | null;
  issued_date: string | null;
  expiry_date: string | null;
  next_due_date: string | null;
  declared_fee_minor: number;
  fee_journal_id: string | null;
  declared_data_json: string;
  validation_passed: number; // 0 | 1
  validation_issues_json: string;
  verification_status: ComplianceVerificationStatus;
  owner_notes: string | null;
  last_evaluated_at: string;
  created_at: string;
  updated_at: string;
}

export interface ComplianceChecklistItem {
  id: string;
  business_id: string;
  branch_id: string;
  pack_id: string;
  pack_code: CompliancePackCode;
  item_key: string;
  title: string;
  description: string | null;
  status: ComplianceChecklistStatus;
  due_date: string | null;
  completed_at: string | null;
  completed_by_uid: string | null;
  completed_by_name: string | null;
  evidence_document_id: string | null;
  verification_status: ComplianceVerificationStatus;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

export interface ComplianceEvidenceDocument {
  id: string;
  business_id: string;
  branch_id: string;
  pack_id: string;
  pack_code: CompliancePackCode;
  checklist_item_id: string | null;
  document_id: string;
  evidence_code: string;
  title: string;
  filename: string;
  mime_type: string;
  size_bytes: number;
  issued_date: string | null;
  expiry_date: string | null;
  verification_status: ComplianceVerificationStatus;
  uploaded_by_uid: string;
  uploaded_by_name: string;
  notes: string | null;
  created_at: string;
}

export interface ComplianceValidationIssue {
  code: string;
  severity: 'error' | 'warning';
  message: string;
}

export interface ApplicabilityDecision {
  pack_code: CompliancePackCode;
  rule_id: string;
  rule_identifier: string;
  rule_version: number;
  authority: string;
  jurisdiction: string;
  industry: string;
  applicable: boolean;
  status: ComplianceApplicabilityStatus;
  reasons: string[];
  matched_factors: {
    vertical: boolean;
    county: boolean;
    legal_entity: boolean;
    licence_status: boolean;
  };
  verification_status: ComplianceVerificationStatus;
}

export interface ExpiringLicenceAlert {
  pack_id: string;
  pack_code: CompliancePackCode;
  authority: string;
  registration_no: string | null;
  licence_status: ComplianceLicenceStatus;
  expiry_date: string;
  days_remaining: number;
  alert_level: 'EXPIRED' | 'EXPIRING_SOON';
  branch_id: string;
  verification_status: ComplianceVerificationStatus;
}

export interface OpenComplianceItemAlert {
  checklist_id: string;
  pack_id: string;
  pack_code: CompliancePackCode;
  title: string;
  status: ComplianceChecklistStatus;
  due_date: string | null;
  overdue: boolean;
  days_until_due: number | null;
  verification_status: ComplianceVerificationStatus;
}

export interface ComplianceDashboardSummary {
  as_of_date: string;
  disclaimer: string;
  total_packs_evaluated: number;
  applicable_packs_count: number;
  conditional_packs_count: number;
  exempt_or_not_applicable_count: number;
  needs_verification_rules_count: number;
  verified_rules_count: number;
  expiring_licences_count: number;
  expired_licences_count: number;
  open_checklist_items_count: number;
  overdue_checklist_items_count: number;
  evidence_documents_count: number;
  expiring_licences: ExpiringLicenceAlert[];
  open_items: OpenComplianceItemAlert[];
}

export type ComplianceActorRole =
  | 'admin'
  | 'owner'
  | 'manager'
  | 'accountant'
  | 'auditor'
  | 'cashier';

export interface ComplianceRoleCapabilities {
  actor_role: ComplianceActorRole;
  can_access_dashboard: boolean;
  can_edit_profile: boolean;
  can_manage_all_packs: boolean;
  can_edit_statutory_packs_only: boolean;
  can_upload_evidence: boolean;
  can_verify_rules: boolean;
  can_create_rule_versions: boolean;
  can_post_fee_journals: boolean;
  read_only: boolean;
  allowed_edit_packs: CompliancePackCode[];
  access_summary: string;
}
