import assert from 'node:assert/strict'
import { loadDistMain, runSuite, test, withTempAppDb } from './helpers/electronHarness.mjs'

const { addDaysToDateStr, getLocalDayOfWeek, toLocalDateStr } = loadDistMain('shared/dateUtils.js')
const { runAutoAttendance } = loadDistMain('main/services/attendanceEngine.js')
const { getEffectiveSlotsForDate } = loadDistMain('main/repositories/timetableRepo.js')

const ALL_DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

test('hard-deletes subject with 0 history and soft-archives subject with attendance/chapters while blocking raw DELETE', async () => {
  await withTempAppDb(async ({ db, invoke }) => {
    const todayStr = toLocalDateStr(new Date())
    const startStr = addDaysToDateStr(todayStr, -7)
    const endStr = addDaysToDateStr(todayStr, 60)

    await invoke('semester:setup', {
      semesterName: 'Spring 2025',
      startDate: startStr,
      endDate: endStr,
      requirement: 75,
      workingDays: ALL_DAYS,
    })

    // Subject A: 0 attendance, 0 chapters -> hard delete
    const subA = await invoke('subjects:create', {
      name: 'Empty Subject',
      has_lecture: true,
      has_practical: false,
      has_tutorial: false,
    })
    const slotA = await invoke('timetable:create', {
      subject_id: subA.id,
      type: 'Lecture',
      day: 'Mon',
      start_time: '09:00',
      end_time: '10:00',
    })

    const delA = await invoke('subjects:delete', subA.id, 'next_day')
    assert.deepEqual(delA, { ok: true, archived: false })
    assert.equal(db.prepare(`SELECT * FROM subjects WHERE id = ?`).get(subA.id), undefined)
    assert.equal(db.prepare(`SELECT * FROM timetable_slots WHERE id = ?`).get(slotA.id), undefined)

    // Subject B: has attendance + chapter -> soft archive
    const subB = await invoke('subjects:create', {
      name: 'Operating Systems',
      has_lecture: true,
      has_practical: true,
      has_tutorial: false,
    })
    const slotB = await invoke('timetable:create', {
      subject_id: subB.id,
      type: 'Lecture',
      day: getLocalDayOfWeek(todayStr),
      start_time: '10:00',
      end_time: '11:00',
    })
    const pastDate = addDaysToDateStr(todayStr, -2)
    await invoke('attendance:updateStatus', slotB.id, pastDate, 'present')
    await invoke('chapters:create', { subject_id: subB.id, name: 'Processes & Threads', rating: 2 })

    const delB = await invoke('subjects:delete', subB.id, 'next_day')
    assert.deepEqual(delB, { ok: true, archived: true })

    const archivedRow = db.prepare(`SELECT * FROM subjects WHERE id = ?`).get(subB.id)
    assert.equal(archivedRow.is_archived, 1)
    assert.equal(archivedRow.last_active_date, todayStr)
    assert.ok(archivedRow.archived_at)

    const closedSlot = db.prepare(`SELECT * FROM timetable_slots WHERE id = ?`).get(slotB.id)
    assert.equal(closedSlot.is_archived, 1)
    assert.equal(closedSlot.effective_to, todayStr)

    // Raw DELETE FROM subjects must be blocked by ON DELETE RESTRICT
    assert.throws(
      () => db.prepare(`DELETE FROM subjects WHERE id = ?`).run(subB.id),
      /FOREIGN KEY constraint failed/
    )
  })
})

