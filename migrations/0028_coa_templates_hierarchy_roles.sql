-- 0028_coa_templates_hierarchy_roles.sql
-- Hierarchical Chart of Accounts (parent_code, level, normal_balance, tags, system_role)
-- and per-business System Role mappings (coa_system_roles) so posting resolves roles dynamically.

ALTER TABLE coa_accounts ADD COLUMN parent_code TEXT;
ALTER TABLE coa_accounts ADD COLUMN level INTEGER NOT NULL DEFAULT 3;
ALTER TABLE coa_accounts ADD COLUMN normal_balance TEXT;
ALTER TABLE coa_accounts ADD COLUMN tags TEXT NOT NULL DEFAULT '[]';
ALTER TABLE coa_accounts ADD COLUMN system_role TEXT;
ALTER TABLE coa_accounts ADD COLUMN updated_at TEXT;

UPDATE coa_accounts
SET
  normal_balance = CASE
    WHEN UPPER(COALESCE(normal_balance, '')) IN ('DEBIT', 'CREDIT') THEN UPPER(normal_balance)
    WHEN UPPER(COALESCE(normal_side, '')) IN ('DEBIT', 'CREDIT') THEN UPPER(normal_side)
    WHEN UPPER(account_type) IN ('ASSET', 'EXPENSE') THEN 'DEBIT'
    ELSE 'CREDIT'
  END,
  level = CASE
    WHEN COALESCE(is_postable, 1) = 0 AND account_code IN ('1000', '2000', '3000', '4000', '5000') THEN 1
    WHEN COALESCE(is_postable, 1) = 0 THEN 2
    WHEN account_code IN ('1120', '1210', '1520', '2310', '4015', '4025', '4035', '5015', '5106', '5215', '5225', '5235') THEN 4
    ELSE 3
  END,
  parent_code = CASE
    WHEN account_code IN ('1000', '2000', '3000', '4000', '5000') THEN NULL
    WHEN account_code IN ('1005', '1105', '1200', '1340', '1490') THEN '1000'
    WHEN account_code IN ('1010', '1020', '1030') THEN '1005'
    WHEN account_code IN ('1100', '1150', '1190') THEN '1105'
    WHEN account_code = '1120' THEN '1100'
    WHEN account_code = '1300' THEN '1200'
    WHEN account_code = '1210' THEN '1300'
    WHEN account_code = '1350' THEN '1340'
    WHEN account_code IN ('1500', '1510') THEN '1490'
    WHEN account_code = '1520' THEN '1500'
    WHEN account_code IN ('2005', '2095', '2295') THEN '2000'
    WHEN account_code IN ('2010', '2190', '2990') THEN '2005'
    WHEN account_code IN ('2100', '2200') THEN '2095'
    WHEN account_code IN ('2300', '2400') THEN '2295'
    WHEN account_code = '2310' THEN '2300'
    WHEN account_code = '3005' THEN '3000'
    WHEN account_code IN ('3010', '3020', '3100') THEN '3005'
    WHEN account_code = '4005' THEN '4000'
    WHEN account_code IN ('4010', '4020', '4030', '4100') THEN '4005'
    WHEN account_code = '4015' THEN '4010'
    WHEN account_code = '4025' THEN '4020'
    WHEN account_code = '4035' THEN '4030'
    WHEN account_code IN ('5005', '5205') THEN '5000'
    WHEN account_code IN ('5010', '5105') THEN '5005'
    WHEN account_code = '5015' THEN '5010'
    WHEN account_code = '5106' THEN '5105'
    WHEN account_code IN ('5210', '5220', '5230', '5240', '5250', '5260') THEN '5205'
    WHEN account_code = '5215' THEN '5210'
    WHEN account_code = '5225' THEN '5220'
    WHEN account_code = '5235' THEN '5230'
    ELSE parent_code
  END,
  system_role = CASE account_code
    WHEN '1010' THEN 'cash'
    WHEN '1020' THEN 'mpesa'
    WHEN '1030' THEN 'bank'
    WHEN '1100' THEN 'receivables'
    WHEN '1120' THEN 'installment_receivables'
    WHEN '1150' THEN 'ecl_allowance'
    WHEN '1190' THEN 'inter_branch_due_from'
    WHEN '1300' THEN 'inventory'
    WHEN '1350' THEN 'vat_input'
    WHEN '1500' THEN 'fixed_assets'
    WHEN '1510' THEN 'accumulated_depreciation'
    WHEN '2010' THEN 'payables'
    WHEN '2100' THEN 'vat_output'
    WHEN '2190' THEN 'inter_branch_due_to'
    WHEN '2200' THEN 'payroll_liability'
    WHEN '2300' THEN 'deferred_revenue'
    WHEN '2310' THEN 'security_deposits'
    WHEN '2400' THEN 'warranty_reserve'
    WHEN '2990' THEN 'suspense'
    WHEN '3010' THEN 'capital'
    WHEN '3020' THEN 'retained_earnings'
    WHEN '3100' THEN 'drawings'
    WHEN '4010' THEN 'sales'
    WHEN '4020' THEN 'service_revenue'
    WHEN '4030' THEN 'sales_returns'
    WHEN '4100' THEN 'fx_gain_loss'
    WHEN '5010' THEN 'cogs'
    WHEN '5105' THEN 'shrinkage'
    WHEN '5210' THEN 'payroll_expense'
    WHEN '5215' THEN 'commission_expense'
    WHEN '5220' THEN 'fleet_expense'
    WHEN '5230' THEN 'operating_expense'
    WHEN '5240' THEN 'depreciation_expense'
    WHEN '5250' THEN 'bad_debt_expense'
    WHEN '5260' THEN 'affiliate_expense'
    ELSE system_role
  END;

CREATE INDEX IF NOT EXISTS idx_coa_accounts_biz_parent
  ON coa_accounts (business_id, parent_code, account_code);

CREATE TABLE IF NOT EXISTS coa_system_roles (
  business_id TEXT NOT NULL,
  role_key TEXT NOT NULL,
  account_code TEXT NOT NULL,
  verification_status TEXT NOT NULL DEFAULT 'VERIFIED',
  updated_at TEXT NOT NULL,
  PRIMARY KEY (business_id, role_key)
);

CREATE INDEX IF NOT EXISTS idx_coa_system_roles_biz_acct
  ON coa_system_roles (business_id, account_code);

INSERT OR IGNORE INTO coa_system_roles (business_id, role_key, account_code, verification_status, updated_at)
SELECT ca.business_id, ca.system_role, ca.account_code, 'VERIFIED', ca.created_at
FROM coa_accounts ca
WHERE ca.system_role IS NOT NULL AND TRIM(ca.system_role) != '';
