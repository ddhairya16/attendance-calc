import { describe, expect, it } from 'vitest'
import {
  calculateCumulativeGpa,
  calculateSemesterGpa,
  computeAssessmentSummary,
  evaluateSubjectGrade,
  getPresetConfig,
  normalizeAndValidateGradingConfig,
} from '../src/shared/gradeMath'
import type { Assessment, GradingScaleConfig, Subject } from '../src/shared/types'

function makeSubject(overrides: Partial<Subject> & { id: number; name: string }): Subject {
  return {
    semester_id: 1,
    has_lecture: 1,
    has_practical: 0,
    has_tutorial: 0,
    credits: 4,
    grading_mode: 'graded',
    exclude_from_cgpa: 0,
    grade_entry_mode: 'auto',
    manual_grade_label: null,
    manual_grade_points: null,
    manual_percentage: null,
    manual_pass_status: null,
    ...overrides,
  }
}

function makeAssessment(
  id: number,
  subjectId: number,
  weight: number,
  maxMarks: number,
  obtainedMarks: number | null
): Assessment {
  return {
    id,
    semester_id: 1,
    subject_id: subjectId,
    name: `Item ${id}`,
    weight,
    max_marks: maxMarks,
    obtained_marks: obtainedMarks,
    sort_order: id,
  }
}

