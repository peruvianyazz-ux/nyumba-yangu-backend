-- Migration 0091: Iota unified AI assistant (tenant-isolated threads, messages, and approval-gated action proposals).
-- Recovery note: Additive-only tables; safe to drop iota_action_proposals, iota_messages, and iota_threads if rolling back Iota before production traffic.

CREATE TABLE IF NOT EXISTS iota_threads (
  id TEXT PRIMARY KEY,
  experience TEXT NOT NULL CHECK (experience IN ('business', 'household', 'platform_admin')),
  tenant_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  title TEXT NOT NULL,
  provider TEXT NOT NULL DEFAULT 'gemini',
  model TEXT NOT NULL,
  last_interaction_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_iota_threads_scope
  ON iota_threads (experience, tenant_id, user_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS iota_messages (
  id TEXT PRIMARY KEY,
  thread_id TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'tool')),
  content TEXT NOT NULL,
  tool_calls_json TEXT,
  pending_actions_json TEXT,
  provider_interaction_id TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_iota_messages_thread
  ON iota_messages (thread_id, tenant_id, created_at ASC);

CREATE TABLE IF NOT EXISTS iota_action_proposals (
  id TEXT PRIMARY KEY,
  thread_id TEXT NOT NULL,
  experience TEXT NOT NULL CHECK (experience IN ('business', 'household', 'platform_admin')),
  tenant_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  action_type TEXT NOT NULL,
  title TEXT NOT NULL,
  summary TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'confirmed', 'rejected', 'executed', 'failed')),
  result_json TEXT,
  created_at TEXT NOT NULL,
  decided_at TEXT,
  decided_by TEXT
);

CREATE INDEX IF NOT EXISTS idx_iota_actions_scope
  ON iota_action_proposals (thread_id, tenant_id, status, created_at DESC);
