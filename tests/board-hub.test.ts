import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createApp } from '@server/app'
import { createNodeSqliteDriver } from '@server/db/adapters/node-sqlite'
import { runSqliteMigration } from '@server/db/migrate'
import type { SqlDriver } from '@server/db/sql-driver'

describe('Board Info Hub & Cover Images (/api/boards/:id/info)', () => {
  let db: SqlDriver

  beforeEach(async () => {
    db = createNodeSqliteDriver(':memory:')
    await runSqliteMigration(db)
  })

  afterEach(async () => {
    await db.close?.()
  })

  it('persists cover_image, pinned board links, and connected boards across info, listMyBoards, and switcher', async () => {
    const app = createApp({ getDriver: () => db })

    const regRes = await app.request('http://localhost/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Sanad',
        email: 'sanad@hub.test',
        phone: '+218911000222',
        password: 'StrongPassword123!',
      }),
    })
    const cookie = regRes.headers.get('set-cookie')!.split(';')[0]

    const b1Res = await app.request('http://localhost/api/rpc/board_create', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ name_param: 'Al-Rasen Derm', days_param: 0 }),
    })
    const board1 = ((await b1Res.json()) as { data: string }).data

    const b2Res = await app.request('http://localhost/api/rpc/board_create', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ name_param: 'Al-Rasen Sirt', days_param: 0 }),
    })
    const board2 = ((await b2Res.json()) as { data: string }).data

    const patchRes = await app.request(`http://localhost/api/boards/${board1}/info`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        brief: 'Main client hub',
        cover_image: '/brand/wing-badge.png',
        links: [
          {
            id: 'sheet-1',
            label: 'الخطط والتقارير',
            url: 'https://docs.google.com/spreadsheets/d/example/edit',
          },
        ],
        related_board_ids: [board2, board1],
      }),
    })
    expect(patchRes.status).toBe(200)
    const patched = (await patchRes.json()) as {
      brief: string
      cover_image: string
      links: { label: string; url: string }[]
      related_boards: { id: string; name: string }[]
    }
    expect(patched.cover_image).toBe('/brand/wing-badge.png')
    expect(patched.links).toHaveLength(1)
    expect(patched.related_boards).toEqual([
      { id: board2, name: 'Al-Rasen Sirt', cover_image: null },
    ])

    // Verify /api/boards and /api/boards/switcher expose cover_image
    const mineRes = await app.request('http://localhost/api/boards', {
      headers: { Cookie: cookie },
    })
    const mine = (await mineRes.json()) as { boards: { id: string; cover_image: string | null }[] }
    expect(mine.boards.find((b) => b.id === board1)?.cover_image).toBe('/brand/wing-badge.png')

    const switcherRes = await app.request('http://localhost/api/boards/switcher', {
      headers: { Cookie: cookie },
    })
    const switcher = (await switcherRes.json()) as {
      boards: { id: string; cover_image: string | null }[]
    }
    expect(switcher.boards.find((b) => b.id === board1)?.cover_image).toBe('/brand/wing-badge.png')
  })
})
