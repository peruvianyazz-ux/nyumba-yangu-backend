-- 0065_pharmacy_chemist.sql
-- Pharmacy & Chemist Dispensary ERP:
-- 1) COA accounts: Controlled & Batch-Tracked Drugs Inventory (1210),
--    Dispensing, Consultation & Clinic Revenue (4025), Pharmacy Dispensary COGS (5025),
--    Near-Expiry Write-Off Reserve (5106), Batch Expiry, Spoilage & Shrinkage (5105)
-- 2) Effective-dated Pharmacy Policy Rules (all seeded rows marked NEEDS_VERIFICATION)
-- 3) Medicine Master (elaborate generic/brand/strength/form/pack; EMPTY registration fields)
-- 4) Batch, Lot & Expiry inventory with FEFO enforcement, quarantine & recall locking
-- 5) Customer/Patient records with allergy notes & structured allergen keywords
-- 6) Named Practitioner Credentials & Premises Licences (EMPTY licence numbers + expiry alerts)
-- 7) Prescription capture with R2 attachments & refill allowance tracking
-- 8) Dispensing records by named staff + FEFO batch deduction lines
-- 9) Controlled Medicine Register (append-only balance ledger)
-- 10) Drug Interaction table (SHIPPED COMPLETELY EMPTY; populated only via CSV import)
-- 11) Cold-chain temperature logs with out-of-range alerts & batch traceability
-- 12) Batch recalls, affected patient notifications & expiry/cold-chain write-offs

-- 1. Seed COA accounts for Pharmacy & Chemists
INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, subtype, vertical_tag, is_system, active, is_postable, created_at
)
SELECT b.id, '1210', 'Controlled & Batch-Tracked Drugs Inventory', 'ASSET', 'DEBIT', 'inventory', 'pharmacy', 1, 1, 1, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, subtype, vertical_tag, is_system, active, is_postable, created_at
)
SELECT b.id, '4025', 'Dispensing, Consultation & Clinic Revenue', 'REVENUE', 'CREDIT', 'operating_revenue', 'pharmacy', 1, 1, 1, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, subtype, vertical_tag, is_system, active, is_postable, created_at
)
SELECT b.id, '5025', 'Pharmacy Dispensary COGS', 'EXPENSE', 'DEBIT', 'cogs', 'pharmacy', 1, 1, 1, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, subtype, vertical_tag, is_system, active, is_postable, created_at
)
SELECT b.id, '5106', 'Near-Expiry Write-Off Reserve', 'EXPENSE', 'DEBIT', 'cogs', 'pharmacy', 1, 1, 1, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, subtype, vertical_tag, is_system, active, is_postable, created_at
)
SELECT b.id, '5105', 'Batch Expiry, Spoilage & Shrinkage', 'EXPENSE', 'DEBIT', 'cogs', 'core', 1, 1, 1, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_system_roles (
  business_id, role_key, account_code, verification_status, updated_at
)
SELECT b.id, 'pharmacy_inventory', '1210', 'NEEDS_VERIFICATION', b.created_at
FROM businesses b
WHERE b.business_type = 'Pharmacy & Chemists';

INSERT OR IGNORE INTO coa_system_roles (
  business_id, role_key, account_code, verification_status, updated_at
)
SELECT b.id, 'pharmacy_revenue', '4025', 'NEEDS_VERIFICATION', b.created_at
FROM businesses b
WHERE b.business_type = 'Pharmacy & Chemists';

