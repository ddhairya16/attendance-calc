import fs from 'fs'
import path from 'path'
import { app } from 'electron'
import { getDbPath } from './database'

const MAX_BACKUPS = 20

/**
 * Creates a timestamped copy of the SQLite database in the backups folder.
 * Keeps only the latest MAX_BACKUPS copies.
 * Called automatically on every app launch.
 */
export function createBackup(): void {
  try {
    const sourceDb = getDbPath()

    // Database may not exist yet on very first run
    if (!fs.existsSync(sourceDb)) return

    const backupDir = path.join(app.getPath('userData'), 'backups')
    if (!fs.existsSync(backupDir)) {
      fs.mkdirSync(backupDir, { recursive: true })
    }

    const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
    const backupPath = path.join(backupDir, `attendance-${timestamp}.db`)

    fs.copyFileSync(sourceDb, backupPath)

    // Prune old backups — keep only the latest MAX_BACKUPS
    const files = fs
      .readdirSync(backupDir)
      .filter((f) => f.startsWith('attendance-') && f.endsWith('.db'))
      .map((f) => ({ name: f, mtime: fs.statSync(path.join(backupDir, f)).mtimeMs }))
      .sort((a, b) => b.mtime - a.mtime) // newest first

    files.slice(MAX_BACKUPS).forEach(({ name }) => {
      fs.unlinkSync(path.join(backupDir, name))
    })
  } catch (err) {
    // Backup failure must never crash the app
    console.error('[backup] Failed to create backup:', err)
  }
}

export function listBackups(): string[] {
  const backupDir = path.join(app.getPath('userData'), 'backups')
  if (!fs.existsSync(backupDir)) return []
  return fs
    .readdirSync(backupDir)
    .filter((f) => f.endsWith('.db'))
    .sort()
    .reverse()
}

export function getBackupsDir(): string {
  return path.join(app.getPath('userData'), 'backups')
}
