import { describe, expect, it } from 'vitest'
import {
  calculateAttendanceStats,
  resolveComponentRequirement,
  resolveSubjectRequirement,
  whatIfMiss,
} from '../src/shared/attendanceMath'

type DaySummary = {
  date: string
  total: number
  present: number
  absent: number
  cancelled: number
}

// Mirrors the dayColor calculation used in src/renderer/pages/Calendar.tsx
function dayColor(s: DaySummary | undefined): 'green' | 'yellow' | 'red' | 'none' {
  if (!s || s.total === 0) return 'none'
  const denom = s.total - s.cancelled
  if (denom <= 0) return 'none'
  const pct = s.present / denom
  if (pct >= 1) return 'green'
  if (pct >= 0.5) return 'yellow'
  return 'red'
}

describe('calculateAttendanceStats', () => {
  it('computes 60/100 recovery at 75% requirement (60 consecutive lectures needed)', () => {
    const stats = calculateAttendanceStats(60, 40, 0, 75)
    expect(stats.total).toBe(100)
    expect(stats.present).toBe(60)
    expect(stats.absent).toBe(40)
    expect(stats.cancelled).toBe(0)
    expect(stats.percentage).toBeCloseTo(60, 9)
    expect(stats.safeBunks).toBe(0)
    expect(stats.lecturesNeeded).toBe(60)
    expect(stats.status).toBe('red')
  })

  it('returns lecturesNeeded = -1 when requirement is 100% and at least one class was missed', () => {
    const yellowCase = calculateAttendanceStats(9, 1, 0, 100)
    expect(yellowCase.percentage).toBeCloseTo(90, 9)
    expect(yellowCase.lecturesNeeded).toBe(-1)
    expect(yellowCase.safeBunks).toBe(0)
    expect(yellowCase.status).toBe('yellow')

    const redCase = calculateAttendanceStats(8, 2, 0, 100)
    expect(redCase.lecturesNeeded).toBe(-1)
    expect(redCase.status).toBe('red')

    const perfectCase = calculateAttendanceStats(10, 0, 0, 100)
    expect(perfectCase.lecturesNeeded).toBe(0)
    expect(perfectCase.safeBunks).toBe(0)
    expect(perfectCase.status).toBe('green')
  })

  it('handles 0/0 (no counted classes) safely with 100%, safeBunks=0, green', () => {
    const empty = calculateAttendanceStats(0, 0, 0, 75)
    expect(empty.total).toBe(0)
    expect(empty.percentage).toBe(100)
    expect(empty.safeBunks).toBe(0)
    expect(empty.lecturesNeeded).toBe(0)
    expect(empty.status).toBe('green')

    const cancelledOnly = calculateAttendanceStats(0, 0, 5, 75)
    expect(cancelledOnly.total).toBe(0)
    expect(cancelledOnly.cancelled).toBe(5)
    expect(cancelledOnly.percentage).toBe(100)
    expect(cancelledOnly.safeBunks).toBe(0)
    expect(cancelledOnly.lecturesNeeded).toBe(0)
    expect(cancelledOnly.status).toBe('green')
  })

  it('handles floating-point and threshold boundaries accurately', () => {
    // 70/100 at 80% req -> exactly requirementPct - 10 => yellow
    const borderlineYellow = calculateAttendanceStats(70, 30, 0, 80)
    expect(borderlineYellow.percentage).toBeCloseTo(70, 9)
    expect(borderlineYellow.status).toBe('yellow')
    expect(borderlineYellow.lecturesNeeded).toBe(50)

    const justBelowYellow = calculateAttendanceStats(69, 31, 0, 80)
    expect(justBelowYellow.status).toBe('red')

    // Exact 75% (3/4, 21/28) -> green, 0 safeBunks, 0 lecturesNeeded
    const exact75 = calculateAttendanceStats(21, 7, 0, 75)
    expect(exact75.percentage).toBeCloseTo(75, 9)
    expect(exact75.safeBunks).toBe(0)
    expect(exact75.lecturesNeeded).toBe(0)
    expect(exact75.status).toBe('green')

    // Exact 1 safe bunk: 3/3 at 75% -> (300 - 225) / 75 = 1
    const oneSafeBunk = calculateAttendanceStats(3, 0, 0, 75)
    expect(oneSafeBunk.safeBunks).toBe(1)
    expect(oneSafeBunk.status).toBe('green')

    // Exact float representation case: 7/10 = 70% at 70% req
    const exact70 = calculateAttendanceStats(7, 3, 0, 70)
    expect(exact70.status).toBe('green')
    expect(exact70.safeBunks).toBe(0)
    expect(exact70.lecturesNeeded).toBe(0)

    // Negative inputs are clamped to 0
    const clamped = calculateAttendanceStats(-5, -2, -1, 75)
    expect(clamped.total).toBe(0)
    expect(clamped.present).toBe(0)
    expect(clamped.absent).toBe(0)
    expect(clamped.cancelled).toBe(0)
    expect(clamped.status).toBe('green')
  })

  it('handles 0% requirement with unlimited safeBunks (-1), lecturesNeeded=0, green status', () => {
    const zeroWithAbsences = calculateAttendanceStats(0, 10, 0, 0)
    expect(zeroWithAbsences.percentage).toBe(0)
    expect(zeroWithAbsences.safeBunks).toBe(-1)
    expect(zeroWithAbsences.lecturesNeeded).toBe(0)
    expect(zeroWithAbsences.status).toBe('green')

    const zeroEmpty = calculateAttendanceStats(0, 0, 0, 0)
    expect(zeroEmpty.percentage).toBe(100)
    expect(zeroEmpty.safeBunks).toBe(-1)
    expect(zeroEmpty.lecturesNeeded).toBe(0)
    expect(zeroEmpty.status).toBe('green')
  })
})

