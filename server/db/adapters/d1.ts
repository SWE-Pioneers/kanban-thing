import { splitSqlStatements, type SqlDriver, type SqlExecuteResult, type SqlParam } from '../sql-driver'

/**
 * Structural interface compatible with Cloudflare Workers `D1Database` without
 * importing Node or Workers-only ambient types into shared server modules.
 */
export interface D1PreparedStatementLike {
  bind(...values: unknown[]): D1PreparedStatementLike
  all<T = Record<string, unknown>>(): Promise<{ results?: T[] }>
  first<T = Record<string, unknown>>(): Promise<T | null>
  run(): Promise<{ meta?: { changes?: number } }>
}

export interface D1DatabaseLike {
  prepare(query: string): D1PreparedStatementLike
  exec?(query: string): Promise<unknown>
}

function normalizeSqliteParams(params: readonly SqlParam[]): (string | number | null)[] {
  return params.map((param) => (typeof param === 'boolean' ? (param ? 1 : 0) : param))
}

export function createD1Driver(db: D1DatabaseLike): SqlDriver {
  return {
    dialect: 'sqlite',
    driverName: 'd1',

    async query<T = Record<string, unknown>>(
      sql: string,
      params: readonly SqlParam[] = []
    ): Promise<T[]> {
      const bound = normalizeSqliteParams(params)
      const stmt = bound.length > 0 ? db.prepare(sql).bind(...bound) : db.prepare(sql)
      const result = await stmt.all<T>()
      return result.results ?? []
    },

    async queryOne<T = Record<string, unknown>>(
      sql: string,
      params: readonly SqlParam[] = []
    ): Promise<T | null> {
      const bound = normalizeSqliteParams(params)
      const stmt = bound.length > 0 ? db.prepare(sql).bind(...bound) : db.prepare(sql)
      const row = await stmt.first<T>()
      return row ?? null
    },

    async execute(sql: string, params: readonly SqlParam[] = []): Promise<SqlExecuteResult> {
      const bound = normalizeSqliteParams(params)
      const stmt = bound.length > 0 ? db.prepare(sql).bind(...bound) : db.prepare(sql)
      const result = await stmt.run()
      return { changes: Number(result.meta?.changes ?? 0) }
    },

    async execScript(sql: string): Promise<void> {
      const statements = splitSqlStatements(sql)
      for (const statement of statements) {
        await db.prepare(statement).run()
      }
    },
  }
}
