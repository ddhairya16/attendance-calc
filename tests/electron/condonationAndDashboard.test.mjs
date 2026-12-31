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

test('condonation lifecycle: pending/approved/rejected/revoked/deleted, overlap safety, policy modes, and immutable attendance', async () => {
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
      name: 'Mass Transfer',
      has_lecture: true,
      has_practical: true,
      has_tutorial: false,
      credits: 4,
    })

    const lecSlot = await invoke('timetable:create', {
      subject_id: sub.id,
      type: 'Lecture',
      day: 'Mon',
      start_time: '09:00',
      end_time: '10:00',
    })
    const pracSlot = await invoke('timetable:create', {
      subject_id: sub.id,
      type: 'Practical',
      day: 'Tue',
      start_time: '11:00',
      end_time: '13:00',
    })

    // Add assessment so we also confirm grading SGPA/CGPA stays isolated from condonation
    await invoke('grading:createAssessment', {
      subject_id: sub.id,
      name: 'Midterm',
      weight: 100,
      max_marks: 100,
      obtained_marks: 85,
    })

    // Record real attendance:
    // Lectures: 2 present (Jan 5, Jan 12), 2 absent (Jan 19, Jan 26), 1 cancelled (Feb 2)
    // Practicals: 1 present (Jan 6), 1 absent (Jan 20)
    // Total counted = 6 (3 present, 3 absent) -> 50.0% actual
    await invoke('attendance:updateStatus', lecSlot.id, '2026-01-05', 'present')
    await invoke('attendance:updateStatus', lecSlot.id, '2026-01-12', 'present')
    await invoke('attendance:updateStatus', lecSlot.id, '2026-01-19', 'absent')
    await invoke('attendance:updateStatus', lecSlot.id, '2026-01-26', 'absent')
    await invoke('attendance:updateStatus', lecSlot.id, '2026-02-02', 'cancelled')
    await invoke('attendance:updateStatus', pracSlot.id, '2026-01-06', 'present')
    await invoke('attendance:updateStatus', pracSlot.id, '2026-01-20', 'absent')

    const snapshotRawAttendance = db
      .prepare(`SELECT id, date, status, auto_marked FROM attendance ORDER BY id`)
      .all()

    const preGrading = await invoke('grading:getSummary')
    assert.equal(preGrading.semesterSummaries[0].sgpa !== null, true)

    // 1. Create pending OD adjustment -> must NOT affect adjusted stats yet
    const { id: adj1Id } = await invoke('condonation:create', {
      subject_id: sub.id,
      component_type: null,
      category: 'official_duty',
      start_date: '2026-01-15',
      end_date: '2026-02-05',
      requested_units: 4,
      reason: 'Intercollegiate techfest',
    })

    let statsAfterPending = await invoke('attendance:getSubjectStats')
    assert.equal(statsAfterPending[0].percentage, 50)
    assert.equal(statsAfterPending[0].condonedCount, undefined)

    let dataAfterPending = await invoke('condonation:getAll', sub.id)
    assert.equal(dataAfterPending.adjustments[0].approval_status, 'pending')
    assert.equal(dataAfterPending.adjustments[0].approvedUnits, 0)
    assert.equal(dataAfterPending.adjustments[0].appliedUnits, 0)
    assert.equal(dataAfterPending.adjustments[0].unusedUnits, 0)
    // Eligible absences in Jan 15..Feb 5 = 3 (Jan 19 Lec, Jan 20 Prac, Jan 26 Lec; NOT cancelled Feb 2)
    assert.equal(dataAfterPending.adjustments[0].eligibleAbsenceCount, 3)

    // 2. Approve adj1 with 4 units -> only 3 eligible absences exist, so applied=3, unused=1
    await invoke('condonation:decide', adj1Id, {
      status: 'approved',
      approved_units: 4,
      decision_note: 'Verified certificate',
    })

    let statsAfterApprove1 = await invoke('attendance:getSubjectStats')
    assert.equal(statsAfterApprove1[0].present, 3) // Actual untouched!
    assert.equal(statsAfterApprove1[0].absent, 3)
    assert.equal(statsAfterApprove1[0].percentage, 50)
    assert.equal(statsAfterApprove1[0].condonedCount, 3)
    assert.equal(statsAfterApprove1[0].adjustedPresent, 6)
    assert.equal(statsAfterApprove1[0].adjustedAbsent, 0)
    assert.equal(statsAfterApprove1[0].adjustedPercentage, 100)

    let dataAfterApprove1 = await invoke('condonation:getAll', sub.id)
    assert.equal(dataAfterApprove1.adjustments[0].approvedUnits, 4)
    assert.equal(dataAfterApprove1.adjustments[0].appliedUnits, 3)
    assert.equal(dataAfterApprove1.adjustments[0].unusedUnits, 1)

    // 3. Create overlapping Practical-only medical adjustment and approve 2 units
    const { id: adj2Id } = await invoke('condonation:create', {
      subject_id: sub.id,
      component_type: 'Practical',
      category: 'medical',
      start_date: '2026-01-20',
      end_date: '2026-01-20',
      requested_units: 2,
      reason: 'Fever',
    })
    await invoke('condonation:decide', adj2Id, {
      status: 'approved',
      approved_units: 2,
    })

    // Narrower/component-specific adj2 claims Jan 20 Practical (1 unit applied, 1 unused since only 1 prac absence).
    // Broad adj1 now cannot double-credit Jan 20 Practical -> adj1 claims only Jan 19 & Jan 26 Lectures (2 applied, 2 unused)!
    // Total unique absences credited MUST remain 3, NEVER 4 or 5!
    const overlapOverall = await invoke('attendance:getOverallStats')
    assert.equal(overlapOverall.attended, 3)
    assert.equal(overlapOverall.missed, 3)
    assert.equal(overlapOverall.condonedCount, 3)

    const overlapData = await invoke('condonation:getAll', sub.id)
    const a1 = overlapData.adjustments.find((a) => a.id === adj1Id)
    const a2 = overlapData.adjustments.find((a) => a.id === adj2Id)
    assert.equal(a2.approvedUnits, 2)
    assert.equal(a2.appliedUnits, 1)
    assert.equal(a2.unusedUnits, 1)
    assert.equal(a1.approvedUnits, 4)
    assert.equal(a1.appliedUnits, 2)
    assert.equal(a1.unusedUnits, 2)

    // 4. Test policy mode 'exclude_from_total':
    // Narrow adj1 to 1 Lecture unit so Practical 1 + Lecture 1 = 2 condoned (5 present vs 1 remaining absent = 83.33% vs 3/4 = 75%)
    await invoke('condonation:update', adj1Id, {
      end_date: '2026-01-20',
      approved_units: 1,
    })
    // Now applied = 1 (Jan 19 Lecture on adj1) + 1 (Jan 20 Practical on adj2) = 2
    await invoke('condonation:updatePolicy', sem.id, { credit_mode: 'exclude_from_total' })
    const excludedStats = await invoke('attendance:getSubjectStats')
    // Actual: 3P, 3A. With 2 excluded: 3P, 1A, 4 total => 75.0%
    assert.equal(excludedStats[0].condonedCount, 2)
    assert.equal(excludedStats[0].adjustedPresent, 3)
    assert.equal(excludedStats[0].adjustedAbsent, 1)
    assert.equal(excludedStats[0].adjustedTotal, 4)
    assert.equal(excludedStats[0].adjustedPercentage, 75)

    // Also verify component_only policy blocks subject-wide adjustment while allowing component-specific, AND condonation:update enforces component_only
    await invoke('condonation:updatePolicy', sem.id, { scope_policy: 'component_only' })
    const blockedByScope = await invoke('condonation:getAll', sub.id)
    const a1BlockedCheck = blockedByScope.adjustments.find((a) => a.id === adj1Id)
    const a2BlockedCheck = blockedByScope.adjustments.find((a) => a.id === adj2Id)
    assert.equal(a1BlockedCheck.appliedUnits, 0) // subject-wide dropped cleanly to 0 applied!
    assert.equal(a1BlockedCheck.unusedUnits, 1)
    assert.equal(a2BlockedCheck.appliedUnits, 1) // Practical-specific still applies

    const scopeBlockedStats = await invoke('attendance:getSubjectStats')
    assert.equal(scopeBlockedStats[0].condonedCount, 1)

    await assert.rejects(
      () => invoke('condonation:update', adj2Id, { component_type: null }),
      /component/i
    )
    // Also verify condonation:decide cannot approve a pre-existing pending subject-wide adjustment under component_only
    const { id: pendingWideId } = await invoke('condonation:create', {
      subject_id: sub.id,
      component_type: 'Lecture',
      category: 'other',
      start_date: '2026-01-19',
      end_date: '2026-01-19',
      requested_units: 1,
    })
    await invoke('condonation:updatePolicy', sem.id, { scope_policy: 'allow_subject_wide' })
    await invoke('condonation:update', pendingWideId, { component_type: null })
    await invoke('condonation:updatePolicy', sem.id, { scope_policy: 'component_only' })
    await assert.rejects(
      () => invoke('condonation:decide', pendingWideId, { status: 'approved', approved_units: 1 }),
      /component/i
    )
    await invoke('condonation:updatePolicy', sem.id, { scope_policy: 'allow_subject_wide' })
    await invoke('condonation:delete', pendingWideId)
    await invoke('condonation:updatePolicy', sem.id, { scope_policy: 'component_only' })

    // 5. Reject adj1 and test component_only scope policy blocking subject-wide or restoring on revoke/delete
    await invoke('condonation:updatePolicy', sem.id, { scope_policy: 'allow_subject_wide' })
    await invoke('condonation:decide', adj1Id, { status: 'rejected' })
    let afterReject = await invoke('attendance:getSubjectStats')
    assert.equal(afterReject[0].condonedCount, 1) // only adj2 remains applied

    // Revoke adj2 back to pending -> 0 condoned
    await invoke('condonation:decide', adj2Id, { status: 'pending' })
    let afterRevoke = await invoke('attendance:getSubjectStats')
    assert.equal(afterRevoke[0].condonedCount, undefined)

    // Re-approve adj2 then delete it -> 0 condoned, audit keeps 'deleted' entry
    await invoke('condonation:decide', adj2Id, { status: 'approved', approved_units: 1 })
    await invoke('condonation:delete', adj2Id)
    let afterDelete = await invoke('attendance:getSubjectStats')
    assert.equal(afterDelete[0].condonedCount, undefined)

    const audit = await invoke('condonation:getAudit', sub.id)
    const actions = audit.map((e) => e.action)
    assert.ok(actions.includes('created'))
    assert.ok(actions.includes('approved'))
    assert.ok(actions.includes('edited'))
    assert.ok(actions.includes('rejected'))
    assert.ok(actions.includes('revoked'))
    assert.ok(actions.includes('deleted'))

    // 6. Verify actual attendance DB rows NEVER changed and grading SGPA is untouched
    const postRawAttendance = db
      .prepare(`SELECT id, date, status, auto_marked FROM attendance ORDER BY id`)
      .all()
    assert.deepEqual(postRawAttendance, snapshotRawAttendance)

    const postGrading = await invoke('grading:getSummary')
    assert.equal(postGrading.semesterSummaries[0].sgpa, preGrading.semesterSummaries[0].sgpa)

    // 7. Export includes adjustments & subject archival/purge accounts for remaining adjustment
    const exported = await invoke('data:export', sem.id)
    assert.equal(exported.adjustments.length, 1)

    const delSub = await invoke('subjects:delete', sub.id)
    assert.equal(delSub.archived, true)

    // Archived subject adjustment remains readable with archived flag, but create/update/decide/delete are blocked
    const archivedList = await invoke('condonation:getAll', sub.id)
    assert.equal(archivedList.adjustments.length, 1)
    assert.equal(archivedList.adjustments[0].subject_is_archived, 1)

    await assert.rejects(
      () =>
        invoke('condonation:create', {
          subject_id: sub.id,
          category: 'medical',
          start_date: '2026-01-19',
          end_date: '2026-01-19',
          requested_units: 1,
        }),
      /archived/i
    )
    await assert.rejects(
      () => invoke('condonation:update', adj1Id, { reason: 'Should fail on archived' }),
      /archived/i
    )
    await assert.rejects(
      () => invoke('condonation:decide', adj1Id, { status: 'approved', approved_units: 1 }),
      /archived/i
    )
    await assert.rejects(() => invoke('condonation:delete', adj1Id), /archived/i)

    const purgeSum = await invoke('subjects:getPurgeSummary', sub.id)
    assert.equal(purgeSum.adjustmentCount, 1)

    await invoke('subjects:purge', sub.id)
    assert.equal(
      db.prepare(`SELECT COUNT(*) as cnt FROM attendance_adjustments WHERE subject_id = ?`).get(sub.id).cnt,
      0
    )
    assert.equal(
      db.prepare(`SELECT COUNT(*) as cnt FROM attendance_adjustment_audit WHERE subject_id = ?`).get(sub.id).cnt,
      0
    )
  })
})

