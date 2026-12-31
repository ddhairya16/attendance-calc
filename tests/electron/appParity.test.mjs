import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import {
  installElectronMock,
  invokeIpc,
  loadDistMain,
  registerAllIpcHandlers,
  removeDirSafe,
  runSuite,
  setUserDataDir,
  test,
} from './helpers/electronHarness.mjs'

const require = createRequire(import.meta.url)
const Database = require('better-sqlite3')

const databaseMod = loadDistMain('main/db/database.js')
const migrationsMod = loadDistMain('main/db/migrations.js')
const { calculateAttendanceStats } = loadDistMain('shared/attendanceMath.js')

function calendarDayColor(s) {
  if (!s || s.total === 0) return 'none'
  const denom = s.total - s.cancelled
  if (denom <= 0) return 'none'
  const pct = s.present / denom
  if (pct >= 1) return 'green'
  if (pct >= 0.5) return 'yellow'
  return 'red'
}

/**
 * Computes expected application-level stats directly against a pure v0 database
 * (before migration v1/v2 runs), using the exact mathematical rules of the app.
 */
function computeExpectedAppSnapshotFromV0(db) {
  const activeSem = db
    .prepare(`SELECT * FROM semesters WHERE is_active = 1 ORDER BY id DESC LIMIT 1`)
    .get()
  assert.ok(activeSem, 'Expected active semester in v0 DB')

  const subjects = db
    .prepare(`SELECT * FROM subjects WHERE semester_id = ? ORDER BY name`)
    .all(activeSem.id)

  const subjectStats = subjects.map((subject) => {
    const raw = db
      .prepare(
        `SELECT
           SUM(CASE WHEN a.status = 'present'   THEN 1 ELSE 0 END) as present,
           SUM(CASE WHEN a.status = 'absent'    THEN 1 ELSE 0 END) as absent,
           SUM(CASE WHEN a.status = 'cancelled' THEN 1 ELSE 0 END) as cancelled
         FROM attendance a
         JOIN timetable_slots ts ON ts.id = a.slot_id
         WHERE ts.subject_id = ? AND a.status != 'holiday'`
      )
      .get(subject.id)

    const stats = calculateAttendanceStats(
      raw?.present ?? 0,
      raw?.absent ?? 0,
      raw?.cancelled ?? 0,
      activeSem.requirement
    )

    const compRows = db
      .prepare(
        `SELECT
           ts.type,
           SUM(CASE WHEN a.status = 'present'   THEN 1 ELSE 0 END) as present,
           SUM(CASE WHEN a.status = 'absent'    THEN 1 ELSE 0 END) as absent,
           SUM(CASE WHEN a.status = 'cancelled' THEN 1 ELSE 0 END) as cancelled
         FROM attendance a
         JOIN timetable_slots ts ON ts.id = a.slot_id
         WHERE ts.subject_id = ? AND a.status != 'holiday'
         GROUP BY ts.type`
      )
      .all(subject.id)
    const compMap = new Map(compRows.map((r) => [r.type, r]))
    const componentStats = []
    for (const compType of ['Lecture', 'Practical', 'Tutorial']) {
      const enabled =
        (compType === 'Lecture' && subject.has_lecture === 1) ||
        (compType === 'Practical' && subject.has_practical === 1) ||
        (compType === 'Tutorial' && subject.has_tutorial === 1)
      const row = compMap.get(compType)
      if (!enabled && !row) continue
      const cs = calculateAttendanceStats(
        row?.present ?? 0,
        row?.absent ?? 0,
        row?.cancelled ?? 0,
        activeSem.requirement
      )
      componentStats.push({
        type: compType,
        total: cs.total,
        present: cs.present,
        absent: cs.absent,
        cancelled: cs.cancelled,
        percentage: cs.percentage,
        requirement: activeSem.requirement,
        safeBunks: cs.safeBunks,
        lecturesNeeded: cs.lecturesNeeded,
        status: cs.status,
      })
    }

    return {
      subjectId: subject.id,
      subjectName: subject.name,
      ...stats,
      componentStats,
    }
  })

  const overallRaw = db
    .prepare(
      `SELECT
         SUM(CASE WHEN a.status = 'present'   THEN 1 ELSE 0 END) as present,
         SUM(CASE WHEN a.status = 'absent'    THEN 1 ELSE 0 END) as absent,
         SUM(CASE WHEN a.status = 'cancelled' THEN 1 ELSE 0 END) as cancelled
       FROM attendance a
       JOIN timetable_slots ts ON ts.id = a.slot_id
       JOIN subjects s ON s.id = ts.subject_id
       WHERE s.semester_id = ? AND a.status != 'holiday'`
    )
    .get(activeSem.id)

  const overallCalc = calculateAttendanceStats(
    overallRaw?.present ?? 0,
    overallRaw?.absent ?? 0,
    overallRaw?.cancelled ?? 0,
    activeSem.requirement
  )
  const overallStats = {
    totalLectures: overallCalc.total,
    attended: overallCalc.present,
    missed: overallCalc.absent,
    percentage: overallCalc.percentage,
    safeBunks: overallCalc.safeBunks,
    lecturesNeeded: overallCalc.lecturesNeeded,
    requirement: activeSem.requirement,
  }

  const chapters = db
    .prepare(
      `SELECT c.id, c.subject_id, c.name, c.rating, c.sort_order, c.updated_at, s.name AS subject_name
       FROM chapters c
       JOIN subjects s ON s.id = c.subject_id
       WHERE s.semester_id = ?
       ORDER BY s.name ASC, c.sort_order ASC, c.id ASC`
    )
    .all(activeSem.id)

  const focusChapters = db
    .prepare(
      `SELECT c.id, c.subject_id, c.name, c.rating, c.sort_order, c.updated_at, s.name AS subject_name
       FROM chapters c
       JOIN subjects s ON s.id = c.subject_id
       WHERE s.semester_id = ? AND c.rating IS NOT NULL AND c.rating <= 3
       ORDER BY c.rating ASC, c.updated_at DESC, c.id ASC`
    )
    .all(activeSem.id)

  const history = db
    .prepare(
      `SELECT a.id, a.slot_id, ts.type as slot_type, ts.day as slot_day,
              ts.start_time, ts.end_time, s.name as subject_name,
              a.date, a.status, a.auto_marked
       FROM attendance a
       JOIN timetable_slots ts ON ts.id = a.slot_id
       JOIN subjects s ON s.id = ts.subject_id
       WHERE s.semester_id = ?
       ORDER BY a.date DESC, ts.start_time`
    )
    .all(activeSem.id)

  const months = db
    .prepare(
      `SELECT DISTINCT CAST(substr(a.date, 1, 4) AS INTEGER) as yr, CAST(substr(a.date, 6, 2) AS INTEGER) as mo
       FROM attendance a
       JOIN timetable_slots ts ON ts.id = a.slot_id
       JOIN subjects s ON s.id = ts.subject_id
       WHERE s.semester_id = ?
       ORDER BY yr, mo`
    )
    .all(activeSem.id)

  const calendarByMonth = months.map(({ yr, mo }) => {
    const mm = String(mo).padStart(2, '0')
    const daysInMonth = new Date(yr, mo, 0).getDate()
    const rows = db
      .prepare(
        `SELECT
           a.date,
           COUNT(*) as total,
           SUM(CASE WHEN a.status = 'present'   THEN 1 ELSE 0 END) as present,
           SUM(CASE WHEN a.status = 'absent'    THEN 1 ELSE 0 END) as absent,
           SUM(CASE WHEN a.status = 'cancelled' THEN 1 ELSE 0 END) as cancelled
         FROM attendance a
         JOIN timetable_slots ts ON ts.id = a.slot_id
         JOIN subjects s ON s.id = ts.subject_id
         WHERE s.semester_id = ?
           AND a.date BETWEEN ? AND ?
           AND a.status != 'holiday'
         GROUP BY a.date
         ORDER BY a.date`
      )
      .all(activeSem.id, `${yr}-${mm}-01`, `${yr}-${mm}-${String(daysInMonth).padStart(2, '0')}`)

    return {
      yr,
      mo,
      days: rows.map((r) => ({ ...r, color: calendarDayColor(r) })),
    }
  })

  return { subjectStats, overallStats, chapters, focusChapters, history, calendarByMonth }
}

