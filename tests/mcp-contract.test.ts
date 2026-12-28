import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Hono } from 'hono'
import { createApp } from '@server/app'
import { createNodeSqliteDriver } from '@server/db/adapters/node-sqlite'
import { runSqliteMigration } from '@server/db/migrate'
import type { SqlDriver } from '@server/db/sql-driver'

interface JsonRpcResponse {
  jsonrpc: '2.0'
  id: number | string | null
  result?: {
    tools?: { name: string }[]
    content?: { type: string; text: string }[]
    structuredContent?: Record<string, unknown>
    isError?: boolean
    serverInfo?: { name: string; version: string }
  }
  error?: { code: number; message: string }
}

async function mcpRequest(
  app: Hono,
  method: string,
  params: Record<string, unknown> = {},
  id: number = 1
): Promise<{ status: number; payload: JsonRpcResponse }> {
  const res = await app.request('http://localhost/mcp', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
    },
    body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
  })
  const payload = (await res.json()) as JsonRpcResponse
  return { status: res.status, payload }
}

async function callTool<T = Record<string, unknown>>(
  app: Hono,
  name: string,
  args: Record<string, unknown>
): Promise<{ isError: boolean; text: string; data: T | null }> {
  const { status, payload } = await mcpRequest(app, 'tools/call', { name, arguments: args })
  expect(status).toBe(200)
  const isError = Boolean(payload.result?.isError)
  const text = payload.result?.content?.[0]?.text ?? ''
  if (isError) {
    return { isError: true, text, data: null }
  }
  const data = (payload.result?.structuredContent ?? JSON.parse(text)) as T
  return { isError: false, text, data }
}

