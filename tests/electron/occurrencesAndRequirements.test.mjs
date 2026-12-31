import assert from 'node:assert/strict'
import {
  loadDistMain,
  runSuite,
  test,
  withTempAppDb,
} from './helpers/electronHarness.mjs'

const { runAutoAttendance } = loadDistMain('main/services/attendanceEngine.js')
const { getLocalDayOfWeek } = loadDistMain('shared/dateUtils.js')

function daysAgoStr(daysAgo) {
  const d = new Date()
  d.setDate(d.getDate() - daysAgo)
  const yyyy = d.getFullYear()
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const dd = String(d.getDate()).padStart(2, '0')
  return `${yyyy}-${mm}-${dd}`
}

function daysFromNowStr(daysAhead) {
  return daysAgoStr(-daysAhead)
}

test('supports 0-100 requirement precedence (component > subject > semester) across stats', async () => {
  await withTempAppDb(async ({ invoke }) => {
    await invoke('semester:setup', {
      semesterName: 'Sem 6',
      startDate: daysAgoStr(30),
      endDate: daysFromNowStr(60),
      workingDays: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
      requirement: 0,
    })

    const subRes = await invoke('subjects:create', {
      name: 'Process Control',
      has_lecture: true,
      has_practical: true,
      has_tutorial: true,
      requirement_override: 80,
      lecture_requirement: null,
      practical_requirement: 100,
      tutorial_requirement: 0,
    })

    const occ1 = await invoke('occurrences:create', {
      subject_id: subRes.id,
      slot_type: 'Lecture',
      date: daysAgoStr(5),
      start_time: '09:00',
      end_time: '10:00',
      kind: 'extra',
      initialStatus: 'present',
    })
    assert.equal(occ1.ok, true)

    const occ2 = await invoke('occurrences:create', {
      subject_id: subRes.id,
      slot_type: 'Practical',
      date: daysAgoStr(4),
      start_time: '10:00',
      end_time: '12:00',
      kind: 'extra',
      initialStatus: 'absent',
    })
    assert.equal(occ2.ok, true)

    const occ3 = await invoke('occurrences:create', {
      subject_id: subRes.id,
      slot_type: 'Tutorial',
      date: daysAgoStr(3),
      start_time: '12:00',
      end_time: '13:00',
      kind: 'extra',
      initialStatus: 'absent',
    })
    assert.equal(occ3.ok, true)

    const overall = await invoke('attendance:getOverallStats')
    assert.equal(overall.requirement, 0)
    assert.equal(overall.safeBunks, -1)
    assert.equal(overall.lecturesNeeded, 0)

    const subjectStats = await invoke('attendance:getSubjectStats')
    assert.equal(subjectStats.length, 1)
    const st = subjectStats[0]
    assert.equal(st.requirement, 80)
    assert.equal(st.present, 1)
    assert.equal(st.absent, 2)

    const byComp = new Map(st.componentStats.map((c) => [c.type, c]))
    assert.equal(byComp.get('Lecture').requirement, 80)
    assert.equal(byComp.get('Lecture').safeBunks, 0)
    assert.equal(byComp.get('Practical').requirement, 100)
    assert.equal(byComp.get('Practical').lecturesNeeded, -1)
    assert.equal(byComp.get('Tutorial').requirement, 0)
    assert.equal(byComp.get('Tutorial').safeBunks, -1)
    assert.equal(byComp.get('Tutorial').status, 'green')
  })
})

