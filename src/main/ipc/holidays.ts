import { ipcMain } from 'electron'
import { getDb } from '../db/database'
import { addDaysToDateStr, isValidDateStr, toLocalDateStr } from '../../shared/dateUtils'
import { validatePositiveInt } from '../repositories/timetableRepo'
import { runAutoAttendanceForRange } from '../services/attendanceEngine'
import type { Holiday, HolidayImpactSummary } from '../../shared/types'

const VALID_HOLIDAY_TYPES = new Set<Holiday['type']>(['full_day', 'range', 'vacation'])

interface HolidayPayload {
  startDate: string
  endDate: string
  name: string
  type: Holiday['type']
  confirmRemoveAutoMarked?: boolean
  rebackfillRemovedDates?: boolean
}

interface HolidayPreviewPayload {
  id?: number
  startDate?: string
  endDate?: string
  action: 'create' | 'update' | 'delete'
}

interface SemesterDateBounds {
  id: number
  start_date: string
  end_date: string
  tracking_start_date: string | null
}

function validateHolidayPayload(payload: HolidayPayload): {
  startDate: string
  endDate: string
  name: string
  type: Holiday['type']
} {
  const name = typeof payload?.name === 'string' ? payload.name.trim() : ''
  if (!name) {
    throw new Error('Holiday name is required')
  }
  if (!isValidDateStr(payload?.startDate) || !isValidDateStr(payload?.endDate)) {
    throw new Error('Invalid holiday date(s)')
  }
  if (payload.endDate < payload.startDate) {
    throw new Error('Holiday end date must be on or after start date')
  }
  if (!VALID_HOLIDAY_TYPES.has(payload?.type)) {
    throw new Error('Invalid holiday type')
  }
  return {
    name,
    startDate: payload.startDate,
    endDate: payload.endDate,
    type: payload.type,
  }
}

function getEffectiveTrackingStart(semester: SemesterDateBounds): string {
  return semester.tracking_start_date && semester.tracking_start_date > semester.start_date
    ? semester.tracking_start_date
    : semester.start_date
}

function countAttendanceInRange(
  db: ReturnType<typeof getDb>,
  semesterId: number,
  startDate: string,
  endDate: string
): { autoMarkedCount: number; manualCount: number } {
  const row = db
    .prepare(
      `SELECT
         COALESCE(SUM(CASE WHEN auto_marked = 1 THEN 1 ELSE 0 END), 0) as auto_marked_count,
         COALESCE(SUM(CASE WHEN auto_marked = 0 THEN 1 ELSE 0 END), 0) as manual_count
       FROM attendance
       WHERE semester_id = ?
         AND date BETWEEN ? AND ?
         AND occurrence_id IS NULL`
    )
    .get(semesterId, startDate, endDate) as {
    auto_marked_count: number
    manual_count: number
  }
  return {
    autoMarkedCount: Number(row?.auto_marked_count ?? 0),
    manualCount: Number(row?.manual_count ?? 0),
  }
}

function computeRemovedDates(
  db: ReturnType<typeof getDb>,
  semester: SemesterDateBounds,
  oldRange: { startDate: string; endDate: string },
  newRange: { startDate: string; endDate: string } | null,
  excludeHolidayId: number,
  todayStr: string = toLocalDateStr(new Date())
): string[] {
  const effectiveStart = getEffectiveTrackingStart(semester)
  const lowerBound = oldRange.startDate > effectiveStart ? oldRange.startDate : effectiveStart
  const maxAllowed = semester.end_date < todayStr ? semester.end_date : todayStr
  const upperBound = oldRange.endDate < maxAllowed ? oldRange.endDate : maxAllowed

  if (lowerBound > upperBound) return []

  const otherHolidays = db
    .prepare(
      `SELECT start_date, end_date
       FROM holidays
       WHERE semester_id = ? AND id != ?`
    )
    .all(semester.id, excludeHolidayId) as Array<{ start_date: string; end_date: string }>

  const removed: string[] = []
  let cur = lowerBound
  while (cur <= upperBound) {
    const coveredByNew =
      newRange !== null && cur >= newRange.startDate && cur <= newRange.endDate
    const coveredByOther = otherHolidays.some((h) => h.start_date <= cur && cur <= h.end_date)
    if (!coveredByNew && !coveredByOther) {
      removed.push(cur)
    }
    cur = addDaysToDateStr(cur, 1)
  }
  return removed
}

