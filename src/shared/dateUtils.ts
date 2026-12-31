import type { DayOfWeek } from './types'

const JS_DAY_MAP: readonly DayOfWeek[] = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const DATE_STR_RE = /^\d{4}-\d{2}-\d{2}$/

/**
 * Validates that a string is a real calendar date in YYYY-MM-DD format.
 */
export function isValidDateStr(dateStr: string): boolean {
  if (typeof dateStr !== 'string' || !DATE_STR_RE.test(dateStr)) {
    return false
  }
  const [y, m, d] = dateStr.split('-').map(Number)
  const dt = new Date(y, m - 1, d, 0, 0, 0, 0)
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d
}

/**
 * Formats a Date using local calendar fields (YYYY-MM-DD).
 * Never uses toISOString() to avoid UTC timezone shift.
 */
export function toLocalDateStr(d: Date): string {
  const year = String(d.getFullYear()).padStart(4, '0')
  const month = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

/**
 * Parses a YYYY-MM-DD string into local midnight Date(y, m - 1, d, 0, 0, 0, 0).
 * Never uses new Date(dateStr) which interprets YYYY-MM-DD as UTC.
 */
export function parseLocalDate(dateStr: string): Date {
  if (!isValidDateStr(dateStr)) {
    throw new Error(`Invalid local date string: "${dateStr}"`)
  }
  const [y, m, d] = dateStr.split('-').map(Number)
  return new Date(y, m - 1, d, 0, 0, 0, 0)
}

/**
 * Returns a YYYY-MM-DD date string shifted by `days` local calendar days.
 * Uses local noon to remain immune to DST transitions.
 */
export function addDaysToDateStr(dateStr: string, days: number): string {
  if (!isValidDateStr(dateStr)) {
    throw new Error(`Invalid local date string: "${dateStr}"`)
  }
  const [y, m, d] = dateStr.split('-').map(Number)
  const dt = new Date(y, m - 1, d + days, 12, 0, 0, 0)
  return toLocalDateStr(dt)
}

/**
 * Returns the DayOfWeek abbreviation for a local Date or YYYY-MM-DD string.
 */
export function getLocalDayOfWeek(dateOrStr: Date | string): DayOfWeek {
  const d = typeof dateOrStr === 'string' ? parseLocalDate(dateOrStr) : dateOrStr
  return JS_DAY_MAP[d.getDay()]
}

/**
 * Counts working days in [startStr, endStr] inclusive, optionally excluding holiday ranges.
 * Returns 0 if endStr < startStr or workingDays is empty.
 */
export function countWorkingDays(
  startStr: string,
  endStr: string,
  workingDays: DayOfWeek[],
  holidayRanges?: { start_date: string; end_date: string }[]
): number {
  if (workingDays.length === 0) return 0

  const start = parseLocalDate(startStr)
  const end = parseLocalDate(endStr)
  if (end < start) return 0

  const workingSet = new Set<DayOfWeek>(workingDays)
  const cur = new Date(start.getFullYear(), start.getMonth(), start.getDate(), 12, 0, 0, 0)
  const endNoon = new Date(end.getFullYear(), end.getMonth(), end.getDate(), 12, 0, 0, 0)
  let count = 0

  while (cur <= endNoon) {
    const curStr = toLocalDateStr(cur)
    if (curStr > endStr) break
    const dow = getLocalDayOfWeek(cur)
    if (workingSet.has(dow)) {
      const isHoliday = holidayRanges?.some(
        (h) => h.start_date <= curStr && curStr <= h.end_date
      ) ?? false
      if (!isHoliday) {
        count++
      }
    }
    cur.setDate(cur.getDate() + 1)
  }

  return count
}