test('date-aware archival: runAutoAttendance marks unmarked classes <= last_active_date (yesterday) and stops > last_active_date', async () => {
  await withTempAppDb(async ({ db, invoke }) => {
    const todayStr = toLocalDateStr(new Date())
    const yesterdayStr = addDaysToDateStr(todayStr, -1)
    const twoDaysAgoStr = addDaysToDateStr(todayStr, -2)
    const threeDaysAgoStr = addDaysToDateStr(todayStr, -3)
    const endStr = addDaysToDateStr(todayStr, 30)

    const { id: semId } = await invoke('semester:setup', {
      semesterName: 'Date-Aware Sem',
      startDate: threeDaysAgoStr,
      endDate: endStr,
      requirement: 75,
      workingDays: ALL_DAYS,
    })

    const sub = await invoke('subjects:create', {
      name: 'Networks',
      has_lecture: true,
      has_practical: false,
      has_tutorial: false,
    })

    const yesterdayDow = getLocalDayOfWeek(yesterdayStr)
    const todayDow = getLocalDayOfWeek(todayStr)

    const slotYesterday = await invoke('timetable:create', {
      subject_id: sub.id,
      type: 'Lecture',
      day: yesterdayDow,
      start_time: '09:00',
      end_time: '10:00',
    })
    const slotToday = await invoke('timetable:create', {
      subject_id: sub.id,
      type: 'Lecture',
      day: todayDow,
      start_time: '00:00',
      end_time: '00:01',
    })

    // Seed one historical record 3 days ago so soft-archive triggers, with no record on today
    await invoke('attendance:updateStatus', slotYesterday.id, threeDaysAgoStr, 'present')

    // Archive with applyMode='today' -> last_active_date = yesterdayStr (since no attendance today)
    const res = await invoke('subjects:delete', sub.id, 'today')
    assert.deepEqual(res, { ok: true, archived: true })

    const archivedSub = db.prepare(`SELECT * FROM subjects WHERE id = ?`).get(sub.id)
    assert.equal(archivedSub.last_active_date, yesterdayStr)

    // Simulate app having last opened two days ago so yesterday was not auto-marked yet
    db.prepare(`INSERT OR REPLACE INTO app_meta (key, value) VALUES (?, ?)`).run(
      `last_opened_${semId}`,
      twoDaysAgoStr
    )

    const autoRes = runAutoAttendance()
    assert.ok(autoRes.markedCount >= 1)

    // Yesterday (<= last_active_date) MUST be marked present automatically
    const yesterdayAtt = db
      .prepare(`SELECT * FROM attendance WHERE slot_id = ? AND date = ?`)
      .get(slotYesterday.id, yesterdayStr)
    assert.ok(yesterdayAtt, 'Unmarked class on yesterday (<= last_active_date) should be auto-marked')
    assert.equal(yesterdayAtt.status, 'present')
    assert.equal(yesterdayAtt.auto_marked, 1)

    // Today (> last_active_date) MUST NOT be marked and is not effective
    const todayAtt = db
      .prepare(`SELECT * FROM attendance WHERE slot_id = ? AND date = ?`)
      .get(slotToday.id, todayStr)
    assert.equal(todayAtt, undefined)
    assert.equal(getEffectiveSlotsForDate(db, semId, todayDow, todayStr).length, 0)
  })
})

