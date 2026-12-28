-- KanbanThing portable schema — PostgreSQL dialect
-- 100% schema parity with migrations/sqlite/0001_init.sql

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin')),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS boards (
  id TEXT PRIMARY KEY,
  owner_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  name TEXT NOT NULL DEFAULT 'Untitled Board',
  visibility TEXT NOT NULL DEFAULT 'link' CHECK (visibility IN ('private', 'link', 'public')),
  password_hash TEXT,
  brief TEXT,
  view_token TEXT UNIQUE,
  expires_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS board_members (
  board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'editor' CHECK (role IN ('owner', 'editor', 'viewer')),
  created_at TEXT NOT NULL,
  PRIMARY KEY (board_id, user_id)
);

CREATE TABLE IF NOT EXISTS columns (
  id TEXT PRIMARY KEY,
  board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  position INTEGER NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS cards (
  id TEXT PRIMARY KEY,
  column_id TEXT NOT NULL REFERENCES columns(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT,
  color TEXT,
  due_date TEXT,
  position INTEGER NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS card_history (
  id TEXT PRIMARY KEY,
  card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
  from_column TEXT NOT NULL,
  to_column TEXT NOT NULL,
  timestamp TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS board_events (
  id TEXT PRIMARY KEY,
  board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
  actor_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  actor_name TEXT NOT NULL,
  entity_type TEXT NOT NULL CHECK (entity_type IN ('board', 'column', 'card', 'member')),
  entity_id TEXT,
  action TEXT NOT NULL,
  summary TEXT NOT NULL,
  diff_json TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS tags (
  id TEXT PRIMARY KEY,
  board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  color TEXT
);

CREATE TABLE IF NOT EXISTS card_tags (
  card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
  tag_id TEXT NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
  PRIMARY KEY (card_id, tag_id)
);

CREATE TABLE IF NOT EXISTS global_stats (
  id INTEGER PRIMARY KEY DEFAULT 1,
  boards_created INTEGER NOT NULL DEFAULT 0,
  cards_created INTEGER NOT NULL DEFAULT 0,
  cards_moved INTEGER NOT NULL DEFAULT 0,
  last_updated TEXT NOT NULL
);

INSERT INTO global_stats (id, boards_created, cards_created, cards_moved, last_updated)
VALUES (1, 0, 0, 0, '1970-01-01T00:00:00.000Z')
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS cli_usage (
  day TEXT PRIMARY KEY,
  checks INTEGER NOT NULL DEFAULT 0
);

-- Indexes
CREATE INDEX IF NOT EXISTS boards_owner_id_idx ON boards (owner_id);
CREATE INDEX IF NOT EXISTS boards_view_token_idx ON boards (view_token) WHERE view_token IS NOT NULL;
CREATE INDEX IF NOT EXISTS board_members_user_id_idx ON board_members (user_id);
CREATE INDEX IF NOT EXISTS columns_board_id_idx ON columns (board_id);
CREATE INDEX IF NOT EXISTS cards_column_id_idx ON cards (column_id);
CREATE INDEX IF NOT EXISTS card_history_card_id_idx ON card_history (card_id);
CREATE INDEX IF NOT EXISTS board_events_board_created_idx ON board_events (board_id, created_at DESC);
CREATE INDEX IF NOT EXISTS sessions_token_hash_idx ON sessions (token_hash);
CREATE INDEX IF NOT EXISTS sessions_user_id_idx ON sessions (user_id);
CREATE INDEX IF NOT EXISTS tags_board_id_idx ON tags (board_id);
