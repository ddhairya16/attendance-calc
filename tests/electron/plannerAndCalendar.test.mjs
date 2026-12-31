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

test('events & tasks IPC: CRUD, toggleComplete, toggleStatus, month/date queries, and export', async () => {
  await withTempAppDb(async ({ invoke }) => {
    await invoke('semester:setup', {
      semesterName: 'Sem 1',
      startDate: '2026-01-01',
      endDate: '2026-05-31',
      requirement: 75,
      workingDays: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
    })
    const sem = await invoke('semester:getActive')
    const sub = await invoke('subjects:create', {
      name: 'Heat Transfer',
      has_lecture: true,
      has_practical: false,
      has_tutorial: false,
      credits: 4,
    })

    // Events CRUD & toggles
    const { id: evId } = await invoke('events:create', {
      subject_id: sub.id,
      title: 'Mid-Term Exam',
      event_type: 'exam',
      date: '2026-03-18',
      start_time: '10:00',
      end_time: '12:00',
      location: 'Hall A',
      notes: 'Units 1-3',
    })
    assert.ok(evId > 0)

    const { id: ev2Id } = await invoke('events:create', {
      subject_id: null,
      title: 'Project Demo',
      event_type: 'deadline',
      date: '2026-04-02',
    })
    assert.ok(ev2Id > 0)

    await invoke('events:update', evId, { location: 'Hall B', notes: 'Updated notes' })

    const monthEvents = await invoke('events:getByMonth', 2026, 3)
    assert.equal(monthEvents.length, 1)
    assert.equal(monthEvents[0].title, 'Mid-Term Exam')
    assert.equal(monthEvents[0].location, 'Hall B')
    assert.equal(monthEvents[0].subject_name, 'Heat Transfer')

    const dayEvents = await invoke('events:getByDate', '2026-03-18')
    assert.equal(dayEvents.length, 1)

    const toggledEv = await invoke('events:toggleComplete', evId)
    assert.equal(toggledEv.is_completed, 1)
    const toggledEvBack = await invoke('events:toggleComplete', evId)
    assert.equal(toggledEvBack.is_completed, 0)

    // Tasks CRUD & toggleStatus
    const { id: taskId } = await invoke('tasks:create', {
      subject_id: sub.id,
      event_id: evId,
      title: 'Revise conduction chapter',
      due_date: '2026-03-16',
      priority: 'high',
      notes: 'Focus on cylindrical coordinates',
    })
    assert.ok(taskId > 0)

    await invoke('tasks:update', taskId, { priority: 'medium', title: 'Revise Ch 1-2' })

    let tasks = await invoke('tasks:getAll')
    assert.equal(tasks.length, 1)
    assert.equal(tasks[0].title, 'Revise Ch 1-2')
    assert.equal(tasks[0].priority, 'medium')
    assert.equal(tasks[0].status, 'todo')
    assert.equal(tasks[0].completed_at, null)

    const doneRes = await invoke('tasks:toggleStatus', taskId)
    assert.equal(doneRes.status, 'done')
    tasks = await invoke('tasks:getAll')
    assert.equal(tasks[0].status, 'done')
    assert.ok(typeof tasks[0].completed_at === 'string' && tasks[0].completed_at.length > 0)

    const todoRes = await invoke('tasks:toggleStatus', taskId)
    assert.equal(todoRes.status, 'todo')
    tasks = await invoke('tasks:getAll')
    assert.equal(tasks[0].completed_at, null)

    // Export includes events & tasks
    const exported = await invoke('data:export', sem.id)
    assert.equal(exported.events.length, 2)
    assert.equal(exported.tasks.length, 1)

    // Delete single task & event
    await invoke('tasks:delete', taskId)
    assert.equal((await invoke('tasks:getAll')).length, 0)
    await invoke('events:delete', ev2Id)
    assert.equal((await invoke('events:getAll')).length, 1)
  })
})

test('subject archival & purge respect events and tasks dependencies', async () => {
  await withTempAppDb(async ({ db, invoke }) => {
    await invoke('semester:setup', {
      semesterName: 'Sem 1',
      startDate: '2026-01-01',
      endDate: '2026-05-31',
      requirement: 75,
      workingDays: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
    })
    const sem = await invoke('semester:getActive')
    const sub = await invoke('subjects:create', {
      name: 'Reaction Eng',
      has_lecture: true,
      has_practical: false,
      has_tutorial: false,
      credits: 4,
    })

    await invoke('events:create', {
      subject_id: sub.id,
      title: 'Quiz 1',
      event_type: 'exam',
      date: '2026-02-15',
    })
    await invoke('tasks:create', {
      subject_id: sub.id,
      title: 'Solve kinetics problems',
      due_date: '2026-02-14',
      priority: 'high',
    })

    // Deleting subject with events/tasks archives instead of hard-deleting
    const delRes = await invoke('subjects:delete', sub.id)
    assert.equal(delRes.archived, true)

    const subRow = db.prepare(`SELECT is_archived FROM subjects WHERE id = ?`).get(sub.id)
    assert.equal(subRow.is_archived, 1)

    // Purge summary reports exact eventCount & taskCount
    const subSummary = await invoke('subjects:getPurgeSummary', sub.id)
    assert.equal(subSummary.eventCount, 1)
    assert.equal(subSummary.taskCount, 1)

    const semSummary = await invoke('semester:getPurgeSummary', sem.id)
    assert.equal(semSummary.eventCount, 1)
    assert.equal(semSummary.taskCount, 1)

    // Purging subject clears its events & tasks cleanly
    await invoke('subjects:purge', sub.id)
    assert.equal(db.prepare(`SELECT COUNT(*) as cnt FROM subjects WHERE id = ?`).get(sub.id).cnt, 0)
    assert.equal(db.prepare(`SELECT COUNT(*) as cnt FROM academic_events WHERE subject_id = ?`).get(sub.id).cnt, 0)
    assert.equal(db.prepare(`SELECT COUNT(*) as cnt FROM tasks WHERE subject_id = ?`).get(sub.id).cnt, 0)
  })
})

