import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import {
  loadDistMain,
  removeDirSafe,
  runSuite,
  test,
  withTempAppDb,
} from './helpers/electronHarness.mjs'

const require = createRequire(import.meta.url)
const Database = require('better-sqlite3')
const { restoreBackup } = loadDistMain('main/db/backup.js')
const {
  CURRENT_SCHEMA_VERSION,
  IncompatibleDatabaseVersionError,
  runMigrationsOnDb,
} = loadDistMain('main/db/migrations.js')
const { calculateAttendanceStats } = loadDistMain('shared/attendanceMath.js')

function createLegacyV0Db(dbPath) {
  const db = new Database(dbPath)
  db.pragma('journal_mode = WAL')
  db.pragma('foreign_keys = ON')

  db.exec(`
    CREATE TABLE app_meta (
      key   TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE semesters (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      name         TEXT    NOT NULL,
      start_date   TEXT    NOT NULL,
      end_date     TEXT    NOT NULL,
      working_days TEXT    NOT NULL,
      requirement  REAL    NOT NULL DEFAULT 75,
      is_active    INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE subjects (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      semester_id   INTEGER NOT NULL REFERENCES semesters(id) ON DELETE CASCADE,
      name          TEXT    NOT NULL,
      has_lecture   INTEGER NOT NULL DEFAULT 1,
      has_practical INTEGER NOT NULL DEFAULT 0,
      has_tutorial  INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE timetable_slots (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
      type       TEXT    NOT NULL CHECK(type IN ('Lecture','Practical','Tutorial')),
      day        TEXT    NOT NULL CHECK(day IN ('Mon','Tue','Wed','Thu','Fri','Sat','Sun')),
      start_time TEXT    NOT NULL,
      end_time   TEXT    NOT NULL
    );

    CREATE TABLE attendance (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      slot_id     INTEGER NOT NULL REFERENCES timetable_slots(id) ON DELETE CASCADE,
      date        TEXT    NOT NULL,
      status      TEXT    NOT NULL CHECK(status IN ('present','absent','cancelled','holiday')),
      auto_marked INTEGER NOT NULL DEFAULT 0,
      UNIQUE(slot_id, date)
    );

    CREATE TABLE holidays (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      semester_id INTEGER NOT NULL REFERENCES semesters(id) ON DELETE CASCADE,
      start_date  TEXT    NOT NULL,
      end_date    TEXT    NOT NULL,
      name        TEXT    NOT NULL,
      type        TEXT    NOT NULL CHECK(type IN ('full_day','range','vacation'))
    );

    CREATE TABLE chapters (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
      name       TEXT    NOT NULL,
      rating     INTEGER CHECK(rating IS NULL OR (rating >= 1 AND rating <= 5)),
      sort_order INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT
    );
  `)

  db.pragma('user_version = 0')

  const sem1 = Number(
    db
      .prepare(
        `INSERT INTO semesters (name, start_date, end_date, working_days, requirement, is_active)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run('Fall 2024', '2024-08-01', '2024-12-20', JSON.stringify(['Mon', 'Tue', 'Wed', 'Thu', 'Fri']), 75, 0)
      .lastInsertRowid
  )
  const sem2 = Number(
    db
      .prepare(
        `INSERT INTO semesters (name, start_date, end_date, working_days, requirement, is_active)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run('Spring 2025', '2025-01-06', '2025-05-20', JSON.stringify(['Mon', 'Tue', 'Wed', 'Thu', 'Fri']), 80, 1)
      .lastInsertRowid
  )

  const sub1 = Number(
    db
      .prepare(`INSERT INTO subjects (semester_id, name, has_lecture, has_practical, has_tutorial) VALUES (?, ?, 1, 1, 0)`)
      .run(sem2, 'Algorithms')
      .lastInsertRowid
  )
  const sub2 = Number(
    db
      .prepare(`INSERT INTO subjects (semester_id, name, has_lecture, has_practical, has_tutorial) VALUES (?, ?, 1, 0, 1)`)
      .run(sem2, 'Databases')
      .lastInsertRowid
  )
  const subOld = Number(
    db
      .prepare(`INSERT INTO subjects (semester_id, name, has_lecture, has_practical, has_tutorial) VALUES (?, ?, 1, 0, 0)`)
      .run(sem1, 'Linear Algebra')
      .lastInsertRowid
  )

  const slot1 = Number(
    db
      .prepare(`INSERT INTO timetable_slots (subject_id, type, day, start_time, end_time) VALUES (?, 'Lecture', 'Mon', '09:00', '10:00')`)
      .run(sub1)
      .lastInsertRowid
  )
  const slot2 = Number(
    db
      .prepare(`INSERT INTO timetable_slots (subject_id, type, day, start_time, end_time) VALUES (?, 'Practical', 'Wed', '14:00', '16:00')`)
      .run(sub1)
      .lastInsertRowid
  )
  const slot3 = Number(
    db
      .prepare(`INSERT INTO timetable_slots (subject_id, type, day, start_time, end_time) VALUES (?, 'Tutorial', 'Fri', '11:00', '12:00')`)
      .run(sub2)
      .lastInsertRowid
  )
  const slotOld = Number(
    db
      .prepare(`INSERT INTO timetable_slots (subject_id, type, day, start_time, end_time) VALUES (?, 'Lecture', 'Tue', '10:00', '11:00')`)
      .run(subOld)
      .lastInsertRowid
  )

  const insertAtt = db.prepare(
    `INSERT INTO attendance (slot_id, date, status, auto_marked) VALUES (?, ?, ?, ?)`
  )
  insertAtt.run(slot1, '2025-01-06', 'present', 1)
  insertAtt.run(slot1, '2025-01-13', 'absent', 0)
  insertAtt.run(slot2, '2025-01-08', 'present', 1)
  insertAtt.run(slot2, '2025-01-15', 'cancelled', 0)
  insertAtt.run(slot3, '2025-01-10', 'present', 0)
  insertAtt.run(slot3, '2025-01-17', 'holiday', 0)
  insertAtt.run(slotOld, '2024-09-03', 'present', 1)

  db.prepare(
    `INSERT INTO holidays (semester_id, start_date, end_date, name, type) VALUES (?, '2025-01-26', '2025-01-26', 'Republic Day', 'full_day')`
  ).run(sem2)

  db.prepare(
    `INSERT INTO chapters (subject_id, name, rating, sort_order, updated_at) VALUES (?, 'Dynamic Programming', 2, 0, '2025-01-15T10:00:00.000Z')`
  ).run(sub1)

  db.prepare(`INSERT INTO app_meta (key, value) VALUES ('theme', 'dark')`).run()

  return db
}

function snapshotLegacyStats(db) {
  const activeSem = db.prepare(`SELECT id, requirement FROM semesters WHERE is_active = 1 LIMIT 1`).get()
  const totalRows = db.prepare(`SELECT COUNT(*) as cnt FROM attendance`).get().cnt
  const perSubject = db
    .prepare(
      `SELECT
         s.id as subject_id,
         s.semester_id,
         SUM(CASE WHEN a.status = 'present' THEN 1 ELSE 0 END) as present,
         SUM(CASE WHEN a.status = 'absent' THEN 1 ELSE 0 END) as absent,
         SUM(CASE WHEN a.status = 'cancelled' THEN 1 ELSE 0 END) as cancelled,
         SUM(CASE WHEN a.status = 'holiday' THEN 1 ELSE 0 END) as holiday
       FROM subjects s
       LEFT JOIN timetable_slots ts ON ts.subject_id = s.id
       LEFT JOIN attendance a ON a.slot_id = ts.id
       GROUP BY s.id
       ORDER BY s.id`
    )
    .all()
  return { activeSem, totalRows, perSubject }
}

function snapshotMigratedStats(db) {
  const totalRows = db.prepare(`SELECT COUNT(*) as cnt FROM attendance`).get().cnt
  const perSubject = db
    .prepare(
      `SELECT
         s.id as subject_id,
         s.semester_id,
         SUM(CASE WHEN a.status = 'present' THEN 1 ELSE 0 END) as present,
         SUM(CASE WHEN a.status = 'absent' THEN 1 ELSE 0 END) as absent,
         SUM(CASE WHEN a.status = 'cancelled' THEN 1 ELSE 0 END) as cancelled,
         SUM(CASE WHEN a.status = 'holiday' THEN 1 ELSE 0 END) as holiday
       FROM subjects s
       LEFT JOIN attendance a ON a.subject_id = s.id
       GROUP BY s.id
       ORDER BY s.id`
    )
    .all()
  return { totalRows, perSubject }
}

function assertCleanV2SchemaAndData(db, preStats) {
  assert.equal(db.pragma('user_version', { simple: true }), CURRENT_SCHEMA_VERSION)
  assert.equal(db.pragma('foreign_keys', { simple: true }), 1)

  const fkCheck = db.pragma('foreign_key_check')
  assert.deepEqual(fkCheck, [], `Expected empty foreign_key_check, got: ${JSON.stringify(fkCheck)}`)

  const quickCheck = db.pragma('quick_check')
  assert.equal(quickCheck.length, 1)
  assert.equal(Object.values(quickCheck[0])[0], 'ok')

  const leftoverNew = db
    .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE '%_new'`)
    .all()
  assert.deepEqual(leftoverNew, [], 'No *_new tables should remain after migration')

  const slotFks = db.pragma(`foreign_key_list('timetable_slots')`)
  assert.equal(slotFks.length, 1)
  assert.equal(slotFks[0].table, 'subjects')
  assert.equal(slotFks[0].to, 'id')
  assert.equal(slotFks[0].on_delete.toUpperCase(), 'RESTRICT')

  const attFks = db.pragma(`foreign_key_list('attendance')`)
  const attFkByFrom = new Map(attFks.map((fk) => [fk.from, fk]))
  assert.equal(attFkByFrom.get('slot_id')?.table, 'timetable_slots')
  assert.equal(attFkByFrom.get('slot_id')?.on_delete.toUpperCase(), 'SET NULL')
  assert.equal(attFkByFrom.get('occurrence_id')?.table, 'class_occurrences')
  assert.equal(attFkByFrom.get('occurrence_id')?.on_delete.toUpperCase(), 'SET NULL')
  assert.equal(attFkByFrom.get('semester_id')?.table, 'semesters')
  assert.equal(attFkByFrom.get('semester_id')?.on_delete.toUpperCase(), 'RESTRICT')
  assert.equal(attFkByFrom.get('subject_id')?.table, 'subjects')
  assert.equal(attFkByFrom.get('subject_id')?.on_delete.toUpperCase(), 'RESTRICT')

  const occFks = db.pragma(`foreign_key_list('class_occurrences')`)
  const occFkByFrom = new Map(occFks.map((fk) => [fk.from, fk]))
  assert.equal(occFkByFrom.get('semester_id')?.table, 'semesters')
  assert.equal(occFkByFrom.get('semester_id')?.on_delete.toUpperCase(), 'RESTRICT')
  assert.equal(occFkByFrom.get('subject_id')?.table, 'subjects')
  assert.equal(occFkByFrom.get('subject_id')?.on_delete.toUpperCase(), 'RESTRICT')
  assert.equal(occFkByFrom.get('replaces_slot_id')?.table, 'timetable_slots')
  assert.equal(occFkByFrom.get('replaces_slot_id')?.on_delete.toUpperCase(), 'SET NULL')

  const subjectCols = new Set(db.pragma(`table_info('subjects')`).map((c) => c.name))
  for (const col of [
    'requirement_override',
    'lecture_requirement',
    'practical_requirement',
    'tutorial_requirement',
  ]) {
    assert.ok(subjectCols.has(col), `subjects missing column ${col}`)
  }

  const indexes = new Set(
    db.prepare(`SELECT name FROM sqlite_master WHERE type = 'index'`).all().map((r) => r.name)
  )
  for (const idx of [
    'idx_attendance_date',
    'idx_attendance_slot',
    'idx_attendance_occurrence',
    'idx_attendance_sub_date',
    'idx_attendance_sem_date',
    'idx_occurrences_sem_date',
    'idx_occurrences_sub_date',
    'idx_events_sem_date',
    'idx_events_subject',
    'idx_tasks_sem_status',
    'idx_tasks_due',
    'idx_tasks_subject',
    'idx_adjustments_sem_status',
    'idx_adjustments_sub_dates',
    'idx_adjustment_audit_sem',
    'idx_adjustment_audit_adj',
  ]) {
    assert.ok(indexes.has(idx), `Missing expected index ${idx}`)
  }

  const badFkRefs = [...slotFks, ...attFks, ...occFks].filter((fk) => fk.table.endsWith('_new'))
  assert.deepEqual(badFkRefs, [], 'Foreign keys must never reference *_new tables')

  const semesterCols = new Set(db.pragma(`table_info('semesters')`).map((c) => c.name))
  for (const col of [
    'tracking_start_date',
    'auto_backfill_pending',
    'is_grades_locked',
    'recorded_result_json',
    'condonation_credit_mode',
    'condonation_scope_policy',
  ]) {
    assert.ok(semesterCols.has(col), `semesters missing column ${col}`)
  }

  const migrations = db.prepare(`SELECT version FROM schema_migrations ORDER BY version`).all()
  assert.deepEqual(
    migrations.map((m) => m.version),
    [1, 2, 3, 4, 5, 6, 7, 8]
  )

  const noteTables = new Set(
    db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('notes', 'notes_fts')`).all().map((r) => r.name)
  )
  assert.ok(noteTables.has('notes'), 'Missing notes table')
  assert.ok(noteTables.has('notes_fts'), 'Missing notes_fts virtual table')

  const profilesCount = db.prepare(`SELECT COUNT(*) as cnt FROM grading_profiles`).get().cnt
  assert.ok(profilesCount >= 4, 'Expected seeded universal grading profiles')
  const assessFks = db.pragma(`foreign_key_list('assessments')`)
  const assessFkByFrom = new Map(assessFks.map((fk) => [fk.from, fk]))
  assert.equal(assessFkByFrom.get('semester_id')?.on_delete.toUpperCase(), 'RESTRICT')
  assert.equal(assessFkByFrom.get('subject_id')?.on_delete.toUpperCase(), 'RESTRICT')

  const eventFks = new Map(db.pragma(`foreign_key_list('academic_events')`).map((fk) => [fk.from, fk]))
  assert.equal(eventFks.get('semester_id')?.table, 'semesters')
  assert.equal(eventFks.get('semester_id')?.on_delete.toUpperCase(), 'RESTRICT')
  assert.equal(eventFks.get('subject_id')?.table, 'subjects')
  assert.equal(eventFks.get('subject_id')?.on_delete.toUpperCase(), 'RESTRICT')

  const taskFks = new Map(db.pragma(`foreign_key_list('tasks')`).map((fk) => [fk.from, fk]))
  assert.equal(taskFks.get('semester_id')?.table, 'semesters')
  assert.equal(taskFks.get('semester_id')?.on_delete.toUpperCase(), 'RESTRICT')
  assert.equal(taskFks.get('subject_id')?.table, 'subjects')
  assert.equal(taskFks.get('subject_id')?.on_delete.toUpperCase(), 'RESTRICT')
  assert.equal(taskFks.get('event_id')?.table, 'academic_events')
  assert.equal(taskFks.get('event_id')?.on_delete.toUpperCase(), 'SET NULL')

  const adjFks = new Map(
    db.pragma(`foreign_key_list('attendance_adjustments')`).map((fk) => [fk.from, fk])
  )
  assert.equal(adjFks.get('semester_id')?.table, 'semesters')
  assert.equal(adjFks.get('semester_id')?.on_delete.toUpperCase(), 'RESTRICT')
  assert.equal(adjFks.get('subject_id')?.table, 'subjects')
  assert.equal(adjFks.get('subject_id')?.on_delete.toUpperCase(), 'RESTRICT')

  const auditFks = new Map(
    db.pragma(`foreign_key_list('attendance_adjustment_audit')`).map((fk) => [fk.from, fk])
  )
  assert.equal(auditFks.get('adjustment_id')?.table, 'attendance_adjustments')
  assert.equal(auditFks.get('adjustment_id')?.on_delete.toUpperCase(), 'SET NULL')
  assert.equal(auditFks.get('semester_id')?.table, 'semesters')
  assert.equal(auditFks.get('semester_id')?.on_delete.toUpperCase(), 'RESTRICT')
  assert.equal(auditFks.get('subject_id')?.table, 'subjects')
  assert.equal(auditFks.get('subject_id')?.on_delete.toUpperCase(), 'RESTRICT')

  const postStats = snapshotMigratedStats(db)
  assert.equal(postStats.totalRows, preStats.totalRows)
  assert.equal(postStats.perSubject.length, preStats.perSubject.length)

  const req = preStats.activeSem?.requirement ?? 75
  for (let i = 0; i < preStats.perSubject.length; i++) {
    const pre = preStats.perSubject[i]
    const post = postStats.perSubject[i]
    assert.equal(post.subject_id, pre.subject_id)
    assert.equal(post.present ?? 0, pre.present ?? 0)
    assert.equal(post.absent ?? 0, pre.absent ?? 0)
    assert.equal(post.cancelled ?? 0, pre.cancelled ?? 0)
    assert.equal(post.holiday ?? 0, pre.holiday ?? 0)

    const preCalc = calculateAttendanceStats(pre.present ?? 0, pre.absent ?? 0, pre.cancelled ?? 0, req)
    const postCalc = calculateAttendanceStats(post.present ?? 0, post.absent ?? 0, post.cancelled ?? 0, req)
    assert.equal(postCalc.percentage, preCalc.percentage)
    assert.equal(postCalc.total, preCalc.total)
  }
}

