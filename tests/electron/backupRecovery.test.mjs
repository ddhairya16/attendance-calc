import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import {
  installElectronMock,
  loadDistMain,
  registerAllIpcHandlers,
  removeDirSafe,
  runSuite,
  setUserDataDir,
  test,
  withTempAppDb,
  invokeIpc,
} from './helpers/electronHarness.mjs'

const require = createRequire(import.meta.url)
const Database = require('better-sqlite3')

const databaseMod = loadDistMain('main/db/database.js')
const migrationsMod = loadDistMain('main/db/migrations.js')
const backupMod = loadDistMain('main/db/backup.js')
const { getPresetConfig } = loadDistMain('shared/gradeMath.js')

function seedMinimalV0Schema(db) {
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
         VALUES ('V0 Sem', '2025-01-01', '2025-05-01', '["Mon","Wed"]', 75, 1)`
      )
      .run().lastInsertRowid
  )
  const subId = Number(
    db.prepare(`INSERT INTO subjects (semester_id, name) VALUES (?, 'V0 Subject')`).run(semId)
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
}

test('createPreMigrationBackup(0) creates independent v0 backup and restoreBackup recovers and re-upgrades 0 -> 2', async () => {
  installElectronMock()
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'att-bak-premig-'))
  setUserDataDir(tempDir)
  registerAllIpcHandlers()

  try {
    const db = databaseMod.initDb()
    seedMinimalV0Schema(db)
    assert.equal(databaseMod.getSchemaVersion(db), 0)

    const preMigPath = await backupMod.createPreMigrationBackup(0)
    assert.ok(preMigPath)
    assert.ok(fs.existsSync(preMigPath))

    // Verify pre-migration backup is still v0
    const checkPreDb = new Database(preMigPath, { readonly: true })
    assert.equal(checkPreDb.pragma('user_version', { simple: true }), 0)
    checkPreDb.close()

    // Upgrade live DB 0 -> current schema version and mutate it
    migrationsMod.runMigrations(db)
    assert.equal(databaseMod.getSchemaVersion(db), migrationsMod.CURRENT_SCHEMA_VERSION)

    await invokeIpc('subjects:create', {
      name: 'Post-Migration Subject',
      has_lecture: true,
      has_practical: false,
      has_tutorial: false,
    })
    assert.equal((await invokeIpc('subjects:getAll')).length, 2)

    // Restore the v0 pre-migration backup -> recovers original v0 data and cleanly re-upgrades 0 -> 2
    const filename = path.basename(preMigPath)
    await backupMod.restoreBackup(filename)

    const liveDb = databaseMod.getDb()
    assert.equal(databaseMod.getSchemaVersion(liveDb), migrationsMod.CURRENT_SCHEMA_VERSION)
    assert.equal(databaseMod.checkIntegrity(liveDb).ok, true)
    assert.deepEqual(liveDb.pragma('foreign_key_check'), [])

    const subjects = await invokeIpc('subjects:getAll')
    assert.equal(subjects.length, 1)
    assert.equal(subjects[0].name, 'V0 Subject')

    const history = await invokeIpc('attendance:getHistory', 50, 0)
    assert.equal(history.length, 1)
    assert.equal(history[0].subject_name, 'V0 Subject')
    assert.equal(history[0].status, 'present')
  } finally {
    try {
      databaseMod.closeDb()
    } catch {
      // Ignore
    }
    removeDirSafe(tempDir)
  }
})

test('rejects corrupted, truncated, wrong-schema, and traversal filenames without closing or altering live DB', async () => {
  await withTempAppDb(async ({ userDataDir, getDb, invoke }) => {
    await invoke('semester:setup', {
      semesterName: 'Live Sem',
      startDate: '2025-01-01',
      endDate: '2025-06-01',
      requirement: 75,
      workingDays: ['Mon', 'Tue'],
    })
    await invoke('subjects:create', {
      name: 'Live Guarded Subject',
      has_lecture: true,
      has_practical: false,
      has_tutorial: false,
    })

    const backupsDir = backupMod.getBackupsDir()
    fs.mkdirSync(backupsDir, { recursive: true })

    // 1. Corrupted bytes
    fs.writeFileSync(path.join(backupsDir, 'corrupt.db'), 'not a sqlite file at all!!')

    // 2. Truncated SQLite file
    await backupMod.createBackup()
    const validBackupPath = path.join(backupsDir, 'backup_1.db')
    const validBytes = fs.readFileSync(validBackupPath)
    fs.writeFileSync(path.join(backupsDir, 'truncated.db'), validBytes.subarray(0, 128))

    // 3. Wrong-schema SQLite DB (missing core tables)
    const wrongSchemaPath = path.join(backupsDir, 'wrong_schema.db')
    const wrongDb = new Database(wrongSchemaPath)
    wrongDb.exec(`CREATE TABLE unrelated (id INTEGER PRIMARY KEY, note TEXT);`)
    wrongDb.close()

    const liveDbBefore = getDb()

    await assert.rejects(() => backupMod.restoreBackup('corrupt.db'))
    await assert.rejects(() => backupMod.restoreBackup('truncated.db'))
    await assert.rejects(() => backupMod.restoreBackup('wrong_schema.db'), /missing required table/i)
    await assert.rejects(() => backupMod.restoreBackup('../outside.db'), /Invalid backup filename/)
    await assert.rejects(() => backupMod.restoreBackup('does_not_exist.db'), /not found/)

    // Live DB handle was never closed and data is completely untouched
    assert.equal(getDb(), liveDbBefore)
    assert.equal(getDb().open, true)
    const subjects = await invoke('subjects:getAll')
    assert.equal(subjects.length, 1)
    assert.equal(subjects[0].name, 'Live Guarded Subject')
  })
})

test('lists and restores legacy backup_a.db and backup_b.db files', async () => {
  await withTempAppDb(async ({ invoke }) => {
    await invoke('semester:setup', {
      semesterName: 'Legacy Backup Sem',
      startDate: '2025-01-01',
      endDate: '2025-06-01',
      requirement: 75,
      workingDays: ['Mon', 'Wed'],
    })
    await invoke('subjects:create', {
      name: 'Original Subject',
      has_lecture: true,
      has_practical: false,
      has_tutorial: false,
    })

    await backupMod.createBackup()
    const backupsDir = backupMod.getBackupsDir()
    const b1 = path.join(backupsDir, 'backup_1.db')
    const legacyA = path.join(backupsDir, 'backup_a.db')
    const legacyB = path.join(backupsDir, 'backup_b.db')
    fs.copyFileSync(b1, legacyA)
    fs.copyFileSync(b1, legacyB)

    // Mutate live DB after creating backup_a / backup_b
    await invoke('subjects:create', {
      name: 'Extra Subject After Legacy Snapshot',
      has_lecture: true,
      has_practical: false,
      has_tutorial: false,
    })
    assert.equal((await invoke('subjects:getAll')).length, 2)

    const listed = backupMod.listBackups().map((b) => b.name)
    assert.ok(listed.includes('backup_a.db'))
    assert.ok(listed.includes('backup_b.db'))

    await backupMod.restoreBackup('backup_a.db')
    const restoredSubjects = await invoke('subjects:getAll')
    assert.equal(restoredSubjects.length, 1)
    assert.equal(restoredSubjects[0].name, 'Original Subject')
  })
})

test('preserves uncommitted WAL writes inside createBackup() snapshot', async () => {
  await withTempAppDb(async ({ db, invoke }) => {
    // Disable auto-checkpoint so writes stay in the WAL file
    db.pragma('wal_autocheckpoint = 0')

    await invoke('semester:setup', {
      semesterName: 'WAL Sem',
      startDate: '2025-01-01',
      endDate: '2025-06-01',
      requirement: 75,
      workingDays: ['Mon'],
    })
    await invoke('subjects:create', {
      name: 'WAL Uncheckpointed Subject',
      has_lecture: true,
      has_practical: false,
      has_tutorial: false,
    })

    // Confirm WAL file is non-empty before backup
    const walPath = `${databaseMod.getDbPath()}-wal`
    assert.ok(fs.existsSync(walPath) && fs.statSync(walPath).size > 0)

    await backupMod.createBackup()

    const backupPath = path.join(backupMod.getBackupsDir(), 'backup_1.db')
    assert.ok(fs.existsSync(backupPath))

    // Copy backup_1.db alone (no WAL sidecar) to a separate temp file and verify WAL write was included
    const isolatedCopy = path.join(os.tmpdir(), `att-wal-verify-${Date.now()}.db`)
    fs.copyFileSync(backupPath, isolatedCopy)
    const verifyDb = new Database(isolatedCopy, { readonly: true })
    try {
      const subjects = verifyDb.prepare(`SELECT name FROM subjects`).all()
      assert.deepEqual(
        subjects.map((s) => s.name),
        ['WAL Uncheckpointed Subject']
      )
    } finally {
      verifyDb.close()
      if (fs.existsSync(isolatedCopy)) fs.unlinkSync(isolatedCopy)
    }
  })
})

test('export and importTemplate validate payloads and run atomically in a transaction', async () => {
  await withTempAppDb(async ({ invoke }) => {
    await invoke('semester:setup', {
      semesterName: 'Export Sem',
      startDate: '2025-01-01',
      endDate: '2025-06-01',
      requirement: 80,
      workingDays: ['Mon', 'Tue', 'Wed'],
    })
    const sub = await invoke('subjects:create', {
      name: 'Exported Course',
      has_lecture: true,
      has_practical: false,
      has_tutorial: false,
    })
    await invoke('timetable:create', {
      subject_id: sub.id,
      type: 'Lecture',
      day: 'Mon',
      start_time: '09:00',
      end_time: '10:00',
    })
    await invoke('chapters:create', { subject_id: sub.id, name: 'Ch 1', rating: 3 })
    await invoke('holidays:create', {
      startDate: '2025-03-01',
      endDate: '2025-03-01',
      name: 'Break',
      type: 'full_day',
    })

    const exported = await invoke('data:export')
    assert.equal(exported.subjects.length, 1)
    assert.equal(exported.slots.length, 1)
    assert.equal(exported.chapters.length, 1)
    assert.equal(exported.holidays.length, 1)

    // Invalid payload rejected without creating a new semester
    const semCountBefore = (await invoke('semester:getAll')).length
    await assert.rejects(
      () =>
        invoke('data:importTemplate', {
          ...exported,
          slots: [
            {
              subject_id: sub.id,
              type: 'Lecture',
              day: 'Mon',
              start_time: '12:00',
              end_time: '10:00', // invalid end <= start
            },
          ],
        }),
      /Invalid timetable slot/
    )
    assert.equal((await invoke('semester:getAll')).length, semCountBefore)

    // Valid import creates a new active semester cleanly
    const imp = await invoke('data:importTemplate', exported)
    assert.equal(imp.ok, true)
    assert.equal((await invoke('semester:getAll')).length, semCountBefore + 1)
    assert.equal((await invoke('subjects:getAll')).length, 1)
    assert.equal((await invoke('timetable:getAll')).length, 1)
    assert.equal((await invoke('chapters:getAllForActiveSemester')).length, 1)
    assert.equal((await invoke('holidays:getAll')).length, 1)
  })
})

test('restores a pre-v4 (v3) backup cleanly to v5 and preserves grading profiles, snapshots, assessments, and subject metadata across v5 backup/restore', async () => {
  await withTempAppDb(async ({ getDb, invoke }) => {
    // 1. Seed a standalone v3 backup in backups/ and restore it into a v5 app
    const backupsDir = backupMod.getBackupsDir()
    fs.mkdirSync(backupsDir, { recursive: true })
    const v3BackupPath = path.join(backupsDir, 'v3_legacy.db')
    const v3Db = new Database(v3BackupPath)
    v3Db.exec(`
      CREATE TABLE app_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE semesters (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, start_date TEXT NOT NULL, end_date TEXT NOT NULL, working_days TEXT NOT NULL, requirement REAL NOT NULL DEFAULT 75, is_active INTEGER NOT NULL DEFAULT 1, is_archived INTEGER NOT NULL DEFAULT 0, archived_at TEXT);
      CREATE TABLE subjects (id INTEGER PRIMARY KEY AUTOINCREMENT, semester_id INTEGER NOT NULL REFERENCES semesters(id) ON DELETE CASCADE, name TEXT NOT NULL, has_lecture INTEGER NOT NULL DEFAULT 1, has_practical INTEGER NOT NULL DEFAULT 0, has_tutorial INTEGER NOT NULL DEFAULT 0, requirement_override REAL, lecture_requirement REAL, practical_requirement REAL, tutorial_requirement REAL, is_archived INTEGER NOT NULL DEFAULT 0, archived_at TEXT, last_active_date TEXT);
      CREATE TABLE timetable_slots (id INTEGER PRIMARY KEY AUTOINCREMENT, subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE RESTRICT, type TEXT NOT NULL, day TEXT NOT NULL, start_time TEXT NOT NULL, end_time TEXT NOT NULL, schedule_group_id TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1, effective_from TEXT, effective_to TEXT, is_archived INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE class_occurrences (id INTEGER PRIMARY KEY AUTOINCREMENT, semester_id INTEGER NOT NULL REFERENCES semesters(id) ON DELETE RESTRICT, subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE RESTRICT, slot_type TEXT NOT NULL, date TEXT NOT NULL, start_time TEXT NOT NULL, end_time TEXT NOT NULL, kind TEXT NOT NULL, replaces_slot_id INTEGER REFERENCES timetable_slots(id) ON DELETE SET NULL, replaces_date TEXT, notes TEXT);
      CREATE TABLE attendance (id INTEGER PRIMARY KEY AUTOINCREMENT, slot_id INTEGER REFERENCES timetable_slots(id) ON DELETE SET NULL, occurrence_id INTEGER REFERENCES class_occurrences(id) ON DELETE SET NULL, semester_id INTEGER NOT NULL REFERENCES semesters(id) ON DELETE RESTRICT, subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE RESTRICT, slot_type TEXT NOT NULL, slot_day TEXT NOT NULL, start_time TEXT NOT NULL, end_time TEXT NOT NULL, date TEXT NOT NULL, status TEXT NOT NULL, auto_marked INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE holidays (id INTEGER PRIMARY KEY AUTOINCREMENT, semester_id INTEGER NOT NULL REFERENCES semesters(id) ON DELETE CASCADE, start_date TEXT NOT NULL, end_date TEXT NOT NULL, name TEXT NOT NULL, type TEXT NOT NULL);
      CREATE TABLE chapters (id INTEGER PRIMARY KEY AUTOINCREMENT, subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE, name TEXT NOT NULL, rating INTEGER, sort_order INTEGER NOT NULL DEFAULT 0, updated_at TEXT);
      CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL);
      INSERT INTO schema_migrations VALUES (1, 'b', '2025-01-01'), (2, 'a', '2025-01-01'), (3, 'r', '2025-01-01');
      INSERT INTO semesters (id, name, start_date, end_date, working_days, requirement, is_active) VALUES (1, 'V3 Sem', '2025-01-01', '2025-05-01', '["Mon","Wed"]', 80, 1);
      INSERT INTO subjects (id, semester_id, name, requirement_override) VALUES (1, 1, 'V3 Physics', 85);
      INSERT INTO attendance (id, slot_id, occurrence_id, semester_id, subject_id, slot_type, slot_day, start_time, end_time, date, status, auto_marked) VALUES (1, NULL, NULL, 1, 1, 'Lecture', 'Mon', '09:00', '10:00', '2025-01-06', 'present', 0);
    `)
    v3Db.pragma('user_version = 3')
    v3Db.close()

    await backupMod.restoreBackup('v3_legacy.db')
    const upgradedDb = getDb()
    assert.equal(databaseMod.getSchemaVersion(upgradedDb), migrationsMod.CURRENT_SCHEMA_VERSION)
    assert.equal(databaseMod.checkIntegrity(upgradedDb).ok, true)
    assert.deepEqual(upgradedDb.pragma('foreign_key_check'), [])

    const v3Subs = await invoke('subjects:getAll')
    assert.equal(v3Subs.length, 1)
    assert.equal(v3Subs[0].name, 'V3 Physics')
    assert.equal(v3Subs[0].requirement_override, 85)
    assert.ok((await invoke('grading:getProfiles')).length >= 4)

    // 2. Now create full v5 grading state, back it up, mutate live DB, and restore
    const customScale = getPresetConfig('gpa_10')
    customScale.name = 'Custom Institute 10'
    customScale.institution_name = 'Institute X'

    const sem = await invoke('semester:setup', {
      semesterName: 'V5 Graded Sem',
      startDate: '2025-08-01',
      endDate: '2025-12-01',
      workingDays: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
      requirement: 75,
      gradingConfig: customScale,
    })
    const sub = await invoke('subjects:create', {
      name: 'Thermodynamics',
      has_lecture: true,
      has_practical: false,
      has_tutorial: false,
      credits: 4,
      grading_mode: 'graded',
      exclude_from_cgpa: false,
    })
    await invoke('grading:createAssessment', {
      subject_id: sub.id,
      name: 'Endsem',
      weight: 100,
      max_marks: 100,
      obtained_marks: 82, // O => 10.0
    })
    await invoke('grading:finalizeSemester', sem.id)

    await backupMod.createBackup()
    const latestBackup = backupMod.listBackups().find((b) => b.name.startsWith('backup_'))
    assert.ok(latestBackup)

    // Mutate live DB after backup
    await invoke('grading:unlockSemester', sem.id)
    await invoke('subjects:update', sub.id, { credits: 1 })
    const assessList = await invoke('grading:getAssessments', sub.id)
    await invoke('grading:deleteAssessment', assessList[0].id)

    // Restore backup -> all profiles, snapshots, assessments, credits, and lock state must match
    await backupMod.restoreBackup(latestBackup.name)

    const restoredSem = (await invoke('semester:getAll')).find((s) => s.id === sem.id)
    assert.ok(restoredSem)
    assert.equal(restoredSem.is_grades_locked, 1)
    assert.ok(restoredSem.grading_snapshot_json)
    assert.ok(restoredSem.recorded_result_json)

    const restoredSubs = await invoke('subjects:getAll')
    const restoredSub = restoredSubs.find((s) => s.id === sub.id)
    assert.equal(restoredSub.credits, 4)
    assert.equal(restoredSub.grading_mode, 'graded')

    const restoredAssess = await invoke('grading:getAssessments', sub.id)
    assert.equal(restoredAssess.length, 1)
    assert.equal(restoredAssess[0].obtained_marks, 82)

    const restoredProfiles = await invoke('grading:getProfiles')
    assert.ok(restoredProfiles.some((p) => p.name === 'Custom Institute 10' && p.is_default === 1))

    const summary = await invoke('grading:getSummary')
    const semSum = summary.semesterSummaries.find((s) => s.semesterId === sem.id)
    assert.equal(semSum.sgpa, 10)
  })
})

test('holds db maintenance lock during restoreBackup() and releases it on completion or failure', async () => {
  await withTempAppDb(async ({ invoke }) => {
    await invoke('semester:setup', {
      semesterName: 'Lock Test Sem',
      startDate: '2025-01-01',
      endDate: '2025-06-01',
      workingDays: ['Mon'],
      requirement: 75,
    })
    await backupMod.createBackup()

    assert.equal(databaseMod.isDbMaintenanceLocked(), false)

    let sawLockedDuringBackupHook = false
    const origBackup = Database.prototype.backup
    Database.prototype.backup = function patchedBackup(...args) {
      if (databaseMod.isDbMaintenanceLocked()) {
        sawLockedDuringBackupHook = true
      }
      return origBackup.apply(this, args)
    }

    try {
      await backupMod.restoreBackup('backup_1.db')
      assert.equal(sawLockedDuringBackupHook, true)
      assert.equal(databaseMod.isDbMaintenanceLocked(), false)

      await assert.rejects(() => backupMod.restoreBackup('missing_backup.db'), /not found/)
      assert.equal(databaseMod.isDbMaintenanceLocked(), false)
    } finally {
      Database.prototype.backup = origBackup
    }
  })
})

test('createBackup rotates at 5 rolling files, upgrades real full-schema v6 backup on restore, and rolls back cleanly in Step 8b on Step 7 failure', async () => {
  const { CURRENT_SCHEMA_VERSION, runMigrationsOnDb } = loadDistMain('main/db/migrations.js')

  await withTempAppDb(async ({ db, invoke }) => {
    await invoke('semester:setup', {
      semesterName: 'Rotation & Rollback Sem',
      startDate: '2025-01-01',
      endDate: '2025-06-01',
      workingDays: ['Mon', 'Tue'],
      requirement: 75,
    })
    const liveSub = await invoke('subjects:create', {
      name: 'Live Guarded Course',
      has_lecture: true,
      has_practical: false,
      has_tutorial: false,
    })

    // 1. Test rolling backup rotation (> 5 copies keep exactly 5 rolling backup_1..backup_5 and rotate oldest -> backup_1 then backup_2)
    const backupsDir = backupMod.getBackupsDir()
    fs.mkdirSync(backupsDir, { recursive: true })
    const baseMs = Date.now() - 20_000
    for (let i = 1; i <= 5; i++) {
      await backupMod.createBackup()
      const p = path.join(backupsDir, `backup_${i}.db`)
      const t = new Date(baseMs + i * 1000)
      fs.utimesSync(p, t, t)
    }
    // Backup #6 must overwrite oldest slot (backup_1.db); mark its mtime newer than backup_2..5
    await backupMod.createBackup()
    fs.utimesSync(path.join(backupsDir, 'backup_1.db'), new Date(baseMs + 6000), new Date(baseMs + 6000))
    // Backup #7 must now overwrite backup_2.db!
    await backupMod.createBackup()
    assert.ok(
      fs.statSync(path.join(backupsDir, 'backup_2.db')).mtimeMs >
        fs.statSync(path.join(backupsDir, 'backup_3.db')).mtimeMs
    )
    const rollingFiles = fs
      .readdirSync(backupsDir)
      .filter((f) => /^backup_[0-9]+\.db$/.test(f))
      .sort()
    assert.deepEqual(rollingFiles, [
      'backup_1.db',
      'backup_2.db',
      'backup_3.db',
      'backup_4.db',
      'backup_5.db',
    ])

    // 2. Build a real full-schema v6 backup file, put a failing migration trigger in a copy for Step 8b, and test both
    const v6Path = path.join(backupsDir, 'full_v6_snapshot.db')
    const v6FailPath = path.join(backupsDir, 'full_v6_step7_fail.db')
    const v6Db = new Database(v6Path)
    v6Db.pragma('foreign_keys = ON')
    v6Db.exec(`
      CREATE TABLE app_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE semesters (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, start_date TEXT NOT NULL, end_date TEXT NOT NULL, working_days TEXT NOT NULL, requirement INTEGER NOT NULL DEFAULT 75, is_active INTEGER NOT NULL DEFAULT 1);
      CREATE TABLE subjects (id INTEGER PRIMARY KEY AUTOINCREMENT, semester_id INTEGER NOT NULL REFERENCES semesters(id) ON DELETE CASCADE, name TEXT NOT NULL, has_lecture INTEGER NOT NULL DEFAULT 1, has_practical INTEGER NOT NULL DEFAULT 0, has_tutorial INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE timetable_slots (id INTEGER PRIMARY KEY AUTOINCREMENT, subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE, type TEXT NOT NULL, day TEXT NOT NULL, start_time TEXT NOT NULL, end_time TEXT NOT NULL);
      CREATE TABLE attendance (id INTEGER PRIMARY KEY AUTOINCREMENT, slot_id INTEGER NOT NULL REFERENCES timetable_slots(id) ON DELETE CASCADE, date TEXT NOT NULL, status TEXT NOT NULL, auto_marked INTEGER NOT NULL DEFAULT 0, UNIQUE(slot_id, date));
      CREATE TABLE holidays (id INTEGER PRIMARY KEY AUTOINCREMENT, semester_id INTEGER NOT NULL REFERENCES semesters(id) ON DELETE CASCADE, start_date TEXT NOT NULL, end_date TEXT NOT NULL, name TEXT NOT NULL, type TEXT NOT NULL);
      CREATE TABLE chapters (id INTEGER PRIMARY KEY AUTOINCREMENT, subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE, name TEXT NOT NULL, rating INTEGER, sort_order INTEGER NOT NULL DEFAULT 0, updated_at TEXT);
      INSERT INTO semesters (id, name, start_date, end_date, working_days, requirement, is_active)
      VALUES (1, 'V6 Sem', '2025-01-01', '2025-06-01', '["Mon","Tue"]', 75, 1);
      INSERT INTO subjects (id, semester_id, name) VALUES (1, 1, 'V6 Course');
    `)
    runMigrationsOnDb(v6Db, 6)
    v6Db.close()

    fs.copyFileSync(v6Path, v6FailPath)
    const failDb = new Database(v6FailPath)
    failDb.exec(`
      CREATE TRIGGER abort_v7_in_step7
      BEFORE INSERT ON schema_migrations
      WHEN NEW.version = 7
      BEGIN
        SELECT RAISE(ABORT, 'Step 7 migration aborted');
      END;
    `)
    failDb.close()

    // Step 8b rollback: restoreBackup passes Steps 2/3, swaps in v6FailPath, fails Step 7, rolls back to .orig.tmp
    await assert.rejects(() => backupMod.restoreBackup('full_v6_step7_fail.db'), /Step 7 migration aborted/)
    assert.equal(databaseMod.isDbMaintenanceLocked(), false)
    assert.equal(fs.existsSync(`${databaseMod.getDbPath()}.orig.tmp`), false)
    assert.equal(fs.existsSync(`${databaseMod.getDbPath()}.restore.tmp`), false)
    const subsAfterRollback = await invoke('subjects:getAll')
    assert.equal(subsAfterRollback.length, 1)
    assert.equal(subsAfterRollback[0].id, liveSub.id)
    assert.equal(subsAfterRollback[0].name, 'Live Guarded Course')

    // Valid full-schema v6 backup restores and upgrades cleanly to v7
    await backupMod.restoreBackup('full_v6_snapshot.db')
    assert.equal(databaseMod.getSchemaVersion(), CURRENT_SCHEMA_VERSION)
    const subsAfterV6Restore = await invoke('subjects:getAll')
    assert.equal(subsAfterV6Restore.length, 1)
    assert.equal(subsAfterV6Restore[0].name, 'V6 Course')
  })
})

await runSuite('Electron Backup & Recovery Suite')
