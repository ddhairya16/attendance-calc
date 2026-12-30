import { ipcMain } from 'electron'
import { getDb } from '../db/database'
import type { ComponentType, CreateSlotPayload, DayOfWeek, TimetableSlot } from '../../shared/types'

const VALID_DAYS = new Set<DayOfWeek>(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'])
const VALID_TYPES = new Set<ComponentType>(['Lecture', 'Practical', 'Tutorial'])
const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/

function validateSlotFields(fields: {
  type: ComponentType
  day: DayOfWeek
  start_time: string
  end_time: string
}) {
  if (!VALID_TYPES.has(fields.type)) {
    throw new Error('Invalid slot component type')
  }
  if (!VALID_DAYS.has(fields.day)) {
    throw new Error('Invalid day of week')
  }
  if (
    typeof fields.start_time !== 'string' ||
    typeof fields.end_time !== 'string' ||
    !TIME_RE.test(fields.start_time) ||
    !TIME_RE.test(fields.end_time)
  ) {
    throw new Error('Start and end times must be in valid HH:MM (24-hour) format')
  }
  if (fields.end_time <= fields.start_time) {
    throw new Error('End time must be after start time')
  }
}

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
    if (!VALID_DAYS.has(day)) {
      throw new Error('Invalid day of week')
    }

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
    if (!Number.isInteger(payload?.subject_id) || payload.subject_id <= 0) {
      throw new Error('Invalid subject_id')
    }
    validateSlotFields(payload)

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

    const subjectId = payload.subject_id ?? current.subject_id
    if (!Number.isInteger(subjectId) || subjectId <= 0) {
      throw new Error('Invalid subject_id')
    }

    const merged = {
      type: payload.type ?? current.type,
      day: payload.day ?? current.day,
      start_time: payload.start_time ?? current.start_time,
      end_time: payload.end_time ?? current.end_time,
    }
    validateSlotFields(merged)

    db()
      .prepare(
        `UPDATE timetable_slots
         SET subject_id = ?, type = ?, day = ?, start_time = ?, end_time = ?
         WHERE id = ?`
      )
      .run(subjectId, merged.type, merged.day, merged.start_time, merged.end_time, id)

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
    if (!VALID_DAYS.has(fromDay) || !VALID_DAYS.has(toDay)) {
      throw new Error('Invalid day of week')
    }
    if (fromDay === toDay) {
      throw new Error('Source and destination days must be different')
    }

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