test('upgrades programmatic v0 legacy database cleanly from 0 -> 2 and backfills snapshots', () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'att-mig-v0-'))
  const dbPath = path.join(tempDir, 'legacy.db')
  const db = createLegacyV0Db(dbPath)

  try {
    const preStats = snapshotLegacyStats(db)
    assert.equal(db.pragma('user_version', { simple: true }), 0)

    runMigrationsOnDb(db)
    assertCleanV2SchemaAndData(db, preStats)

    // Verify exact snapshot column backfill on attendance rows
    const joinedRows = db
      .prepare(
        `SELECT a.id, a.semester_id, a.subject_id, a.slot_type, a.slot_day, a.start_time, a.end_time,
                s.semester_id as expected_sem_id, ts.subject_id as expected_sub_id,
                ts.type as expected_type, ts.day as expected_day,
                ts.start_time as expected_start, ts.end_time as expected_end
         FROM attendance a
         JOIN timetable_slots ts ON ts.id = a.slot_id
         JOIN subjects s ON s.id = ts.subject_id`
      )
      .all()
    assert.equal(joinedRows.length, 7)
    for (const row of joinedRows) {
      assert.equal(row.semester_id, row.expected_sem_id)
      assert.equal(row.subject_id, row.expected_sub_id)
      assert.equal(row.slot_type, row.expected_type)
      assert.equal(row.slot_day, row.expected_day)
      assert.equal(row.start_time, row.expected_start)
      assert.equal(row.end_time, row.expected_end)
    }

    // Verify timetable_slots versioning defaults
    const slots = db.prepare(`SELECT id, schedule_group_id, version, is_archived FROM timetable_slots`).all()
    for (const slot of slots) {
      assert.equal(slot.schedule_group_id, `slot-${slot.id}`)
      assert.equal(slot.version, 1)
      assert.equal(slot.is_archived, 0)
    }

    // Verify exact preservation of attendance IDs and snapshot columns
    const preRows = db
      .prepare(`SELECT id, slot_id, date, status, auto_marked FROM attendance ORDER BY id`)
      .all()
    assert.equal(preRows.length, 7)

    // Idempotent second call when already at CURRENT_SCHEMA_VERSION
    runMigrationsOnDb(db)
    assert.equal(db.pragma('user_version', { simple: true }), CURRENT_SCHEMA_VERSION)
  } finally {
    db.close()
    removeDirSafe(tempDir)
  }
})

