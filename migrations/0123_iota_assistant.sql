-- Iota assistant: conversation history and actions waiting for the person's approval.
-- owner_key separates the account holder from each staff member of the same business.
CREATE TABLE IF NOT EXISTS iota_conversations (
  id TEXT PRIMARY KEY,
  uid TEXT NOT NULL,
  owner_key TEXT NOT NULL,
  mode TEXT NOT NULL,
  title TEXT NOT NULL,
  updated INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_iota_conversations_owner ON iota_conversations (owner_key, updated);
CREATE INDEX IF NOT EXISTS idx_iota_conversations_uid ON iota_conversations (uid);

CREATE TABLE IF NOT EXISTS iota_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  conversation_id TEXT NOT NULL,
  uid TEXT NOT NULL,
  role TEXT NOT NULL,
  text TEXT NOT NULL,
  created INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_iota_messages_conversation ON iota_messages (conversation_id, id);
CREATE INDEX IF NOT EXISTS idx_iota_messages_uid ON iota_messages (uid);

CREATE TABLE IF NOT EXISTS iota_actions (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL,
  uid TEXT NOT NULL,
  owner_key TEXT NOT NULL,
  kind TEXT NOT NULL,
  args TEXT NOT NULL,
  summary TEXT NOT NULL,
  status TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_iota_actions_conversation ON iota_actions (conversation_id);
CREATE INDEX IF NOT EXISTS idx_iota_actions_uid ON iota_actions (uid);
