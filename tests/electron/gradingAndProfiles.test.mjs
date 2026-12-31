import assert from 'node:assert/strict'
import {
  loadDistMain,
  runSuite,
  test,
  withTempAppDb,
} from './helpers/electronHarness.mjs'

const { getPresetConfig } = loadDistMain('shared/gradeMath.js')
const { CURRENT_SCHEMA_VERSION, runMigrationsOnDb } = loadDistMain('main/db/migrations.js')

test('v3 -> v4 migration preserves existing semesters with NULL grading snapshot and rolls back cleanly on mid-v4 failure', async () => {
  await withTempAppDb(
    async ({ db }) => {
      db.exec(`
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
        INSERT INTO semesters (id, name, start_date, end_date, working_days, requirement, is_active) VALUES (1, 'Legacy Sem', '2025-01-01', '2025-05-01', '["Mon"]', 75, 1);
        INSERT INTO subjects (id, semester_id, name) VALUES (1, 1, 'Legacy Sub');
        INSERT INTO attendance (id, slot_id, occurrence_id, semester_id, subject_id, slot_type, slot_day, start_time, end_time, date, status, auto_marked) VALUES (7, NULL, NULL, 1, 1, 'Lecture', 'Mon', '09:00', '10:00', '2025-01-06', 'present', 1);
      `)
      db.pragma('user_version = 3')

      db.exec(`
        CREATE TRIGGER fail_v4_mid_migration
        BEFORE INSERT ON schema_migrations
        WHEN NEW.version = 4
        BEGIN
          SELECT RAISE(ABORT, 'Simulated mid-v4 migration failure');
        END;
      `)

      assert.throws(() => runMigrationsOnDb(db), /Simulated mid-v4 migration failure/)
      assert.equal(db.pragma('user_version', { simple: true }), 3)
      assert.equal(db.pragma('foreign_keys', { simple: true }), 1)
      assert.equal(
        db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'assessments'`).get(),
        undefined
      )

      db.exec(`DROP TRIGGER fail_v4_mid_migration`)
      runMigrationsOnDb(db)
      assert.equal(db.pragma('user_version', { simple: true }), CURRENT_SCHEMA_VERSION)

      const sem = db.prepare(`SELECT grading_snapshot_json FROM semesters WHERE id = 1`).get()
      assert.equal(sem.grading_snapshot_json, null)
      const att = db.prepare(`SELECT id, status FROM attendance WHERE id = 7`).get()
      assert.equal(att.status, 'present')
    },
    { migrate: false }
  )
})

test('preserves historical semester grading snapshots when profiles change and avoids cross-scale CGPA conversion', async () => {
  await withTempAppDb(async ({ invoke }) => {
    const scale4 = getPresetConfig('gpa_4')
    scale4.institution_name = 'University A'

    const sem1Res = await invoke('semester:setup', {
      semesterName: 'Sem 1 (4.0)',
      startDate: '2025-01-01',
      endDate: '2025-05-01',
      workingDays: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
      requirement: 75,
      gradingConfig: scale4,
    })

    const sub1 = await invoke('subjects:create', {
      name: 'Calculus',
      has_lecture: true,
      has_practical: false,
      has_tutorial: false,
      credits: 4,
      grading_mode: 'graded',
    })

    await invoke('grading:createAssessment', {
      subject_id: sub1.id,
      name: 'Final Exam',
      weight: 100,
      max_marks: 100,
      obtained_marks: 95, // A => 4.0 on scale4
    })

    // Edit the default profile in Settings -> Sem 1 snapshot must remain untouched!
    const profiles = await invoke('grading:getProfiles')
    const defProfile = profiles.find((p) => p.is_default === 1)
    assert.ok(defProfile)

    const scale10 = getPresetConfig('gpa_10')
    await invoke('grading:updateProfile', defProfile.id, scale10)

    // Create Sem 2 using updated default (10.0 scale)
    await invoke('semester:create', {
      semesterName: 'Sem 2 (10.0)',
      startDate: '2025-08-01',
      endDate: '2025-12-01',
      workingDays: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
      requirement: 75,
      gradingProfileId: defProfile.id,
    })

    const sub2 = await invoke('subjects:create', {
      name: 'Thermo',
      has_lecture: true,
      has_practical: false,
      has_tutorial: false,
      credits: 4,
      grading_mode: 'graded',
      grade_entry_mode: 'manual',
    })
    await invoke('subjects:update', sub2.id, {
      manual_grade_label: 'A+', // 9.0 on 10.0 scale
    })

    const summary = await invoke('grading:getSummary')
    const s1Sum = summary.semesterSummaries.find((s) => s.semesterId === sem1Res.id)
    assert.equal(s1Sum.scaleType, 'gpa_4')
    assert.equal(s1Sum.sgpa, 4.0)

    assert.equal(summary.cumulative.hasMixedScales, true)
    assert.equal(summary.cumulative.groups.length, 2)
    assert.equal(summary.cumulative.groups.find((g) => g.scaleType === 'gpa_4')?.cgpa, 4.0)
    assert.equal(summary.cumulative.groups.find((g) => g.scaleType === 'gpa_10')?.cgpa, 9.0)

    // Purge summary & archival safeguard for subject with assessments
    const sub1Arch = await invoke('subjects:delete', sub1.id)
    assert.equal(sub1Arch.archived, true)
    const purgeSum = await invoke('subjects:getPurgeSummary', sub1.id)
    assert.equal(purgeSum.assessmentCount, 1)
    await invoke('subjects:purge', sub1.id)
  })
})

test('finalizeSemester freezes recorded_result_json, blocks credit/grade/assessment edits until unlockSemester, and survives archived edits', async () => {
  await withTempAppDb(async ({ db, invoke }) => {
    const scale4 = getPresetConfig('gpa_4')
    const sem1 = await invoke('semester:setup', {
      semesterName: 'Finalized Sem',
      startDate: '2025-01-01',
      endDate: '2025-05-01',
      workingDays: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
      requirement: 75,
      gradingConfig: scale4,
    })

    const sub1 = await invoke('subjects:create', {
      name: 'Algorithms',
      has_lecture: true,
      has_practical: false,
      has_tutorial: false,
      credits: 4,
      grading_mode: 'graded',
    })
    const sub2 = await invoke('subjects:create', {
      name: 'Linear Algebra',
      has_lecture: true,
      has_practical: false,
      has_tutorial: false,
      credits: 3,
      grading_mode: 'graded',
      grade_entry_mode: 'manual',
    })
    await invoke('subjects:update', sub2.id, { manual_grade_label: 'B' }) // 3.0

    const assess1 = await invoke('grading:createAssessment', {
      subject_id: sub1.id,
      name: 'Final',
      weight: 100,
      max_marks: 100,
      obtained_marks: 95, // A => 4.0
    })

    const expectedSgpa = (4 * 4.0 + 3 * 3.0) / 7
    const beforeLock = await invoke('grading:getSummary')
    assert.ok(Math.abs(beforeLock.semesterSummaries[0].sgpa - expectedSgpa) < 1e-9)

    await invoke('grading:finalizeSemester', sem1.id)

    const semRow = db
      .prepare(`SELECT is_grades_locked, recorded_result_json FROM semesters WHERE id = ?`)
      .get(sem1.id)
    assert.equal(semRow.is_grades_locked, 1)
    const recorded = JSON.parse(semRow.recorded_result_json)
    assert.ok(Math.abs(recorded.sgpa - expectedSgpa) < 1e-9)
    assert.equal(recorded.sgpaCredits, 7)
    assert.equal(recorded.earnedCredits, 7)
    assert.equal(recorded.subjectSnapshots.length, 2)

    // Guard against credit/grade/assessment/snapshot mutations while locked
    await assert.rejects(
      () => invoke('subjects:update', sub1.id, { credits: 2 }),
      /finalized/i
    )
    await assert.rejects(
      () => invoke('subjects:update', sub2.id, { manual_grade_label: 'C' }),
      /finalized/i
    )
    await assert.rejects(
      () => invoke('subjects:update', sub1.id, { exclude_from_cgpa: true }),
      /finalized/i
    )
    await assert.rejects(
      () =>
        invoke('grading:createAssessment', {
          subject_id: sub1.id,
          name: 'Bonus',
          weight: 10,
          max_marks: 10,
          obtained_marks: 10,
        }),
      /finalized/i
    )
    await assert.rejects(
      () => invoke('grading:updateAssessment', assess1.id, { obtained_marks: 50 }),
      /finalized/i
    )
    await assert.rejects(() => invoke('grading:deleteAssessment', assess1.id), /finalized/i)
    await assert.rejects(
      () => invoke('grading:updateSemesterSnapshot', sem1.id, getPresetConfig('gpa_10')),
      /finalized/i
    )
    await assert.rejects(
      () =>
        invoke('subjects:create', {
          name: 'Blocked New Subject',
          has_lecture: true,
          has_practical: false,
          has_tutorial: false,
        }),
      /finalized/i
    )
    await assert.rejects(() => invoke('subjects:delete', sub1.id), /finalized/i)
    await assert.rejects(() => invoke('subjects:purge', sub1.id), /finalized/i)
    await assert.rejects(() => invoke('semester:purge', sem1.id), /finalized/i)

    // Non-grade subject updates (e.g. name change with unchanged credits) remain allowed
    await invoke('subjects:update', sub1.id, { name: 'Algorithms Honors', credits: 4 })

    // Even if raw DB rows changed externally, getSummary uses frozen recorded_result_json while locked
    db.prepare(`UPDATE subjects SET credits = 1 WHERE id = ?`).run(sub1.id)
    const lockedSummary = await invoke('grading:getSummary')
    assert.ok(Math.abs(lockedSummary.semesterSummaries[0].sgpa - expectedSgpa) < 1e-9)
    assert.equal(lockedSummary.semesterSummaries[0].sgpaCredits, 7)

    // Restore credits to 4 and test explicit unlock
    db.prepare(`UPDATE subjects SET credits = 4 WHERE id = ?`).run(sub1.id)
    await invoke('grading:unlockSemester', sem1.id)

    await invoke('subjects:update', sub2.id, { credits: 1 })
    await invoke('grading:updateAssessment', assess1.id, { obtained_marks: 85 }) // B => 3.0 on gpa_4
    const unlockedSummary = await invoke('grading:getSummary')
    assert.equal(unlockedSummary.semesterSummaries[0].sgpaCredits, 5)
    assert.ok(Math.abs(unlockedSummary.semesterSummaries[0].sgpa - 3.0) < 1e-9)

    // Archive semester -> edits to credits and assessments are blocked on archived semester
    await invoke('semester:create', {
      semesterName: 'Sem 2',
      startDate: '2025-08-01',
      endDate: '2025-12-01',
      workingDays: ['Mon', 'Tue'],
      requirement: 75,
    })
    await invoke('semester:archive', sem1.id)

    await assert.rejects(
      () => invoke('subjects:update', sub1.id, { credits: 6 }),
      /archived/i
    )
    await assert.rejects(
      () => invoke('grading:updateAssessment', assess1.id, { obtained_marks: 99 }),
      /archived/i
    )
    await assert.rejects(() => invoke('grading:deleteAssessment', assess1.id), /archived/i)
    await assert.rejects(
      () => invoke('grading:updateSemesterSnapshot', sem1.id, getPresetConfig('gpa_4')),
      /archived/i
    )
  })
})

test('data:export supports targeting non-active/archived semesters and includes classOccurrences and assessments', async () => {
  await withTempAppDb(async ({ invoke }) => {
    const sem1 = await invoke('semester:setup', {
      semesterName: 'Sem 1 Historical',
      startDate: '2025-01-01',
      endDate: '2025-05-01',
      workingDays: ['Mon', 'Wed', 'Fri'],
      requirement: 75,
      gradingConfig: getPresetConfig('gpa_4'),
    })
    const sub1 = await invoke('subjects:create', {
      name: 'Sem 1 Subject',
      has_lecture: true,
      has_practical: false,
      has_tutorial: false,
      credits: 4,
    })
    await invoke('timetable:create', {
      subject_id: sub1.id,
      type: 'Lecture',
      day: 'Mon',
      start_time: '09:00',
      end_time: '10:00',
    })
    await invoke('occurrences:create', {
      subject_id: sub1.id,
      slot_type: 'Lecture',
      date: '2025-02-08',
      start_time: '11:00',
      end_time: '12:00',
      kind: 'extra',
      notes: 'Makeup lecture',
    })
    await invoke('grading:createAssessment', {
      subject_id: sub1.id,
      name: 'Midterm',
      weight: 40,
      max_marks: 50,
      obtained_marks: 45,
    })

    const sem2 = await invoke('semester:create', {
      semesterName: 'Sem 2 Active',
      startDate: '2025-08-01',
      endDate: '2025-12-01',
      workingDays: ['Tue', 'Thu'],
      requirement: 80,
    })
    await invoke('subjects:create', {
      name: 'Sem 2 Subject',
      has_lecture: true,
      has_practical: false,
      has_tutorial: false,
    })

    // Archive Sem 1 so it is both non-active and archived
    await invoke('semester:archive', sem1.id)

    // Default export returns active Sem 2
    const defaultExport = await invoke('data:export')
    assert.equal(defaultExport.semester.id, sem2.id)
    assert.equal(defaultExport.subjects[0].name, 'Sem 2 Subject')
    assert.equal(defaultExport.classOccurrences.length, 0)
    assert.equal(defaultExport.assessments.length, 0)

    // Targeted export returns archived Sem 1 with classOccurrences and assessments
    const targetedExport = await invoke('data:export', sem1.id)
    assert.equal(targetedExport.semester.id, sem1.id)
    assert.equal(targetedExport.semester.name, 'Sem 1 Historical')
    assert.equal(targetedExport.subjects.length, 1)
    assert.equal(targetedExport.subjects[0].name, 'Sem 1 Subject')
    assert.equal(targetedExport.slots.length, 1)
    assert.equal(targetedExport.classOccurrences.length, 1)
    assert.equal(targetedExport.classOccurrences[0].kind, 'extra')
    assert.equal(targetedExport.assessments.length, 1)
    assert.equal(targetedExport.assessments[0].name, 'Midterm')

    await assert.rejects(() => invoke('data:export', 999999), /Semester not found/)
  })
})

await runSuite('Electron Grading & Profiles Suite')
