import type {
  Assessment,
  GradeBand,
  GradingScaleConfig,
  GradingScaleType,
  Semester,
  Subject,
  SubjectGradingMode,
} from './types'

const EPS = 1e-9

export const GRADING_PRESETS: ReadonlyArray<{
  key: string
  label: string
  description: string
  config: GradingScaleConfig
}> = [
  {
    key: 'gpa_4',
    label: '4.0 Letter Scale',
    description: 'Standard A–F 4.0 GPA scale (customizable)',
    config: {
      name: '4.0 Letter Scale',
      institution_name: null,
      scale_type: 'gpa_4',
      max_points: 4.0,
      passing_percentage: 60,
      passing_grade_label: 'D',
      bands: [
        { label: 'A', min_percentage: 93, grade_points: 4.0, is_passing: true },
        { label: 'A-', min_percentage: 90, grade_points: 3.7, is_passing: true },
        { label: 'B+', min_percentage: 87, grade_points: 3.3, is_passing: true },
        { label: 'B', min_percentage: 83, grade_points: 3.0, is_passing: true },
        { label: 'B-', min_percentage: 80, grade_points: 2.7, is_passing: true },
        { label: 'C+', min_percentage: 77, grade_points: 2.3, is_passing: true },
        { label: 'C', min_percentage: 73, grade_points: 2.0, is_passing: true },
        { label: 'C-', min_percentage: 70, grade_points: 1.7, is_passing: true },
        { label: 'D+', min_percentage: 67, grade_points: 1.3, is_passing: true },
        { label: 'D', min_percentage: 60, grade_points: 1.0, is_passing: true },
        { label: 'F', min_percentage: 0, grade_points: 0.0, is_passing: false },
      ],
    },
  },
  {
    key: 'gpa_5',
    label: '5.0 GPA Scale',
    description: '5.0 grade-point scale (customizable)',
    config: {
      name: '5.0 GPA Scale',
      institution_name: null,
      scale_type: 'gpa_5',
      max_points: 5.0,
      passing_percentage: 50,
      passing_grade_label: 'D',
      bands: [
        { label: 'A', min_percentage: 90, grade_points: 5.0, is_passing: true },
        { label: 'B', min_percentage: 80, grade_points: 4.0, is_passing: true },
        { label: 'C', min_percentage: 65, grade_points: 3.0, is_passing: true },
        { label: 'D', min_percentage: 50, grade_points: 2.0, is_passing: true },
        { label: 'F', min_percentage: 0, grade_points: 0.0, is_passing: false },
      ],
    },
  },
  {
    key: 'gpa_10',
    label: '10.0 Point Scale',
    description: '10-point credit grading scale (customizable)',
    config: {
      name: '10.0 Point Scale',
      institution_name: null,
      scale_type: 'gpa_10',
      max_points: 10.0,
      passing_percentage: 40,
      passing_grade_label: 'P',
      bands: [
        { label: 'O', min_percentage: 80, grade_points: 10.0, is_passing: true },
        { label: 'A+', min_percentage: 75, grade_points: 9.0, is_passing: true },
        { label: 'A', min_percentage: 70, grade_points: 8.0, is_passing: true },
        { label: 'B+', min_percentage: 60, grade_points: 7.0, is_passing: true },
        { label: 'B', min_percentage: 55, grade_points: 6.0, is_passing: true },
        { label: 'C', min_percentage: 50, grade_points: 5.0, is_passing: true },
        { label: 'P', min_percentage: 40, grade_points: 4.0, is_passing: true },
        { label: 'F', min_percentage: 0, grade_points: 0.0, is_passing: false },
      ],
    },
  },
  {
    key: 'percentage',
    label: 'Percentage (0–100%)',
    description: 'Credit-weighted percentage average without grade-point conversion',
    config: {
      name: 'Percentage Scale (0–100%)',
      institution_name: null,
      scale_type: 'percentage',
      max_points: 100,
      passing_percentage: 40,
      passing_grade_label: 'Pass',
      bands: [
        { label: 'Distinction', min_percentage: 75, grade_points: null, is_passing: true },
        { label: 'First Class', min_percentage: 60, grade_points: null, is_passing: true },
        { label: 'Second Class', min_percentage: 50, grade_points: null, is_passing: true },
        { label: 'Pass', min_percentage: 40, grade_points: null, is_passing: true },
        { label: 'Fail', min_percentage: 0, grade_points: null, is_passing: false },
      ],
    },
  },
]

