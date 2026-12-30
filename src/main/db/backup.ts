import fs from 'fs'
import path from 'path'
import { app } from 'electron'
import { closeDb, getDb, getDbPath, initDb } from './database'
import { runMigrations } from './migrations'
import type { BackupInfo } from '../../shared/types'

const SAFE_BACKUP_NAME_RE = /^[a-zA-Z0-9._-]+\.db$/

export function getBackupsDir(): string {
  return path.join(app.getPath('userData'), 'backups')
}

/**
 * Creates a consistent snapshot of the SQLite database (including WAL changes)
 * using better-sqlite3's online backup API.
 * Maintains ONLY TWO rotating backups (backup_a.db, backup_b.db).
 */
export async function createBackup(): Promise<void> {
  try {
    const sourceDb = getDbPath()
    if (!fs.existsSync(sourceDb)) return

    const backupDir = getBackupsDir()
    if (!fs.existsSync(backupDir)) {
      fs.mkdirSync(backupDir, { recursive: true })
    }

    const backupA = path.join(backupDir, 'backup_a.db')
    const backupB = path.join(backupDir, 'backup_b.db')

    let targetBackup = backupA
    if (fs.existsSync(backupA) && fs.existsSync(backupB)) {
      const statA = fs.statSync(backupA).mtimeMs
      const statB = fs.statSync(backupB).mtimeMs
      targetBackup = statA < statB ? backupA : backupB
    } else if (fs.existsSync(backupA)) {
      targetBackup = backupB
    }

    const tempBackup = `${targetBackup}.tmp`
    if (fs.existsSync(tempBackup)) {
      fs.unlinkSync(tempBackup)
    }

    const db = getDb()
    await db.backup(tempBackup)
    fs.renameSync(tempBackup, targetBackup)

    // Clean up any legacy timestamped backups to keep the folder clean
    const legacyFiles = fs
      .readdirSync(backupDir)
      .filter((f) => f.startsWith('attendance-') && f.endsWith('.db'))

    for (const file of legacyFiles) {
      fs.unlinkSync(path.join(backupDir, file))
    }
  } catch (err) {
    console.error('[backup] Failed to create backup:', err)
  }
}

export function listBackups(): BackupInfo[] {
  const backupDir = getBackupsDir()
  if (!fs.existsSync(backupDir)) return []

  return fs
    .readdirSync(backupDir)
    .filter((f) => f.endsWith('.db'))
    .map((f) => {
      const stat = fs.statSync(path.join(backupDir, f))
      return {
        name: f,
        mtimeMs: stat.mtimeMs,
        sizeBytes: stat.size,
      }
    })
    .sort((a, b) => b.mtimeMs - a.mtimeMs)
}

/**
 * Restores a backup `.db` file from the backups directory.
 * Validates the filename against path traversal, snapshots the current DB to a safety `.bak`
 * file, closes the DB, removes stale WAL/SHM sidecar files, copies the selected backup
 * over the active database path, and re-initializes the DB + migrations.
 */
export async function restoreBackup(filename: string): Promise<void> {
  if (
    typeof filename !== 'string' ||
    !SAFE_BACKUP_NAME_RE.test(filename) ||
    path.basename(filename) !== filename ||
    filename.includes('..')
  ) {
    throw new Error('Invalid backup filename')
  }

  const backupDir = path.resolve(getBackupsDir())
  const backupPath = path.resolve(backupDir, filename)

  if (!backupPath.startsWith(backupDir + path.sep) || !fs.existsSync(backupPath)) {
    throw new Error('Backup file not found')
  }

  const dbPath = getDbPath()
  const safetyBakPath = `${dbPath}.bak`

  // Take a consistent snapshot of the current DB before closing
  if (fs.existsSync(dbPath)) {
    if (fs.existsSync(safetyBakPath)) {
      fs.unlinkSync(safetyBakPath)
    }
    await getDb().backup(safetyBakPath)
  }

  closeDb()

  try {
    // Remove stale WAL/SHM files so SQLite does not replay old WAL frames onto the restored DB
    for (const sidecar of [`${dbPath}-wal`, `${dbPath}-shm`]) {
      if (fs.existsSync(sidecar)) {
        fs.unlinkSync(sidecar)
      }
    }

    fs.copyFileSync(backupPath, dbPath)
    initDb()
    runMigrations()
  } catch (err) {
    // Attempt rollback from safety .bak if restore failed
    try {
      closeDb()
      for (const sidecar of [`${dbPath}-wal`, `${dbPath}-shm`]) {
        if (fs.existsSync(sidecar)) {
          fs.unlinkSync(sidecar)
        }
      }
      if (fs.existsSync(safetyBakPath)) {
        fs.copyFileSync(safetyBakPath, dbPath)
      }
      initDb()
      runMigrations()
    } catch (rollbackErr) {
      console.error('[backup] Rollback failed after restore error:', rollbackErr)
    }
    throw err
  }
}
