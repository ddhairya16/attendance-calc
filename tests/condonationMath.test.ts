import { describe, expect, it } from 'vitest'
import {
  allocateCondonations,
  calculateAdjustedAttendanceStats,
  type EligibleAbsenceInput,
} from '../src/shared/condonationMath'
import type { AttendanceAdjustment } from '../src/shared/types'

function makeAdj(
  overrides: Partial<AttendanceAdjustment> & { id: number; subject_id: number }
): AttendanceAdjustment {
  return {
    semester_id: 1,
    component_type: null,
    category: 'official_duty',
    start_date: '2026-02-01',
    end_date: '2026-02-28',
    requested_units: 2,
    approved_units: 0,
    approval_status: 'pending',
    reason: null,
    decision_note: null,
    decided_at: null,
    created_at: '2026-02-20T00:00:00.000Z',
    updated_at: '2026-02-20T00:00:00.000Z',
    ...overrides,
  }
}

describe('allocateCondonations deterministic overlap & accounting', () => {
  const absences: EligibleAbsenceInput[] = [
    { id: 101, subject_id: 1, slot_type: 'Lecture', date: '2026-02-05', start_time: '09:00' },
    { id: 102, subject_id: 1, slot_type: 'Practical', date: '2026-02-05', start_time: '11:00' },
    { id: 103, subject_id: 1, slot_type: 'Lecture', date: '2026-02-06', start_time: '09:00' },
    { id: 104, subject_id: 2, slot_type: 'Lecture', date: '2026-02-06', start_time: '10:00' },
  ]

  it('grants zero applied units for pending and rejected adjustments', () => {
    const res = allocateCondonations(absences, [
      makeAdj({ id: 1, subject_id: 1, approval_status: 'pending', approved_units: 2 }),
      makeAdj({ id: 2, subject_id: 1, approval_status: 'rejected', approved_units: 2 }),
    ])

    expect(res.totalCredited).toBe(0)
    expect(res.accountedById.get(1)?.approvedUnits).toBe(0)
    expect(res.accountedById.get(1)?.appliedUnits).toBe(0)
    expect(res.accountedById.get(1)?.unusedUnits).toBe(0)
    expect(res.accountedById.get(1)?.eligibleAbsenceCount).toBe(3)
    expect(res.accountedById.get(2)?.appliedUnits).toBe(0)
  })

  it('restricts component-specific adjustments strictly to that component without spillover', () => {
    const res = allocateCondonations(absences, [
      makeAdj({
        id: 1,
        subject_id: 1,
        component_type: 'Practical',
        approval_status: 'approved',
        requested_units: 3,
        approved_units: 3,
      }),
    ])

    const acc = res.accountedById.get(1)!
    expect(acc.approvedUnits).toBe(3)
    expect(acc.appliedUnits).toBe(1) // only absence id 102 is Practical
    expect(acc.unusedUnits).toBe(2)
    expect(acc.allocatedAbsenceIds).toEqual([102])
    expect(acc.approvedUnits).toBe(acc.appliedUnits + acc.unusedUnits)
    expect(res.creditedBySubjectComponent.get('1:Practical')).toBe(1)
    expect(res.creditedBySubjectComponent.get('1:Lecture') ?? 0).toBe(0)
  })

  it('prevents double-crediting across overlapping approved adjustments deterministically', () => {
    // Broad subject-wide adjustment + overlapping Lecture-only adjustment + overlapping second subject-wide
    const adjBroad = makeAdj({
      id: 10,
      subject_id: 1,
      component_type: null,
      start_date: '2026-02-01',
      end_date: '2026-02-10',
      requested_units: 2,
      approved_units: 2,
      approval_status: 'approved',
    })
    const adjLectureNarrow = makeAdj({
      id: 11,
      subject_id: 1,
      component_type: 'Lecture',
      start_date: '2026-02-05',
      end_date: '2026-02-06',
      requested_units: 2,
      approved_units: 2,
      approval_status: 'approved',
    })

    const res = allocateCondonations(absences, [adjBroad, adjLectureNarrow])
    const accLecture = res.accountedById.get(11)!
    const accBroad = res.accountedById.get(10)!

    // Component-specific (adj 11) allocates first -> claims Lectures 101 and 103
    expect(accLecture.allocatedAbsenceIds).toEqual([101, 103])
    expect(accLecture.appliedUnits).toBe(2)
    expect(accLecture.unusedUnits).toBe(0)

    // Subject-wide (adj 10) cannot double-credit 101/103 -> claims remaining Practical 102 only
    expect(accBroad.allocatedAbsenceIds).toEqual([102])
    expect(accBroad.appliedUnits).toBe(1)
    expect(accBroad.unusedUnits).toBe(1)
    expect(accBroad.unusedReason).toContain('already credited')

    // Total unique absences credited on subject 1 is 3 (never 4!)
    expect(res.creditedBySubject.get(1)).toBe(3)
    expect(res.claimedAbsenceIds.size).toBe(3)
  })

  it('enforces component_only scope policy cleanly', () => {
    const res = allocateCondonations(
      absences,
      [
        makeAdj({
          id: 20,
          subject_id: 1,
          component_type: null,
          approval_status: 'approved',
          approved_units: 2,
        }),
      ],
      'component_only'
    )

    const acc = res.accountedById.get(20)!
    expect(acc.approvedUnits).toBe(2)
    expect(acc.appliedUnits).toBe(0)
    expect(acc.unusedUnits).toBe(2)
    expect(acc.unusedReason).toContain('component')
    expect(res.totalCredited).toBe(0)
  })
})