describe('MCP Streamable HTTP JSON-RPC Contract (/mcp)', () => {
  let db: SqlDriver
  let app: Hono

  beforeEach(async () => {
    db = createNodeSqliteDriver(':memory:')
    await runSqliteMigration(db)
    app = createApp({
      getDriver: () => db,
      getEnv: () => ({ APP_BASE_URL: 'https://kanban.test' }),
    })
  })

  afterEach(async () => {
    await db.close?.()
  })

  it('completes initialize handshake and lists all 9 KanbanThing MCP tools', async () => {
    const init = await mcpRequest(app, 'initialize', {
      protocolVersion: '2025-03-26',
      capabilities: {},
      clientInfo: { name: 'sqa-suite', version: '1.0.0' },
    })
    expect(init.status).toBe(200)
    expect(init.payload.result?.serverInfo?.name).toBe('kanbanthing')

    const list = await mcpRequest(app, 'tools/list', {}, 2)
    expect(list.status).toBe(200)
    const names = (list.payload.result?.tools ?? []).map((t) => t.name).sort()
    expect(names).toEqual([
      'create_board',
      'create_card',
      'delete_card',
      'get_board',
      'get_board_history',
      'list_cards',
      'list_columns',
      'move_card',
      'update_card',
    ])
  })

  it('executes full board & card lifecycle end-to-end via MCP tools', async () => {
    // 1. create_board
    const created = await callTool<{
      board: { id: string; name: string; url: string; expires_at: string | null }
      password: string
      columns: { id: string; name: string; position: number }[]
    }>(app, 'create_board', {
      name: 'Agent Sprint',
      columns: ['To Do', 'In Progress', 'Done'],
    })
    expect(created.isError).toBe(false)
    const boardId = created.data!.board.id
    const password = created.data!.password
    expect(password.length).toBeGreaterThanOrEqual(8)
    expect(created.data!.board.url).toBe(`https://kanban.test/board?id=${boardId}`)
    expect(created.data!.board.expires_at).toBeNull()

    // 2. get_board (also verifies URL parsing for board_id)
    const got = await callTool<{
      board: { id: string; name: string }
      columns: { name: string; card_count: number }[]
    }>(app, 'get_board', { board_id: created.data!.board.url, password })
    expect(got.isError).toBe(false)
    expect(got.data!.board.name).toBe('Agent Sprint')
    expect(got.data!.columns.map((c) => c.name)).toEqual([
      'Backlog',
      'To Do',
      'In Progress',
      'Done',
    ])

    // 3. list_columns
    const cols = await callTool<{ columns: { id: string; name: string }[] }>(
      app,
      'list_columns',
      { board_id: boardId, password }
    )
    expect(cols.isError).toBe(false)
    expect(cols.data!.columns).toHaveLength(4)

    // 4. create_card
    const createdCard = await callTool<{
      card: { id: string; title: string; color: string | null; due_date: string | null }
      column: string
    }>(app, 'create_card', {
      board_id: boardId,
      password,
      title: 'Implement OAuth',
      column: 'To Do',
      description: 'Use PKCE',
      due_date: '2026-12-31',
      color: '#3b82f6',
    })
    expect(createdCard.isError).toBe(false)
    expect(createdCard.data!.column).toBe('To Do')
    const cardId = createdCard.data!.card.id

    // 5. list_cards (filtered by column)
    const listed = await callTool<{ total: number; cards: { id: string; title: string }[] }>(
      app,
      'list_cards',
      { board_id: boardId, password, column: 'To Do' }
    )
    expect(listed.isError).toBe(false)
    expect(listed.data!.total).toBe(1)
    expect(listed.data!.cards[0].id).toBe(cardId)

    // 6. move_card
    const moved = await callTool<{ column: string; moved: boolean }>(app, 'move_card', {
      board_id: boardId,
      password,
      card_id: cardId,
      column: 'Done',
    })
    expect(moved.isError).toBe(false)
    expect(moved.data!.column).toBe('Done')
    expect(moved.data!.moved).toBe(true)

    // 7. update_card (update title & clear color with null)
    const updated = await callTool<{
      card: { title: string; color: string | null; description: string | null }
    }>(app, 'update_card', {
      board_id: boardId,
      password,
      card_id: cardId,
      title: 'Implement OAuth 2.1',
      color: null,
    })
    expect(updated.isError).toBe(false)
    expect(updated.data!.card.title).toBe('Implement OAuth 2.1')
    expect(updated.data!.card.color).toBeNull()

    // 8. get_board_history
    const history = await callTool<{
      events: { action: string; summary: string }[]
      hasMore: boolean
    }>(app, 'get_board_history', { board_id: boardId, password, limit: 20 })
    expect(history.isError).toBe(false)
    const actions = history.data!.events.map((e) => e.action)
    expect(actions).toContain('created')
    expect(actions).toContain('moved')
    expect(actions).toContain('updated')

    // 9. delete_card
    const deleted = await callTool<{ deleted: { id: string; title: string } }>(
      app,
      'delete_card',
      { board_id: boardId, password, card_id: cardId }
    )
    expect(deleted.isError).toBe(false)
    expect(deleted.data!.deleted.id).toBe(cardId)

    const afterDelete = await callTool<{ total: number; cards: unknown[] }>(app, 'list_cards', {
      board_id: boardId,
      password,
    })
    expect(afterDelete.isError).toBe(false)
    expect(afterDelete.data!.total).toBe(0)
  })

  it('handles wrong password, nonexistent board, SQL injection payloads, and DB errors with zero SQL leaks', async () => {
    const created = await callTool<{ board: { id: string }; password: string }>(
      app,
      'create_board',
      { name: 'Locked MCP Board' }
    )
    const boardId = created.data!.board.id

    // Wrong password
    const wrongPass = await callTool(app, 'get_board', {
      board_id: boardId,
      password: 'wrong-password',
    })
    expect(wrongPass.isError).toBe(true)
    expect(wrongPass.text).toMatch(/password protected/i)
    expect(wrongPass.text).not.toMatch(/SELECT|SQLITE|password_hash/i)

    // Nonexistent board UUID
    const missing = await callTool(app, 'get_board', {
      board_id: '00000000-0000-4000-8000-000000000000',
    })
    expect(missing.isError).toBe(true)
    expect(missing.text).toMatch(/No board with that id/i)

    // SQL injection string as board_id
    const sqli = await callTool(app, 'get_board', {
      board_id: "' OR 1=1; DROP TABLE boards; --",
    })
    expect(sqli.isError).toBe(true)
    expect(sqli.text).toMatch(/board_id must be a board UUID/i)
    expect(sqli.text).not.toMatch(/SELECT|SQLITE|syntax error/i)

    // Simulated raw SQLite internal error must NEVER leak SQL internals to MCP clients (FAG-06)
    const brokenApp = createApp({
      getDriver: () => ({
        dialect: 'sqlite',
        driverName: 'sqlite',
        query: async () => {
          throw new Error('SQLITE_ERROR: no such table: secret_internal_table')
        },
        queryOne: async () => {
          throw new Error('SQLITE_ERROR: no such table: secret_internal_table')
        },
        execute: async () => {
          throw new Error('SQLITE_ERROR: no such table: secret_internal_table')
        },
      }),
    })

    const dbErr = await callTool(brokenApp, 'get_board', { board_id: boardId })
    expect(dbErr.isError).toBe(true)
    expect(dbErr.text).toBe('Internal server error')
    expect(dbErr.text).not.toMatch(/SQLITE_ERROR|secret_internal_table/i)
  })
})