test('approved adjustment dynamically reallocates when underlying absences are edited, cancelled, or deleted', async () => {
  await withTempAppDb(async ({ invoke }) => {
    await invoke('semester:setup', {
      semesterName: 'Post Approval Mutation Sem',
      startDate: '2026-01-01',
      endDate: '2026-05-31',
      requirement: 75,
      workingDays: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
    })
    const sub = await invoke('subjects:create', {
      name: 'Process Design',
      has_lecture: true,
      has_practical: false,
      has_tutorial: false,
    })
    const lecSlot = await invoke('timetable:create', {
      subject_id: sub.id,
      type: 'Lecture',
      day: 'Mon',
      start_time: '09:00',
      end_time: '10:00',
    })

    // 1 present, 3 absent (Jan 12, Jan 19, Jan 26)
    await invoke('attendance:updateStatus', lecSlot.id, '2026-01-05', 'present')
    await invoke('attendance:updateStatus', lecSlot.id, '2026-01-12', 'absent')
    await invoke('attendance:updateStatus', lecSlot.id, '2026-01-19', 'absent')
    await invoke('attendance:updateStatus', lecSlot.id, '2026-01-26', 'absent')

    const { id: adjId } = await invoke('condonation:create', {
      subject_id: sub.id,
      component_type: 'Lecture',
      category: 'medical',
      start_date: '2026-01-10',
      end_date: '2026-01-31',
      requested_units: 2,
    })
    await invoke('condonation:decide', adjId, { status: 'approved', approved_units: 2 })

    let res = await invoke('condonation:getAll', sub.id)
    assert.equal(res.adjustments[0].approvedUnits, 2)
    assert.equal(res.adjustments[0].appliedUnits, 2)
    assert.equal(res.adjustments[0].unusedUnits, 0)

    // Mutate Jan 12 from absent -> present: approved adjustment shifts onto Jan 19 & Jan 26!
    await invoke('attendance:updateStatus', lecSlot.id, '2026-01-12', 'present')
    res = await invoke('condonation:getAll', sub.id)
    assert.equal(res.adjustments[0].appliedUnits, 2)
    assert.equal(res.adjustments[0].unusedUnits, 0)
    let stats = await invoke('attendance:getSubjectStats')
    assert.equal(stats[0].present, 2) // actual: Jan 5 & Jan 12
    assert.equal(stats[0].absent, 2) // actual: Jan 19 & Jan 26
    assert.equal(stats[0].condonedCount, 2)
    assert.equal(stats[0].adjustedPresent, 4)

    // Cancel Jan 19 and delete Jan 26 record -> 0 eligible absences remain!
    await invoke('attendance:updateStatus', lecSlot.id, '2026-01-19', 'cancelled')
    await invoke('attendance:deleteRecord', lecSlot.id, '2026-01-26')
    res = await invoke('condonation:getAll', sub.id)
    assert.equal(res.adjustments[0].approvedUnits, 2)
    assert.equal(res.adjustments[0].appliedUnits, 0)
    assert.equal(res.adjustments[0].unusedUnits, 2)
    stats = await invoke('attendance:getSubjectStats')
    assert.equal(stats[0].condonedCount, undefined)
    assert.equal(stats[0].present, 2)
    assert.equal(stats[0].absent, 0)
  })
})

