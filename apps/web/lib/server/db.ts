/**
 * The local database: one SQLite file at apps/web/.data/partskart.db, opened with Node's own
 * node:sqlite. It is created and seeded on first use, and rebuilt when SCHEMA_VERSION changes.
 */

import fs from 'node:fs'
import path from 'node:path'
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { SCHEMA, SCHEMA_VERSION } from '@/lib/db/schema'
import { seed } from './seed'

type Row = Record<string, unknown>
type Store = { db: DatabaseSync | null; depth: number }

const g = globalThis as unknown as { __pkStore?: Store }
const store: Store = (g.__pkStore ??= { db: null, depth: 0 })

const DIR = path.join(process.cwd(), '.data')
const FILE = path.join(DIR, 'partskart.db')

function build(): DatabaseSync {
  fs.mkdirSync(DIR, { recursive: true })
  let db = new DatabaseSync(FILE)
  const version = (db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version
  if (version !== SCHEMA_VERSION) {
    db.close()
    for (const f of [FILE, `${FILE}-wal`, `${FILE}-shm`]) fs.rmSync(f, { force: true })
    db = new DatabaseSync(FILE)
    db.exec('PRAGMA journal_mode = WAL')
    db.exec(SCHEMA)
    store.db = db
    db.exec('BEGIN')
    store.depth++ // seed's own tx() calls join this transaction
    try {
      seed()
      db.exec('COMMIT')
      db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`)
    } catch (e) {
      db.exec('ROLLBACK')
      store.db = null
      db.close()
      fs.rmSync(FILE, { force: true })
      throw e
    } finally {
      store.depth--
    }
  }
  db.exec('PRAGMA foreign_keys = ON')
  db.exec('PRAGMA busy_timeout = 4000')
  return db
}

export function db(): DatabaseSync {
  if (!store.db) store.db = build()
  return store.db
}

/** Throw the local database away and seed it again. */
export function resetDatabase() {
  if (store.db) {
    try {
      store.db.close()
    } catch {}
  }
  store.db = null
  store.depth = 0
  for (const f of [FILE, `${FILE}-wal`, `${FILE}-shm`]) fs.rmSync(f, { force: true })
  db()
}

const clean = (params: unknown[]): SQLInputValue[] =>
  params.map(p => (p === undefined ? null : typeof p === 'boolean' ? (p ? 1 : 0) : (p as SQLInputValue)))

export function all<T = Row>(sql: string, ...params: unknown[]): T[] {
  return db().prepare(sql).all(...clean(params)) as T[]
}

export function get<T = Row>(sql: string, ...params: unknown[]): T | undefined {
  return db().prepare(sql).get(...clean(params)) as T | undefined
}

/** Run a statement. Returns the new row id for inserts. */
export function run(sql: string, ...params: unknown[]): number {
  const r = db().prepare(sql).run(...clean(params))
  return Number(r.lastInsertRowid)
}

/** Run fn inside one transaction. Nested calls join the outer transaction. */
export function tx<T>(fn: () => T): T {
  const d = db()
  if (store.depth > 0) return fn()
  d.exec('BEGIN IMMEDIATE')
  store.depth++
  try {
    const out = fn()
    d.exec('COMMIT')
    return out
  } catch (e) {
    d.exec('ROLLBACK')
    throw e
  } finally {
    store.depth--
  }
}
