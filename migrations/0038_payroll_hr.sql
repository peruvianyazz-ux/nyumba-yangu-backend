-- 0038_payroll_hr.sql
-- Employee records, contracts, pay-change maker-checker approvals, leave types/balances/requests,
-- attendance (manual and synced from POS register_shifts), effective-dated statutory tables
-- (PAYE bands & reliefs, NSSF, SHIF, Housing Levy, NITA), custom deductions, loans & advances,
-- payroll runs, payslips, and payroll budgets.
-- Ledger money is stored as integer minor units (*_minor); leave/days use integer milli-units (*_milli).
-- All seeded statutory/regulatory rate rows are placeholder 0 bps / 0 minor and marked NEEDS_VERIFICATION.

-- 1. Payroll & Statutory Chart of Accounts additions (integer minor-unit compatible)
INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, normal_balance,
  parent_code, level, subtype, vertical_tag, tags, is_system, active, is_postable, created_at, updated_at
)
SELECT
  b.id, '1140', 'Staff Loans & Salary Advances Receivable', 'ASSET', 'DEBIT', 'DEBIT',
  '1105', 3, 'staff_receivable', 'core', '["core","payroll","loans"]', 1, 1, 1, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, normal_balance,
  parent_code, level, subtype, vertical_tag, tags, is_system, active, is_postable, created_at, updated_at
)
SELECT
  b.id, '2210', 'PAYE Tax Payable (KRA)', 'LIABILITY', 'CREDIT', 'CREDIT',
  '2095', 3, 'payroll_statutory', 'core', '["core","payroll","paye"]', 1, 1, 1, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, normal_balance,
  parent_code, level, subtype, vertical_tag, tags, is_system, active, is_postable, created_at, updated_at
)
SELECT
  b.id, '2220', 'NSSF Contributions Payable', 'LIABILITY', 'CREDIT', 'CREDIT',
  '2095', 3, 'payroll_statutory', 'core', '["core","payroll","nssf"]', 1, 1, 1, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, normal_balance,
  parent_code, level, subtype, vertical_tag, tags, is_system, active, is_postable, created_at, updated_at
)
SELECT
  b.id, '2230', 'SHIF Contributions Payable', 'LIABILITY', 'CREDIT', 'CREDIT',
  '2095', 3, 'payroll_statutory', 'core', '["core","payroll","shif"]', 1, 1, 1, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, normal_balance,
  parent_code, level, subtype, vertical_tag, tags, is_system, active, is_postable, created_at, updated_at
)
SELECT
  b.id, '2240', 'Affordable Housing Levy Payable', 'LIABILITY', 'CREDIT', 'CREDIT',
  '2095', 3, 'payroll_statutory', 'core', '["core","payroll","housing_levy"]', 1, 1, 1, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, normal_balance,
  parent_code, level, subtype, vertical_tag, tags, is_system, active, is_postable, created_at, updated_at
)
SELECT
  b.id, '2245', 'NITA Training Levy Payable', 'LIABILITY', 'CREDIT', 'CREDIT',
  '2095', 3, 'payroll_statutory', 'core', '["core","payroll","nita"]', 1, 1, 1, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, normal_balance,
  parent_code, level, subtype, vertical_tag, tags, is_system, active, is_postable, created_at, updated_at
)
SELECT
  b.id, '2248', 'Other Payroll Deductions Payable (SACCO / HELB / Welfare)', 'LIABILITY', 'CREDIT', 'CREDIT',
  '2095', 3, 'payroll_deduction', 'core', '["core","payroll","deductions"]', 1, 1, 1, b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, normal_balance,
  parent_code, level, subtype, vertical_tag, tags, is_system, active, is_postable, created_at, updated_at
)
SELECT
  b.id, '5212', 'Employer Statutory Contributions Expense', 'EXPENSE', 'DEBIT', 'DEBIT',
  '5205', 3, 'payroll_statutory_cost', 'core', '["core","payroll","employer_cost"]', 1, 1, 1, b.created_at, b.created_at
FROM businesses b;

