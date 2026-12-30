import { ipcMain } from 'electron'
import { getDb } from '../db/database'
import { isValidDateStr } from '../../shared/dateUtils'
import type { Holiday } from '../../shared/types'

const VALID_HOLIDAY_TYPES = new Set<Holiday['type']>(['full_day', 'range', 'vacation'])

interface HolidayPayload {
  startDate: string
  endDate: string
  name: string
  type: Holiday['type']
}

function validateHolidayPayload(payload: HolidayPayload): HolidayPayload {
  const name = typeof payload?.name === 'string' ? payload.name.trim() : ''
  if (!name) {
    throw new Error('Holiday name is required')
  }
  if (!isValidDateStr(payload?.startDate) || !isValidDateStr(payload?.endDate)) {
    throw new Error('Invalid holiday date(s)')
  }
  if (payload.endDate < payload.startDate) {
    throw new Error('Holiday end date must be on or after start date')
  }
  if (!VALID_HOLIDAY_TYPES.has(payload?.type)) {
    throw new Error('Invalid holiday type')
  }
  return {
    name,
    startDate: payload.startDate,
    endDate: payload.endDate,
    type: payload.type,
  }
}

export function registerHolidayHandlers(): void {
  const db = () => getDb()

  // Get all holidays for active semester
  ipcMain.handle('holidays:getAll', () => {
    const semester = db()
      .prepare(`SELECT id FROM semesters WHERE is_active = 1 ORDER BY id DESC LIMIT 1`)
      .get() as { id: number } | undefined

    if (!semester) return []

    return db()
      .prepare(`SELECT * FROM holidays WHERE semester_id = ? ORDER BY start_date`)
      .all(semester.id) as Holiday[]
  })

  // Add holiday and remove phantom auto-marked attendance records in the holiday range
  ipcMain.handle('holidays:create', (_e, payload: HolidayPayload) => {
    const valid = validateHolidayPayload(payload)

    const semester = db()
      .prepare(`SELECT id FROM semesters WHERE is_active = 1 ORDER BY id DESC LIMIT 1`)
      .get() as { id: number } | undefined

    if (!semester) throw new Error('No active semester')

    const insertAndCleanup = db().transaction(() => {
      const result = db()
        .prepare(
          `INSERT INTO holidays (semester_id, start_date, end_date, name, type)
           VALUES (?, ?, ?, ?, ?)`
        )
        .run(semester.id, valid.startDate, valid.endDate, valid.name, valid.type)

      db()
        .prepare(
          `DELETE FROM attendance
           WHERE auto_marked = 1
             AND date BETWEEN ? AND ?
             AND slot_id IN (
               SELECT ts.id
               FROM timetable_slots ts
               JOIN subjects s ON s.id = ts.subject_id
               WHERE s.semester_id = ?
             )`
        )
        .run(valid.startDate, valid.endDate, semester.id)

      return result.lastInsertRowid
    })

    const id = insertAndCleanup()
    return { id }
  })

  // Update holiday and remove phantom auto-marked attendance records in the holiday range
  ipcMain.handle('holidays:update', (_e, id: number, payload: HolidayPayload) => {
    const valid = validateHolidayPayload(payload)

    const existing = db()
      .prepare(`SELECT semester_id FROM holidays WHERE id = ?`)
      .get(id) as { semester_id: number } | undefined

    if (!existing) throw new Error('Holiday not found')

    const updateAndCleanup = db().transaction(() => {
      db()
        .prepare(
          `UPDATE holidays
           SET start_date = ?, end_date = ?, name = ?, type = ?
           WHERE id = ?`
        )
        .run(valid.startDate, valid.endDate, valid.name, valid.type, id)

      db()
        .prepare(
          `DELETE FROM attendance
           WHERE auto_marked = 1
             AND date BETWEEN ? AND ?
             AND slot_id IN (
               SELECT ts.id
               FROM timetable_slots ts
               JOIN subjects s ON s.id = ts.subject_id
               WHERE s.semester_id = ?
             )`
        )
        .run(valid.startDate, valid.endDate, existing.semester_id)
    })

    updateAndCleanup()

    return { ok: true }
  })

  // Delete holiday
  ipcMain.handle('holidays:delete', (_e, id: number) => {
    db().prepare(`DELETE FROM holidays WHERE id = ?`).run(id)
    return { ok: true }
  })

  // Check if a date is a holiday
  ipcMain.handle('holidays:isHoliday', (_e, date: string) => {
    if (!isValidDateStr(date)) return false

    const semester = db()
      .prepare(`SELECT id FROM semesters WHERE is_active = 1 ORDER BY id DESC LIMIT 1`)
      .get() as { id: number } | undefined

    if (!semester) return false

    const row = db()
      .prepare(
        `SELECT id FROM holidays
         WHERE semester_id = ?
           AND start_date <= ?
           AND end_date   >= ?
         LIMIT 1`
      )
      .get(semester.id, date, date)

    return !!row
  })
}