export function registerHolidayHandlers(): void {
  const db = () => getDb()

  // Get all holidays for active semester
  ipcMain.handle('holidays:getAll', () => {
    const semester = db()
      .prepare(`SELECT id FROM semesters WHERE is_active = 1 AND is_archived = 0 ORDER BY id DESC LIMIT 1`)
      .get() as { id: number } | undefined

    if (!semester) return []

    return db()
      .prepare(`SELECT * FROM holidays WHERE semester_id = ? ORDER BY start_date`)
      .all(semester.id) as Holiday[]
  })

  // Preview impact of creating, updating, or deleting a holiday
  ipcMain.handle(
    'holidays:previewImpact',
    (_e, payload: HolidayPreviewPayload): HolidayImpactSummary => {
      const action = payload?.action
      if (action !== 'create' && action !== 'update' && action !== 'delete') {
        throw new Error('Invalid holiday preview action')
      }

      if (action === 'create') {
        if (!isValidDateStr(payload?.startDate ?? '') || !isValidDateStr(payload?.endDate ?? '')) {
          throw new Error('Invalid holiday date(s)')
        }
        if ((payload.endDate as string) < (payload.startDate as string)) {
          throw new Error('Holiday end date must be on or after start date')
        }

        const semester = db()
          .prepare(`SELECT id FROM semesters WHERE is_active = 1 AND is_archived = 0 ORDER BY id DESC LIMIT 1`)
          .get() as { id: number } | undefined

        if (!semester) throw new Error('No active semester')

        const counts = countAttendanceInRange(
          db(),
          semester.id,
          payload.startDate as string,
          payload.endDate as string
        )
        return {
          autoMarkedCount: counts.autoMarkedCount,
          manualCount: counts.manualCount,
          removedDates: [],
        }
      }

      const id = validatePositiveInt(payload?.id, 'holiday id')
      const existing = db()
        .prepare(`SELECT id, semester_id, start_date, end_date FROM holidays WHERE id = ?`)
        .get(id) as
        | { id: number; semester_id: number; start_date: string; end_date: string }
        | undefined

      if (!existing) throw new Error('Holiday not found')

      const semester = db()
        .prepare(`SELECT id, start_date, end_date, tracking_start_date FROM semesters WHERE id = ?`)
        .get(existing.semester_id) as SemesterDateBounds | undefined

      if (!semester) throw new Error('Semester not found')

      if (action === 'delete') {
        const counts = countAttendanceInRange(
          db(),
          existing.semester_id,
          existing.start_date,
          existing.end_date
        )
        const removedDates = computeRemovedDates(
          db(),
          semester,
          { startDate: existing.start_date, endDate: existing.end_date },
          null,
          existing.id
        )
        return {
          autoMarkedCount: 0,
          manualCount: counts.manualCount,
          removedDates,
        }
      }

      // action === 'update'
      if (!isValidDateStr(payload?.startDate ?? '') || !isValidDateStr(payload?.endDate ?? '')) {
        throw new Error('Invalid holiday date(s)')
      }
      if ((payload.endDate as string) < (payload.startDate as string)) {
        throw new Error('Holiday end date must be on or after start date')
      }

      const startDate = payload.startDate as string
      const endDate = payload.endDate as string
      const counts = countAttendanceInRange(db(), existing.semester_id, startDate, endDate)
      const removedDates = computeRemovedDates(
        db(),
        semester,
        { startDate: existing.start_date, endDate: existing.end_date },
        { startDate, endDate },
        existing.id
      )

      return {
        autoMarkedCount: counts.autoMarkedCount,
        manualCount: counts.manualCount,
        removedDates,
      }
    }
  )

  // Add holiday and remove phantom auto-marked attendance records (requiring confirmation if any exist)
  ipcMain.handle('holidays:create', (_e, payload: HolidayPayload) => {
    const valid = validateHolidayPayload(payload)

    const semester = db()
      .prepare(`SELECT id FROM semesters WHERE is_active = 1 AND is_archived = 0 ORDER BY id DESC LIMIT 1`)
      .get() as { id: number } | undefined

    if (!semester) throw new Error('No active semester')

    const { autoMarkedCount } = countAttendanceInRange(
      db(),
      semester.id,
      valid.startDate,
      valid.endDate
    )

    if (autoMarkedCount > 0 && !payload.confirmRemoveAutoMarked) {
      return {
        ok: false,
        requiresConfirmation: true,
        autoMarkedCount,
      }
    }

    const insertAndCleanup = db().transaction(() => {
      const result = db()
        .prepare(
          `INSERT INTO holidays (semester_id, start_date, end_date, name, type)
           VALUES (?, ?, ?, ?, ?)`
        )
        .run(semester.id, valid.startDate, valid.endDate, valid.name, valid.type)

      db()
        .prepare(
          `DELETE FROM attendance
           WHERE auto_marked = 1
             AND occurrence_id IS NULL
             AND date BETWEEN ? AND ?
             AND semester_id = ?`
        )
        .run(valid.startDate, valid.endDate, semester.id)

      return Number(result.lastInsertRowid)
    })

    const id = insertAndCleanup()
    return { id, ok: true }
  })

  // Update holiday and remove phantom auto-marked attendance records (with optional recovery of shrunk dates)
  ipcMain.handle('holidays:update', (_e, id: number, payload: HolidayPayload) => {
    validatePositiveInt(id, 'holiday id')
    const valid = validateHolidayPayload(payload)

    const existing = db()
      .prepare(`SELECT id, semester_id, start_date, end_date FROM holidays WHERE id = ?`)
      .get(id) as
      | { id: number; semester_id: number; start_date: string; end_date: string }
      | undefined

    if (!existing) throw new Error('Holiday not found')

    const semester = db()
      .prepare(`SELECT id, start_date, end_date, tracking_start_date FROM semesters WHERE id = ?`)
      .get(existing.semester_id) as SemesterDateBounds | undefined

    if (!semester) throw new Error('Semester not found')

    const { autoMarkedCount } = countAttendanceInRange(
      db(),
      existing.semester_id,
      valid.startDate,
      valid.endDate
    )

    if (autoMarkedCount > 0 && !payload.confirmRemoveAutoMarked) {
      return {
        ok: false,
        requiresConfirmation: true,
        autoMarkedCount,
      }
    }

    const removedDates = computeRemovedDates(
      db(),
      semester,
      { startDate: existing.start_date, endDate: existing.end_date },
      { startDate: valid.startDate, endDate: valid.endDate },
      existing.id
    )

    const updateAndCleanup = db().transaction(() => {
      db()
        .prepare(
          `UPDATE holidays
           SET start_date = ?, end_date = ?, name = ?, type = ?
           WHERE id = ?`
        )
        .run(valid.startDate, valid.endDate, valid.name, valid.type, id)

      db()
        .prepare(
          `DELETE FROM attendance
           WHERE auto_marked = 1
             AND occurrence_id IS NULL
             AND date BETWEEN ? AND ?
             AND semester_id = ?`
        )
        .run(valid.startDate, valid.endDate, existing.semester_id)
    })

    updateAndCleanup()

    let rebackfilledCount = 0
    if (payload.rebackfillRemovedDates && removedDates.length > 0) {
      const recovery = runAutoAttendanceForRange(
        existing.semester_id,
        removedDates[0],
        removedDates[removedDates.length - 1]
      )
      rebackfilledCount = recovery.markedCount
    }

    return { ok: true, rebackfilledCount }
  })

  // Delete holiday (with optional explicit re-backfill of newly uncovered dates)
  ipcMain.handle(
    'holidays:delete',
    (_e, id: number, options?: { rebackfillDates?: boolean }) => {
      validatePositiveInt(id, 'holiday id')

      const existing = db()
        .prepare(`SELECT id, semester_id, start_date, end_date FROM holidays WHERE id = ?`)
        .get(id) as
        | { id: number; semester_id: number; start_date: string; end_date: string }
        | undefined

      if (!existing) {
        return { ok: true, rebackfilledCount: 0 }
      }

      const semester = db()
        .prepare(`SELECT id, start_date, end_date, tracking_start_date FROM semesters WHERE id = ?`)
        .get(existing.semester_id) as SemesterDateBounds | undefined

      const removedDates = semester
        ? computeRemovedDates(
            db(),
            semester,
            { startDate: existing.start_date, endDate: existing.end_date },
            null,
            existing.id
          )
        : []

      db().prepare(`DELETE FROM holidays WHERE id = ?`).run(id)

      let rebackfilledCount = 0
      if (options?.rebackfillDates && removedDates.length > 0) {
        const recovery = runAutoAttendanceForRange(
          existing.semester_id,
          removedDates[0],
          removedDates[removedDates.length - 1]
        )
        rebackfilledCount = recovery.markedCount
      }

      return { ok: true, rebackfilledCount }
    }
  )

  // Explicit recovery of auto-marked attendance across a date range
  ipcMain.handle('holidays:rebackfillRange', (_e, startDate: string, endDate: string) => {
    if (!isValidDateStr(startDate) || !isValidDateStr(endDate)) {
      throw new Error('Invalid holiday date(s)')
    }
    if (endDate < startDate) {
      throw new Error('End date must be on or after start date')
    }

    const semester = db()
      .prepare(`SELECT id FROM semesters WHERE is_active = 1 AND is_archived = 0 ORDER BY id DESC LIMIT 1`)
      .get() as { id: number } | undefined

    if (!semester) {
      return { markedCount: 0 }
    }

    return runAutoAttendanceForRange(semester.id, startDate, endDate)
  })

  // Check if a date is a holiday
  ipcMain.handle('holidays:isHoliday', (_e, date: string) => {
    if (!isValidDateStr(date)) return false

    const semester = db()
      .prepare(`SELECT id FROM semesters WHERE is_active = 1 AND is_archived = 0 ORDER BY id DESC LIMIT 1`)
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