-- 2. Effective-dated Pharmacy Policy Rules (NEEDS_VERIFICATION; no static regulatory numbers assumed)
CREATE TABLE IF NOT EXISTS pharmacy_policy_rules (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  rule_key TEXT NOT NULL CHECK (
    rule_key IN (
      'PHARMACY_DISPENSE_VAT_RATE_BPS',
      'PHARMACY_DISPENSE_VAT_TAX_TY_CD',
      'PHARMACY_NEAR_EXPIRY_ALERT_DAYS',
      'PHARMACY_COLD_CHAIN_MIN_TEMP_C_X10',
      'PHARMACY_COLD_CHAIN_MAX_TEMP_C_X10',
      'PHARMACY_LICENCE_EXPIRY_ALERT_DAYS',
      'PHARMACY_REQUIRE_PHARMACIST_FOR_RX',
      'PHARMACY_REQUIRE_PHARMACIST_FOR_CONTROLLED',
      'PHARMACY_ALLOW_CASHIER_OTC_ONLY',
      'PHARMACY_REQUIRE_PRESCRIPTION_FOR_RX',
      'PHARMACY_ENFORCE_FEFO_AT_CHECKOUT'
    )
  ),
  value_int INTEGER NOT NULL DEFAULT 0,
  text_value TEXT,
  effective_from TEXT NOT NULL,
  effective_to TEXT,
  verification_status TEXT NOT NULL DEFAULT 'NEEDS_VERIFICATION'
    CHECK (verification_status IN ('VERIFIED', 'NEEDS_VERIFICATION')),
  active INTEGER NOT NULL DEFAULT 1,
  notes TEXT,
  updated_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_pharmacy_policy_lookup
  ON pharmacy_policy_rules (business_id, branch_id, rule_key, active, effective_from DESC);

INSERT OR IGNORE INTO pharmacy_policy_rules (id, business_id, branch_id, rule_key, value_int, text_value, effective_from, verification_status, active, notes, updated_by, created_at, updated_at)
SELECT 'phmpol_' || b.id || '_vat', b.id, 'main', 'PHARMACY_DISPENSE_VAT_RATE_BPS', 0, NULL, '2025-01-01', 'NEEDS_VERIFICATION', 1, 'Effective-dated dispensary VAT rate in bps; pharmacy must verify applicable KRA schedule per medicine', 'system_seed', b.created_at, b.created_at FROM businesses b;

INSERT OR IGNORE INTO pharmacy_policy_rules (id, business_id, branch_id, rule_key, value_int, text_value, effective_from, verification_status, active, notes, updated_by, created_at, updated_at)
SELECT 'phmpol_' || b.id || '_vatcd', b.id, 'main', 'PHARMACY_DISPENSE_VAT_TAX_TY_CD', 0, 'E', '2025-01-01', 'NEEDS_VERIFICATION', 1, 'Effective-dated KRA eTIMS tax type code; verify before OSCU submission', 'system_seed', b.created_at, b.created_at FROM businesses b;

INSERT OR IGNORE INTO pharmacy_policy_rules (id, business_id, branch_id, rule_key, value_int, text_value, effective_from, verification_status, active, notes, updated_by, created_at, updated_at)
SELECT 'phmpol_' || b.id || '_expdays', b.id, 'main', 'PHARMACY_NEAR_EXPIRY_ALERT_DAYS', 60, NULL, '2025-01-01', 'NEEDS_VERIFICATION', 1, 'Lead days before expiry to flag near-expiry medicine batches', 'system_seed', b.created_at, b.created_at FROM businesses b;

INSERT OR IGNORE INTO pharmacy_policy_rules (id, business_id, branch_id, rule_key, value_int, text_value, effective_from, verification_status, active, notes, updated_by, created_at, updated_at)
SELECT 'phmpol_' || b.id || '_ccmin', b.id, 'main', 'PHARMACY_COLD_CHAIN_MIN_TEMP_C_X10', 20, NULL, '2025-01-01', 'NEEDS_VERIFICATION', 1, 'Minimum cold-chain temperature x10 (20 = 2.0C); verify refrigerator SOP threshold', 'system_seed', b.created_at, b.created_at FROM businesses b;

INSERT OR IGNORE INTO pharmacy_policy_rules (id, business_id, branch_id, rule_key, value_int, text_value, effective_from, verification_status, active, notes, updated_by, created_at, updated_at)
SELECT 'phmpol_' || b.id || '_ccmax', b.id, 'main', 'PHARMACY_COLD_CHAIN_MAX_TEMP_C_X10', 80, NULL, '2025-01-01', 'NEEDS_VERIFICATION', 1, 'Maximum cold-chain temperature x10 (80 = 8.0C); verify refrigerator SOP threshold', 'system_seed', b.created_at, b.created_at FROM businesses b;

INSERT OR IGNORE INTO pharmacy_policy_rules (id, business_id, branch_id, rule_key, value_int, text_value, effective_from, verification_status, active, notes, updated_by, created_at, updated_at)
SELECT 'phmpol_' || b.id || '_licdays', b.id, 'main', 'PHARMACY_LICENCE_EXPIRY_ALERT_DAYS', 30, NULL, '2025-01-01', 'NEEDS_VERIFICATION', 1, 'Days before premises licence or practitioner credential expiry to raise alert', 'system_seed', b.created_at, b.created_at FROM businesses b;

INSERT OR IGNORE INTO pharmacy_policy_rules (id, business_id, branch_id, rule_key, value_int, text_value, effective_from, verification_status, active, notes, updated_by, created_at, updated_at)
SELECT 'phmpol_' || b.id || '_rxphm', b.id, 'main', 'PHARMACY_REQUIRE_PHARMACIST_FOR_RX', 1, NULL, '2025-01-01', 'NEEDS_VERIFICATION', 1, 'Require credentialed pharmacist/pharm_tech or manager/owner role to dispense RX_ONLY medicines', 'system_seed', b.created_at, b.created_at FROM businesses b;

INSERT OR IGNORE INTO pharmacy_policy_rules (id, business_id, branch_id, rule_key, value_int, text_value, effective_from, verification_status, active, notes, updated_by, created_at, updated_at)
SELECT 'phmpol_' || b.id || '_ctrlphm', b.id, 'main', 'PHARMACY_REQUIRE_PHARMACIST_FOR_CONTROLLED', 1, NULL, '2025-01-01', 'NEEDS_VERIFICATION', 1, 'Require credentialed pharmacist or owner/manager sign-off for CONTROLLED medicines', 'system_seed', b.created_at, b.created_at FROM businesses b;

INSERT OR IGNORE INTO pharmacy_policy_rules (id, business_id, branch_id, rule_key, value_int, text_value, effective_from, verification_status, active, notes, updated_by, created_at, updated_at)
SELECT 'phmpol_' || b.id || '_cashotc', b.id, 'main', 'PHARMACY_ALLOW_CASHIER_OTC_ONLY', 1, NULL, '2025-01-01', 'NEEDS_VERIFICATION', 1, 'Restrict cashier role to OTC items only when enabled', 'system_seed', b.created_at, b.created_at FROM businesses b;

INSERT OR IGNORE INTO pharmacy_policy_rules (id, business_id, branch_id, rule_key, value_int, text_value, effective_from, verification_status, active, notes, updated_by, created_at, updated_at)
SELECT 'phmpol_' || b.id || '_reqrx', b.id, 'main', 'PHARMACY_REQUIRE_PRESCRIPTION_FOR_RX', 1, NULL, '2025-01-01', 'NEEDS_VERIFICATION', 1, 'Require prescription record reference when dispensing RX_ONLY or CONTROLLED medicines', 'system_seed', b.created_at, b.created_at FROM businesses b;

INSERT OR IGNORE INTO pharmacy_policy_rules (id, business_id, branch_id, rule_key, value_int, text_value, effective_from, verification_status, active, notes, updated_by, created_at, updated_at)
SELECT 'phmpol_' || b.id || '_fefo', b.id, 'main', 'PHARMACY_ENFORCE_FEFO_AT_CHECKOUT', 1, NULL, '2025-01-01', 'NEEDS_VERIFICATION', 1, 'Enforce First-Expired First-Out batch allocation at dispensary checkout', 'system_seed', b.created_at, b.created_at FROM businesses b;

-- 3. Medicine Master (generic & brand names, strength, dosage form, pack size; EMPTY registration fields)
CREATE TABLE IF NOT EXISTS pharmacy_medicines (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  medicine_code TEXT NOT NULL,
  generic_name TEXT NOT NULL,
  brand_name TEXT NOT NULL,
  strength TEXT NOT NULL DEFAULT '',
  dosage_form TEXT NOT NULL DEFAULT 'TABLET' CHECK (
    dosage_form IN (
      'TABLET',
      'CAPSULE',
      'SYRUP_SUSPENSION',
      'INJECTION',
      'CREAM_OINTMENT',
      'DROPS',
      'INHALER',
      'SUPPOSITORY',
      'POWDER_SACHET',
      'MEDICAL_DEVICE',
      'SUPPLEMENT',
      'OTHER'
    )
  ),
  pack_size_label TEXT NOT NULL DEFAULT '1x10',
  base_unit_name TEXT NOT NULL DEFAULT 'tablet',
  units_per_pack INTEGER NOT NULL DEFAULT 1 CHECK (units_per_pack > 0),
  therapeutic_class TEXT NOT NULL DEFAULT '',
  dispense_schedule TEXT NOT NULL DEFAULT 'OTC' CHECK (
    dispense_schedule IN ('OTC', 'PHARMACY_ONLY', 'RX_ONLY', 'CONTROLLED')
  ),
  cold_chain_required INTEGER NOT NULL DEFAULT 0 CHECK (cold_chain_required IN (0, 1)),
  storage_condition TEXT NOT NULL DEFAULT 'AMBIENT_15_25C' CHECK (
    storage_condition IN (
      'AMBIENT_15_25C',
      'COOL_8_15C',
      'COLD_CHAIN_2_8C',
      'FROZEN_BELOW_0C',
      'CONTROLLED_SAFE'
    )
  ),
  storage_instructions TEXT,
  -- User-supplied regulatory registration fields (empty until supplied; never invented)
  registration_body TEXT NOT NULL DEFAULT '',
  registration_no TEXT NOT NULL DEFAULT '',
  verification_status TEXT NOT NULL DEFAULT 'NEEDS_VERIFICATION'
    CHECK (verification_status IN ('VERIFIED', 'NEEDS_VERIFICATION')),
  -- Pricing & tax (integer minor units)
  default_cost_minor INTEGER NOT NULL DEFAULT 0 CHECK (default_cost_minor >= 0),
  default_price_minor INTEGER NOT NULL DEFAULT 0 CHECK (default_price_minor >= 0),
  apply_vat INTEGER NOT NULL DEFAULT 0 CHECK (apply_vat IN (0, 1)),
  reorder_level_qty INTEGER NOT NULL DEFAULT 10 CHECK (reorder_level_qty >= 0),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  idempotency_key TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, medicine_code),
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_pharmacy_medicines_biz
  ON pharmacy_medicines (business_id, dispense_schedule, active, generic_name ASC);

-- 4. Batch, Lot & Expiry Inventory (FEFO, Quarantine & Recall Lock)
CREATE TABLE IF NOT EXISTS pharmacy_batches (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  medicine_id TEXT NOT NULL,
  batch_no TEXT NOT NULL,
  lot_no TEXT NOT NULL DEFAULT '',
  supplier_name TEXT,
  received_date TEXT NOT NULL,
  manufacture_date TEXT,
  expiry_date TEXT NOT NULL,
  storage_condition TEXT NOT NULL DEFAULT 'AMBIENT_15_25C' CHECK (
    storage_condition IN (
      'AMBIENT_15_25C',
      'COOL_8_15C',
      'COLD_CHAIN_2_8C',
      'FROZEN_BELOW_0C',
      'CONTROLLED_SAFE'
    )
  ),
  storage_unit_name TEXT NOT NULL DEFAULT 'Main Dispensary Shelf',
  initial_qty INTEGER NOT NULL DEFAULT 0 CHECK (initial_qty >= 0),
  remaining_qty INTEGER NOT NULL DEFAULT 0 CHECK (remaining_qty >= 0),
  unit_cost_minor INTEGER NOT NULL DEFAULT 0 CHECK (unit_cost_minor >= 0),
  unit_price_minor INTEGER NOT NULL DEFAULT 0 CHECK (unit_price_minor >= 0),
  total_cost_minor INTEGER NOT NULL DEFAULT 0 CHECK (total_cost_minor >= 0),
  payment_method TEXT NOT NULL DEFAULT 'mpesa' CHECK (payment_method IN ('cash', 'mpesa', 'bank', 'credit')),
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (
    status IN ('ACTIVE', 'NEAR_EXPIRY', 'EXPIRED', 'QUARANTINED', 'RECALLED', 'EXHAUSTED')
  ),
  recall_id TEXT,
  intake_journal_id TEXT,
  notes TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, medicine_id, batch_no, lot_no),
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_pharmacy_batches_fefo
  ON pharmacy_batches (business_id, medicine_id, status, expiry_date ASC, received_date ASC);

-- 5. Patient / Customer Records with Allergy Notes
CREATE TABLE IF NOT EXISTS pharmacy_patients (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  patient_no TEXT NOT NULL,
  full_name TEXT NOT NULL,
  phone TEXT,
  national_id_or_ref TEXT,
  date_of_birth TEXT,
  allergy_notes TEXT NOT NULL DEFAULT '',
  allergens_csv TEXT NOT NULL DEFAULT '',
  chronic_conditions TEXT NOT NULL DEFAULT '',
  notes TEXT,
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'INACTIVE')),
  idempotency_key TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, patient_no),
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_pharmacy_patients_biz
  ON pharmacy_patients (business_id, status, full_name ASC);