describe('calculateAdjustedAttendanceStats policy math', () => {
  it('supports count_as_present and exclude_from_total modes without underflowing absent', () => {
    // Actual: 6 present, 4 absent => 60.0%
    const asPresent = calculateAdjustedAttendanceStats(6, 4, 1, 2, 75, 'count_as_present')
    expect(asPresent.present).toBe(8)
    expect(asPresent.absent).toBe(2)
    expect(asPresent.total).toBe(10)
    expect(asPresent.percentage).toBeCloseTo(80, 9)
    expect(asPresent.status).toBe('green')

    const asExcluded = calculateAdjustedAttendanceStats(6, 4, 1, 2, 75, 'exclude_from_total')
    expect(asExcluded.present).toBe(6)
    expect(asExcluded.absent).toBe(2)
    expect(asExcluded.total).toBe(8)
    expect(asExcluded.percentage).toBeCloseTo(75, 9)
    expect(asExcluded.status).toBe('green')

    // Clamps applied units if somehow > absent
    const clamped = calculateAdjustedAttendanceStats(6, 4, 0, 10, 75, 'count_as_present')
    expect(clamped.present).toBe(10)
    expect(clamped.absent).toBe(0)
  })

  it('recomputes allocations cleanly when an underlying absence disappears or shifts to present', () => {
    const initialAbsences: EligibleAbsenceInput[] = [
      { id: 1, subject_id: 1, slot_type: 'Lecture', date: '2026-02-01', start_time: '09:00' },
      { id: 2, subject_id: 1, slot_type: 'Lecture', date: '2026-02-02', start_time: '09:00' },
      { id: 3, subject_id: 1, slot_type: 'Lecture', date: '2026-02-03', start_time: '09:00' },
    ]
    const approved = makeAdj({
      id: 100,
      subject_id: 1,
      approval_status: 'approved',
      requested_units: 2,
      approved_units: 2,
    })

    const before = allocateCondonations(initialAbsences, [approved])
    expect(before.accountedById.get(100)?.allocatedAbsenceIds).toEqual([1, 2])
    expect(before.accountedById.get(100)?.appliedUnits).toBe(2)
    expect(before.accountedById.get(100)?.unusedUnits).toBe(0)

    // Simulate absence #1 & #2 being corrected/cancelled -> only #3 remains
    const afterTwoCorrected = allocateCondonations([initialAbsences[2]], [approved])
    const acc = afterTwoCorrected.accountedById.get(100)!
    expect(acc.allocatedAbsenceIds).toEqual([3])
    expect(acc.approvedUnits).toBe(2)
    expect(acc.appliedUnits).toBe(1)
    expect(acc.unusedUnits).toBe(1)
    expect(acc.approvedUnits).toBe(acc.appliedUnits + acc.unusedUnits)
  })
})