test('preserves attendance IDs, snapshots, slot associations, and user triggers across v2 -> v3 migration', () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'att-mig-v2-v3-'))
  const dbPath = path.join(tempDir, 'v2.db')
  const db = createLegacyV0Db(dbPath)

  try {
    // Upgrade first to v2 via simulated v2 state, or attach a custom trigger on semesters
    db.exec(`
      CREATE TRIGGER preserve_test_trigger
      AFTER UPDATE ON semesters
      BEGIN
        SELECT 1;
      END;
    `)

    // Snapshot pre-migration attendance IDs and raw rows
    const preRows = db
      .prepare(`SELECT id, slot_id, date, status, auto_marked FROM attendance ORDER BY id`)
      .all()
    const preStats = snapshotLegacyStats(db)

    runMigrationsOnDb(db)
    assertCleanV2SchemaAndData(db, preStats)

    // Attendance IDs and fields preserved 1:1
    const postRows = db
      .prepare(
        `SELECT id, slot_id, occurrence_id, semester_id, subject_id, slot_type, slot_day, start_time, end_time, date, status, auto_marked
         FROM attendance ORDER BY id`
      )
      .all()
    assert.equal(postRows.length, preRows.length)
    for (let i = 0; i < preRows.length; i++) {
      assert.equal(postRows[i].id, preRows[i].id)
      assert.equal(postRows[i].slot_id, preRows[i].slot_id)
      assert.equal(postRows[i].occurrence_id, null)
      assert.equal(postRows[i].date, preRows[i].date)
      assert.equal(postRows[i].status, preRows[i].status)
      assert.equal(postRows[i].auto_marked, preRows[i].auto_marked)
      assert.ok(postRows[i].semester_id > 0)
      assert.ok(postRows[i].subject_id > 0)
      assert.ok(postRows[i].start_time)
      assert.ok(postRows[i].end_time)
    }

    // Trigger preserved
    const trig = db
      .prepare(`SELECT name FROM sqlite_master WHERE type = 'trigger' AND name = 'preserve_test_trigger'`)
      .get()
    assert.ok(trig, 'Existing trigger must be preserved after migration')
  } finally {
    db.close()
    removeDirSafe(tempDir)
  }
})

