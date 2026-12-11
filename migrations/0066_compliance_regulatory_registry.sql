-- 0066_compliance_regulatory_registry.sql
-- Compliance Engine & Regulatory Registry:
-- 1) regulatory_rules: effective-dated & versioned rules with identifier, authority, jurisdiction,
--    industry, effective_from, expiry_date, version, required_data_json, validation_rule_json,
--    evidence_required_json, applicability_criteria_json, checklist_template_json, update_history_json.
--    ALL seeded rows are marked NEEDS_VERIFICATION with 0 fees and NULL unverified due days.
-- 2) regulatory_rule_history: indexed append-only audit log of rule edits, versions & confirmations.
-- 3) compliance_business_profiles: per-business/branch legal entity, vertical, county & operational flags.
-- 4) compliance_packs: evaluated applicability & licence registration/expiry state per pack.
-- 5) compliance_checklist_items: per-pack checklist tasks with due dates, completion & evidence links.
-- 6) compliance_evidence_documents: uploaded documents (R2/inline via documents table) linked to packs/items.

CREATE TABLE IF NOT EXISTS regulatory_rules (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  pack_code TEXT NOT NULL CHECK (
    pack_code IN (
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
      'COUNTY_PERMIT'
    )
  ),
  identifier TEXT NOT NULL,
  title TEXT NOT NULL,
  authority TEXT NOT NULL,
  jurisdiction TEXT NOT NULL,
  industry TEXT NOT NULL,
  effective_from TEXT NOT NULL,
  expiry_date TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  is_active INTEGER NOT NULL DEFAULT 1,
  verification_status TEXT NOT NULL DEFAULT 'NEEDS_VERIFICATION' CHECK (
    verification_status IN ('NEEDS_VERIFICATION', 'VERIFIED')
  ),
  verified_by_uid TEXT,
  verified_by_name TEXT,
  verified_at TEXT,
  due_cadence TEXT NOT NULL DEFAULT 'NEEDS_VERIFICATION' CHECK (
    due_cadence IN ('NEEDS_VERIFICATION', 'MONTHLY', 'QUARTERLY', 'ANNUAL', 'BIENNIAL', 'ONE_OFF', 'EVENT_DRIVEN')
  ),
  due_day_of_month INTEGER,
  lead_alert_days INTEGER NOT NULL DEFAULT 30,
  fee_minor INTEGER NOT NULL DEFAULT 0,
  required_data_json TEXT NOT NULL DEFAULT '[]',
  validation_rule_json TEXT NOT NULL DEFAULT '{"mode":"ALL_OF","rules":[]}',
  evidence_required_json TEXT NOT NULL DEFAULT '[]',
  applicability_criteria_json TEXT NOT NULL DEFAULT '{}',
  checklist_template_json TEXT NOT NULL DEFAULT '[]',
  update_history_json TEXT NOT NULL DEFAULT '[]',
  notes TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, identifier, version)
);

CREATE INDEX IF NOT EXISTS idx_reg_rules_biz_pack_eff
  ON regulatory_rules (business_id, pack_code, is_active, effective_from DESC, version DESC);

CREATE TABLE IF NOT EXISTS regulatory_rule_history (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  rule_id TEXT NOT NULL,
  identifier TEXT NOT NULL,
  version INTEGER NOT NULL,
  action TEXT NOT NULL,
  actor_uid TEXT NOT NULL,
  actor_name TEXT NOT NULL,
  actor_role TEXT NOT NULL,
  change_summary TEXT NOT NULL,
  snapshot_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_reg_rule_history_biz_rule
  ON regulatory_rule_history (business_id, rule_id, created_at DESC);

CREATE TABLE IF NOT EXISTS compliance_business_profiles (
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  business_vertical TEXT NOT NULL DEFAULT 'Shopping',
  county TEXT NOT NULL DEFAULT '',
  town TEXT NOT NULL DEFAULT '',
  legal_entity_type TEXT NOT NULL DEFAULT 'SOLE_PROPRIETOR' CHECK (
    legal_entity_type IN (
      'SOLE_PROPRIETOR',
      'PARTNERSHIP',
      'LIMITED_COMPANY',
      'SACCO_COOP',
      'NGO_TRUST',
      'UNREGISTERED_INFORMAL'
    )
  ),
  employee_count INTEGER NOT NULL DEFAULT 0,
  handles_personal_data INTEGER NOT NULL DEFAULT 1,
  operates_delivery_fleet INTEGER NOT NULL DEFAULT 0,
  sells_agrochemicals_or_pesticides INTEGER NOT NULL DEFAULT 0,
  handles_energy_or_fuel_lpg INTEGER NOT NULL DEFAULT 0,
  operates_isp_or_telecom INTEGER NOT NULL DEFAULT 0,
  handles_pharmaceuticals INTEGER NOT NULL DEFAULT 0,
  updated_by_uid TEXT,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (business_id, branch_id)
);

CREATE TABLE IF NOT EXISTS compliance_packs (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  pack_code TEXT NOT NULL CHECK (
    pack_code IN (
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
      'COUNTY_PERMIT'
    )
  ),
  rule_id TEXT NOT NULL,
  rule_identifier TEXT NOT NULL,
  rule_version INTEGER NOT NULL DEFAULT 1,
  authority TEXT NOT NULL,
  applicability_status TEXT NOT NULL DEFAULT 'APPLICABLE' CHECK (
    applicability_status IN ('APPLICABLE', 'CONDITIONAL', 'EXEMPT', 'NOT_APPLICABLE')
  ),
  applicability_reason TEXT NOT NULL DEFAULT '',
  licence_status TEXT NOT NULL DEFAULT 'NOT_REGISTERED' CHECK (
    licence_status IN (
      'NOT_REGISTERED',
      'APPLICATION_PENDING',
      'ACTIVE',
      'EXPIRING_SOON',
      'EXPIRED',
      'SUSPENDED',
      'EXEMPT',
      'NOT_REQUIRED'
    )
  ),
  registration_no TEXT,
  issued_date TEXT,
  expiry_date TEXT,
  next_due_date TEXT,
  declared_fee_minor INTEGER NOT NULL DEFAULT 0,
  fee_journal_id TEXT,
  declared_data_json TEXT NOT NULL DEFAULT '{}',
  validation_passed INTEGER NOT NULL DEFAULT 0,
  validation_issues_json TEXT NOT NULL DEFAULT '[]',
  verification_status TEXT NOT NULL DEFAULT 'NEEDS_VERIFICATION' CHECK (
    verification_status IN ('NEEDS_VERIFICATION', 'VERIFIED')
  ),
  owner_notes TEXT,
  last_evaluated_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, branch_id, pack_code)
);

