import { ipcMain } from 'electron'
import { getDb } from '../db/database'
import { getLocalDayOfWeek, isValidDateStr } from '../../shared/dateUtils'
import { VALID_TYPES, validatePositiveInt } from '../repositories/timetableRepo'
import type {
  AttendanceStatus,
  ClassOccurrence,
  ClassOccurrenceKind,
  ComponentType,
  CreateClassOccurrencePayload,
  CreateClassOccurrenceResult,
  DayOfWeek,
  DeleteClassOccurrenceMode,
  DeleteClassOccurrenceResult,
} from '../../shared/types'

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/
const VALID_KINDS = new Set<ClassOccurrenceKind>(['extra', 'rescheduled'])
const VALID_STATUSES = new Set<AttendanceStatus>(['present', 'absent', 'cancelled', 'holiday'])

function validateOccurrenceTime(startTime: unknown, endTime: unknown): { start: string; end: string } {
  if (
    typeof startTime !== 'string' ||
    typeof endTime !== 'string' ||
    !TIME_RE.test(startTime) ||
    !TIME_RE.test(endTime)
  ) {
    throw new Error('Start and end times must be in valid HH:MM (24-hour) format')
  }
  if (endTime <= startTime) {
    throw new Error('End time must be after start time')
  }
  return { start: startTime, end: endTime }
}