-- 2. Employee Records (registration numbers nullable; marked NEEDS_VERIFICATION until verified)
CREATE TABLE IF NOT EXISTS hr_employees (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  staff_id TEXT,
  user_uid TEXT,
  employee_code TEXT NOT NULL,
  full_name TEXT NOT NULL,
  national_id TEXT,
  kra_pin TEXT,
  nssf_no TEXT,
  shif_no TEXT,
  phone TEXT,
  email TEXT,
  department TEXT NOT NULL DEFAULT 'Operations',
  job_title TEXT NOT NULL DEFAULT 'Staff',
  employment_type TEXT NOT NULL DEFAULT 'PERMANENT'
    CHECK (employment_type IN ('PERMANENT', 'CONTRACT', 'CASUAL', 'INTERN')),
  payment_method TEXT NOT NULL DEFAULT 'MPESA'
    CHECK (payment_method IN ('BANK', 'MPESA', 'CASH')),
  bank_name TEXT,
  bank_account_no TEXT,
  mpesa_phone TEXT,
  hire_date TEXT NOT NULL,
  termination_date TEXT,
  status TEXT NOT NULL DEFAULT 'ACTIVE'
    CHECK (status IN ('ACTIVE', 'SUSPENDED', 'TERMINATED')),
  verification_status TEXT NOT NULL DEFAULT 'NEEDS_VERIFICATION'
    CHECK (verification_status IN ('VERIFIED', 'NEEDS_VERIFICATION')),
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, employee_code)
);

CREATE INDEX IF NOT EXISTS idx_hr_employees_biz_status
  ON hr_employees (business_id, status, branch_id, full_name ASC);

CREATE INDEX IF NOT EXISTS idx_hr_employees_staff_link
  ON hr_employees (business_id, staff_id);

-- 3. Employment Contracts
CREATE TABLE IF NOT EXISTS hr_contracts (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  employee_id TEXT NOT NULL,
  contract_no TEXT NOT NULL,
  contract_type TEXT NOT NULL DEFAULT 'PERMANENT'
    CHECK (contract_type IN ('PERMANENT', 'FIXED_TERM', 'CASUAL', 'CONSULTANCY')),
  start_date TEXT NOT NULL,
  end_date TEXT,
  pay_frequency TEXT NOT NULL DEFAULT 'MONTHLY'
    CHECK (pay_frequency IN ('MONTHLY', 'WEEKLY', 'DAILY')),
  basic_salary_minor INTEGER NOT NULL DEFAULT 0 CHECK (basic_salary_minor >= 0),
  housing_allowance_minor INTEGER NOT NULL DEFAULT 0 CHECK (housing_allowance_minor >= 0),
  transport_allowance_minor INTEGER NOT NULL DEFAULT 0 CHECK (transport_allowance_minor >= 0),
  other_taxable_allowance_minor INTEGER NOT NULL DEFAULT 0 CHECK (other_taxable_allowance_minor >= 0),
  non_taxable_allowance_minor INTEGER NOT NULL DEFAULT 0 CHECK (non_taxable_allowance_minor >= 0),
  working_days_per_month INTEGER NOT NULL DEFAULT 26 CHECK (working_days_per_month >= 1 AND working_days_per_month <= 31),
  overtime_hourly_rate_minor INTEGER NOT NULL DEFAULT 0 CHECK (overtime_hourly_rate_minor >= 0),
  status TEXT NOT NULL DEFAULT 'DRAFT'
    CHECK (status IN ('DRAFT', 'PENDING_APPROVAL', 'ACTIVE', 'SUPERSEDED', 'TERMINATED')),
  requested_by_uid TEXT NOT NULL,
  approved_by_uid TEXT,
  approved_at TEXT,
  note TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, contract_no)
);

CREATE INDEX IF NOT EXISTS idx_hr_contracts_emp
  ON hr_contracts (business_id, employee_id, status, start_date DESC);

