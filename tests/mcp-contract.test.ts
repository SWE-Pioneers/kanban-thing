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
  id: number = 1,
  headers: Record<string, string> = {}
): Promise<{ status: number; payload: JsonRpcResponse }> {
  const res = await app.request('http://localhost/mcp', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      ...headers,
    },
    body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
  })
  const payload = (await res.json()) as JsonRpcResponse
  return { status: res.status, payload }
}

async function callTool<T = Record<string, unknown>>(
  app: Hono,
  name: string,
  args: Record<string, unknown>,
  headers: Record<string, string> = {}
): Promise<{ isError: boolean; text: string; data: T | null }> {
  const { status, payload } = await mcpRequest(app, 'tools/call', { name, arguments: args }, 1, headers)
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

  it('enforces /mcp admin middleware: rejects bad tokens and ignores spoofed JSON admin flags', async () => {
    const adminApp = createApp({
      getDriver: () => db,
      getEnv: () => ({
        APP_BASE_URL: 'https://kanban.test',
        MCP_ADMIN_TOKEN: 'super-secret-mcp-admin-token',
      }),
    })

    const created = await callTool<{ board: { id: string }; password: string }>(
      adminApp,
      'create_board',
      { name: 'Protected Board' }
    )
    const boardId = created.data!.board.id

    // 1. Spoofing admin flags in JSON-RPC params/arguments without middleware auth MUST NOT grant admin access
    const spoofedList = await mcpRequest(adminApp, 'tools/list', {
      isAdmin: true,
      admin: true,
      role: 'admin',
    })
    expect(spoofedList.status).toBe(200)
    const publicTools = (spoofedList.payload.result?.tools ?? []).map((t) => t.name)
    expect(publicTools).not.toContain('admin_list_boards')

    const spoofedAdminCall = await mcpRequest(adminApp, 'tools/call', {
      name: 'admin_list_boards',
      isAdmin: true,
      arguments: { isAdmin: true, admin: true, role: 'admin' },
    })
    expect(spoofedAdminCall.payload.error || spoofedAdminCall.payload.result?.isError).toBeTruthy()

    const spoofedBypass = await callTool(adminApp, 'get_board', {
      board_id: boardId,
      isAdmin: true,
      adminBypass: true,
    })
    expect(spoofedBypass.isError).toBe(true)
    expect(spoofedBypass.text).toMatch(/password protected/i)

    // 2. Invalid Bearer token is rejected at middleware with 401
    const badAuth = await mcpRequest(
      adminApp,
      'tools/list',
      {},
      2,
      { Authorization: 'Bearer wrong-token' }
    )
    expect(badAuth.status).toBe(401)

    // 3. Valid Bearer token exposes admin tools and bypasses board passwords
    const adminHeaders = { Authorization: 'Bearer super-secret-mcp-admin-token' }
    const adminList = await mcpRequest(adminApp, 'tools/list', {}, 3, adminHeaders)
    expect(adminList.status).toBe(200)
    const adminToolNames = (adminList.payload.result?.tools ?? []).map((t) => t.name)
    expect(adminToolNames).toContain('admin_list_boards')
    expect(adminToolNames).toContain('admin_update_board')
    expect(adminToolNames).toContain('admin_list_users')
    expect(adminToolNames).toContain('admin_update_user_role')
    expect(adminToolNames).toContain('admin_get_usage')
    expect(adminToolNames).toContain('admin_list_otps')

    const listedBoards = await callTool<{ total: number; boards: { id: string; name: string }[] }>(
      adminApp,
      'admin_list_boards',
      {},
      adminHeaders
    )
    expect(listedBoards.isError).toBe(false)
    expect(listedBoards.data!.total).toBe(1)
    expect(listedBoards.data!.boards[0].id).toBe(boardId)

    // Admin can read & mutate password-protected board without supplying password
    const adminRead = await callTool<{ board: { id: string; name: string } }>(
      adminApp,
      'get_board',
      { board_id: boardId },
      adminHeaders
    )
    expect(adminRead.isError).toBe(false)
    expect(adminRead.data!.board.name).toBe('Protected Board')

    const adminCard = await callTool<{ card: { id: string; title: string } }>(
      adminApp,
      'create_card',
      { board_id: boardId, title: 'Admin Task' },
      adminHeaders
    )
    expect(adminCard.isError).toBe(false)
    expect(adminCard.data!.card.title).toBe('Admin Task')

    const usage = await callTool<{ usage: { counts: { boards: number; cards: number } } }>(
      adminApp,
      'admin_get_usage',
      {},
      adminHeaders
    )
    expect(usage.isError).toBe(false)
    expect(usage.data!.usage.counts.boards).toBe(1)
    expect(usage.data!.usage.counts.cards).toBe(1)
  })
})
