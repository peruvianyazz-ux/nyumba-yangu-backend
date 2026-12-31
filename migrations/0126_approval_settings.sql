-- Till approvals (A-4). approval_grants comes from 0091.
ALTER TABLE approval_grants ADD COLUMN amount_minor INTEGER;
CREATE TABLE IF NOT EXISTS approval_settings (
  business_id TEXT NOT NULL,
  action TEXT NOT NULL,
  required INTEGER NOT NULL DEFAULT 0,
  above_minor INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (business_id, action)
);
