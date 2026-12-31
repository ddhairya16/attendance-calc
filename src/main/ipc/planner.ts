import { ipcMain } from 'electron'
import type Database from 'better-sqlite3'
import { getDb } from '../db/database'
import { isValidDateStr } from '../../shared/dateUtils'
import { validatePositiveInt } from '../repositories/timetableRepo'
import type {
  AcademicEvent,
  AcademicEventType,
  AcademicTask,
  TaskPriority,
  TaskStatus,
  UpsertAcademicEventPayload,
  UpsertAcademicTaskPayload,
} from '../../shared/types'

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/
const VALID_EVENT_TYPES = new Set<AcademicEventType>(['exam', 'deadline', 'personal'])
const VALID_PRIORITIES = new Set<TaskPriority>(['low', 'medium', 'high'])
const VALID_TASK_STATUSES = new Set<TaskStatus>(['todo', 'done'])

function getActiveSemesterId(db: Database.Database): number | null {
  const row = db
    .prepare(
      `SELECT id FROM semesters
       WHERE is_active = 1 AND is_archived = 0
       ORDER BY id DESC LIMIT 1`
    )
    .get() as { id: number } | undefined
  return row ? row.id : null
}

function validateSubjectInSemester(
  db: Database.Database,
  semesterId: number,
  subjectId: unknown
): number | null {
  if (subjectId === undefined || subjectId === null || subjectId === '') return null
  const id = validatePositiveInt(subjectId, 'subject_id')
  const row = db
    .prepare(`SELECT id, semester_id, is_archived FROM subjects WHERE id = ?`)
    .get(id) as { id: number; semester_id: number; is_archived: number } | undefined
  if (!row || row.semester_id !== semesterId) {
    throw new Error('Subject not found in active semester')
  }
  if (row.is_archived !== 0) {
    throw new Error('Cannot link to an archived subject')
  }
  return id
}

function validateOptionalTime(raw: unknown, label: string): string | null {
  if (raw === undefined || raw === null || raw === '') return null
  if (typeof raw !== 'string' || !TIME_RE.test(raw)) {
    throw new Error(`${label} must be in valid HH:MM (24-hour) format`)
  }
  return raw
}