export function getPresetConfig(scaleType: GradingScaleType): GradingScaleConfig {
  const found = GRADING_PRESETS.find((p) => p.config.scale_type === scaleType)
  if (found) {
    return structuredClone(found.config)
  }
  return {
    name: 'Custom Scale',
    institution_name: null,
    scale_type: 'custom',
    max_points: 10.0,
    passing_percentage: 40,
    passing_grade_label: 'Pass',
    bands: [
      { label: 'High', min_percentage: 75, grade_points: 10.0, is_passing: true },
      { label: 'Pass', min_percentage: 40, grade_points: 5.0, is_passing: true },
      { label: 'Fail', min_percentage: 0, grade_points: 0.0, is_passing: false },
    ],
  }
}

export function normalizeAndValidateGradingConfig(raw: GradingScaleConfig): GradingScaleConfig {
  if (!raw || typeof raw !== 'object') {
    throw new Error('Grading configuration is required')
  }
  const name = typeof raw.name === 'string' ? raw.name.trim() : ''
  if (!name) {
    throw new Error('Grading system name is required')
  }
  const validScales = new Set<GradingScaleType>(['gpa_4', 'gpa_5', 'gpa_10', 'percentage', 'custom'])
  if (!validScales.has(raw.scale_type)) {
    throw new Error('Invalid grading scale type')
  }

  let maxPoints: number | null =
    raw.scale_type === 'percentage'
      ? 100
      : raw.scale_type === 'gpa_4'
      ? 4
      : raw.scale_type === 'gpa_5'
      ? 5
      : raw.scale_type === 'gpa_10'
      ? 10
      : raw.max_points

  if (raw.scale_type === 'custom') {
    if (typeof maxPoints !== 'number' || !Number.isFinite(maxPoints) || maxPoints <= 0) {
      throw new Error('Custom grading scale must have a positive maximum points value')
    }
  }

  const passingPct = raw.passing_percentage
  if (typeof passingPct !== 'number' || !Number.isFinite(passingPct) || passingPct < 0 || passingPct > 100) {
    throw new Error('Minimum passing percentage must be between 0 and 100')
  }

  if (!Array.isArray(raw.bands) || raw.bands.length === 0) {
    throw new Error('At least one grade band is required')
  }

  const seenLabels = new Set<string>()
  const seenMins = new Set<number>()
  const normalizedBands: GradeBand[] = []

  for (const b of raw.bands) {
    const label = typeof b?.label === 'string' ? b.label.trim() : ''
    if (!label) {
      throw new Error('Every grade band must have a label')
    }
    const labelKey = label.toLowerCase()
    if (seenLabels.has(labelKey)) {
      throw new Error(`Duplicate grade label "${label}"`)
    }
    seenLabels.add(labelKey)

    if (
      typeof b.min_percentage !== 'number' ||
      !Number.isFinite(b.min_percentage) ||
      b.min_percentage < 0 ||
      b.min_percentage > 100
    ) {
      throw new Error(`Invalid percentage boundary for grade "${label}"`)
    }
    const minPct = Math.round(b.min_percentage * 100) / 100
    if (seenMins.has(minPct)) {
      throw new Error(`Duplicate percentage boundary ${minPct}%`)
    }
    seenMins.add(minPct)

    let points: number | null = null
    if (raw.scale_type !== 'percentage') {
      if (typeof b.grade_points !== 'number' || !Number.isFinite(b.grade_points) || b.grade_points < 0) {
        throw new Error(`Grade points for "${label}" must be a non-negative number`)
      }
      if (maxPoints !== null && b.grade_points > maxPoints + EPS) {
        throw new Error(`Grade points for "${label}" cannot exceed scale maximum (${maxPoints})`)
      }
      points = Math.round(b.grade_points * 1000) / 1000
    }

    normalizedBands.push({
      label,
      min_percentage: minPct,
      grade_points: points,
      is_passing: Boolean(b.is_passing),
    })
  }

  normalizedBands.sort((a, b) => b.min_percentage - a.min_percentage)

  const institutionName =
    typeof raw.institution_name === 'string' && raw.institution_name.trim()
      ? raw.institution_name.trim()
      : null
  const passingGradeLabel =
    typeof raw.passing_grade_label === 'string' && raw.passing_grade_label.trim()
      ? raw.passing_grade_label.trim()
      : null

  return {
    name,
    institution_name: institutionName,
    scale_type: raw.scale_type,
    max_points: maxPoints,
    passing_percentage: Math.round(passingPct * 100) / 100,
    passing_grade_label: passingGradeLabel,
    bands: normalizedBands,
  }
}

