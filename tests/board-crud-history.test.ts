import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Hono } from 'hono'
import type {
  BoardBriefResult,
  BoardDuplicateResult,
  BoardEvent,
  BoardRead,
  BoardSummaryResult,
} from '@shared/contracts'
import { createApp } from '@server/app'
import { createNodeSqliteDriver } from '@server/db/adapters/node-sqlite'
import { runSqliteMigration } from '@server/db/migrate'
import type { SqlDriver } from '@server/db/sql-driver'

async function rpc<T = unknown>(
  app: Hono,
  fn: string,
  args: Record<string, unknown> = {},
  cookie?: string
): Promise<{ status: number; data: T; body: Record<string, unknown> }> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (cookie) headers.Cookie = cookie
  const res = await app.request(`http://localhost/api/rpc/${fn}`, {
    method: 'POST',
    headers,
    body: JSON.stringify(args),
  })
  const body = (await res.json()) as Record<string, unknown>
  return { status: res.status, data: body.data as T, body }
}

describe('Board CRUD, Lifespans, Cross-Board Isolation, History & Stats', () => {
  let db: SqlDriver
  let app: Hono

  beforeEach(async () => {
    db = createNodeSqliteDriver(':memory:')
    await runSqliteMigration(db)
    app = createApp({
      getDriver: () => db,
      getEnv: () => ({
        CLI_LATEST_VERSION: '1.4.0',
        CLI_MINIMUM_VERSION: '1.0.0',
        CLI_MESSAGE: 'Upgrade available',
      }),
    })
  })

  afterEach(async () => {
    await db.close?.()
  })

  describe('Board lifespans & expiry enforcement', () => {
    it('creates permanent boards (days_param: 0) with null expires_at and timed boards (days_param: 14)', async () => {
      const permanentId = (
        await rpc<string>(app, 'board_create', {
          name_param: 'Permanent',
          days_param: 0,
        })
      ).data
      const permRead = await rpc<BoardRead>(app, 'board_read', { board_id_param: permanentId })
      expect(permRead.data.status).toBe('ok')
      if (permRead.data.status === 'ok') {
        expect(permRead.data.board.expires_at).toBeNull()
      }

      const beforeCreate = Date.now()
      const timedId = (
        await rpc<string>(app, 'board_create', {
          name_param: 'Sprint 14d',
          days_param: 14,
        })
      ).data
      const timedRead = await rpc<BoardRead>(app, 'board_read', { board_id_param: timedId })
      expect(timedRead.data.status).toBe('ok')
      if (timedRead.data.status === 'ok') {
        expect(timedRead.data.board.expires_at).not.toBeNull()
        const deltaDays =
          (Date.parse(timedRead.data.board.expires_at!) - beforeCreate) / 86_400_000
        expect(deltaDays).toBeGreaterThan(13.9)
        expect(deltaDays).toBeLessThan(14.1)
      }
    })

    it('treats expired boards as not_found across read, summary, and history endpoints', async () => {
      const boardId = (
        await rpc<string>(app, 'board_create', { name_param: 'Expiring', days_param: 1 })
      ).data

      await db.execute('UPDATE boards SET expires_at = ? WHERE id = ?', [
        '2020-01-01T00:00:00.000Z',
        boardId,
      ])

      const readRes = await rpc<BoardRead>(app, 'board_read', { board_id_param: boardId })
      expect(readRes.data).toEqual({ status: 'not_found' })

      const summaryRes = await rpc<BoardSummaryResult>(app, 'board_summary', {
        board_id_param: boardId,
      })
      expect(summaryRes.data).toEqual({ status: 'not_found' })

      const historyRes = await app.request(`http://localhost/api/boards/${boardId}/history`)
      expect(historyRes.status).toBe(404)
    })
  })

  describe('Column & card CRUD and strict cross-board isolation', () => {
    it('supports column/card CRUD and prevents cross-board injection, hijacking, and deletion', async () => {
      const boardA = (
        await rpc<string>(app, 'board_create', {
          name_param: 'Board A',
          extra_columns: ['To Do', 'Done'],
        })
      ).data
      const boardB = (
        await rpc<string>(app, 'board_create', {
          name_param: 'Board B',
          extra_columns: ['To Do'],
        })
      ).data

      const readA = await rpc<BoardRead>(app, 'board_read', { board_id_param: boardA })
      const readB = await rpc<BoardRead>(app, 'board_read', { board_id_param: boardB })
      if (readA.data.status !== 'ok' || readB.data.status !== 'ok') {
        throw new Error('expected ok')
      }

      const colA = readA.data.columns.find((c) => c.name === 'To Do')!
      const colB = readB.data.columns.find((c) => c.name === 'To Do')!

      // Create card on Board B
      const cardBId = crypto.randomUUID()
      expect(
        (
          await rpc(app, 'board_save_cards', {
            board_id_param: boardB,
            cards_param: [
              { id: cardBId, column_id: colB.id, title: 'Secret B Card', position: 0 },
            ],
          })
        ).data
      ).toBe('ok')

      // Attempt 1: inject card into Board B's column via Board A's RPC -> forbidden
      expect(
        (
          await rpc(app, 'board_save_cards', {
            board_id_param: boardA,
            cards_param: [
              { id: crypto.randomUUID(), column_id: colB.id, title: 'Injected', position: 0 },
            ],
          })
        ).data
      ).toBe('forbidden')

      // Attempt 2: hijack Board B's card ID into Board A's column -> forbidden
      expect(
        (
          await rpc(app, 'board_save_cards', {
            board_id_param: boardA,
            cards_param: [{ id: cardBId, column_id: colA.id, title: 'Hijacked', position: 0 }],
          })
        ).data
      ).toBe('forbidden')

      // Attempt 3: delete Board B's card via Board A's delete_ids -> Board B's card must survive
      expect(
        (
          await rpc(app, 'board_save_cards', {
            board_id_param: boardA,
            cards_param: [],
            delete_ids: [cardBId],
          })
        ).data
      ).toBe('ok')

      // Attempt 4: hijack Board B's column ID via Board A's board_save_columns -> forbidden
      expect(
        (
          await rpc(app, 'board_save_columns', {
            board_id_param: boardA,
            columns_param: [{ id: colB.id, name: 'Hijacked Col', position: 5 }],
          })
        ).data
      ).toBe('forbidden')

      // Verify Board B is completely untouched
      const verifyB = await rpc<BoardRead>(app, 'board_read', { board_id_param: boardB })
      if (verifyB.data.status !== 'ok') throw new Error('expected ok')
      expect(verifyB.data.cards).toHaveLength(1)
      expect(verifyB.data.cards[0].title).toBe('Secret B Card')
      expect(verifyB.data.columns.find((c) => c.id === colB.id)?.name).toBe('To Do')
    })
  })

  describe('Card move dual history (card_history + board_events) & cursor pagination', () => {
    it('records both card_history and board_events with actor, summary, and diff on card move', async () => {
      // Register user so actor_name is populated
      const regRes = await app.request('http://localhost/api/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'mover@example.com',
          name: 'Dana Mover',
          password: 'Password123!',
        }),
      })
      const cookie = regRes.headers.get('set-cookie')!.split(';')[0]

      const boardId = (
        await rpc<string>(
          app,
          'board_create',
          { name_param: 'History Board', extra_columns: ['To Do', 'Doing', 'Done'] },
          cookie
        )
      ).data

      const initial = await rpc<BoardRead>(app, 'board_read', { board_id_param: boardId }, cookie)
      if (initial.data.status !== 'ok') throw new Error('expected ok')
      const todoCol = initial.data.columns.find((c) => c.name === 'To Do')!
      const doingCol = initial.data.columns.find((c) => c.name === 'Doing')!

      const cardId = crypto.randomUUID()
      await rpc(
        app,
        'board_save_cards',
        {
          board_id_param: boardId,
          cards_param: [{ id: cardId, column_id: todoCol.id, title: 'Ship Release', position: 0 }],
        },
        cookie
      )

      // Move card from To Do -> Doing
      await rpc(
        app,
        'board_save_cards',
        {
          board_id_param: boardId,
          cards_param: [{ id: cardId, column_id: doingCol.id, title: 'Ship Release', position: 0 }],
        },
        cookie
      )

      // 1. Verify card_history via board_read(include_history: true)
      const withHistory = await rpc<BoardRead>(
        app,
        'board_read',
        { board_id_param: boardId, include_history: true },
        cookie
      )
      if (withHistory.data.status !== 'ok') throw new Error('expected ok')
      expect(withHistory.data.card_history).toHaveLength(1)
      expect(withHistory.data.card_history[0]).toMatchObject({
        card_id: cardId,
        from_column: 'To Do',
        to_column: 'Doing',
      })

      // 2. Verify board_events via GET /api/boards/:id/history
      const histRes = await app.request(`http://localhost/api/boards/${boardId}/history`, {
        headers: { Cookie: cookie },
      })
      expect(histRes.status).toBe(200)
      const histBody = (await histRes.json()) as { events: BoardEvent[]; hasMore: boolean }
      const moveEvent = histBody.events.find((e) => e.action === 'moved')
      expect(moveEvent).toBeDefined()
      expect(moveEvent?.actor_name).toBe('Dana Mover')
      expect(moveEvent?.summary).toContain('To Do')
      expect(moveEvent?.summary).toContain('Doing')
      expect(moveEvent?.diff).toEqual({ from_column: 'To Do', to_column: 'Doing' })
    })

    it('paginates /history with limit & before cursor and enforces X-Board-Password header only', async () => {
      const boardId = (
        await rpc<string>(app, 'board_create', {
          name_param: 'Protected History',
          password_param: 'hist-secret',
          extra_columns: ['To Do'],
        })
      ).data

      // Seed 5 events with distinct timestamps for deterministic cursor pagination
      for (let i = 1; i <= 5; i++) {
        await db.execute(
          `INSERT INTO board_events
            (id, board_id, actor_id, actor_name, entity_type, entity_id, action, summary, diff_json, created_at)
           VALUES (?, ?, NULL, 'Anonymous', 'card', ?, 'created', ?, NULL, ?)`,
          [
            crypto.randomUUID(),
            boardId,
            crypto.randomUUID(),
            `Event #${i}`,
            `2026-02-0${i}T12:00:00.000Z`,
          ]
        )
      }

      // Missing password -> 401
      const noPass = await app.request(`http://localhost/api/boards/${boardId}/history`)
      expect(noPass.status).toBe(401)

      // Query-string password must NOT be accepted (FAG-02 security regression check)
      const queryPass = await app.request(
        `http://localhost/api/boards/${boardId}/history?password=hist-secret`
      )
      expect(queryPass.status).toBe(401)

      // Valid X-Board-Password header with limit=2 -> page 1
      const page1Res = await app.request(
        `http://localhost/api/boards/${boardId}/history?limit=2`,
        { headers: { 'X-Board-Password': 'hist-secret' } }
      )
      expect(page1Res.status).toBe(200)
      const page1 = (await page1Res.json()) as { events: BoardEvent[]; hasMore: boolean }
      expect(page1.events).toHaveLength(2)
      expect(page1.hasMore).toBe(true)

      // Page 2 using `before` cursor
      const cursor = page1.events[page1.events.length - 1].created_at
      const page2Res = await app.request(
        `http://localhost/api/boards/${boardId}/history?limit=2&before=${encodeURIComponent(cursor)}`,
        { headers: { 'X-Board-Password': 'hist-secret' } }
      )
      expect(page2Res.status).toBe(200)
      const page2 = (await page2Res.json()) as { events: BoardEvent[]; hasMore: boolean }
      expect(page2.events).toHaveLength(2)
      expect(page2.hasMore).toBe(true)

      // Zero overlapping IDs between pages
      const ids1 = new Set(page1.events.map((e) => e.id))
      for (const ev of page2.events) {
        expect(ids1.has(ev.id)).toBe(false)
        expect(ev.created_at < cursor).toBe(true)
      }
    })
  })

  describe('Duplicate, brief boundary, stats, and CLI version', () => {
    it('duplicates a board both with include_cards: true and include_cards: false', async () => {
      const sourceId = (
        await rpc<string>(app, 'board_create', {
          name_param: 'Template Board',
          extra_columns: ['To Do', 'Done'],
        })
      ).data
      const sourceRead = await rpc<BoardRead>(app, 'board_read', { board_id_param: sourceId })
      if (sourceRead.data.status !== 'ok') throw new Error('expected ok')
      const todoCol = sourceRead.data.columns.find((c) => c.name === 'To Do')!

      await rpc(app, 'board_save_cards', {
        board_id_param: sourceId,
        cards_param: [
          { id: crypto.randomUUID(), column_id: todoCol.id, title: 'Card 1', position: 0 },
          { id: crypto.randomUUID(), column_id: todoCol.id, title: 'Card 2', position: 1 },
        ],
      })
      await rpc(app, 'board_set_brief', {
        board_id_param: sourceId,
        brief_param: 'Reusable sprint template',
      })

      // Duplicate WITH cards
      const withCards = await rpc<BoardDuplicateResult>(app, 'board_duplicate', {
        board_id_param: sourceId,
        new_name: 'Copy With Cards',
        include_cards: true,
      })
      expect(withCards.data.status).toBe('ok')
      if (withCards.data.status !== 'ok') throw new Error('expected ok')
      const copyWithRead = await rpc<BoardRead>(app, 'board_read', {
        board_id_param: withCards.data.board_id,
      })
      if (copyWithRead.data.status !== 'ok') throw new Error('expected ok')
      expect(copyWithRead.data.board.name).toBe('Copy With Cards')
      expect(copyWithRead.data.columns).toHaveLength(3)
      expect(copyWithRead.data.cards).toHaveLength(2)

      // Duplicate WITHOUT cards
      const withoutCards = await rpc<BoardDuplicateResult>(app, 'board_duplicate', {
        board_id_param: sourceId,
        new_name: 'Copy Without Cards',
        include_cards: false,
      })
      expect(withoutCards.data.status).toBe('ok')
      if (withoutCards.data.status !== 'ok') throw new Error('expected ok')
      const copyWithoutRead = await rpc<BoardRead>(app, 'board_read', {
        board_id_param: withoutCards.data.board_id,
      })
      if (copyWithoutRead.data.status !== 'ok') throw new Error('expected ok')
      expect(copyWithoutRead.data.columns).toHaveLength(3)
      expect(copyWithoutRead.data.cards).toHaveLength(0)
    })

    it('enforces board brief 4000-char exact boundary (4000 ok, 4001 rejected 400)', async () => {
      const boardId = (await rpc<string>(app, 'board_create', { name_param: 'Brief Board' })).data

      const exact4000 = 'a'.repeat(4000)
      const okRes = await rpc(app, 'board_set_brief', {
        board_id_param: boardId,
        brief_param: exact4000,
      })
      expect(okRes.status).toBe(200)
      expect(okRes.data).toBe('ok')

      const readBrief = await rpc<BoardBriefResult>(app, 'board_brief', {
        board_id_param: boardId,
      })
      expect(readBrief.data).toEqual({ status: 'ok', brief: exact4000 })

      const over4001 = 'b'.repeat(4001)
      const failRes = await rpc(app, 'board_set_brief', {
        board_id_param: boardId,
        brief_param: over4001,
      })
      expect(failRes.status).toBe(400)
    })

    it('tracks global stats (/api/stats) and CLI checks (/api/cli/version)', async () => {
      const boardId = (
        await rpc<string>(app, 'board_create', {
          name_param: 'Stats Board',
          extra_columns: ['To Do', 'Done'],
        })
      ).data
      const boardRead = await rpc<BoardRead>(app, 'board_read', { board_id_param: boardId })
      if (boardRead.data.status !== 'ok') throw new Error('expected ok')
      const todo = boardRead.data.columns.find((c) => c.name === 'To Do')!
      const done = boardRead.data.columns.find((c) => c.name === 'Done')!

      const cardId = crypto.randomUUID()
      await rpc(app, 'board_save_cards', {
        board_id_param: boardId,
        cards_param: [{ id: cardId, column_id: todo.id, title: 'Count Me', position: 0 }],
      })
      await rpc(app, 'board_save_cards', {
        board_id_param: boardId,
        cards_param: [{ id: cardId, column_id: done.id, title: 'Count Me', position: 0 }],
      })

      const statsRes = await app.request('http://localhost/api/stats')
      expect(statsRes.status).toBe(200)
      expect(await statsRes.json()).toEqual({
        boardsCreated: 1,
        cardsCreated: 1,
        cardsMoved: 1,
      })

      const cliRes = await app.request('http://localhost/api/cli/version?v=1.2.3')
      expect(cliRes.status).toBe(200)
      expect(await cliRes.json()).toEqual({
        latest: '1.4.0',
        minimum: '1.0.0',
        message: 'Upgrade available',
      })

      const usage = await rpc<{ total_checks: number; checks_30d: number }>(
        app,
        'cli_usage_totals'
      )
      expect(usage.data.total_checks).toBe(1)
      expect(usage.data.checks_30d).toBe(1)
    })
  })
})