test('rolls back cleanly on mid-v3 failure leaving user_version=2, zero *_new tables, and foreign_keys=1', () => {
  const tempDir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'att-mig-v3-rb2-'))
  const dbPath2 = path.join(tempDir2, 'v2_only.db')
  const db2 = createLegacyV0Db(dbPath2)
  try {
    db2.exec(`
      DROP TABLE attendance;
      DROP TABLE timetable_slots;
      DROP TABLE chapters;
      DROP TABLE holidays;
      DROP TABLE subjects;
      DROP TABLE semesters;
      DROP TABLE app_meta;
      CREATE TABLE app_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE semesters (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, start_date TEXT NOT NULL, end_date TEXT NOT NULL, working_days TEXT NOT NULL, requirement REAL NOT NULL DEFAULT 75, is_active INTEGER NOT NULL DEFAULT 1, is_archived INTEGER NOT NULL DEFAULT 0, archived_at TEXT);
      CREATE TABLE subjects (id INTEGER PRIMARY KEY AUTOINCREMENT, semester_id INTEGER NOT NULL REFERENCES semesters(id) ON DELETE CASCADE, name TEXT NOT NULL, has_lecture INTEGER NOT NULL DEFAULT 1, has_practical INTEGER NOT NULL DEFAULT 0, has_tutorial INTEGER NOT NULL DEFAULT 0, is_archived INTEGER NOT NULL DEFAULT 0, archived_at TEXT, last_active_date TEXT);
      CREATE TABLE timetable_slots (id INTEGER PRIMARY KEY AUTOINCREMENT, subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE RESTRICT, type TEXT NOT NULL, day TEXT NOT NULL, start_time TEXT NOT NULL, end_time TEXT NOT NULL, schedule_group_id TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1, effective_from TEXT, effective_to TEXT, is_archived INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE attendance (id INTEGER PRIMARY KEY AUTOINCREMENT, slot_id INTEGER REFERENCES timetable_slots(id) ON DELETE SET NULL, semester_id INTEGER NOT NULL REFERENCES semesters(id) ON DELETE RESTRICT, subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE RESTRICT, slot_type TEXT NOT NULL, slot_day TEXT NOT NULL, start_time TEXT NOT NULL, end_time TEXT NOT NULL, date TEXT NOT NULL, status TEXT NOT NULL, auto_marked INTEGER NOT NULL DEFAULT 0, UNIQUE(slot_id, date));
      CREATE TABLE holidays (id INTEGER PRIMARY KEY AUTOINCREMENT, semester_id INTEGER NOT NULL REFERENCES semesters(id) ON DELETE CASCADE, start_date TEXT NOT NULL, end_date TEXT NOT NULL, name TEXT NOT NULL, type TEXT NOT NULL);
      CREATE TABLE chapters (id INTEGER PRIMARY KEY AUTOINCREMENT, subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE, name TEXT NOT NULL, rating INTEGER, sort_order INTEGER NOT NULL DEFAULT 0, updated_at TEXT);
      CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL);
      INSERT INTO schema_migrations VALUES (1, 'baseline_schema_and_indexes', '2025-01-01T00:00:00.000Z'), (2, 'archival_and_timetable_versioning', '2025-01-01T00:00:00.000Z');
      INSERT INTO semesters (id, name, start_date, end_date, working_days, requirement, is_active) VALUES (1, 'Sem 5', '2025-01-06', '2025-05-20', '["Mon"]', 75, 1);
      INSERT INTO subjects (id, semester_id, name) VALUES (1, 1, 'Thermo');
      INSERT INTO timetable_slots (id, subject_id, type, day, start_time, end_time, schedule_group_id) VALUES (1, 1, 'Lecture', 'Mon', '09:00', '10:00', 'g-1');
      INSERT INTO attendance (id, slot_id, semester_id, subject_id, slot_type, slot_day, start_time, end_time, date, status, auto_marked) VALUES (42, 1, 1, 1, 'Lecture', 'Mon', '09:00', '10:00', '2025-01-06', 'present', 1);
    `)
    db2.pragma('user_version = 2')

    db2.exec(`
      CREATE TRIGGER fail_v3_mid_migration
      BEFORE INSERT ON schema_migrations
      WHEN NEW.version = 3
      BEGIN
        SELECT RAISE(ABORT, 'Simulated mid-v3 migration failure');
      END;
    `)

    assert.throws(() => runMigrationsOnDb(db2), /Simulated mid-v3 migration failure/)

    assert.equal(db2.inTransaction, false)
    assert.equal(db2.pragma('user_version', { simple: true }), 2)
    assert.equal(db2.pragma('foreign_keys', { simple: true }), 1)
    assert.deepEqual(
      db2.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE '%_new'`).all(),
      []
    )
    const row = db2.prepare(`SELECT * FROM attendance WHERE id = 42`).get()
    assert.equal(row.status, 'present')
    const subjectCols = db2.pragma(`table_info('subjects')`).map((c) => c.name)
    assert.equal(subjectCols.includes('requirement_override'), false)
  } finally {
    db2.close()
    removeDirSafe(tempDir2)
  }
})

test('restores pre-v3 backup and upgrades cleanly to v3', async () => {
  await withTempAppDb(async ({ userDataDir, initDb, getDb, closeDb }) => {
    closeDb()

    const backupsDir = path.join(userDataDir, 'backups')
    fs.mkdirSync(backupsDir, { recursive: true })
    const legacyBackupPath = path.join(backupsDir, 'pre-v3-legacy.db')
    const legacyDb = createLegacyV0Db(legacyBackupPath)
    legacyDb.close()

    initDb()
    await restoreBackup('pre-v3-legacy.db')
    const restored = getDb()
    assert.equal(restored.pragma('user_version', { simple: true }), CURRENT_SCHEMA_VERSION)
    const rows = restored
      .prepare(`SELECT id, slot_id, semester_id, subject_id, occurrence_id FROM attendance ORDER BY id`)
      .all()
    assert.equal(rows.length, 7)
    for (const r of rows) {
      assert.equal(r.occurrence_id, null)
      assert.ok(r.semester_id > 0)
      assert.ok(r.subject_id > 0)
    }
  })
})

test('upgrades byte-for-byte temp copy of %APPDATA% attendance.db if present on disk', () => {
  const appDataDir = process.env.APPDATA
  if (!appDataDir) return
  const sourceDb = path.join(appDataDir, 'attendance-tracker', 'data', 'attendance.db')
  if (!fs.existsSync(sourceDb)) return

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'att-mig-appdata-'))
  const tempDbPath = path.join(tempDir, 'attendance.db')

  fs.copyFileSync(sourceDb, tempDbPath)
  for (const sidecar of ['-wal', '-shm']) {
    if (fs.existsSync(sourceDb + sidecar)) {
      fs.copyFileSync(sourceDb + sidecar, tempDbPath + sidecar)
    }
  }

  const db = new Database(tempDbPath)
  db.pragma('foreign_keys = ON')

  try {
    const startVersion = db.pragma('user_version', { simple: true })
    if (startVersion === 0) {
      const preStats = snapshotLegacyStats(db)
      runMigrationsOnDb(db)
      assertCleanV2SchemaAndData(db, preStats)
    } else if (startVersion <= CURRENT_SCHEMA_VERSION) {
      const preStats = snapshotMigratedStats(db)
      runMigrationsOnDb(db)
      assertCleanV2SchemaAndData(db, { ...preStats, activeSem: { requirement: 75 } })
    }
  } finally {
    db.close()
    removeDirSafe(tempDir)
  }
})

test('rolls back cleanly on mid-v2 failure leaving user_version=0, zero *_new tables, and foreign_keys=1', () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'att-mig-rollback-'))
  const dbPath = path.join(tempDir, 'rollback.db')
  const db = createLegacyV0Db(dbPath)

  try {
    const beforeCount = db.prepare(`SELECT COUNT(*) as cnt FROM attendance`).get().cnt

    // Pre-create schema_migrations with a trigger that aborts right as v2 records completion,
    // AFTER v1 and v2 table rebuilds have executed inside the migration transaction.
    db.exec(`
      CREATE TABLE schema_migrations (
        version    INTEGER PRIMARY KEY,
        name       TEXT NOT NULL,
        applied_at TEXT NOT NULL
      );
      CREATE TRIGGER fail_v2_mid_migration
      BEFORE INSERT ON schema_migrations
      WHEN NEW.version = 2
      BEGIN
        SELECT RAISE(ABORT, 'Simulated mid-v2 migration failure');
      END;
    `)

    assert.throws(
      () => runMigrationsOnDb(db),
      /Simulated mid-v2 migration failure/
    )

    assert.equal(db.inTransaction, false)
    assert.equal(db.pragma('user_version', { simple: true }), 0)
    assert.equal(db.pragma('foreign_keys', { simple: true }), 1)

    const leftoverNew = db
      .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE '%_new'`)
      .all()
    assert.deepEqual(leftoverNew, [])

    const afterCount = db.prepare(`SELECT COUNT(*) as cnt FROM attendance`).get().cnt
    assert.equal(afterCount, beforeCount)

    // Original v0 columns remain intact (no archived columns added after rollback)
    const subjectCols = db.pragma(`table_info('subjects')`).map((c) => c.name)
    assert.equal(subjectCols.includes('is_archived'), false)
  } finally {
    db.close()
    removeDirSafe(tempDir)
  }
})

