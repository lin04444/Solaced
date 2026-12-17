// SQLite through Node's built-in driver (node:sqlite): no native add-on to build.
import fs from 'node:fs'
import path from 'node:path'
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'

export type Row = Record<string, unknown>
export type Params = SQLInputValue[]

export class Db {
  readonly raw: DatabaseSync
  constructor(file: string) {
    if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true })
    this.raw = new DatabaseSync(file)
    this.raw.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;')
  }
  get<T = Row>(sql: string, ...p: Params): T | undefined { return this.raw.prepare(sql).get(...p) as T | undefined }
  all<T = Row>(sql: string, ...p: Params): T[] { return this.raw.prepare(sql).all(...p) as T[] }
  run(sql: string, ...p: Params) { return this.raw.prepare(sql).run(...p) }
  /** Runs `fn` in a transaction (nested calls join the outer one). */
  tx<T>(fn: () => T): T {
    if (this.depth++ > 0) { try { return fn() } finally { this.depth-- } }
    this.raw.exec('BEGIN IMMEDIATE')
    try { const r = fn(); this.raw.exec('COMMIT'); return r }
    catch (e) { this.raw.exec('ROLLBACK'); throw e }
    finally { this.depth-- }
  }
  private depth = 0
  close() { this.raw.close() }
}

const MIGRATIONS = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..', 'migrations')

/** Applies migrations/NNN_*.sql in order, once each. Returns the names applied now. */
export function migrate(db: Db): string[] {
  db.raw.exec('CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at INTEGER NOT NULL)')
  const done = new Set(db.all<{ name: string }>('SELECT name FROM schema_migrations').map(r => r.name))
  const files = fs.readdirSync(MIGRATIONS).filter(f => /^\d{3}_.+\.sql$/.test(f)).sort()
  const applied: string[] = []
  for (const f of files) {
    if (done.has(f)) continue
    db.tx(() => {
      db.raw.exec(fs.readFileSync(path.join(MIGRATIONS, f), 'utf8'))
      db.run('INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?)', f, Date.now())
    })
    applied.push(f)
  }
  return applied
}

export const json = <T>(s: unknown, fallback: T): T => {
  if (typeof s !== 'string') return fallback
  try { return JSON.parse(s) as T } catch { return fallback }
}