-- 4. Pay Change Requests (Maker-Checker: employees cannot approve their own pay changes)
CREATE TABLE IF NOT EXISTS hr_pay_change_requests (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  employee_id TEXT NOT NULL,
  contract_id TEXT NOT NULL,
  effective_date TEXT NOT NULL,
  change_type TEXT NOT NULL DEFAULT 'SALARY_REVISION'
    CHECK (change_type IN ('CONTRACT_ACTIVATION', 'SALARY_REVISION', 'ALLOWANCE_CHANGE', 'BONUS')),
  previous_basic_minor INTEGER NOT NULL DEFAULT 0,
  new_basic_minor INTEGER NOT NULL DEFAULT 0 CHECK (new_basic_minor >= 0),
  previous_housing_minor INTEGER NOT NULL DEFAULT 0,
  new_housing_minor INTEGER NOT NULL DEFAULT 0 CHECK (new_housing_minor >= 0),
  previous_transport_minor INTEGER NOT NULL DEFAULT 0,
  new_transport_minor INTEGER NOT NULL DEFAULT 0 CHECK (new_transport_minor >= 0),
  previous_other_taxable_minor INTEGER NOT NULL DEFAULT 0,
  new_other_taxable_minor INTEGER NOT NULL DEFAULT 0 CHECK (new_other_taxable_minor >= 0),
  previous_non_taxable_minor INTEGER NOT NULL DEFAULT 0,
  new_non_taxable_minor INTEGER NOT NULL DEFAULT 0 CHECK (new_non_taxable_minor >= 0),
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'PENDING'
    CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED')),
  requested_by_uid TEXT NOT NULL,
  requested_by_employee_id TEXT,
  decided_by_uid TEXT,
  decided_at TEXT,
  decision_note TEXT,
  idempotency_key TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_hr_pay_changes_biz_status
  ON hr_pay_change_requests (business_id, status, created_at DESC);

-- 5. Leave Types, Balances & Requests (days stored as milli-days: 1 day = 1000)
CREATE TABLE IF NOT EXISTS hr_leave_types (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  annual_entitlement_days_milli INTEGER NOT NULL DEFAULT 0 CHECK (annual_entitlement_days_milli >= 0),
  is_paid INTEGER NOT NULL DEFAULT 1 CHECK (is_paid IN (0, 1)),
  carry_forward_max_days_milli INTEGER NOT NULL DEFAULT 0 CHECK (carry_forward_max_days_milli >= 0),
  verification_status TEXT NOT NULL DEFAULT 'NEEDS_VERIFICATION'
    CHECK (verification_status IN ('VERIFIED', 'NEEDS_VERIFICATION')),
  active INTEGER NOT NULL DEFAULT 1,
  note TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, code)
);

CREATE TABLE IF NOT EXISTS hr_leave_balances (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  employee_id TEXT NOT NULL,
  leave_type_id TEXT NOT NULL,
  leave_year INTEGER NOT NULL,
  entitled_days_milli INTEGER NOT NULL DEFAULT 0,
  accrued_days_milli INTEGER NOT NULL DEFAULT 0,
  taken_days_milli INTEGER NOT NULL DEFAULT 0,
  pending_days_milli INTEGER NOT NULL DEFAULT 0,
  remaining_days_milli INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, employee_id, leave_type_id, leave_year)
);

CREATE INDEX IF NOT EXISTS idx_hr_leave_balances_emp
  ON hr_leave_balances (business_id, leave_year, employee_id);

