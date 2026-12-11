-- 0062_isp_fibre.sql
-- ISP & Fibre ERP:
-- 1) COA accounts for CPE Inventory (1215), Fiber Recurring Revenue (4035), Installation Fee Revenue (4036),
--    Hotspot Voucher Revenue (4037), SLA & Outage Credits Contra-Revenue (4038), CPE Hardware COGS (5025)
-- 2) Effective-dated ISP policy & tax rules (all seed rows marked NEEDS_VERIFICATION)
-- 3) Package & bandwidth plans, Subscribers, Router/ONT CPE Inventory & movements
-- 4) Recurring & installation invoicing, Deferred Revenue recognition schedules (2300 -> 4035), Payments
-- 5) Hotspot vouchers & vendor-agnostic HMAC-signed webhook provisioning config & delivery logs
-- 6) Service tickets with SLA timers, Outage logging with auto-credit journals, Network utilisation logs

-- 1. Seed COA accounts for ISP & Fibre
INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, subtype, vertical_tag, is_system, active, is_postable, created_at
)
SELECT b.id, '1215', 'Router, ONT & CPE Stock', 'ASSET', 'DEBIT', 'inventory', 'isp', 1, 1, 1, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, subtype, vertical_tag, is_system, active, is_postable, created_at
)
SELECT b.id, '4035', 'Fiber & Broadband Recurring Revenue', 'REVENUE', 'CREDIT', 'operating_revenue', 'isp', 1, 1, 1, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, subtype, vertical_tag, is_system, active, is_postable, created_at
)
SELECT b.id, '4036', 'Installation & Activation Fee Revenue', 'REVENUE', 'CREDIT', 'operating_revenue', 'isp', 1, 1, 1, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, subtype, vertical_tag, is_system, active, is_postable, created_at
)
SELECT b.id, '4037', 'Hotspot Voucher Revenue', 'REVENUE', 'CREDIT', 'operating_revenue', 'isp', 1, 1, 1, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, subtype, vertical_tag, is_system, active, is_postable, created_at
)
SELECT b.id, '4038', 'SLA & Outage Customer Credits', 'REVENUE', 'DEBIT', 'contra_revenue', 'isp', 1, 1, 1, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_accounts (
  business_id, account_code, name, account_type, normal_side, subtype, vertical_tag, is_system, active, is_postable, created_at
)
SELECT b.id, '5025', 'CPE Hardware COGS', 'EXPENSE', 'DEBIT', 'cogs', 'isp', 1, 1, 1, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO coa_system_roles (
  business_id, role_key, account_code, verification_status, updated_at
)
SELECT b.id, 'security_deposits', '2310', 'NEEDS_VERIFICATION', b.created_at
FROM businesses b
WHERE b.business_type = 'ISPs';