test('v5 -> v6 migration creates academic_events and tasks cleanly, and rolls back on mid-v6 failure', () => {
  const { runMigrationsOnDb, CURRENT_SCHEMA_VERSION } = loadDistMain('main/db/migrations.js')
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aos-v5-v6-'))
  const dbPath = path.join(tempDir, 'v5.db')
  const db = new Database(dbPath)
  db.pragma('foreign_keys = ON')

  try {
    // Build a minimal v5 schema database
    db.exec(`
      CREATE TABLE semesters (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        start_date TEXT NOT NULL,
        end_date TEXT NOT NULL,
        min_requirement INTEGER NOT NULL DEFAULT 75,
        is_active INTEGER NOT NULL DEFAULT 1,
        is_archived INTEGER NOT NULL DEFAULT 0,
        archived_at TEXT,
        grading_profile_id INTEGER,
        grading_snapshot_json TEXT,
        tracking_start_date TEXT,
        auto_backfill_pending INTEGER NOT NULL DEFAULT 0,
        is_grades_locked INTEGER NOT NULL DEFAULT 0,
        recorded_result_json TEXT,
        created_at TEXT NOT NULL
      );
      CREATE TABLE subjects (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        semester_id INTEGER NOT NULL REFERENCES semesters(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        min_requirement INTEGER NOT NULL DEFAULT 75,
        color TEXT NOT NULL DEFAULT '#4f46e5',
        is_archived INTEGER NOT NULL DEFAULT 0,
        archived_at TEXT,
        requirement_override INTEGER,
        lecture_requirement INTEGER,
        practical_requirement INTEGER,
        tutorial_requirement INTEGER,
        credits REAL NOT NULL DEFAULT 0,
        grading_mode TEXT NOT NULL DEFAULT 'graded',
        exclude_from_cgpa INTEGER NOT NULL DEFAULT 0,
        grade_entry_mode TEXT NOT NULL DEFAULT 'auto',
        manual_grade_label TEXT,
        manual_grade_points REAL,
        manual_percentage REAL,
        manual_pass_status TEXT,
        created_at TEXT NOT NULL
      );
      CREATE TABLE schema_migrations (
        version INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        applied_at TEXT NOT NULL
      );
      INSERT INTO semesters (id, name, start_date, end_date, min_requirement, is_active, created_at)
      VALUES (1, 'Sem 1', '2026-01-01', '2026-05-31', 75, 1, '2026-01-01T00:00:00.000Z');
      INSERT INTO subjects (id, semester_id, name, min_requirement, color, created_at)
      VALUES (1, 1, 'Thermodynamics', 75, '#4f46e5', '2026-01-01T00:00:00.000Z');
      INSERT INTO schema_migrations VALUES
        (1, 'baseline', '2026-01-01T00:00:00.000Z'),
        (2, 'archival', '2026-01-01T00:00:00.000Z'),
        (3, 'occurrences', '2026-01-01T00:00:00.000Z'),
        (4, 'grading', '2026-01-01T00:00:00.000Z'),
        (5, 'tracking', '2026-01-01T00:00:00.000Z');
      PRAGMA user_version = 5;
    `)

    // Fail mid-v6 first to assert atomic rollback
    db.exec(`
      CREATE TRIGGER fail_v6
      BEFORE INSERT ON schema_migrations
      WHEN NEW.version = 6
      BEGIN
        SELECT RAISE(ABORT, 'Simulated mid-v6 failure');
      END;
    `)
    assert.throws(() => runMigrationsOnDb(db), /Simulated mid-v6 failure/)
    assert.equal(db.pragma('user_version', { simple: true }), 5)
    assert.equal(
      db.prepare(`SELECT 1 FROM sqlite_master WHERE type='table' AND name='academic_events'`).get(),
      undefined
    )

    // Remove failure trigger and migrate cleanly to v6
    db.exec(`DROP TRIGGER fail_v6`)
    runMigrationsOnDb(db)
    assert.equal(db.pragma('user_version', { simple: true }), CURRENT_SCHEMA_VERSION)
    assert.ok(
      db.prepare(`SELECT 1 FROM sqlite_master WHERE type='table' AND name='academic_events'`).get()
    )
    assert.ok(
      db.prepare(`SELECT 1 FROM sqlite_master WHERE type='table' AND name='tasks'`).get()
    )
  } finally {
    db.close()
    removeDirSafe(tempDir)
  }
})

await runSuite('plannerAndCalendar')
