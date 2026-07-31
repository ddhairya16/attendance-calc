import { ipcMain } from 'electron'
import { getDb } from '../db/database'
import type { TimetableSlot, CreateSlotPayload, DayOfWeek } from '../../shared/types'

export function registerTimetableHandlers(): void {
  const db = () => getDb()

  // Get all slots for active semester (with subject name)
  ipcMain.handle('timetable:getAll', () => {
    const semester = db()
      .prepare(`SELECT id FROM semesters WHERE is_active = 1 ORDER BY id DESC LIMIT 1`)
      .get() as { id: number } | undefined

    if (!semester) return []

    return db()
      .prepare(
        `SELECT ts.*, s.name as subject_name
         FROM timetable_slots ts
         JOIN subjects s ON s.id = ts.subject_id
         WHERE s.semester_id = ?
         ORDER BY ts.day, ts.start_time`
      )
      .all(semester.id) as TimetableSlot[]
  })

  // Get slots for a specific day
  ipcMain.handle('timetable:getByDay', (_e, day: DayOfWeek) => {
    const semester = db()
      .prepare(`SELECT id FROM semesters WHERE is_active = 1 ORDER BY id DESC LIMIT 1`)
      .get() as { id: number } | undefined

    if (!semester) return []

    return db()
      .prepare(
        `SELECT ts.*, s.name as subject_name
         FROM timetable_slots ts
         JOIN subjects s ON s.id = ts.subject_id
         WHERE s.semester_id = ? AND ts.day = ?
         ORDER BY ts.start_time`
      )
      .all(semester.id, day) as TimetableSlot[]
  })

  // Create slot
  ipcMain.handle('timetable:create', (_e, payload: CreateSlotPayload) => {
    const result = db()
      .prepare(
        `INSERT INTO timetable_slots (subject_id, type, day, start_time, end_time)
         VALUES (?, ?, ?, ?, ?)`
      )
      .run(payload.subject_id, payload.type, payload.day, payload.start_time, payload.end_time)

    return { id: result.lastInsertRowid }
  })

  // Update slot
  ipcMain.handle('timetable:update', (_e, id: number, payload: Partial<CreateSlotPayload>) => {
    const current = db()
      .prepare(`SELECT * FROM timetable_slots WHERE id = ?`)
      .get(id) as TimetableSlot | undefined

    if (!current) throw new Error('Slot not found')

    db()
      .prepare(
        `UPDATE timetable_slots
         SET subject_id = ?, type = ?, day = ?, start_time = ?, end_time = ?
         WHERE id = ?`
      )
      .run(
        payload.subject_id ?? current.subject_id,
        payload.type ?? current.type,
        payload.day ?? current.day,
        payload.start_time ?? current.start_time,
        payload.end_time ?? current.end_time,
        id
      )

    return { ok: true }
  })

  // Delete slot
  ipcMain.handle('timetable:delete', (_e, id: number) => {
    db().prepare(`DELETE FROM timetable_slots WHERE id = ?`).run(id)
    return { ok: true }
  })

  // Duplicate slot (copy to same day with same times)
  ipcMain.handle('timetable:duplicate', (_e, id: number) => {
    const slot = db()
      .prepare(`SELECT * FROM timetable_slots WHERE id = ?`)
      .get(id) as TimetableSlot | undefined

    if (!slot) throw new Error('Slot not found')

    const result = db()
      .prepare(
        `INSERT INTO timetable_slots (subject_id, type, day, start_time, end_time)
         VALUES (?, ?, ?, ?, ?)`
      )
      .run(slot.subject_id, slot.type, slot.day, slot.start_time, slot.end_time)

    return { id: result.lastInsertRowid }
  })

  // Copy all slots from one day to another
  ipcMain.handle('timetable:copyDay', (_e, fromDay: DayOfWeek, toDay: DayOfWeek) => {
    const semester = db()
      .prepare(`SELECT id FROM semesters WHERE is_active = 1 ORDER BY id DESC LIMIT 1`)
      .get() as { id: number } | undefined

    if (!semester) throw new Error('No active semester')

    const slots = db()
      .prepare(
        `SELECT ts.*
         FROM timetable_slots ts
         JOIN subjects s ON s.id = ts.subject_id
         WHERE s.semester_id = ? AND ts.day = ?`
      )
      .all(semester.id, fromDay) as TimetableSlot[]

    const insert = db().prepare(
      `INSERT INTO timetable_slots (subject_id, type, day, start_time, end_time)
       VALUES (?, ?, ?, ?, ?)`
    )

    const insertMany = db().transaction((rows: TimetableSlot[]) => {
      for (const s of rows) {
        insert.run(s.subject_id, s.type, toDay, s.start_time, s.end_time)
      }
    })

    insertMany(slots)

    return { copied: slots.length }
  })
}
