import assert from 'node:assert/strict'
import { loadDistMain, runSuite, test, withTempAppDb } from './helpers/electronHarness.mjs'

const { addDaysToDateStr, getLocalDayOfWeek, toLocalDateStr } = loadDistMain('shared/dateUtils.js')
const { createSlot, deleteOrArchiveSlot, getEffectiveSlotsForDate, updateSlotVersioned } =
  loadDistMain('main/repositories/timetableRepo.js')
const { runAutoAttendance } = loadDistMain('main/services/attendanceEngine.js')

const ALL_DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

test('handles next_day default vs today edit, rejecting today edit when today already has attendance', async () => {
  await withTempAppDb(async ({ db, invoke }) => {
    await invoke('semester:setup', {
      semesterName: 'Versioning Sem',
      startDate: '2025-01-01',
      endDate: '2025-06-01',
      requirement: 75,
      workingDays: ALL_DAYS,
    })
    const sub = await invoke('subjects:create', {
      name: 'Compilers',
      has_lecture: true,
      has_practical: true,
      has_tutorial: false,
    })

    const v1 = createSlot(db, {
      subject_id: sub.id,
      type: 'Lecture',
      day: 'Mon',
      start_time: '09:00',
      end_time: '10:00',
    })

    // Historical attendance on earlier date, NO attendance on 2025-02-10
    await invoke('attendance:updateStatus', v1.id, '2025-02-03', 'present')

    // applyMode='today' succeeds when today (2025-02-10) has no attendance
    const resToday = updateSlotVersioned(
      db,
      v1.id,
      { start_time: '10:00', end_time: '11:00' },
      'today',
      '2025-02-10'
    )
    assert.equal(resToday.versioned, true)
    const v2Id = resToday.id
    assert.notEqual(v2Id, v1.id)

    const v1Row = db.prepare(`SELECT * FROM timetable_slots WHERE id = ?`).get(v1.id)
    const v2Row = db.prepare(`SELECT * FROM timetable_slots WHERE id = ?`).get(v2Id)
    assert.equal(v1Row.effective_to, '2025-02-09')
    assert.equal(v1Row.is_archived, 1)
    assert.equal(v2Row.version, 2)
    assert.equal(v2Row.effective_from, '2025-02-10')
    assert.equal(v2Row.effective_to, null)
    assert.equal(v2Row.is_archived, 0)

    // Mark attendance on v2 today (2025-02-10) -> applyMode='today' must be rejected
    await invoke('attendance:updateStatus', v2Id, '2025-02-10', 'present')
    assert.throws(
      () =>
        updateSlotVersioned(
          db,
          v2Id,
          { start_time: '11:00', end_time: '12:00' },
          'today',
          '2025-02-10'
        ),
      /Today already has an attendance record/
    )

    // Default next_day edit succeeds and starts v3 tomorrow (2025-02-11)
    const resNext = updateSlotVersioned(
      db,
      v2Id,
      { start_time: '11:00', end_time: '12:00' },
      'next_day',
      '2025-02-10'
    )
    assert.equal(resNext.versioned, true)
    const v3Row = db.prepare(`SELECT * FROM timetable_slots WHERE id = ?`).get(resNext.id)
    const v2Updated = db.prepare(`SELECT * FROM timetable_slots WHERE id = ?`).get(v2Id)
    assert.equal(v2Updated.effective_to, '2025-02-10')
    assert.equal(v2Updated.is_archived, 1)
    assert.equal(v3Row.version, 3)
    assert.equal(v3Row.effective_from, '2025-02-11')
    assert.equal(v3Row.is_archived, 0)
  })
})

