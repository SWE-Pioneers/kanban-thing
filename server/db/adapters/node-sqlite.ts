import fs from 'node:fs'
import path from 'node:path'
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import type { SqlDriver, SqlExecuteResult, SqlParam } from '../sql-driver'

function normalizeSqliteParams(params: readonly SqlParam[]): SQLInputValue[] {
  return params.map((param) => (typeof param === 'boolean' ? (param ? 1 : 0) : param))
}

export function createNodeSqliteDriver(filePath: string = ':memory:'): SqlDriver {
  const isMemory = filePath === ':memory:' || filePath.trim() === ''
  const target = isMemory ? ':memory:' : filePath

  if (!isMemory) {
    const dir = path.dirname(path.resolve(target))
    fs.mkdirSync(dir, { recursive: true })
  }

  const db = new DatabaseSync(target)
  db.exec('PRAGMA foreign_keys = ON;')
  if (!isMemory) {
    db.exec('PRAGMA journal_mode = WAL;')
    db.exec('PRAGMA busy_timeout = 5000;')
  }

  return {
    dialect: 'sqlite',
    driverName: 'sqlite',

    async query<T = Record<string, unknown>>(
      sql: string,
      params: readonly SqlParam[] = []
    ): Promise<T[]> {
      const stmt = db.prepare(sql)
      const rows = stmt.all(...normalizeSqliteParams(params))
      return rows as unknown as T[]
    },

    async queryOne<T = Record<string, unknown>>(
      sql: string,
      params: readonly SqlParam[] = []
    ): Promise<T | null> {
      const stmt = db.prepare(sql)
      const row = stmt.get(...normalizeSqliteParams(params))
      return row === undefined ? null : (row as unknown as T)
    },

    async execute(sql: string, params: readonly SqlParam[] = []): Promise<SqlExecuteResult> {
      const stmt = db.prepare(sql)
      const result = stmt.run(...normalizeSqliteParams(params))
      return { changes: Number(result.changes ?? 0) }
    },

    async execScript(sql: string): Promise<void> {
      db.exec(sql)
    },

    async close(): Promise<void> {
      db.close()
    },
  }
}