describe('requirement precedence helpers', () => {
  it('resolves component > subject > semester default, preserving 0% overrides', () => {
    const subject = {
      requirement_override: 80,
      lecture_requirement: null,
      practical_requirement: 90,
      tutorial_requirement: 0,
    }
    expect(resolveSubjectRequirement(75, subject)).toBe(80)
    expect(resolveSubjectRequirement(75, { requirement_override: null })).toBe(75)
    expect(resolveSubjectRequirement(75, { requirement_override: 0 })).toBe(0)

    expect(resolveComponentRequirement(75, subject, 'Lecture')).toBe(80)
    expect(resolveComponentRequirement(75, subject, 'Practical')).toBe(90)
    expect(resolveComponentRequirement(75, subject, 'Tutorial')).toBe(0)
    expect(
      resolveComponentRequirement(
        75,
        {
          requirement_override: null,
          lecture_requirement: null,
          practical_requirement: null,
          tutorial_requirement: null,
        },
        'Lecture'
      )
    ).toBe(75)
  })
})

describe('whatIfMiss', () => {
  it('simulates missing upcoming classes with accurate verdicts', () => {
    const safe0 = whatIfMiss(8, 10, 0, 75)
    expect(safe0.missCount).toBe(0)
    expect(safe0.resultPct).toBeCloseTo(80, 9)
    expect(safe0.safe).toBe(true)
    expect(safe0.verdict).toBe('safe')

    const caution1 = whatIfMiss(8, 10, 1, 75)
    expect(caution1.missCount).toBe(1)
    expect(caution1.resultPct).toBeCloseTo((8 / 11) * 100, 9)
    expect(caution1.safe).toBe(false)
    expect(caution1.verdict).toBe('caution')

    const must3 = whatIfMiss(8, 10, 3, 75)
    expect(must3.missCount).toBe(3)
    expect(must3.resultPct).toBeCloseTo((8 / 13) * 100, 9)
    expect(must3.safe).toBe(false)
    expect(must3.verdict).toBe('must')

    // Borderline caution at requirementPct - 10
    const borderlineCaution = whatIfMiss(7, 10, 0, 80)
    expect(borderlineCaution.resultPct).toBeCloseTo(70, 9)
    expect(borderlineCaution.safe).toBe(false)
    expect(borderlineCaution.verdict).toBe('caution')

    // 0/0 edge case
    const empty = whatIfMiss(0, 0, 0, 75)
    expect(empty.resultPct).toBe(100)
    expect(empty.safe).toBe(true)
    expect(empty.verdict).toBe('safe')

    // 0% requirement is always safe to miss
    const zeroReq = whatIfMiss(0, 5, 10, 0)
    expect(zeroReq.resultPct).toBe(0)
    expect(zeroReq.safe).toBe(true)
    expect(zeroReq.verdict).toBe('safe')
  })
})

describe('dayColor partial attendance calculation', () => {
  it('returns green for >=1, yellow for >=0.5, red for <0.5, and none for 0/0 cancelled-only or empty', () => {
    expect(dayColor(undefined)).toBe('none')
    expect(dayColor({ date: '2025-02-01', total: 0, present: 0, absent: 0, cancelled: 0 })).toBe('none')
    expect(dayColor({ date: '2025-02-02', total: 3, present: 0, absent: 0, cancelled: 3 })).toBe('none')
    expect(dayColor({ date: '2025-02-03', total: 4, present: 3, absent: 0, cancelled: 1 })).toBe('green')
    expect(dayColor({ date: '2025-02-04', total: 3, present: 1, absent: 1, cancelled: 1 })).toBe('yellow')
    expect(dayColor({ date: '2025-02-05', total: 4, present: 3, absent: 1, cancelled: 0 })).toBe('yellow')
    expect(dayColor({ date: '2025-02-06', total: 3, present: 1, absent: 2, cancelled: 0 })).toBe('red')
    expect(dayColor({ date: '2025-02-07', total: 2, present: 0, absent: 2, cancelled: 0 })).toBe('red')
  })
})