CREATE TABLE IF NOT EXISTS hr_leave_requests (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  employee_id TEXT NOT NULL,
  leave_type_id TEXT NOT NULL,
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  days_milli INTEGER NOT NULL CHECK (days_milli > 0),
  reason TEXT,
  status TEXT NOT NULL DEFAULT 'PENDING'
    CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED')),
  requested_by_uid TEXT NOT NULL,
  decided_by_uid TEXT,
  decided_at TEXT,
  decision_note TEXT,
  idempotency_key TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_hr_leave_requests_biz_status
  ON hr_leave_requests (business_id, status, start_date DESC);

-- 6. Attendance Logs (Manual and POS Shift Sync from register_shifts)
CREATE TABLE IF NOT EXISTS hr_attendance_logs (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  employee_id TEXT NOT NULL,
  work_date TEXT NOT NULL,
  period_ym TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'MANUAL'
    CHECK (source IN ('MANUAL', 'POS_SHIFT')),
  pos_shift_id TEXT,
  clock_in_at TEXT,
  clock_out_at TEXT,
  worked_minutes INTEGER NOT NULL DEFAULT 0 CHECK (worked_minutes >= 0),
  overtime_minutes INTEGER NOT NULL DEFAULT 0 CHECK (overtime_minutes >= 0),
  status TEXT NOT NULL DEFAULT 'PRESENT'
    CHECK (status IN ('PRESENT', 'ABSENT', 'LEAVE_PAID', 'LEAVE_UNPAID', 'HALF_DAY', 'HOLIDAY')),
  note TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, idempotency_key)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_hr_attendance_pos_shift_unique
  ON hr_attendance_logs (business_id, employee_id, pos_shift_id)
  WHERE pos_shift_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_hr_attendance_biz_period
  ON hr_attendance_logs (business_id, period_ym, employee_id, work_date DESC);

-- 7. Effective-Dated Statutory Rules & PAYE Progressive Bands (ALL seeded NEEDS_VERIFICATION)
CREATE TABLE IF NOT EXISTS payroll_statutory_rules (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  rule_code TEXT NOT NULL,
  rule_name TEXT NOT NULL,
  rule_family TEXT NOT NULL
    CHECK (rule_family IN ('PAYE_RELIEF', 'NSSF', 'SHIF', 'HOUSING_LEVY', 'NITA', 'OTHER_STATUTORY')),
  rule_version TEXT NOT NULL,
  rate_bps INTEGER NOT NULL DEFAULT 0 CHECK (rate_bps >= 0),
  fixed_minor INTEGER NOT NULL DEFAULT 0 CHECK (fixed_minor >= 0),
  lower_limit_minor INTEGER NOT NULL DEFAULT 0 CHECK (lower_limit_minor >= 0),
  upper_limit_minor INTEGER,
  relief_pct_bps INTEGER NOT NULL DEFAULT 0 CHECK (relief_pct_bps >= 0),
  relief_cap_minor INTEGER NOT NULL DEFAULT 0 CHECK (relief_cap_minor >= 0),
  employer_rate_bps INTEGER NOT NULL DEFAULT 0 CHECK (employer_rate_bps >= 0),
  employer_fixed_minor INTEGER NOT NULL DEFAULT 0 CHECK (employer_fixed_minor >= 0),
  is_tax_deductible INTEGER NOT NULL DEFAULT 0 CHECK (is_tax_deductible IN (0, 1)),
  effective_from TEXT NOT NULL,
  effective_to TEXT,
  verification_status TEXT NOT NULL DEFAULT 'NEEDS_VERIFICATION'
    CHECK (verification_status IN ('VERIFIED', 'NEEDS_VERIFICATION')),
  active INTEGER NOT NULL DEFAULT 1,
  note TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, rule_code, rule_version)
);

CREATE INDEX IF NOT EXISTS idx_payroll_stat_rules_lookup
  ON payroll_statutory_rules (business_id, rule_code, active, effective_from DESC);

CREATE TABLE IF NOT EXISTS payroll_paye_bands (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  rule_version TEXT NOT NULL,
  band_order INTEGER NOT NULL CHECK (band_order >= 1),
  lower_minor INTEGER NOT NULL DEFAULT 0 CHECK (lower_minor >= 0),
  upper_minor INTEGER,
  rate_bps INTEGER NOT NULL DEFAULT 0 CHECK (rate_bps >= 0),
  effective_from TEXT NOT NULL,
  effective_to TEXT,
  verification_status TEXT NOT NULL DEFAULT 'NEEDS_VERIFICATION'
    CHECK (verification_status IN ('VERIFIED', 'NEEDS_VERIFICATION')),
  active INTEGER NOT NULL DEFAULT 1,
  note TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, rule_version, band_order)
);

CREATE INDEX IF NOT EXISTS idx_payroll_paye_bands_lookup
  ON payroll_paye_bands (business_id, active, effective_from DESC, band_order ASC);

-- 8. Voluntary / Other Deductions (SACCO, HELB, Pension, Union, Welfare)
CREATE TABLE IF NOT EXISTS payroll_deduction_types (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'OTHER'
    CHECK (category IN ('SACCO', 'HELB', 'PENSION', 'WELFARE', 'UNION', 'OTHER')),
  calc_mode TEXT NOT NULL DEFAULT 'FIXED_MINOR'
    CHECK (calc_mode IN ('FIXED_MINOR', 'PCT_OF_BASIC_BPS', 'PCT_OF_GROSS_BPS')),
  default_amount_minor INTEGER NOT NULL DEFAULT 0 CHECK (default_amount_minor >= 0),
  default_rate_bps INTEGER NOT NULL DEFAULT 0 CHECK (default_rate_bps >= 0),
  is_tax_deductible INTEGER NOT NULL DEFAULT 0 CHECK (is_tax_deductible IN (0, 1)),
  liability_account_code TEXT NOT NULL DEFAULT '2248',
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, code)
);