test('multiple edits on the same day update future v2 in-place (no v3 bloat), and marking v2 today then editing creates v3 tomorrow', async () => {
  await withTempAppDb(async ({ db, invoke }) => {
    await invoke('semester:setup', {
      semesterName: 'Same-Day Edits Sem',
      startDate: '2025-01-01',
      endDate: '2025-06-01',
      requirement: 75,
      workingDays: ALL_DAYS,
    })
    const sub = await invoke('subjects:create', {
      name: 'Linear Algebra',
      has_lecture: true,
      has_practical: false,
      has_tutorial: true,
    })

    const v1 = createSlot(db, {
      subject_id: sub.id,
      type: 'Lecture',
      day: 'Tue',
      start_time: '09:00',
      end_time: '10:00',
    })
    const todayStr = '2025-02-10'
    const tomorrowStr = '2025-02-11'
    await invoke('attendance:updateStatus', v1.id, todayStr, 'present')

    // First edit on todayStr creates future v2 effective tomorrow
    const firstEdit = updateSlotVersioned(
      db,
      v1.id,
      { start_time: '10:00', end_time: '11:00' },
      'next_day',
      todayStr
    )
    assert.equal(firstEdit.versioned, true)
    const v2Id = firstEdit.id

    // Edit future v2 twice on the same day -> updates v2 in-place, NO v3 bloat
    const secondEdit = updateSlotVersioned(
      db,
      v2Id,
      { start_time: '12:00', end_time: '13:00' },
      'next_day',
      todayStr
    )
    assert.equal(secondEdit.versioned, false)
    assert.equal(secondEdit.id, v2Id)

    const thirdEdit = updateSlotVersioned(
      db,
      v2Id,
      { type: 'Tutorial', start_time: '13:00', end_time: '14:00' },
      'next_day',
      todayStr
    )
    assert.equal(thirdEdit.versioned, false)
    assert.equal(thirdEdit.id, v2Id)

    const allVersions = db
      .prepare(`SELECT * FROM timetable_slots WHERE subject_id = ? ORDER BY version ASC`)
      .all(sub.id)
    assert.equal(allVersions.length, 2)
    assert.equal(allVersions[0].effective_to, todayStr)
    assert.equal(allVersions[1].version, 2)
    assert.equal(allVersions[1].effective_from, tomorrowStr)
    assert.equal(allVersions[1].effective_to, null)
    assert.equal(allVersions[1].type, 'Tutorial')
    assert.equal(allVersions[1].start_time, '13:00')

    // Now advance to tomorrowStr: mark v2 on tomorrowStr, then edit v2 -> creates v3 starting day after tomorrow
    await invoke('attendance:updateStatus', v2Id, tomorrowStr, 'present')
    const afterMarkingEdit = updateSlotVersioned(
      db,
      v2Id,
      { start_time: '15:00', end_time: '16:00' },
      'next_day',
      tomorrowStr
    )
    assert.equal(afterMarkingEdit.versioned, true)
    assert.notEqual(afterMarkingEdit.id, v2Id)

    const v3Row = db.prepare(`SELECT * FROM timetable_slots WHERE id = ?`).get(afterMarkingEdit.id)
    assert.equal(v3Row.version, 3)
    assert.equal(v3Row.effective_from, '2025-02-12')
    assert.equal(v3Row.effective_to, null)
  })
})

