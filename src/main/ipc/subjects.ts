import { ipcMain } from 'electron'
import { getDb } from '../db/database'
import { addDaysToDateStr, toLocalDateStr } from '../../shared/dateUtils'
import { validatePositiveInt } from '../repositories/timetableRepo'
import type {
  CreateSubjectPayload,
  PurgeSummary,
  Subject,
  TimetableApplyMode,
  TimetableSlot,
} from '../../shared/types'

function parseNullableRequirement(value: unknown, label: string): number | null {
  if (value === undefined || value === null || value === '') return null
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 100) {
    throw new Error(`${label} must be between 0 and 100`)
  }
  return Math.round(value * 100) / 100
}

function parseCredits(value: unknown): number {
  if (value === undefined || value === null) return 0
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new Error('Credits must be a non-negative number')
  }
  return Math.round(value * 100) / 100
}

const VALID_GRADING_MODES = new Set(['graded', 'pass_fail', 'audit'])
const VALID_ENTRY_MODES = new Set(['auto', 'manual'])

export function registerSubjectHandlers(): void {
  const db = () => getDb()

  // Get all active (non-archived) subjects for active semester (or specified semesterId)
  ipcMain.handle('subjects:getAll', (_e, semesterId?: number) => {
    let targetSemId: number
    if (semesterId !== undefined && semesterId !== null) {
      validatePositiveInt(semesterId, 'semester id')
      targetSemId = semesterId
    } else {
      const semester = db()
        .prepare(`SELECT id FROM semesters WHERE is_active = 1 AND is_archived = 0 ORDER BY id DESC LIMIT 1`)
        .get() as { id: number } | undefined

      if (!semester) return []
      targetSemId = semester.id
    }

    return db()
      .prepare(`SELECT * FROM subjects WHERE semester_id = ? AND is_archived = 0 ORDER BY name`)
      .all(targetSemId) as Subject[]
  })

  // Get archived subjects for active semester
  ipcMain.handle('subjects:getArchived', () => {
    const semester = db()
      .prepare(`SELECT id FROM semesters WHERE is_active = 1 AND is_archived = 0 ORDER BY id DESC LIMIT 1`)
      .get() as { id: number } | undefined

    if (!semester) return []

    return db()
      .prepare(
        `SELECT * FROM subjects
         WHERE semester_id = ? AND is_archived = 1
         ORDER BY archived_at DESC, name ASC`
      )
      .all(semester.id) as Subject[]
  })

  // Create subject
  ipcMain.handle('subjects:create', (_e, payload: CreateSubjectPayload) => {
    const name = typeof payload?.name === 'string' ? payload.name.trim() : ''
    if (!name) {
      throw new Error('Subject name is required')
    }

    const hasLecture = Boolean(payload?.has_lecture)
    const hasPractical = Boolean(payload?.has_practical)
    const hasTutorial = Boolean(payload?.has_tutorial)
    if (!hasLecture && !hasPractical && !hasTutorial) {
      throw new Error('At least one component (Lecture, Practical, or Tutorial) must be enabled')
    }

    const requirementOverride = parseNullableRequirement(
      payload?.requirement_override,
      'Subject requirement'
    )
    const lectureRequirement = parseNullableRequirement(
      payload?.lecture_requirement,
      'Lecture requirement'
    )
    const practicalRequirement = parseNullableRequirement(
      payload?.practical_requirement,
      'Practical requirement'
    )
    const tutorialRequirement = parseNullableRequirement(
      payload?.tutorial_requirement,
      'Tutorial requirement'
    )
    const credits = parseCredits(payload?.credits)
    const gradingMode = payload?.grading_mode ?? 'graded'
    if (!VALID_GRADING_MODES.has(gradingMode)) {
      throw new Error('Invalid grading mode')
    }
    const excludeFromCgpa = payload?.exclude_from_cgpa ? 1 : 0
    const gradeEntryMode = payload?.grade_entry_mode ?? 'auto'
    if (!VALID_ENTRY_MODES.has(gradeEntryMode)) {
      throw new Error('Invalid grade entry mode')
    }

    const semester = db()
      .prepare(
        `SELECT id, is_grades_locked FROM semesters
         WHERE is_active = 1 AND is_archived = 0
         ORDER BY id DESC LIMIT 1`
      )
      .get() as { id: number; is_grades_locked?: number } | undefined

    if (!semester) throw new Error('No active semester')
    if (semester.is_grades_locked === 1) {
      throw new Error(
        'Semester grades are finalized; unlock the semester in Grades before adding subjects'
      )
    }

    const result = db()
      .prepare(
        `INSERT INTO subjects (
           semester_id, name, has_lecture, has_practical, has_tutorial,
           requirement_override, lecture_requirement, practical_requirement, tutorial_requirement,
           credits, grading_mode, exclude_from_cgpa, grade_entry_mode,
           is_archived
         )
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`
      )
      .run(
        semester.id,
        name,
        hasLecture ? 1 : 0,
        hasPractical ? 1 : 0,
        hasTutorial ? 1 : 0,
        requirementOverride,
        lectureRequirement,
        practicalRequirement,
        tutorialRequirement,
        credits,
        gradingMode,
        excludeFromCgpa,
        gradeEntryMode
      )

    return { id: Number(result.lastInsertRowid) }
  })

  // Update subject
  ipcMain.handle('subjects:update', (_e, id: number, payload: Partial<CreateSubjectPayload>) => {
    validatePositiveInt(id, 'subject id')

    const current = db()
      .prepare(`SELECT * FROM subjects WHERE id = ?`)
      .get(id) as Subject | undefined

    if (!current) throw new Error('Subject not found')
    if (current.is_archived === 1) {
      throw new Error('Cannot edit an archived subject; restore it first')
    }

    const semState = db()
      .prepare(`SELECT is_archived, is_grades_locked FROM semesters WHERE id = ?`)
      .get(current.semester_id) as { is_archived: number; is_grades_locked: number } | undefined

    if (payload.name !== undefined && typeof payload.name !== 'string') {
      throw new Error('Subject name must be a string')
    }
    const name = (payload.name !== undefined ? payload.name : current.name).trim()
    if (!name) {
      throw new Error('Subject name is required')
    }

    const hasLecture =
      payload.has_lecture !== undefined ? (payload.has_lecture ? 1 : 0) : current.has_lecture
    const hasPractical =
      payload.has_practical !== undefined ? (payload.has_practical ? 1 : 0) : current.has_practical
    const hasTutorial =
      payload.has_tutorial !== undefined ? (payload.has_tutorial ? 1 : 0) : current.has_tutorial

    if (!hasLecture && !hasPractical && !hasTutorial) {
      throw new Error('At least one component (Lecture, Practical, or Tutorial) must be enabled')
    }

    const requirementOverride =
      payload.requirement_override !== undefined
        ? parseNullableRequirement(payload.requirement_override, 'Subject requirement')
        : (current.requirement_override ?? null)
    const lectureRequirement =
      payload.lecture_requirement !== undefined
        ? parseNullableRequirement(payload.lecture_requirement, 'Lecture requirement')
        : (current.lecture_requirement ?? null)
    const practicalRequirement =
      payload.practical_requirement !== undefined
        ? parseNullableRequirement(payload.practical_requirement, 'Practical requirement')
        : (current.practical_requirement ?? null)
    const tutorialRequirement =
      payload.tutorial_requirement !== undefined
        ? parseNullableRequirement(payload.tutorial_requirement, 'Tutorial requirement')
        : (current.tutorial_requirement ?? null)

    const credits =
      payload.credits !== undefined ? parseCredits(payload.credits) : (current.credits ?? 0)
    const gradingMode = payload.grading_mode ?? current.grading_mode ?? 'graded'
    if (!VALID_GRADING_MODES.has(gradingMode)) {
      throw new Error('Invalid grading mode')
    }
    const excludeFromCgpa =
      payload.exclude_from_cgpa !== undefined
        ? payload.exclude_from_cgpa
          ? 1
          : 0
        : (current.exclude_from_cgpa ?? 0)
    const gradeEntryMode = payload.grade_entry_mode ?? current.grade_entry_mode ?? 'auto'
    if (!VALID_ENTRY_MODES.has(gradeEntryMode)) {
      throw new Error('Invalid grade entry mode')
    }
    const manualGradeLabel =
      payload.manual_grade_label !== undefined
        ? typeof payload.manual_grade_label === 'string' && payload.manual_grade_label.trim()
          ? payload.manual_grade_label.trim()
          : null
        : (current.manual_grade_label ?? null)
    const manualGradePoints =
      payload.manual_grade_points !== undefined
        ? payload.manual_grade_points === null
          ? null
          : (() => {
              if (
                typeof payload.manual_grade_points !== 'number' ||
                !Number.isFinite(payload.manual_grade_points) ||
                payload.manual_grade_points < 0
              ) {
                throw new Error('Manual grade points must be non-negative')
              }
              return Math.round(payload.manual_grade_points * 1000) / 1000
            })()
        : (current.manual_grade_points ?? null)
    const manualPercentage =
      payload.manual_percentage !== undefined
        ? parseNullableRequirement(payload.manual_percentage, 'Manual percentage')
        : (current.manual_percentage ?? null)
    const manualPassStatus =
      payload.manual_pass_status !== undefined
        ? payload.manual_pass_status === null
          ? null
          : payload.manual_pass_status === 'pass' || payload.manual_pass_status === 'fail'
          ? payload.manual_pass_status
          : (() => {
              throw new Error('Invalid manual pass status')
            })()
        : (current.manual_pass_status ?? null)

    const gradingOrCreditChanged =
      credits !== (current.credits ?? 0) ||
      gradingMode !== (current.grading_mode ?? 'graded') ||
      excludeFromCgpa !== (current.exclude_from_cgpa ?? 0) ||
      gradeEntryMode !== (current.grade_entry_mode ?? 'auto') ||
      manualGradeLabel !== (current.manual_grade_label ?? null) ||
      manualGradePoints !== (current.manual_grade_points ?? null) ||
      manualPercentage !== (current.manual_percentage ?? null) ||
      manualPassStatus !== (current.manual_pass_status ?? null)

    if (gradingOrCreditChanged) {
      if (semState?.is_grades_locked === 1) {
        throw new Error(
          'Semester grades are finalized; unlock the semester in Grades before editing credits or grades'
        )
      }
      if (semState?.is_archived === 1) {
        throw new Error('Cannot edit credits or grades on an archived semester')
      }
    }

    db()
      .prepare(
        `UPDATE subjects
         SET name = ?, has_lecture = ?, has_practical = ?, has_tutorial = ?,
             requirement_override = ?, lecture_requirement = ?, practical_requirement = ?, tutorial_requirement = ?,
             credits = ?, grading_mode = ?, exclude_from_cgpa = ?, grade_entry_mode = ?,
             manual_grade_label = ?, manual_grade_points = ?, manual_percentage = ?, manual_pass_status = ?
         WHERE id = ?`
      )
      .run(
        name,
        hasLecture,
        hasPractical,
        hasTutorial,
        requirementOverride,
        lectureRequirement,
        practicalRequirement,
        tutorialRequirement,
        credits,
        gradingMode,
        excludeFromCgpa,
        gradeEntryMode,
        manualGradeLabel,
        manualGradePoints,
        manualPercentage,
        manualPassStatus,
        id
      )

    return { ok: true }
  })

  // Delete or soft-archive subject
  ipcMain.handle(
    'subjects:delete',
    (_e, id: number, applyMode: TimetableApplyMode = 'next_day') => {
      validatePositiveInt(id, 'subject id')
      if (applyMode !== 'next_day' && applyMode !== 'today') {
        throw new Error('Invalid apply mode')
      }

      const subject = db()
        .prepare(`SELECT * FROM subjects WHERE id = ?`)
        .get(id) as Subject | undefined
      if (!subject) throw new Error('Subject not found')

      const semState = db()
        .prepare(`SELECT is_archived, is_grades_locked FROM semesters WHERE id = ?`)
        .get(subject.semester_id) as
        | { is_archived: number; is_grades_locked: number }
        | undefined
      if (semState?.is_grades_locked === 1) {
        throw new Error(
          'Semester grades are finalized; unlock the semester in Grades before deleting or archiving subjects'
        )
      }

      const attendanceCount = (
        db().prepare(`SELECT COUNT(*) as cnt FROM attendance WHERE subject_id = ?`).get(id) as {
          cnt: number
        }
      ).cnt
      const chapterCount = (
        db().prepare(`SELECT COUNT(*) as cnt FROM chapters WHERE subject_id = ?`).get(id) as {
          cnt: number
        }
      ).cnt
      const occurrenceCount = (
        db().prepare(`SELECT COUNT(*) as cnt FROM class_occurrences WHERE subject_id = ?`).get(id) as {
          cnt: number
        }
      ).cnt
      const assessmentCount = (
        db().prepare(`SELECT COUNT(*) as cnt FROM assessments WHERE subject_id = ?`).get(id) as {
          cnt: number
        }
      ).cnt
      const eventCount = (
        db().prepare(`SELECT COUNT(*) as cnt FROM academic_events WHERE subject_id = ?`).get(id) as {
          cnt: number
        }
      ).cnt
      const taskCount = (
        db().prepare(`SELECT COUNT(*) as cnt FROM tasks WHERE subject_id = ?`).get(id) as {
          cnt: number
        }
      ).cnt
      const adjustmentCount = (
        db()
          .prepare(`SELECT COUNT(*) as cnt FROM attendance_adjustments WHERE subject_id = ?`)
          .get(id) as { cnt: number }
      ).cnt
      const noteCount = (
        db().prepare(`SELECT COUNT(*) as cnt FROM notes WHERE subject_id = ?`).get(id) as {
          cnt: number
        }
      ).cnt

      if (
        attendanceCount === 0 &&
        chapterCount === 0 &&
        occurrenceCount === 0 &&
        assessmentCount === 0 &&
        eventCount === 0 &&
        taskCount === 0 &&
        adjustmentCount === 0 &&
        noteCount === 0
      ) {
        const hardDelete = db().transaction(() => {
          db().prepare(`DELETE FROM timetable_slots WHERE subject_id = ?`).run(id)
          db().prepare(`DELETE FROM subjects WHERE id = ?`).run(id)
        })
        hardDelete()
        return { ok: true, archived: false }
      }

      const todayStr = toLocalDateStr(new Date())
      const yesterdayStr = addDaysToDateStr(todayStr, -1)

      const archiveTx = db().transaction(() => {
        const todayAttendance = (
          db()
            .prepare(`SELECT COUNT(*) as cnt FROM attendance WHERE subject_id = ? AND date >= ?`)
            .get(id, todayStr) as { cnt: number }
        ).cnt

        const lastActiveDate =
          applyMode === 'today' && todayAttendance === 0 ? yesterdayStr : todayStr

        db()
          .prepare(
            `UPDATE subjects
             SET is_archived = 1, archived_at = ?, last_active_date = ?
             WHERE id = ?`
          )
          .run(new Date().toISOString(), lastActiveDate, id)

        const activeSlots = db()
          .prepare(`SELECT * FROM timetable_slots WHERE subject_id = ? AND is_archived = 0`)
          .all(id) as TimetableSlot[]

        const deleteSlotStmt = db().prepare(`DELETE FROM timetable_slots WHERE id = ?`)
        const closeSlotStmt = db().prepare(
          `UPDATE timetable_slots SET effective_to = ?, is_archived = 1 WHERE id = ?`
        )

        for (const slot of activeSlots) {
          if (slot.effective_from && slot.effective_from > lastActiveDate) {
            const slotAtt = (
              db()
                .prepare(`SELECT COUNT(*) as cnt FROM attendance WHERE slot_id = ?`)
                .get(slot.id) as { cnt: number }
            ).cnt
            if (slotAtt === 0) {
              deleteSlotStmt.run(slot.id)
              continue
            }
            closeSlotStmt.run(slot.effective_from, slot.id)
            continue
          }
          closeSlotStmt.run(lastActiveDate, slot.id)
        }
      })

      archiveTx()
      return { ok: true, archived: true }
    }
  )

  // Restore an archived subject and its closed slots
  ipcMain.handle('subjects:restore', (_e, id: number) => {
    validatePositiveInt(id, 'subject id')

    const subject = db()
      .prepare(`SELECT * FROM subjects WHERE id = ?`)
      .get(id) as Subject | undefined
    if (!subject) throw new Error('Subject not found')

    const semState = db()
      .prepare(`SELECT is_grades_locked FROM semesters WHERE id = ?`)
      .get(subject.semester_id) as { is_grades_locked: number } | undefined
    if (semState?.is_grades_locked === 1) {
      throw new Error(
        'Semester grades are finalized; unlock the semester in Grades before restoring subjects'
      )
    }

    if (subject.is_archived !== 1) {
      return { ok: true }
    }

    const todayStr = toLocalDateStr(new Date())
    const oldLastActiveDate = subject.last_active_date ?? null

    const restoreTx = db().transaction(() => {
      db()
        .prepare(
          `UPDATE subjects
           SET is_archived = 0, archived_at = NULL, last_active_date = NULL
           WHERE id = ?`
        )
        .run(id)

      if (oldLastActiveDate) {
        const closedSlots = db()
          .prepare(
            `SELECT * FROM timetable_slots
             WHERE subject_id = ?
               AND is_archived = 1
               AND effective_to = ?`
          )
          .all(id, oldLastActiveDate) as Array<
          TimetableSlot & {
            schedule_group_id: string
            version: number
          }
        >

        const reopenSlotStmt = db().prepare(
          `UPDATE timetable_slots SET effective_to = NULL, is_archived = 0 WHERE id = ?`
        )
        const insertSlotStmt = db().prepare(
          `INSERT INTO timetable_slots (
             subject_id, type, day, start_time, end_time,
             schedule_group_id, version, effective_from, effective_to, is_archived
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, 0)`
        )

        for (const slot of closedSlots) {
          const alreadyActive = db()
            .prepare(
              `SELECT id FROM timetable_slots
               WHERE schedule_group_id = ? AND is_archived = 0
               LIMIT 1`
            )
            .get(slot.schedule_group_id)
          if (alreadyActive) continue

          if (slot.effective_to && slot.effective_to >= todayStr) {
            reopenSlotStmt.run(slot.id)
          } else {
            const maxVer = (
              db()
                .prepare(
                  `SELECT COALESCE(MAX(version), 0) as max_ver
                   FROM timetable_slots
                   WHERE schedule_group_id = ?`
                )
                .get(slot.schedule_group_id) as { max_ver: number }
            ).max_ver

            insertSlotStmt.run(
              slot.subject_id,
              slot.type,
              slot.day,
              slot.start_time,
              slot.end_time,
              slot.schedule_group_id,
              maxVer + 1,
              todayStr
            )
          }
        }
      }
    })

    restoreTx()
    return { ok: true }
  })

  // Purge summary for permanent subject deletion confirmation
  ipcMain.handle('subjects:getPurgeSummary', (_e, id: number): PurgeSummary => {
    validatePositiveInt(id, 'subject id')

    const subject = db()
      .prepare(`SELECT id, semester_id FROM subjects WHERE id = ?`)
      .get(id) as { id: number; semester_id: number } | undefined
    if (!subject) throw new Error('Subject not found')

    const semState = db()
      .prepare(`SELECT is_grades_locked FROM semesters WHERE id = ?`)
      .get(subject.semester_id) as { is_grades_locked: number } | undefined
    if (semState?.is_grades_locked === 1) {
      throw new Error(
        'Semester grades are finalized; unlock the semester in Grades before permanently deleting subjects'
      )
    }

    const slotCount = (
      db().prepare(`SELECT COUNT(*) as cnt FROM timetable_slots WHERE subject_id = ?`).get(id) as {
        cnt: number
      }
    ).cnt
    const occurrenceCount = (
      db().prepare(`SELECT COUNT(*) as cnt FROM class_occurrences WHERE subject_id = ?`).get(id) as {
        cnt: number
      }
    ).cnt
    const attendanceCount = (
      db().prepare(`SELECT COUNT(*) as cnt FROM attendance WHERE subject_id = ?`).get(id) as {
        cnt: number
      }
    ).cnt
    const chapterCount = (
      db().prepare(`SELECT COUNT(*) as cnt FROM chapters WHERE subject_id = ?`).get(id) as {
        cnt: number
      }
    ).cnt
    const assessmentCount = (
      db().prepare(`SELECT COUNT(*) as cnt FROM assessments WHERE subject_id = ?`).get(id) as {
        cnt: number
      }
    ).cnt
    const eventCount = (
      db().prepare(`SELECT COUNT(*) as cnt FROM academic_events WHERE subject_id = ?`).get(id) as {
        cnt: number
      }
    ).cnt
    const taskCount = (
      db().prepare(`SELECT COUNT(*) as cnt FROM tasks WHERE subject_id = ?`).get(id) as {
        cnt: number
      }
    ).cnt
    const adjustmentCount = (
      db()
        .prepare(`SELECT COUNT(*) as cnt FROM attendance_adjustments WHERE subject_id = ?`)
        .get(id) as { cnt: number }
    ).cnt
    const noteCount = (
      db().prepare(`SELECT COUNT(*) as cnt FROM notes WHERE subject_id = ?`).get(id) as {
        cnt: number
      }
    ).cnt

    return {
      slotCount,
      occurrenceCount,
      attendanceCount,
      chapterCount,
      assessmentCount,
      eventCount,
      taskCount,
      adjustmentCount,
      noteCount,
    }
  })

  // Permanently delete a subject and all its dependent rows
  ipcMain.handle('subjects:purge', (_e, id: number) => {
    validatePositiveInt(id, 'subject id')

    const subject = db()
      .prepare(`SELECT id, semester_id FROM subjects WHERE id = ?`)
      .get(id) as { id: number; semester_id: number } | undefined
    if (!subject) throw new Error('Subject not found')

    const semState = db()
      .prepare(`SELECT is_grades_locked FROM semesters WHERE id = ?`)
      .get(subject.semester_id) as { is_grades_locked: number } | undefined
    if (semState?.is_grades_locked === 1) {
      throw new Error(
        'Semester grades are finalized; unlock the semester in Grades before permanently deleting subjects'
      )
    }

    const purgeTx = db().transaction(() => {
      // Preserve historical notes by explicitly detaching subject and chapter links
      db().prepare(`UPDATE notes SET subject_id = NULL, chapter_id = NULL WHERE subject_id = ?`).run(id)
      db().prepare(`DELETE FROM attendance_adjustment_audit WHERE subject_id = ?`).run(id)
      db().prepare(`DELETE FROM attendance_adjustments WHERE subject_id = ?`).run(id)
      db().prepare(`DELETE FROM tasks WHERE subject_id = ?`).run(id)
      db().prepare(`DELETE FROM academic_events WHERE subject_id = ?`).run(id)
      db().prepare(`DELETE FROM attendance WHERE subject_id = ?`).run(id)
      db().prepare(`DELETE FROM assessments WHERE subject_id = ?`).run(id)
      db().prepare(`DELETE FROM class_occurrences WHERE subject_id = ?`).run(id)
      db().prepare(`DELETE FROM timetable_slots WHERE subject_id = ?`).run(id)
      db().prepare(`DELETE FROM chapters WHERE subject_id = ?`).run(id)
      db().prepare(`DELETE FROM subjects WHERE id = ?`).run(id)
    })

    purgeTx()
    return { ok: true }
  })
}
