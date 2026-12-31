import { getDb, isDbMaintenanceLocked } from '../db/database'
import { getEffectiveSlotsForDate } from '../repositories/timetableRepo'
import {
  getLocalDayOfWeek,
  isValidDateStr,
  parseLocalDate,
  toLocalDateStr,
} from '../../shared/dateUtils'
import type { ComponentType, DayOfWeek } from '../../shared/types'

/**
 * Checks if a given local date string (YYYY-MM-DD) is covered by any holiday in the DB.
 */
function isHoliday(db: ReturnType<typeof getDb>, semesterId: number, dateStr: string): boolean {
  const row = db
    .prepare(
      `SELECT id FROM holidays
       WHERE semester_id = ?
         AND start_date <= ?
         AND end_date   >= ?
       LIMIT 1`
    )
    .get(semesterId, dateStr, dateStr)
  return !!row
}

/**
 * Returns all local-midnight Dates in [from, to] inclusive.
 */
function dateRange(from: Date, to: Date): Date[] {
  const dates: Date[] = []
  const current = new Date(from.getFullYear(), from.getMonth(), from.getDate(), 0, 0, 0, 0)
  const end = new Date(to.getFullYear(), to.getMonth(), to.getDate(), 0, 0, 0, 0)
  while (current <= end) {
    dates.push(new Date(current))
    current.setDate(current.getDate() + 1)
  }
  return dates
}

function parseLastOpened(lastOpenedStr: string | undefined, fallbackStartDate: string): Date {
  if (!lastOpenedStr) {
    return parseLocalDate(fallbackStartDate)
  }
  if (isValidDateStr(lastOpenedStr)) {
    return parseLocalDate(lastOpenedStr)
  }
  const parsed = new Date(lastOpenedStr)
  if (Number.isNaN(parsed.getTime())) {
    return parseLocalDate(fallbackStartDate)
  }
  return parsed
}

interface SemesterEngineRow {
  id: number
  start_date: string
  end_date: string
  working_days: string
  requirement: number
  tracking_start_date: string | null
  auto_backfill_pending: number
  is_archived?: number
}

function getEffectiveStartDate(semester: Pick<SemesterEngineRow, 'start_date' | 'tracking_start_date'>): string {
  return semester.tracking_start_date && semester.tracking_start_date > semester.start_date
    ? semester.tracking_start_date
    : semester.start_date
}

function backfillDates(
  db: ReturnType<typeof getDb>,
  semester: SemesterEngineRow,
  dates: Date[],
  rangeTo: Date,
  minTimeExclusive: Date | null
): number {
  if (dates.length === 0) return 0

  const workingDays: DayOfWeek[] = JSON.parse(semester.working_days)

  const insertAttendance = db.prepare(`
    INSERT OR IGNORE INTO attendance (
      slot_id, occurrence_id, semester_id, subject_id,
      slot_type, slot_day, start_time, end_time,
      date, status, auto_marked
    )
    VALUES (?, NULL, ?, ?, ?, ?, ?, ?, ?, 'present', 1)
  `)

  const insertOccurrenceAttendance = db.prepare(`
    INSERT OR IGNORE INTO attendance (
      slot_id, occurrence_id, semester_id, subject_id,
      slot_type, slot_day, start_time, end_time,
      date, status, auto_marked
    )
    VALUES (NULL, ?, ?, ?, ?, ?, ?, ?, ?, 'present', 1)
  `)

  const getOccurrencesForDate = db.prepare(`
    SELECT co.id, co.semester_id, co.subject_id, co.slot_type, co.date, co.start_time, co.end_time
    FROM class_occurrences co
    JOIN subjects s ON s.id = co.subject_id
    WHERE co.semester_id = ?
      AND co.date = ?
      AND (s.is_archived = 0 OR (s.last_active_date IS NOT NULL AND s.last_active_date >= ?))
    ORDER BY co.start_time, co.id
  `)

  let markedCount = 0

  for (const date of dates) {
    const dayOfWeek = getLocalDayOfWeek(date)
    const dateStr = toLocalDateStr(date)

    if (workingDays.includes(dayOfWeek) && !isHoliday(db, semester.id, dateStr)) {
      const daySlots = getEffectiveSlotsForDate(db, semester.id, dayOfWeek, dateStr)

      for (const slot of daySlots) {
        const [endH, endM] = slot.end_time.split(':').map(Number)
        const slotEnd = new Date(
          date.getFullYear(),
          date.getMonth(),
          date.getDate(),
          endH,
          endM,
          0,
          0
        )

        if (slotEnd <= rangeTo && (minTimeExclusive === null || slotEnd > minTimeExclusive)) {
          const result = insertAttendance.run(
            slot.id,
            semester.id,
            slot.subject_id,
            slot.type,
            slot.day,
            slot.start_time,
            slot.end_time,
            dateStr
          )
          if (result.changes > 0) markedCount++
        }
      }
    }

    // Dated extra/rescheduled class occurrences run even on non-working days or holidays
    const occurrences = getOccurrencesForDate.all(semester.id, dateStr, dateStr) as Array<{
      id: number
      semester_id: number
      subject_id: number
      slot_type: ComponentType
      date: string
      start_time: string
      end_time: string
    }>

    for (const occ of occurrences) {
      const [endH, endM] = occ.end_time.split(':').map(Number)
      const occEnd = new Date(
        date.getFullYear(),
        date.getMonth(),
        date.getDate(),
        endH,
        endM,
        0,
        0
      )

      if (occEnd <= rangeTo && (minTimeExclusive === null || occEnd > minTimeExclusive)) {
        const result = insertOccurrenceAttendance.run(
          occ.id,
          occ.semester_id,
          occ.subject_id,
          occ.slot_type,
          dayOfWeek,
          occ.start_time,
          occ.end_time,
          dateStr
        )
        if (result.changes > 0) markedCount++
      }
    }
  }

  return markedCount
}