test('runAutoAttendance across multi-day span crossing v1 -> v2 uses v1 earlier and v2 later, and getByDate shows closed v1 snapshots', async () => {
  await withTempAppDb(async ({ db, invoke }) => {
    const todayStr = toLocalDateStr(new Date())
    const dMinus5 = addDaysToDateStr(todayStr, -5)
    const dMinus4 = addDaysToDateStr(todayStr, -4)
    const dMinus3 = addDaysToDateStr(todayStr, -3)
    const dMinus2 = addDaysToDateStr(todayStr, -2)
    const dMinus1 = addDaysToDateStr(todayStr, -1)
    const endStr = addDaysToDateStr(todayStr, 30)

    const { id: semId } = await invoke('semester:setup', {
      semesterName: 'Span Sem',
      startDate: dMinus5,
      endDate: endStr,
      requirement: 75,
      workingDays: ALL_DAYS,
    })

    const sub = await invoke('subjects:create', {
      name: 'Distributed Systems',
      has_lecture: true,
      has_practical: true,
      has_tutorial: false,
    })

    // Create v1 on dMinus4's day-of-week, and edit on dMinus3 -> v1 closes at dMinus3, v2 starts at dMinus2
    // Wait: let's match all days or specifically check dMinus4 (v1) and dMinus1 (v2):
    // Create v1 on dMinus4's day of week, mark dMinus5 or dMinus4? Wait: create two slots or same day of week?
    // Even simpler: pick dayOfWeek = getLocalDayOfWeek(dMinus4) AND set dMinus4 and dMinus1? Wait: dMinus4 and dMinus1 are 3 days apart, not 7.
    // Instead, create v1 on dMinus4's day, mark dMinus5? No, dMinus5 isn't dMinus4's day unless same day; wait: dMinus8 (8 days ago) and dMinus1 (1 day ago) ARE the same day of week!
    const dMinus8 = addDaysToDateStr(todayStr, -8)
    db.prepare(`UPDATE semesters SET start_date = ? WHERE id = ?`).run(dMinus8, semId)
    const targetDow = getLocalDayOfWeek(dMinus1)
    assert.equal(getLocalDayOfWeek(dMinus8), targetDow)

    const v1 = createSlot(db, {
      subject_id: sub.id,
      type: 'Lecture',
      day: targetDow,
      start_time: '08:00',
      end_time: '09:00',
    })

    // Seed an earlier attendance record on dMinus15? Wait: let's seed dMinus8? No, we want runAutoAttendance to mark BOTH dMinus8 (v1) AND dMinus1 (v2)!
    // So seed attendance on dMinus15 (still inside semester if start_date = dMinus15) so updateSlotVersioned creates v2!
    const dMinus15 = addDaysToDateStr(todayStr, -15)
    db.prepare(`UPDATE semesters SET start_date = ? WHERE id = ?`).run(dMinus15, semId)
    await invoke('attendance:updateStatus', v1.id, dMinus15, 'present')

    // Edit v1 on dMinus5 with next_day -> v1 effective_to = dMinus5, v2 effective_from = dMinus4
    const editRes = updateSlotVersioned(
      db,
      v1.id,
      { type: 'Practical', start_time: '14:00', end_time: '16:00' },
      'next_day',
      dMinus5
    )
    assert.equal(editRes.versioned, true)
    const v2Id = editRes.id

    // Ensure last_opened starts at dMinus15 so runAutoAttendance walks dMinus15..now (crossing dMinus8 [v1] and dMinus1 [v2])
    db.prepare(`DELETE FROM app_meta WHERE key = ?`).run(`last_opened_${semId}`)

    const autoRes = runAutoAttendance()
    assert.ok(autoRes.markedCount >= 2)

    const recV1 = db
      .prepare(`SELECT * FROM attendance WHERE date = ? AND subject_id = ?`)
      .get(dMinus8, sub.id)
    assert.ok(recV1)
    assert.equal(recV1.slot_id, v1.id)
    assert.equal(recV1.slot_type, 'Lecture')
    assert.equal(recV1.start_time, '08:00')
    assert.equal(recV1.end_time, '09:00')
    assert.equal(recV1.status, 'present')

    const recV2 = db
      .prepare(`SELECT * FROM attendance WHERE date = ? AND subject_id = ?`)
      .get(dMinus1, sub.id)
    assert.ok(recV2)
    assert.equal(recV2.slot_id, v2Id)
    assert.equal(recV2.slot_type, 'Practical')
    assert.equal(recV2.start_time, '14:00')
    assert.equal(recV2.end_time, '16:00')
    assert.equal(recV2.status, 'present')

    // getByDate on dMinus8 still returns v1's archived/closed slot snapshot
    const byDateOld = await invoke('attendance:getByDate', dMinus8)
    assert.equal(byDateOld.length, 1)
    assert.equal(byDateOld[0].slot_id, v1.id)
    assert.equal(byDateOld[0].slot_type, 'Lecture')
    assert.equal(byDateOld[0].start_time, '08:00')
    assert.equal(byDateOld[0].status, 'present')
  })
})

test('deleting slot with attendance archives it while preserving History, OverallStats, and Calendar partial-day counts', async () => {
  await withTempAppDb(async ({ db, invoke }) => {
    await invoke('semester:setup', {
      semesterName: 'Delete Slot Sem',
      startDate: '2025-01-01',
      endDate: '2025-06-01',
      requirement: 75,
      workingDays: ALL_DAYS,
    })
    const sub = await invoke('subjects:create', {
      name: 'Security',
      has_lecture: true,
      has_practical: false,
      has_tutorial: false,
    })

    const slotUnused = createSlot(db, {
      subject_id: sub.id,
      type: 'Lecture',
      day: 'Mon',
      start_time: '09:00',
      end_time: '10:00',
    })
    const slotUsed1 = createSlot(db, {
      subject_id: sub.id,
      type: 'Lecture',
      day: 'Wed',
      start_time: '10:00',
      end_time: '11:00',
    })
    const slotUsed2 = createSlot(db, {
      subject_id: sub.id,
      type: 'Lecture',
      day: 'Wed',
      start_time: '11:00',
      end_time: '12:00',
    })

    // 1 present + 1 absent on 2025-02-05 (Wed) => 50% (partial/yellow)
    await invoke('attendance:updateStatus', slotUsed1.id, '2025-02-05', 'present')
    await invoke('attendance:updateStatus', slotUsed2.id, '2025-02-05', 'absent')

    // Unused slot is hard-deleted
    const delUnused = deleteOrArchiveSlot(db, slotUnused.id, '2025-02-10')
    assert.deepEqual(delUnused, { ok: true, archived: false })
    assert.equal(db.prepare(`SELECT * FROM timetable_slots WHERE id = ?`).get(slotUnused.id), undefined)

    // Used slot is archived, not deleted
    const delUsed = deleteOrArchiveSlot(db, slotUsed1.id, '2025-02-10')
    assert.deepEqual(delUsed, { ok: true, archived: true })
    const archivedSlot = db.prepare(`SELECT * FROM timetable_slots WHERE id = ?`).get(slotUsed1.id)
    assert.equal(archivedSlot.is_archived, 1)

    // Active timetable excludes archived slot
    const activeSlots = await invoke('timetable:getAll')
    assert.deepEqual(
      activeSlots.map((s) => s.id),
      [slotUsed2.id]
    )

    // History, OverallStats, Calendar still preserve both records
    const history = await invoke('attendance:getHistory', 50, 0)
    assert.equal(history.length, 2)

    const overall = await invoke('attendance:getOverallStats')
    assert.equal(overall.totalLectures, 2)
    assert.equal(overall.attended, 1)
    assert.equal(overall.missed, 1)
    assert.equal(overall.percentage, 50)

    const cal = await invoke('attendance:getCalendarMonth', 2025, 2)
    const feb5 = cal.find((d) => d.date === '2025-02-05')
    assert.ok(feb5)
    assert.equal(feb5.total, 2)
    assert.equal(feb5.present, 1)
    assert.equal(feb5.absent, 1)
    assert.equal(feb5.cancelled, 0)
    // Partial attendance ratio 1 / (2 - 0) = 0.5 => amber partial ('yellow')
    assert.equal(feb5.present / (feb5.total - feb5.cancelled), 0.5)
  })
})

