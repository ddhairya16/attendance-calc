import assert from 'node:assert/strict'
import { loadDistMain, runSuite, test, withTempAppDb } from './helpers/electronHarness.mjs'

const { addDaysToDateStr, getLocalDayOfWeek, toLocalDateStr } = loadDistMain('shared/dateUtils.js')
const { runAutoAttendance, runAutoAttendanceForRange } = loadDistMain(
  'main/services/attendanceEngine.js'
)
const { runWithDbMaintenanceLock } = loadDistMain('main/db/database.js')
const { updateSlotVersioned } = loadDistMain('main/repositories/timetableRepo.js')

const ALL_DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

test('holidays:create warns when auto-marked rows exist, preserves manual attendance, and handles shrink/delete recovery opt-in vs opt-out', async () => {
  await withTempAppDb(async ({ db, invoke }) => {
    const todayStr = toLocalDateStr(new Date())
    const dMinus6 = addDaysToDateStr(todayStr, -6)
    const dMinus5 = addDaysToDateStr(todayStr, -5)
    const dMinus4 = addDaysToDateStr(todayStr, -4)
    const dMinus3 = addDaysToDateStr(todayStr, -3)
    const dMinus2 = addDaysToDateStr(todayStr, -2)
    const semEnd = addDaysToDateStr(todayStr, 30)

    const { id: semId } = await invoke('semester:setup', {
      semesterName: 'Holiday Safety Sem',
      startDate: dMinus6,
      endDate: semEnd,
      requirement: 75,
      workingDays: ALL_DAYS,
    })

    const sub = await invoke('subjects:create', {
      name: 'Thermodynamics',
      has_lecture: true,
      has_practical: false,
      has_tutorial: false,
    })

    // Create a slot on every day of week from dMinus6..dMinus2 so every day has a past slot
    const slotsByDate = new Map()
    for (const d of [dMinus6, dMinus5, dMinus4, dMinus3, dMinus2]) {
      const dow = getLocalDayOfWeek(d)
      if (!slotsByDate.has(dow)) {
        const res = await invoke('timetable:create', {
          subject_id: sub.id,
          type: 'Lecture',
          day: dow,
          start_time: '08:00',
          end_time: '09:00',
        })
        slotsByDate.set(dow, res.id)
      }
    }

    // Run auto-attendance to populate auto_marked = 1 rows
    const initialAuto = runAutoAttendance()
    assert.ok(initialAuto.markedCount >= 5)

    // Manually mark dMinus4 as 'absent' (auto_marked = 0)
    const dMinus4SlotId = slotsByDate.get(getLocalDayOfWeek(dMinus4))
    await invoke('attendance:updateStatus', dMinus4SlotId, dMinus4, 'absent')

    // Preview impact across dMinus5..dMinus3
    const previewCreate = await invoke('holidays:previewImpact', {
      action: 'create',
      startDate: dMinus5,
      endDate: dMinus3,
    })
    assert.equal(previewCreate.autoMarkedCount, 2) // dMinus5, dMinus3
    assert.equal(previewCreate.manualCount, 1) // dMinus4
    assert.deepEqual(previewCreate.removedDates, [])

    // Create without confirmation -> blocked with requiresConfirmation: true, nothing modified
    const blockedCreate = await invoke('holidays:create', {
      startDate: dMinus5,
      endDate: dMinus3,
      name: 'Midterm Break',
      type: 'range',
    })
    assert.equal(blockedCreate.ok, false)
    assert.equal(blockedCreate.requiresConfirmation, true)
    assert.equal(blockedCreate.autoMarkedCount, 2)
    assert.equal((await invoke('holidays:getAll')).length, 0)

    // Create with confirmRemoveAutoMarked: true -> creates holiday, deletes auto_marked=1, preserves manual
    const confirmedCreate = await invoke('holidays:create', {
      startDate: dMinus5,
      endDate: dMinus3,
      name: 'Midterm Break',
      type: 'range',
      confirmRemoveAutoMarked: true,
    })
    assert.equal(confirmedCreate.ok, true)
    assert.ok(confirmedCreate.id > 0)

    const rowsDuringBreak = db
      .prepare(`SELECT date, status, auto_marked FROM attendance WHERE semester_id = ? AND date BETWEEN ? AND ?`)
      .all(semId, dMinus5, dMinus3)
    assert.equal(rowsDuringBreak.length, 1)
    assert.equal(rowsDuringBreak[0].date, dMinus4)
    assert.equal(rowsDuringBreak[0].status, 'absent')
    assert.equal(rowsDuringBreak[0].auto_marked, 0)

    // Preview shrink from [dMinus5..dMinus3] to [dMinus4..dMinus4] -> removedDates = [dMinus5, dMinus3]
    const previewShrink = await invoke('holidays:previewImpact', {
      action: 'update',
      id: confirmedCreate.id,
      startDate: dMinus4,
      endDate: dMinus4,
    })
    assert.deepEqual(previewShrink.removedDates, [dMinus5, dMinus3])

    // Shrink WITHOUT rebackfillRemovedDates -> removed dates stay unmarked
    const shrinkNoBackfill = await invoke('holidays:update', confirmedCreate.id, {
      startDate: dMinus4,
      endDate: dMinus4,
      name: 'Short Break',
      type: 'full_day',
      rebackfillRemovedDates: false,
    })
    assert.equal(shrinkNoBackfill.ok, true)
    assert.equal(shrinkNoBackfill.rebackfilledCount, 0)
    assert.equal(
      db.prepare(`SELECT COUNT(*) as cnt FROM attendance WHERE date IN (?, ?)`).get(dMinus5, dMinus3).cnt,
      0
    )

    // Expand back to [dMinus5..dMinus3], then shrink WITH rebackfillRemovedDates: true -> recovers dMinus5 & dMinus3
    await invoke('holidays:update', confirmedCreate.id, {
      startDate: dMinus5,
      endDate: dMinus3,
      name: 'Midterm Break',
      type: 'range',
    })
    const shrinkWithBackfill = await invoke('holidays:update', confirmedCreate.id, {
      startDate: dMinus4,
      endDate: dMinus4,
      name: 'Single Day Break',
      type: 'full_day',
      rebackfillRemovedDates: true,
    })
    assert.equal(shrinkWithBackfill.ok, true)
    assert.equal(shrinkWithBackfill.rebackfilledCount, 2)

    // Manual 'absent' on dMinus4 was still preserved; auto-marked rows restored on dMinus5 & dMinus3
    const restoredD5 = db.prepare(`SELECT status, auto_marked FROM attendance WHERE date = ?`).get(dMinus5)
    const restoredD3 = db.prepare(`SELECT status, auto_marked FROM attendance WHERE date = ?`).get(dMinus3)
    const manualD4 = db.prepare(`SELECT status, auto_marked FROM attendance WHERE date = ?`).get(dMinus4)
    assert.equal(restoredD5.status, 'present')
    assert.equal(restoredD5.auto_marked, 1)
    assert.equal(restoredD3.status, 'present')
    assert.equal(restoredD3.auto_marked, 1)
    assert.equal(manualD4.status, 'absent')
    assert.equal(manualD4.auto_marked, 0)

    // Add another holiday on dMinus2, then delete WITHOUT rebackfillDates -> remains unmarked
    const hol2 = await invoke('holidays:create', {
      startDate: dMinus2,
      endDate: dMinus2,
      name: 'Festival',
      type: 'full_day',
      confirmRemoveAutoMarked: true,
    })
    assert.equal(hol2.ok, true)
    const delOptOut = await invoke('holidays:delete', hol2.id, { rebackfillDates: false })
    assert.equal(delOptOut.ok, true)
    assert.equal(delOptOut.rebackfilledCount, 0)
    assert.equal(db.prepare(`SELECT COUNT(*) as cnt FROM attendance WHERE date = ?`).get(dMinus2).cnt, 0)

    // Re-add holiday on dMinus2 and delete WITH rebackfillDates: true -> recovers dMinus2
    const hol3 = await invoke('holidays:create', {
      startDate: dMinus2,
      endDate: dMinus2,
      name: 'Festival 2',
      type: 'full_day',
    })
    const delOptIn = await invoke('holidays:delete', hol3.id, { rebackfillDates: true })
    assert.equal(delOptIn.ok, true)
    assert.equal(delOptIn.rebackfilledCount, 1)
    const recoveredD2 = db.prepare(`SELECT status, auto_marked FROM attendance WHERE date = ?`).get(dMinus2)
    assert.equal(recoveredD2.status, 'present')
    assert.equal(recoveredD2.auto_marked, 1)
  })
})