export function parseGradingSnapshot(json: string | null | undefined): GradingScaleConfig | null {
  if (!json) return null
  try {
    const parsed = JSON.parse(json) as GradingScaleConfig
    return normalizeAndValidateGradingConfig(parsed)
  } catch {
    return null
  }
}

export interface AssessmentSummary {
  totalConfiguredWeight: number
  gradedWeight: number
  weightedPercentage: number | null
  gradedCount: number
  totalCount: number
}

export function computeAssessmentSummary(assessments: Assessment[]): AssessmentSummary {
  let totalConfiguredWeight = 0
  let gradedWeight = 0
  let earnedWeightedPct = 0
  let gradedCount = 0

  for (const a of assessments) {
    const weight = Math.max(0, a.weight)
    totalConfiguredWeight += weight
    if (a.obtained_marks !== null && a.obtained_marks !== undefined && a.max_marks > 0) {
      const pct = Math.min(100, Math.max(0, (a.obtained_marks / a.max_marks) * 100))
      earnedWeightedPct += pct * weight
      gradedWeight += weight
      gradedCount++
    }
  }

  return {
    totalConfiguredWeight: Math.round(totalConfiguredWeight * 100) / 100,
    gradedWeight: Math.round(gradedWeight * 100) / 100,
    weightedPercentage: gradedWeight > 0 ? earnedWeightedPct / gradedWeight : null,
    gradedCount,
    totalCount: assessments.length,
  }
}

export function resolveBandForPercentage(pct: number, config: GradingScaleConfig): GradeBand {
  const sorted = [...config.bands].sort((a, b) => b.min_percentage - a.min_percentage)
  for (const band of sorted) {
    if (pct + EPS >= band.min_percentage) {
      return band
    }
  }
  const definedFailing = sorted.find((b) => !b.is_passing)
  return {
    label: definedFailing?.label ?? 'F',
    min_percentage: 0,
    grade_points: config.scale_type === 'percentage' ? null : 0,
    is_passing: false,
  }
}

export interface SubjectGradeEvaluation {
  subjectId: number
  subjectName: string
  credits: number
  gradingMode: SubjectGradingMode
  excludeFromCgpa: boolean
  gradeEntryMode: 'auto' | 'manual'
  assessmentSummary: AssessmentSummary
  percentage: number | null
  gradeLabel: string | null
  gradePoints: number | null
  numericValueForGpa: number | null
  isPassing: boolean | null
  includedInSgpa: boolean
  includedInCgpa: boolean
  status: 'evaluated' | 'pending' | 'audit'
}

