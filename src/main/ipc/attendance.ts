import { ipcMain } from 'electron'
import { getDb } from '../db/database'
import { runAutoAttendance } from '../services/attendanceEngine'
import { calculateAttendanceStats } from '../../shared/attendanceMath'
import { getLocalDayOfWeek, isValidDateStr } from '../../shared/dateUtils'
import type {
  AttendanceRecord,
  AttendanceStatus,
  ComponentBreakdown,
  ComponentType,
  DayAttendanceSlot,
  OverallStats,
  Subject,
  SubjectStats,
} from '../../shared/types'

const VALID_STATUSES = new Set<AttendanceStatus>(['present', 'absent', 'cancelled', 'holiday'])
const COMPONENT_TYPES: readonly ComponentType[] = ['Lecture', 'Practical', 'Tutorial']

export function registerAttendanceHandlers(): void {
  const db = () => getDb()

  // Get all attendance slots for a date, including scheduled slots that have no record yet
  ipcMain.handle('attendance:getByDate', (_e, dateStr: string) => {
    if (!isValidDateStr(dateStr)) {
      throw new Error(`Invalid date format: "${dateStr}"`)
    }

    const dayOfWeek = getLocalDayOfWeek(dateStr)

    const semester = db()
      .prepare(`SELECT id FROM semesters WHERE is_active = 1 ORDER BY id DESC LIMIT 1`)
      .get() as { id: number } | undefined
    if (!semester) return []

    return db()
      .prepare(
        `SELECT
            ts.id as slot_id, ts.type as slot_type, ts.day as slot_day,
            ts.start_time, ts.end_time, s.name as subject_name,
            a.id, a.date, a.status, a.auto_marked
         FROM timetable_slots ts
         JOIN subjects s ON s.id = ts.subject_id
         LEFT JOIN attendance a ON a.slot_id = ts.id AND a.date = ?
         WHERE s.semester_id = ? AND ts.day = ?
         ORDER BY ts.start_time`
      )
      .all(dateStr, semester.id, dayOfWeek) as DayAttendanceSlot[]
  })

  // Get attendance for a date range (active semester only)
  ipcMain.handle('attendance:getByRange', (_e, startDate: string, endDate: string) => {
    if (!isValidDateStr(startDate) || !isValidDateStr(endDate)) {
      throw new Error('Invalid date range')
    }

    const semester = db()
      .prepare(`SELECT id FROM semesters WHERE is_active = 1 ORDER BY id DESC LIMIT 1`)
      .get() as { id: number } | undefined
    if (!semester) return []

    return db()
      .prepare(
        `SELECT a.*, ts.type as slot_type, ts.day as slot_day,
                ts.start_time, ts.end_time, s.name as subject_name
         FROM attendance a
         JOIN timetable_slots ts ON ts.id = a.slot_id
         JOIN subjects s ON s.id = ts.subject_id
         WHERE s.semester_id = ?
           AND a.date BETWEEN ? AND ?
         ORDER BY a.date DESC, ts.start_time`
      )
      .all(semester.id, startDate, endDate) as AttendanceRecord[]
  })

  // Update a single attendance record status
  ipcMain.handle(
    'attendance:updateStatus',
    (_e, slotId: number, date: string, status: AttendanceStatus) => {
      if (!Number.isInteger(slotId) || slotId <= 0) {
        throw new Error('Invalid slotId')
      }
      if (!isValidDateStr(date)) {
        throw new Error(`Invalid date format: "${date}"`)
      }
      if (!VALID_STATUSES.has(status)) {
        throw new Error(`Invalid attendance status: "${status}"`)
      }

      db()
        .prepare(
          `INSERT INTO attendance (slot_id, date, status, auto_marked)
           VALUES (?, ?, ?, 0)
           ON CONFLICT(slot_id, date) DO UPDATE SET status = excluded.status, auto_marked = 0`
        )
        .run(slotId, date, status)

      return { ok: true }
    }
  )

  // Delete a single attendance record (useful for Undo of new records)
  ipcMain.handle('attendance:deleteRecord', (_e, slotId: number, date: string) => {
    if (!Number.isInteger(slotId) || slotId <= 0) {
      throw new Error('Invalid slotId')
    }
    if (!isValidDateStr(date)) {
      throw new Error(`Invalid date format: "${date}"`)
    }

    db()
      .prepare(`DELETE FROM attendance WHERE slot_id = ? AND date = ?`)
      .run(slotId, date)
    return { ok: true }
  })

  // Mark all slots for a day as a given status
  ipcMain.handle('attendance:markDay', (_e, date: string, status: AttendanceStatus) => {
    if (!isValidDateStr(date)) {
      throw new Error(`Invalid date format: "${date}"`)
    }
    if (!VALID_STATUSES.has(status)) {
      throw new Error(`Invalid attendance status: "${status}"`)
    }

    const semester = db()
      .prepare(`SELECT id FROM semesters WHERE is_active = 1 ORDER BY id DESC LIMIT 1`)
      .get() as { id: number } | undefined

    if (!semester) return { ok: false, count: 0 }

    const dayOfWeek = getLocalDayOfWeek(date)

    const slots = db()
      .prepare(
        `SELECT ts.id
         FROM timetable_slots ts
         JOIN subjects s ON s.id = ts.subject_id
         WHERE s.semester_id = ? AND ts.day = ?`
      )
      .all(semester.id, dayOfWeek) as { id: number }[]

    const upsert = db().prepare(
      `INSERT INTO attendance (slot_id, date, status, auto_marked)
       VALUES (?, ?, ?, 0)
       ON CONFLICT(slot_id, date) DO UPDATE SET status = excluded.status, auto_marked = 0`
    )

    const markAll = db().transaction(() => {
      for (const slot of slots) {
        upsert.run(slot.id, date, status)
      }
    })

    markAll()

    return { ok: true, count: slots.length }
  })

  // Get subject-level stats (with component breakdown) for active semester
  ipcMain.handle('attendance:getSubjectStats', () => {
    const semester = db()
      .prepare(`SELECT * FROM semesters WHERE is_active = 1 ORDER BY id DESC LIMIT 1`)
      .get() as { id: number; requirement: number } | undefined

    if (!semester) return []

    const subjects = db()
      .prepare(`SELECT * FROM subjects WHERE semester_id = ? ORDER BY name`)
      .all(semester.id) as Subject[]

    const subjectSummaryStmt = db().prepare(
      `SELECT
         SUM(CASE WHEN a.status = 'present'   THEN 1 ELSE 0 END) as present,
         SUM(CASE WHEN a.status = 'absent'    THEN 1 ELSE 0 END) as absent,
         SUM(CASE WHEN a.status = 'cancelled' THEN 1 ELSE 0 END) as cancelled
       FROM attendance a
       JOIN timetable_slots ts ON ts.id = a.slot_id
       WHERE ts.subject_id = ?
         AND a.status != 'holiday'`
    )

    const componentSummaryStmt = db().prepare(
      `SELECT
         ts.type,
         SUM(CASE WHEN a.status = 'present'   THEN 1 ELSE 0 END) as present,
         SUM(CASE WHEN a.status = 'absent'    THEN 1 ELSE 0 END) as absent,
         SUM(CASE WHEN a.status = 'cancelled' THEN 1 ELSE 0 END) as cancelled
       FROM attendance a
       JOIN timetable_slots ts ON ts.id = a.slot_id
       WHERE ts.subject_id = ?
         AND a.status != 'holiday'
       GROUP BY ts.type`
    )

    return subjects.map((subject): SubjectStats => {
      const raw = subjectSummaryStmt.get(subject.id) as
        | { present: number | null; absent: number | null; cancelled: number | null }
        | undefined

      const stats = calculateAttendanceStats(
        raw?.present ?? 0,
        raw?.absent ?? 0,
        raw?.cancelled ?? 0,
        semester.requirement
      )

      const compRows = componentSummaryStmt.all(subject.id) as {
        type: ComponentType
        present: number | null
        absent: number | null
        cancelled: number | null
      }[]
      const compMap = new Map(compRows.map((r) => [r.type, r]))

      const componentStats: ComponentBreakdown[] = []
      for (const compType of COMPONENT_TYPES) {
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
          semester.requirement
        )
        componentStats.push({
          type: compType,
          total: cs.total,
          present: cs.present,
          absent: cs.absent,
          cancelled: cs.cancelled,
          percentage: cs.percentage,
        })
      }

      return {
        subject,
        total: stats.total,
        present: stats.present,
        absent: stats.absent,
        cancelled: stats.cancelled,
        percentage: stats.percentage,
        safeBunks: stats.safeBunks,
        lecturesNeeded: stats.lecturesNeeded,
        maxMissable: stats.safeBunks,
        status: stats.status,
        componentStats,
      }
    })
  })

  // Get overall stats for active semester
  ipcMain.handle('attendance:getOverallStats', (): OverallStats | null => {
    const semester = db()
      .prepare(`SELECT * FROM semesters WHERE is_active = 1 ORDER BY id DESC LIMIT 1`)
      .get() as { id: number; requirement: number } | undefined

    if (!semester) return null

    const raw = db()
      .prepare(
        `SELECT
           SUM(CASE WHEN a.status = 'present'   THEN 1 ELSE 0 END) as present,
           SUM(CASE WHEN a.status = 'absent'    THEN 1 ELSE 0 END) as absent,
           SUM(CASE WHEN a.status = 'cancelled' THEN 1 ELSE 0 END) as cancelled
         FROM attendance a
         JOIN timetable_slots ts ON ts.id = a.slot_id
         JOIN subjects s ON s.id = ts.subject_id
         WHERE s.semester_id = ?
           AND a.status != 'holiday'`
      )
      .get(semester.id) as
      | { present: number | null; absent: number | null; cancelled: number | null }
      | undefined

    const stats = calculateAttendanceStats(
      raw?.present ?? 0,
      raw?.absent ?? 0,
      raw?.cancelled ?? 0,
      semester.requirement
    )

    return {
      totalLectures: stats.total,
      attended: stats.present,
      missed: stats.absent,
      percentage: stats.percentage,
      safeBunks: stats.safeBunks,
      lecturesNeeded: stats.lecturesNeeded,
      requirement: semester.requirement,
    }
  })

  // Get calendar data — per-day summary for a month (active semester, excluding holiday rows)
  ipcMain.handle('attendance:getCalendarMonth', (_e, year: number, month: number) => {
    if (
      !Number.isInteger(year) ||
      year < 1000 ||
      year > 9999 ||
      !Number.isInteger(month) ||
      month < 1 ||
      month > 12
    ) {
      throw new Error('Invalid year or month')
    }

    const semester = db()
      .prepare(`SELECT id FROM semesters WHERE is_active = 1 ORDER BY id DESC LIMIT 1`)
      .get() as { id: number } | undefined
    if (!semester) return []

    const daysInMonth = new Date(year, month, 0).getDate()
    const mm = String(month).padStart(2, '0')
    const startDate = `${year}-${mm}-01`
    const endDate = `${year}-${mm}-${String(daysInMonth).padStart(2, '0')}`

    return db()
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
         GROUP BY a.date`
      )
      .all(semester.id, startDate, endDate)
  })

  // History: paginated attendance records
  ipcMain.handle('attendance:getHistory', (_e, limit = 100, offset = 0) => {
    if (!Number.isInteger(limit) || limit <= 0) {
      throw new Error('Invalid limit: must be a positive integer')
    }
    if (!Number.isInteger(offset) || offset < 0) {
      throw new Error('Invalid offset: must be a non-negative integer')
    }
    const safeLimit = Math.min(limit, 1000)

    const semester = db()
      .prepare(`SELECT id FROM semesters WHERE is_active = 1 ORDER BY id DESC LIMIT 1`)
      .get() as { id: number } | undefined

    if (!semester) return []

    return db()
      .prepare(
        `SELECT a.*, ts.type as slot_type, ts.day as slot_day,
                ts.start_time, ts.end_time, s.name as subject_name
         FROM attendance a
         JOIN timetable_slots ts ON ts.id = a.slot_id
         JOIN subjects s ON s.id = ts.subject_id
         WHERE s.semester_id = ?
         ORDER BY a.date DESC, ts.start_time
         LIMIT ? OFFSET ?`
      )
      .all(semester.id, safeLimit, offset) as AttendanceRecord[]
  })

  // Trigger auto-attendance sync manually (e.g. after timetable setup or refresh)
  ipcMain.handle('attendance:sync', () => {
    return runAutoAttendance()
  })
}