test('preserves chapters, History, Calendar, OverallStats while archived, and supports restore & purge', async () => {
  await withTempAppDb(async ({ db, invoke }) => {
    const todayStr = toLocalDateStr(new Date())
    const yesterdayStr = addDaysToDateStr(todayStr, -1)
    const twoDaysAgoStr = addDaysToDateStr(todayStr, -2)
    const endStr = addDaysToDateStr(todayStr, 60)

    await invoke('semester:setup', {
      semesterName: 'Preservation Sem',
      startDate: addDaysToDateStr(todayStr, -10),
      endDate: endStr,
      requirement: 75,
      workingDays: ALL_DAYS,
    })

    const activeSub = await invoke('subjects:create', {
      name: 'Active Math',
      has_lecture: true,
      has_practical: false,
      has_tutorial: false,
    })
    const activeSlot = await invoke('timetable:create', {
      subject_id: activeSub.id,
      type: 'Lecture',
      day: getLocalDayOfWeek(twoDaysAgoStr),
      start_time: '08:00',
      end_time: '09:00',
    })
    await invoke('attendance:updateStatus', activeSlot.id, twoDaysAgoStr, 'present')

    const archivedSub = await invoke('subjects:create', {
      name: 'Archived Physics',
      has_lecture: true,
      has_practical: false,
      has_tutorial: false,
    })
    const archivedSlot = await invoke('timetable:create', {
      subject_id: archivedSub.id,
      type: 'Lecture',
      day: getLocalDayOfWeek(twoDaysAgoStr),
      start_time: '10:00',
      end_time: '11:00',
    })
    await invoke('attendance:updateStatus', archivedSlot.id, twoDaysAgoStr, 'absent')
    await invoke('chapters:create', { subject_id: archivedSub.id, name: 'Optics', rating: 1 })

    // Archive with applyMode='today' so last_active_date = yesterdayStr (< todayStr)
    await invoke('subjects:delete', archivedSub.id, 'today')

    // Active lists exclude archived subject, archived list includes it
    const allActive = await invoke('subjects:getAll')
    assert.deepEqual(
      allActive.map((s) => s.id),
      [activeSub.id]
    )
    const allArchived = await invoke('subjects:getArchived')
    assert.deepEqual(
      allArchived.map((s) => s.id),
      [archivedSub.id]
    )

    // Chapters preserved for archived subject, excluded from active semester focus lists
    const subChapters = await invoke('chapters:getBySubject', archivedSub.id)
    assert.equal(subChapters.length, 1)
    assert.equal(subChapters[0].name, 'Optics')
    assert.equal((await invoke('chapters:getAllForActiveSemester')).length, 0)
    assert.equal((await invoke('chapters:getFocusList', 3)).length, 0)

    // History, Calendar, OverallStats still preserve archived subject records
    const history = await invoke('attendance:getHistory', 50, 0)
    assert.equal(history.length, 2)
    assert.ok(history.some((r) => r.subject_id === archivedSub.id && r.status === 'absent'))

    const [y, m] = twoDaysAgoStr.split('-').map(Number)
    const cal = await invoke('attendance:getCalendarMonth', y, m)
    const dayRow = cal.find((d) => d.date === twoDaysAgoStr)
    assert.ok(dayRow)
    assert.equal(dayRow.total, 2)
    assert.equal(dayRow.present, 1)
    assert.equal(dayRow.absent, 1)

    const overall = await invoke('attendance:getOverallStats')
    assert.equal(overall.totalLectures, 2)
    assert.equal(overall.attended, 1)
    assert.equal(overall.missed, 1)
    assert.equal(overall.percentage, 50)

    // SubjectStats only shows active non-archived subjects
    const subjectStats = await invoke('attendance:getSubjectStats')
    assert.deepEqual(
      subjectStats.map((s) => s.subject.id),
      [activeSub.id]
    )

    // Restore subject -> opens new slot version starting from todayStr since effective_to = yesterdayStr < todayStr
    await invoke('subjects:restore', archivedSub.id)
    const restoredSub = db.prepare(`SELECT * FROM subjects WHERE id = ?`).get(archivedSub.id)
    assert.equal(restoredSub.is_archived, 0)
    assert.equal(restoredSub.last_active_date, null)

    const subSlots = db
      .prepare(`SELECT * FROM timetable_slots WHERE subject_id = ? ORDER BY version ASC`)
      .all(archivedSub.id)
    assert.equal(subSlots.length, 2)
    assert.equal(subSlots[0].version, 1)
    assert.equal(subSlots[0].effective_to, yesterdayStr)
    assert.equal(subSlots[0].is_archived, 1)
    assert.equal(subSlots[1].version, 2)
    assert.equal(subSlots[1].effective_from, todayStr)
    assert.equal(subSlots[1].effective_to, null)
    assert.equal(subSlots[1].is_archived, 0)

    // Purge summary & permanent purge
    const summary = await invoke('subjects:getPurgeSummary', archivedSub.id)
    assert.deepEqual(summary, {
      slotCount: 2,
      occurrenceCount: 0,
      attendanceCount: 1,
      chapterCount: 1,
      assessmentCount: 0,
      eventCount: 0,
      taskCount: 0,
      adjustmentCount: 0,
      noteCount: 0,
    })

    await invoke('subjects:purge', archivedSub.id)
    assert.equal(db.prepare(`SELECT * FROM subjects WHERE id = ?`).get(archivedSub.id), undefined)
    assert.equal(
      db.prepare(`SELECT COUNT(*) as cnt FROM timetable_slots WHERE subject_id = ?`).get(archivedSub.id).cnt,
      0
    )
    assert.equal(
      db.prepare(`SELECT COUNT(*) as cnt FROM attendance WHERE subject_id = ?`).get(archivedSub.id).cnt,
      0
    )
    assert.equal(
      db.prepare(`SELECT COUNT(*) as cnt FROM chapters WHERE subject_id = ?`).get(archivedSub.id).cnt,
      0
    )
  })
})