test('auto_backfill_pending pauses backfill without setting last_opened, tracking_start_date bounds backfill, and maintenance lock blocks sync', async () => {
  await withTempAppDb(async ({ db, invoke }) => {
    const todayStr = toLocalDateStr(new Date())
    const dMinus10 = addDaysToDateStr(todayStr, -10)
    const dMinus3 = addDaysToDateStr(todayStr, -3)
    const dMinus2 = addDaysToDateStr(todayStr, -2)
    const dMinus1 = addDaysToDateStr(todayStr, -1)
    const semEnd = addDaysToDateStr(todayStr, 30)

    const { id: semId } = await invoke('semester:setup', {
      semesterName: 'Mid-Sem Tracking',
      startDate: dMinus10,
      endDate: semEnd,
      requirement: 75,
      workingDays: ALL_DAYS,
    })

    // Simulate mid-semester setup: tracking starts at dMinus3 and backfill is deferred
    db.prepare(
      `UPDATE semesters
       SET tracking_start_date = ?, auto_backfill_pending = 1
       WHERE id = ?`
    ).run(dMinus3, semId)

    const sub = await invoke('subjects:create', {
      name: 'Operating Systems',
      has_lecture: true,
      has_practical: false,
      has_tutorial: false,
    })

    // Create slots on dMinus8's day (before tracking_start_date) and dMinus2, dMinus1 (at/after tracking_start_date)
    const dMinus8 = addDaysToDateStr(todayStr, -8)
    const createdDows = new Set()
    for (const d of [dMinus8, dMinus2, dMinus1]) {
      const dow = getLocalDayOfWeek(d)
      if (createdDows.has(dow)) continue
      createdDows.add(dow)
      await invoke('timetable:create', {
        subject_id: sub.id,
        type: 'Lecture',
        day: dow,
        start_time: '08:00',
        end_time: '09:00',
      })
    }

    // While auto_backfill_pending = 1, runAutoAttendance returns 0 AND does NOT write last_opened
    const pendingRes = runAutoAttendance()
    assert.equal(pendingRes.markedCount, 0)
    const metaWhilePending = db
      .prepare(`SELECT value FROM app_meta WHERE key = ?`)
      .get(`last_opened_${semId}`)
    assert.equal(metaWhilePending, undefined)

    // While DB maintenance lock is held, both runAutoAttendance and attendance:sync return 0
    db.prepare(`UPDATE semesters SET auto_backfill_pending = 0 WHERE id = ?`).run(semId)
    await runWithDbMaintenanceLock(async () => {
      assert.deepEqual(runAutoAttendance(), { markedCount: 0 })
      assert.deepEqual(await invoke('attendance:sync'), { markedCount: 0 })
      assert.equal(
        db.prepare(`SELECT COUNT(*) as cnt FROM attendance WHERE semester_id = ?`).get(semId).cnt,
        0
      )
    })

    // Activate: now runAutoAttendance runs, starting from tracking_start_date (dMinus3), NOT dMinus10
    const activeRes = runAutoAttendance()
    assert.ok(activeRes.markedCount >= 2)

    const markedDates = db
      .prepare(`SELECT DISTINCT date FROM attendance WHERE semester_id = ? ORDER BY date ASC`)
      .all(semId)
      .map((r) => r.date)

    assert.ok(markedDates.every((d) => d >= dMinus3), `Expected all dates >= ${dMinus3}, got ${markedDates}`)
    assert.ok(!markedDates.includes(dMinus8), 'Dates prior to tracking_start_date must not be backfilled')

    // Explicit runAutoAttendanceForRange also respects tracking_start_date and does not overwrite last_opened backwards
    const metaBeforeRange = db
      .prepare(`SELECT value FROM app_meta WHERE key = ?`)
      .get(`last_opened_${semId}`).value
    const rangeRes = runAutoAttendanceForRange(semId, dMinus10, dMinus8)
    assert.equal(rangeRes.markedCount, 0)
    const metaAfterRange = db
      .prepare(`SELECT value FROM app_meta WHERE key = ?`)
      .get(`last_opened_${semId}`).value
    assert.equal(metaAfterRange, metaBeforeRange)
  })
})

