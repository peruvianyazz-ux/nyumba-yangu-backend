-- Owner-only group consolidation setting (additive only).
-- One row per business. Default is off: no consolidation unless the owner turns it on.
-- Only the account owner may write this table (enforced by the route, not by a role label).

CREATE TABLE IF NOT EXISTS business_group_settings (
  business_id TEXT PRIMARY KEY,
  consolidation_enabled INTEGER NOT NULL DEFAULT 0 CHECK (consolidation_enabled IN (0, 1)),
  updated_by TEXT,
  updated_at TEXT NOT NULL
);
