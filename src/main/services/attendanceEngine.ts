import { getDb } from '../db/database'
import {
  getLocalDayOfWeek,
  isValidDateStr,
  parseLocalDate,
  toLocalDateStr,
} from '../../shared/dateUtils'
import type { DayOfWeek, TimetableSlot } from '../../shared/types'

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

/**
 * Core auto-attendance engine.
 *
 * On launch / resume / periodic sync:
 * 1. Fetch active semester and its timetable slots.
 *    If no active semester or no slots exist, return { markedCount: 0 } WITHOUT
 *    setting `last_opened` so post-setup/first-timetable backfill starts from semester.start_date.
 * 2. Read `last_opened` from app_meta (defaulting to local midnight of semester.start_date).
 * 3. Iterate every calendar date from max(lastOpened, semStart) to min(now, semEnd).
 * 4. For each working day that is not a holiday:
 *    - Insert 'present' (auto_marked = 1) for every slot whose end_time satisfies
 *      slotEnd > lastOpened && slotEnd <= rangeTo.
 * 5. Update `last_opened` to `now`.
 */
export function runAutoAttendance(): { markedCount: number } {
  const db = getDb()

  const semester = db
    .prepare(`SELECT * FROM semesters WHERE is_active = 1 ORDER BY id DESC LIMIT 1`)
    .get() as
    | {
        id: number
        start_date: string
        end_date: string
        working_days: string
        requirement: number
      }
    | undefined

  if (!semester) {
    return { markedCount: 0 }
  }

  const workingDays: DayOfWeek[] = JSON.parse(semester.working_days)

  const slots = db
    .prepare(
      `SELECT ts.*, s.semester_id
       FROM timetable_slots ts
       JOIN subjects s ON s.id = ts.subject_id
       WHERE s.semester_id = ?`
    )
    .all(semester.id) as (TimetableSlot & { semester_id: number })[]

  if (slots.length === 0) {
    return { markedCount: 0 }
  }

  const lastOpenedKey = `last_opened_${semester.id}`
  const lastOpenedStr = (
    db.prepare(`SELECT value FROM app_meta WHERE key = ?`).get(lastOpenedKey) as
      | { value: string }
      | undefined
  )?.value

  const now = new Date()
  const lastOpened = parseLastOpened(lastOpenedStr, semester.start_date)

  const slotsByDay: Record<string, typeof slots> = {}
  for (const slot of slots) {
    if (!slotsByDay[slot.day]) slotsByDay[slot.day] = []
    slotsByDay[slot.day].push(slot)
  }

  const insertAttendance = db.prepare(`
    INSERT OR IGNORE INTO attendance (slot_id, date, status, auto_marked)
    VALUES (?, ?, 'present', 1)
  `)

  let markedCount = 0

  const semStart = parseLocalDate(semester.start_date)
  const semEnd = parseLocalDate(semester.end_date)
  semEnd.setHours(23, 59, 59, 999)

  const rangeFrom = lastOpened < semStart ? semStart : lastOpened
  const rangeTo = now > semEnd ? semEnd : now

  const dates = rangeFrom <= rangeTo ? dateRange(rangeFrom, rangeTo) : []

  const markAll = db.transaction(() => {
    for (const date of dates) {
      const dayOfWeek = getLocalDayOfWeek(date)
      if (!workingDays.includes(dayOfWeek)) continue

      const dateStr = toLocalDateStr(date)
      if (isHoliday(db, semester.id, dateStr)) continue

      const daySlots = slotsByDay[dayOfWeek] ?? []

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

        if (slotEnd > lastOpened && slotEnd <= rangeTo) {
          const result = insertAttendance.run(slot.id, dateStr)
          if (result.changes > 0) markedCount++
        }
      }
    }

    updateLastOpened(db, lastOpenedKey, now)
  })

  markAll()

  return { markedCount }
}

function updateLastOpened(db: ReturnType<typeof getDb>, key: string, at: Date): void {
  db.prepare(
    `INSERT OR REPLACE INTO app_meta (key, value)
     VALUES (?, ?)`
  ).run(key, at.toISOString())
}