export function registerPlannerHandlers(): void {
  const db = () => getDb()

  // --- Academic Events (Exams, Deadlines, Personal) ---

  ipcMain.handle('events:getAll', () => {
    const semId = getActiveSemesterId(db())
    if (!semId) return []

    return db()
      .prepare(
        `SELECT e.*, s.name as subject_name
         FROM academic_events e
         LEFT JOIN subjects s ON s.id = e.subject_id
         WHERE e.semester_id = ?
         ORDER BY e.date ASC, COALESCE(e.start_time, '99:99') ASC, e.id ASC`
      )
      .all(semId) as AcademicEvent[]
  })

  ipcMain.handle('events:getByDate', (_e, dateStr: string) => {
    if (!isValidDateStr(dateStr)) {
      throw new Error(`Invalid date format: "${dateStr}"`)
    }
    const semId = getActiveSemesterId(db())
    if (!semId) return []

    return db()
      .prepare(
        `SELECT e.*, s.name as subject_name
         FROM academic_events e
         LEFT JOIN subjects s ON s.id = e.subject_id
         WHERE e.semester_id = ? AND e.date = ?
         ORDER BY COALESCE(e.start_time, '99:99') ASC, e.id ASC`
      )
      .all(semId, dateStr) as AcademicEvent[]
  })

  ipcMain.handle('events:getByMonth', (_e, year: number, month: number) => {
    if (!Number.isInteger(year) || year < 1000 || year > 9999 || !Number.isInteger(month) || month < 1 || month > 12) {
      throw new Error('Invalid year or month')
    }
    const semId = getActiveSemesterId(db())
    if (!semId) return []

    const daysInMonth = new Date(year, month, 0).getDate()
    const mm = String(month).padStart(2, '0')
    const startDate = `${year}-${mm}-01`
    const endDate = `${year}-${mm}-${String(daysInMonth).padStart(2, '0')}`

    return db()
      .prepare(
        `SELECT e.*, s.name as subject_name
         FROM academic_events e
         LEFT JOIN subjects s ON s.id = e.subject_id
         WHERE e.semester_id = ? AND e.date BETWEEN ? AND ?
         ORDER BY e.date ASC, COALESCE(e.start_time, '99:99') ASC, e.id ASC`
      )
      .all(semId, startDate, endDate) as AcademicEvent[]
  })

  ipcMain.handle('events:create', (_e, payload: UpsertAcademicEventPayload) => {
    const semId = getActiveSemesterId(db())
    if (!semId) throw new Error('No active semester')

    const title = typeof payload?.title === 'string' ? payload.title.trim() : ''
    if (!title) throw new Error('Event title is required')
    if (!VALID_EVENT_TYPES.has(payload?.event_type)) {
      throw new Error('Invalid event type')
    }
    if (!isValidDateStr(payload?.date)) {
      throw new Error('Invalid event date')
    }

    const startTime = validateOptionalTime(payload?.start_time, 'Start time')
    const endTime = validateOptionalTime(payload?.end_time, 'End time')
    if (startTime && endTime && endTime <= startTime) {
      throw new Error('End time must be after start time')
    }

    const subjectId = validateSubjectInSemester(db(), semId, payload?.subject_id)
    const location =
      typeof payload?.location === 'string' && payload.location.trim()
        ? payload.location.trim()
        : null
    const notes =
      typeof payload?.notes === 'string' && payload.notes.trim() ? payload.notes.trim() : null
    const isCompleted = payload?.is_completed ? 1 : 0
    const nowIso = new Date().toISOString()

    const res = db()
      .prepare(
        `INSERT INTO academic_events (
           semester_id, subject_id, title, event_type, date,
           start_time, end_time, location, notes, is_completed, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        semId,
        subjectId,
        title,
        payload.event_type,
        payload.date,
        startTime,
        endTime,
        location,
        notes,
        isCompleted,
        nowIso
      )

    return { id: Number(res.lastInsertRowid) }
  })

  ipcMain.handle('events:update', (_e, id: number, payload: Partial<UpsertAcademicEventPayload>) => {
    validatePositiveInt(id, 'event id')
    const current = db()
      .prepare(`SELECT * FROM academic_events WHERE id = ?`)
      .get(id) as AcademicEvent | undefined
    if (!current) throw new Error('Event not found')

    const title =
      payload.title !== undefined
        ? typeof payload.title === 'string'
          ? payload.title.trim()
          : ''
        : current.title
    if (!title) throw new Error('Event title is required')

    const eventType = payload.event_type ?? current.event_type
    if (!VALID_EVENT_TYPES.has(eventType)) {
      throw new Error('Invalid event type')
    }

    const date = payload.date ?? current.date
    if (!isValidDateStr(date)) {
      throw new Error('Invalid event date')
    }

    const startTime =
      payload.start_time !== undefined
        ? validateOptionalTime(payload.start_time, 'Start time')
        : current.start_time
    const endTime =
      payload.end_time !== undefined
        ? validateOptionalTime(payload.end_time, 'End time')
        : current.end_time
    if (startTime && endTime && endTime <= startTime) {
      throw new Error('End time must be after start time')
    }

    const subjectId =
      payload.subject_id !== undefined
        ? validateSubjectInSemester(db(), current.semester_id, payload.subject_id)
        : current.subject_id
    const location =
      payload.location !== undefined
        ? typeof payload.location === 'string' && payload.location.trim()
          ? payload.location.trim()
          : null
        : current.location
    const notes =
      payload.notes !== undefined
        ? typeof payload.notes === 'string' && payload.notes.trim()
          ? payload.notes.trim()
          : null
        : current.notes
    const isCompleted =
      payload.is_completed !== undefined ? (payload.is_completed ? 1 : 0) : current.is_completed

    db()
      .prepare(
        `UPDATE academic_events
         SET subject_id = ?, title = ?, event_type = ?, date = ?,
             start_time = ?, end_time = ?, location = ?, notes = ?, is_completed = ?
         WHERE id = ?`
      )
      .run(subjectId, title, eventType, date, startTime, endTime, location, notes, isCompleted, id)

    return { ok: true }
  })

  ipcMain.handle('events:toggleComplete', (_e, id: number) => {
    validatePositiveInt(id, 'event id')
    const current = db()
      .prepare(`SELECT id, is_completed FROM academic_events WHERE id = ?`)
      .get(id) as { id: number; is_completed: number } | undefined
    if (!current) throw new Error('Event not found')

    const next = current.is_completed === 1 ? 0 : 1
    db().prepare(`UPDATE academic_events SET is_completed = ? WHERE id = ?`).run(next, id)
    return { ok: true, is_completed: next }
  })

  ipcMain.handle('events:delete', (_e, id: number) => {
    validatePositiveInt(id, 'event id')
    const existing = db().prepare(`SELECT id FROM academic_events WHERE id = ?`).get(id)
    if (!existing) throw new Error('Event not found')
    db().prepare(`DELETE FROM academic_events WHERE id = ?`).run(id)
    return { ok: true }
  })

  // --- Academic Tasks ---

  ipcMain.handle('tasks:getAll', () => {
    const semId = getActiveSemesterId(db())
    if (!semId) return []

    return db()
      .prepare(
        `SELECT t.*, s.name as subject_name, e.title as event_title
         FROM tasks t
         LEFT JOIN subjects s ON s.id = t.subject_id
         LEFT JOIN academic_events e ON e.id = t.event_id
         WHERE t.semester_id = ?
         ORDER BY
           CASE WHEN t.status = 'todo' THEN 0 ELSE 1 END ASC,
           CASE WHEN t.due_date IS NULL THEN 1 ELSE 0 END ASC,
           t.due_date ASC,
           CASE t.priority WHEN 'high' THEN 0 WHEN 'medium' THEN 1 ELSE 2 END ASC,
           t.id DESC`
      )
      .all(semId) as AcademicTask[]
  })

  ipcMain.handle('tasks:create', (_e, payload: UpsertAcademicTaskPayload) => {
    const semId = getActiveSemesterId(db())
    if (!semId) throw new Error('No active semester')

    const title = typeof payload?.title === 'string' ? payload.title.trim() : ''
    if (!title) throw new Error('Task title is required')

    const dueDate =
      payload?.due_date !== undefined && payload?.due_date !== null && payload?.due_date !== ''
        ? (() => {
            if (!isValidDateStr(payload.due_date)) throw new Error('Invalid task due date')
            return payload.due_date
          })()
        : null

    const priority: TaskPriority = payload?.priority ?? 'medium'
    if (!VALID_PRIORITIES.has(priority)) throw new Error('Invalid task priority')

    const status: TaskStatus = payload?.status ?? 'todo'
    if (!VALID_TASK_STATUSES.has(status)) throw new Error('Invalid task status')

    const subjectId = validateSubjectInSemester(db(), semId, payload?.subject_id)
    let eventId: number | null = null
    if (payload?.event_id !== undefined && payload?.event_id !== null) {
      eventId = validatePositiveInt(payload.event_id, 'event_id')
      const ev = db()
        .prepare(`SELECT id, semester_id FROM academic_events WHERE id = ?`)
        .get(eventId) as { id: number; semester_id: number } | undefined
      if (!ev || ev.semester_id !== semId) {
        throw new Error('Linked event not found in active semester')
      }
    }

    const notes =
      typeof payload?.notes === 'string' && payload.notes.trim() ? payload.notes.trim() : null
    const nowIso = new Date().toISOString()
    const completedAt = status === 'done' ? nowIso : null

    const res = db()
      .prepare(
        `INSERT INTO tasks (
           semester_id, subject_id, event_id, title, due_date,
           priority, status, notes, completed_at, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(semId, subjectId, eventId, title, dueDate, priority, status, notes, completedAt, nowIso)

    return { id: Number(res.lastInsertRowid) }
  })

  ipcMain.handle('tasks:update', (_e, id: number, payload: Partial<UpsertAcademicTaskPayload>) => {
    validatePositiveInt(id, 'task id')
    const current = db().prepare(`SELECT * FROM tasks WHERE id = ?`).get(id) as AcademicTask | undefined
    if (!current) throw new Error('Task not found')

    const title =
      payload.title !== undefined
        ? typeof payload.title === 'string'
          ? payload.title.trim()
          : ''
        : current.title
    if (!title) throw new Error('Task title is required')

    const dueDate =
      payload.due_date !== undefined
        ? payload.due_date === null || payload.due_date === ''
          ? null
          : (() => {
              if (!isValidDateStr(payload.due_date)) throw new Error('Invalid task due date')
              return payload.due_date
            })()
        : current.due_date

    const priority = payload.priority ?? current.priority
    if (!VALID_PRIORITIES.has(priority)) throw new Error('Invalid task priority')

    const status = payload.status ?? current.status
    if (!VALID_TASK_STATUSES.has(status)) throw new Error('Invalid task status')

    const subjectId =
      payload.subject_id !== undefined
        ? validateSubjectInSemester(db(), current.semester_id, payload.subject_id)
        : current.subject_id

    let eventId = current.event_id
    if (payload.event_id !== undefined) {
      if (payload.event_id === null) {
        eventId = null
      } else {
        eventId = validatePositiveInt(payload.event_id, 'event_id')
        const ev = db()
          .prepare(`SELECT id, semester_id FROM academic_events WHERE id = ?`)
          .get(eventId) as { id: number; semester_id: number } | undefined
        if (!ev || ev.semester_id !== current.semester_id) {
          throw new Error('Linked event not found in semester')
        }
      }
    }

    const notes =
      payload.notes !== undefined
        ? typeof payload.notes === 'string' && payload.notes.trim()
          ? payload.notes.trim()
          : null
        : current.notes

    const completedAt =
      status === 'done'
        ? current.status === 'done' && current.completed_at
          ? current.completed_at
          : new Date().toISOString()
        : null

    db()
      .prepare(
        `UPDATE tasks
         SET subject_id = ?, event_id = ?, title = ?, due_date = ?,
             priority = ?, status = ?, notes = ?, completed_at = ?
         WHERE id = ?`
      )
      .run(subjectId, eventId, title, dueDate, priority, status, notes, completedAt, id)

    return { ok: true }
  })

  ipcMain.handle('tasks:toggleStatus', (_e, id: number) => {
    validatePositiveInt(id, 'task id')
    const current = db()
      .prepare(`SELECT id, status FROM tasks WHERE id = ?`)
      .get(id) as { id: number; status: TaskStatus } | undefined
    if (!current) throw new Error('Task not found')

    const nextStatus: TaskStatus = current.status === 'done' ? 'todo' : 'done'
    const completedAt = nextStatus === 'done' ? new Date().toISOString() : null
    db()
      .prepare(`UPDATE tasks SET status = ?, completed_at = ? WHERE id = ?`)
      .run(nextStatus, completedAt, id)

    return { ok: true, status: nextStatus }
  })

  ipcMain.handle('tasks:delete', (_e, id: number) => {
    validatePositiveInt(id, 'task id')
    const existing = db().prepare(`SELECT id FROM tasks WHERE id = ?`).get(id)
    if (!existing) throw new Error('Task not found')
    db().prepare(`DELETE FROM tasks WHERE id = ?`).run(id)
    return { ok: true }
  })
}
