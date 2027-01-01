ALTER TABLE users ADD COLUMN locked_at TEXT;
ALTER TABLE users ADD COLUMN locked_reason TEXT;

CREATE TABLE IF NOT EXISTS user_api_tokens (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  agent_name TEXT NOT NULL,
  label TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  token_prefix TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  last_used_at TEXT,
  revoked_at TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS user_api_tokens_user_idx ON user_api_tokens (user_id, revoked_at);
CREATE INDEX IF NOT EXISTS user_api_tokens_hash_idx ON user_api_tokens (token_hash);
