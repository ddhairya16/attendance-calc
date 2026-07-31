import { ipcMain } from 'electron'
import { getDb } from '../db/database'
import type { Holiday } from '../../shared/types'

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

  // Add holiday
  ipcMain.handle(
    'holidays:create',
    (
      _e,
      payload: {
        startDate: string
        endDate: string
        name: string
        type: Holiday['type']
      }
    ) => {
      const semester = db()
        .prepare(`SELECT id FROM semesters WHERE is_active = 1 ORDER BY id DESC LIMIT 1`)
        .get() as { id: number } | undefined

      if (!semester) throw new Error('No active semester')

      const result = db()
        .prepare(
          `INSERT INTO holidays (semester_id, start_date, end_date, name, type)
           VALUES (?, ?, ?, ?, ?)`
        )
        .run(semester.id, payload.startDate, payload.endDate, payload.name, payload.type)

      return { id: result.lastInsertRowid }
    }
  )

  // Update holiday
  ipcMain.handle(
    'holidays:update',
    (
      _e,
      id: number,
      payload: {
        startDate: string
        endDate: string
        name: string
        type: Holiday['type']
      }
    ) => {
      db()
        .prepare(
          `UPDATE holidays
           SET start_date = ?, end_date = ?, name = ?, type = ?
           WHERE id = ?`
        )
        .run(payload.startDate, payload.endDate, payload.name, payload.type, id)

      return { ok: true }
    }
  )

  // Delete holiday
  ipcMain.handle('holidays:delete', (_e, id: number) => {
    db().prepare(`DELETE FROM holidays WHERE id = ?`).run(id)
    return { ok: true }
  })

  // Check if a date is a holiday
  ipcMain.handle('holidays:isHoliday', (_e, date: string) => {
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