describe('gradeMath across 4.0, 5.0, 10.0, percentage, and custom scales', () => {
  it('computes weighted assessments accurately even with ungraded future items', () => {
    const summary = computeAssessmentSummary([
      makeAssessment(1, 1, 20, 20, 18), // 90%
      makeAssessment(2, 1, 30, 50, 40), // 80%
      makeAssessment(3, 1, 50, 100, null), // ungraded
    ])
    expect(summary.totalConfiguredWeight).toBe(100)
    expect(summary.gradedWeight).toBe(50)
    expect(summary.weightedPercentage).toBeCloseTo((90 * 20 + 80 * 30) / 50, 9) // 84%
  })

  it('evaluates 4.0 scale SGPA with weighted assessments and direct entry', () => {
    const scale4 = getPresetConfig('gpa_4')
    const s1 = makeSubject({ id: 1, name: 'Physics', credits: 4, grade_entry_mode: 'auto' })
    const s2 = makeSubject({
      id: 2,
      name: 'Writing',
      credits: 3,
      grade_entry_mode: 'manual',
      manual_grade_label: 'B+',
    })
    const assessments = new Map<number, Assessment[]>([
      [1, [makeAssessment(1, 1, 100, 100, 94)]], // A => 4.0
    ])

    const sem = calculateSemesterGpa(
      { id: 1, name: 'Fall', grading_snapshot_json: JSON.stringify(scale4) },
      [s1, s2],
      assessments
    )
    // (4 * 4.0 + 3 * 3.3) / 7 = 25.9 / 7 = 3.7
    expect(sem.sgpa).toBeCloseTo(3.7, 9)
    expect(sem.sgpaCredits).toBe(7)
    expect(sem.earnedCredits).toBe(7)
  })

  it('evaluates 5.0 scale SGPA and excludes pass_fail, audit, and exclude_from_cgpa appropriately', () => {
    const scale5 = getPresetConfig('gpa_5')
    const s1 = makeSubject({ id: 1, name: 'Core', credits: 4, grade_entry_mode: 'manual', manual_grade_label: 'A' }) // 5.0
    const s2 = makeSubject({ id: 2, name: 'Elective', credits: 2, exclude_from_cgpa: 1, grade_entry_mode: 'manual', manual_grade_label: 'C' }) // 3.0
    const s3 = makeSubject({ id: 3, name: 'Seminar', credits: 1, grading_mode: 'pass_fail', grade_entry_mode: 'manual', manual_pass_status: 'pass' })
    const s4 = makeSubject({ id: 4, name: 'Workshop', credits: 2, grading_mode: 'audit' })

    const sem = calculateSemesterGpa(
      { id: 1, name: 'Sem 1', grading_snapshot_json: JSON.stringify(scale5) },
      [s1, s2, s3, s4],
      new Map()
    )

    // SGPA includes s1 and s2: (4*5 + 2*3) / 6 = 26/6
    expect(sem.sgpa).toBeCloseTo(26 / 6, 9)
    expect(sem.sgpaCredits).toBe(6)
    // Earned credits includes pass_fail (1) + s1 (4) + s2 (2) = 7, excludes audit
    expect(sem.earnedCredits).toBe(7)
    // CGPA excludes s2
    expect(sem.cgpaCredits).toBe(4)
    expect(sem.cgpaWeightedSum).toBeCloseTo(20, 9)
  })

  it('evaluates 10.0 scale and custom 7.0 Australian-style scale', () => {
    const scale10 = getPresetConfig('gpa_10')
    const sub10 = makeSubject({ id: 1, name: 'Thermo', credits: 4 })
    const ev10 = evaluateSubjectGrade(
      sub10,
      [makeAssessment(1, 1, 100, 100, 76)],
      scale10
    )
    expect(ev10.gradeLabel).toBe('A+')
    expect(ev10.gradePoints).toBe(9.0)
    expect(ev10.isPassing).toBe(true)

    const custom7: GradingScaleConfig = normalizeAndValidateGradingConfig({
      name: '7-Point Scale',
      institution_name: 'Example University',
      scale_type: 'custom',
      max_points: 7,
      passing_percentage: 50,
      passing_grade_label: 'P',
      bands: [
        { label: 'HD', min_percentage: 85, grade_points: 7, is_passing: true },
        { label: 'D', min_percentage: 75, grade_points: 6, is_passing: true },
        { label: 'C', min_percentage: 65, grade_points: 5, is_passing: true },
        { label: 'P', min_percentage: 50, grade_points: 4, is_passing: true },
        { label: 'F', min_percentage: 0, grade_points: 0, is_passing: false },
      ],
    })
    const sub7 = makeSubject({ id: 2, name: 'Chem', credits: 3 })
    const ev7 = evaluateSubjectGrade(
      sub7,
      [makeAssessment(2, 2, 100, 100, 78)],
      custom7
    )
    expect(ev7.gradeLabel).toBe('D')
    expect(ev7.gradePoints).toBe(6)
    expect(ev7.isPassing).toBe(true)
  })

  it('evaluates percentage-based scale directly via credit-weighted percentage', () => {
    const pctScale = getPresetConfig('percentage')
    const s1 = makeSubject({ id: 1, name: 'Math', credits: 4 })
    const s2 = makeSubject({ id: 2, name: 'Lab', credits: 2 })
    const assessments = new Map<number, Assessment[]>([
      [1, [makeAssessment(1, 1, 100, 100, 80)]],
      [2, [makeAssessment(2, 2, 100, 100, 95)]],
    ])
    const sem = calculateSemesterGpa(
      { id: 1, name: 'Year 1', grading_snapshot_json: JSON.stringify(pctScale) },
      [s1, s2],
      assessments
    )
    expect(sem.sgpa).toBeCloseTo((4 * 80 + 2 * 95) / 6, 9) // 85%
  })

  it('never converts across incompatible scales in CGPA calculation', () => {
    const scale4 = getPresetConfig('gpa_4')
    const scale10 = getPresetConfig('gpa_10')

    const sem1 = calculateSemesterGpa(
      { id: 1, name: 'Transfer Sem', grading_snapshot_json: JSON.stringify(scale4) },
      [makeSubject({ id: 1, name: 'A', credits: 3, grade_entry_mode: 'manual', manual_grade_label: 'A' })],
      new Map()
    )
    const sem2 = calculateSemesterGpa(
      { id: 2, name: 'Current Sem', grading_snapshot_json: JSON.stringify(scale10) },
      [makeSubject({ id: 2, name: 'B', credits: 4, grade_entry_mode: 'manual', manual_grade_label: 'A+' })],
      new Map()
    )

    const cgpa = calculateCumulativeGpa([sem1, sem2])
    expect(cgpa.hasMixedScales).toBe(true)
    expect(cgpa.groups.length).toBe(2)
    expect(cgpa.groups.find((g) => g.scaleType === 'gpa_4')?.cgpa).toBeCloseTo(4.0, 9)
    expect(cgpa.groups.find((g) => g.scaleType === 'gpa_10')?.cgpa).toBeCloseTo(9.0, 9)
  })

  it('excludes zero-credit graded subjects from SGPA/CGPA denominator while still evaluating their grade', () => {
    const scale4 = getPresetConfig('gpa_4')
    const zeroCredit = makeSubject({
      id: 1,
      name: 'Zero Credit Seminar',
      credits: 0,
      grade_entry_mode: 'manual',
      manual_grade_label: 'A',
    })
    const fourCredit = makeSubject({
      id: 2,
      name: 'Algorithms',
      credits: 4,
      grade_entry_mode: 'manual',
      manual_grade_label: 'B', // 3.0
    })

    const onlyZero = calculateSemesterGpa(
      { id: 1, name: 'Zero Only', grading_snapshot_json: JSON.stringify(scale4) },
      [zeroCredit],
      new Map()
    )
    expect(onlyZero.subjectEvaluations[0].status).toBe('evaluated')
    expect(onlyZero.subjectEvaluations[0].gradeLabel).toBe('A')
    expect(onlyZero.subjectEvaluations[0].gradePoints).toBe(4.0)
    expect(onlyZero.subjectEvaluations[0].includedInSgpa).toBe(false)
    expect(onlyZero.sgpa).toBeNull()
    expect(onlyZero.sgpaCredits).toBe(0)
    expect(onlyZero.earnedCredits).toBe(0)

    const mixed = calculateSemesterGpa(
      { id: 2, name: 'Mixed', grading_snapshot_json: JSON.stringify(scale4) },
      [zeroCredit, fourCredit],
      new Map()
    )
    expect(mixed.sgpa).toBeCloseTo(3.0, 9)
    expect(mixed.sgpaCredits).toBe(4)
  })

  it('distinguishes incomplete (null) assessments from scored 0 marks', () => {
    const scale4 = getPresetConfig('gpa_4')
    const sub = makeSubject({ id: 1, name: 'Chemistry', credits: 3 })

    // All assessments ungraded => pending, excluded from SGPA
    const pendingEv = evaluateSubjectGrade(
      sub,
      [makeAssessment(1, 1, 50, 100, null), makeAssessment(2, 1, 50, 100, null)],
      scale4
    )
    expect(pendingEv.assessmentSummary.weightedPercentage).toBeNull()
    expect(pendingEv.assessmentSummary.gradedCount).toBe(0)
    expect(pendingEv.status).toBe('pending')
    expect(pendingEv.includedInSgpa).toBe(false)

    // Scored 0 marks => evaluated as 0% (F, 0.0 points), included in SGPA
    const zeroMarksEv = evaluateSubjectGrade(
      sub,
      [makeAssessment(3, 1, 50, 100, 0), makeAssessment(4, 1, 50, 100, null)],
      scale4
    )
    expect(zeroMarksEv.assessmentSummary.weightedPercentage).toBe(0)
    expect(zeroMarksEv.assessmentSummary.gradedCount).toBe(1)
    expect(zeroMarksEv.gradeLabel).toBe('F')
    expect(zeroMarksEv.gradePoints).toBe(0)
    expect(zeroMarksEv.isPassing).toBe(false)
    expect(zeroMarksEv.status).toBe('evaluated')
    expect(zeroMarksEv.includedInSgpa).toBe(true)
  })

  it('supports manual grade points override without a grade label', () => {
    const scale4 = getPresetConfig('gpa_4')
    const passingManual = makeSubject({
      id: 1,
      name: 'Transfer Course',
      credits: 3,
      grade_entry_mode: 'manual',
      manual_grade_label: null,
      manual_grade_points: 3.5,
    })
    const zeroPtsManual = makeSubject({
      id: 2,
      name: 'Zero Point Course',
      credits: 2,
      grade_entry_mode: 'manual',
      manual_grade_label: null,
      manual_grade_points: 0,
    })

    const passEv = evaluateSubjectGrade(passingManual, [], scale4)
    expect(passEv.gradeLabel).toBeNull()
    expect(passEv.gradePoints).toBe(3.5)
    expect(passEv.isPassing).toBe(true)
    expect(passEv.status).toBe('evaluated')
    expect(passEv.includedInSgpa).toBe(true)

    const zeroEv = evaluateSubjectGrade(zeroPtsManual, [], scale4)
    expect(zeroEv.gradePoints).toBe(0)
    expect(zeroEv.isPassing).toBe(false)
    expect(zeroEv.status).toBe('evaluated')
    expect(zeroEv.includedInSgpa).toBe(true)
  })

  it('includes failing graded subject credits in SGPA/CGPA denominator but not in earnedCredits', () => {
    const scale4 = getPresetConfig('gpa_4')
    const passed = makeSubject({
      id: 1,
      name: 'Systems',
      credits: 4,
      grade_entry_mode: 'manual',
      manual_grade_label: 'A', // 4.0
    })
    const failed = makeSubject({
      id: 2,
      name: 'Physics II',
      credits: 3,
      grade_entry_mode: 'auto',
    })
    const assessments = new Map<number, Assessment[]>([
      [2, [makeAssessment(1, 2, 100, 100, 35)]], // F => 0.0, isPassing: false
    ])

    const sem = calculateSemesterGpa(
      { id: 1, name: 'Spring', grading_snapshot_json: JSON.stringify(scale4) },
      [passed, failed],
      assessments
    )

    expect(sem.sgpaCredits).toBe(7)
    expect(sem.earnedCredits).toBe(4)
    expect(sem.cgpaCredits).toBe(7)
    expect(sem.sgpa).toBeCloseTo((4 * 4.0 + 3 * 0.0) / 7, 9)
  })

  it('assigns 0 grade points and failing label when custom scale omits a 0% band or threshold fails', () => {
    const customNoZeroBand: GradingScaleConfig = normalizeAndValidateGradingConfig({
      name: 'Custom Minimum 50 Only',
      institution_name: null,
      scale_type: 'custom',
      max_points: 10,
      passing_percentage: 50,
      passing_grade_label: 'Pass',
      bands: [
        { label: 'Distinction', min_percentage: 75, grade_points: 10, is_passing: true },
        { label: 'Pass', min_percentage: 50, grade_points: 6, is_passing: true },
      ],
    })

    const subAuto = makeSubject({ id: 1, name: 'Fluid Mechanics', credits: 4 })
    const autoFail = evaluateSubjectGrade(
      subAuto,
      [makeAssessment(1, 1, 100, 100, 32)],
      customNoZeroBand
    )
    expect(autoFail.isPassing).toBe(false)
    expect(autoFail.gradeLabel).toBe('F')
    expect(autoFail.gradePoints).toBe(0)
    expect(autoFail.numericValueForGpa).toBe(0)

    const subManual = makeSubject({
      id: 2,
      name: 'Process Control',
      credits: 3,
      grade_entry_mode: 'manual',
      manual_percentage: 49.5,
    })
    const manualFail = evaluateSubjectGrade(subManual, [], customNoZeroBand)
    expect(manualFail.isPassing).toBe(false)
    expect(manualFail.gradeLabel).toBe('F')
    expect(manualFail.gradePoints).toBe(0)

    // Passing boundary at exact 50% still succeeds cleanly
    const boundaryPass = evaluateSubjectGrade(
      subAuto,
      [makeAssessment(2, 1, 100, 100, 50)],
      customNoZeroBand
    )
    expect(boundaryPass.isPassing).toBe(true)
    expect(boundaryPass.gradeLabel).toBe('Pass')
    expect(boundaryPass.gradePoints).toBe(6)
  })
})
