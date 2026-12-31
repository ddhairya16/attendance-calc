import Database from 'better-sqlite3'
import path from 'path'
import fs from 'fs'
import { app } from 'electron'

let db: Database.Database | null = null
let dbMaintenanceDepth = 0

export function isDbMaintenanceLocked(): boolean {
  return dbMaintenanceDepth > 0
}

export async function runWithDbMaintenanceLock<T>(fn: () => Promise<T>): Promise<T> {
  dbMaintenanceDepth++
  try {
    return await fn()
  } finally {
    dbMaintenanceDepth = Math.max(0, dbMaintenanceDepth - 1)
  }
}

export function getDb(): Database.Database {
  if (!db) throw new Error('Database not initialized')
  return db
}

export function initDb(): Database.Database {
  const userDataPath = app.getPath('userData')
  const dbDir = path.join(userDataPath, 'data')

  if (!fs.existsSync(dbDir)) {
    fs.mkdirSync(dbDir, { recursive: true })
  }

  const dbPath = path.join(dbDir, 'attendance.db')
  db = new Database(dbPath)

  // Enable WAL mode and busy timeout for safe concurrent access
  db.pragma('busy_timeout = 5000')
  db.pragma('journal_mode = WAL')
  db.pragma('foreign_keys = ON')
  db.pragma('synchronous = NORMAL')

  return db
}

export function getDbPath(): string {
  const userDataPath = app.getPath('userData')
  return path.join(userDataPath, 'data', 'attendance.db')
}

export function getSchemaVersion(dbInstance: Database.Database = getDb()): number {
  return Number(dbInstance.pragma('user_version', { simple: true }) ?? 0)
}

export function checkIntegrity(dbInstance: Database.Database = getDb()): {
  ok: boolean
  messages: string[]
} {
  const rows = dbInstance.pragma('integrity_check') as Array<Record<string, unknown>>
  const messages = rows.map((row) => {
    const val = Object.values(row)[0]
    return typeof val === 'string' ? val : String(val)
  })
  const ok = messages.length === 1 && messages[0] === 'ok'
  return { ok, messages }
}

export function closeDb(): void {
  if (db) {
    try {
      db.pragma('wal_checkpoint(TRUNCATE)')
    } catch {
      // Ignore checkpoint errors during close
    }
    db.close()
    db = null
  }
}