CREATE TABLE IF NOT EXISTS hr_employee_deductions (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  employee_id TEXT NOT NULL,
  deduction_type_id TEXT NOT NULL,
  amount_minor INTEGER NOT NULL DEFAULT 0 CHECK (amount_minor >= 0),
  rate_bps INTEGER NOT NULL DEFAULT 0 CHECK (rate_bps >= 0),
  effective_from TEXT NOT NULL,
  effective_to TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  note TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_hr_emp_deductions_emp
  ON hr_employee_deductions (business_id, employee_id, active);

-- 9. Staff Loans & Salary Advances Recovery
CREATE TABLE IF NOT EXISTS hr_loans_advances (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  employee_id TEXT NOT NULL,
  loan_type TEXT NOT NULL DEFAULT 'SALARY_ADVANCE'
    CHECK (loan_type IN ('SALARY_ADVANCE', 'STAFF_LOAN')),
  principal_minor INTEGER NOT NULL CHECK (principal_minor > 0),
  interest_rate_bps INTEGER NOT NULL DEFAULT 0 CHECK (interest_rate_bps >= 0),
  total_repayable_minor INTEGER NOT NULL CHECK (total_repayable_minor >= 0),
  monthly_installment_minor INTEGER NOT NULL CHECK (monthly_installment_minor > 0),
  balance_minor INTEGER NOT NULL CHECK (balance_minor >= 0),
  disbursement_date TEXT NOT NULL,
  start_recovery_period_ym TEXT NOT NULL,
  disbursement_account_code TEXT NOT NULL DEFAULT '1020',
  receivable_account_code TEXT NOT NULL DEFAULT '1140',
  status TEXT NOT NULL DEFAULT 'ACTIVE'
    CHECK (status IN ('PENDING', 'ACTIVE', 'SETTLED', 'WRITTEN_OFF')),
  requested_by_uid TEXT NOT NULL,
  approved_by_uid TEXT,
  disbursement_journal_id TEXT,
  note TEXT,
  idempotency_key TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_hr_loans_biz_emp
  ON hr_loans_advances (business_id, employee_id, status);

CREATE TABLE IF NOT EXISTS hr_loan_repayments (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  loan_id TEXT NOT NULL,
  employee_id TEXT NOT NULL,
  payroll_run_id TEXT,
  payslip_id TEXT,
  period_ym TEXT NOT NULL,
  repayment_date TEXT NOT NULL,
  amount_minor INTEGER NOT NULL CHECK (amount_minor > 0),
  source TEXT NOT NULL DEFAULT 'PAYROLL_DEDUCTION'
    CHECK (source IN ('PAYROLL_DEDUCTION', 'MANUAL_REPAYMENT')),
  journal_id TEXT,
  idempotency_key TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_hr_loan_repayments_loan
  ON hr_loan_repayments (business_id, loan_id, repayment_date DESC);

-- 10. Payroll Runs & Payslips
CREATE TABLE IF NOT EXISTS payroll_runs (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  run_no TEXT NOT NULL,
  period_ym TEXT NOT NULL,
  pay_date TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'DRAFT'
    CHECK (status IN ('DRAFT', 'APPROVED', 'POSTED', 'PAID', 'REVERSED')),
  employee_count INTEGER NOT NULL DEFAULT 0,
  total_gross_minor INTEGER NOT NULL DEFAULT 0,
  total_taxable_minor INTEGER NOT NULL DEFAULT 0,
  total_paye_minor INTEGER NOT NULL DEFAULT 0,
  total_nssf_employee_minor INTEGER NOT NULL DEFAULT 0,
  total_nssf_employer_minor INTEGER NOT NULL DEFAULT 0,
  total_shif_minor INTEGER NOT NULL DEFAULT 0,
  total_housing_levy_employee_minor INTEGER NOT NULL DEFAULT 0,
  total_housing_levy_employer_minor INTEGER NOT NULL DEFAULT 0,
  total_nita_minor INTEGER NOT NULL DEFAULT 0,
  total_other_deductions_minor INTEGER NOT NULL DEFAULT 0,
  total_loan_recovery_minor INTEGER NOT NULL DEFAULT 0,
  total_net_pay_minor INTEGER NOT NULL DEFAULT 0,
  total_employer_cost_minor INTEGER NOT NULL DEFAULT 0,
  statutory_snapshot_json TEXT NOT NULL,
  accrual_journal_id TEXT,
  payment_journal_id TEXT,
  prepared_by_uid TEXT NOT NULL,
  approved_by_uid TEXT,
  approved_at TEXT,
  posted_by_uid TEXT,
  posted_at TEXT,
  idempotency_key TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_payroll_runs_biz_period
  ON payroll_runs (business_id, period_ym DESC, created_at DESC);

CREATE TABLE IF NOT EXISTS payroll_payslips (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  payroll_run_id TEXT NOT NULL,
  employee_id TEXT NOT NULL,
  contract_id TEXT NOT NULL,
  period_ym TEXT NOT NULL,
  pay_date TEXT NOT NULL,
  employee_name TEXT NOT NULL,
  employee_code TEXT NOT NULL,
  department TEXT NOT NULL DEFAULT 'Operations',
  kra_pin TEXT,
  nssf_no TEXT,
  shif_no TEXT,
  days_worked_milli INTEGER NOT NULL DEFAULT 0,
  unpaid_leave_days_milli INTEGER NOT NULL DEFAULT 0,
  overtime_minutes INTEGER NOT NULL DEFAULT 0,
  basic_pay_minor INTEGER NOT NULL DEFAULT 0,
  housing_allowance_minor INTEGER NOT NULL DEFAULT 0,
  transport_allowance_minor INTEGER NOT NULL DEFAULT 0,
  other_allowances_minor INTEGER NOT NULL DEFAULT 0,
  overtime_pay_minor INTEGER NOT NULL DEFAULT 0,
  gross_pay_minor INTEGER NOT NULL DEFAULT 0,
  nssf_employee_minor INTEGER NOT NULL DEFAULT 0,
  nssf_employer_minor INTEGER NOT NULL DEFAULT 0,
  shif_minor INTEGER NOT NULL DEFAULT 0,
  housing_levy_employee_minor INTEGER NOT NULL DEFAULT 0,
  housing_levy_employer_minor INTEGER NOT NULL DEFAULT 0,
  nita_minor INTEGER NOT NULL DEFAULT 0,
  taxable_pay_minor INTEGER NOT NULL DEFAULT 0,
  gross_tax_minor INTEGER NOT NULL DEFAULT 0,
  personal_relief_minor INTEGER NOT NULL DEFAULT 0,
  insurance_relief_minor INTEGER NOT NULL DEFAULT 0,
  housing_levy_relief_minor INTEGER NOT NULL DEFAULT 0,
  paye_minor INTEGER NOT NULL DEFAULT 0,
  other_deductions_minor INTEGER NOT NULL DEFAULT 0,
  loan_recovery_minor INTEGER NOT NULL DEFAULT 0,
  total_deductions_minor INTEGER NOT NULL DEFAULT 0,
  net_pay_minor INTEGER NOT NULL DEFAULT 0,
  employer_total_cost_minor INTEGER NOT NULL DEFAULT 0,
  rule_versions_json TEXT NOT NULL,
  lines_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (business_id, payroll_run_id, employee_id)
);

CREATE INDEX IF NOT EXISTS idx_payroll_payslips_biz_period
  ON payroll_payslips (business_id, period_ym, employee_id);

CREATE INDEX IF NOT EXISTS idx_payroll_payslips_emp_year
  ON payroll_payslips (business_id, employee_id, period_ym);

-- 11. Payroll Budgets for Budget vs Actual Comparison
CREATE TABLE IF NOT EXISTS hr_payroll_budgets (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  period_ym TEXT NOT NULL,
  department TEXT NOT NULL DEFAULT 'ALL',
  budget_gross_minor INTEGER NOT NULL DEFAULT 0 CHECK (budget_gross_minor >= 0),
  budget_employer_cost_minor INTEGER NOT NULL DEFAULT 0 CHECK (budget_employer_cost_minor >= 0),
  budget_headcount INTEGER NOT NULL DEFAULT 0 CHECK (budget_headcount >= 0),
  note TEXT,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, branch_id, period_ym, department)
);

CREATE INDEX IF NOT EXISTS idx_hr_payroll_budgets_biz_period
  ON hr_payroll_budgets (business_id, period_ym DESC);

-- 12. Seed Placeholder Leave Types & Effective-Dated Statutory Rows (ALL 0 / NEEDS_VERIFICATION)
INSERT OR IGNORE INTO hr_leave_types (
  id, business_id, code, name, annual_entitlement_days_milli, is_paid, carry_forward_max_days_milli,
  verification_status, active, note, created_at, updated_at
)
SELECT
  'lt_annual_' || b.id, b.id, 'ANNUAL', 'Annual Leave (Verify Entitlement)', 0, 1, 0,
  'NEEDS_VERIFICATION', 1, 'Placeholder 0 days. Verify Employment Act statutory entitlement before approving.', b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO hr_leave_types (
  id, business_id, code, name, annual_entitlement_days_milli, is_paid, carry_forward_max_days_milli,
  verification_status, active, note, created_at, updated_at
)
SELECT
  'lt_sick_' || b.id, b.id, 'SICK', 'Sick Leave (Verify Entitlement)', 0, 1, 0,
  'NEEDS_VERIFICATION', 1, 'Placeholder 0 days. Verify statutory sick leave rules before approving.', b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO hr_leave_types (
  id, business_id, code, name, annual_entitlement_days_milli, is_paid, carry_forward_max_days_milli,
  verification_status, active, note, created_at, updated_at
)
SELECT
  'lt_unpaid_' || b.id, b.id, 'UNPAID', 'Unpaid Leave', 0, 0, 0,
  'NEEDS_VERIFICATION', 1, 'Unpaid leave days prorate monthly basic pay.', b.created_at, b.created_at
FROM businesses b;

-- Placeholder Statutory Rules (0 bps / 0 minor, marked NEEDS_VERIFICATION)
INSERT OR IGNORE INTO payroll_statutory_rules (
  id, business_id, rule_code, rule_name, rule_family, rule_version,
  rate_bps, fixed_minor, lower_limit_minor, upper_limit_minor, relief_pct_bps, relief_cap_minor,
  employer_rate_bps, employer_fixed_minor, is_tax_deductible, effective_from, effective_to,
  verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'psr_paye_pers_' || b.id, b.id, 'PAYE_PERSONAL_RELIEF', 'PAYE Personal Relief (Verify Monthly Minor)', 'PAYE_RELIEF', 'placeholder-v1-2025-01-01',
  0, 0, 0, NULL, 0, 0, 0, 0, 0, '2025-01-01', NULL,
  'NEEDS_VERIFICATION', 1, 'Placeholder (0 minor). Verify statutory monthly personal relief and mark VERIFIED.', 'migration:0038', b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO payroll_statutory_rules (
  id, business_id, rule_code, rule_name, rule_family, rule_version,
  rate_bps, fixed_minor, lower_limit_minor, upper_limit_minor, relief_pct_bps, relief_cap_minor,
  employer_rate_bps, employer_fixed_minor, is_tax_deductible, effective_from, effective_to,
  verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'psr_paye_ins_' || b.id, b.id, 'PAYE_INSURANCE_RELIEF', 'PAYE Insurance Relief (Verify % & Cap)', 'PAYE_RELIEF', 'placeholder-v1-2025-01-01',
  0, 0, 0, NULL, 0, 0, 0, 0, 0, '2025-01-01', NULL,
  'NEEDS_VERIFICATION', 1, 'Placeholder (0 bps / 0 cap). Verify statutory insurance relief rate and cap.', 'migration:0038', b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO payroll_statutory_rules (
  id, business_id, rule_code, rule_name, rule_family, rule_version,
  rate_bps, fixed_minor, lower_limit_minor, upper_limit_minor, relief_pct_bps, relief_cap_minor,
  employer_rate_bps, employer_fixed_minor, is_tax_deductible, effective_from, effective_to,
  verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'psr_paye_ahlr_' || b.id, b.id, 'PAYE_HOUSING_LEVY_RELIEF', 'PAYE Affordable Housing Relief (Verify Rule)', 'PAYE_RELIEF', 'placeholder-v1-2025-01-01',
  0, 0, 0, NULL, 0, 0, 0, 0, 0, '2025-01-01', NULL,
  'NEEDS_VERIFICATION', 1, 'Placeholder (0 bps / 0 cap). Verify statutory housing levy tax deductibility or relief.', 'migration:0038', b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO payroll_statutory_rules (
  id, business_id, rule_code, rule_name, rule_family, rule_version,
  rate_bps, fixed_minor, lower_limit_minor, upper_limit_minor, relief_pct_bps, relief_cap_minor,
  employer_rate_bps, employer_fixed_minor, is_tax_deductible, effective_from, effective_to,
  verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'psr_nssf_t1_' || b.id, b.id, 'NSSF_TIER_1', 'NSSF Tier I (Verify LEL & Rate)', 'NSSF', 'placeholder-v1-2025-01-01',
  0, 0, 0, 0, 0, 0, 0, 0, 1, '2025-01-01', NULL,
  'NEEDS_VERIFICATION', 1, 'Placeholder (0 bps / 0 limits). Verify NSSF Act Tier I lower limit and rate.', 'migration:0038', b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO payroll_statutory_rules (
  id, business_id, rule_code, rule_name, rule_family, rule_version,
  rate_bps, fixed_minor, lower_limit_minor, upper_limit_minor, relief_pct_bps, relief_cap_minor,
  employer_rate_bps, employer_fixed_minor, is_tax_deductible, effective_from, effective_to,
  verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'psr_nssf_t2_' || b.id, b.id, 'NSSF_TIER_2', 'NSSF Tier II (Verify UEL & Rate)', 'NSSF', 'placeholder-v1-2025-01-01',
  0, 0, 0, 0, 0, 0, 0, 0, 1, '2025-01-01', NULL,
  'NEEDS_VERIFICATION', 1, 'Placeholder (0 bps / 0 limits). Verify NSSF Act Tier II upper limit and rate.', 'migration:0038', b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO payroll_statutory_rules (
  id, business_id, rule_code, rule_name, rule_family, rule_version,
  rate_bps, fixed_minor, lower_limit_minor, upper_limit_minor, relief_pct_bps, relief_cap_minor,
  employer_rate_bps, employer_fixed_minor, is_tax_deductible, effective_from, effective_to,
  verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'psr_shif_' || b.id, b.id, 'SHIF', 'SHIF Contribution (Verify Rate & Minimum)', 'SHIF', 'placeholder-v1-2025-01-01',
  0, 0, 0, NULL, 0, 0, 0, 0, 1, '2025-01-01', NULL,
  'NEEDS_VERIFICATION', 1, 'Placeholder (0 bps / 0 floor). Verify SHIF rate, minimum floor, and tax deductibility.', 'migration:0038', b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO payroll_statutory_rules (
  id, business_id, rule_code, rule_name, rule_family, rule_version,
  rate_bps, fixed_minor, lower_limit_minor, upper_limit_minor, relief_pct_bps, relief_cap_minor,
  employer_rate_bps, employer_fixed_minor, is_tax_deductible, effective_from, effective_to,
  verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'psr_ahl_' || b.id, b.id, 'HOUSING_LEVY', 'Affordable Housing Levy (Verify Employee & Employer Rate)', 'HOUSING_LEVY', 'placeholder-v1-2025-01-01',
  0, 0, 0, NULL, 0, 0, 0, 0, 1, '2025-01-01', NULL,
  'NEEDS_VERIFICATION', 1, 'Placeholder (0 bps). Verify Affordable Housing Act rate and tax deductibility.', 'migration:0038', b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO payroll_statutory_rules (
  id, business_id, rule_code, rule_name, rule_family, rule_version,
  rate_bps, fixed_minor, lower_limit_minor, upper_limit_minor, relief_pct_bps, relief_cap_minor,
  employer_rate_bps, employer_fixed_minor, is_tax_deductible, effective_from, effective_to,
  verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'psr_nita_' || b.id, b.id, 'NITA_LEVY', 'NITA Training Levy (Verify Employer Monthly Levy)', 'NITA', 'placeholder-v1-2025-01-01',
  0, 0, 0, NULL, 0, 0, 0, 0, 0, '2025-01-01', NULL,
  'NEEDS_VERIFICATION', 1, 'Placeholder (0 minor). Verify NITA employer levy per employee.', 'migration:0038', b.created_at, b.created_at
FROM businesses b;

-- Placeholder PAYE Band 1 (0 bps, marked NEEDS_VERIFICATION)
INSERT OR IGNORE INTO payroll_paye_bands (
  id, business_id, rule_version, band_order, lower_minor, upper_minor, rate_bps,
  effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
)
SELECT
  'payeb_1_' || b.id, b.id, 'placeholder-v1-2025-01-01', 1, 0, NULL, 0,
  '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
  'Placeholder PAYE band (0 bps). Configure effective-dated KRA PAYE bands and mark VERIFIED.',
  'migration:0038', b.created_at, b.created_at
FROM businesses b;