export function evaluateSubjectGrade(
  subject: Subject,
  assessments: Assessment[],
  config: GradingScaleConfig | null
): SubjectGradeEvaluation {
  const credits = typeof subject.credits === 'number' && Number.isFinite(subject.credits) ? Math.max(0, subject.credits) : 0
  const gradingMode: SubjectGradingMode = subject.grading_mode ?? 'graded'
  const excludeFromCgpa = subject.exclude_from_cgpa === 1
  const gradeEntryMode = subject.grade_entry_mode ?? 'auto'
  const assessmentSummary = computeAssessmentSummary(assessments)

  if (gradingMode === 'audit') {
    return {
      subjectId: subject.id,
      subjectName: subject.name,
      credits,
      gradingMode,
      excludeFromCgpa: true,
      gradeEntryMode,
      assessmentSummary,
      percentage: assessmentSummary.weightedPercentage,
      gradeLabel: 'Audit',
      gradePoints: null,
      numericValueForGpa: null,
      isPassing: null,
      includedInSgpa: false,
      includedInCgpa: false,
      status: 'audit',
    }
  }

  if (gradingMode === 'pass_fail') {
    let pct: number | null =
      gradeEntryMode === 'manual'
        ? subject.manual_percentage ?? null
        : assessmentSummary.weightedPercentage
    let isPassing: boolean | null = null
    if (gradeEntryMode === 'manual' && subject.manual_pass_status) {
      isPassing = subject.manual_pass_status === 'pass'
    } else if (pct !== null && config) {
      isPassing = pct + EPS >= config.passing_percentage
    }

    return {
      subjectId: subject.id,
      subjectName: subject.name,
      credits,
      gradingMode,
      excludeFromCgpa: true,
      gradeEntryMode,
      assessmentSummary,
      percentage: pct,
      gradeLabel: isPassing === null ? null : isPassing ? 'Pass' : 'Fail',
      gradePoints: null,
      numericValueForGpa: null,
      isPassing,
      includedInSgpa: false,
      includedInCgpa: false,
      status: isPassing === null ? 'pending' : 'evaluated',
    }
  }

  // gradingMode === 'graded'
  if (!config) {
    return {
      subjectId: subject.id,
      subjectName: subject.name,
      credits,
      gradingMode,
      excludeFromCgpa,
      gradeEntryMode,
      assessmentSummary,
      percentage: assessmentSummary.weightedPercentage,
      gradeLabel: subject.manual_grade_label ?? null,
      gradePoints: subject.manual_grade_points ?? null,
      numericValueForGpa: null,
      isPassing: null,
      includedInSgpa: false,
      includedInCgpa: false,
      status: 'pending',
    }
  }

  let percentage: number | null = null
  let gradeLabel: string | null = null
  let gradePoints: number | null = null
  let isPassing: boolean | null = null

  if (gradeEntryMode === 'manual') {
    const manualLabel = subject.manual_grade_label?.trim() || null
    const manualPct =
      typeof subject.manual_percentage === 'number' && Number.isFinite(subject.manual_percentage)
        ? subject.manual_percentage
        : null
    const manualPts =
      typeof subject.manual_grade_points === 'number' && Number.isFinite(subject.manual_grade_points)
        ? subject.manual_grade_points
        : null

    if (manualLabel) {
      const band = config.bands.find((b) => b.label.toLowerCase() === manualLabel.toLowerCase())
      if (band) {
        gradeLabel = band.label
        gradePoints = manualPts ?? band.grade_points
        isPassing = band.is_passing
        percentage = manualPct ?? null
      } else {
        gradeLabel = manualLabel
        gradePoints = manualPts
        percentage = manualPct
        isPassing =
          manualPct !== null
            ? manualPct + EPS >= config.passing_percentage
            : manualPts !== null
            ? manualPts > 0
            : null
      }
    } else if (manualPct !== null) {
      const band = resolveBandForPercentage(manualPct, config)
      percentage = manualPct
      isPassing = band.is_passing && manualPct + EPS >= config.passing_percentage
      gradeLabel = isPassing ? band.label : band.is_passing ? 'F' : band.label
      gradePoints =
        manualPts ??
        (isPassing ? band.grade_points : config.scale_type === 'percentage' ? null : 0)
    } else if (manualPts !== null) {
      gradePoints = manualPts
      isPassing = manualPts > 0
    }
  } else if (assessmentSummary.weightedPercentage !== null) {
    percentage = assessmentSummary.weightedPercentage
    const band = resolveBandForPercentage(percentage, config)
    isPassing = band.is_passing && percentage + EPS >= config.passing_percentage
    gradeLabel = isPassing ? band.label : band.is_passing ? 'F' : band.label
    gradePoints = isPassing ? band.grade_points : config.scale_type === 'percentage' ? null : 0
  }

  const numericValueForGpa =
    config.scale_type === 'percentage' ? percentage : gradePoints

  const evaluated = numericValueForGpa !== null
  const includedInSgpa = evaluated && credits > 0
  const includedInCgpa = includedInSgpa && !excludeFromCgpa

  return {
    subjectId: subject.id,
    subjectName: subject.name,
    credits,
    gradingMode,
    excludeFromCgpa,
    gradeEntryMode,
    assessmentSummary,
    percentage,
    gradeLabel,
    gradePoints,
    numericValueForGpa,
    isPassing,
    includedInSgpa,
    includedInCgpa,
    status: evaluated ? 'evaluated' : 'pending',
  }
}

export interface SemesterGpaSummary {
  semesterId: number
  semesterName: string
  scaleType: GradingScaleType | null
  maxPoints: number | null
  scaleName: string | null
  sgpa: number | null
  sgpaCredits: number
  earnedCredits: number
  cgpaCredits: number
  cgpaWeightedSum: number
  subjectEvaluations: SubjectGradeEvaluation[]
}

