import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import {
  installElectronMock,
  loadDistMain,
  removeDirSafe,
  runSuite,
  setUserDataDir,
  test,
  withTempAppDb,
} from './helpers/electronHarness.mjs'

const require = createRequire(import.meta.url)
const Database = require('better-sqlite3')

const databaseMod = loadDistMain('main/db/database.js')
const migrationsMod = loadDistMain('main/db/migrations.js')
const backupMod = loadDistMain('main/db/backup.js')

function seedV0Database(dbPath, markerName = 'Crash Safe Course') {
  const db = new Database(dbPath)
  db.pragma('journal_mode = WAL')
  db.pragma('foreign_keys = ON')
  db.exec(`
    CREATE TABLE app_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE semesters (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      start_date TEXT NOT NULL,
      end_date TEXT NOT NULL,
      working_days TEXT NOT NULL,
      requirement REAL NOT NULL DEFAULT 75,
      is_active INTEGER NOT NULL DEFAULT 1
    );
    CREATE TABLE subjects (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      semester_id INTEGER NOT NULL REFERENCES semesters(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      has_lecture INTEGER NOT NULL DEFAULT 1,
      has_practical INTEGER NOT NULL DEFAULT 0,
      has_tutorial INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE timetable_slots (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
      type TEXT NOT NULL CHECK(type IN ('Lecture','Practical','Tutorial')),
      day TEXT NOT NULL CHECK(day IN ('Mon','Tue','Wed','Thu','Fri','Sat','Sun')),
      start_time TEXT NOT NULL,
      end_time TEXT NOT NULL
    );
    CREATE TABLE attendance (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      slot_id INTEGER NOT NULL REFERENCES timetable_slots(id) ON DELETE CASCADE,
      date TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('present','absent','cancelled','holiday')),
      auto_marked INTEGER NOT NULL DEFAULT 0,
      UNIQUE(slot_id, date)
    );
    CREATE TABLE holidays (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      semester_id INTEGER NOT NULL REFERENCES semesters(id) ON DELETE CASCADE,
      start_date TEXT NOT NULL,
      end_date TEXT NOT NULL,
      name TEXT NOT NULL,
      type TEXT NOT NULL CHECK(type IN ('full_day','range','vacation'))
    );
    CREATE TABLE chapters (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      rating INTEGER CHECK(rating IS NULL OR (rating >= 1 AND rating <= 5)),
      sort_order INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT
    );
  `)
  db.pragma('user_version = 0')

  const semId = Number(
    db
      .prepare(
        `INSERT INTO semesters (name, start_date, end_date, working_days, requirement, is_active)
         VALUES ('Crash Sem', '2025-01-01', '2025-06-01', '["Mon","Wed"]', 75, 1)`
      )
      .run().lastInsertRowid
  )
  const subId = Number(
    db.prepare(`INSERT INTO subjects (semester_id, name) VALUES (?, ?)`).run(semId, markerName)
      .lastInsertRowid
  )
  const slotId = Number(
    db
      .prepare(
        `INSERT INTO timetable_slots (subject_id, type, day, start_time, end_time)
         VALUES (?, 'Lecture', 'Mon', '09:00', '10:00')`
      )
      .run(subId).lastInsertRowid
  )
  db.prepare(`INSERT INTO attendance (slot_id, date, status, auto_marked) VALUES (?, '2025-01-06', 'present', 0)`).run(
    slotId
  )
  db.prepare(`INSERT INTO chapters (subject_id, name, rating, sort_order) VALUES (?, 'Ch 1', 2, 0)`).run(subId)
  db.close()
}

function spawnAndKillAtSignal(scriptCode, env = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['-e', scriptCode], {
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
    })

    let stdout = ''
    let stderr = ''
    let killed = false

    const timer = setTimeout(() => {
      if (!killed) {
        child.kill('SIGKILL')
        reject(new Error(`Timed out waiting for READY_TO_KILL. stdout=${stdout} stderr=${stderr}`))
      }
    }, 15000)

    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString()
      if (!killed && stdout.includes('READY_TO_KILL')) {
        killed = true
        child.kill('SIGKILL')
      }
    })
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString()
    })
    child.on('error', (err) => {
      clearTimeout(timer)
      reject(err)
    })
    child.on('close', (code, signal) => {
      clearTimeout(timer)
      resolve({ code, signal, killed, stdout, stderr })
    })
  })
}