-- 6. Practitioner Credentials & Premises Licences (EMPTY defaults; never invented)
CREATE TABLE IF NOT EXISTS pharmacy_practitioners (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  staff_id TEXT NOT NULL,
  staff_name TEXT NOT NULL,
  role_code TEXT NOT NULL DEFAULT 'pharmacist' CHECK (
    role_code IN ('pharmacist', 'pharm_tech', 'cashier', 'manager', 'owner')
  ),
  credential_body TEXT NOT NULL DEFAULT '',
  licence_no TEXT NOT NULL DEFAULT '',
  issue_date TEXT,
  expiry_date TEXT,
  verification_status TEXT NOT NULL DEFAULT 'NEEDS_VERIFICATION'
    CHECK (verification_status IN ('VERIFIED', 'NEEDS_VERIFICATION')),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  notes TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, staff_id),
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_pharmacy_practitioners_biz
  ON pharmacy_practitioners (business_id, active, expiry_date ASC);

CREATE TABLE IF NOT EXISTS pharmacy_licences (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  licence_type TEXT NOT NULL DEFAULT 'PREMISES_REGISTRATION',
  authority_name TEXT NOT NULL DEFAULT '',
  licence_no TEXT NOT NULL DEFAULT '',
  holder_name TEXT NOT NULL DEFAULT '',
  issue_date TEXT,
  expiry_date TEXT,
  document_id TEXT,
  r2_key TEXT,
  verification_status TEXT NOT NULL DEFAULT 'NEEDS_VERIFICATION'
    CHECK (verification_status IN ('VERIFIED', 'NEEDS_VERIFICATION')),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  notes TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_pharmacy_licences_biz
  ON pharmacy_licences (business_id, branch_id, active, expiry_date ASC);

-- 7. Prescription Capture with R2 Attachments & Refill Tracking
CREATE TABLE IF NOT EXISTS pharmacy_prescriptions (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  rx_no TEXT NOT NULL,
  patient_id TEXT NOT NULL,
  patient_name TEXT NOT NULL,
  prescriber_name TEXT NOT NULL,
  prescriber_reg_no TEXT NOT NULL DEFAULT '',
  prescriber_facility TEXT NOT NULL DEFAULT '',
  rx_date TEXT NOT NULL,
  expiry_date TEXT,
  max_refills INTEGER NOT NULL DEFAULT 0 CHECK (max_refills >= 0),
  refills_used INTEGER NOT NULL DEFAULT 0 CHECK (refills_used >= 0),
  next_refill_date TEXT,
  attachment_doc_id TEXT,
  attachment_r2_key TEXT,
  attachment_filename TEXT,
  attachment_mime_type TEXT,
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (
    status IN ('ACTIVE', 'PARTIAL', 'COMPLETED', 'EXPIRED', 'CANCELLED')
  ),
  notes TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, rx_no),
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_pharmacy_prescriptions_patient
  ON pharmacy_prescriptions (business_id, patient_id, rx_date DESC);

CREATE TABLE IF NOT EXISTS pharmacy_prescription_items (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  prescription_id TEXT NOT NULL,
  medicine_id TEXT NOT NULL,
  prescribed_qty INTEGER NOT NULL CHECK (prescribed_qty > 0),
  dispensed_qty INTEGER NOT NULL DEFAULT 0 CHECK (dispensed_qty >= 0),
  dosage_instructions TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_pharmacy_rx_items_rx
  ON pharmacy_prescription_items (business_id, prescription_id);

-- 8. Dispensing Records by Named Staff & FEFO Batch Lines
CREATE TABLE IF NOT EXISTS pharmacy_dispense_records (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  dispense_no TEXT NOT NULL,
  dispense_date TEXT NOT NULL,
  patient_id TEXT,
  patient_name TEXT NOT NULL,
  patient_phone TEXT,
  prescription_id TEXT,
  prescription_no TEXT,
  is_refill INTEGER NOT NULL DEFAULT 0 CHECK (is_refill IN (0, 1)),
  refill_number INTEGER NOT NULL DEFAULT 0 CHECK (refill_number >= 0),
  dispensed_by_staff_id TEXT NOT NULL,
  dispensed_by_staff_name TEXT NOT NULL,
  dispensed_by_role TEXT NOT NULL,
  pharmacist_confirmed INTEGER NOT NULL DEFAULT 0 CHECK (pharmacist_confirmed IN (0, 1)),
  pharmacist_confirm_staff_id TEXT,
  pharmacist_confirm_by TEXT,
  pharmacist_confirm_note TEXT,
  warnings_snapshot_json TEXT NOT NULL DEFAULT '[]',
  payment_method TEXT NOT NULL CHECK (payment_method IN ('cash', 'mpesa', 'bank', 'credit')),
  subtotal_minor INTEGER NOT NULL DEFAULT 0 CHECK (subtotal_minor >= 0),
  tax_minor INTEGER NOT NULL DEFAULT 0 CHECK (tax_minor >= 0),
  total_minor INTEGER NOT NULL DEFAULT 0 CHECK (total_minor >= 0),
  cogs_minor INTEGER NOT NULL DEFAULT 0 CHECK (cogs_minor >= 0),
  journal_id TEXT,
  notes TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (business_id, dispense_no),
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_pharmacy_dispense_date
  ON pharmacy_dispense_records (business_id, dispense_date DESC, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_pharmacy_dispense_patient
  ON pharmacy_dispense_records (business_id, patient_id, dispense_date DESC);

CREATE TABLE IF NOT EXISTS pharmacy_dispense_lines (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  dispense_id TEXT NOT NULL,
  medicine_id TEXT NOT NULL,
  generic_name TEXT NOT NULL,
  brand_name TEXT NOT NULL,
  batch_id TEXT NOT NULL,
  batch_no TEXT NOT NULL,
  lot_no TEXT NOT NULL DEFAULT '',
  expiry_date TEXT NOT NULL,
  qty INTEGER NOT NULL CHECK (qty > 0),
  unit_price_minor INTEGER NOT NULL DEFAULT 0 CHECK (unit_price_minor >= 0),
  unit_cost_minor INTEGER NOT NULL DEFAULT 0 CHECK (unit_cost_minor >= 0),
  line_subtotal_minor INTEGER NOT NULL DEFAULT 0 CHECK (line_subtotal_minor >= 0),
  line_tax_minor INTEGER NOT NULL DEFAULT 0 CHECK (line_tax_minor >= 0),
  line_total_minor INTEGER NOT NULL DEFAULT 0 CHECK (line_total_minor >= 0),
  cogs_minor INTEGER NOT NULL DEFAULT 0 CHECK (cogs_minor >= 0),
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_pharmacy_dispense_lines_batch
  ON pharmacy_dispense_lines (business_id, batch_id, dispense_id);

-- 9. Controlled Medicine Register (Append-only ledger)
CREATE TABLE IF NOT EXISTS pharmacy_controlled_register (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  entry_no TEXT NOT NULL,
  entry_date TEXT NOT NULL,
  medicine_id TEXT NOT NULL,
  batch_id TEXT NOT NULL,
  batch_no TEXT NOT NULL,
  transaction_type TEXT NOT NULL CHECK (
    transaction_type IN ('RECEIPT', 'DISPENSE', 'RETURN', 'WRITEOFF')
  ),
  qty_delta INTEGER NOT NULL,
  balance_after INTEGER NOT NULL CHECK (balance_after >= 0),
  patient_id TEXT,
  patient_name TEXT,
  prescriber_name TEXT,
  prescription_no TEXT,
  dispensed_by_staff_id TEXT NOT NULL,
  dispensed_by_staff_name TEXT NOT NULL,
  verified_by_pharmacist TEXT,
  ref_id TEXT,
  notes TEXT,
  idempotency_key TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (business_id, entry_no),
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_pharmacy_controlled_med
  ON pharmacy_controlled_register (business_id, medicine_id, created_at DESC);

-- 10. Drug Interaction Table (SHIPPED COMPLETELY EMPTY; populated only via CSV import)
CREATE TABLE IF NOT EXISTS pharmacy_drug_interactions (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  molecule_a TEXT NOT NULL,
  molecule_b TEXT NOT NULL,
  severity TEXT NOT NULL DEFAULT 'MODERATE' CHECK (
    severity IN ('CONTRAINDICATED', 'MAJOR', 'MODERATE', 'MINOR')
  ),
  clinical_summary TEXT NOT NULL,
  management_note TEXT NOT NULL DEFAULT '',
  source_reference TEXT NOT NULL DEFAULT '',
  import_batch_id TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, molecule_a, molecule_b),
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_pharmacy_interactions_lookup
  ON pharmacy_drug_interactions (business_id, molecule_a, molecule_b);

-- 11. Cold-Chain & Storage Temperature Logs
CREATE TABLE IF NOT EXISTS pharmacy_cold_chain_logs (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  storage_unit_name TEXT NOT NULL,
  recorded_at TEXT NOT NULL,
  temperature_c_x10 INTEGER NOT NULL,
  min_threshold_c_x10 INTEGER NOT NULL,
  max_threshold_c_x10 INTEGER NOT NULL,
  out_of_range INTEGER NOT NULL DEFAULT 0 CHECK (out_of_range IN (0, 1)),
  alert_acknowledged INTEGER NOT NULL DEFAULT 0 CHECK (alert_acknowledged IN (0, 1)),
  acknowledged_by TEXT,
  acknowledged_at TEXT,
  corrective_action TEXT,
  affected_batch_ids_json TEXT NOT NULL DEFAULT '[]',
  recorded_by_staff_id TEXT NOT NULL,
  recorded_by_name TEXT NOT NULL,
  notes TEXT,
  idempotency_key TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_pharmacy_cold_chain_biz
  ON pharmacy_cold_chain_logs (business_id, out_of_range, recorded_at DESC);

-- 12. Batch Recalls, Affected Patient Notifications & Write-offs
CREATE TABLE IF NOT EXISTS pharmacy_recalls (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  recall_no TEXT NOT NULL,
  batch_id TEXT NOT NULL,
  medicine_id TEXT NOT NULL,
  batch_no TEXT NOT NULL,
  recall_date TEXT NOT NULL,
  recall_source TEXT NOT NULL DEFAULT 'SUPPLIER_NOTICE',
  recall_reason TEXT NOT NULL,
  affected_patients_count INTEGER NOT NULL DEFAULT 0,
  affected_qty INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'RESOLVED')),
  notes TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, recall_no),
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_pharmacy_recalls_biz
  ON pharmacy_recalls (business_id, status, recall_date DESC);

CREATE TABLE IF NOT EXISTS pharmacy_recall_notifications (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  recall_id TEXT NOT NULL,
  dispense_id TEXT NOT NULL,
  dispense_line_id TEXT NOT NULL,
  patient_id TEXT,
  patient_name TEXT NOT NULL,
  patient_phone TEXT,
  qty_dispensed INTEGER NOT NULL DEFAULT 0,
  returned_qty INTEGER NOT NULL DEFAULT 0,
  refund_minor INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (
    status IN ('PENDING', 'CONTACTED', 'RETURNED_REPLACED', 'UNREACHABLE')
  ),
  return_journal_id TEXT,
  notes TEXT,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_pharmacy_recall_notif_lookup
  ON pharmacy_recall_notifications (business_id, recall_id, status);

CREATE TABLE IF NOT EXISTS pharmacy_batch_writeoffs (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  writeoff_no TEXT NOT NULL,
  batch_id TEXT NOT NULL,
  medicine_id TEXT NOT NULL,
  writeoff_date TEXT NOT NULL,
  qty INTEGER NOT NULL CHECK (qty > 0),
  unit_cost_minor INTEGER NOT NULL DEFAULT 0,
  loss_value_minor INTEGER NOT NULL DEFAULT 0,
  reason_code TEXT NOT NULL CHECK (
    reason_code IN ('EXPIRED', 'DAMAGED', 'RECALLED_DISPOSAL', 'COLD_CHAIN_FAILURE')
  ),
  journal_id TEXT,
  notes TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (business_id, writeoff_no),
  UNIQUE (business_id, idempotency_key)
);