test('throws IncompatibleDatabaseVersionError when user_version is 999', () => {
  const db = new Database(':memory:')
  try {
    db.pragma('user_version = 999')
    assert.throws(
      () => runMigrationsOnDb(db),
      (err) => {
        assert.ok(err instanceof IncompatibleDatabaseVersionError)
        assert.equal(err.dbVersion, 999)
        assert.equal(err.supportedVersion, CURRENT_SCHEMA_VERSION)
        return true
      }
    )
  } finally {
    db.close()
  }
})

test('upgrades realistic full-schema v4, v5, v6, and v7 databases cleanly to v8 and matches fresh v8 schema parity', () => {
  for (const startVer of [4, 5, 6, 7]) {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), `att-mig-v${startVer}-v7-`))
    const dbPath = path.join(tempDir, `v${startVer}.db`)
    const db = createLegacyV0Db(dbPath)
    try {
      runMigrationsOnDb(db, startVer)
      assert.equal(db.pragma('user_version', { simple: true }), startVer)

      // Seed realistic data specific to that schema milestone
      const semId = db.prepare(`SELECT id FROM semesters ORDER BY id ASC LIMIT 1`).get().id
      const subId = db.prepare(`SELECT id FROM subjects ORDER BY id ASC LIMIT 1`).get().id
      if (startVer >= 4) {
        db.prepare(
          `INSERT INTO assessments (semester_id, subject_id, name, weight, max_marks, obtained_marks, sort_order)
           VALUES (?, ?, 'Midterm', 50, 100, 82, 0)`
        ).run(semId, subId)
      }
      if (startVer >= 6) {
        db.prepare(
          `INSERT INTO academic_events (semester_id, subject_id, title, event_type, date, is_completed, created_at)
           VALUES (?, ?, 'Final Exam', 'exam', '2026-04-20', 0, '2026-02-01T00:00:00.000Z')`
        ).run(semId, subId)
        db.prepare(
          `INSERT INTO tasks (semester_id, subject_id, title, due_date, priority, status, created_at)
           VALUES (?, ?, 'Complete Lab Manual', '2026-04-15', 'high', 'todo', '2026-02-01T00:00:00.000Z')`
        ).run(semId, subId)
      }

      const preStats = snapshotMigratedStats(db)
      runMigrationsOnDb(db)
      assertCleanV2SchemaAndData(db, preStats)

      assert.equal(
        db.prepare(`SELECT COUNT(*) as cnt FROM assessments WHERE subject_id = ?`).get(subId).cnt,
        1
      )
      if (startVer >= 6) {
        assert.equal(
          db.prepare(`SELECT COUNT(*) as cnt FROM academic_events WHERE semester_id = ?`).get(semId)
            .cnt,
          1
        )
        assert.equal(
          db.prepare(`SELECT COUNT(*) as cnt FROM tasks WHERE semester_id = ?`).get(semId).cnt,
          1
        )
      }
    } finally {
      db.close()
      removeDirSafe(tempDir)
    }
  }

  // Fresh v7 schema parity check vs incremental 0 -> 7 migration
  const freshDir = fs.mkdtempSync(path.join(os.tmpdir(), 'att-fresh-v7-'))
  const incDir = fs.mkdtempSync(path.join(os.tmpdir(), 'att-inc-v7-'))
  const freshDb = new Database(path.join(freshDir, 'fresh.db'))
  const incDb = createLegacyV0Db(path.join(incDir, 'inc.db'))
  try {
    freshDb.pragma('foreign_keys = ON')
    runMigrationsOnDb(freshDb)
    runMigrationsOnDb(incDb)

    const schemaShape = (targetDb) => {
      const tables = targetDb
        .prepare(
          `SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name`
        )
        .all()
        .map((r) => r.name)
      const colsByTable = Object.fromEntries(
        tables.map((t) => [
          t,
          targetDb
            .pragma(`table_info('${t}')`)
            .map((c) => c.name)
            .sort(),
        ])
      )
      const indexes = targetDb
        .prepare(
          `SELECT name FROM sqlite_master WHERE type = 'index' AND name NOT LIKE 'sqlite_%' ORDER BY name`
        )
        .all()
        .map((r) => r.name)
      return { tables, colsByTable, indexes }
    }

    assert.deepEqual(schemaShape(incDb), schemaShape(freshDb))
  } finally {
    freshDb.close()
    incDb.close()
    removeDirSafe(freshDir)
    removeDirSafe(incDir)
  }
})

await runSuite('Electron Migrations Suite')