-- 2. Effective-dated ISP Policy & Tax Rules (NEEDS_VERIFICATION)
CREATE TABLE IF NOT EXISTS isp_policy_rules (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  rule_key TEXT NOT NULL CHECK (
    rule_key IN (
      'ISP_VAT_RATE_BPS',
      'ISP_VAT_TAX_TY_CD',
      'ISP_EXCISE_DUTY_BPS',
      'OUTAGE_CREDIT_THRESHOLD_MINS',
      'OUTAGE_CREDIT_MULTIPLIER_BPS',
      'DEFAULT_SLA_RESPONSE_MINS',
      'DEFAULT_SLA_RESOLUTION_HOURS',
      'DEFAULT_DEFERRED_REVENUE_DAYS',
      'DEFERRED_REVENUE_ACCOUNT_CODE',
      'HOTSPOT_VOUCHER_DEFAULT_EXPIRY_HOURS'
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
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, branch_id, rule_key, effective_from)
);

CREATE INDEX IF NOT EXISTS idx_isp_policy_lookup
  ON isp_policy_rules (business_id, branch_id, rule_key, active, effective_from DESC);

INSERT OR IGNORE INTO isp_policy_rules (
  id, business_id, branch_id, rule_key, value_int, text_value, effective_from, effective_to, verification_status, active, notes, created_at, updated_at
)
SELECT 'isppol_vat_' || b.id, b.id, 'main', 'ISP_VAT_RATE_BPS', 0, NULL, '2024-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'Placeholder ISP VAT rate in bps (verify applicable VAT registration & rate before posting)', b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO isp_policy_rules (
  id, business_id, branch_id, rule_key, value_int, text_value, effective_from, effective_to, verification_status, active, notes, created_at, updated_at
)
SELECT 'isppol_vatcd_' || b.id, b.id, 'main', 'ISP_VAT_TAX_TY_CD', 0, 'B', '2024-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'Default eTIMS tax code placeholder for broadband/hotspot (verify KRA VAT classification)', b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO isp_policy_rules (
  id, business_id, branch_id, rule_key, value_int, text_value, effective_from, effective_to, verification_status, active, notes, created_at, updated_at
)
SELECT 'isppol_excise_' || b.id, b.id, 'main', 'ISP_EXCISE_DUTY_BPS', 0, NULL, '2024-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'Placeholder telecom excise duty rate in bps (verify statutory Finance Act rate)', b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO isp_policy_rules (
  id, business_id, branch_id, rule_key, value_int, text_value, effective_from, effective_to, verification_status, active, notes, created_at, updated_at
)
SELECT 'isppol_outthresh_' || b.id, b.id, 'main', 'OUTAGE_CREDIT_THRESHOLD_MINS', 60, NULL, '2024-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'Minimum continuous outage duration in minutes before automatic SLA credits trigger', b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO isp_policy_rules (
  id, business_id, branch_id, rule_key, value_int, text_value, effective_from, effective_to, verification_status, active, notes, created_at, updated_at
)
SELECT 'isppol_outmult_' || b.id, b.id, 'main', 'OUTAGE_CREDIT_MULTIPLIER_BPS', 10000, NULL, '2024-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'Outage pro-rata credit multiplier in bps (10000 = 1.0x pro-rata; verify SLA contract terms)', b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO isp_policy_rules (
  id, business_id, branch_id, rule_key, value_int, text_value, effective_from, effective_to, verification_status, active, notes, created_at, updated_at
)
SELECT 'isppol_slaresp_' || b.id, b.id, 'main', 'DEFAULT_SLA_RESPONSE_MINS', 60, NULL, '2024-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'Default first-response SLA target in minutes for service tickets', b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO isp_policy_rules (
  id, business_id, branch_id, rule_key, value_int, text_value, effective_from, effective_to, verification_status, active, notes, created_at, updated_at
)
SELECT 'isppol_slares_' || b.id, b.id, 'main', 'DEFAULT_SLA_RESOLUTION_HOURS', 24, NULL, '2024-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'Default resolution SLA target in hours for service tickets', b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO isp_policy_rules (
  id, business_id, branch_id, rule_key, value_int, text_value, effective_from, effective_to, verification_status, active, notes, created_at, updated_at
)
SELECT 'isppol_defdays_' || b.id, b.id, 'main', 'DEFAULT_DEFERRED_REVENUE_DAYS', 30, NULL, '2024-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'Default recurring subscription recognition cycle days', b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO isp_policy_rules (
  id, business_id, branch_id, rule_key, value_int, text_value, effective_from, effective_to, verification_status, active, notes, created_at, updated_at
)
SELECT 'isppol_defacct_' || b.id, b.id, 'main', 'DEFERRED_REVENUE_ACCOUNT_CODE', 2300, '2300', '2024-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'Deferred revenue liability account code for prepaid broadband cycles', b.created_at, b.created_at
FROM businesses b;

INSERT OR IGNORE INTO isp_policy_rules (
  id, business_id, branch_id, rule_key, value_int, text_value, effective_from, effective_to, verification_status, active, notes, created_at, updated_at
)
SELECT 'isppol_hsexp_' || b.id, b.id, 'main', 'HOTSPOT_VOUCHER_DEFAULT_EXPIRY_HOURS', 24, NULL, '2024-01-01', NULL, 'NEEDS_VERIFICATION', 1, 'Default expiry window in hours for generated hotspot vouchers', b.created_at, b.created_at
FROM businesses b;

