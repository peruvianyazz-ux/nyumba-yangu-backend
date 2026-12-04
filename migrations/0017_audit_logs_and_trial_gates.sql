-- 0017: 30-day Growth trial & downgrade tracking, paused staff status, STK payment_purpose & failed STK logs,
-- mandatory lifetime founding flag on vendor overrides, and immutable admin audit logs

ALTER TABLE shop_staff ADD COLUMN status TEXT NOT NULL DEFAULT 'active';

ALTER TABLE mpesa_payments ADD COLUMN payment_purpose TEXT NOT NULL DEFAULT 'AD_PROMOTION';

ALTER TABLE subscription_payments ADD COLUMN payment_purpose TEXT NOT NULL DEFAULT 'SUBSCRIPTION';

ALTER TABLE vendor_subscription_overrides ADD COLUMN lifetime_founding INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS admin_audit_logs (
  id TEXT PRIMARY KEY,
  actor_uid TEXT NOT NULL,
  actor_username TEXT NOT NULL,
  action TEXT NOT NULL,
  target_uid TEXT,
  target_username TEXT,
  reference TEXT,
  reason TEXT,
  amount_kes INTEGER,
  details TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_admin_audit_created ON admin_audit_logs (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_admin_audit_target ON admin_audit_logs (target_uid, created_at DESC);

CREATE TABLE IF NOT EXISTS failed_stk_logs (
  id TEXT PRIMARY KEY,
  checkout_request_id TEXT,
  owner_uid TEXT NOT NULL,
  username TEXT,
  shop_name TEXT,
  payment_purpose TEXT NOT NULL,
  phone TEXT NOT NULL,
  amount_kes INTEGER NOT NULL,
  result_code INTEGER,
  error_message TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_failed_stk_created ON failed_stk_logs (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_failed_stk_purpose ON failed_stk_logs (payment_purpose, created_at DESC);