async function verifyAppLevelParityAgainstV0(sourceV0DbPath) {
  installElectronMock()
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'att-app-parity-'))
  const dataDir = path.join(tempDir, 'data')
  fs.mkdirSync(dataDir, { recursive: true })
  const liveDbPath = path.join(dataDir, 'attendance.db')
  fs.copyFileSync(sourceV0DbPath, liveDbPath)

  setUserDataDir(tempDir)
  registerAllIpcHandlers()

  try {
    // 1. Read expected snapshot directly from v0 BEFORE migration
    const preDb = new Database(liveDbPath, { readonly: true })
    assert.equal(preDb.pragma('user_version', { simple: true }), 0)
    const expected = computeExpectedAppSnapshotFromV0(preDb)
    preDb.close()

    // 2. Migrate v0 -> current schema version via app startup path and invoke real IPC handlers
    const db = databaseMod.initDb()
    migrationsMod.runMigrations(db)
    assert.equal(databaseMod.getSchemaVersion(db), migrationsMod.CURRENT_SCHEMA_VERSION)

    const actualSubjectStats = await invokeIpc('attendance:getSubjectStats')
    assert.equal(actualSubjectStats.length, expected.subjectStats.length)
    for (let i = 0; i < expected.subjectStats.length; i++) {
      const exp = expected.subjectStats[i]
      const act = actualSubjectStats[i]
      assert.equal(act.subject.id, exp.subjectId)
      assert.equal(act.subject.name, exp.subjectName)
      assert.equal(act.total, exp.total)
      assert.equal(act.present, exp.present)
      assert.equal(act.absent, exp.absent)
      assert.equal(act.cancelled, exp.cancelled)
      assert.equal(act.percentage, exp.percentage)
      assert.equal(act.safeBunks, exp.safeBunks)
      assert.equal(act.lecturesNeeded, exp.lecturesNeeded)
      assert.equal(act.status, exp.status)
      assert.deepEqual(act.componentStats, exp.componentStats)
    }

    const actualOverall = await invokeIpc('attendance:getOverallStats')
    assert.deepEqual(actualOverall, expected.overallStats)

    const actualChapters = await invokeIpc('chapters:getAllForActiveSemester')
    assert.equal(actualChapters.length, expected.chapters.length)
    for (let i = 0; i < expected.chapters.length; i++) {
      assert.equal(actualChapters[i].id, expected.chapters[i].id)
      assert.equal(actualChapters[i].name, expected.chapters[i].name)
      assert.equal(actualChapters[i].rating, expected.chapters[i].rating)
      assert.equal(actualChapters[i].subject_name, expected.chapters[i].subject_name)
    }

    const actualFocus = await invokeIpc('chapters:getFocusList', 3)
    assert.deepEqual(
      actualFocus.map((c) => ({ id: c.id, rating: c.rating, name: c.name })),
      expected.focusChapters.map((c) => ({ id: c.id, rating: c.rating, name: c.name }))
    )

    const actualHistory = await invokeIpc('attendance:getHistory', 1000, 0)
    assert.equal(actualHistory.length, expected.history.length)
    for (let i = 0; i < expected.history.length; i++) {
      const exp = expected.history[i]
      const act = actualHistory[i]
      assert.equal(act.id, exp.id)
      assert.equal(act.date, exp.date)
      assert.equal(act.status, exp.status)
      assert.equal(act.auto_marked, exp.auto_marked)
      assert.equal(act.subject_name, exp.subject_name)
      assert.equal(act.slot_type, exp.slot_type)
      assert.equal(act.slot_day, exp.slot_day)
      assert.equal(act.start_time, exp.start_time)
      assert.equal(act.end_time, exp.end_time)
    }

    for (const { yr, mo, days } of expected.calendarByMonth) {
      const actMonth = await invokeIpc('attendance:getCalendarMonth', yr, mo)
      const actSorted = [...actMonth]
        .sort((a, b) => a.date.localeCompare(b.date))
        .map((r) => ({ ...r, color: calendarDayColor(r) }))
      assert.deepEqual(actSorted, days)
    }
  } finally {
    try {
      databaseMod.closeDb()
    } catch {
      // Ignore
    }
    removeDirSafe(tempDir)
  }
}

