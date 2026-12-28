export type SqlParam = string | number | boolean | null

export interface SqlExecuteResult {
  changes: number
}

export interface SqlDriver {
  readonly dialect: 'sqlite' | 'postgres'
  readonly driverName: 'd1' | 'sqlite' | 'postgres'
  query<T = Record<string, unknown>>(sql: string, params?: readonly SqlParam[]): Promise<T[]>
  queryOne<T = Record<string, unknown>>(sql: string, params?: readonly SqlParam[]): Promise<T | null>
  execute(sql: string, params?: readonly SqlParam[]): Promise<SqlExecuteResult>
  execScript?(sql: string): Promise<void>
  close?(): Promise<void>
}

/**
 * Translates SQLite-style `?` positional placeholders to PostgreSQL `$1, $2, ...`
 * while safely ignoring single-quoted string literals, double-quoted identifiers,
 * `--` line comments, and block comments.
 */
export function translatePlaceholdersToPg(sql: string): string {
  let out = ''
  let index = 0
  let paramNum = 0
  const len = sql.length

  while (index < len) {
    const ch = sql[index]
    const next = index + 1 < len ? sql[index + 1] : ''

    // Single-quoted string literal ('...' with '' escapes)
    if (ch === "'") {
      out += ch
      index++
      while (index < len) {
        const c = sql[index]
        out += c
        index++
        if (c === "'") {
          if (index < len && sql[index] === "'") {
            out += sql[index]
            index++
          } else {
            break
          }
        }
      }
      continue
    }

    // Double-quoted identifier ("..." with "" escapes)
    if (ch === '"') {
      out += ch
      index++
      while (index < len) {
        const c = sql[index]
        out += c
        index++
        if (c === '"') {
          if (index < len && sql[index] === '"') {
            out += sql[index]
            index++
          } else {
            break
          }
        }
      }
      continue
    }

    // Line comment (-- ... \n)
    if (ch === '-' && next === '-') {
      out += '--'
      index += 2
      while (index < len && sql[index] !== '\n') {
        out += sql[index]
        index++
      }
      continue
    }

    // Block comment (/* ... */)
    if (ch === '/' && next === '*') {
      out += '/*'
      index += 2
      while (index < len) {
        if (sql[index] === '*' && index + 1 < len && sql[index + 1] === '/') {
          out += '*/'
          index += 2
          break
        }
        out += sql[index]
        index++
      }
      continue
    }

    if (ch === '?') {
      paramNum++
      out += `$${paramNum}`
      index++
      continue
    }

    out += ch
    index++
  }

  return out
}

/**
 * Splits a multi-statement SQL migration script into individual executable statements,
 * respecting quoted literals and SQL comments.
 */
export function splitSqlStatements(sql: string): string[] {
  const statements: string[] = []
  let current = ''
  let index = 0
  const len = sql.length

  while (index < len) {
    const ch = sql[index]
    const next = index + 1 < len ? sql[index + 1] : ''

    if (ch === "'") {
      current += ch
      index++
      while (index < len) {
        const c = sql[index]
        current += c
        index++
        if (c === "'") {
          if (index < len && sql[index] === "'") {
            current += sql[index]
            index++
          } else {
            break
          }
        }
      }
      continue
    }

    if (ch === '"') {
      current += ch
      index++
      while (index < len) {
        const c = sql[index]
        current += c
        index++
        if (c === '"') {
          if (index < len && sql[index] === '"') {
            current += sql[index]
            index++
          } else {
            break
          }
        }
      }
      continue
    }

    if (ch === '-' && next === '-') {
      index += 2
      while (index < len && sql[index] !== '\n') {
        index++
      }
      continue
    }

    if (ch === '/' && next === '*') {
      index += 2
      while (index < len) {
        if (sql[index] === '*' && index + 1 < len && sql[index + 1] === '/') {
          index += 2
          break
        }
        index++
      }
      continue
    }

    if (ch === ';') {
      const trimmed = current.trim()
      if (trimmed.length > 0) {
        statements.push(trimmed)
      }
      current = ''
      index++
      continue
    }

    current += ch
    index++
  }

  const trailing = current.trim()
  if (trailing.length > 0) {
    statements.push(trailing)
  }

  return statements
}
