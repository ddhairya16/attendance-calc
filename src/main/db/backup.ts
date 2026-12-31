import fs from 'fs'
import path from 'path'
import Database from 'better-sqlite3'
import { app } from 'electron'
import {
  checkIntegrity,
  closeDb,
  getDb,
  getDbPath,
  getSchemaVersion,
  initDb,
  runWithDbMaintenanceLock,
} from './database'
import {
  CURRENT_SCHEMA_VERSION,
  IncompatibleDatabaseVersionError,
  runMigrations,
} from './migrations'
import type { BackupInfo } from '../../shared/types'

const SAFE_BACKUP_NAME_RE = /^[a-zA-Z0-9._-]+\.db$/
const ROLLING_BACKUP_COUNT = 5
const CORE_TABLES = [
  'semesters',
  'subjects',
  'timetable_slots',
  'attendance',
  'holidays',
  'chapters',
  'app_meta',
] as const

export function getBackupsDir(): string {
  return path.join(app.getPath('userData'), 'backups')
}

function makeBackupTimestamp(): string {
  return new Date().toISOString().replace(/[:.]/g, '-')
}

function ensureBackupsDir(): string {
  const backupDir = getBackupsDir()
  if (!fs.existsSync(backupDir)) {
    fs.mkdirSync(backupDir, { recursive: true })
  }
  return backupDir
}

function removeSidecarFiles(dbPath: string): void {
  for (const sidecar of [`${dbPath}-wal`, `${dbPath}-shm`]) {
    if (fs.existsSync(sidecar)) {
      fs.unlinkSync(sidecar)
    }
  }
}

function unlinkSafe(filePath: string): void {
  if (fs.existsSync(filePath)) {
    try {
      fs.unlinkSync(filePath)
    } catch {
      // Ignore cleanup failure
    }
  }
}

function verifyRestoredCandidate(filePath: string): boolean {
  let db: Database.Database | null = null
  try {
    // Open read-write briefly so SQLite replays/rolls back any incomplete crash journal before checking integrity
    db = new Database(filePath, { fileMustExist: true })
    const integrity = checkIntegrity(db)
    if (!integrity.ok) return false

    const version = getSchemaVersion(db)
    if (version > CURRENT_SCHEMA_VERSION) return false

    const rows = db
      .prepare(`SELECT name FROM sqlite_master WHERE type = 'table'`)
      .all() as Array<{ name: string }>
    const existing = new Set(rows.map((r) => r.name))
    for (const table of CORE_TABLES) {
      if (!existing.has(table)) return false
    }
    return true
  } catch {
    return false
  } finally {
    if (db) {
      try {
        db.close()
      } catch {
        // Ignore
      }
    }
  }
}

/**
 * Recovers from any crash or process termination during restoreBackup() or backup creation.
 * MUST be called on startup BEFORE initDb() opens attendance.db.
 */
export function recoverPendingRestore(): { recovered: boolean; action: string } {
  const dbPath = getDbPath()
  const dataDir = path.dirname(dbPath)
  if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true })
  }

  const origTmpPath = `${dbPath}.orig.tmp`
  const restoreTmpPath = `${dbPath}.restore.tmp`
  const backupDir = getBackupsDir()

  // Clean up any leftover partial backup .tmp / .tmp-wal / .tmp-shm files in backups/
  if (fs.existsSync(backupDir)) {
    for (const entry of fs.readdirSync(backupDir)) {
      if (entry.endsWith('.tmp') || entry.includes('.tmp-')) {
        unlinkSafe(path.join(backupDir, entry))
      }
    }
  }

  const hasDb = fs.existsSync(dbPath)
  const hasOrig = fs.existsSync(origTmpPath)
  const hasRestoreTmp = fs.existsSync(restoreTmpPath)

  // Crash Window 1: crashed right after moving live db -> .orig.tmp, before moving .restore.tmp -> dbPath
  if (!hasDb && hasOrig) {
    removeSidecarFiles(dbPath)
    if (verifyRestoredCandidate(origTmpPath)) {
      fs.renameSync(origTmpPath, dbPath)
      unlinkSafe(restoreTmpPath)
      return { recovered: true, action: 'restored_orig_tmp_after_interrupted_swap' }
    }

    // Secondary fallback: try latest verified pre-restore backup
    if (fs.existsSync(backupDir)) {
      const preRestores = fs
        .readdirSync(backupDir)
        .filter((f) => f.startsWith('pre-restore-') && f.endsWith('.db'))
        .map((f) => ({ path: path.join(backupDir, f), mtime: fs.statSync(path.join(backupDir, f)).mtimeMs }))
        .sort((a, b) => b.mtime - a.mtime)

      for (const candidate of preRestores) {
        if (verifyRestoredCandidate(candidate.path)) {
          fs.copyFileSync(candidate.path, dbPath)
          unlinkSafe(origTmpPath)
          unlinkSafe(restoreTmpPath)
          return { recovered: true, action: 'restored_from_pre_restore_fallback' }
        }
      }
    }

    throw new Error('Interrupted restore detected and original database backup could not be verified')
  }

  // Crash Window 2: crashed after moving .restore.tmp -> dbPath, before unlinking .orig.tmp
  if (hasDb && hasOrig) {
    if (verifyRestoredCandidate(dbPath)) {
      unlinkSafe(origTmpPath)
      unlinkSafe(restoreTmpPath)
      return { recovered: true, action: 'cleaned_completed_restore_artifacts' }
    }

    if (verifyRestoredCandidate(origTmpPath)) {
      removeSidecarFiles(dbPath)
      unlinkSafe(dbPath)
      fs.renameSync(origTmpPath, dbPath)
      unlinkSafe(restoreTmpPath)
      return { recovered: true, action: 'rolled_back_corrupt_restore_to_orig_tmp' }
    }

    throw new Error('Interrupted restore left an invalid database and .orig.tmp failed verification')
  }

  // Crash during Step 3 / Step 4 before live DB was moved
  if (hasRestoreTmp) {
    unlinkSafe(restoreTmpPath)
    return { recovered: true, action: 'cleaned_stale_restore_tmp' }
  }

  return { recovered: false, action: 'none' }
}

