import { randomUUID } from 'crypto'
import { ipcMain } from 'electron'
import { getDb } from '../db/database'
import { isValidDateStr, toLocalDateStr } from '../../shared/dateUtils'
import { validatePositiveInt } from '../repositories/timetableRepo'
import { runAutoAttendance } from '../services/attendanceEngine'
import { resolveSemesterGradingForCreation } from './grading'
import type {
  CreateSemesterPayload,
  DayOfWeek,
  PurgeSummary,
  Semester,
  SetupPayload,
  Subject,
  TimetableSlot,
  TrackingStartMode,
} from '../../shared/types'

const VALID_DAYS = new Set<DayOfWeek>(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'])

function validateSemesterFields(fields: {
  semesterName: string
  startDate: string
  endDate: string
  workingDays: DayOfWeek[]
  requirement: number
}) {
  if (!fields || typeof fields !== 'object' || Array.isArray(fields)) {
    throw new Error('Invalid semester payload')
  }
  const semesterName = typeof fields.semesterName === 'string' ? fields.semesterName.trim() : ''
  if (!semesterName) {
    throw new Error('Semester name is required')
  }
  if (!isValidDateStr(fields.startDate) || !isValidDateStr(fields.endDate)) {
    throw new Error('Invalid semester start or end date')
  }
  if (fields.endDate <= fields.startDate) {
    throw new Error('Semester end date must be after start date')
  }
  if (!Array.isArray(fields.workingDays)) {
    throw new Error('Working days must be an array')
  }
  const workingDays = Array.from(new Set(fields.workingDays)).filter((d) => VALID_DAYS.has(d))
  if (workingDays.length === 0) {
    throw new Error('At least one working day is required')
  }
  if (
    typeof fields.requirement !== 'number' ||
    !Number.isFinite(fields.requirement) ||
    fields.requirement < 0 ||
    fields.requirement > 100
  ) {
    throw new Error('Requirement must be between 0 and 100')
  }

  return {
    semesterName,
    startDate: fields.startDate,
    endDate: fields.endDate,
    workingDays,
    requirement: fields.requirement,
  }
}

function resolveInitialTrackingOptions(
  payload: Pick<SetupPayload, 'trackingStartMode' | 'deferHistoricalBackfill'>
): { trackingStartDate: string | null; autoBackfillPending: number } {
  const mode: TrackingStartMode = payload.trackingStartMode ?? 'from_start'
  if (mode !== 'from_start' && mode !== 'from_today') {
    throw new Error('Invalid trackingStartMode')
  }
  if (mode === 'from_today') {
    return {
      trackingStartDate: toLocalDateStr(new Date()),
      autoBackfillPending: 0,
    }
  }
  return {
    trackingStartDate: null,
    autoBackfillPending: payload.deferHistoricalBackfill ? 1 : 0,
  }
}

export function registerSemesterHandlers(): void {
  const db = () => getDb()

  // Check if setup is complete
  ipcMain.handle('semester:isSetup', () => {
    const row = db()
      .prepare(`SELECT id FROM semesters WHERE is_active = 1 AND is_archived = 0 LIMIT 1`)
      .get()
    return !!row
  })

  // Complete first-run setup
  ipcMain.handle('semester:setup', (_e, payload: SetupPayload) => {
    const valid = validateSemesterFields(payload)
    const tracking = resolveInitialTrackingOptions(payload)

    const createSemester = db().transaction(() => {
      db().prepare(`UPDATE semesters SET is_active = 0`).run()

      const { gradingProfileId, gradingSnapshotJson } = resolveSemesterGradingForCreation(db(), {
        gradingConfig: payload.gradingConfig,
        gradingProfileId: payload.gradingProfileId,
        saveAsDefaultProfile: Boolean(payload.gradingConfig),
      })

      const result = db()
        .prepare(
          `INSERT INTO semesters (
             name, start_date, end_date, working_days, requirement,
             is_active, is_archived, tracking_start_date, auto_backfill_pending,
             grading_profile_id, grading_snapshot_json
           )
           VALUES (?, ?, ?, ?, ?, 1, 0, ?, ?, ?, ?)`
        )
        .run(
          valid.semesterName,
          valid.startDate,
          valid.endDate,
          JSON.stringify(valid.workingDays),
          valid.requirement,
          tracking.trackingStartDate,
          tracking.autoBackfillPending,
          gradingProfileId,
          gradingSnapshotJson
        )

      const newId = Number(result.lastInsertRowid)
      db().prepare(`DELETE FROM app_meta WHERE key = ?`).run(`last_opened_${newId}`)
      return newId
    })

    const id = createSemester()
    return { id }
  })

  // Create a new semester while preserving existing semesters (optionally copying active subjects & timetable slots)
  ipcMain.handle('semester:create', (_e, payload: CreateSemesterPayload) => {
    const valid = validateSemesterFields(payload)
    const tracking = resolveInitialTrackingOptions(payload)
    const copyFromSemesterId =
      payload.copyFromSemesterId === undefined || payload.copyFromSemesterId === null
        ? null
        : payload.copyFromSemesterId

    if (
      copyFromSemesterId !== null &&
      (typeof copyFromSemesterId !== 'number' ||
        !Number.isInteger(copyFromSemesterId) ||
        copyFromSemesterId <= 0)
    ) {
      throw new Error('Invalid source semester id')
    }

    const createSemester = db().transaction(() => {
      if (copyFromSemesterId !== null) {
        const source = db()
          .prepare(`SELECT id FROM semesters WHERE id = ?`)
          .get(copyFromSemesterId)
        if (!source) {
          throw new Error('Source semester not found')
        }
      }

      db().prepare(`UPDATE semesters SET is_active = 0`).run()

      const { gradingProfileId, gradingSnapshotJson } = resolveSemesterGradingForCreation(db(), {
        gradingConfig: payload.gradingConfig,
        gradingProfileId: payload.gradingProfileId,
      })

      const result = db()
        .prepare(
          `INSERT INTO semesters (
             name, start_date, end_date, working_days, requirement,
             is_active, is_archived, tracking_start_date, auto_backfill_pending,
             grading_profile_id, grading_snapshot_json
           )
           VALUES (?, ?, ?, ?, ?, 1, 0, ?, ?, ?, ?)`
        )
        .run(
          valid.semesterName,
          valid.startDate,
          valid.endDate,
          JSON.stringify(valid.workingDays),
          valid.requirement,
          tracking.trackingStartDate,
          tracking.autoBackfillPending,
          gradingProfileId,
          gradingSnapshotJson
        )

      const newSemesterId = Number(result.lastInsertRowid)

      if (copyFromSemesterId !== null) {
        const sourceSubjects = db()
          .prepare(`SELECT * FROM subjects WHERE semester_id = ? AND is_archived = 0 ORDER BY id ASC`)
          .all(copyFromSemesterId) as Subject[]

        const subjectIdMap = new Map<number, number>()
        const insertSubject = db().prepare(
          `INSERT INTO subjects (
             semester_id, name, has_lecture, has_practical, has_tutorial,
             requirement_override, lecture_requirement, practical_requirement, tutorial_requirement,
             credits, grading_mode, exclude_from_cgpa,
             is_archived
           )
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`
        )

        for (const subject of sourceSubjects) {
          const r = insertSubject.run(
            newSemesterId,
            subject.name,
            subject.has_lecture,
            subject.has_practical,
            subject.has_tutorial,
            subject.requirement_override ?? null,
            subject.lecture_requirement ?? null,
            subject.practical_requirement ?? null,
            subject.tutorial_requirement ?? null,
            subject.credits ?? 0,
            subject.grading_mode ?? 'graded',
            subject.exclude_from_cgpa ?? 0
          )
          subjectIdMap.set(subject.id, Number(r.lastInsertRowid))
        }

        const sourceSlots = db()
          .prepare(
            `SELECT ts.* FROM timetable_slots ts
             JOIN subjects s ON s.id = ts.subject_id
             WHERE s.semester_id = ?
               AND s.is_archived = 0
               AND ts.is_archived = 0
             ORDER BY ts.id ASC`
          )
          .all(copyFromSemesterId) as TimetableSlot[]

        const insertSlot = db().prepare(
          `INSERT INTO timetable_slots (
             subject_id, type, day, start_time, end_time,
             schedule_group_id, version, effective_from, effective_to, is_archived
           ) VALUES (?, ?, ?, ?, ?, ?, 1, NULL, NULL, 0)`
        )

        for (const slot of sourceSlots) {
          const newSubjectId = subjectIdMap.get(slot.subject_id)
          if (!newSubjectId) continue
          insertSlot.run(newSubjectId, slot.type, slot.day, slot.start_time, slot.end_time, randomUUID())
        }
      }

      db().prepare(`DELETE FROM app_meta WHERE key = ?`).run(`last_opened_${newSemesterId}`)
      return newSemesterId
    })

    const newSemesterId = createSemester()
    return { id: newSemesterId }
  })

  // Get active semester
  ipcMain.handle('semester:getActive', () => {
    const row = db()
      .prepare(`SELECT * FROM semesters WHERE is_active = 1 AND is_archived = 0 ORDER BY id DESC LIMIT 1`)
      .get() as (Semester & { working_days: string }) | undefined

    if (!row) return null

    return {
      ...row,
      working_days: JSON.parse(row.working_days) as DayOfWeek[],
    }
  })

  // Get all semesters
  ipcMain.handle('semester:getAll', () => {
    const rows = db()
      .prepare(`SELECT * FROM semesters ORDER BY id DESC`)
      .all() as (Semester & { working_days: string })[]

    return rows.map((r) => ({ ...r, working_days: JSON.parse(r.working_days) as DayOfWeek[] }))
  })

  // Update semester
  ipcMain.handle('semester:update', (_e, id: number, payload: Partial<SetupPayload>) => {
    validatePositiveInt(id, 'semester id')

    const current = db()
      .prepare(`SELECT * FROM semesters WHERE id = ?`)
      .get(id) as (Omit<Semester, 'working_days'> & { working_days: string }) | undefined

    if (!current) throw new Error('Semester not found')

    const valid = validateSemesterFields({
      semesterName: payload.semesterName !== undefined ? payload.semesterName : current.name,
      startDate: payload.startDate ?? current.start_date,
      endDate: payload.endDate ?? current.end_date,
      workingDays: payload.workingDays ?? (JSON.parse(current.working_days) as DayOfWeek[]),
      requirement: payload.requirement ?? current.requirement,
    })

    const nextTrackingStartDate =
      current.tracking_start_date === null ||
      current.tracking_start_date === undefined ||
      current.tracking_start_date === current.start_date
        ? valid.startDate
        : current.tracking_start_date

    db()
      .prepare(
        `UPDATE semesters
         SET name = ?, start_date = ?, end_date = ?, working_days = ?, requirement = ?, tracking_start_date = ?
         WHERE id = ?`
      )
      .run(
        valid.semesterName,
        valid.startDate,
        valid.endDate,
        JSON.stringify(valid.workingDays),
        valid.requirement,
        nextTrackingStartDate,
        id
      )

    return { ok: true }
  })

  // Activate deferred auto-tracking (optionally skipping pre-today backfill)
  ipcMain.handle('semester:activateTracking', (_e, id: number, runBackfill = true) => {
    validatePositiveInt(id, 'semester id')
    if (typeof runBackfill !== 'boolean') {
      throw new Error('Invalid runBackfill flag')
    }

    const row = db()
      .prepare(`SELECT id, is_active, is_archived FROM semesters WHERE id = ?`)
      .get(id) as { id: number; is_active: number; is_archived: number } | undefined
    if (!row) throw new Error('Semester not found')

    const todayStr = toLocalDateStr(new Date())

    const activateTx = db().transaction(() => {
      if (runBackfill) {
        db().prepare(`UPDATE semesters SET auto_backfill_pending = 0 WHERE id = ?`).run(id)
      } else {
        db()
          .prepare(
            `UPDATE semesters
             SET auto_backfill_pending = 0, tracking_start_date = ?
             WHERE id = ?`
          )
          .run(todayStr, id)
        db().prepare(`DELETE FROM app_meta WHERE key = ?`).run(`last_opened_${id}`)
      }
    })

    activateTx()

    if (row.is_active === 1 && row.is_archived === 0) {
      const { markedCount } = runAutoAttendance()
      return { ok: true, markedCount }
    }

    return { ok: true, markedCount: 0 }
  })

  // Switch active semester
  ipcMain.handle('semester:setActive', (_e, id: number) => {
    validatePositiveInt(id, 'semester id')

    const row = db()
      .prepare(`SELECT id, is_archived FROM semesters WHERE id = ?`)
      .get(id) as { id: number; is_archived: number } | undefined
    if (!row) throw new Error('Semester not found')
    if (row.is_archived === 1) {
      throw new Error('Cannot activate an archived semester; restore it first')
    }

    const switchActive = db().transaction(() => {
      db().prepare(`UPDATE semesters SET is_active = 0`).run()
      db().prepare(`UPDATE semesters SET is_active = 1 WHERE id = ?`).run(id)
    })

    switchActive()
    return { ok: true }
  })

  // Archive semester
  ipcMain.handle('semester:archive', (_e, id: number) => {
    validatePositiveInt(id, 'semester id')

    const row = db()
      .prepare(`SELECT id, is_active, is_archived FROM semesters WHERE id = ?`)
      .get(id) as { id: number; is_active: number; is_archived: number } | undefined
    if (!row) throw new Error('Semester not found')

    const archiveTx = db().transaction(() => {
      db()
        .prepare(
          `UPDATE semesters
           SET is_archived = 1, archived_at = ?, is_active = 0
           WHERE id = ?`
        )
        .run(new Date().toISOString(), id)

      if (row.is_active === 1) {
        const fallback = db()
          .prepare(
            `SELECT id FROM semesters
             WHERE is_archived = 0 AND id != ?
             ORDER BY id DESC LIMIT 1`
          )
          .get(id) as { id: number } | undefined
        if (fallback) {
          db().prepare(`UPDATE semesters SET is_active = 1 WHERE id = ?`).run(fallback.id)
        }
      }
    })

    archiveTx()
    return { ok: true }
  })

  // Restore archived semester
  ipcMain.handle('semester:restore', (_e, id: number) => {
    validatePositiveInt(id, 'semester id')

    const row = db()
      .prepare(`SELECT id FROM semesters WHERE id = ?`)
      .get(id) as { id: number } | undefined
    if (!row) throw new Error('Semester not found')

    const restoreTx = db().transaction(() => {
      db()
        .prepare(`UPDATE semesters SET is_archived = 0, archived_at = NULL WHERE id = ?`)
        .run(id)

      const hasActive = db()
        .prepare(`SELECT id FROM semesters WHERE is_active = 1 AND is_archived = 0 LIMIT 1`)
        .get()
      if (!hasActive) {
        db().prepare(`UPDATE semesters SET is_active = 1 WHERE id = ?`).run(id)
      }
    })

    restoreTx()
    return { ok: true }
  })

  // Purge summary for permanent semester deletion
  ipcMain.handle('semester:getPurgeSummary', (_e, id: number): PurgeSummary => {
    validatePositiveInt(id, 'semester id')

    const row = db().prepare(`SELECT id FROM semesters WHERE id = ?`).get(id)
    if (!row) throw new Error('Semester not found')

    const subjectCount = (
      db().prepare(`SELECT COUNT(*) as cnt FROM subjects WHERE semester_id = ?`).get(id) as {
        cnt: number
      }
    ).cnt
    const slotCount = (
      db()
        .prepare(
          `SELECT COUNT(*) as cnt
           FROM timetable_slots ts
           JOIN subjects s ON s.id = ts.subject_id
           WHERE s.semester_id = ?`
        )
        .get(id) as { cnt: number }
    ).cnt
    const occurrenceCount = (
      db().prepare(`SELECT COUNT(*) as cnt FROM class_occurrences WHERE semester_id = ?`).get(id) as {
        cnt: number
      }
    ).cnt
    const attendanceCount = (
      db().prepare(`SELECT COUNT(*) as cnt FROM attendance WHERE semester_id = ?`).get(id) as {
        cnt: number
      }
    ).cnt
    const chapterCount = (
      db()
        .prepare(
          `SELECT COUNT(*) as cnt
           FROM chapters c
           JOIN subjects s ON s.id = c.subject_id
           WHERE s.semester_id = ?`
        )
        .get(id) as { cnt: number }
    ).cnt
    const holidayCount = (
      db().prepare(`SELECT COUNT(*) as cnt FROM holidays WHERE semester_id = ?`).get(id) as {
        cnt: number
      }
    ).cnt
    const assessmentCount = (
      db().prepare(`SELECT COUNT(*) as cnt FROM assessments WHERE semester_id = ?`).get(id) as {
        cnt: number
      }
    ).cnt
    const eventCount = (
      db().prepare(`SELECT COUNT(*) as cnt FROM academic_events WHERE semester_id = ?`).get(id) as {
        cnt: number
      }
    ).cnt
    const taskCount = (
      db().prepare(`SELECT COUNT(*) as cnt FROM tasks WHERE semester_id = ?`).get(id) as {
        cnt: number
      }
    ).cnt
    const adjustmentCount = (
      db().prepare(`SELECT COUNT(*) as cnt FROM attendance_adjustments WHERE semester_id = ?`).get(id) as {
        cnt: number
      }
    ).cnt
    const noteCount = (
      db().prepare(`SELECT COUNT(*) as cnt FROM notes WHERE semester_id = ?`).get(id) as {
        cnt: number
      }
    ).cnt

    return {
      subjectCount,
      slotCount,
      occurrenceCount,
      attendanceCount,
      chapterCount,
      holidayCount,
      assessmentCount,
      eventCount,
      taskCount,
      adjustmentCount,
      noteCount,
    }
  })

  // Permanently delete a semester and all its dependent rows
  ipcMain.handle('semester:purge', (_e, id: number) => {
    validatePositiveInt(id, 'semester id')

    const row = db()
      .prepare(`SELECT id, is_active, is_grades_locked FROM semesters WHERE id = ?`)
      .get(id) as { id: number; is_active: number; is_grades_locked?: number } | undefined
    if (!row) throw new Error('Semester not found')
    if (row.is_grades_locked === 1) {
      throw new Error(
        'Semester grades are finalized; unlock the semester in Grades before permanently deleting it'
      )
    }

    const purgeTx = db().transaction(() => {
      // Preserve historical notes as unassigned standalone notes rather than silently destroying them
      db()
        .prepare(
          `UPDATE notes
           SET semester_id = NULL, subject_id = NULL, chapter_id = NULL
           WHERE semester_id = ?`
        )
        .run(id)
      db().prepare(`DELETE FROM attendance_adjustment_audit WHERE semester_id = ?`).run(id)
      db().prepare(`DELETE FROM attendance_adjustments WHERE semester_id = ?`).run(id)
      db().prepare(`DELETE FROM tasks WHERE semester_id = ?`).run(id)
      db().prepare(`DELETE FROM academic_events WHERE semester_id = ?`).run(id)
      db().prepare(`DELETE FROM attendance WHERE semester_id = ?`).run(id)
      db().prepare(`DELETE FROM assessments WHERE semester_id = ?`).run(id)
      db().prepare(`DELETE FROM class_occurrences WHERE semester_id = ?`).run(id)
      db()
        .prepare(
          `DELETE FROM timetable_slots
           WHERE subject_id IN (SELECT id FROM subjects WHERE semester_id = ?)`
        )
        .run(id)
      db()
        .prepare(
          `DELETE FROM chapters
           WHERE subject_id IN (SELECT id FROM subjects WHERE semester_id = ?)`
        )
        .run(id)
      db().prepare(`DELETE FROM holidays WHERE semester_id = ?`).run(id)
      db().prepare(`DELETE FROM subjects WHERE semester_id = ?`).run(id)
      db().prepare(`DELETE FROM app_meta WHERE key = ?`).run(`last_opened_${id}`)
      db().prepare(`DELETE FROM semesters WHERE id = ?`).run(id)

      if (row.is_active === 1) {
        const fallback = db()
          .prepare(`SELECT id FROM semesters WHERE is_archived = 0 ORDER BY id DESC LIMIT 1`)
          .get() as { id: number } | undefined
        if (fallback) {
          db().prepare(`UPDATE semesters SET is_active = 1 WHERE id = ?`).run(fallback.id)
        }
      }
    })

    purgeTx()
    return { ok: true }
  })
}