test('v6 -> v7 migration creates condonation tables and rolls back atomically on mid-v7 failure', () => {
  const { runMigrationsOnDb, CURRENT_SCHEMA_VERSION } = loadDistMain('main/db/migrations.js')
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aos-v6-v7-'))
  const dbPath = path.join(tempDir, 'v6.db')
  const db = new Database(dbPath)
  db.pragma('foreign_keys = ON')

  try {
    db.exec(`
      CREATE TABLE semesters (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        start_date TEXT NOT NULL,
        end_date TEXT NOT NULL,
        working_days TEXT NOT NULL,
        requirement REAL NOT NULL DEFAULT 75,
        is_active INTEGER NOT NULL DEFAULT 1,
        is_archived INTEGER NOT NULL DEFAULT 0,
        archived_at TEXT,
        tracking_start_date TEXT,
        auto_backfill_pending INTEGER NOT NULL DEFAULT 0,
        grading_profile_id INTEGER,
        grading_snapshot_json TEXT,
        is_grades_locked INTEGER NOT NULL DEFAULT 0,
        recorded_result_json TEXT
      );
      CREATE TABLE subjects (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        semester_id INTEGER NOT NULL REFERENCES semesters(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        has_lecture INTEGER NOT NULL DEFAULT 1,
        has_practical INTEGER NOT NULL DEFAULT 0,
        has_tutorial INTEGER NOT NULL DEFAULT 0,
        is_archived INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE schema_migrations (
        version INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        applied_at TEXT NOT NULL
      );
      INSERT INTO semesters (id, name, start_date, end_date, working_days, requirement, is_active)
      VALUES (1, 'Sem 1', '2026-01-01', '2026-05-31', '["Mon","Tue","Wed","Thu","Fri"]', 75, 1);
      INSERT INTO subjects (id, semester_id, name) VALUES (1, 1, 'Controls');
      INSERT INTO schema_migrations VALUES
        (1, 'baseline', '2026-01-01T00:00:00.000Z'),
        (2, 'archival', '2026-01-01T00:00:00.000Z'),
        (3, 'occurrences', '2026-01-01T00:00:00.000Z'),
        (4, 'grading', '2026-01-01T00:00:00.000Z'),
        (5, 'tracking', '2026-01-01T00:00:00.000Z'),
        (6, 'academic_events_and_tasks', '2026-01-01T00:00:00.000Z');
      PRAGMA user_version = 6;
    `)

    db.exec(`
      CREATE TRIGGER fail_v7
      BEFORE INSERT ON schema_migrations
      WHEN NEW.version = 7
      BEGIN
        SELECT RAISE(ABORT, 'Simulated mid-v7 failure');
      END;
    `)

    assert.throws(() => runMigrationsOnDb(db), /Simulated mid-v7 failure/)
    assert.equal(db.pragma('user_version', { simple: true }), 6)
    assert.equal(
      db.prepare(`SELECT 1 FROM sqlite_master WHERE type='table' AND name='attendance_adjustments'`).get(),
      undefined
    )

    db.exec(`DROP TRIGGER fail_v7`)
    runMigrationsOnDb(db)
    assert.equal(db.pragma('user_version', { simple: true }), CURRENT_SCHEMA_VERSION)
    assert.ok(
      db.prepare(`SELECT 1 FROM sqlite_master WHERE type='table' AND name='attendance_adjustments'`).get()
    )
    assert.ok(
      db.prepare(`SELECT 1 FROM sqlite_master WHERE type='table' AND name='attendance_adjustment_audit'`).get()
    )
  } finally {
    db.close()
    removeDirSafe(tempDir)
  }
})

await runSuite('condonationAndDashboard')