test('deleteOrArchiveSlot supports applyMode="today" when today is unmarked and rejects it when today already has attendance', async () => {
  await withTempAppDb(async ({ db, invoke }) => {
    await invoke('semester:setup', {
      semesterName: 'Delete Today Sem',
      startDate: '2025-01-01',
      endDate: '2025-06-01',
      requirement: 75,
      workingDays: ALL_DAYS,
    })
    const sub = await invoke('subjects:create', {
      name: 'Networks',
      has_lecture: true,
      has_practical: false,
      has_tutorial: false,
    })

    const slotA = createSlot(db, {
      subject_id: sub.id,
      type: 'Lecture',
      day: 'Mon',
      start_time: '09:00',
      end_time: '10:00',
    })
    const slotB = createSlot(db, {
      subject_id: sub.id,
      type: 'Lecture',
      day: 'Mon',
      start_time: '10:00',
      end_time: '11:00',
    })

    // 2025-02-03 is Mon (past), 2025-02-10 is Mon (today)
    await invoke('attendance:updateStatus', slotA.id, '2025-02-03', 'present')
    await invoke('attendance:updateStatus', slotB.id, '2025-02-03', 'present')
    await invoke('attendance:updateStatus', slotB.id, '2025-02-10', 'present')

    // slotA has NO attendance on 2025-02-10 -> applyMode='today' sets effective_to = '2025-02-09'
    const delA = deleteOrArchiveSlot(db, slotA.id, '2025-02-10', 'today')
    assert.deepEqual(delA, { ok: true, archived: true })
    const rowA = db.prepare(`SELECT * FROM timetable_slots WHERE id = ?`).get(slotA.id)
    assert.equal(rowA.is_archived, 1)
    assert.equal(rowA.effective_to, '2025-02-09')

    // slotA is visible on 2025-02-03, gone on 2025-02-10
    const oldEffective = getEffectiveSlotsForDate(db, 1, 'Mon', '2025-02-03')
    assert.ok(oldEffective.some((s) => s.id === slotA.id))
    const todayEffective = getEffectiveSlotsForDate(db, 1, 'Mon', '2025-02-10')
    assert.ok(!todayEffective.some((s) => s.id === slotA.id))
    assert.ok(todayEffective.some((s) => s.id === slotB.id))

    // Historical attendance on 2025-02-03 is preserved
    const byDatePast = await invoke('attendance:getByDate', '2025-02-03')
    assert.equal(byDatePast.length, 2)

    // slotB HAS attendance on 2025-02-10 -> applyMode='today' must throw
    assert.throws(
      () => deleteOrArchiveSlot(db, slotB.id, '2025-02-10', 'today'),
      /Today already has an attendance record for this slot/
    )

    // applyMode='next_day' still succeeds on slotB and keeps it effective through today
    const delB = deleteOrArchiveSlot(db, slotB.id, '2025-02-10', 'next_day')
    assert.deepEqual(delB, { ok: true, archived: true })
    const rowB = db.prepare(`SELECT * FROM timetable_slots WHERE id = ?`).get(slotB.id)
    assert.equal(rowB.is_archived, 1)
    assert.equal(rowB.effective_to, '2025-02-10')
  })
})

await runSuite('Electron Timetable Versioning Suite')
