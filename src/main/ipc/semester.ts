import { ipcMain } from 'electron'
import { getDb } from '../db/database'
import { isValidDateStr } from '../../shared/dateUtils'
import type {
  CreateSemesterPayload,
  DayOfWeek,
  Semester,
  SetupPayload,
  Subject,
  TimetableSlot,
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
    fields.requirement < 1 ||
    fields.requirement > 100
  ) {
    throw new Error('Requirement must be between 1 and 100')
  }

  return {
    semesterName,
    startDate: fields.startDate,
    endDate: fields.endDate,
    workingDays,
    requirement: fields.requirement,
  }
}

export function registerSemesterHandlers(): void {
  const db = () => getDb()

  // Check if setup is complete
  ipcMain.handle('semester:isSetup', () => {
    const row = db()
      .prepare(`SELECT id FROM semesters WHERE is_active = 1 LIMIT 1`)
      .get()
    return !!row
  })

  // Complete first-run setup
  ipcMain.handle('semester:setup', (_e, payload: SetupPayload) => {
    const valid = validateSemesterFields(payload)

    const createSemester = db().transaction(() => {
      db().prepare(`UPDATE semesters SET is_active = 0`).run()

      const result = db()
        .prepare(
          `INSERT INTO semesters (name, start_date, end_date, working_days, requirement, is_active)
           VALUES (?, ?, ?, ?, ?, 1)`
        )
        .run(
          valid.semesterName,
          valid.startDate,
          valid.endDate,
          JSON.stringify(valid.workingDays),
          valid.requirement
        )

      const newId = Number(result.lastInsertRowid)
      db().prepare(`DELETE FROM app_meta WHERE key = ?`).run(`last_opened_${newId}`)
      return newId
    })

    const id = createSemester()
    return { id }
  })

  // Create a new semester while preserving existing semesters (optionally copying subjects & timetable slots)
  ipcMain.handle('semester:create', (_e, payload: CreateSemesterPayload) => {
    const valid = validateSemesterFields(payload)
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

      const result = db()
        .prepare(
          `INSERT INTO semesters (name, start_date, end_date, working_days, requirement, is_active)
           VALUES (?, ?, ?, ?, ?, 1)`
        )
        .run(
          valid.semesterName,
          valid.startDate,
          valid.endDate,
          JSON.stringify(valid.workingDays),
          valid.requirement
        )

      const newSemesterId = Number(result.lastInsertRowid)

      if (copyFromSemesterId !== null) {
        const sourceSubjects = db()
          .prepare(`SELECT * FROM subjects WHERE semester_id = ? ORDER BY id ASC`)
          .all(copyFromSemesterId) as Subject[]

        const subjectIdMap = new Map<number, number>()
        const insertSubject = db().prepare(
          `INSERT INTO subjects (semester_id, name, has_lecture, has_practical, has_tutorial)
           VALUES (?, ?, ?, ?, ?)`
        )

        for (const subject of sourceSubjects) {
          const r = insertSubject.run(
            newSemesterId,
            subject.name,
            subject.has_lecture,
            subject.has_practical,
            subject.has_tutorial
          )
          subjectIdMap.set(subject.id, Number(r.lastInsertRowid))
        }

        const sourceSlots = db()
          .prepare(
            `SELECT ts.* FROM timetable_slots ts
             JOIN subjects s ON s.id = ts.subject_id
             WHERE s.semester_id = ?
             ORDER BY ts.id ASC`
          )
          .all(copyFromSemesterId) as TimetableSlot[]

        const insertSlot = db().prepare(
          `INSERT INTO timetable_slots (subject_id, type, day, start_time, end_time)
           VALUES (?, ?, ?, ?, ?)`
        )

        for (const slot of sourceSlots) {
          const newSubjectId = subjectIdMap.get(slot.subject_id)
          if (!newSubjectId) continue
          insertSlot.run(newSubjectId, slot.type, slot.day, slot.start_time, slot.end_time)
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
      .prepare(`SELECT * FROM semesters WHERE is_active = 1 ORDER BY id DESC LIMIT 1`)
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

    db()
      .prepare(
        `UPDATE semesters
         SET name = ?, start_date = ?, end_date = ?, working_days = ?, requirement = ?
         WHERE id = ?`
      )
      .run(
        valid.semesterName,
        valid.startDate,
        valid.endDate,
        JSON.stringify(valid.workingDays),
        valid.requirement,
        id
      )

    return { ok: true }
  })

  // Switch active semester
  ipcMain.handle('semester:setActive', (_e, id: number) => {
    const exists = db().prepare(`SELECT id FROM semesters WHERE id = ?`).get(id)
    if (!exists) throw new Error('Semester not found')

    const switchActive = db().transaction(() => {
      db().prepare(`UPDATE semesters SET is_active = 0`).run()
      db().prepare(`UPDATE semesters SET is_active = 1 WHERE id = ?`).run(id)
    })

    switchActive()
    return { ok: true }
  })
}
