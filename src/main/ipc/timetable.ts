import { randomUUID } from 'crypto'
import { ipcMain } from 'electron'
import { getDb } from '../db/database'
import { getLocalDayOfWeek, isValidDateStr, toLocalDateStr } from '../../shared/dateUtils'
import {
  createSlot,
  deleteOrArchiveSlot,
  getActiveSlotsForSemester,
  getEffectiveSlotsForDate,
  updateSlotVersioned,
  VALID_DAYS,
  validatePositiveInt,
} from '../repositories/timetableRepo'
import type {
  CreateSlotPayload,
  DayOfWeek,
  TimetableApplyMode,
  TimetableSlot,
} from '../../shared/types'

export function registerTimetableHandlers(): void {
  const db = () => getDb()

  // Get all active slots for active semester (with subject name)
  ipcMain.handle('timetable:getAll', () => {
    const semester = db()
      .prepare(`SELECT id FROM semesters WHERE is_active = 1 AND is_archived = 0 ORDER BY id DESC LIMIT 1`)
      .get() as { id: number } | undefined

    if (!semester) return []

    return getActiveSlotsForSemester(db(), semester.id)
  })

  // Get active slots for a specific day
  ipcMain.handle('timetable:getByDay', (_e, day: DayOfWeek) => {
    if (!VALID_DAYS.has(day)) {
      throw new Error('Invalid day of week')
    }

    const semester = db()
      .prepare(`SELECT id FROM semesters WHERE is_active = 1 AND is_archived = 0 ORDER BY id DESC LIMIT 1`)
      .get() as { id: number } | undefined

    if (!semester) return []

    return db()
      .prepare(
        `SELECT ts.*, s.name as subject_name
         FROM timetable_slots ts
         JOIN subjects s ON s.id = ts.subject_id
         WHERE s.semester_id = ?
           AND s.is_archived = 0
           AND ts.is_archived = 0
           AND ts.day = ?
         ORDER BY ts.start_time, ts.id`
      )
      .all(semester.id, day) as TimetableSlot[]
  })

  // Get effective slots for a specific calendar date (respecting versioned effective_from/effective_to)
  ipcMain.handle('timetable:getEffectiveForDate', (_e, dateStr: string) => {
    if (!isValidDateStr(dateStr)) {
      throw new Error(`Invalid date format: "${dateStr}"`)
    }

    const semester = db()
      .prepare(`SELECT id FROM semesters WHERE is_active = 1 AND is_archived = 0 ORDER BY id DESC LIMIT 1`)
      .get() as { id: number } | undefined

    if (!semester) return []

    const dayOfWeek = getLocalDayOfWeek(dateStr)
    return getEffectiveSlotsForDate(db(), semester.id, dayOfWeek, dateStr)
  })

  // Create slot
  ipcMain.handle('timetable:create', (_e, payload: CreateSlotPayload) => {
    return createSlot(db(), payload)
  })

  // Update slot (versioned when attendance history exists)
  ipcMain.handle(
    'timetable:update',
    (
      _e,
      id: number,
      payload: Partial<CreateSlotPayload>,
      applyMode: TimetableApplyMode = 'next_day'
    ) => {
      return updateSlotVersioned(db(), id, payload, applyMode ?? 'next_day')
    }
  )

  // Delete or soft-archive slot
  ipcMain.handle(
    'timetable:delete',
    (_e, id: number, applyMode: TimetableApplyMode = 'next_day') => {
      return deleteOrArchiveSlot(db(), id, toLocalDateStr(new Date()), applyMode ?? 'next_day')
    }
  )

  // Duplicate slot (copy to same day with same times as a fresh slot)
  ipcMain.handle('timetable:duplicate', (_e, id: number) => {
    validatePositiveInt(id, 'slot id')

    const slot = db()
      .prepare(
        `SELECT ts.*, s.is_archived as subject_is_archived
         FROM timetable_slots ts
         JOIN subjects s ON s.id = ts.subject_id
         WHERE ts.id = ?`
      )
      .get(id) as (TimetableSlot & { subject_is_archived: number }) | undefined

    if (!slot) throw new Error('Slot not found')
    if (slot.is_archived !== 0 || slot.subject_is_archived !== 0) {
      throw new Error('Cannot duplicate an archived slot')
    }

    return createSlot(db(), {
      subject_id: slot.subject_id,
      type: slot.type,
      day: slot.day,
      start_time: slot.start_time,
      end_time: slot.end_time,
    })
  })

  // Copy all active slots from one day to another
  ipcMain.handle('timetable:copyDay', (_e, fromDay: DayOfWeek, toDay: DayOfWeek) => {
    if (!VALID_DAYS.has(fromDay) || !VALID_DAYS.has(toDay)) {
      throw new Error('Invalid day of week')
    }
    if (fromDay === toDay) {
      throw new Error('Source and destination days must be different')
    }

    const semester = db()
      .prepare(`SELECT id FROM semesters WHERE is_active = 1 AND is_archived = 0 ORDER BY id DESC LIMIT 1`)
      .get() as { id: number } | undefined

    if (!semester) throw new Error('No active semester')

    const slots = db()
      .prepare(
        `SELECT ts.*
         FROM timetable_slots ts
         JOIN subjects s ON s.id = ts.subject_id
         WHERE s.semester_id = ?
           AND s.is_archived = 0
           AND ts.is_archived = 0
           AND ts.day = ?`
      )
      .all(semester.id, fromDay) as TimetableSlot[]

    const insert = db().prepare(
      `INSERT INTO timetable_slots (
         subject_id, type, day, start_time, end_time,
         schedule_group_id, version, effective_from, effective_to, is_archived
       ) VALUES (?, ?, ?, ?, ?, ?, 1, NULL, NULL, 0)`
    )

    const insertMany = db().transaction((rows: TimetableSlot[]) => {
      for (const s of rows) {
        const subjectExists = db()
          .prepare(`SELECT id FROM subjects WHERE id = ? AND is_archived = 0`)
          .get(s.subject_id)
        if (!subjectExists) continue
        insert.run(s.subject_id, s.type, toDay, s.start_time, s.end_time, randomUUID())
      }
    })

    insertMany(slots)

    return { copied: slots.length }
  })
}