-- 3. Package & Bandwidth Plans
CREATE TABLE IF NOT EXISTS isp_plans (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  plan_code TEXT NOT NULL,
  name TEXT NOT NULL,
  connection_type TEXT NOT NULL DEFAULT 'FIBER'
    CHECK (connection_type IN ('FIBER', 'WISP', 'DEDICATED_DIA', 'HOTSPOT')),
  download_mbps INTEGER NOT NULL DEFAULT 10 CHECK (download_mbps > 0),
  upload_mbps INTEGER NOT NULL DEFAULT 10 CHECK (upload_mbps > 0),
  burst_mbps INTEGER NOT NULL DEFAULT 0 CHECK (burst_mbps >= 0),
  fup_gb INTEGER NOT NULL DEFAULT 0 CHECK (fup_gb >= 0),
  billing_cycle_days INTEGER NOT NULL DEFAULT 30 CHECK (billing_cycle_days >= 1 AND billing_cycle_days <= 366),
  recurring_fee_minor INTEGER NOT NULL DEFAULT 0 CHECK (recurring_fee_minor >= 0),
  installation_fee_minor INTEGER NOT NULL DEFAULT 0 CHECK (installation_fee_minor >= 0),
  router_deposit_minor INTEGER NOT NULL DEFAULT 0 CHECK (router_deposit_minor >= 0),
  sla_response_mins INTEGER NOT NULL DEFAULT 60 CHECK (sla_response_mins >= 1),
  sla_resolution_hours INTEGER NOT NULL DEFAULT 24 CHECK (sla_resolution_hours >= 1),
  tax_ty_cd TEXT NOT NULL DEFAULT 'B',
  active INTEGER NOT NULL DEFAULT 1,
  notes TEXT,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, plan_code)
);

CREATE INDEX IF NOT EXISTS idx_isp_plans_biz
  ON isp_plans (business_id, active, recurring_fee_minor ASC);

-- 4. Subscribers Directory
CREATE TABLE IF NOT EXISTS isp_subscribers (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  account_no TEXT NOT NULL,
  full_name TEXT NOT NULL,
  phone TEXT,
  email TEXT,
  kra_pin TEXT,
  plan_id TEXT NOT NULL,
  connection_type TEXT NOT NULL DEFAULT 'FIBER'
    CHECK (connection_type IN ('FIBER', 'WISP', 'DEDICATED_DIA', 'HOTSPOT')),
  pppoe_username TEXT,
  static_ip TEXT,
  estate_zone TEXT,
  installation_address TEXT,
  billing_day INTEGER NOT NULL DEFAULT 1 CHECK (billing_day >= 1 AND billing_day <= 28),
  activation_date TEXT NOT NULL,
  churn_date TEXT,
  churn_reason TEXT,
  status TEXT NOT NULL DEFAULT 'ACTIVE'
    CHECK (status IN ('PENDING_INSTALL', 'ACTIVE', 'SUSPENDED', 'CHURNED')),
  notes TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, account_no),
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_isp_subscribers_biz_status
  ON isp_subscribers (business_id, status, estate_zone, full_name ASC);

CREATE INDEX IF NOT EXISTS idx_isp_subscribers_plan
  ON isp_subscribers (business_id, plan_id, status);

