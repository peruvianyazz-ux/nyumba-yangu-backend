-- 0036_tax_registry_returns_reconciliation.sql
-- Effective-dated Tax Rules Registry (jurisdictions, tax_categories, tax_rates,
-- product_tax_classification, exemptions), immutable transaction_tax_records with pinned rule_version,
-- VAT return preparation, Ledger vs eTIMS reconciliation runs, and tax COA accounts.
-- All seeded regulatory/statutory rate rows are placeholder 0 bps and marked NEEDS_VERIFICATION.

-- 1. Seed Tax COA Accounts (integer minor-unit compatible)
INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, subtype, vertical_tag, is_system, active, is_postable, created_at
)
SELECT b.id, '1355', 'Input VAT & WHVAT Credit Receivable', 'ASSET', 'DEBIT', 'tax_asset', 'core', 1, 1, 1, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, subtype, vertical_tag, is_system, active, is_postable, created_at
)
SELECT b.id, '2110', 'Net VAT Settlement Payable', 'LIABILITY', 'CREDIT', 'tax_liability', 'core', 1, 1, 1, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, subtype, vertical_tag, is_system, active, is_postable, created_at
)
SELECT b.id, '2120', 'Withholding Tax (WHT) Payable', 'LIABILITY', 'CREDIT', 'tax_liability', 'core', 1, 1, 1, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, subtype, vertical_tag, is_system, active, is_postable, created_at
)
SELECT b.id, '2125', 'Withholding VAT (WHVAT) Payable', 'LIABILITY', 'CREDIT', 'tax_liability', 'core', 1, 1, 1, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, subtype, vertical_tag, is_system, active, is_postable, created_at
)
SELECT b.id, '2130', 'Excise Duty & Turnover Tax Payable', 'LIABILITY', 'CREDIT', 'tax_liability', 'core', 1, 1, 1, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, subtype, vertical_tag, is_system, active, is_postable, created_at
)
SELECT b.id, '2140', 'Corporation Tax Provision Payable', 'LIABILITY', 'CREDIT', 'tax_liability', 'core', 1, 1, 1, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, subtype, vertical_tag, is_system, active, is_postable, created_at
)
SELECT b.id, '5295', 'Turnover & Income Tax Expense', 'EXPENSE', 'DEBIT', 'income_tax', 'core', 1, 1, 1, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, subtype, vertical_tag, is_system, active, is_postable, created_at
)
SELECT b.id, '5296', 'Excise Duty & Non-Recoverable Tax Expense', 'EXPENSE', 'DEBIT', 'tax_expense', 'core', 1, 1, 1, b.created_at
FROM businesses b;

-- 2. Effective-Dated Tax Jurisdictions
CREATE TABLE IF NOT EXISTS jurisdictions (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  country_code TEXT NOT NULL DEFAULT 'KE',
  currency TEXT NOT NULL DEFAULT 'KES',
  effective_from TEXT NOT NULL,
  effective_to TEXT,
  verification_status TEXT NOT NULL DEFAULT 'NEEDS_VERIFICATION'
    CHECK (verification_status IN ('VERIFIED', 'NEEDS_VERIFICATION')),
  active INTEGER NOT NULL DEFAULT 1,
  note TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, code, effective_from)
);

CREATE INDEX IF NOT EXISTS idx_jurisdictions_biz
  ON jurisdictions (business_id, active, effective_from DESC);

-- 3. Tax Categories (VAT supply types, WHT, WHVAT, TOT, Excise, Corp Tax)
CREATE TABLE IF NOT EXISTS tax_categories (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  jurisdiction_id TEXT NOT NULL,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  tax_family TEXT NOT NULL
    CHECK (tax_family IN ('VAT', 'WHT', 'WHVAT', 'TOT', 'EXCISE', 'CORP_TAX')),
  supply_type TEXT NOT NULL DEFAULT 'STANDARD'
    CHECK (supply_type IN ('STANDARD', 'ZERO_RATED', 'EXEMPT', 'NON_VAT')),
  kra_tax_ty_cd TEXT NOT NULL DEFAULT 'B'
    CHECK (kra_tax_ty_cd IN ('A', 'B', 'C', 'D', 'E')),
  is_input_claimable INTEGER NOT NULL DEFAULT 1,
  verification_status TEXT NOT NULL DEFAULT 'NEEDS_VERIFICATION'
    CHECK (verification_status IN ('VERIFIED', 'NEEDS_VERIFICATION')),
  active INTEGER NOT NULL DEFAULT 1,
  note TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, code)
);

