import { ipcMain } from 'electron'
import { getDb } from '../db/database'
import type { AttendanceRecord, AttendanceStatus, SubjectStats } from '../../shared/types'

export function registerAttendanceHandlers(): void {
  const db = () => getDb()

  // Get all attendance records for a date, including scheduled slots that have no record yet
  ipcMain.handle('attendance:getByDate', (_e, dateStr: string) => {
    const d = new Date(dateStr)
    const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
    const dayOfWeek = days[d.getDay()]

    const semester = db().prepare(`SELECT id FROM semesters WHERE is_active = 1`).get() as { id: number } | undefined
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
      .all(dateStr, semester.id, dayOfWeek) as any[]
  })

  // Get attendance for a date range
  ipcMain.handle('attendance:getByRange', (_e, startDate: string, endDate: string) => {
    return db()
      .prepare(
        `SELECT a.*, ts.type as slot_type, ts.day as slot_day,
                ts.start_time, ts.end_time, s.name as subject_name
         FROM attendance a
         JOIN timetable_slots ts ON ts.id = a.slot_id
         JOIN subjects s ON s.id = ts.subject_id
         WHERE a.date BETWEEN ? AND ?
         ORDER BY a.date DESC, ts.start_time`
      )
      .all(startDate, endDate) as AttendanceRecord[]
  })

  // Update a single attendance record status
  ipcMain.handle(
    'attendance:updateStatus',
    (_e, slotId: number, date: string, status: AttendanceStatus) => {
      // Upsert — create if doesn't exist, update if it does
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
  ipcMain.handle(
    'attendance:deleteRecord',
    (_e, slotId: number, date: string) => {
      db()
        .prepare(`DELETE FROM attendance WHERE slot_id = ? AND date = ?`)
        .run(slotId, date)
      return { ok: true }
    }
  )

  // Mark all slots for a day as a given status
  ipcMain.handle('attendance:markDay', (_e, date: string, status: AttendanceStatus) => {
    const semester = db()
      .prepare(`SELECT id FROM semesters WHERE is_active = 1 ORDER BY id DESC LIMIT 1`)
      .get() as { id: number } | undefined

    if (!semester) return { ok: false }

    // Get day of week for this date
    const d = new Date(date)
    const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
    const dayOfWeek = days[d.getDay()]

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

  // Get subject-level stats for active semester
  ipcMain.handle('attendance:getSubjectStats', () => {
    const semester = db()
      .prepare(`SELECT * FROM semesters WHERE is_active = 1 ORDER BY id DESC LIMIT 1`)
      .get() as { id: number; requirement: number } | undefined

    if (!semester) return []

    const subjects = db()
      .prepare(`SELECT * FROM subjects WHERE semester_id = ?`)
      .all(semester.id) as { id: number; name: string; has_lecture: number; has_practical: number; has_tutorial: number }[]

    const requirement = semester.requirement / 100

    return subjects.map((subject) => {
      const stats = db()
        .prepare(
          `SELECT
             COUNT(*) as total,
             SUM(CASE WHEN a.status = 'present' THEN 1 ELSE 0 END) as present,
             SUM(CASE WHEN a.status = 'absent'  THEN 1 ELSE 0 END) as absent,
             SUM(CASE WHEN a.status = 'cancelled' THEN 1 ELSE 0 END) as cancelled
           FROM attendance a
           JOIN timetable_slots ts ON ts.id = a.slot_id
           WHERE ts.subject_id = ?
             AND a.status != 'holiday'`
        )
        .get(subject.id) as {
        total: number
        present: number
        absent: number
        cancelled: number
      }

      const total = stats.total - (stats.cancelled ?? 0)
      const present = stats.present ?? 0
      const absent = stats.absent ?? 0

      const percentage = total > 0 ? (present / total) * 100 : 100

      // Safe bunks = how many more we can miss while staying above requirement
      // present / (total + x) >= requirement
      // present >= requirement * (total + x)
      // present - requirement * total >= requirement * x
      // x <= (present - requirement * total) / requirement
      const safeBunks = Math.max(
        0,
        Math.floor((present - requirement * total) / requirement)
      )

      // Lectures needed to reach requirement from current state:
      // (present + x) / (total + x) >= requirement
      // present + x >= requirement * total + requirement * x
      // x(1 - requirement) >= requirement * total - present
      // x >= (requirement * total - present) / (1 - requirement)
      const lecturesNeeded =
        percentage >= requirement * 100
          ? 0
          : Math.ceil((requirement * total - present) / (1 - requirement))

      const status: SubjectStats['status'] =
        percentage >= requirement * 100
          ? 'green'
          : percentage >= (requirement - 0.1) * 100
          ? 'yellow'
          : 'red'

      return {
        subject,
        total,
        present,
        absent,
        cancelled: stats.cancelled ?? 0,
        percentage,
        safeBunks,
        lecturesNeeded,
        maxMissable: safeBunks,
        status,
      } as SubjectStats
    })
  })

  // Get overall stats for active semester
  ipcMain.handle('attendance:getOverallStats', () => {
    const semester = db()
      .prepare(`SELECT * FROM semesters WHERE is_active = 1 ORDER BY id DESC LIMIT 1`)
      .get() as { id: number; requirement: number } | undefined

    if (!semester) return null

    const stats = db()
      .prepare(
        `SELECT
           COUNT(*) as total,
           SUM(CASE WHEN a.status = 'present'   THEN 1 ELSE 0 END) as present,
           SUM(CASE WHEN a.status = 'absent'    THEN 1 ELSE 0 END) as absent,
           SUM(CASE WHEN a.status = 'cancelled' THEN 1 ELSE 0 END) as cancelled
         FROM attendance a
         JOIN timetable_slots ts ON ts.id = a.slot_id
         JOIN subjects s ON s.id = ts.subject_id
         WHERE s.semester_id = ?
           AND a.status != 'holiday'`
      )
      .get(semester.id) as {
      total: number
      present: number
      absent: number
      cancelled: number
    }

    const total = (stats.total ?? 0) - (stats.cancelled ?? 0)
    const present = stats.present ?? 0
    const requirement = semester.requirement
    const req = requirement / 100

    const percentage = total > 0 ? (present / total) * 100 : 100
    const safeBunks = Math.max(0, Math.floor((present - req * total) / req))

    return {
      totalLectures: total,
      attended: present,
      missed: stats.absent ?? 0,
      percentage,
      safeBunks,
      requirement,
    }
  })

  // Get calendar data — per-day summary for a month
  ipcMain.handle('attendance:getCalendarMonth', (_e, year: number, month: number) => {
    const startDate = `${year}-${String(month).padStart(2, '0')}-01`
    const endDate = `${year}-${String(month).padStart(2, '0')}-31`

    const rows = db()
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
         WHERE a.date BETWEEN ? AND ?
         GROUP BY a.date`
      )
      .all(startDate, endDate)

    return rows
  })

  // History: paginated attendance records
  ipcMain.handle('attendance:getHistory', (_e, limit = 100, offset = 0) => {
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
      .all(semester.id, limit, offset) as AttendanceRecord[]
  })
}
