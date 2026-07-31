import { getDb } from '../db/database'
import type { DayOfWeek, TimetableSlot } from '../../shared/types'

/**
 * Maps JS getDay() → our DayOfWeek abbreviations
 */
const JS_DAY_MAP: Record<number, DayOfWeek> = {
  0: 'Sun',
  1: 'Mon',
  2: 'Tue',
  3: 'Wed',
  4: 'Thu',
  5: 'Fri',
  6: 'Sat',
}

/**
 * Converts "HH:MM" string to total minutes since midnight.
 */
function timeToMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number)
  return h * 60 + m
}

/**
 * Formats a Date to "YYYY-MM-DD".
 */
function toDateStr(d: Date): string {
  return d.toISOString().slice(0, 10)
}

/**
 * Checks if a given date string is covered by any holiday in the DB.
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
 * Returns all dates in [from, to] inclusive as "YYYY-MM-DD" strings.
 */
function dateRange(from: Date, to: Date): Date[] {
  const dates: Date[] = []
  const current = new Date(from)
  current.setHours(0, 0, 0, 0)
  const end = new Date(to)
  end.setHours(0, 0, 0, 0)
  while (current <= end) {
    dates.push(new Date(current))
    current.setDate(current.getDate() + 1)
  }
  return dates
}

/**
 * Core auto-attendance engine.
 *
 * On every launch, we:
 * 1. Read `last_opened` from app_meta.
 * 2. Iterate every calendar date from lastOpened → today.
 * 3. For each date that is a working day and not a holiday:
 *    - Find all timetable slots for that day.
 *    - If the slot's end time (on that date) is <= now AND > lastOpened:
 *      → Insert a 'present' attendance record (if one doesn't already exist).
 * 4. Update `last_opened` to now.
 *
 * This means every lecture that ended while the app was closed is
 * automatically marked Present with zero user interaction.
 */
export function runAutoAttendance(): { markedCount: number } {
  const db = getDb()

  // --- Fetch active semester ---
  const semester = db
    .prepare(`SELECT * FROM semesters WHERE is_active = 1 ORDER BY id DESC LIMIT 1`)
    .get() as {
    id: number
    start_date: string
    end_date: string
    working_days: string
    requirement: number
  } | undefined

  if (!semester) {
    // No semester set up yet — nothing to do
    updateLastOpened(db)
    return { markedCount: 0 }
  }

  const workingDays: DayOfWeek[] = JSON.parse(semester.working_days)

  // --- Determine time window ---
  const lastOpenedStr = (
    db.prepare(`SELECT value FROM app_meta WHERE key = 'last_opened'`).get() as
      | { value: string }
      | undefined
  )?.value

  const now = new Date()
  const lastOpened = lastOpenedStr ? new Date(lastOpenedStr) : new Date(semester.start_date)

  // All timetable slots for this semester
  const slots = db
    .prepare(
      `SELECT ts.*, s.semester_id
       FROM timetable_slots ts
       JOIN subjects s ON s.id = ts.subject_id
       WHERE s.semester_id = ?`
    )
    .all(semester.id) as (TimetableSlot & { semester_id: number })[]

  if (slots.length === 0) {
    updateLastOpened(db)
    return { markedCount: 0 }
  }

  // Group slots by day for quick lookup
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

  // Clamp to semester bounds
  const semStart = new Date(semester.start_date)
  const semEnd = new Date(semester.end_date)
  const rangeFrom = lastOpened < semStart ? semStart : lastOpened
  const rangeTo = now > semEnd ? semEnd : now

  const dates = dateRange(rangeFrom, rangeTo)

  // Use a transaction for atomicity and performance
  const markAll = db.transaction(() => {
    for (const date of dates) {
      const dayOfWeek = JS_DAY_MAP[date.getDay()]

      // Skip non-working days
      if (!workingDays.includes(dayOfWeek)) continue

      const dateStr = toDateStr(date)

      // Skip holidays
      if (isHoliday(db, semester.id, dateStr)) continue

      const daySlots = slotsByDay[dayOfWeek] ?? []

      for (const slot of daySlots) {
        // Construct the datetime when this slot ends on this specific date
        const [endH, endM] = slot.end_time.split(':').map(Number)
        const slotEnd = new Date(date)
        slotEnd.setHours(endH, endM, 0, 0)

        // The slot must have ended AFTER lastOpened and AT OR BEFORE now
        if (slotEnd > lastOpened && slotEnd <= now) {
          const result = insertAttendance.run(slot.id, dateStr)
          if (result.changes > 0) markedCount++
        }
      }
    }
  })

  markAll()

  // Update last_opened timestamp
  updateLastOpened(db)

  return { markedCount }
}

function updateLastOpened(db: ReturnType<typeof getDb>): void {
  db.prepare(`
    INSERT OR REPLACE INTO app_meta (key, value)
    VALUES ('last_opened', ?)
  `).run(new Date().toISOString())
}