export function registerOccurrenceHandlers(): void {
  const db = () => getDb()

  ipcMain.handle('occurrences:getAll', () => {
    const semester = db()
      .prepare(
        `SELECT id FROM semesters
         WHERE is_active = 1 AND is_archived = 0
         ORDER BY id DESC LIMIT 1`
      )
      .get() as { id: number } | undefined
    if (!semester) return []

    return db()
      .prepare(
        `SELECT co.*, s.name as subject_name
         FROM class_occurrences co
         JOIN subjects s ON s.id = co.subject_id
         WHERE co.semester_id = ?
         ORDER BY co.date DESC, co.start_time ASC, co.id DESC`
      )
      .all(semester.id) as ClassOccurrence[]
  })

  ipcMain.handle('occurrences:getByDate', (_e, dateStr: string) => {
    if (!isValidDateStr(dateStr)) {
      throw new Error(`Invalid date format: "${dateStr}"`)
    }

    const semester = db()
      .prepare(
        `SELECT id FROM semesters
         WHERE is_active = 1 AND is_archived = 0
         ORDER BY id DESC LIMIT 1`
      )
      .get() as { id: number } | undefined
    if (!semester) return []

    return db()
      .prepare(
        `SELECT co.*, s.name as subject_name
         FROM class_occurrences co
         JOIN subjects s ON s.id = co.subject_id
         WHERE co.semester_id = ?
           AND co.date = ?
         ORDER BY co.start_time ASC, co.id ASC`
      )
      .all(semester.id, dateStr) as ClassOccurrence[]
  })

  ipcMain.handle(
    'occurrences:create',
    (_e, payload: CreateClassOccurrencePayload): CreateClassOccurrenceResult => {
      const subjectId = validatePositiveInt(payload?.subject_id, 'subject_id')
      if (!VALID_TYPES.has(payload?.slot_type)) {
        throw new Error('Invalid slot component type')
      }
      if (!isValidDateStr(payload?.date)) {
        throw new Error('Invalid class date')
      }
      const { start, end } = validateOccurrenceTime(payload?.start_time, payload?.end_time)
      if (!VALID_KINDS.has(payload?.kind)) {
        throw new Error('Invalid class occurrence kind')
      }

      if (
        payload.initialStatus !== undefined &&
        payload.initialStatus !== null &&
        !VALID_STATUSES.has(payload.initialStatus)
      ) {
        throw new Error('Invalid initial attendance status')
      }

      const subject = db()
        .prepare(
          `SELECT s.id, s.semester_id, s.is_archived, sem.is_archived as sem_archived
           FROM subjects s
           JOIN semesters sem ON sem.id = s.semester_id
           WHERE s.id = ?`
        )
        .get(subjectId) as
        | { id: number; semester_id: number; is_archived: number; sem_archived: number }
        | undefined

      if (!subject) throw new Error('Subject not found')
      if (subject.is_archived !== 0 || subject.sem_archived !== 0) {
        throw new Error('Cannot add a class occurrence to an archived subject or semester')
      }

      const replacesSlotId =
        payload.kind === 'rescheduled' &&
        payload.replaces_slot_id !== undefined &&
        payload.replaces_slot_id !== null
          ? validatePositiveInt(payload.replaces_slot_id, 'replaces_slot_id')
          : null

      const replacesDate =
        replacesSlotId !== null && payload.replaces_date !== undefined && payload.replaces_date !== null
          ? payload.replaces_date
          : null

      if (replacesSlotId !== null && (!replacesDate || !isValidDateStr(replacesDate))) {
        throw new Error('Valid displaced slot date is required when replacing a scheduled slot')
      }

      let displacedSlot:
        | {
            id: number
            subject_id: number
            semester_id: number
            type: ComponentType
            day: DayOfWeek
            start_time: string
            end_time: string
          }
        | undefined

      if (replacesSlotId !== null) {
        displacedSlot = db()
          .prepare(
            `SELECT ts.id, ts.subject_id, s.semester_id, ts.type, ts.day, ts.start_time, ts.end_time
             FROM timetable_slots ts
             JOIN subjects s ON s.id = ts.subject_id
             WHERE ts.id = ?`
          )
          .get(replacesSlotId) as typeof displacedSlot

        if (!displacedSlot || displacedSlot.semester_id !== subject.semester_id) {
          throw new Error('Displaced timetable slot not found in this semester')
        }
      }

      const cancelDisplaced = Boolean(
        payload.kind === 'rescheduled' && displacedSlot && replacesDate && payload.cancelDisplacedSlot
      )

      if (cancelDisplaced && displacedSlot && replacesDate) {
        const existingDisplaced = db()
          .prepare(`SELECT status, auto_marked FROM attendance WHERE slot_id = ? AND date = ?`)
          .get(displacedSlot.id, replacesDate) as
          | { status: AttendanceStatus; auto_marked: number }
          | undefined

        if (existingDisplaced && !payload.confirmReplaceExisting) {
          return {
            ok: false,
            requiresConfirmation: true,
            existingStatus: existingDisplaced.status,
            existingAutoMarked: existingDisplaced.auto_marked,
          }
        }
      }

      const notes =
        typeof payload.notes === 'string' && payload.notes.trim() ? payload.notes.trim() : null

      const createTx = db().transaction(() => {
        if (cancelDisplaced && displacedSlot && replacesDate) {
          db()
            .prepare(
              `INSERT INTO attendance (
                 slot_id, occurrence_id, semester_id, subject_id,
                 slot_type, slot_day, start_time, end_time,
                 date, status, auto_marked
               )
               VALUES (?, NULL, ?, ?, ?, ?, ?, ?, ?, 'cancelled', 0)
               ON CONFLICT(slot_id, date) DO UPDATE SET
                 semester_id = excluded.semester_id,
                 subject_id  = excluded.subject_id,
                 slot_type   = excluded.slot_type,
                 slot_day    = excluded.slot_day,
                 start_time  = excluded.start_time,
                 end_time    = excluded.end_time,
                 status      = 'cancelled',
                 auto_marked = 0`
            )
            .run(
              displacedSlot.id,
              displacedSlot.semester_id,
              displacedSlot.subject_id,
              displacedSlot.type,
              displacedSlot.day,
              displacedSlot.start_time,
              displacedSlot.end_time,
              replacesDate
            )
        }

        const res = db()
          .prepare(
            `INSERT INTO class_occurrences (
               semester_id, subject_id, slot_type, date, start_time, end_time,
               kind, replaces_slot_id, replaces_date, notes
             )
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            subject.semester_id,
            subject.id,
            payload.slot_type,
            payload.date,
            start,
            end,
            payload.kind,
            replacesSlotId,
            replacesDate,
            notes
          )

        const newId = Number(res.lastInsertRowid)

        if (payload.initialStatus) {
          const occDay = getLocalDayOfWeek(payload.date)
          db()
            .prepare(
              `INSERT INTO attendance (
                 slot_id, occurrence_id, semester_id, subject_id,
                 slot_type, slot_day, start_time, end_time,
                 date, status, auto_marked
               )
               VALUES (NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`
            )
            .run(
              newId,
              subject.semester_id,
              subject.id,
              payload.slot_type,
              occDay,
              start,
              end,
              payload.date,
              payload.initialStatus
            )
        }

        return newId
      })

      const id = createTx()
      return { ok: true, id }
    }
  )

  ipcMain.handle(
    'occurrences:delete',
    (_e, id: number, mode?: DeleteClassOccurrenceMode): DeleteClassOccurrenceResult => {
      validatePositiveInt(id, 'occurrence id')

      const occurrence = db()
        .prepare(`SELECT * FROM class_occurrences WHERE id = ?`)
        .get(id) as ClassOccurrence | undefined
      if (!occurrence) throw new Error('Class occurrence not found')

      const existingAtt = db()
        .prepare(`SELECT id, status, auto_marked FROM attendance WHERE occurrence_id = ?`)
        .get(id) as { id: number; status: AttendanceStatus; auto_marked: number } | undefined

      if (existingAtt && !mode) {
        return {
          ok: false,
          requiresConfirmation: true,
          existingStatus: existingAtt.status,
          existingAutoMarked: existingAtt.auto_marked,
        }
      }

      if (mode && mode !== 'preserve_snapshot' && mode !== 'delete_with_attendance') {
        throw new Error('Invalid occurrence delete mode')
      }

      const deleteTx = db().transaction(() => {
        // Never modify or revert attendance for any displaced slot (replaces_slot_id, replaces_date).
        const deleteAttendance = Boolean(existingAtt && mode === 'delete_with_attendance')
        if (deleteAttendance) {
          db().prepare(`DELETE FROM attendance WHERE occurrence_id = ?`).run(id)
        }
        // If mode === 'preserve_snapshot', ON DELETE SET NULL clears occurrence_id while preserving snapshot.
        db().prepare(`DELETE FROM class_occurrences WHERE id = ?`).run(id)

        return {
          ok: true as const,
          preservedSnapshot: Boolean(existingAtt && !deleteAttendance),
          deletedAttendance: deleteAttendance,
        }
      })

      return deleteTx()
    }
  )
}