CREATE INDEX IF NOT EXISTS idx_comp_packs_biz_status_exp
  ON compliance_packs (business_id, branch_id, applicability_status, expiry_date ASC);

CREATE TABLE IF NOT EXISTS compliance_checklist_items (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  pack_id TEXT NOT NULL,
  pack_code TEXT NOT NULL,
  item_key TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT,
  status TEXT NOT NULL DEFAULT 'OPEN' CHECK (
    status IN ('OPEN', 'IN_PROGRESS', 'SUBMITTED', 'EXEMPT', 'BLOCKED')
  ),
  due_date TEXT,
  completed_at TEXT,
  completed_by_uid TEXT,
  completed_by_name TEXT,
  evidence_document_id TEXT,
  verification_status TEXT NOT NULL DEFAULT 'NEEDS_VERIFICATION' CHECK (
    verification_status IN ('NEEDS_VERIFICATION', 'VERIFIED')
  ),
  notes TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, branch_id, pack_code, item_key)
);

CREATE INDEX IF NOT EXISTS idx_comp_checklist_biz_pack_due
  ON compliance_checklist_items (business_id, branch_id, pack_code, status, due_date ASC);

CREATE TABLE IF NOT EXISTS compliance_evidence_documents (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  pack_id TEXT NOT NULL,
  pack_code TEXT NOT NULL,
  checklist_item_id TEXT,
  document_id TEXT NOT NULL,
  evidence_code TEXT NOT NULL,
  title TEXT NOT NULL,
  filename TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL DEFAULT 0,
  issued_date TEXT,
  expiry_date TEXT,
  verification_status TEXT NOT NULL DEFAULT 'NEEDS_VERIFICATION' CHECK (
    verification_status IN ('NEEDS_VERIFICATION', 'VERIFIED')
  ),
  uploaded_by_uid TEXT NOT NULL,
  uploaded_by_name TEXT NOT NULL,
  notes TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_comp_evidence_biz_pack
  ON compliance_evidence_documents (business_id, branch_id, pack_code, created_at DESC);

-- Seed regulatory_rules templates for existing businesses (all NEEDS_VERIFICATION, zero invented fees/dates)
INSERT OR IGNORE INTO regulatory_rules (
  id, business_id, pack_code, identifier, title, authority, jurisdiction, industry,
  effective_from, expiry_date, version, is_active, verification_status,
  due_cadence, due_day_of_month, lead_alert_days, fee_minor,
  required_data_json, validation_rule_json, evidence_required_json,
  applicability_criteria_json, checklist_template_json, update_history_json,
  notes, created_at, updated_at
)
SELECT
  'reg_' || b.id || '_kra_v1',
  b.id,
  'KRA',
  'KE-KRA-TAX-ETIMS-V1',
  'KRA PIN, Tax Obligation & eTIMS Pack (NEEDS_VERIFICATION)',
  'Kenya Revenue Authority (KRA)',
  'Kenya (National)',
  'All Business Verticals',
  '2025-01-01',
  NULL,
  1,
  1,
  'NEEDS_VERIFICATION',
  'NEEDS_VERIFICATION',
  NULL,
  30,
  0,
  '[{"key":"registration_number","label":"KRA PIN (User-Entered, NEEDS_VERIFICATION)","field_type":"text","required":true},{"key":"tax_obligation_scope","label":"Registered Tax Obligations (e.g. VAT / TOT / PAYE / Income Tax)","field_type":"text","required":true},{"key":"etims_device_serial","label":"eTIMS CU / OSCU / VSCU Device Identifier","field_type":"text","required":false}]',
  '{"mode":"ALL_OF","rules":[{"kind":"REQUIRED_FIELDS","fields":["registration_number","tax_obligation_scope"]},{"kind":"EXPIRY_NOT_PASSED","field":"expiry_date"},{"kind":"MIN_EVIDENCE","count":1}]}',
  '[{"code":"KRA_PIN_CERT","label":"KRA PIN Certificate / iTax Obligation Extract (NEEDS_VERIFICATION)","required":true},{"code":"KRA_TCC","label":"Tax Compliance Certificate (TCC) PDF","required":false}]',
  '{"industries":["*"],"counties":["*"],"legal_entity_types":["*"],"licence_statuses":["*"]}',
  '[{"item_key":"kra_pin_and_obligations","title":"[NEEDS_VERIFICATION] Confirm KRA PIN & active iTax obligations","description":"Verify VAT, TOT, PAYE, Withholding, and Corporate/Individual Income Tax obligations directly in iTax.","required_evidence_code":"KRA_PIN_CERT"},{"item_key":"kra_etims_onboarding","title":"[NEEDS_VERIFICATION] Verify eTIMS invoicing setup & CU serial","description":"Confirm eTIMS onboarding and invoice transmission with KRA."},{"item_key":"kra_tcc_renewal","title":"[NEEDS_VERIFICATION] Upload current Tax Compliance Certificate & set expiry alert","description":"Attach official TCC PDF and verify its expiry date.","required_evidence_code":"KRA_TCC"}]',
  '[{"version":1,"action":"SEEDED_NEEDS_VERIFICATION","actor_uid":"system_seed","actor_name":"Maze Migration Seed","actor_role":"system","at":"2025-01-01T00:00:00.000Z","note":"Seeded template marked NEEDS_VERIFICATION."}]',
  'NEEDS_VERIFICATION: Confirm tax filing dates, thresholds, and rates directly with KRA.',
  b.created_at,
  b.created_at
FROM businesses b;

INSERT OR IGNORE INTO regulatory_rules (
  id, business_id, pack_code, identifier, title, authority, jurisdiction, industry,
  effective_from, expiry_date, version, is_active, verification_status,
  due_cadence, due_day_of_month, lead_alert_days, fee_minor,
  required_data_json, validation_rule_json, evidence_required_json,
  applicability_criteria_json, checklist_template_json, update_history_json,
  notes, created_at, updated_at
)
SELECT
  'reg_' || b.id || '_odpc_v1',
  b.id,
  'ODPC',
  'KE-ODPC-DPA-V1',
  'Data Protection Controller / Processor Pack (NEEDS_VERIFICATION)',
  'Office of the Data Protection Commissioner (ODPC)',
  'Kenya (National)',
  'All Business Verticals',
  '2025-01-01',
  NULL,
  1,
  1,
  'NEEDS_VERIFICATION',
  'NEEDS_VERIFICATION',
  NULL,
  30,
  0,
  '[{"key":"registration_number","label":"ODPC Registration Certificate No. (User-Entered, NEEDS_VERIFICATION)","field_type":"text","required":true},{"key":"data_role","label":"Role (Data Controller / Data Processor / Both)","field_type":"select","required":true,"options":["Data Controller","Data Processor","Both","Threshold Review Pending"]}]',
  '{"mode":"ALL_OF","rules":[{"kind":"REQUIRED_FIELDS","fields":["registration_number","data_role"]},{"kind":"EXPIRY_NOT_PASSED","field":"expiry_date"},{"kind":"MIN_EVIDENCE","count":1}]}',
  '[{"code":"ODPC_CERT","label":"ODPC Certificate of Registration / Privacy Notice (NEEDS_VERIFICATION)","required":true}]',
  '{"industries":["*"],"counties":["*"],"legal_entity_types":["SOLE_PROPRIETOR","PARTNERSHIP","LIMITED_COMPANY","SACCO_COOP","NGO_TRUST"],"licence_statuses":["*"],"requires_personal_data_processing":true}',
  '[{"item_key":"odpc_threshold_check","title":"[NEEDS_VERIFICATION] Assess ODPC mandatory registration applicability","description":"Confirm whether your sector, turnover, or headcount requires ODPC registration under the Data Protection Act."},{"item_key":"odpc_privacy_notice","title":"[NEEDS_VERIFICATION] Publish customer/patient/staff privacy notice","description":"Verify privacy notice and consent records for customer, loyalty, CCTV, or patient data."},{"item_key":"odpc_cert_upload","title":"[NEEDS_VERIFICATION] Upload ODPC registration certificate & renewal date","description":"Store certificate copy and confirm renewal schedule.","required_evidence_code":"ODPC_CERT"}]',
  '[{"version":1,"action":"SEEDED_NEEDS_VERIFICATION","actor_uid":"system_seed","actor_name":"Maze Migration Seed","actor_role":"system","at":"2025-01-01T00:00:00.000Z","note":"Seeded template marked NEEDS_VERIFICATION."}]',
  'NEEDS_VERIFICATION: Confirm registration thresholds, fees, and renewal terms directly with ODPC.',
  b.created_at,
  b.created_at
FROM businesses b;

INSERT OR IGNORE INTO regulatory_rules (
  id, business_id, pack_code, identifier, title, authority, jurisdiction, industry,
  effective_from, expiry_date, version, is_active, verification_status,
  due_cadence, due_day_of_month, lead_alert_days, fee_minor,
  required_data_json, validation_rule_json, evidence_required_json,
  applicability_criteria_json, checklist_template_json, update_history_json,
  notes, created_at, updated_at
)
SELECT
  'reg_' || b.id || '_nssf_v1',
  b.id,
  'NSSF',
  'KE-NSSF-EMPLOYER-V1',
  'NSSF Employer Contribution & Remittance Pack (NEEDS_VERIFICATION)',
  'National Social Security Fund (NSSF)',
  'Kenya (National)',
  'All Employers',
  '2025-01-01',
  NULL,
  1,
  1,
  'NEEDS_VERIFICATION',
  'NEEDS_VERIFICATION',
  NULL,
  15,
  0,
  '[{"key":"registration_number","label":"NSSF Employer Code (User-Entered, NEEDS_VERIFICATION)","field_type":"text","required":true}]',
  '{"mode":"ALL_OF","rules":[{"kind":"REQUIRED_FIELDS","fields":["registration_number"]},{"kind":"MIN_EVIDENCE","count":1}]}',
  '[{"code":"NSSF_REG_OR_RECEIPT","label":"NSSF Employer Registration / Monthly Remittance Receipt (NEEDS_VERIFICATION)","required":true}]',
  '{"industries":["*"],"counties":["*"],"legal_entity_types":["SOLE_PROPRIETOR","PARTNERSHIP","LIMITED_COMPANY","SACCO_COOP","NGO_TRUST"],"licence_statuses":["*"],"requires_employees":true}',
  '[{"item_key":"nssf_employer_code","title":"[NEEDS_VERIFICATION] Confirm NSSF Employer Code & employee member numbers","description":"Verify employer registration and Tier I/II contribution rules directly with NSSF.","required_evidence_code":"NSSF_REG_OR_RECEIPT"},{"item_key":"nssf_monthly_remittance","title":"[NEEDS_VERIFICATION] Confirm official monthly remittance deadline & upload receipt","description":"Enter and confirm NSSF monthly due day directly from authority guidance."}]',
  '[{"version":1,"action":"SEEDED_NEEDS_VERIFICATION","actor_uid":"system_seed","actor_name":"Maze Migration Seed","actor_role":"system","at":"2025-01-01T00:00:00.000Z","note":"Seeded template marked NEEDS_VERIFICATION."}]',
  'NEEDS_VERIFICATION: Confirm contribution tiers, caps, and statutory due date directly with NSSF.',
  b.created_at,
  b.created_at
FROM businesses b;

INSERT OR IGNORE INTO regulatory_rules (
  id, business_id, pack_code, identifier, title, authority, jurisdiction, industry,
  effective_from, expiry_date, version, is_active, verification_status,
  due_cadence, due_day_of_month, lead_alert_days, fee_minor,
  required_data_json, validation_rule_json, evidence_required_json,
  applicability_criteria_json, checklist_template_json, update_history_json,
  notes, created_at, updated_at
)
SELECT
  'reg_' || b.id || '_shif_v1',
  b.id,
  'SHIF',
  'KE-SHIF-SHA-V1',
  'Social Health Insurance Fund (SHIF / SHA) Pack (NEEDS_VERIFICATION)',
  'Social Health Authority (SHA / SHIF)',
  'Kenya (National)',
  'All Employers',
  '2025-01-01',
  NULL,
  1,
  1,
  'NEEDS_VERIFICATION',
  'NEEDS_VERIFICATION',
  NULL,
  15,
  0,
  '[{"key":"registration_number","label":"SHA / SHIF Employer Code (User-Entered, NEEDS_VERIFICATION)","field_type":"text","required":true}]',
  '{"mode":"ALL_OF","rules":[{"kind":"REQUIRED_FIELDS","fields":["registration_number"]},{"kind":"MIN_EVIDENCE","count":1}]}',
  '[{"code":"SHIF_EMPLOYER_PROOF","label":"SHA Employer Registration / Remittance Proof (NEEDS_VERIFICATION)","required":true}]',
  '{"industries":["*"],"counties":["*"],"legal_entity_types":["SOLE_PROPRIETOR","PARTNERSHIP","LIMITED_COMPANY","SACCO_COOP","NGO_TRUST"],"licence_statuses":["*"],"requires_employees":true}',
  '[{"item_key":"shif_employer_portal","title":"[NEEDS_VERIFICATION] Confirm SHA/SHIF employer onboarding & staff roster","description":"Verify current SHIF rate, minimum thresholds, and staff registration on the SHA employer portal.","required_evidence_code":"SHIF_EMPLOYER_PROOF"},{"item_key":"shif_monthly_remittance","title":"[NEEDS_VERIFICATION] Verify monthly SHIF deduction & remittance due date","description":"Confirm statutory remittance date and upload payment confirmation."}]',
  '[{"version":1,"action":"SEEDED_NEEDS_VERIFICATION","actor_uid":"system_seed","actor_name":"Maze Migration Seed","actor_role":"system","at":"2025-01-01T00:00:00.000Z","note":"Seeded template marked NEEDS_VERIFICATION."}]',
  'NEEDS_VERIFICATION: Confirm contribution percentage, minimums, and due dates directly with SHA.',
  b.created_at,
  b.created_at
FROM businesses b;

INSERT OR IGNORE INTO regulatory_rules (
  id, business_id, pack_code, identifier, title, authority, jurisdiction, industry,
  effective_from, expiry_date, version, is_active, verification_status,
  due_cadence, due_day_of_month, lead_alert_days, fee_minor,
  required_data_json, validation_rule_json, evidence_required_json,
  applicability_criteria_json, checklist_template_json, update_history_json,
  notes, created_at, updated_at
)
SELECT
  'reg_' || b.id || '_ahl_v1',
  b.id,
  'HOUSING_LEVY',
  'KE-HOUSING-LEVY-V1',
  'Affordable Housing Levy Employer Pack (NEEDS_VERIFICATION)',
  'Kenya Revenue Authority / Affordable Housing Board',
  'Kenya (National)',
  'All Employers',
  '2025-01-01',
  NULL,
  1,
  1,
  'NEEDS_VERIFICATION',
  'NEEDS_VERIFICATION',
  NULL,
  15,
  0,
  '[{"key":"registration_number","label":"KRA PAYE / Housing Levy Obligation Ref (User-Entered, NEEDS_VERIFICATION)","field_type":"text","required":true}]',
  '{"mode":"ALL_OF","rules":[{"kind":"REQUIRED_FIELDS","fields":["registration_number"]},{"kind":"MIN_EVIDENCE","count":1}]}',
  '[{"code":"HOUSING_LEVY_RETURN","label":"iTax P10 / Affordable Housing Levy Remittance Slip (NEEDS_VERIFICATION)","required":true}]',
  '{"industries":["*"],"counties":["*"],"legal_entity_types":["SOLE_PROPRIETOR","PARTNERSHIP","LIMITED_COMPANY","SACCO_COOP","NGO_TRUST"],"licence_statuses":["*"],"requires_employees":true}',
  '[{"item_key":"ahl_payroll_config","title":"[NEEDS_VERIFICATION] Verify employer & employee Affordable Housing Levy rate in iTax","description":"Confirm applicable statutory rate and taxable gross pay rules before running payroll."},{"item_key":"ahl_monthly_slip","title":"[NEEDS_VERIFICATION] Upload monthly P10 / AHL remittance confirmation","description":"Confirm remittance due date and retain payment receipt.","required_evidence_code":"HOUSING_LEVY_RETURN"}]',
  '[{"version":1,"action":"SEEDED_NEEDS_VERIFICATION","actor_uid":"system_seed","actor_name":"Maze Migration Seed","actor_role":"system","at":"2025-01-01T00:00:00.000Z","note":"Seeded template marked NEEDS_VERIFICATION."}]',
  'NEEDS_VERIFICATION: Confirm statutory levy rate, employer match, and due date with KRA.',
  b.created_at,
  b.created_at
FROM businesses b;

INSERT OR IGNORE INTO regulatory_rules (
  id, business_id, pack_code, identifier, title, authority, jurisdiction, industry,
  effective_from, expiry_date, version, is_active, verification_status,
  due_cadence, due_day_of_month, lead_alert_days, fee_minor,
  required_data_json, validation_rule_json, evidence_required_json,
  applicability_criteria_json, checklist_template_json, update_history_json,
  notes, created_at, updated_at
)
SELECT
  'reg_' || b.id || '_ppb_v1',
  b.id,
  'PPB',
  'KE-PPB-PHARMACY-V1',
  'Pharmacy and Poisons Board (PPB) Licensing Pack (NEEDS_VERIFICATION)',
  'Pharmacy and Poisons Board (PPB)',
  'Kenya (National)',
  'Pharmacy & Chemists',
  '2025-01-01',
  NULL,
  1,
  1,
  'NEEDS_VERIFICATION',
  'NEEDS_VERIFICATION',
  NULL,
  45,
  0,
  '[{"key":"registration_number","label":"PPB Premises Licence Number (User-Entered, NEEDS_VERIFICATION)","field_type":"text","required":true},{"key":"superintendent_licence_no","label":"Superintendent Pharmacist / PharmTech Practising Licence No.","field_type":"text","required":true}]',
  '{"mode":"ALL_OF","rules":[{"kind":"REQUIRED_FIELDS","fields":["registration_number","superintendent_licence_no"]},{"kind":"EXPIRY_NOT_PASSED","field":"expiry_date"},{"kind":"MIN_EVIDENCE","count":1}]}',
  '[{"code":"PPB_PREMISES_LICENCE","label":"PPB Annual Premises Registration Certificate (NEEDS_VERIFICATION)","required":true},{"code":"PPB_SUPERINTENDENT_PRACTISING","label":"Superintendent Practising Licence","required":true}]',
  '{"industries":["Pharmacy & Chemists"],"conditional_industries":["Agrovet & Farm"],"counties":["*"],"legal_entity_types":["*"],"licence_statuses":["*"],"requires_controlled_or_regulated_goods":true}',
  '[{"item_key":"ppb_premises_licence","title":"[NEEDS_VERIFICATION] Verify current PPB Premises Licence & expiry date","description":"Confirm annual PPB premises registration and display requirement.","required_evidence_code":"PPB_PREMISES_LICENCE"},{"item_key":"ppb_superintendent_credential","title":"[NEEDS_VERIFICATION] Verify named Superintendent Practising Licence","description":"Ensure active practitioner licence matches assigned dispensing superintendent.","required_evidence_code":"PPB_SUPERINTENDENT_PRACTISING"},{"item_key":"ppb_controlled_register","title":"[NEEDS_VERIFICATION] Confirm controlled medicine & cold-chain record protocol","description":"Verify inspection readiness of controlled register, batch recalls, and temperature logs."}]',
  '[{"version":1,"action":"SEEDED_NEEDS_VERIFICATION","actor_uid":"system_seed","actor_name":"Maze Migration Seed","actor_role":"system","at":"2025-01-01T00:00:00.000Z","note":"Seeded template marked NEEDS_VERIFICATION."}]',
  'NEEDS_VERIFICATION: Confirm PPB licensing schedules, fees, and inspection requirements directly with PPB.',
  b.created_at,
  b.created_at
FROM businesses b;

INSERT OR IGNORE INTO regulatory_rules (
  id, business_id, pack_code, identifier, title, authority, jurisdiction, industry,
  effective_from, expiry_date, version, is_active, verification_status,
  due_cadence, due_day_of_month, lead_alert_days, fee_minor,
  required_data_json, validation_rule_json, evidence_required_json,
  applicability_criteria_json, checklist_template_json, update_history_json,
  notes, created_at, updated_at
)
SELECT
  'reg_' || b.id || '_pcpb_v1',
  b.id,
  'PCPB',
  'KE-PCPB-AGROCHEM-V1',
  'Pest Control Products Board (PCPB) Premises & Stockist Pack (NEEDS_VERIFICATION)',
  'Pest Control Products Board (PCPB)',
  'Kenya (National)',
  'Agrovet & Farm',
  '2025-01-01',
  NULL,
  1,
  1,
  'NEEDS_VERIFICATION',
  'NEEDS_VERIFICATION',
  NULL,
  45,
  0,
  '[{"key":"registration_number","label":"PCPB Premises / Dealer Licence Number (User-Entered, NEEDS_VERIFICATION)","field_type":"text","required":true},{"key":"trained_attendant_cert","label":"Trained Agro-Dealer / Attendant Certificate Ref","field_type":"text","required":false}]',
  '{"mode":"ALL_OF","rules":[{"kind":"REQUIRED_FIELDS","fields":["registration_number"]},{"kind":"EXPIRY_NOT_PASSED","field":"expiry_date"},{"kind":"MIN_EVIDENCE","count":1}]}',
  '[{"code":"PCPB_PREMISES_LICENCE","label":"PCPB Annual Premises / Stockist Licence (NEEDS_VERIFICATION)","required":true}]',
  '{"industries":["Agrovet & Farm"],"conditional_industries":["Wholesalers & Distributors","Groceries"],"counties":["*"],"legal_entity_types":["*"],"licence_statuses":["*"]}',
  '[{"item_key":"pcpb_premises_permit","title":"[NEEDS_VERIFICATION] Confirm PCPB premises licence & renewal date","description":"Upload PCPB premises permit and confirm annual renewal fee directly with PCPB.","required_evidence_code":"PCPB_PREMISES_LICENCE"},{"item_key":"pcpb_product_registration_audit","title":"[NEEDS_VERIFICATION] Confirm stocked pest control products carry user-verified PCPB reg nos.","description":"Check Agrovet catalogue registration references and storage separation rules."}]',
  '[{"version":1,"action":"SEEDED_NEEDS_VERIFICATION","actor_uid":"system_seed","actor_name":"Maze Migration Seed","actor_role":"system","at":"2025-01-01T00:00:00.000Z","note":"Seeded template marked NEEDS_VERIFICATION."}]',
  'NEEDS_VERIFICATION: Confirm PCPB licensing terms and approved product list directly with PCPB.',
  b.created_at,
  b.created_at
FROM businesses b;

INSERT OR IGNORE INTO regulatory_rules (
  id, business_id, pack_code, identifier, title, authority, jurisdiction, industry,
  effective_from, expiry_date, version, is_active, verification_status,
  due_cadence, due_day_of_month, lead_alert_days, fee_minor,
  required_data_json, validation_rule_json, evidence_required_json,
  applicability_criteria_json, checklist_template_json, update_history_json,
  notes, created_at, updated_at
)
SELECT
  'reg_' || b.id || '_ca_v1',
  b.id,
  'CA',
  'KE-CA-TELECOM-V1',
  'Communications Authority (CA) Licensing Pack (NEEDS_VERIFICATION)',
  'Communications Authority of Kenya (CA)',
  'Kenya (National)',
  'ISPs',
  '2025-01-01',
  NULL,
  1,
  1,
  'NEEDS_VERIFICATION',
  'NEEDS_VERIFICATION',
  NULL,
  45,
  0,
  '[{"key":"registration_number","label":"CA Licence / Type Approval Number (User-Entered, NEEDS_VERIFICATION)","field_type":"text","required":true},{"key":"ca_licence_category","label":"Licence Category (e.g. NFP / ASP / Courier / Equipment Vendor)","field_type":"text","required":true}]',
  '{"mode":"ALL_OF","rules":[{"kind":"REQUIRED_FIELDS","fields":["registration_number","ca_licence_category"]},{"kind":"EXPIRY_NOT_PASSED","field":"expiry_date"},{"kind":"MIN_EVIDENCE","count":1}]}',
  '[{"code":"CA_LICENCE_CERT","label":"Communications Authority Licence / Type Approval Certificate (NEEDS_VERIFICATION)","required":true}]',
  '{"industries":["ISPs"],"conditional_industries":["Electronics","Travelling & Transport"],"counties":["*"],"legal_entity_types":["*"],"licence_statuses":["*"]}',
  '[{"item_key":"ca_licence_category","title":"[NEEDS_VERIFICATION] Confirm applicable CA licence category (NFP/ASP/Equipment/Courier)","description":"Verify exact CA licensing class, annual operating fees, and spectrum/type approvals.","required_evidence_code":"CA_LICENCE_CERT"},{"item_key":"ca_annual_returns","title":"[NEEDS_VERIFICATION] Confirm CA quarterly/annual compliance return dates","description":"Verify reporting deadlines directly with the Communications Authority."}]',
  '[{"version":1,"action":"SEEDED_NEEDS_VERIFICATION","actor_uid":"system_seed","actor_name":"Maze Migration Seed","actor_role":"system","at":"2025-01-01T00:00:00.000Z","note":"Seeded template marked NEEDS_VERIFICATION."}]',
  'NEEDS_VERIFICATION: Confirm CA licence categories, type approvals, and fee obligations directly with CA.',
  b.created_at,
  b.created_at
FROM businesses b;

INSERT OR IGNORE INTO regulatory_rules (
  id, business_id, pack_code, identifier, title, authority, jurisdiction, industry,
  effective_from, expiry_date, version, is_active, verification_status,
  due_cadence, due_day_of_month, lead_alert_days, fee_minor,
  required_data_json, validation_rule_json, evidence_required_json,
  applicability_criteria_json, checklist_template_json, update_history_json,
  notes, created_at, updated_at
)
SELECT
  'reg_' || b.id || '_epra_v1',
  b.id,
  'EPRA',
  'KE-EPRA-ENERGY-V1',
  'EPRA Energy, Solar, LPG & Petroleum Pack (NEEDS_VERIFICATION)',
  'Energy and Petroleum Regulatory Authority (EPRA)',
  'Kenya (National)',
  'Energy',
  '2025-01-01',
  NULL,
  1,
  1,
  'NEEDS_VERIFICATION',
  'NEEDS_VERIFICATION',
  NULL,
  45,
  0,
  '[{"key":"registration_number","label":"EPRA Business / Contractor / Station Licence No. (NEEDS_VERIFICATION)","field_type":"text","required":true},{"key":"epra_licence_class","label":"EPRA Licence Class (Solar PV / LPG / Petroleum Retail / Electrical)","field_type":"text","required":true}]',
  '{"mode":"ALL_OF","rules":[{"kind":"REQUIRED_FIELDS","fields":["registration_number","epra_licence_class"]},{"kind":"EXPIRY_NOT_PASSED","field":"expiry_date"},{"kind":"MIN_EVIDENCE","count":1}]}',
  '[{"code":"EPRA_LICENCE","label":"EPRA Contractor / Vendor / Petroleum / LPG Licence (NEEDS_VERIFICATION)","required":true}]',
  '{"industries":["Energy"],"conditional_industries":["Utilities & Tools","Building & Construction","Real Estate"],"counties":["*"],"legal_entity_types":["*"],"licence_statuses":["*"]}',
  '[{"item_key":"epra_licence_verification","title":"[NEEDS_VERIFICATION] Verify EPRA business & technician licence numbers","description":"Confirm EPRA solar/electrical/LPG/fuel licence class and expiry dates.","required_evidence_code":"EPRA_LICENCE"},{"item_key":"epra_safety_calibration","title":"[NEEDS_VERIFICATION] Confirm safety & calibration inspection certificates","description":"Verify Weights & Measures / safety / NEMA / EPRA clearances where applicable."}]',
  '[{"version":1,"action":"SEEDED_NEEDS_VERIFICATION","actor_uid":"system_seed","actor_name":"Maze Migration Seed","actor_role":"system","at":"2025-01-01T00:00:00.000Z","note":"Seeded template marked NEEDS_VERIFICATION."}]',
  'NEEDS_VERIFICATION: Confirm EPRA licence classes, technician certs, and renewal dates directly with EPRA.',
  b.created_at,
  b.created_at
FROM businesses b;

INSERT OR IGNORE INTO regulatory_rules (
  id, business_id, pack_code, identifier, title, authority, jurisdiction, industry,
  effective_from, expiry_date, version, is_active, verification_status,
  due_cadence, due_day_of_month, lead_alert_days, fee_minor,
  required_data_json, validation_rule_json, evidence_required_json,
  applicability_criteria_json, checklist_template_json, update_history_json,
  notes, created_at, updated_at
)
SELECT
  'reg_' || b.id || '_ntsa_v1',
  b.id,
  'NTSA',
  'KE-NTSA-TRANSPORT-V1',
  'NTSA Fleet, PSV & Commercial Transport Pack (NEEDS_VERIFICATION)',
  'National Transport and Safety Authority (NTSA)',
  'Kenya (National)',
  'Travelling & Transport',
  '2025-01-01',
  NULL,
  1,
  1,
  'NEEDS_VERIFICATION',
  'NEEDS_VERIFICATION',
  NULL,
  30,
  0,
  '[{"key":"registration_number","label":"NTSA Operator / SACCO / RSL Licence Ref (User-Entered, NEEDS_VERIFICATION)","field_type":"text","required":true},{"key":"vehicle_count","label":"Active Commercial / PSV Vehicles Covered","field_type":"number","required":true}]',
  '{"mode":"ALL_OF","rules":[{"kind":"REQUIRED_FIELDS","fields":["registration_number","vehicle_count"]},{"kind":"EXPIRY_NOT_PASSED","field":"expiry_date"},{"kind":"MIN_EVIDENCE","count":1}]}',
  '[{"code":"NTSA_RSL_OR_INSPECTION","label":"NTSA RSL / Inspection / Speed Governor / PSV Certificate (NEEDS_VERIFICATION)","required":true}]',
  '{"industries":["Travelling & Transport"],"conditional_industries":["Wholesalers & Distributors","Building & Construction","Events & Planners","Real Estate"],"counties":["*"],"legal_entity_types":["*"],"licence_statuses":["*"]}',
  '[{"item_key":"ntsa_rsl_inspection","title":"[NEEDS_VERIFICATION] Confirm NTSA inspection & Road Service Licence (RSL) dates","description":"Verify annual vehicle inspection, speed governor certs, and PSV/commercial badges via NTSA TIMS.","required_evidence_code":"NTSA_RSL_OR_INSPECTION"},{"item_key":"ntsa_driver_badges","title":"[NEEDS_VERIFICATION] Verify driver licences, PSV badges & insurance stickers","description":"Confirm driver endorsement validity and fleet insurance expiry dates."}]',
  '[{"version":1,"action":"SEEDED_NEEDS_VERIFICATION","actor_uid":"system_seed","actor_name":"Maze Migration Seed","actor_role":"system","at":"2025-01-01T00:00:00.000Z","note":"Seeded template marked NEEDS_VERIFICATION."}]',
  'NEEDS_VERIFICATION: Confirm NTSA TIMS inspection, RSL, and PSV rules directly with NTSA.',
  b.created_at,
  b.created_at
FROM businesses b;

INSERT OR IGNORE INTO regulatory_rules (
  id, business_id, pack_code, identifier, title, authority, jurisdiction, industry,
  effective_from, expiry_date, version, is_active, verification_status,
  due_cadence, due_day_of_month, lead_alert_days, fee_minor,
  required_data_json, validation_rule_json, evidence_required_json,
  applicability_criteria_json, checklist_template_json, update_history_json,
  notes, created_at, updated_at
)
SELECT
  'reg_' || b.id || '_county_v1',
  b.id,
  'COUNTY_PERMIT',
  'KE-COUNTY-PERMITS-V1',
  'County Single Business Permit & Local Clearances (NEEDS_VERIFICATION)',
  'County Government Revenue & Licensing Directorate',
  'Kenya (County Level)',
  'All Business Verticals',
  '2025-01-01',
  NULL,
  1,
  1,
  'NEEDS_VERIFICATION',
  'NEEDS_VERIFICATION',
  NULL,
  30,
  0,
  '[{"key":"registration_number","label":"County Unified Business Permit / SBP No. (User-Entered, NEEDS_VERIFICATION)","field_type":"text","required":true},{"key":"county_name","label":"Issuing County Government","field_type":"text","required":true}]',
  '{"mode":"ALL_OF","rules":[{"kind":"REQUIRED_FIELDS","fields":["registration_number","county_name"]},{"kind":"EXPIRY_NOT_PASSED","field":"expiry_date"},{"kind":"MIN_EVIDENCE","count":1}]}',
  '[{"code":"COUNTY_SBP","label":"County Single / Unified Business Permit PDF (NEEDS_VERIFICATION)","required":true},{"code":"COUNTY_FIRE_HEALTH","label":"County Fire Safety / Public Health / Food Handler Certificate","required":false}]',
  '{"industries":["*"],"counties":["*"],"legal_entity_types":["*"],"licence_statuses":["*"]}',
  '[{"item_key":"county_sbp_permit","title":"[NEEDS_VERIFICATION] Verify County Single Business Permit & Finance Act category","description":"Confirm county SBP fee schedule, sub-county zoning, and annual renewal deadline.","required_evidence_code":"COUNTY_SBP"},{"item_key":"county_fire_and_health","title":"[NEEDS_VERIFICATION] Verify Fire Safety & Public Health / Food Handler clearances","description":"Confirm whether fire clearance, signage permit, or public health certs apply in your County.","required_evidence_code":"COUNTY_FIRE_HEALTH"}]',
  '[{"version":1,"action":"SEEDED_NEEDS_VERIFICATION","actor_uid":"system_seed","actor_name":"Maze Migration Seed","actor_role":"system","at":"2025-01-01T00:00:00.000Z","note":"Seeded template marked NEEDS_VERIFICATION."}]',
  'NEEDS_VERIFICATION: County permit fees and renewal dates vary by County Finance Act — verify with your County.',
  b.created_at,
  b.created_at
FROM businesses b;
