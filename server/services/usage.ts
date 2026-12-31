import type { SqlDriver } from '../db/sql-driver'

export const DEFAULT_FREE_D1_LIMIT_BYTES = 500 * 1024 * 1024 // 500 MB per D1 database (Free Tier)

export interface UsageSnapshot {
  dialect: 'sqlite' | 'postgres'
  dbBytes: number
  dbLimitBytes: number
  dbUsagePct: number
  counts: {
    users: number
    boards: number
    cards: number
    board_events: number
    board_notes: number
  }
  warnings: string[]
  checkedAt: string
}

async function countTable(driver: SqlDriver, table: string): Promise<number> {
  const row = await driver.queryOne<{ cnt: number | string }>(`SELECT COUNT(*) AS cnt FROM ${table}`)
  return Number(row?.cnt ?? 0)
}

async function measureDatabaseBytes(driver: SqlDriver): Promise<number> {
  if (driver.dialect === 'postgres') {
    const row = await driver.queryOne<{ bytes: number | string }>(
      'SELECT pg_database_size(current_database()) AS bytes'
    )
    return Number(row?.bytes ?? 0)
  }

  try {
    const pageCountRow = await driver.queryOne<{ page_count: number | string }>('PRAGMA page_count')
    const pageSizeRow = await driver.queryOne<{ page_size: number | string }>('PRAGMA page_size')
    const pageCount = Number(pageCountRow?.page_count ?? 0)
    const pageSize = Number(pageSizeRow?.page_size ?? 4096)
    return pageCount * pageSize
  } catch {
    return 0
  }
}

export async function getUsageSnapshot(
  driver: SqlDriver,
  dbLimitBytes = DEFAULT_FREE_D1_LIMIT_BYTES
): Promise<UsageSnapshot> {
  const safeLimit = dbLimitBytes > 0 ? dbLimitBytes : DEFAULT_FREE_D1_LIMIT_BYTES
  const [dbBytes, users, boards, cards, boardEvents, boardNotes] = await Promise.all([
    measureDatabaseBytes(driver),
    countTable(driver, 'users'),
    countTable(driver, 'boards'),
    countTable(driver, 'cards'),
    countTable(driver, 'board_events'),
    countTable(driver, 'board_notes'),
  ])

  const dbUsagePct = Number(((dbBytes / safeLimit) * 100).toFixed(2))
  const warnings: string[] = []
  if (dbUsagePct >= 90) {
    warnings.push(`CRITICAL: Database storage is at ${dbUsagePct}% (${Math.round(dbBytes / 1048576)} MB / ${Math.round(safeLimit / 1048576)} MB).`)
  } else if (dbUsagePct >= 75) {
    warnings.push(`WARNING: Database storage is at ${dbUsagePct}% (${Math.round(dbBytes / 1048576)} MB / ${Math.round(safeLimit / 1048576)} MB).`)
  }

  return {
    dialect: driver.dialect,
    dbBytes,
    dbLimitBytes: safeLimit,
    dbUsagePct,
    counts: {
      users,
      boards,
      cards,
      board_events: boardEvents,
      board_notes: boardNotes,
    },
    warnings,
    checkedAt: new Date().toISOString(),
  }
}

export async function evaluateAndNotifyUsage(
  driver: SqlDriver,
  opts?: {
    dbLimitBytes?: number
    webhookUrl?: string
  }
): Promise<UsageSnapshot> {
  const snapshot = await getUsageSnapshot(driver, opts?.dbLimitBytes)

  console.log(
    JSON.stringify({
      level: snapshot.warnings.length > 0 ? 'warn' : 'info',
      event: snapshot.warnings.length > 0 ? 'usage_limit_warning' : 'usage_report',
      ...snapshot,
    })
  )

  if (snapshot.warnings.length > 0 && opts?.webhookUrl) {
    try {
      await fetch(opts.webhookUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          text: `[KanbanThing Usage Alert]\n${snapshot.warnings.join('\n')}\nRows: ${snapshot.counts.boards} boards, ${snapshot.counts.cards} cards, ${snapshot.counts.board_events} events.`,
          snapshot,
        }),
      })
    } catch (err) {
      console.error('Failed to send usage alert webhook:', err)
    }
  }

  return snapshot
}
