import fs from 'fs'
import path from 'path'
import { app } from 'electron'
import { getDbPath } from './database'

/**
 * Creates a copy of the SQLite database in the backups folder.
 * Maintains ONLY TWO rotating backups (backup_a.db, backup_b.db).
 * Overwrites the older one on each launch.
 */
export function createBackup(): void {
  try {
    const sourceDb = getDbPath()
    if (!fs.existsSync(sourceDb)) return

    const backupDir = path.join(app.getPath('userData'), 'backups')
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

    fs.copyFileSync(sourceDb, targetBackup)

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

export function listBackups(): string[] {
  const backupDir = path.join(app.getPath('userData'), 'backups')
  if (!fs.existsSync(backupDir)) return []
  
  return fs
    .readdirSync(backupDir)
    .filter((f) => f.endsWith('.db'))
    .map((f) => ({ name: f, mtime: fs.statSync(path.join(backupDir, f)).mtimeMs }))
    .sort((a, b) => b.mtime - a.mtime)
    .map((f) => f.name)
}

export function getBackupsDir(): string {
  return path.join(app.getPath('userData'), 'backups')
}
