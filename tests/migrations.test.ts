import { afterEach, describe, expect, it } from 'vitest'
import { createNodeSqliteDriver } from '@server/db/adapters/node-sqlite'
import {
  getPgInitSql,
  getPgMigrationSqls,
  getSqliteInitSql,
  getSqliteMigrationSqls,
  resolveSqlitePath,
  runSqliteMigration,
} from '@server/db/migrate'
import {
  splitSqlStatements,
  translatePlaceholdersToPg,
  type SqlDriver,
} from '@server/db/sql-driver'

const EXPECTED_INIT_TABLES = [
  'board_events',
  'board_members',
  'boards',
  'card_history',
  'card_tags',
  'cards',
  'cli_usage',
  'columns',
  'global_stats',
  'sessions',
  'tags',
  'users',
] as const

const EXPECTED_ALL_TABLES = [
  'board_events',
  'board_members',
  'board_notes',
  'board_notifications',
  'board_role_policies',
  'board_user_policies',
  'boards',
  'card_history',
  'card_tags',
  'cards',
  'cli_usage',
  'columns',
  'global_stats',
  'otp_requests',
  'push_subscriptions',
  'sessions',
  'tags',
  'user_api_tokens',
  'users',
] as const

function extractSchemaFromMigrations(sqls: string[]): {
  tables: Record<string, string[]>
  indexes: string[]
  boardEventsAllowsNote: boolean
} {
  const tables: Record<string, string[]> = {}
  const indexSet = new Set<string>()
  let boardEventsAllowsNote = false

  for (const sql of sqls) {
    for (const statement of splitSqlStatements(sql)) {
      const createTableMatch = statement.match(
        /^CREATE\s+TABLE(?:\s+IF\s+NOT\s+EXISTS)?\s+([a-z_]+)\s*\(([\s\S]*)\)$/i
      )
      if (createTableMatch) {
        const tableName = createTableMatch[1].toLowerCase()
        const body = createTableMatch[2]
        const cols = body
          .split('\n')
          .map((line) => line.trim())
          .filter((line) => line.length > 0)
          .filter((line) => !/^(PRIMARY\s+KEY|FOREIGN\s+KEY|UNIQUE|CHECK|CONSTRAINT)\b/i.test(line))
          .map((line) => line.split(/\s+/)[0].replace(/,$/, '').toLowerCase())
        tables[tableName] = cols

        if (
          (tableName === 'board_events' || tableName === 'board_events_new') &&
          /CHECK\s*\(\s*entity_type\s+IN\s*\([^)]*'note'[^)]*\)\s*\)/i.test(body)
        ) {
          boardEventsAllowsNote = true
        }
        continue
      }

      const addColMatch = statement.match(
        /^ALTER\s+TABLE\s+([a-z_]+)\s+ADD\s+COLUMN\s+(?:IF\s+NOT\s+EXISTS\s+)?([a-z_]+)\b/i
      )
      if (addColMatch) {
        const tableName = addColMatch[1].toLowerCase()
        const colName = addColMatch[2].toLowerCase()
        tables[tableName] = tables[tableName] ?? []
        if (!tables[tableName].includes(colName)) {
          tables[tableName].push(colName)
        }
        continue
      }

      const addConstraintMatch = statement.match(
        /^ALTER\s+TABLE\s+board_events\s+ADD\s+CONSTRAINT\s+[a-z_]+\s+CHECK\s*\(\s*entity_type\s+IN\s*\([^)]*'note'[^)]*\)\s*\)/i
      )
      if (addConstraintMatch) {
        boardEventsAllowsNote = true
        continue
      }

      const dropTableMatch = statement.match(/^DROP\s+TABLE(?:\s+IF\s+EXISTS)?\s+([a-z_]+)$/i)
      if (dropTableMatch) {
        delete tables[dropTableMatch[1].toLowerCase()]
        continue
      }

      const renameTableMatch = statement.match(
        /^ALTER\s+TABLE\s+([a-z_]+)\s+RENAME\s+TO\s+([a-z_]+)$/i
      )
      if (renameTableMatch) {
        const from = renameTableMatch[1].toLowerCase()
        const to = renameTableMatch[2].toLowerCase()
        if (tables[from]) {
          tables[to] = tables[from]
          delete tables[from]
        }
        continue
      }

      const indexMatch = statement.match(
        /^CREATE\s+(?:UNIQUE\s+)?INDEX\s+IF\s+NOT\s+EXISTS\s+([a-z_]+)\b/i
      )
      if (indexMatch) {
        indexSet.add(indexMatch[1].toLowerCase())
      }
    }
  }

  return {
    tables,
    indexes: [...indexSet].sort(),
    boardEventsAllowsNote,
  }
}

