import type { ComponentType, Subject, WhatIfResult } from './types'

export interface CalculatedAttendanceStats {
  total: number
  present: number
  absent: number
  cancelled: number
  percentage: number
  safeBunks: number
  lecturesNeeded: number
  status: 'green' | 'yellow' | 'red'
}

export interface WhatIfMissResult extends WhatIfResult {
  verdict: 'safe' | 'caution' | 'must'
}

const EPS = 1e-9

/**
 * Resolves the effective subject-level attendance requirement:
 * subject override -> semester default.
 */
export function resolveSubjectRequirement(
  semesterRequirement: number,
  subject?: Pick<Subject, 'requirement_override'> | null
): number {
  if (
    subject &&
    typeof subject.requirement_override === 'number' &&
    Number.isFinite(subject.requirement_override)
  ) {
    return subject.requirement_override
  }
  return semesterRequirement
}

/**
 * Resolves the effective component-level attendance requirement:
 * component override -> subject override -> semester default.
 */
export function resolveComponentRequirement(
  semesterRequirement: number,
  subject:
    | Pick<
        Subject,
        | 'requirement_override'
        | 'lecture_requirement'
        | 'practical_requirement'
        | 'tutorial_requirement'
      >
    | null
    | undefined,
  componentType: ComponentType
): number {
  if (subject) {
    const compVal =
      componentType === 'Lecture'
        ? subject.lecture_requirement
        : componentType === 'Practical'
        ? subject.practical_requirement
        : subject.tutorial_requirement
    if (typeof compVal === 'number' && Number.isFinite(compVal)) {
      return compVal
    }
  }
  return resolveSubjectRequirement(semesterRequirement, subject)
}

/**
 * Computes attendance percentage, safe bunks, lectures needed, and status
 * with division-by-zero guards and floating-point boundary tolerance.
 *
 * `safeBunks` returns -1 when requirementPct <= 0 (unlimited safe bunks).
 * `lecturesNeeded` returns -1 when requirementPct >= 100 and at least one class was missed.
 */
export function calculateAttendanceStats(
  present: number,
  absent: number,
  cancelled: number,
  requirementPct: number
): CalculatedAttendanceStats {
  const safePresent = Math.max(0, present)
  const safeAbsent = Math.max(0, absent)
  const safeCancelled = Math.max(0, cancelled)
  const total = safePresent + safeAbsent
  const percentage = total > 0 ? (safePresent / total) * 100 : 100

  let safeBunks = 0
  if (requirementPct <= 0) {
    safeBunks = -1
  } else if (total > 0) {
    safeBunks = Math.max(
      0,
      Math.floor((safePresent * 100 - requirementPct * total) / requirementPct + EPS)
    )
  }

  let lecturesNeeded = 0
  if (total > 0 && requirementPct > 0 && safePresent * 100 < requirementPct * total) {
    if (requirementPct >= 100) {
      lecturesNeeded = -1
    } else {
      lecturesNeeded = Math.max(
        0,
        Math.ceil((requirementPct * total - safePresent * 100) / (100 - requirementPct) - EPS)
      )
    }
  }

  const status: CalculatedAttendanceStats['status'] =
    total === 0 || requirementPct <= 0 || percentage + EPS >= requirementPct
      ? 'green'
      : percentage + EPS >= requirementPct - 10
      ? 'yellow'
      : 'red'

  return {
    total,
    present: safePresent,
    absent: safeAbsent,
    cancelled: safeCancelled,
    percentage,
    safeBunks,
    lecturesNeeded,
    status,
  }
}

/**
 * Simulates missing `missCount` upcoming classes from the current state.
 */
export function whatIfMiss(
  present: number,
  total: number,
  missCount: number,
  requirementPct: number
): WhatIfMissResult {
  const safeMissCount = Math.max(0, Math.floor(missCount))
  const newTotal = Math.max(0, total) + safeMissCount
  const resultPct = newTotal > 0 ? (Math.max(0, present) / newTotal) * 100 : 100
  const safe = resultPct + EPS >= requirementPct
  const verdict: WhatIfMissResult['verdict'] = safe
    ? 'safe'
    : resultPct + EPS >= requirementPct - 10
    ? 'caution'
    : 'must'

  return {
    missCount: safeMissCount,
    resultPct,
    safe,
    verdict,
  }
}