CREATE INDEX IF NOT EXISTS idx_tax_categories_biz
  ON tax_categories (business_id, tax_family, active);

-- 4. Effective-Dated Tax Rates (versioned; historical transactions pin rule_version)
CREATE TABLE IF NOT EXISTS tax_rates (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  jurisdiction_id TEXT NOT NULL,
  tax_category_id TEXT NOT NULL,
  rule_version TEXT NOT NULL,
  rate_bps INTEGER NOT NULL DEFAULT 0 CHECK (rate_bps >= 0),
  specific_minor_per_unit INTEGER NOT NULL DEFAULT 0 CHECK (specific_minor_per_unit >= 0),
  calculation_method TEXT NOT NULL DEFAULT 'PERCENTAGE'
    CHECK (calculation_method IN ('PERCENTAGE', 'SPECIFIC_PER_UNIT', 'COMPOUND')),
  compound_on_excise INTEGER NOT NULL DEFAULT 0,
  effective_from TEXT NOT NULL,
  effective_to TEXT,
  verification_status TEXT NOT NULL DEFAULT 'NEEDS_VERIFICATION'
    CHECK (verification_status IN ('VERIFIED', 'NEEDS_VERIFICATION')),
  active INTEGER NOT NULL DEFAULT 1,
  note TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, tax_category_id, rule_version)
);

CREATE INDEX IF NOT EXISTS idx_tax_rates_lookup
  ON tax_rates (business_id, jurisdiction_id, tax_category_id, active, effective_from DESC);

-- 5. Per-Product Tax Classification (strictly keyed by sku_id, never category alone)
CREATE TABLE IF NOT EXISTS product_tax_classification (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  sku_id TEXT NOT NULL,
  product_code TEXT,
  product_name TEXT,
  jurisdiction_id TEXT NOT NULL,
  tax_category_id TEXT NOT NULL,
  excise_category_id TEXT,
  wht_category_id TEXT,
  hs_code TEXT,
  item_cls_cd TEXT,
  tax_inclusive INTEGER NOT NULL DEFAULT 1,
  effective_from TEXT NOT NULL,
  effective_to TEXT,
  verification_status TEXT NOT NULL DEFAULT 'NEEDS_VERIFICATION'
    CHECK (verification_status IN ('VERIFIED', 'NEEDS_VERIFICATION')),
  active INTEGER NOT NULL DEFAULT 1,
  note TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, branch_id, sku_id, jurisdiction_id, effective_from)
);

CREATE INDEX IF NOT EXISTS idx_product_tax_cls_lookup
  ON product_tax_classification (business_id, sku_id, branch_id, active, effective_from DESC);