test('timetable:getEffectiveForDate honors next_day versions on Today vs Tomorrow', async () => {
  await withTempAppDb(async ({ db, invoke }) => {
    const todayStr = toLocalDateStr(new Date())
    const tomorrowStr = addDaysToDateStr(todayStr, 1)
    const todayDow = getLocalDayOfWeek(todayStr)
    const tomorrowDow = getLocalDayOfWeek(tomorrowStr)
    const semStart = addDaysToDateStr(todayStr, -14)
    const semEnd = addDaysToDateStr(todayStr, 30)

    await invoke('semester:setup', {
      semesterName: 'Effective Date Sem',
      startDate: semStart,
      endDate: semEnd,
      requirement: 75,
      workingDays: ALL_DAYS,
    })

    const sub = await invoke('subjects:create', {
      name: 'Algorithms',
      has_lecture: true,
      has_practical: true,
      has_tutorial: false,
    })

    const slotToday = await invoke('timetable:create', {
      subject_id: sub.id,
      type: 'Lecture',
      day: todayDow,
      start_time: '09:00',
      end_time: '10:00',
    })
    const slotTomorrow = await invoke('timetable:create', {
      subject_id: sub.id,
      type: 'Lecture',
      day: tomorrowDow,
      start_time: '11:00',
      end_time: '12:00',
    })

    // Give both slots historical attendance so updates create next_day versions
    const pastToday = addDaysToDateStr(todayStr, -7)
    const pastTomorrow = addDaysToDateStr(tomorrowStr, -7)
    await invoke('attendance:updateStatus', slotToday.id, pastToday, 'present')
    await invoke('attendance:updateStatus', slotTomorrow.id, pastTomorrow, 'present')

    // Edit slotToday with next_day -> v1 still effective today, v2 effective starting tomorrow
    const editToday = updateSlotVersioned(
      db,
      slotToday.id,
      { type: 'Practical', start_time: '14:00', end_time: '16:00' },
      'next_day',
      todayStr
    )
    assert.equal(editToday.versioned, true)

    // Edit slotTomorrow with next_day -> v1 still effective today, v2 effective starting tomorrow
    const editTmrw = updateSlotVersioned(
      db,
      slotTomorrow.id,
      { type: 'Practical', start_time: '15:00', end_time: '17:00' },
      'next_day',
      todayStr
    )
    assert.equal(editTmrw.versioned, true)

    const effectiveToday = await invoke('timetable:getEffectiveForDate', todayStr)
    assert.equal(effectiveToday.length, 1)
    assert.equal(effectiveToday[0].id, slotToday.id)
    assert.equal(effectiveToday[0].type, 'Lecture')
    assert.equal(effectiveToday[0].start_time, '09:00')

    const effectiveTomorrow = await invoke('timetable:getEffectiveForDate', tomorrowStr)
    assert.equal(effectiveTomorrow.length, 1)
    assert.equal(effectiveTomorrow[0].id, editTmrw.id)
    assert.equal(effectiveTomorrow[0].type, 'Practical')
    assert.equal(effectiveTomorrow[0].start_time, '15:00')
  })
})

