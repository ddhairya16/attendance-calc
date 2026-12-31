import { describe, expect, it } from 'vitest'
import {
  addDaysToDateStr,
  countWorkingDays,
  getLocalDayOfWeek,
  isValidDateStr,
  parseLocalDate,
  toLocalDateStr,
} from '../src/shared/dateUtils'

describe('dateUtils', () => {
  it('validates YYYY-MM-DD calendar dates accurately', () => {
    expect(isValidDateStr('2025-01-15')).toBe(true)
    expect(isValidDateStr('2024-02-29')).toBe(true) // leap year
    expect(isValidDateStr('2025-02-29')).toBe(false) // non-leap year
    expect(isValidDateStr('2025-04-31')).toBe(false)
    expect(isValidDateStr('2025-1-5')).toBe(false)
    expect(isValidDateStr('2025-13-01')).toBe(false)
    expect(isValidDateStr('not-a-date')).toBe(false)
  })

  it('formats local Date objects via toLocalDateStr without UTC shift', () => {
    const startOfDay = new Date(2025, 0, 5, 0, 0, 0, 0)
    const endOfDay = new Date(2025, 0, 5, 23, 59, 59, 999)
    expect(toLocalDateStr(startOfDay)).toBe('2025-01-05')
    expect(toLocalDateStr(endOfDay)).toBe('2025-01-05')

    const dec31Late = new Date(2025, 11, 31, 23, 55, 0, 0)
    expect(toLocalDateStr(dec31Late)).toBe('2025-12-31')
  })

  it('parses YYYY-MM-DD into local midnight Date and rejects invalid strings', () => {
    const d = parseLocalDate('2025-03-15')
    expect(d.getFullYear()).toBe(2025)
    expect(d.getMonth()).toBe(2)
    expect(d.getDate()).toBe(15)
    expect(d.getHours()).toBe(0)
    expect(d.getMinutes()).toBe(0)
    expect(d.getSeconds()).toBe(0)

    expect(() => parseLocalDate('2025-02-30')).toThrow()
    expect(() => parseLocalDate('invalid')).toThrow()
  })

  it('computes getLocalDayOfWeek for both strings and Dates', () => {
    expect(getLocalDayOfWeek('2025-01-05')).toBe('Sun')
    expect(getLocalDayOfWeek('2025-01-06')).toBe('Mon')
    expect(getLocalDayOfWeek('2025-01-07')).toBe('Tue')
    expect(getLocalDayOfWeek('2025-01-08')).toBe('Wed')
    expect(getLocalDayOfWeek('2025-01-09')).toBe('Thu')
    expect(getLocalDayOfWeek('2025-01-10')).toBe('Fri')
    expect(getLocalDayOfWeek('2025-01-11')).toBe('Sat')
    expect(getLocalDayOfWeek(new Date(2025, 0, 6, 23, 50, 0, 0))).toBe('Mon')
  })

  it('adds/subtracts days across month, leap-year, and year boundaries', () => {
    expect(addDaysToDateStr('2025-01-31', 1)).toBe('2025-02-01')
    expect(addDaysToDateStr('2025-03-01', -1)).toBe('2025-02-28')
    expect(addDaysToDateStr('2024-02-28', 1)).toBe('2024-02-29')
    expect(addDaysToDateStr('2024-02-29', 1)).toBe('2024-03-01')
    expect(addDaysToDateStr('2025-12-31', 1)).toBe('2026-01-01')
    expect(addDaysToDateStr('2026-01-01', -1)).toBe('2025-12-31')
    expect(addDaysToDateStr('2025-06-15', 0)).toBe('2025-06-15')
    expect(addDaysToDateStr('2025-06-15', -30)).toBe('2025-05-16')
    expect(() => addDaysToDateStr('2025-99-99', 1)).toThrow()
  })

  it('counts working days across ranges, holidays, empty workingDays, and end < start', () => {
    const monToFri = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'] as const

    // 2025-01-06 (Mon) to 2025-01-19 (Sun) = 2 full weeks = 10 Mon-Fri days
    expect(countWorkingDays('2025-01-06', '2025-01-19', [...monToFri])).toBe(10)

    // With holidays: single day (Wed Jan 8) + range covering Fri Jan 10..Mon Jan 13 (Fri + Sat + Sun + Mon => excludes Fri Jan 10 & Mon Jan 13)
    const holidays = [
      { start_date: '2025-01-08', end_date: '2025-01-08' },
      { start_date: '2025-01-10', end_date: '2025-01-13' },
    ]
    expect(countWorkingDays('2025-01-06', '2025-01-19', [...monToFri], holidays)).toBe(7)

    // Empty working days
    expect(countWorkingDays('2025-01-06', '2025-01-19', [])).toBe(0)

    // end < start
    expect(countWorkingDays('2025-01-19', '2025-01-06', [...monToFri])).toBe(0)

    // Single day: working vs non-working vs holiday
    expect(countWorkingDays('2025-01-06', '2025-01-06', [...monToFri])).toBe(1)
    expect(countWorkingDays('2025-01-05', '2025-01-05', [...monToFri])).toBe(0)
    expect(countWorkingDays('2025-01-08', '2025-01-08', [...monToFri], holidays)).toBe(0)
  })
})