test('rescheduled occurrence never auto-overwrites existing slot attendance without confirmation, and deletion never auto-reverts cancellation', async () => {
  await withTempAppDb(async ({ db, invoke }) => {
    const semStart = '2025-01-06'
    await invoke('semester:setup', {
      semesterName: 'Sem 5',
      startDate: semStart,
      endDate: '2025-05-20',
      workingDays: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
      requirement: 75,
    })

    const sub = await invoke('subjects:create', {
      name: 'Fluid Mechanics',
      has_lecture: true,
      has_practical: false,
      has_tutorial: false,
    })

    const slot = await invoke('timetable:create', {
      subject_id: sub.id,
      type: 'Lecture',
      day: 'Mon',
      start_time: '09:00',
      end_time: '10:00',
    })

    db.prepare(`INSERT OR REPLACE INTO app_meta (key, value) VALUES (?, ?)`).run(
      'last_opened_1',
      '2025-01-06T23:59:00.000Z'
    )

    db.prepare(
      `INSERT INTO attendance (
         slot_id, occurrence_id, semester_id, subject_id, slot_type, slot_day,
         start_time, end_time, date, status, auto_marked
       ) VALUES (?, NULL, 1, ?, 'Lecture', 'Mon', '09:00', '10:00', '2025-01-06', 'present', 1)`
    ).run(slot.id, sub.id)

    const conflict = await invoke('occurrences:create', {
      subject_id: sub.id,
      slot_type: 'Lecture',
      date: '2025-01-11',
      start_time: '11:00',
      end_time: '12:00',
      kind: 'rescheduled',
      replaces_slot_id: slot.id,
      replaces_date: '2025-01-06',
      cancelDisplacedSlot: true,
      confirmReplaceExisting: false,
      initialStatus: 'present',
    })
    assert.equal(conflict.ok, false)
    assert.equal(conflict.requiresConfirmation, true)
    assert.equal(conflict.existingStatus, 'present')
    assert.equal(conflict.existingAutoMarked, 1)

    const originalAtt = db
      .prepare(`SELECT status, auto_marked FROM attendance WHERE slot_id = ? AND date = '2025-01-06'`)
      .get(slot.id)
    assert.equal(originalAtt.status, 'present')
    assert.equal(originalAtt.auto_marked, 1)

    const confirmed = await invoke('occurrences:create', {
      subject_id: sub.id,
      slot_type: 'Lecture',
      date: '2025-01-11',
      start_time: '11:00',
      end_time: '12:00',
      kind: 'rescheduled',
      replaces_slot_id: slot.id,
      replaces_date: '2025-01-06',
      cancelDisplacedSlot: true,
      confirmReplaceExisting: true,
      initialStatus: 'present',
    })
    assert.equal(confirmed.ok, true)

    const displacedAfter = db
      .prepare(`SELECT status, auto_marked FROM attendance WHERE slot_id = ? AND date = '2025-01-06'`)
      .get(slot.id)
    assert.equal(displacedAfter.status, 'cancelled')
    assert.equal(displacedAfter.auto_marked, 0)

    const delPrompt = await invoke('occurrences:delete', confirmed.id)
    assert.equal(delPrompt.ok, false)
    assert.equal(delPrompt.requiresConfirmation, true)
    assert.equal(delPrompt.existingStatus, 'present')

    const delDone = await invoke('occurrences:delete', confirmed.id, 'preserve_snapshot')
    assert.equal(delDone.ok, true)
    assert.equal(delDone.preservedSnapshot, true)

    const displacedStillCancelled = db
      .prepare(`SELECT status FROM attendance WHERE slot_id = ? AND date = '2025-01-06'`)
      .get(slot.id)
    assert.equal(displacedStillCancelled.status, 'cancelled')

    const preservedSnap = db
      .prepare(`SELECT occurrence_id, status FROM attendance WHERE date = '2025-01-11'`)
      .get()
    assert.equal(preservedSnap.occurrence_id, null)
    assert.equal(preservedSnap.status, 'present')
  })
})

test('runAutoAttendance marks dated occurrences even on non-working days and integrates with Today, Calendar, History, and Purge', async () => {
  await withTempAppDb(async ({ db, invoke }) => {
    const start = daysAgoStr(14)
    const end = daysFromNowStr(30)

    await invoke('semester:setup', {
      semesterName: 'Sem 7',
      startDate: start,
      endDate: end,
      workingDays: ['Mon'],
      requirement: 75,
    })

    const sub = await invoke('subjects:create', {
      name: 'Reaction Engineering',
      has_lecture: true,
      has_practical: false,
      has_tutorial: false,
    })

    const targetDate = daysAgoStr(2)
    await invoke('holidays:create', {
      startDate: targetDate,
      endDate: targetDate,
      name: 'Test Holiday',
      type: 'full_day',
    })

    const occ = await invoke('occurrences:create', {
      subject_id: sub.id,
      slot_type: 'Lecture',
      date: targetDate,
      start_time: '09:00',
      end_time: '10:00',
      kind: 'extra',
      notes: 'Makeup lecture',
    })
    assert.equal(occ.ok, true)

    db.prepare(`INSERT OR REPLACE INTO app_meta (key, value) VALUES (?, ?)`).run(
      'last_opened_1',
      `${daysAgoStr(3)}T00:00:00.000Z`
    )

    const { markedCount } = runAutoAttendance()
    assert.ok(markedCount >= 1)

    const dayRows = await invoke('attendance:getByDate', targetDate)
    const occRow = dayRows.find((r) => r.occurrence_id === occ.id)
    assert.ok(occRow, 'Occurrence should appear in attendance:getByDate')
    assert.equal(occRow.status, 'present')
    assert.equal(occRow.auto_marked, 1)
    assert.equal(occRow.occurrence_kind, 'extra')

    const history = await invoke('attendance:getHistory', 50, 0)
    const histOcc = history.find((r) => r.occurrence_id === occ.id)
    assert.ok(histOcc)
    assert.equal(histOcc.occurrence_kind, 'extra')

    const delSub = await invoke('subjects:delete', sub.id)
    assert.equal(delSub.archived, true)

    const purgeSummary = await invoke('subjects:getPurgeSummary', sub.id)
    assert.equal(purgeSummary.occurrenceCount, 1)

    await invoke('subjects:purge', sub.id)
    assert.equal((await invoke('subjects:getArchived')).length, 0)
  })
})