/**
 * Core auto-attendance engine.
 *
 * On launch / resume / periodic sync:
 * 1. Return immediately if DB maintenance/restore lock is held.
 * 2. Fetch active non-archived semester; if auto_backfill_pending === 1 or no slots/occurrences
 *    exist, return { markedCount: 0 } WITHOUT setting `last_opened`.
 * 3. Read `last_opened` from app_meta (defaulting to local midnight of effective tracking start).
 * 4. Iterate every calendar date from max(lastOpened, effectiveStart) to min(now, semEnd).
 * 5. For each working day that is not a holiday:
 *    - Resolve effective slots for that exact date via getEffectiveSlotsForDate.
 *    - Insert 'present' (auto_marked = 1) with full snapshot columns for every slot whose
 *      end_time satisfies slotEnd > lastOpened && slotEnd <= rangeTo.
 * 6. Update `last_opened` to `now`.
 */
export function runAutoAttendance(): { markedCount: number } {
  if (isDbMaintenanceLocked()) {
    return { markedCount: 0 }
  }

  const db = getDb()

  const semester = db
    .prepare(
      `SELECT * FROM semesters
       WHERE is_active = 1 AND is_archived = 0
       ORDER BY id DESC LIMIT 1`
    )
    .get() as SemesterEngineRow | undefined

  if (!semester) {
    return { markedCount: 0 }
  }
  if (semester.is_archived === 1 || semester.auto_backfill_pending === 1) {
    return { markedCount: 0 }
  }

  if (semester.auto_backfill_pending === 1) {
    return { markedCount: 0 }
  }

  const hasAnySlot = db
    .prepare(
      `SELECT 1
       FROM timetable_slots ts
       JOIN subjects s ON s.id = ts.subject_id
       WHERE s.semester_id = ?
       LIMIT 1`
    )
    .get(semester.id)

  const hasAnyOccurrence = db
    .prepare(`SELECT 1 FROM class_occurrences WHERE semester_id = ? LIMIT 1`)
    .get(semester.id)

  if (!hasAnySlot && !hasAnyOccurrence) {
    return { markedCount: 0 }
  }

  const effectiveStart = getEffectiveStartDate(semester)
  const lastOpenedKey = `last_opened_${semester.id}`
  const lastOpenedStr = (
    db.prepare(`SELECT value FROM app_meta WHERE key = ?`).get(lastOpenedKey) as
      | { value: string }
      | undefined
  )?.value

  const now = new Date()
  const lastOpened = parseLastOpened(lastOpenedStr, effectiveStart)

  const semStart = parseLocalDate(effectiveStart)
  const semEnd = parseLocalDate(semester.end_date)
  semEnd.setHours(23, 59, 59, 999)

  const rangeFrom = lastOpened < semStart ? semStart : lastOpened
  const rangeTo = now > semEnd ? semEnd : now

  const dates = rangeFrom <= rangeTo ? dateRange(rangeFrom, rangeTo) : []

  let markedCount = 0
  const markAll = db.transaction(() => {
    markedCount = backfillDates(db, semester, dates, rangeTo, lastOpened)
    updateLastOpened(db, lastOpenedKey, now)
  })

  markAll()

  return { markedCount }
}

/**
 * Explicitly recovers auto-marked attendance across [startDate, endDate] inclusive for a semester
 * (e.g. after shrinking or deleting a holiday). Respects tracking_start_date, workingDays,
 * !isHoliday, getEffectiveSlotsForDate, class_occurrences, and slotEnd <= now, using
 * INSERT OR IGNORE without overwriting `last_opened` backwards.
 */
export function runAutoAttendanceForRange(
  semesterId: number,
  startDate: string,
  endDate: string
): { markedCount: number } {
  if (!isValidDateStr(startDate) || !isValidDateStr(endDate)) {
    throw new Error('Invalid date range')
  }
  if (endDate < startDate) {
    return { markedCount: 0 }
  }
  if (isDbMaintenanceLocked()) {
    return { markedCount: 0 }
  }

  const db = getDb()
  const semester = db
    .prepare(`SELECT * FROM semesters WHERE id = ?`)
    .get(semesterId) as SemesterEngineRow | undefined

  if (!semester) {
    return { markedCount: 0 }
  }
  if (semester.is_archived === 1 || semester.auto_backfill_pending === 1) {
    return { markedCount: 0 }
  }

  const effectiveStart = getEffectiveStartDate(semester)
  const semStart = parseLocalDate(effectiveStart)
  const semEnd = parseLocalDate(semester.end_date)
  semEnd.setHours(23, 59, 59, 999)

  const reqStart = parseLocalDate(startDate)
  const reqEnd = parseLocalDate(endDate)
  reqEnd.setHours(23, 59, 59, 999)

  const now = new Date()
  const rangeFrom = reqStart < semStart ? semStart : reqStart
  let rangeTo = reqEnd > semEnd ? semEnd : reqEnd
  if (rangeTo > now) {
    rangeTo = now
  }

  const dates = rangeFrom <= rangeTo ? dateRange(rangeFrom, rangeTo) : []
  if (dates.length === 0) {
    return { markedCount: 0 }
  }

  let markedCount = 0
  const markRange = db.transaction(() => {
    markedCount = backfillDates(db, semester, dates, rangeTo, null)
  })
  markRange()

  return { markedCount }
}

function updateLastOpened(db: ReturnType<typeof getDb>, key: string, at: Date): void {
  db.prepare(
    `INSERT OR REPLACE INTO app_meta (key, value)
     VALUES (?, ?)`
  ).run(key, at.toISOString())
}
