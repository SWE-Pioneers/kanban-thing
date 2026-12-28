import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createNodeSqliteDriver } from './adapters/node-sqlite'
import { createPgDriver } from './adapters/pg'
import { splitSqlStatements, type SqlDriver } from './sql-driver'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const MIGRATIONS_ROOT = path.resolve(__dirname, '../../migrations')

export function getSqliteInitSql(): string {
  return fs.readFileSync(path.join(MIGRATIONS_ROOT, 'sqlite', '0001_init.sql'), 'utf8')
}

export function getPgInitSql(): string {
  return fs.readFileSync(path.join(MIGRATIONS_ROOT, 'pg', '0001_init.sql'), 'utf8')
}

function readMigrationSqls(subdir: 'sqlite' | 'pg'): string[] {
  const dir = path.join(MIGRATIONS_ROOT, subdir)
  return fs
    .readdirSync(dir)
    .filter((file) => file.endsWith('.sql'))
    .sort()
    .map((file) => fs.readFileSync(path.join(dir, file), 'utf8'))
}

export function getSqliteMigrationSqls(): string[] {
  return readMigrationSqls('sqlite')
}

export function getPgMigrationSqls(): string[] {
  return readMigrationSqls('pg')
}

async function applyDirectoryMigrations(driver: SqlDriver, subdir: 'sqlite' | 'pg'): Promise<string[]> {
  await driver.execute(
    'CREATE TABLE IF NOT EXISTS _kanban_migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL)'
  )

  const dir = path.join(MIGRATIONS_ROOT, subdir)
  const files = fs
    .readdirSync(dir)
    .filter((file) => file.endsWith('.sql'))
    .sort()

  const appliedRows = await driver.query<{ name: string }>('SELECT name FROM _kanban_migrations')
  const applied = new Set(appliedRows.map((row) => row.name))
  const newlyApplied: string[] = []

  for (const file of files) {
    if (applied.has(file)) continue
    const sql = fs.readFileSync(path.join(dir, file), 'utf8')
    if (driver.execScript) {
      await driver.execScript(sql)
    } else {
      for (const statement of splitSqlStatements(sql)) {
        await driver.execute(statement)
      }
    }
    await driver.execute(
      'INSERT INTO _kanban_migrations (name, applied_at) VALUES (?, ?)',
      [file, new Date().toISOString()]
    )
    newlyApplied.push(file)
  }

  return newlyApplied
}

export async function runSqliteMigration(driver: SqlDriver): Promise<string[]> {
  return applyDirectoryMigrations(driver, 'sqlite')
}

export async function runPgMigration(driver: SqlDriver): Promise<string[]> {
  return applyDirectoryMigrations(driver, 'pg')
}

export async function runMigrations(driver: SqlDriver): Promise<string[]> {
  return driver.dialect === 'postgres'
    ? runPgMigration(driver)
    : runSqliteMigration(driver)
}

export function isPostgresUrl(databaseUrl: string | undefined): boolean {
  return typeof databaseUrl === 'string' && /^postgres(?:ql)?:\/\//i.test(databaseUrl.trim())
}

export function resolveSqlitePath(databaseUrl: string | undefined): string {
  const trimmed = databaseUrl?.trim()
  if (!trimmed) return './data/kanban.db'
  if (trimmed === ':memory:') return ':memory:'

  if (/^sqlite:\/\//i.test(trimmed)) {
    const rest = trimmed.slice('sqlite://'.length)
    if (!rest) return './data/kanban.db'
    if (rest === ':memory:') return ':memory:'
    return rest
  }

  if (/^file:/i.test(trimmed)) {
    const rest = trimmed.slice('file:'.length)
    if (!rest) return './data/kanban.db'
    if (rest === ':memory:') return ':memory:'
    if (/^\/\/\/[a-zA-Z]:[\\/]/.test(rest)) return rest.slice(3)
    if (rest.startsWith('///')) return rest.slice(2)
    return rest
  }

  return trimmed
}

export function createDriverFromEnv(databaseUrl = process.env.DATABASE_URL): SqlDriver {
  const trimmed = databaseUrl?.trim()
  if (trimmed && isPostgresUrl(trimmed)) {
    return createPgDriver(trimmed)
  }
  return createNodeSqliteDriver(resolveSqlitePath(trimmed))
}

async function main(): Promise<void> {
  const driver = createDriverFromEnv()
  try {
    const applied = await runMigrations(driver)
    console.log(
      JSON.stringify({
        event: 'migrations_complete',
        driver: driver.driverName,
        dialect: driver.dialect,
        applied,
      })
    )
  } finally {
    await driver.close?.()
  }
}

const isDirectExecution =
  typeof process !== 'undefined' &&
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)

if (isDirectExecution) {
  main().catch((error: unknown) => {
    console.error('Migration failed:', error)
    process.exit(1)
  })
}
