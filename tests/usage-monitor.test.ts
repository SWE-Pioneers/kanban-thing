import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp } from '@server/app'
import { createNodeSqliteDriver } from '@server/db/adapters/node-sqlite'
import { runSqliteMigration } from '@server/db/migrate'
import type { SqlDriver } from '@server/db/sql-driver'
import { evaluateAndNotifyUsage, getUsageSnapshot } from '@server/services/usage'

describe('Usage Monitor & /api/admin/usage', () => {
  let db: SqlDriver

  beforeEach(async () => {
    db = createNodeSqliteDriver(':memory:')
    await runSqliteMigration(db)
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    await db.close?.()
  })

  it('reports DB size, row counts, and fires webhook warnings at >= 75% and >= 90%', async () => {
    const snap = await getUsageSnapshot(db)
    expect(snap.dialect).toBe('sqlite')
    expect(snap.dbBytes).toBeGreaterThan(0)
    expect(snap.warnings).toEqual([])

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('ok', { status: 200 }))
    // Force a tiny limit so dbBytes > 90%
    const criticalSnap = await evaluateAndNotifyUsage(db, {
      dbLimitBytes: snap.dbBytes,
      webhookUrl: 'https://hooks.example.test/alert',
    })
    expect(criticalSnap.dbUsagePct).toBe(100)
    expect(criticalSnap.warnings[0]).toContain('CRITICAL')
    expect(fetchSpy).toHaveBeenCalledTimes(1)
  })

  it('restricts GET /api/admin/usage to authenticated admin users (401/403/200)', async () => {
    const app = createApp({ getDriver: () => db })

    expect((await app.request('http://localhost/api/admin/usage')).status).toBe(401)

    const adminRes = await app.request('http://localhost/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Admin',
        email: 'admin@usage.test',
        phone: '+218919000001',
        password: 'AdminPassword123!',
      }),
    })
    const adminCookie = adminRes.headers.get('set-cookie')!.split(';')[0]

    const userRes = await app.request('http://localhost/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Employee',
        email: 'user@usage.test',
        phone: '+218919000002',
        password: 'UserPassword123!',
      }),
    })
    const userCookie = userRes.headers.get('set-cookie')!.split(';')[0]

    expect(
      (await app.request('http://localhost/api/admin/usage', { headers: { Cookie: userCookie } })).status
    ).toBe(403)

    const okRes = await app.request('http://localhost/api/admin/usage', {
      headers: { Cookie: adminCookie },
    })
    expect(okRes.status).toBe(200)
    const body = (await okRes.json()) as { usage: { dbBytes: number; counts: { users: number } } }
    expect(body.usage.counts.users).toBe(2)
    expect(body.usage.dbBytes).toBeGreaterThan(0)
  })
})
