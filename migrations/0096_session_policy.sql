-- Session policy (step 2). Additive only.
-- Business device session length, set by the IT admin or owner. Default 30 days (720 hours).
CREATE TABLE IF NOT EXISTS business_security_settings (
  business_id TEXT PRIMARY KEY,
  device_session_hours INTEGER NOT NULL DEFAULT 720 CHECK (device_session_hours IN (24, 168, 720, 2160)),
  updated_at TEXT NOT NULL,
  updated_by TEXT NOT NULL
);
-- Idle tracking. last_active_sec is NULL for sessions created before this migration; they are not treated as idle.
ALTER TABLE sessions ADD COLUMN last_active_sec INTEGER;
-- 'normal' is the default so existing consumer sessions keep the one-hour idle limit.
-- Business sign-in sets 'high' (30 minutes); a role sign-in sets the tier of that role.
ALTER TABLE sessions ADD COLUMN risk_tier TEXT NOT NULL DEFAULT 'normal' CHECK (risk_tier IN ('high', 'normal'));