test('paused backfill ignores holiday rebackfill, and semester:activateTracking handles from_today vs backfill cleanly', async () => {
  await withTempAppDb(async ({ db, invoke }) => {
    const todayStr = toLocalDateStr(new Date())
    const past1 = addDaysToDateStr(todayStr, -4)
    const past2 = addDaysToDateStr(todayStr, -3)
    const startStr = addDaysToDateStr(todayStr, -7)
    const endStr = addDaysToDateStr(todayStr, 30)

    const setupRes = await invoke('semester:setup', {
      semesterName: 'Paused Backfill Sem',
      startDate: startStr,
      endDate: endStr,
      requirement: 75,
      workingDays: ALL_DAYS,
      deferHistoricalBackfill: true,
    })

    const sub = await invoke('subjects:create', {
      name: 'Networks',
      has_lecture: true,
      has_practical: false,
      has_tutorial: false,
    })
    await invoke('timetable:create', {
      subject_id: sub.id,
      type: 'Lecture',
      day: getLocalDayOfWeek(past1),
      start_time: '09:00',
      end_time: '10:00',
    })

    const hol = await invoke('holidays:create', {
      startDate: past1,
      endDate: past1,
      name: 'Test Holiday',
      type: 'full_day',
    })

    // Deleting holiday with rebackfillDates=true while auto_backfill_pending=1 MUST NOT mark anything
    const delHol = await invoke('holidays:delete', hol.id, { rebackfillDates: true })
    assert.equal(delHol.rebackfilledCount ?? 0, 0)
    assert.equal(
      db.prepare(`SELECT COUNT(*) as cnt FROM attendance WHERE semester_id = ?`).get(setupRes.id).cnt,
      0
    )

    // Activate tracking with runBackfill=false -> sets tracking_start_date=todayStr, no past backfill
    await invoke('semester:activateTracking', setupRes.id, false)
    const semAfterToday = db
      .prepare(`SELECT auto_backfill_pending, tracking_start_date FROM semesters WHERE id = ?`)
      .get(setupRes.id)
    assert.equal(semAfterToday.auto_backfill_pending, 0)
    assert.equal(semAfterToday.tracking_start_date, todayStr)

    runAutoAttendance()
    assert.equal(
      db
        .prepare(`SELECT COUNT(*) as cnt FROM attendance WHERE semester_id = ? AND date < ?`)
        .get(setupRes.id, todayStr).cnt,
      0
    )

    // Second semester: test runBackfill=true clears pending and allows backfilling past dates (preserving manual absent)
    const setup2 = await invoke('semester:setup', {
      semesterName: 'Backfill Run Sem',
      startDate: startStr,
      endDate: endStr,
      requirement: 75,
      workingDays: ALL_DAYS,
      deferHistoricalBackfill: true,
    })
    const sub2 = await invoke('subjects:create', {
      name: 'Compilers',
      has_lecture: true,
      has_practical: false,
      has_tutorial: false,
    })
    const slot2 = await invoke('timetable:create', {
      subject_id: sub2.id,
      type: 'Lecture',
      day: getLocalDayOfWeek(past2),
      start_time: '08:00',
      end_time: '09:00',
    })
    await invoke('attendance:updateStatus', slot2.id, past2, 'absent')
    await invoke('semester:activateTracking', setup2.id, true)

    const { markedCount } = runAutoAttendance()
    assert.ok(markedCount >= 0)
    // Manual absent on past2 stays absent
    const rowPast2 = db
      .prepare(`SELECT status, auto_marked FROM attendance WHERE slot_id = ? AND date = ?`)
      .get(slot2.id, past2)
    assert.equal(rowPast2.status, 'absent')
    assert.equal(rowPast2.auto_marked, 0)
  })
})

await runSuite('Electron Holiday & Mid-Semester Suite')