/**
 * Opens a SQLite backup file in read-only mode and verifies integrity,
 * optional maximum schema version, and optional presence of all core tables.
 */
export function verifyBackupIntegrity(
  filePath: string,
  expectedMaxVersion?: number,
  requireCoreTables = false
): void {
  const testDb = new Database(filePath, { readonly: true, fileMustExist: true })
  try {
    const integrity = checkIntegrity(testDb)
    if (!integrity.ok) {
      throw new Error(`Backup failed integrity check: ${integrity.messages.join('; ')}`)
    }

    if (expectedMaxVersion !== undefined) {
      const version = getSchemaVersion(testDb)
      if (version > expectedMaxVersion) {
        throw new IncompatibleDatabaseVersionError(version, expectedMaxVersion)
      }
    }

    if (requireCoreTables) {
      const rows = testDb
        .prepare(`SELECT name FROM sqlite_master WHERE type = 'table'`)
        .all() as Array<{ name: string }>
      const existing = new Set(rows.map((r) => r.name))
      for (const table of CORE_TABLES) {
        if (!existing.has(table)) {
          throw new Error(`Backup is missing required table "${table}"`)
        }
      }
    }
  } finally {
    testDb.close()
    removeSidecarFiles(filePath)
  }
}

/**
 * Creates a preserved pre-migration snapshot that is never overwritten by rolling backups.
 */
export async function createPreMigrationBackup(fromVersion: number): Promise<string | null> {
  const sourceDb = getDbPath()
  if (!fs.existsSync(sourceDb)) return null

  const backupDir = ensureBackupsDir()
  const filename = `pre-migration-v${fromVersion}-${makeBackupTimestamp()}.db`
  const targetPath = path.join(backupDir, filename)
  const tempPath = `${targetPath}.tmp`

  if (fs.existsSync(tempPath)) {
    fs.unlinkSync(tempPath)
  }

  try {
    await getDb().backup(tempPath)
    verifyBackupIntegrity(tempPath)
    removeSidecarFiles(tempPath)
    fs.renameSync(tempPath, targetPath)
    return targetPath
  } catch (err) {
    removeSidecarFiles(tempPath)
    unlinkSafe(tempPath)
    throw err
  }
}

/**
 * Creates a consistent snapshot of the SQLite database (including WAL changes)
 * using better-sqlite3's online backup API.
 * Maintains up to 5 rolling backups (backup_1.db .. backup_5.db), overwriting the oldest.
 */
