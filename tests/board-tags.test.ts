import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createApp } from '@server/app'
import { createNodeSqliteDriver } from '@server/db/adapters/node-sqlite'
import { runSqliteMigration } from '@server/db/migrate'
import type { SqlDriver } from '@server/db/sql-driver'

describe('Custom Board Labels (/api/boards/:id/tags + card tag_ids)', () => {
  let db: SqlDriver

  beforeEach(async () => {
    db = createNodeSqliteDriver(':memory:')
    await runSqliteMigration(db)
  })

  afterEach(async () => {
    await db.close?.()
  })

  it('creates, deduplicates, attaches, reads, and deletes custom board labels', async () => {
    const app = createApp({ getDriver: () => db })

    const regRes = await app.request('http://localhost/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Sanad',
        email: 'sanad@tags.test',
        phone: '+218911000111',
        password: 'StrongPassword123!',
      }),
    })
    const cookie = regRes.headers.get('set-cookie')!.split(';')[0]

    const createBoardRes = await app.request('http://localhost/api/rpc/board_create', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ name_param: 'IT Support', days_param: 0 }),
    })
    const boardId = ((await createBoardRes.json()) as { data: string }).data

    // Create custom board label
    const tagRes = await app.request(`http://localhost/api/boards/${boardId}/tags`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ name: 'Urgent', color: '#ef4444' }),
    })
    expect(tagRes.status).toBe(201)
    const { tag } = (await tagRes.json()) as { tag: { id: string; name: string; color: string } }
    expect(tag.name).toBe('Urgent')

    // Case-insensitive duplicate returns existing label cleanly
    const dupRes = await app.request(`http://localhost/api/boards/${boardId}/tags`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ name: 'urgent', color: '#3b82f6' }),
    })
    expect(dupRes.status).toBe(200)
    expect(((await dupRes.json()) as { tag: { id: string } }).tag.id).toBe(tag.id)

    // Read columns so we can create a card with tag_ids
    const readRes1 = await app.request('http://localhost/api/rpc/board_read', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ board_id_param: boardId }),
    })
    const board1 = (
      (await readRes1.json()) as { data: { columns: { id: string }[] } }
    ).data
    const colId = board1.columns[0].id

    const cardId = crypto.randomUUID()
    const foreignTagId = crypto.randomUUID()
    const saveRes = await app.request('http://localhost/api/rpc/board_save_cards', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        board_id_param: boardId,
        cards_param: [
          {
            id: cardId,
            column_id: colId,
            title: 'Fix core switch',
            position: 0,
            tag_ids: [tag.id, foreignTagId],
            links: [{ id: 'l1', label: 'Google Drive', url: 'https://drive.google.com/file/1' }],
          },
        ],
      }),
    })
    expect(((await saveRes.json()) as { data: string }).data).toBe('ok')

    // Verify board_read returns tags + only valid board-scoped tag_ids on card
    const readRes2 = await app.request('http://localhost/api/rpc/board_read', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ board_id_param: boardId }),
    })
    const board2 = (
      (await readRes2.json()) as {
        data: {
          tags: { id: string; name: string }[]
          cards: { tag_ids?: string[]; links?: { label: string; url: string }[] }[]
        }
      }
    ).data
    expect(board2.tags).toHaveLength(1)
    expect(board2.cards[0].tag_ids).toEqual([tag.id])
    expect(board2.cards[0].links?.[0].label).toBe('Google Drive')

    // Delete the custom label and verify card tag_ids is cleared
    const delRes = await app.request(`http://localhost/api/boards/${boardId}/tags/${tag.id}`, {
      method: 'DELETE',
      headers: { Cookie: cookie },
    })
    expect(delRes.status).toBe(200)

    const readRes3 = await app.request('http://localhost/api/rpc/board_read', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ board_id_param: boardId }),
    })
    const board3 = (
      (await readRes3.json()) as {
        data: {
          tags: { id: string }[]
          cards: { tag_ids?: string[] }[]
        }
      }
    ).data
    expect(board3.tags).toEqual([])
    expect(board3.cards[0].tag_ids).toEqual([])
  })
})
