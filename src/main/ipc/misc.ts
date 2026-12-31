import { randomUUID } from 'crypto'
import fs from 'fs'
import { ipcMain, shell } from 'electron'
import { getDb } from '../db/database'
import { getBackupsDir, listBackups, restoreBackup } from '../db/backup'
import { validatePositiveInt } from '../repositories/timetableRepo'
import { isValidDateStr } from '../../shared/dateUtils'
import type {
  AcademicEvent,
  AcademicTask,
  Assessment,
  AttendanceAdjustment,
  AttendanceRecord,
  Chapter,
  ClassOccurrence,
  ComponentType,
  DayOfWeek,
  ExportData,
  Holiday,
  Note,
  Subject,
  TimetableSlot,
} from '../../shared/types'

const VALID_DAYS = new Set<DayOfWeek>(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'])
const VALID_COMPONENT_TYPES = new Set<ComponentType>(['Lecture', 'Practical', 'Tutorial'])
const VALID_HOLIDAY_TYPES = new Set<Holiday['type']>(['full_day', 'range', 'vacation'])
const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/

function validateImportPayload(data: unknown): {
  semesterName: string
  startDate: string
  endDate: string
  workingDays: DayOfWeek[]
  requirement: number
  subjects: Subject[]
  slots: TimetableSlot[]
  holidays: Holiday[]
  chapters: Chapter[]
  notes: Note[]
  standaloneNotes: Note[]
} {
  if (!data || typeof data !== 'object') {
    throw new Error('Invalid import payload')
  }

  const raw = data as Partial<ExportData>
  if (!raw.semester || typeof raw.semester !== 'object') {
    throw new Error('Missing semester in import data')
  }

  const semesterName =
    typeof raw.semester.name === 'string' ? raw.semester.name.trim() : ''
  if (!semesterName) {
    throw new Error('Semester name is required in import data')
  }

  const startDate = raw.semester.start_date
  const endDate = raw.semester.end_date
  if (!isValidDateStr(startDate) || !isValidDateStr(endDate) || endDate <= startDate) {
    throw new Error('Invalid semester start/end dates in import data')
  }

  let parsedWorkingDays: unknown = raw.semester.working_days
  if (typeof parsedWorkingDays === 'string') {
    try {
      parsedWorkingDays = JSON.parse(parsedWorkingDays)
    } catch {
      throw new Error('Invalid working_days JSON in import data')
    }
  }
  if (!Array.isArray(parsedWorkingDays)) {
    throw new Error('Invalid working_days in import data')
  }
  const workingDays = Array.from(new Set(parsedWorkingDays as DayOfWeek[])).filter((d) =>
    VALID_DAYS.has(d)
  )
  if (workingDays.length === 0) {
    throw new Error('At least one valid working day is required in import data')
  }

  const requirement = raw.semester.requirement
  if (
    typeof requirement !== 'number' ||
    !Number.isFinite(requirement) ||
    requirement < 0 ||
    requirement > 100
  ) {
    throw new Error('Requirement must be between 0 and 100 in import data')
  }

  if (!Array.isArray(raw.subjects)) {
    throw new Error('Invalid subjects list in import data')
  }
  const seenSubjectIds = new Set<number>()
  for (const subject of raw.subjects) {
    if (
      !subject ||
      typeof subject !== 'object' ||
      typeof subject.id !== 'number' ||
      !Number.isFinite(subject.id) ||
      typeof subject.name !== 'string' ||
      !subject.name.trim()
    ) {
      throw new Error('Every imported subject must have a valid id and name')
    }
    if (!subject.has_lecture && !subject.has_practical && !subject.has_tutorial) {
      throw new Error('Every imported subject must have at least one component enabled')
    }
    for (const reqField of [
      subject.requirement_override,
      subject.lecture_requirement,
      subject.practical_requirement,
      subject.tutorial_requirement,
    ]) {
      if (
        reqField !== undefined &&
        reqField !== null &&
        (typeof reqField !== 'number' || !Number.isFinite(reqField) || reqField < 0 || reqField > 100)
      ) {
        throw new Error('Subject requirement overrides must be between 0 and 100 in import data')
      }
    }
    if (seenSubjectIds.has(subject.id)) {
      throw new Error(`Duplicate subject id in import data: ${subject.id}`)
    }
    seenSubjectIds.add(subject.id)
  }

  if (!Array.isArray(raw.slots)) {
    throw new Error('Invalid slots list in import data')
  }
  for (const slot of raw.slots) {
    if (
      !slot ||
      typeof slot !== 'object' ||
      typeof slot.subject_id !== 'number' ||
      !Number.isFinite(slot.subject_id) ||
      !VALID_COMPONENT_TYPES.has(slot.type) ||
      !VALID_DAYS.has(slot.day) ||
      typeof slot.start_time !== 'string' ||
      typeof slot.end_time !== 'string' ||
      !TIME_RE.test(slot.start_time) ||
      !TIME_RE.test(slot.end_time) ||
      slot.end_time <= slot.start_time
    ) {
      throw new Error('Invalid timetable slot in import data')
    }
  }

  const holidays = raw.holidays ?? []
  if (!Array.isArray(holidays)) {
    throw new Error('Invalid holidays list in import data')
  }
  for (const h of holidays) {
    if (
      !h ||
      typeof h !== 'object' ||
      typeof h.name !== 'string' ||
      !h.name.trim() ||
      !isValidDateStr(h.start_date) ||
      !isValidDateStr(h.end_date) ||
      h.end_date < h.start_date ||
      !VALID_HOLIDAY_TYPES.has(h.type)
    ) {
      throw new Error('Invalid holiday entry in import data')
    }
  }

  const chapters = raw.chapters ?? []
  if (!Array.isArray(chapters)) {
    throw new Error('Invalid chapters list in import data')
  }
  for (const c of chapters) {
    const validRating =
      c?.rating === undefined ||
      c?.rating === null ||
      (typeof c.rating === 'number' && Number.isInteger(c.rating) && c.rating >= 1 && c.rating <= 5)
    const validSortOrder =
      c?.sort_order === undefined || (typeof c.sort_order === 'number' && Number.isInteger(c.sort_order))
    const validUpdatedAt =
      c?.updated_at === undefined || c?.updated_at === null || typeof c.updated_at === 'string'

    if (
      !c ||
      typeof c !== 'object' ||
      typeof c.subject_id !== 'number' ||
      !Number.isFinite(c.subject_id) ||
      typeof c.name !== 'string' ||
      !c.name.trim() ||
      !validRating ||
      !validSortOrder ||
      !validUpdatedAt
    ) {
      throw new Error('Invalid chapter entry in import data')
    }
  }

  const validateNotesArray = (arr: unknown, label: string): Note[] => {
    if (arr === undefined) return []
    if (!Array.isArray(arr)) {
      throw new Error(`Invalid ${label} list in import data`)
    }
    for (const n of arr) {
      if (
        !n ||
        typeof n !== 'object' ||
        typeof n.title !== 'string' ||
        typeof n.content !== 'string' ||
        (n.public_id !== undefined && n.public_id !== null && typeof n.public_id !== 'string') ||
        (n.subject_id !== undefined && n.subject_id !== null && (typeof n.subject_id !== 'number' || !Number.isFinite(n.subject_id))) ||
        (n.chapter_id !== undefined && n.chapter_id !== null && (typeof n.chapter_id !== 'number' || !Number.isFinite(n.chapter_id))) ||
        (n.archived_at !== undefined && n.archived_at !== null && typeof n.archived_at !== 'string') ||
        (n.created_at !== undefined && typeof n.created_at !== 'string') ||
        (n.updated_at !== undefined && typeof n.updated_at !== 'string')
      ) {
        throw new Error(`Invalid note entry in ${label} import data`)
      }
    }
    return arr as Note[]
  }

  const notes = validateNotesArray(raw.notes, 'notes')
  const standaloneNotes = validateNotesArray(raw.standaloneNotes, 'standaloneNotes')

  return {
    semesterName,
    startDate,
    endDate,
    workingDays,
    requirement,
    subjects: raw.subjects,
    slots: raw.slots,
    holidays,
    chapters,
    notes,
    standaloneNotes,
  }
}

export function registerMiscHandlers(): void {
  const db = () => getDb()

  // Backups
  ipcMain.handle('backups:list', () => listBackups())
  ipcMain.handle('backups:restore', async (_e, filename: string) => {
    await restoreBackup(filename)
    return { ok: true }
  })
  ipcMain.handle('backups:openFolder', () => {
    const dir = getBackupsDir()
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true })
    }
    shell.openPath(dir)
    return { ok: true }
  })

  // Theme
  ipcMain.handle('settings:getTheme', () => {
    const row = db()
      .prepare(`SELECT value FROM app_meta WHERE key = 'theme'`)
      .get() as { value: string } | undefined
    return row?.value === 'dark' ? 'dark' : 'light'
  })

  ipcMain.handle('settings:setTheme', (_e, theme: 'light' | 'dark') => {
    if (theme !== 'light' && theme !== 'dark') {
      throw new Error('Invalid theme')
    }
    db()
      .prepare(`INSERT OR REPLACE INTO app_meta (key, value) VALUES ('theme', ?)`)
      .run(theme)
    return { ok: true }
  })

  // Export all data as JSON (for a specific semesterId if provided, or active semester)
  ipcMain.handle('data:export', (_e, semesterId?: number) => {
    let semesterData: Record<string, unknown> & { id: number }

    if (semesterId !== undefined && semesterId !== null) {
      validatePositiveInt(semesterId, 'semester id')
      const found = db()
        .prepare(`SELECT * FROM semesters WHERE id = ?`)
        .get(semesterId) as (Record<string, unknown> & { id: number }) | undefined
      if (!found) throw new Error('Semester not found')
      semesterData = found
    } else {
      const active = db()
        .prepare(`SELECT * FROM semesters WHERE is_active = 1 AND is_archived = 0 ORDER BY id DESC LIMIT 1`)
        .get() as (Record<string, unknown> & { id: number }) | undefined
      if (!active) throw new Error('No active semester')
      semesterData = active
    }

    const targetSemId = semesterData.id

    const subjects = db()
      .prepare(`SELECT * FROM subjects WHERE semester_id = ?`)
      .all(targetSemId) as Subject[]

    const slots = db()
      .prepare(
        `SELECT ts.* FROM timetable_slots ts
         JOIN subjects s ON s.id = ts.subject_id
         WHERE s.semester_id = ?`
      )
      .all(targetSemId) as TimetableSlot[]

    const attendance = db()
      .prepare(`SELECT a.* FROM attendance a WHERE a.semester_id = ?`)
      .all(targetSemId) as AttendanceRecord[]

    const holidays = db()
      .prepare(`SELECT * FROM holidays WHERE semester_id = ?`)
      .all(targetSemId) as Holiday[]

    const chapters = db()
      .prepare(
        `SELECT c.* FROM chapters c
         JOIN subjects s ON s.id = c.subject_id
         WHERE s.semester_id = ?
         ORDER BY c.subject_id ASC, c.sort_order ASC, c.id ASC`
      )
      .all(targetSemId) as Chapter[]

    const classOccurrences = db()
      .prepare(
        `SELECT * FROM class_occurrences
         WHERE semester_id = ?
         ORDER BY date ASC, start_time ASC, id ASC`
      )
      .all(targetSemId) as ClassOccurrence[]

    const assessments = db()
      .prepare(
        `SELECT * FROM assessments
         WHERE semester_id = ?
         ORDER BY subject_id ASC, sort_order ASC, id ASC`
      )
      .all(targetSemId) as Assessment[]

    const events = db()
      .prepare(
        `SELECT * FROM academic_events
         WHERE semester_id = ?
         ORDER BY date ASC, id ASC`
      )
      .all(targetSemId) as AcademicEvent[]

    const tasks = db()
      .prepare(
        `SELECT * FROM tasks
         WHERE semester_id = ?
         ORDER BY id ASC`
      )
      .all(targetSemId) as AcademicTask[]

    const adjustments = db()
      .prepare(
        `SELECT * FROM attendance_adjustments
         WHERE semester_id = ?
         ORDER BY start_date ASC, id ASC`
      )
      .all(targetSemId) as AttendanceAdjustment[]

    const notes = db()
      .prepare(
        `SELECT * FROM notes
         WHERE semester_id = ?
         ORDER BY updated_at DESC, id ASC`
      )
      .all(targetSemId) as Note[]

    const standaloneNotes =
      semesterId === undefined || semesterId === null
        ? (db()
            .prepare(
              `SELECT * FROM notes
               WHERE semester_id IS NULL
               ORDER BY updated_at DESC, id ASC`
            )
            .all() as Note[])
        : undefined

    const exportData: ExportData = {
      version: '1.0.0',
      exportedAt: new Date().toISOString(),
      semester: semesterData as unknown as ExportData['semester'],
      subjects,
      slots,
      attendance,
      holidays,
      chapters,
      classOccurrences,
      assessments,
      events,
      tasks,
      adjustments,
      notes,
      ...(standaloneNotes !== undefined ? { standaloneNotes } : {}),
    }

    return exportData
  })

  // Import data from JSON (subjects + slots + holidays + settings, not attendance)
  ipcMain.handle('data:importTemplate', (_e, data: ExportData) => {
    const valid = validateImportPayload(data)

    const runImport = db().transaction(() => {
      db().prepare(`UPDATE semesters SET is_active = 0`).run()

      const semResult = db()
        .prepare(
          `INSERT INTO semesters (name, start_date, end_date, working_days, requirement, is_active, is_archived)
           VALUES (?, ?, ?, ?, ?, 1, 0)`
        )
        .run(
          valid.semesterName,
          valid.startDate,
          valid.endDate,
          JSON.stringify(valid.workingDays),
          valid.requirement
        )

      const newSemesterId = Number(semResult.lastInsertRowid)
      db().prepare(`DELETE FROM app_meta WHERE key = ?`).run(`last_opened_${newSemesterId}`)
      const subjectIdMap = new Map<number, number>()

      const insertSubject = db().prepare(
        `INSERT INTO subjects (
           semester_id, name, has_lecture, has_practical, has_tutorial,
           requirement_override, lecture_requirement, practical_requirement, tutorial_requirement,
           is_archived
         )
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`
      )

      for (const subject of valid.subjects) {
        if (subject.is_archived === 1) continue
        const hasLecture = subject.has_lecture ? 1 : 0
        const hasPractical = subject.has_practical ? 1 : 0
        const hasTutorial = subject.has_tutorial ? 1 : 0
        const r = insertSubject.run(
          newSemesterId,
          subject.name.trim(),
          hasLecture,
          hasPractical,
          hasTutorial,
          subject.requirement_override ?? null,
          subject.lecture_requirement ?? null,
          subject.practical_requirement ?? null,
          subject.tutorial_requirement ?? null
        )
        subjectIdMap.set(subject.id, Number(r.lastInsertRowid))
      }

      const insertSlot = db().prepare(
        `INSERT INTO timetable_slots (
           subject_id, type, day, start_time, end_time,
           schedule_group_id, version, effective_from, effective_to, is_archived
         ) VALUES (?, ?, ?, ?, ?, ?, 1, NULL, NULL, 0)`
      )

      for (const slot of valid.slots) {
        if (slot.is_archived === 1) continue
        const newSubjectId = subjectIdMap.get(slot.subject_id)
        if (!newSubjectId) continue
        insertSlot.run(newSubjectId, slot.type, slot.day, slot.start_time, slot.end_time, randomUUID())
      }

      const insertHoliday = db().prepare(
        `INSERT INTO holidays (semester_id, start_date, end_date, name, type)
         VALUES (?, ?, ?, ?, ?)`
      )

      for (const holiday of valid.holidays) {
        insertHoliday.run(
          newSemesterId,
          holiday.start_date,
          holiday.end_date,
          holiday.name.trim(),
          holiday.type
        )
      }

      const insertChapter = db().prepare(
        `INSERT INTO chapters (subject_id, name, rating, sort_order, updated_at)
         VALUES (?, ?, ?, ?, ?)`
      )
      const nextSortBySubject = new Map<number, number>()
      const chapterIdMap = new Map<number, number>()

      for (const chapter of valid.chapters) {
        const newSubjectId = subjectIdMap.get(chapter.subject_id)
        if (!newSubjectId) continue

        const fallbackSort = nextSortBySubject.get(newSubjectId) ?? 0
        const sortOrder =
          typeof chapter.sort_order === 'number' ? chapter.sort_order : fallbackSort
        nextSortBySubject.set(newSubjectId, Math.max(fallbackSort, sortOrder) + 1)

        const rating = chapter.rating === undefined ? null : chapter.rating
        const updatedAt =
          rating === null
            ? null
            : typeof chapter.updated_at === 'string' && chapter.updated_at
              ? chapter.updated_at
              : new Date().toISOString()

        const chRes = insertChapter.run(newSubjectId, chapter.name.trim(), rating, sortOrder, updatedAt)
        if (typeof chapter.id === 'number' && Number.isFinite(chapter.id)) {
          chapterIdMap.set(chapter.id, Number(chRes.lastInsertRowid))
        }
      }

      const nowIso = new Date().toISOString()
      const hasPublicIdStmt = db().prepare(`SELECT 1 FROM notes WHERE public_id = ?`)
      const insertNote = db().prepare(
        `INSERT INTO notes (
           public_id, title, content, semester_id, subject_id, chapter_id,
           archived_at, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )

      const resolveImportedPublicId = (rawPublicId: unknown): string => {
        if (typeof rawPublicId === 'string' && rawPublicId.trim()) {
          const candidate = rawPublicId.trim()
          if (!hasPublicIdStmt.get(candidate)) return candidate
        }
        return randomUUID()
      }

      for (const note of valid.notes) {
        const remappedSubjectId =
          typeof note.subject_id === 'number' ? (subjectIdMap.get(note.subject_id) ?? null) : null
        const remappedChapterId =
          remappedSubjectId !== null && typeof note.chapter_id === 'number'
            ? (chapterIdMap.get(note.chapter_id) ?? null)
            : null
        const createdAt =
          typeof note.created_at === 'string' && note.created_at ? note.created_at : nowIso
        const updatedAt =
          typeof note.updated_at === 'string' && note.updated_at ? note.updated_at : createdAt
        const archivedAt =
          typeof note.archived_at === 'string' && note.archived_at ? note.archived_at : null

        insertNote.run(
          resolveImportedPublicId(note.public_id),
          note.title.trim(),
          note.content,
          newSemesterId,
          remappedSubjectId,
          remappedChapterId,
          archivedAt,
          createdAt,
          updatedAt
        )
      }

      for (const note of valid.standaloneNotes) {
        const candidatePid =
          typeof note.public_id === 'string' && note.public_id.trim() ? note.public_id.trim() : null
        if (candidatePid && hasPublicIdStmt.get(candidatePid)) {
          continue
        }
        const createdAt =
          typeof note.created_at === 'string' && note.created_at ? note.created_at : nowIso
        const updatedAt =
          typeof note.updated_at === 'string' && note.updated_at ? note.updated_at : createdAt
        const archivedAt =
          typeof note.archived_at === 'string' && note.archived_at ? note.archived_at : null

        insertNote.run(
          candidatePid ?? randomUUID(),
          note.title.trim(),
          note.content,
          null,
          null,
          null,
          archivedAt,
          createdAt,
          updatedAt
        )
      }

      return newSemesterId
    })

    const semesterId = runImport()
    return { ok: true, semesterId }
  })
}
