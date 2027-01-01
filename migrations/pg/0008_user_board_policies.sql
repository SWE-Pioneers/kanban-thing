CREATE TABLE IF NOT EXISTS board_user_policies (
  board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  action TEXT NOT NULL,
  allowed BOOLEAN NOT NULL,
  own_only BOOLEAN NOT NULL DEFAULT FALSE,
  assigned_only BOOLEAN NOT NULL DEFAULT FALSE,
  allowed_columns_json TEXT NOT NULL DEFAULT '[]',
  updated_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (board_id, user_id, action)
);