test('abrupt SIGKILL mid-migration rolls back cleanly on reopen and preserves all v0 data', async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'att-sigkill-mig-'))
  const dbPath = path.join(tempDir, 'attendance.db')
  seedV0Database(dbPath, 'SIGKILL Subject')

  const childScript = `
    const Database = require('better-sqlite3');
    const db = new Database(process.env.TARGET_DB);
    db.pragma('journal_mode = WAL');
    db.pragma('foreign_keys = OFF');
    db.exec('BEGIN IMMEDIATE');
    db.exec(\`
      ALTER TABLE subjects ADD COLUMN is_archived INTEGER NOT NULL DEFAULT 0;
      CREATE TABLE timetable_slots_new (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE RESTRICT,
        type TEXT NOT NULL,
        day TEXT NOT NULL,
        start_time TEXT NOT NULL,
        end_time TEXT NOT NULL,
        schedule_group_id TEXT NOT NULL,
        version INTEGER NOT NULL DEFAULT 1,
        effective_from TEXT,
        effective_to TEXT,
        is_archived INTEGER NOT NULL DEFAULT 0
      );
      INSERT INTO timetable_slots_new
        SELECT id, subject_id, type, day, start_time, end_time, 'slot-' || id, 1, NULL, NULL, 0 FROM timetable_slots;
      DROP TABLE timetable_slots;
      ALTER TABLE timetable_slots_new RENAME TO timetable_slots;
    \`);
    process.stdout.write('READY_TO_KILL\\n');
    setInterval(() => {}, 1000);
  `

  try {
    const res = await spawnAndKillAtSignal(childScript, { TARGET_DB: dbPath })
    assert.equal(res.killed, true)

    // Reopen after abrupt OS kill: uncommitted DDL/DML must roll back cleanly
    const db = new Database(dbPath)
    db.pragma('foreign_keys = ON')
    try {
      const integrity = databaseMod.checkIntegrity(db)
      assert.equal(integrity.ok, true)
      assert.equal(databaseMod.getSchemaVersion(db), 0)

      const leftoverNew = db
        .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE '%_new'`)
        .all()
      assert.deepEqual(leftoverNew, [])

      const subCols = db.pragma(`table_info('subjects')`).map((c) => c.name)
      assert.equal(subCols.includes('is_archived'), false)

      assert.equal(db.prepare(`SELECT name FROM subjects`).get().name, 'SIGKILL Subject')
      assert.equal(db.prepare(`SELECT COUNT(*) c FROM attendance`).get().c, 1)

      // Subsequent full migration completes cleanly 0 -> current schema version
      migrationsMod.runMigrationsOnDb(db)
      assert.equal(databaseMod.getSchemaVersion(db), migrationsMod.CURRENT_SCHEMA_VERSION)
      assert.deepEqual(db.pragma('foreign_key_check'), [])
      assert.equal(db.prepare(`SELECT COUNT(*) c FROM attendance`).get().c, 1)
    } finally {
      db.close()
    }
  } finally {
    removeDirSafe(tempDir)
  }
})

test('abrupt SIGKILL mid-restoreBackup Step 7 migration recovers cleanly on next startup', async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'att-sigkill-restore-'))
  const dataDir = path.join(tempDir, 'data')
  const backupsDir = path.join(tempDir, 'backups')
  fs.mkdirSync(dataDir, { recursive: true })
  fs.mkdirSync(backupsDir, { recursive: true })

  const dbPath = path.join(dataDir, 'attendance.db')
  const origTmpPath = `${dbPath}.orig.tmp`
  seedV0Database(origTmpPath, 'Original Live Course')
  seedV0Database(dbPath, 'Restored V0 Course')

  const childScript = `
    const Database = require('better-sqlite3');
    const db = new Database(process.env.TARGET_DB);
    db.pragma('journal_mode = WAL');
    db.pragma('foreign_keys = OFF');
    db.exec('BEGIN IMMEDIATE');
    db.exec('ALTER TABLE subjects ADD COLUMN is_archived INTEGER NOT NULL DEFAULT 0');
    process.stdout.write('READY_TO_KILL\\n');
    setInterval(() => {}, 1000);
  `

  try {
    const res = await spawnAndKillAtSignal(childScript, { TARGET_DB: dbPath })
    assert.equal(res.killed, true)

    installElectronMock()
    setUserDataDir(tempDir)

    const recovery = backupMod.recoverPendingRestore()
    assert.equal(recovery.recovered, true)
    assert.equal(recovery.action, 'cleaned_completed_restore_artifacts')
    assert.equal(fs.existsSync(origTmpPath), false)

    const liveDb = databaseMod.initDb()
    migrationsMod.runMigrations(liveDb)
    assert.equal(databaseMod.getSchemaVersion(liveDb), migrationsMod.CURRENT_SCHEMA_VERSION)
    assert.equal(databaseMod.checkIntegrity(liveDb).ok, true)
    assert.equal(liveDb.prepare(`SELECT name FROM subjects`).get().name, 'Restored V0 Course')
  } finally {
    try {
      databaseMod.closeDb()
    } catch {
      // Ignore
    }
    removeDirSafe(tempDir)
  }
})

test('recoverPendingRestore handles every intermediate restoreBackup() state cleanly', async () => {
  await withTempAppDb(async ({ userDataDir, invoke }) => {
    await invoke('semester:setup', {
      semesterName: 'Live Recovery Sem',
      startDate: '2025-01-01',
      endDate: '2025-06-01',
      requirement: 75,
      workingDays: ['Mon', 'Tue'],
    })
    await invoke('subjects:create', {
      name: 'Live Recovery Subject',
      has_lecture: true,
      has_practical: false,
      has_tutorial: false,
    })

    const dbPath = databaseMod.getDbPath()
    const origTmpPath = `${dbPath}.orig.tmp`
    const restoreTmpPath = `${dbPath}.restore.tmp`
    const backupsDir = backupMod.getBackupsDir()

    // Create a distinct valid backup DB for restoreTmp tests
    await backupMod.createBackup()
    const backupFile = path.join(backupsDir, 'backup_1.db')

    // Close DB to simulate crash states cleanly on disk
    databaseMod.closeDb()

    // State A & B: Stale .restore.tmp and backups/*.tmp with intact live dbPath
    fs.writeFileSync(restoreTmpPath, 'partial copy')
    fs.writeFileSync(path.join(backupsDir, 'pre-restore-stale.db.tmp'), 'partial backup')
    let rec = backupMod.recoverPendingRestore()
    assert.equal(rec.recovered, true)
    assert.equal(rec.action, 'cleaned_stale_restore_tmp')
    assert.equal(fs.existsSync(restoreTmpPath), false)
    assert.equal(fs.existsSync(path.join(backupsDir, 'pre-restore-stale.db.tmp')), false)
    assert.equal(fs.existsSync(dbPath), true)

    // State C: Crash right after rename(dbPath -> origTmpPath), BEFORE rename(restoreTmpPath -> dbPath)
    fs.renameSync(dbPath, origTmpPath)
    fs.copyFileSync(backupFile, restoreTmpPath)
    fs.writeFileSync(`${dbPath}-wal`, 'stale wal bytes that must be discarded')
    rec = backupMod.recoverPendingRestore()
    assert.equal(rec.recovered, true)
    assert.equal(rec.action, 'restored_orig_tmp_after_interrupted_swap')
    assert.equal(fs.existsSync(dbPath), true)
    assert.equal(fs.existsSync(origTmpPath), false)
    assert.equal(fs.existsSync(restoreTmpPath), false)
    assert.equal(fs.existsSync(`${dbPath}-wal`), false)

    // State D1: Crash after rename(restoreTmpPath -> dbPath), BEFORE unlink(origTmpPath), with valid dbPath
    fs.copyFileSync(dbPath, origTmpPath)
    rec = backupMod.recoverPendingRestore()
    assert.equal(rec.recovered, true)
    assert.equal(rec.action, 'cleaned_completed_restore_artifacts')
    assert.equal(fs.existsSync(dbPath), true)
    assert.equal(fs.existsSync(origTmpPath), false)

    // State D2: Crash leaving corrupt dbPath + valid origTmpPath -> rolls back to origTmpPath
    fs.renameSync(dbPath, origTmpPath)
    fs.writeFileSync(dbPath, 'corrupt partial bytes')
    rec = backupMod.recoverPendingRestore()
    assert.equal(rec.recovered, true)
    assert.equal(rec.action, 'rolled_back_corrupt_restore_to_orig_tmp')
    assert.equal(fs.existsSync(origTmpPath), false)

    // State E: Missing dbPath + corrupt origTmpPath + valid pre-restore backup -> recovers from pre-restore fallback
    fs.renameSync(dbPath, path.join(backupsDir, 'pre-restore-fallback-test.db'))
    fs.writeFileSync(origTmpPath, 'corrupt orig tmp')
    rec = backupMod.recoverPendingRestore()
    assert.equal(rec.recovered, true)
    assert.equal(rec.action, 'restored_from_pre_restore_fallback')
    assert.equal(fs.existsSync(dbPath), true)
    assert.equal(fs.existsSync(origTmpPath), false)

    // Reopen and verify live data is completely intact
    const reopened = databaseMod.initDb()
    assert.equal(databaseMod.checkIntegrity(reopened).ok, true)
    assert.equal(reopened.prepare(`SELECT name FROM subjects`).get().name, 'Live Recovery Subject')
  })
})

await runSuite('Electron Crash & Abrupt Termination Recovery Suite')