-- 5. Router, ONT & CPE Inventory with Serial Tracking
CREATE TABLE IF NOT EXISTS isp_cpe_inventory (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  serial_no TEXT NOT NULL,
  mac_address TEXT,
  device_type TEXT NOT NULL DEFAULT 'ONT'
    CHECK (device_type IN ('ONT', 'ROUTER', 'CPE_RADIO', 'AP', 'MESH_NODE')),
  vendor_model TEXT NOT NULL,
  unit_cost_minor INTEGER NOT NULL DEFAULT 0 CHECK (unit_cost_minor >= 0),
  status TEXT NOT NULL DEFAULT 'IN_STOCK'
    CHECK (status IN ('IN_STOCK', 'ASSIGNED', 'FAULTY', 'RMA', 'RETIRED')),
  subscriber_id TEXT,
  assigned_at TEXT,
  warranty_expiry TEXT,
  notes TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, serial_no),
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_isp_cpe_biz_status
  ON isp_cpe_inventory (business_id, status, device_type, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_isp_cpe_sub
  ON isp_cpe_inventory (business_id, subscriber_id);

CREATE TABLE IF NOT EXISTS isp_cpe_movements (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  cpe_id TEXT NOT NULL,
  subscriber_id TEXT,
  movement_type TEXT NOT NULL
    CHECK (movement_type IN ('STOCK_IN', 'ASSIGN', 'RETURN', 'FAULT', 'RMA', 'RETIRE')),
  unit_cost_minor INTEGER NOT NULL DEFAULT 0 CHECK (unit_cost_minor >= 0),
  journal_id TEXT,
  notes TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_isp_cpe_moves_cpe
  ON isp_cpe_movements (business_id, cpe_id, created_at DESC);

-- 6. Subscriber Invoices (Installation + Recurring)
CREATE TABLE IF NOT EXISTS isp_invoices (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  invoice_no TEXT NOT NULL,
  subscriber_id TEXT NOT NULL,
  plan_id TEXT NOT NULL,
  period_ym TEXT NOT NULL,
  issue_date TEXT NOT NULL,
  due_date TEXT NOT NULL,
  invoice_kind TEXT NOT NULL DEFAULT 'RECURRING'
    CHECK (invoice_kind IN ('RECURRING', 'INSTALLATION', 'COMBINED', 'CPE_SALE')),
  subtotal_minor INTEGER NOT NULL DEFAULT 0 CHECK (subtotal_minor >= 0),
  installation_minor INTEGER NOT NULL DEFAULT 0 CHECK (installation_minor >= 0),
  recurring_minor INTEGER NOT NULL DEFAULT 0 CHECK (recurring_minor >= 0),
  tax_minor INTEGER NOT NULL DEFAULT 0 CHECK (tax_minor >= 0),
  excise_minor INTEGER NOT NULL DEFAULT 0 CHECK (excise_minor >= 0),
  total_minor INTEGER NOT NULL DEFAULT 0 CHECK (total_minor >= 0),
  credited_minor INTEGER NOT NULL DEFAULT 0 CHECK (credited_minor >= 0),
  paid_minor INTEGER NOT NULL DEFAULT 0 CHECK (paid_minor >= 0),
  balance_minor INTEGER NOT NULL DEFAULT 0 CHECK (balance_minor >= 0),
  deferred_schedule_id TEXT,
  status TEXT NOT NULL DEFAULT 'OPEN'
    CHECK (status IN ('OPEN', 'PARTIAL', 'PAID', 'CREDITED', 'VOID')),
  journal_id TEXT,
  notes TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, invoice_no),
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_isp_invoices_biz_period
  ON isp_invoices (business_id, period_ym DESC, status, due_date ASC);

CREATE INDEX IF NOT EXISTS idx_isp_invoices_sub
  ON isp_invoices (business_id, subscriber_id, issue_date DESC);

-- 7. Deferred Revenue Schedules (2300 -> 4035)
CREATE TABLE IF NOT EXISTS isp_deferred_schedules (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  invoice_id TEXT NOT NULL,
  subscriber_id TEXT NOT NULL,
  plan_id TEXT NOT NULL,
  total_deferred_minor INTEGER NOT NULL CHECK (total_deferred_minor >= 0),
  recognized_minor INTEGER NOT NULL DEFAULT 0 CHECK (recognized_minor >= 0),
  remaining_minor INTEGER NOT NULL DEFAULT 0 CHECK (remaining_minor >= 0),
  period_count INTEGER NOT NULL DEFAULT 1 CHECK (period_count >= 1),
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  deferred_account_code TEXT NOT NULL DEFAULT '2300',
  revenue_account_code TEXT NOT NULL DEFAULT '4035',
  status TEXT NOT NULL DEFAULT 'ACTIVE'
    CHECK (status IN ('ACTIVE', 'COMPLETED', 'CANCELLED')),
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_isp_def_sched_biz
  ON isp_deferred_schedules (business_id, status, start_date DESC);

CREATE TABLE IF NOT EXISTS isp_deferred_schedule_lines (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  schedule_id TEXT NOT NULL,
  line_seq INTEGER NOT NULL,
  release_date TEXT NOT NULL,
  period_ym TEXT NOT NULL,
  amount_minor INTEGER NOT NULL CHECK (amount_minor >= 0),
  status TEXT NOT NULL DEFAULT 'PENDING'
    CHECK (status IN ('PENDING', 'RECOGNIZED', 'CANCELLED')),
  journal_id TEXT,
  recognized_at TEXT,
  UNIQUE (schedule_id, line_seq)
);

CREATE INDEX IF NOT EXISTS idx_isp_def_lines_due
  ON isp_deferred_schedule_lines (business_id, status, release_date ASC);

-- 8. Subscriber Payments
CREATE TABLE IF NOT EXISTS isp_payments (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  receipt_no TEXT NOT NULL,
  invoice_id TEXT NOT NULL,
  subscriber_id TEXT NOT NULL,
  payment_date TEXT NOT NULL,
  amount_minor INTEGER NOT NULL CHECK (amount_minor > 0),
  payment_method TEXT NOT NULL DEFAULT 'mpesa'
    CHECK (payment_method IN ('mpesa', 'cash', 'bank')),
  payment_reference TEXT,
  journal_id TEXT,
  notes TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_isp_payments_biz_date
  ON isp_payments (business_id, payment_date DESC, created_at DESC);

-- 9. Vendor-Agnostic Hotspot Provisioning Webhooks & Vouchers (MikroTik / RADIUS bridge)
CREATE TABLE IF NOT EXISTS isp_hotspot_webhooks (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  endpoint_name TEXT NOT NULL,
  webhook_url TEXT NOT NULL,
  target_protocol TEXT NOT NULL DEFAULT 'GENERIC_WEBHOOK'
    CHECK (target_protocol IN ('GENERIC_WEBHOOK', 'MIKROTIK_BRIDGE', 'RADIUS_BRIDGE')),
  signing_secret_value TEXT NOT NULL,
  signing_secret_hint TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  last_dispatched_at TEXT,
  last_status_code INTEGER,
  notes TEXT,
  updated_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, branch_id, endpoint_name)
);

CREATE INDEX IF NOT EXISTS idx_isp_webhooks_biz
  ON isp_hotspot_webhooks (business_id, branch_id, active);

CREATE TABLE IF NOT EXISTS isp_hotspot_vouchers (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  batch_code TEXT NOT NULL,
  voucher_code TEXT NOT NULL,
  plan_id TEXT,
  profile_name TEXT NOT NULL,
  duration_minutes INTEGER NOT NULL DEFAULT 60 CHECK (duration_minutes >= 1),
  data_cap_mb INTEGER NOT NULL DEFAULT 0 CHECK (data_cap_mb >= 0),
  price_minor INTEGER NOT NULL DEFAULT 0 CHECK (price_minor >= 0),
  tax_minor INTEGER NOT NULL DEFAULT 0 CHECK (tax_minor >= 0),
  total_minor INTEGER NOT NULL DEFAULT 0 CHECK (total_minor >= 0),
  payment_method TEXT NOT NULL DEFAULT 'mpesa'
    CHECK (payment_method IN ('mpesa', 'cash', 'bank')),
  status TEXT NOT NULL DEFAULT 'UNUSED'
    CHECK (status IN ('UNUSED', 'ACTIVE', 'EXPIRED', 'REVOKED')),
  activated_at TEXT,
  expires_at TEXT,
  journal_id TEXT,
  batch_idempotency_key TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (business_id, voucher_code)
);

CREATE INDEX IF NOT EXISTS idx_isp_vouchers_biz_batch
  ON isp_hotspot_vouchers (business_id, batch_code, status, created_at DESC);

CREATE TABLE IF NOT EXISTS isp_hotspot_webhook_deliveries (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  webhook_id TEXT NOT NULL,
  event_type TEXT NOT NULL
    CHECK (event_type IN ('voucher.provision', 'voucher.revoke', 'subscriber.suspend', 'subscriber.activate')),
  delivery_id TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  signature_header TEXT NOT NULL,
  timestamp_iso TEXT NOT NULL,
  delivery_status TEXT NOT NULL DEFAULT 'SIGNED_READY'
    CHECK (delivery_status IN ('SIGNED_READY', 'SENT', 'FAILED')),
  http_status INTEGER,
  response_snippet TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_isp_deliveries_biz
  ON isp_hotspot_webhook_deliveries (business_id, created_at DESC);

-- 10. Service Tickets with Service Levels (SLA)
CREATE TABLE IF NOT EXISTS isp_service_tickets (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  ticket_no TEXT NOT NULL,
  subscriber_id TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'LOS_RED_LIGHT'
    CHECK (category IN ('LOS_RED_LIGHT', 'SLOW_SPEED', 'NO_AUTH', 'BILLING', 'INSTALLATION', 'CPE_FAULT', 'OTHER')),
  priority TEXT NOT NULL DEFAULT 'MEDIUM'
    CHECK (priority IN ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL')),
  subject TEXT NOT NULL,
  description TEXT,
  sla_response_mins INTEGER NOT NULL DEFAULT 60 CHECK (sla_response_mins >= 1),
  sla_resolution_hours INTEGER NOT NULL DEFAULT 24 CHECK (sla_resolution_hours >= 1),
  opened_at TEXT NOT NULL,
  first_response_at TEXT,
  resolved_at TEXT,
  response_breached INTEGER NOT NULL DEFAULT 0,
  resolution_breached INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'OPEN'
    CHECK (status IN ('OPEN', 'IN_PROGRESS', 'RESOLVED', 'CLOSED')),
  assigned_to TEXT,
  resolution_notes TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, ticket_no),
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_isp_tickets_biz_status
  ON isp_service_tickets (business_id, status, priority, opened_at DESC);

-- 11. Network Outage Logging & Automatic Customer Credits
CREATE TABLE IF NOT EXISTS isp_outages (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  outage_no TEXT NOT NULL,
  node_zone TEXT NOT NULL,
  plan_id TEXT,
  title TEXT NOT NULL,
  root_cause TEXT,
  started_at TEXT NOT NULL,
  ended_at TEXT NOT NULL,
  duration_minutes INTEGER NOT NULL CHECK (duration_minutes >= 0),
  credit_threshold_mins INTEGER NOT NULL DEFAULT 60 CHECK (credit_threshold_mins >= 0),
  credit_multiplier_bps INTEGER NOT NULL DEFAULT 10000 CHECK (credit_multiplier_bps >= 0),
  affected_subscribers_count INTEGER NOT NULL DEFAULT 0,
  total_credits_minor INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'RESOLVED_CREDITED'
    CHECK (status IN ('OPEN', 'RESOLVED_CREDITED', 'RESOLVED_NO_CREDIT')),
  notes TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, outage_no),
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_isp_outages_biz
  ON isp_outages (business_id, started_at DESC);

CREATE TABLE IF NOT EXISTS isp_outage_credits (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  outage_id TEXT NOT NULL,
  subscriber_id TEXT NOT NULL,
  invoice_id TEXT,
  plan_recurring_minor INTEGER NOT NULL DEFAULT 0,
  outage_minutes INTEGER NOT NULL DEFAULT 0,
  credit_minor INTEGER NOT NULL DEFAULT 0,
  journal_id TEXT,
  status TEXT NOT NULL DEFAULT 'ISSUED_CREDIT'
    CHECK (status IN ('APPLIED_INVOICE', 'ISSUED_CREDIT')),
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_isp_outage_credits_outage
  ON isp_outage_credits (business_id, outage_id);

-- 12. Network Utilisation & Cost Inputs
CREATE TABLE IF NOT EXISTS isp_network_utilisation_logs (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  period_ym TEXT NOT NULL,
  recorded_date TEXT NOT NULL,
  pop_node TEXT NOT NULL,
  capacity_mbps INTEGER NOT NULL CHECK (capacity_mbps > 0),
  peak_throughput_mbps INTEGER NOT NULL DEFAULT 0 CHECK (peak_throughput_mbps >= 0),
  avg_throughput_mbps INTEGER NOT NULL DEFAULT 0 CHECK (avg_throughput_mbps >= 0),
  active_sessions INTEGER NOT NULL DEFAULT 0 CHECK (active_sessions >= 0),
  upstream_bandwidth_cost_minor INTEGER NOT NULL DEFAULT 0 CHECK (upstream_bandwidth_cost_minor >= 0),
  tower_opex_minor INTEGER NOT NULL DEFAULT 0 CHECK (tower_opex_minor >= 0),
  notes TEXT,
  idempotency_key TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_isp_utilisation_biz_period
  ON isp_network_utilisation_logs (business_id, period_ym DESC, recorded_date DESC);