-- 6. Effective-Dated Tax Exemptions (Customer, Product, Certificate, or Transaction)
CREATE TABLE IF NOT EXISTS exemptions (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  jurisdiction_id TEXT NOT NULL,
  exemption_type TEXT NOT NULL
    CHECK (exemption_type IN ('CUSTOMER', 'PRODUCT', 'CERTIFICATE', 'TRANSACTION')),
  subject_id TEXT NOT NULL,
  tax_category_id TEXT,
  certificate_ref TEXT,
  exemption_rate_bps INTEGER NOT NULL DEFAULT 0 CHECK (exemption_rate_bps >= 0),
  effective_from TEXT NOT NULL,
  effective_to TEXT,
  verification_status TEXT NOT NULL DEFAULT 'NEEDS_VERIFICATION'
    CHECK (verification_status IN ('VERIFIED', 'NEEDS_VERIFICATION')),
  active INTEGER NOT NULL DEFAULT 1,
  note TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_exemptions_lookup
  ON exemptions (business_id, exemption_type, subject_id, active, effective_from DESC);

-- 7. Immutable Transaction Tax Records (preserves pinned rule_version for historical transactions)
CREATE TABLE IF NOT EXISTS transaction_tax_records (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  tx_date TEXT NOT NULL,
  period_ym TEXT NOT NULL,
  direction TEXT NOT NULL CHECK (direction IN ('OUTPUT', 'INPUT')),
  doc_type TEXT NOT NULL
    CHECK (doc_type IN ('POS_SALE', 'INVOICE', 'BILL', 'CREDIT_NOTE', 'DEBIT_NOTE', 'RESTOCK', 'WHT_WITHHOLDING', 'TAX_ADJUSTMENT')),
  source_type TEXT NOT NULL,
  source_id TEXT NOT NULL,
  line_id TEXT,
  sku_id TEXT,
  counterparty_id TEXT,
  counterparty_pin TEXT,
  etims_invc_no TEXT,
  jurisdiction_id TEXT NOT NULL,
  tax_category_id TEXT NOT NULL,
  tax_rate_id TEXT,
  classification_id TEXT,
  exemption_id TEXT,
  rule_version TEXT NOT NULL,
  supply_type TEXT NOT NULL CHECK (supply_type IN ('STANDARD', 'ZERO_RATED', 'EXEMPT', 'NON_VAT')),
  tax_inclusive INTEGER NOT NULL DEFAULT 1,
  rate_bps INTEGER NOT NULL DEFAULT 0,
  excise_rate_bps INTEGER NOT NULL DEFAULT 0,
  taxable_minor INTEGER NOT NULL DEFAULT 0,
  tax_minor INTEGER NOT NULL DEFAULT 0,
  claimable_input_vat_minor INTEGER NOT NULL DEFAULT 0,
  non_claimable_input_vat_minor INTEGER NOT NULL DEFAULT 0,
  excise_minor INTEGER NOT NULL DEFAULT 0,
  wht_minor INTEGER NOT NULL DEFAULT 0,
  whvat_minor INTEGER NOT NULL DEFAULT 0,
  total_minor INTEGER NOT NULL DEFAULT 0,
  verification_status TEXT NOT NULL DEFAULT 'NEEDS_VERIFICATION'
    CHECK (verification_status IN ('VERIFIED', 'NEEDS_VERIFICATION')),
  snapshot_json TEXT NOT NULL,
  journal_id TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_tx_tax_records_period
  ON transaction_tax_records (business_id, period_ym, direction, doc_type);

CREATE INDEX IF NOT EXISTS idx_tx_tax_records_source
  ON transaction_tax_records (business_id, source_type, source_id);

-- 8. VAT Return Preparation & Settlement Records
CREATE TABLE IF NOT EXISTS vat_returns (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  jurisdiction_id TEXT NOT NULL,
  period_ym TEXT NOT NULL,
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  standard_output_taxable_minor INTEGER NOT NULL DEFAULT 0,
  standard_output_vat_minor INTEGER NOT NULL DEFAULT 0,
  zero_rated_sales_minor INTEGER NOT NULL DEFAULT 0,
  exempt_sales_minor INTEGER NOT NULL DEFAULT 0,
  non_vat_sales_minor INTEGER NOT NULL DEFAULT 0,
  credit_note_tax_adj_minor INTEGER NOT NULL DEFAULT 0,
  debit_note_tax_adj_minor INTEGER NOT NULL DEFAULT 0,
  input_vat_claimable_minor INTEGER NOT NULL DEFAULT 0,
  input_vat_non_claimable_minor INTEGER NOT NULL DEFAULT 0,
  whvat_credit_minor INTEGER NOT NULL DEFAULT 0,
  excise_total_minor INTEGER NOT NULL DEFAULT 0,
  wht_total_minor INTEGER NOT NULL DEFAULT 0,
  turnover_tax_minor INTEGER NOT NULL DEFAULT 0,
  corp_tax_estimate_minor INTEGER NOT NULL DEFAULT 0,
  net_vat_payable_minor INTEGER NOT NULL DEFAULT 0,
  net_vat_credit_carryforward_minor INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'DRAFT'
    CHECK (status IN ('DRAFT', 'REVIEWED', 'FILED', 'POSTED')),
  journal_id TEXT,
  report_json TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_vat_returns_biz_period
  ON vat_returns (business_id, period_ym DESC, created_at DESC);

-- 9. Tax Reconciliation Runs (Ledger vs eTIMS)
CREATE TABLE IF NOT EXISTS tax_reconciliation_runs (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  period_ym TEXT NOT NULL,
  matched_count INTEGER NOT NULL DEFAULT 0,
  ledger_only_count INTEGER NOT NULL DEFAULT 0,
  etims_only_count INTEGER NOT NULL DEFAULT 0,
  mismatch_count INTEGER NOT NULL DEFAULT 0,
  failed_etims_count INTEGER NOT NULL DEFAULT 0,
  ledger_output_vat_minor INTEGER NOT NULL DEFAULT 0,
  etims_output_vat_minor INTEGER NOT NULL DEFAULT 0,
  variance_minor INTEGER NOT NULL DEFAULT 0,
  report_json TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_tax_recon_runs_biz_period
  ON tax_reconciliation_runs (business_id, period_ym DESC, created_at DESC);

-- 10. Pin rule version on existing POS sales & restocks tables for historical preservation
ALTER TABLE vendor_sales ADD COLUMN tax_rule_version TEXT;
ALTER TABLE vendor_sales ADD COLUMN tax_snapshot_json TEXT;
ALTER TABLE vendor_sale_lines ADD COLUMN tax_rule_version TEXT;
ALTER TABLE vendor_sale_lines ADD COLUMN tax_classification_id TEXT;
ALTER TABLE vendor_restocks ADD COLUMN tax_rule_version TEXT;

-- 11. Seed placeholder Jurisdiction, Categories, and Rates per existing business (ALL marked NEEDS_VERIFICATION, 0 bps)
INSERT OR IGNORE INTO jurisdictions (
  id, business_id, code, name, country_code, currency, effective_from, effective_to, verification_status, active, note, created_at, updated_at
)
SELECT
  'jur_ke_' || b.id, b.id, 'KE-DEFAULT',
  'Kenya National Tax Jurisdiction (Placeholder — Verify)',
  'KE', 'KES', '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Placeholder jurisdiction. Verify applicable statutory tax obligations before filing.',
  b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO tax_categories (
  id, business_id, jurisdiction_id, code, name, tax_family, supply_type, kra_tax_ty_cd, is_input_claimable, verification_status, active, note, created_at, updated_at
)
SELECT
  'tcat_vat_std_' || b.id, b.id, 'jur_ke_' || b.id, 'VAT_STANDARD',
  'Standard VAT Supply (Verify Rate)', 'VAT', 'STANDARD', 'B', 1, 'NEEDS_VERIFICATION', 1,
  'Placeholder category. Verify statutory standard VAT rate and mark VERIFIED.',
  b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO tax_categories (
  id, business_id, jurisdiction_id, code, name, tax_family, supply_type, kra_tax_ty_cd, is_input_claimable, verification_status, active, note, created_at, updated_at
)
SELECT
  'tcat_vat_zero_' || b.id, b.id, 'jur_ke_' || b.id, 'VAT_ZERO',
  'Zero-Rated VAT Supply', 'VAT', 'ZERO_RATED', 'C', 1, 'NEEDS_VERIFICATION', 1,
  'Placeholder category. Verify zero-rated schedule applicability per product.',
  b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO tax_categories (
  id, business_id, jurisdiction_id, code, name, tax_family, supply_type, kra_tax_ty_cd, is_input_claimable, verification_status, active, note, created_at, updated_at
)
SELECT
  'tcat_vat_exempt_' || b.id, b.id, 'jur_ke_' || b.id, 'VAT_EXEMPT',
  'Exempt Supply (Input VAT Non-Claimable)', 'VAT', 'EXEMPT', 'A', 0, 'NEEDS_VERIFICATION', 1,
  'Placeholder category. Verify exempt schedule per product.',
  b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO tax_categories (
  id, business_id, jurisdiction_id, code, name, tax_family, supply_type, kra_tax_ty_cd, is_input_claimable, verification_status, active, note, created_at, updated_at
)
SELECT
  'tcat_vat_non_' || b.id, b.id, 'jur_ke_' || b.id, 'VAT_NON_VAT',
  'Non-VAT Supply (Out of Scope)', 'VAT', 'NON_VAT', 'D', 0, 'NEEDS_VERIFICATION', 1,
  'Placeholder category for non-VAT supplies.',
  b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO tax_categories (
  id, business_id, jurisdiction_id, code, name, tax_family, supply_type, kra_tax_ty_cd, is_input_claimable, verification_status, active, note, created_at, updated_at
)
SELECT
  'tcat_wht_' || b.id, b.id, 'jur_ke_' || b.id, 'WHT_GENERAL',
  'Withholding Tax (WHT — Verify Rate)', 'WHT', 'NON_VAT', 'D', 0, 'NEEDS_VERIFICATION', 1,
  'Placeholder category. Verify WHT rate by service/supply type.',
  b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO tax_categories (
  id, business_id, jurisdiction_id, code, name, tax_family, supply_type, kra_tax_ty_cd, is_input_claimable, verification_status, active, note, created_at, updated_at
)
SELECT
  'tcat_whvat_' || b.id, b.id, 'jur_ke_' || b.id, 'WHVAT_AGENT',
  'Withholding VAT (WHVAT — Verify Rate)', 'WHVAT', 'STANDARD', 'B', 0, 'NEEDS_VERIFICATION', 1,
  'Placeholder category. Verify WHVAT agent withholding rate.',
  b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO tax_categories (
  id, business_id, jurisdiction_id, code, name, tax_family, supply_type, kra_tax_ty_cd, is_input_claimable, verification_status, active, note, created_at, updated_at
)
SELECT
  'tcat_tot_' || b.id, b.id, 'jur_ke_' || b.id, 'TOT_REGIME',
  'Turnover Tax (TOT — Verify Rate)', 'TOT', 'NON_VAT', 'D', 0, 'NEEDS_VERIFICATION', 1,
  'Placeholder category. Verify Turnover Tax rate and threshold.',
  b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO tax_categories (
  id, business_id, jurisdiction_id, code, name, tax_family, supply_type, kra_tax_ty_cd, is_input_claimable, verification_status, active, note, created_at, updated_at
)
SELECT
  'tcat_excise_' || b.id, b.id, 'jur_ke_' || b.id, 'EXCISE_DUTY',
  'Excise Duty (Verify Rate / Specific Tariff)', 'EXCISE', 'STANDARD', 'B', 0, 'NEEDS_VERIFICATION', 1,
  'Placeholder category. Verify Excise Duty Act rate or specific unit tariff.',
  b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO tax_categories (
  id, business_id, jurisdiction_id, code, name, tax_family, supply_type, kra_tax_ty_cd, is_input_claimable, verification_status, active, note, created_at, updated_at
)
SELECT
  'tcat_corptax_' || b.id, b.id, 'jur_ke_' || b.id, 'CORP_TAX_EST',
  'Corporation Tax Estimate (Verify Rate)', 'CORP_TAX', 'NON_VAT', 'D', 0, 'NEEDS_VERIFICATION', 1,
  'Placeholder category. Verify resident/non-resident corporate tax rate.',
  b.created_at, b.created_at
FROM businesses b;

-- Seed placeholder 0 bps effective-dated rate rows marked NEEDS_VERIFICATION
INSERT OR IGNORE INTO tax_rates (
  id, business_id, jurisdiction_id, tax_category_id, rule_version, rate_bps, specific_minor_per_unit,
  calculation_method, compound_on_excise, effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'tr_vat_std_' || b.id, b.id, 'jur_ke_' || b.id, 'tcat_vat_std_' || b.id,
  'placeholder-v1-2025-01-01', 0, 0, 'PERCENTAGE', 0, '2025-01-01', NULL,
  'NEEDS_VERIFICATION', 1, 'Placeholder (0 bps). Verify statutory standard VAT rate and mark VERIFIED.',
  'migration:0036', b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO tax_rates (
  id, business_id, jurisdiction_id, tax_category_id, rule_version, rate_bps, specific_minor_per_unit,
  calculation_method, compound_on_excise, effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'tr_vat_zero_' || b.id, b.id, 'jur_ke_' || b.id, 'tcat_vat_zero_' || b.id,
  'placeholder-v1-2025-01-01', 0, 0, 'PERCENTAGE', 0, '2025-01-01', NULL,
  'NEEDS_VERIFICATION', 1, 'Placeholder (0 bps). Verify zero-rated schedule applicability.',
  'migration:0036', b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO tax_rates (
  id, business_id, jurisdiction_id, tax_category_id, rule_version, rate_bps, specific_minor_per_unit,
  calculation_method, compound_on_excise, effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'tr_vat_exempt_' || b.id, b.id, 'jur_ke_' || b.id, 'tcat_vat_exempt_' || b.id,
  'placeholder-v1-2025-01-01', 0, 0, 'PERCENTAGE', 0, '2025-01-01', NULL,
  'NEEDS_VERIFICATION', 1, 'Placeholder (0 bps). Verify exempt schedule applicability.',
  'migration:0036', b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO tax_rates (
  id, business_id, jurisdiction_id, tax_category_id, rule_version, rate_bps, specific_minor_per_unit,
  calculation_method, compound_on_excise, effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'tr_vat_non_' || b.id, b.id, 'jur_ke_' || b.id, 'tcat_vat_non_' || b.id,
  'placeholder-v1-2025-01-01', 0, 0, 'PERCENTAGE', 0, '2025-01-01', NULL,
  'NEEDS_VERIFICATION', 1, 'Placeholder (0 bps). Non-VAT scope.',
  'migration:0036', b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO tax_rates (
  id, business_id, jurisdiction_id, tax_category_id, rule_version, rate_bps, specific_minor_per_unit,
  calculation_method, compound_on_excise, effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'tr_wht_' || b.id, b.id, 'jur_ke_' || b.id, 'tcat_wht_' || b.id,
  'placeholder-v1-2025-01-01', 0, 0, 'PERCENTAGE', 0, '2025-01-01', NULL,
  'NEEDS_VERIFICATION', 1, 'Placeholder (0 bps). Verify statutory WHT rate before applying.',
  'migration:0036', b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO tax_rates (
  id, business_id, jurisdiction_id, tax_category_id, rule_version, rate_bps, specific_minor_per_unit,
  calculation_method, compound_on_excise, effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'tr_whvat_' || b.id, b.id, 'jur_ke_' || b.id, 'tcat_whvat_' || b.id,
  'placeholder-v1-2025-01-01', 0, 0, 'PERCENTAGE', 0, '2025-01-01', NULL,
  'NEEDS_VERIFICATION', 1, 'Placeholder (0 bps). Verify statutory WHVAT rate before applying.',
  'migration:0036', b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO tax_rates (
  id, business_id, jurisdiction_id, tax_category_id, rule_version, rate_bps, specific_minor_per_unit,
  calculation_method, compound_on_excise, effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'tr_tot_' || b.id, b.id, 'jur_ke_' || b.id, 'tcat_tot_' || b.id,
  'placeholder-v1-2025-01-01', 0, 0, 'PERCENTAGE', 0, '2025-01-01', NULL,
  'NEEDS_VERIFICATION', 1, 'Placeholder (0 bps). Verify statutory Turnover Tax rate before applying.',
  'migration:0036', b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO tax_rates (
  id, business_id, jurisdiction_id, tax_category_id, rule_version, rate_bps, specific_minor_per_unit,
  calculation_method, compound_on_excise, effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'tr_excise_' || b.id, b.id, 'jur_ke_' || b.id, 'tcat_excise_' || b.id,
  'placeholder-v1-2025-01-01', 0, 0, 'PERCENTAGE', 1, '2025-01-01', NULL,
  'NEEDS_VERIFICATION', 1, 'Placeholder (0 bps / 0 minor). Verify statutory Excise Duty rate before applying.',
  'migration:0036', b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO tax_rates (
  id, business_id, jurisdiction_id, tax_category_id, rule_version, rate_bps, specific_minor_per_unit,
  calculation_method, compound_on_excise, effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'tr_corptax_' || b.id, b.id, 'jur_ke_' || b.id, 'tcat_corptax_' || b.id,
  'placeholder-v1-2025-01-01', 0, 0, 'PERCENTAGE', 0, '2025-01-01', NULL,
  'NEEDS_VERIFICATION', 1, 'Placeholder (0 bps). Verify statutory Corporation Tax rate before applying.',
  'migration:0036', b.created_at, b.created_at
FROM businesses b;
