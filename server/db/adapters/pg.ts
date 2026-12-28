import { Pool, type PoolConfig } from 'pg'
import {
  splitSqlStatements,
  translatePlaceholdersToPg,
  type SqlDriver,
  type SqlExecuteResult,
  type SqlParam,
} from '../sql-driver'

export function createPgDriver(connectionOrConfig: string | PoolConfig): SqlDriver {
  const pool =
    typeof connectionOrConfig === 'string'
      ? new Pool({ connectionString: connectionOrConfig })
      : new Pool(connectionOrConfig)

  return {
    dialect: 'postgres',
    driverName: 'postgres',

    async query<T = Record<string, unknown>>(
      sql: string,
      params: readonly SqlParam[] = []
    ): Promise<T[]> {
      const pgSql = translatePlaceholdersToPg(sql)
      const result = await pool.query(pgSql, [...params])
      return result.rows as T[]
    },

    async queryOne<T = Record<string, unknown>>(
      sql: string,
      params: readonly SqlParam[] = []
    ): Promise<T | null> {
      const pgSql = translatePlaceholdersToPg(sql)
      const result = await pool.query(pgSql, [...params])
      return (result.rows[0] as T | undefined) ?? null
    },

    async execute(sql: string, params: readonly SqlParam[] = []): Promise<SqlExecuteResult> {
      const pgSql = translatePlaceholdersToPg(sql)
      const result = await pool.query(pgSql, [...params])
      return { changes: Number(result.rowCount ?? 0) }
    },

    async execScript(sql: string): Promise<void> {
      const client = await pool.connect()
      try {
        await client.query('BEGIN')
        for (const statement of splitSqlStatements(sql)) {
          await client.query(statement)
        }
        await client.query('COMMIT')
      } catch (error) {
        await client.query('ROLLBACK')
        throw error
      } finally {
        client.release()
      }
    },

    async close(): Promise<void> {
      await pool.end()
    },
  }
}
