-- KanbanThing team features migration — SQLite / Cloudflare D1 dialect
-- 100% schema parity with migrations/pg/0002_team_features.sql
-- No PRAGMA or BEGIN/COMMIT statements for Cloudflare D1 compatibility.

ALTER TABLE users ADD COLUMN phone TEXT;
ALTER TABLE users ADD COLUMN phone_verified INTEGER NOT NULL DEFAULT 0;
CREATE UNIQUE INDEX IF NOT EXISTS users_phone_unique_idx ON users(phone) WHERE phone IS NOT NULL;

ALTER TABLE cards ADD COLUMN assignees_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE cards ADD COLUMN links_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE cards ADD COLUMN images_json TEXT NOT NULL DEFAULT '[]';

-- Expand board_events.entity_type CHECK constraint to include 'note'
CREATE TABLE board_events_new (
  id TEXT PRIMARY KEY,
  board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
  actor_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  actor_name TEXT NOT NULL,
  entity_type TEXT NOT NULL CHECK (entity_type IN ('board', 'column', 'card', 'member', 'note')),
  entity_id TEXT,
  action TEXT NOT NULL,
  summary TEXT NOT NULL,
  diff_json TEXT,
  created_at TEXT NOT NULL
);

INSERT INTO board_events_new (id, board_id, actor_id, actor_name, entity_type, entity_id, action, summary, diff_json, created_at)
SELECT id, board_id, actor_id, actor_name, entity_type, entity_id, action, summary, diff_json, created_at
FROM board_events;

DROP TABLE board_events;
ALTER TABLE board_events_new RENAME TO board_events;
CREATE INDEX IF NOT EXISTS board_events_board_created_idx ON board_events (board_id, created_at DESC);

CREATE TABLE IF NOT EXISTS otp_requests (
  id TEXT PRIMARY KEY,
  phone TEXT NOT NULL,
  email TEXT NOT NULL,
  name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  admin_code TEXT NOT NULL,
  purpose TEXT NOT NULL DEFAULT 'register',
  attempts INTEGER NOT NULL DEFAULT 0,
  expires_at TEXT NOT NULL,
  consumed_at TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS otp_requests_created_idx ON otp_requests(created_at DESC);
CREATE INDEX IF NOT EXISTS otp_requests_phone_idx ON otp_requests(phone);

CREATE TABLE IF NOT EXISTS board_notes (
  id TEXT PRIMARY KEY,
  board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
  card_id TEXT REFERENCES cards(id) ON DELETE SET NULL,
  author_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  author_name TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  tagged_user_ids_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS board_notes_board_created_idx ON board_notes(board_id, created_at DESC);

CREATE TABLE IF NOT EXISTS board_notifications (
  id TEXT PRIMARY KEY,
  board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  actor_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  actor_name TEXT NOT NULL,
  source_type TEXT NOT NULL,
  source_id TEXT NOT NULL,
  message TEXT NOT NULL,
  read_at TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS board_notifications_user_unread_idx ON board_notifications(user_id, read_at, board_id);
