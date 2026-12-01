-- Zero-Knowledge E2EE Vault & R2 Binary File Metadata Schema
-- Single-row per-user encrypted vault table keeps D1 writes O(1) at 50,000-user scale.

CREATE TABLE IF NOT EXISTS encrypted_vaults (
  user_id TEXT PRIMARY KEY,
  vault_salt TEXT NOT NULL,
  wrapped_dek_pw TEXT NOT NULL,
  wrapped_dek_recovery TEXT NOT NULL,
  vault_ciphertext TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS encrypted_files (
  file_id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  r2_key TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  mime_type TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_encrypted_files_user
  ON encrypted_files(user_id, created_at DESC);
