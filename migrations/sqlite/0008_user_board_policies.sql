CREATE TABLE IF NOT EXISTS board_user_policies (
  board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  action TEXT NOT NULL,
  allowed INTEGER NOT NULL,
  own_only INTEGER NOT NULL DEFAULT 0,
  assigned_only INTEGER NOT NULL DEFAULT 0,
  allowed_columns_json TEXT NOT NULL DEFAULT '[]',
  updated_at TEXT NOT NULL,
  PRIMARY KEY (board_id, user_id, action)
);