test('preserves 100% application-level parity across multi-status v0 DB (green/partial/red/cancelled, chapters, stats)', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'att-v0-seed-'))
  const seedPath = path.join(tmpDir, 'rich-v0.db')
  const db = new Database(seedPath)
  db.exec(`
    CREATE TABLE app_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE semesters (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, start_date TEXT NOT NULL, end_date TEXT NOT NULL, working_days TEXT NOT NULL, requirement REAL NOT NULL DEFAULT 75, is_active INTEGER NOT NULL DEFAULT 1);
    CREATE TABLE subjects (id INTEGER PRIMARY KEY AUTOINCREMENT, semester_id INTEGER NOT NULL REFERENCES semesters(id) ON DELETE CASCADE, name TEXT NOT NULL, has_lecture INTEGER NOT NULL DEFAULT 1, has_practical INTEGER NOT NULL DEFAULT 0, has_tutorial INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE timetable_slots (id INTEGER PRIMARY KEY AUTOINCREMENT, subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE, type TEXT NOT NULL CHECK(type IN ('Lecture','Practical','Tutorial')), day TEXT NOT NULL CHECK(day IN ('Mon','Tue','Wed','Thu','Fri','Sat','Sun')), start_time TEXT NOT NULL, end_time TEXT NOT NULL);
    CREATE TABLE attendance (id INTEGER PRIMARY KEY AUTOINCREMENT, slot_id INTEGER NOT NULL REFERENCES timetable_slots(id) ON DELETE CASCADE, date TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('present','absent','cancelled','holiday')), auto_marked INTEGER NOT NULL DEFAULT 0, UNIQUE(slot_id, date));
    CREATE TABLE holidays (id INTEGER PRIMARY KEY AUTOINCREMENT, semester_id INTEGER NOT NULL REFERENCES semesters(id) ON DELETE CASCADE, start_date TEXT NOT NULL, end_date TEXT NOT NULL, name TEXT NOT NULL, type TEXT NOT NULL CHECK(type IN ('full_day','range','vacation')));
    CREATE TABLE chapters (id INTEGER PRIMARY KEY AUTOINCREMENT, subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE, name TEXT NOT NULL, rating INTEGER CHECK(rating IS NULL OR (rating >= 1 AND rating <= 5)), sort_order INTEGER NOT NULL DEFAULT 0, updated_at TEXT);
  `)
  db.pragma('user_version = 0')

  const sem = Number(
    db
      .prepare(
        `INSERT INTO semesters (name, start_date, end_date, working_days, requirement, is_active)
         VALUES ('Parity Sem', '2025-01-01', '2025-06-01', '["Mon","Tue","Wed"]', 75, 1)`
      )
      .run().lastInsertRowid
  )
  const s1 = Number(
    db.prepare(`INSERT INTO subjects (semester_id, name, has_lecture, has_practical) VALUES (?, 'Physics', 1, 1)`).run(sem)
      .lastInsertRowid
  )
  const s2 = Number(
    db.prepare(`INSERT INTO subjects (semester_id, name, has_lecture) VALUES (?, 'Chemistry', 1)`).run(sem)
      .lastInsertRowid
  )
  const sl1 = Number(
    db.prepare(`INSERT INTO timetable_slots (subject_id, type, day, start_time, end_time) VALUES (?, 'Lecture', 'Mon', '09:00', '10:00')`).run(s1)
      .lastInsertRowid
  )
  const sl2 = Number(
    db.prepare(`INSERT INTO timetable_slots (subject_id, type, day, start_time, end_time) VALUES (?, 'Practical', 'Mon', '14:00', '16:00')`).run(s1)
      .lastInsertRowid
  )
  const sl3 = Number(
    db.prepare(`INSERT INTO timetable_slots (subject_id, type, day, start_time, end_time) VALUES (?, 'Lecture', 'Tue', '10:00', '11:00')`).run(s2)
      .lastInsertRowid
  )

  const ins = db.prepare(`INSERT INTO attendance (slot_id, date, status, auto_marked) VALUES (?, ?, ?, ?)`)
  // 2025-01-06: 2 present -> green
  ins.run(sl1, '2025-01-06', 'present', 1)
  ins.run(sl2, '2025-01-06', 'present', 1)
  // 2025-01-13: 1 present, 1 absent -> yellow (partial)
  ins.run(sl1, '2025-01-13', 'present', 0)
  ins.run(sl2, '2025-01-13', 'absent', 0)
  // 2025-01-20: 1 cancelled -> none (cancelled only)
  ins.run(sl1, '2025-01-20', 'cancelled', 0)
  // 2025-02-04: absent -> red
  ins.run(sl3, '2025-02-04', 'absent', 0)

  db.prepare(`INSERT INTO chapters (subject_id, name, rating, sort_order, updated_at) VALUES (?, 'Mechanics', 2, 0, '2025-01-10T10:00:00.000Z')`).run(s1)
  db.prepare(`INSERT INTO chapters (subject_id, name, rating, sort_order, updated_at) VALUES (?, 'Optics', NULL, 1, NULL)`).run(s1)
  db.prepare(`INSERT INTO chapters (subject_id, name, rating, sort_order, updated_at) VALUES (?, 'Organic', 5, 0, '2025-01-11T10:00:00.000Z')`).run(s2)
  db.close()

  try {
    await verifyAppLevelParityAgainstV0(seedPath)
  } finally {
    removeDirSafe(tmpDir)
  }
})

test('preserves 100% application-level parity on real %APPDATA% v0 backup copy (backup_a.db)', async () => {
  const appDataDir = process.env.APPDATA
  if (!appDataDir) return
  const backupAPath = path.join(appDataDir, 'attendance-tracker', 'backups', 'backup_a.db')
  if (!fs.existsSync(backupAPath)) return

  const probe = new Database(backupAPath, { readonly: true })
  const version = probe.pragma('user_version', { simple: true })
  probe.close()
  if (version !== 0) return

  await verifyAppLevelParityAgainstV0(backupAPath)
})

await runSuite('Electron Application-Level Migration Parity Suite')