export async function createBackup(): Promise<void> {
  try {
    const sourceDb = getDbPath()
    if (!fs.existsSync(sourceDb)) return

    const backupDir = ensureBackupsDir()

    let targetBackup: string | null = null
    let oldestMtime = Infinity
    let oldestPath = path.join(backupDir, 'backup_1.db')

    for (let i = 1; i <= ROLLING_BACKUP_COUNT; i++) {
      const candidate = path.join(backupDir, `backup_${i}.db`)
      if (!fs.existsSync(candidate)) {
        targetBackup = candidate
        break
      }
      const mtime = fs.statSync(candidate).mtimeMs
      if (mtime < oldestMtime) {
        oldestMtime = mtime
        oldestPath = candidate
      }
    }

    if (!targetBackup) {
      targetBackup = oldestPath
    }

    const tempBackup = `${targetBackup}.tmp`
    if (fs.existsSync(tempBackup)) {
      fs.unlinkSync(tempBackup)
    }

    try {
      await getDb().backup(tempBackup)
      verifyBackupIntegrity(tempBackup)
      removeSidecarFiles(tempBackup)
      fs.renameSync(tempBackup, targetBackup)
    } catch (err) {
      removeSidecarFiles(tempBackup)
      unlinkSafe(tempBackup)
      throw err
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
    .filter((f) => f.endsWith('.db') && SAFE_BACKUP_NAME_RE.test(f))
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
 * Restores a backup `.db` file from the backups directory using an 8-step atomic protocol:
 * 1. Validate filename & path.
 * 2. Verify backup integrity, schema version, and core tables BEFORE closing the live DB.
 * 3. Copy backup to `${dbPath}.restore.tmp` and verify integrity of the staged file.
 * 4. Snapshot the live DB to `backups/pre-restore-${timestamp}.db` (via `.tmp` -> verify -> rename).
 * 5. Checkpoint & close the live DB.
 * 6. Remove stale WAL/SHM sidecars, move `${dbPath}` -> `${dbPath}.orig.tmp`, rename `.restore.tmp` -> `${dbPath}`.
 * 7. Re-init DB, migrate if older schema, verify `integrity_check` and `foreign_key_check`.
 * 8. Unlink `.orig.tmp` on success; roll back from `.orig.tmp` on any failure.
 */
export async function restoreBackup(filename: string): Promise<void> {
  return runWithDbMaintenanceLock(async () => {
    // Step 1: Validate filename & path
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

    // Step 2: Verify backup integrity before closing live DB
    verifyBackupIntegrity(backupPath, CURRENT_SCHEMA_VERSION, true)

    const dbPath = getDbPath()
    const restoreTmpPath = `${dbPath}.restore.tmp`
    const origTmpPath = `${dbPath}.orig.tmp`

    // Step 3: Stage to .restore.tmp and verify staged file
    removeSidecarFiles(restoreTmpPath)
    unlinkSafe(restoreTmpPath)
    try {
      fs.copyFileSync(backupPath, restoreTmpPath)
      verifyBackupIntegrity(restoreTmpPath, CURRENT_SCHEMA_VERSION, true)
    } catch (err) {
      removeSidecarFiles(restoreTmpPath)
      unlinkSafe(restoreTmpPath)
      throw err
    }

    // Step 4: Snapshot live DB to backups/pre-restore-${timestamp}.db
    if (fs.existsSync(dbPath)) {
      ensureBackupsDir()
      const preRestorePath = path.join(backupDir, `pre-restore-${makeBackupTimestamp()}.db`)
      const preRestoreTmp = `${preRestorePath}.tmp`
      if (fs.existsSync(preRestoreTmp)) {
        fs.unlinkSync(preRestoreTmp)
      }
      try {
        await getDb().backup(preRestoreTmp)
        verifyBackupIntegrity(preRestoreTmp)
        removeSidecarFiles(preRestoreTmp)
        fs.renameSync(preRestoreTmp, preRestorePath)
      } catch (err) {
        removeSidecarFiles(preRestoreTmp)
        unlinkSafe(preRestoreTmp)
        unlinkSafe(restoreTmpPath)
        throw err
      }
    }

    // Step 5: Checkpoint WAL & close live DB
    closeDb()

    try {
      // Step 6: Remove stale WAL/SHM, move live DB to .orig.tmp, promote .restore.tmp
      removeSidecarFiles(dbPath)
      if (fs.existsSync(origTmpPath)) {
        fs.unlinkSync(origTmpPath)
      }
      if (fs.existsSync(dbPath)) {
        fs.renameSync(dbPath, origTmpPath)
      }
      fs.renameSync(restoreTmpPath, dbPath)

      // Step 7: Init DB, migrate if needed, verify integrity & foreign keys
      const restoredDb = initDb()
      if (getSchemaVersion(restoredDb) < CURRENT_SCHEMA_VERSION) {
        runMigrations(restoredDb)
      }

      const integrity = checkIntegrity(restoredDb)
      if (!integrity.ok) {
        throw new Error(`Restored database failed integrity check: ${integrity.messages.join('; ')}`)
      }

      const fkIssues = restoredDb.pragma('foreign_key_check') as unknown[]
      if (fkIssues.length > 0) {
        throw new Error(`Restored database failed foreign key check: ${JSON.stringify(fkIssues)}`)
      }

      // Step 8a: Unlink .orig.tmp on success
      if (fs.existsSync(origTmpPath)) {
        fs.unlinkSync(origTmpPath)
      }
    } catch (err) {
      // Step 8b: Roll back to .orig.tmp on any error
      try {
        closeDb()
        removeSidecarFiles(dbPath)
        if (fs.existsSync(origTmpPath)) {
          if (fs.existsSync(dbPath)) {
            fs.unlinkSync(dbPath)
          }
          fs.renameSync(origTmpPath, dbPath)
        }
        initDb()
      } catch (rollbackErr) {
        console.error('[backup] Rollback failed after restore error:', rollbackErr)
      } finally {
        if (fs.existsSync(restoreTmpPath)) {
          try {
            fs.unlinkSync(restoreTmpPath)
          } catch {
            // Ignore
          }
        }
      }
      throw err
    }
  })
}