test('semester archive/restore & purge safeguards work cleanly', async () => {
  await withTempAppDb(async ({ db, invoke }) => {
    const sem1 = await invoke('semester:setup', {
      semesterName: 'Sem 1',
      startDate: '2025-01-01',
      endDate: '2025-05-01',
      requirement: 75,
      workingDays: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
    })

    const sub1 = await invoke('subjects:create', {
      name: 'Math 1',
      has_lecture: true,
      has_practical: false,
      has_tutorial: false,
    })
    const slot1 = await invoke('timetable:create', {
      subject_id: sub1.id,
      type: 'Lecture',
      day: 'Mon',
      start_time: '09:00',
      end_time: '10:00',
    })
    await invoke('attendance:updateStatus', slot1.id, '2025-01-06', 'present')
    await invoke('chapters:create', { subject_id: sub1.id, name: 'Calculus', rating: 3 })
    await invoke('holidays:create', {
      startDate: '2025-01-26',
      endDate: '2025-01-26',
      name: 'Holiday 1',
      type: 'full_day',
    })

    const sem2 = await invoke('semester:create', {
      semesterName: 'Sem 2',
      startDate: '2025-06-01',
      endDate: '2025-11-01',
      requirement: 80,
      workingDays: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
      copyFromSemesterId: sem1.id,
    })

    // Copied subject and slot exist in Sem 2, sem2 is now active
    assert.equal((await invoke('semester:getActive')).id, sem2.id)
    assert.equal((await invoke('subjects:getAll')).length, 1)
    assert.equal((await invoke('timetable:getAll')).length, 1)

    // Archive Sem 2 -> Sem 1 becomes active automatically
    await invoke('semester:archive', sem2.id)
    const activeAfterArchive = await invoke('semester:getActive')
    assert.equal(activeAfterArchive.id, sem1.id)

    // Archived subject and archived semester guard direct/undo attendance mutations cleanly
    const sem2Slot = db
      .prepare(
        `SELECT ts.id FROM timetable_slots ts JOIN subjects s ON s.id = ts.subject_id WHERE s.semester_id = ? LIMIT 1`
      )
      .get(sem2.id)
    await assert.rejects(
      () => invoke('attendance:updateStatus', sem2Slot.id, '2025-07-07', 'absent'),
      /archived semester/i
    )
    await assert.rejects(
      () => invoke('attendance:deleteRecord', sem2Slot.id, '2025-07-07'),
      /archived semester/i
    )

    // Cannot activate an archived semester
    await assert.rejects(
      () => invoke('semester:setActive', sem2.id),
      /Cannot activate an archived semester/
    )

    // Restore Sem 2 -> unarchived, can be activated again
    await invoke('semester:restore', sem2.id)
    await invoke('semester:setActive', sem2.id)
    assert.equal((await invoke('semester:getActive')).id, sem2.id)

    // Purge summary & purge of Sem 1
    const summary1 = await invoke('semester:getPurgeSummary', sem1.id)
    assert.deepEqual(summary1, {
      subjectCount: 1,
      slotCount: 1,
      occurrenceCount: 0,
      attendanceCount: 1,
      chapterCount: 1,
      holidayCount: 1,
      assessmentCount: 0,
      eventCount: 0,
      taskCount: 0,
      adjustmentCount: 0,
      noteCount: 0,
    })

    await invoke('semester:purge', sem1.id)
    assert.equal(db.prepare(`SELECT * FROM semesters WHERE id = ?`).get(sem1.id), undefined)
    assert.equal(db.prepare(`SELECT COUNT(*) as cnt FROM attendance WHERE semester_id = ?`).get(sem1.id).cnt, 0)
    assert.equal(db.prepare(`SELECT COUNT(*) as cnt FROM holidays WHERE semester_id = ?`).get(sem1.id).cnt, 0)
    assert.equal(db.prepare(`SELECT COUNT(*) as cnt FROM subjects WHERE semester_id = ?`).get(sem1.id).cnt, 0)

    // Sem 2 remains intact
    assert.equal((await invoke('semester:getActive')).id, sem2.id)
  })
})

await runSuite('Electron Subject & Semester Archival Suite')
