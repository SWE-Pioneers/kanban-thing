CREATE TABLE IF NOT EXISTS board_role_policies (
  board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('editor', 'viewer')),
  action TEXT NOT NULL,
  allowed INTEGER NOT NULL DEFAULT 1,
  own_only INTEGER NOT NULL DEFAULT 0,
  assigned_only INTEGER NOT NULL DEFAULT 0,
  allowed_columns_json TEXT NOT NULL DEFAULT '[]',
  updated_at TEXT NOT NULL,
  PRIMARY KEY (board_id, role, action)
);

CREATE INDEX IF NOT EXISTS board_role_policies_board_idx ON board_role_policies(board_id);