test('holidays do not delete auto-marked occurrences, and deleteRecord/deleteOccurrenceRecord reject deleted targets', async () => {
  await withTempAppDb(async ({ db, invoke }) => {
    const targetDate = daysAgoStr(2)
    await invoke('semester:setup', {
      semesterName: 'Holiday Occ Sem',
      startDate: daysAgoStr(10),
      endDate: daysFromNowStr(30),
      requirement: 75,
      workingDays: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'],
    })
    const sub = await invoke('subjects:create', {
      name: 'Thermodynamics',
      has_lecture: true,
      has_practical: false,
      has_tutorial: false,
    })
    await invoke('timetable:create', {
      subject_id: sub.id,
      type: 'Lecture',
      day: getLocalDayOfWeek(targetDate),
      start_time: '09:00',
      end_time: '10:00',
    })
    const occ = await invoke('occurrences:create', {
      subject_id: sub.id,
      slot_type: 'Lecture',
      date: targetDate,
      start_time: '14:00',
      end_time: '15:00',
      kind: 'extra',
    })

    // Auto-mark both slot and extra occurrence on targetDate
    db.prepare(`INSERT OR REPLACE INTO app_meta (key, value) VALUES (?, ?)`).run(
      'last_opened_1',
      `${daysAgoStr(4)}T00:00:00.000Z`
    )
    runAutoAttendance()

    // Adding a holiday covering targetDate warns only about slot auto-marked (not occurrence) and leaves occurrence intact
    const holPreview = await invoke('holidays:create', {
      startDate: targetDate,
      endDate: targetDate,
      name: 'Festival',
      type: 'full_day',
    })
    assert.equal(holPreview.requiresConfirmation, true)
    assert.equal(holPreview.autoMarkedCount, 1)

    await invoke('holidays:create', {
      startDate: targetDate,
      endDate: targetDate,
      name: 'Festival',
      type: 'full_day',
      confirmRemoveAutoMarked: true,
    })

    const rowsAfterHoliday = await invoke('attendance:getByDate', targetDate)
    const occAfterHoliday = rowsAfterHoliday.find((r) => r.occurrence_id === occ.id)
    assert.ok(occAfterHoliday)
    assert.equal(occAfterHoliday.status, 'present')
    assert.equal(occAfterHoliday.auto_marked, 1)

    // Delete occurrence & hard-delete slot, then verify deleteRecord / deleteOccurrenceRecord throw rather than silent no-op
    await invoke('occurrences:delete', occ.id, 'delete_with_attendance')
    await assert.rejects(
      () => invoke('attendance:deleteOccurrenceRecord', occ.id, targetDate),
      /Class occurrence not found/i
    )

    // Hard-delete a fresh empty slot
    const emptySlot = await invoke('timetable:create', {
      subject_id: sub.id,
      type: 'Lecture',
      day: 'Fri',
      start_time: '16:00',
      end_time: '17:00',
    })
    await invoke('timetable:delete', emptySlot.id, 'today')
    await assert.rejects(
      () => invoke('attendance:deleteRecord', emptySlot.id, targetDate),
      /Slot not found/i
    )
  })
})

await runSuite('Electron Occurrences & Requirements Suite')