describe('Database migrations & dual-dialect SQL parity', () => {
  const openDrivers: SqlDriver[] = []

  const openMemoryDb = () => {
    const driver = createNodeSqliteDriver(':memory:')
    openDrivers.push(driver)
    return driver
  }

  afterEach(async () => {
    while (openDrivers.length > 0) {
      const driver = openDrivers.pop()
      await driver?.close?.()
    }
  })

  it('applies migrations/sqlite/0001_init.sql idempotently twice on :memory: SQLite', async () => {
    const db = openMemoryDb()
    const sql = getSqliteInitSql()

    await db.execScript!(sql)
    await db.execScript!(sql)

    const tableRows = await db.query<{ name: string }>(
      `SELECT name FROM sqlite_master
       WHERE type = 'table' AND name NOT LIKE 'sqlite_%'
       ORDER BY name ASC`
    )
    expect(tableRows.map((r) => r.name)).toEqual([...EXPECTED_INIT_TABLES])

    const statsRows = await db.query<{
      id: number
      boards_created: number
      cards_created: number
      cards_moved: number
    }>('SELECT id, boards_created, cards_created, cards_moved FROM global_stats')
    expect(statsRows).toEqual([
      { id: 1, boards_created: 0, cards_created: 0, cards_moved: 0 },
    ])
  })

  it('applies BOTH 0001_init.sql and 0002_team_features.sql cleanly & idempotently via runSqliteMigration', async () => {
    const db = openMemoryDb()
    const first = await runSqliteMigration(db)
    const second = await runSqliteMigration(db)

    expect(first).toEqual([
      '0001_init.sql',
      '0002_team_features.sql',
      '0003_card_creator.sql',
      '0004_rbac_abac.sql',
      '0005_task_numbers.sql',
      '0006_board_hub_and_covers.sql',
      '0007_api_tokens_and_user_lock.sql',
      '0008_user_board_policies.sql',
      '0009_push_subscriptions.sql',
    ])
    expect(second).toEqual([])

    const tableRows = await db.query<{ name: string }>(
      `SELECT name FROM sqlite_master
       WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name != '_kanban_migrations'
       ORDER BY name ASC`
    )
    expect(tableRows.map((r) => r.name)).toEqual([...EXPECTED_ALL_TABLES])

    // Verify added columns on users & cards exist with expected defaults
    const userCols = (await db.query<{ name: string }>('PRAGMA table_info(users)')).map(
      (c) => c.name
    )
    expect(userCols).toEqual(expect.arrayContaining(['phone', 'phone_verified']))

    const cardCols = (await db.query<{ name: string }>('PRAGMA table_info(cards)')).map(
      (c) => c.name
    )
    expect(cardCols).toEqual(
      expect.arrayContaining([
        'assignees_json',
        'links_json',
        'images_json',
        'created_by_id',
        'created_by_name',
        'task_number',
      ])
    )

    // Verify board_events accepts 'note' without CHECK violation and rejects invalid entity_type
    const now = '2026-01-01T00:00:00.000Z'
    await db.execute(
      `INSERT INTO boards (id, name, visibility, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?)`,
      ['b-note-check', 'Note Check Board', 'link', now, now]
    )
    await expect(
      db.execute(
        `INSERT INTO board_events
          (id, board_id, actor_id, actor_name, entity_type, entity_id, action, summary, created_at)
         VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?)`,
        ['ev-note', 'b-note-check', 'Tester', 'note', 'note-1', 'created', 'Created note', now]
      )
    ).resolves.toMatchObject({ changes: 1 })

    await expect(
      db.execute(
        `INSERT INTO board_events
          (id, board_id, actor_id, actor_name, entity_type, entity_id, action, summary, created_at)
         VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?)`,
        ['ev-bad', 'b-note-check', 'Tester', 'invalid_type', 'x', 'created', 'Bad', now]
      )
    ).rejects.toThrow()
  })

  it('keeps SQLite migrations Cloudflare D1-compatible (zero PRAGMA or BEGIN/COMMIT statements)', () => {
    const sqliteSqls = getSqliteMigrationSqls()
    expect(sqliteSqls.length).toBeGreaterThanOrEqual(2)
    for (const sql of sqliteSqls) {
      for (const statement of splitSqlStatements(sql)) {
        expect(statement).not.toMatch(/^\s*PRAGMA\b/i)
        expect(statement).not.toMatch(/^\s*(BEGIN|COMMIT|ROLLBACK)\b/i)
      }
    }
  })

  it('enforces ON DELETE CASCADE across boards -> columns, cards, card_history, board_events, board_members, board_notes, board_notifications', async () => {
    const db = openMemoryDb()
    await runSqliteMigration(db)

    const now = '2026-01-01T00:00:00.000Z'
    await db.execute(
      'INSERT INTO users (id, email, name, phone, phone_verified, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      ['u-1', 'owner@example.com', 'Owner', '+218910000001', 1, 'hash', 'admin', now]
    )
    await db.execute(
      `INSERT INTO boards (id, owner_id, name, visibility, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      ['b-1', 'u-1', 'Cascade Board', 'private', now, now]
    )
    await db.execute(
      'INSERT INTO board_members (board_id, user_id, role, created_at) VALUES (?, ?, ?, ?)',
      ['b-1', 'u-1', 'owner', now]
    )
    await db.execute(
      'INSERT INTO columns (id, board_id, name, position, created_at) VALUES (?, ?, ?, ?, ?)',
      ['col-1', 'b-1', 'To Do', 0, now]
    )
    await db.execute(
      'INSERT INTO cards (id, column_id, title, position, created_at) VALUES (?, ?, ?, ?, ?)',
      ['card-1', 'col-1', 'Task 1', 0, now]
    )
    await db.execute(
      'INSERT INTO card_history (id, card_id, from_column, to_column, timestamp) VALUES (?, ?, ?, ?, ?)',
      ['ch-1', 'card-1', 'Backlog', 'To Do', now]
    )
    await db.execute(
      `INSERT INTO board_events
        (id, board_id, actor_id, actor_name, entity_type, entity_id, action, summary, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ['ev-1', 'b-1', 'u-1', 'Owner', 'note', 'note-1', 'created', 'Created note', now]
    )
    await db.execute(
      `INSERT INTO board_notes
        (id, board_id, card_id, author_id, author_name, title, body, tagged_user_ids_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ['note-1', 'b-1', 'card-1', 'u-1', 'Owner', 'Kickoff', 'Details', '[]', now, now]
    )
    await db.execute(
      `INSERT INTO board_notifications
        (id, board_id, user_id, actor_id, actor_name, source_type, source_id, message, read_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)`,
      ['notif-1', 'b-1', 'u-1', 'u-1', 'Owner', 'note', 'note-1', 'Tagged you', now]
    )
    await db.execute(
      'INSERT INTO tags (id, board_id, name, color) VALUES (?, ?, ?, ?)',
      ['tag-1', 'b-1', 'Urgent', '#ff0000']
    )
    await db.execute(
      'INSERT INTO card_tags (card_id, tag_id) VALUES (?, ?)',
      ['card-1', 'tag-1']
    )

    // Deleting a linked card sets board_notes.card_id to NULL rather than deleting the note
    await db.execute('DELETE FROM cards WHERE id = ?', ['card-1'])
    const noteAfterCardDelete = await db.queryOne<{ card_id: string | null }>(
      'SELECT card_id FROM board_notes WHERE id = ?',
      ['note-1']
    )
    expect(noteAfterCardDelete).toEqual({ card_id: null })

    await db.execute('DELETE FROM boards WHERE id = ?', ['b-1'])

    const countIn = async (table: string) => {
      const row = await db.queryOne<{ c: number }>(`SELECT COUNT(*) AS c FROM ${table}`)
      return Number(row?.c ?? 0)
    }

    expect(await countIn('boards')).toBe(0)
    expect(await countIn('columns')).toBe(0)
    expect(await countIn('cards')).toBe(0)
    expect(await countIn('card_history')).toBe(0)
    expect(await countIn('board_events')).toBe(0)
    expect(await countIn('board_members')).toBe(0)
    expect(await countIn('board_notes')).toBe(0)
    expect(await countIn('board_notifications')).toBe(0)
    expect(await countIn('tags')).toBe(0)
    expect(await countIn('card_tags')).toBe(0)
    // Owner user must survive board deletion
    expect(await countIn('users')).toBe(1)
  })

  it('maintains 100% table, column, index, and CHECK parity between SQLite and PostgreSQL across all migrations', () => {
    // 0001_init.sql parity
    const sqliteInit = extractSchemaFromMigrations([getSqliteInitSql()])
    const pgInit = extractSchemaFromMigrations([getPgInitSql()])
    expect(Object.keys(sqliteInit.tables).sort()).toEqual([...EXPECTED_INIT_TABLES])
    expect(Object.keys(pgInit.tables).sort()).toEqual([...EXPECTED_INIT_TABLES])

    // Full migration stack parity (0001 + 0002)
    const sqliteAll = extractSchemaFromMigrations(getSqliteMigrationSqls())
    const pgAll = extractSchemaFromMigrations(getPgMigrationSqls())

    const sqliteTables = Object.keys(sqliteAll.tables).sort()
    const pgTables = Object.keys(pgAll.tables).sort()

    expect(sqliteTables).toEqual([...EXPECTED_ALL_TABLES])
    expect(pgTables).toEqual(sqliteTables)

    for (const table of sqliteTables) {
      expect(pgAll.tables[table]).toEqual(sqliteAll.tables[table])
    }

    // Explicitly assert new team columns & tables exist in both dialects
    expect(sqliteAll.tables.users).toEqual(expect.arrayContaining(['phone', 'phone_verified']))
    expect(sqliteAll.tables.cards).toEqual(
      expect.arrayContaining(['assignees_json', 'links_json', 'images_json'])
    )
    expect(sqliteAll.tables.otp_requests).toBeDefined()
    expect(sqliteAll.tables.board_notes).toBeDefined()
    expect(sqliteAll.tables.board_notifications).toBeDefined()

    // Both dialects must expand board_events.entity_type CHECK to accept 'note'
    expect(sqliteAll.boardEventsAllowsNote).toBe(true)
    expect(pgAll.boardEventsAllowsNote).toBe(true)

    // Identical indexes across both dialects
    expect(pgAll.indexes).toEqual(sqliteAll.indexes)
    expect(sqliteAll.indexes).toEqual(
      expect.arrayContaining([
        'users_phone_unique_idx',
        'otp_requests_created_idx',
        'otp_requests_phone_idx',
        'board_notes_board_created_idx',
        'board_notifications_user_unread_idx',
      ])
    )
  })

  describe('translatePlaceholdersToPg', () => {
    it('translates positional ? placeholders to $1..$n', () => {
      expect(
        translatePlaceholdersToPg('SELECT * FROM cards WHERE column_id = ? AND position >= ? LIMIT ?')
      ).toBe('SELECT * FROM cards WHERE column_id = $1 AND position >= $2 LIMIT $3')
    })

    it('preserves ? inside single-quoted literals and escaped single quotes', () => {
      const sql = "SELECT 'what? really?' AS q, 'it''s a ? test' AS q2 FROM boards WHERE id = ? AND name = ?"
      expect(translatePlaceholdersToPg(sql)).toBe(
        "SELECT 'what? really?' AS q, 'it''s a ? test' AS q2 FROM boards WHERE id = $1 AND name = $2"
      )
    })

    it('preserves ? inside double-quoted identifiers with escaped quotes', () => {
      const sql = 'SELECT "is_ready?", "a""?""b" FROM "boards" WHERE "id" = ?'
      expect(translatePlaceholdersToPg(sql)).toBe(
        'SELECT "is_ready?", "a""?""b" FROM "boards" WHERE "id" = $1'
      )
    })

    it('preserves ? inside -- line comments and /* block comments */', () => {
      const sql = [
        '-- why is this ? here',
        'SELECT /* ignore ? and ? */ id',
        'FROM boards',
        'WHERE owner_id = ? -- trailing comment ?',
        'AND visibility = ?',
      ].join('\n')

      expect(translatePlaceholdersToPg(sql)).toBe(
        [
          '-- why is this ? here',
          'SELECT /* ignore ? and ? */ id',
          'FROM boards',
          'WHERE owner_id = $1 -- trailing comment ?',
          'AND visibility = $2',
        ].join('\n')
      )
    })
  })

  describe('resolveSqlitePath', () => {
    it('strips sqlite:// and file: prefixes across relative, POSIX, Windows, and memory URLs', () => {
      expect(resolveSqlitePath(undefined)).toBe('./data/kanban.db')
      expect(resolveSqlitePath('')).toBe('./data/kanban.db')
      expect(resolveSqlitePath(':memory:')).toBe(':memory:')
      expect(resolveSqlitePath('sqlite://:memory:')).toBe(':memory:')
      expect(resolveSqlitePath('sqlite://./data/kanban.db')).toBe('./data/kanban.db')
      expect(resolveSqlitePath('sqlite:///var/lib/kanban.db')).toBe('/var/lib/kanban.db')
      expect(resolveSqlitePath('sqlite://E:\\kanban-thing\\data\\smoke.db')).toBe(
        'E:\\kanban-thing\\data\\smoke.db'
      )
      expect(resolveSqlitePath('file:./data/kanban.db')).toBe('./data/kanban.db')
      expect(resolveSqlitePath('file:///var/lib/kanban.db')).toBe('/var/lib/kanban.db')
      expect(resolveSqlitePath('file:///C:/data/kanban.db')).toBe('C:/data/kanban.db')
      expect(resolveSqlitePath('./custom/local.db')).toBe('./custom/local.db')
    })
  })
})