export function calculateSemesterGpa(
  semester: Pick<Semester, 'id' | 'name' | 'grading_snapshot_json'>,
  subjects: Subject[],
  assessmentsBySubject: Map<number, Assessment[]>
): SemesterGpaSummary {
  const config = parseGradingSnapshot(semester.grading_snapshot_json)
  const evaluations = subjects.map((sub) =>
    evaluateSubjectGrade(sub, assessmentsBySubject.get(sub.id) ?? [], config)
  )

  let sgpaCredits = 0
  let sgpaWeightedSum = 0
  let earnedCredits = 0
  let cgpaCredits = 0
  let cgpaWeightedSum = 0

  for (const ev of evaluations) {
    if (ev.isPassing && ev.gradingMode !== 'audit') {
      earnedCredits += ev.credits
    }
    if (ev.includedInSgpa && ev.numericValueForGpa !== null) {
      sgpaCredits += ev.credits
      sgpaWeightedSum += ev.credits * ev.numericValueForGpa
    }
    if (ev.includedInCgpa && ev.numericValueForGpa !== null) {
      cgpaCredits += ev.credits
      cgpaWeightedSum += ev.credits * ev.numericValueForGpa
    }
  }

  return {
    semesterId: semester.id,
    semesterName: semester.name,
    scaleType: config?.scale_type ?? null,
    maxPoints: config?.max_points ?? null,
    scaleName: config?.name ?? null,
    sgpa: sgpaCredits > 0 ? sgpaWeightedSum / sgpaCredits : null,
    sgpaCredits,
    earnedCredits,
    cgpaCredits,
    cgpaWeightedSum,
    subjectEvaluations: evaluations,
  }
}

export interface ScaleCgpaGroup {
  scaleKey: string
  scaleType: GradingScaleType
  maxPoints: number | null
  label: string
  cgpa: number
  totalCredits: number
  semesterCount: number
  semesterIds: number[]
}

export interface CumulativeGpaResult {
  groups: ScaleCgpaGroup[]
  hasMixedScales: boolean
}

function getScaleSignature(scaleType: GradingScaleType, maxPoints: number | null): {
  key: string
  label: string
} {
  if (scaleType === 'percentage') {
    return { key: 'percentage:100', label: 'Percentage (0–100%)' }
  }
  const normalizedMax = maxPoints ?? 0
  return {
    key: `${scaleType}:${normalizedMax}`,
    label: `${normalizedMax}-Point Scale`,
  }
}

/**
 * Aggregates CGPA across semesters strictly within identical grading scales.
 * Never converts between different scales using multiplication factors.
 */
export function calculateCumulativeGpa(semesters: SemesterGpaSummary[]): CumulativeGpaResult {
  const map = new Map<
    string,
    {
      scaleType: GradingScaleType
      maxPoints: number | null
      label: string
      weightedSum: number
      totalCredits: number
      semesterIds: number[]
    }
  >()

  for (const sem of semesters) {
    if (!sem.scaleType || sem.cgpaCredits <= 0) continue
    const sig = getScaleSignature(sem.scaleType, sem.maxPoints)
    const existing = map.get(sig.key)
    if (existing) {
      existing.weightedSum += sem.cgpaWeightedSum
      existing.totalCredits += sem.cgpaCredits
      existing.semesterIds.push(sem.semesterId)
    } else {
      map.set(sig.key, {
        scaleType: sem.scaleType,
        maxPoints: sem.maxPoints,
        label: sig.label,
        weightedSum: sem.cgpaWeightedSum,
        totalCredits: sem.cgpaCredits,
        semesterIds: [sem.semesterId],
      })
    }
  }

  const groups: ScaleCgpaGroup[] = []
  for (const [scaleKey, g] of map.entries()) {
    groups.push({
      scaleKey,
      scaleType: g.scaleType,
      maxPoints: g.maxPoints,
      label: g.label,
      cgpa: g.totalCredits > 0 ? g.weightedSum / g.totalCredits : 0,
      totalCredits: g.totalCredits,
      semesterCount: g.semesterIds.length,
      semesterIds: g.semesterIds,
    })
  }

  return {
    groups,
    hasMixedScales: groups.length > 1,
  }
}
