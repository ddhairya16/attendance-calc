import type { WhatIfResult } from './types'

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
 * Computes attendance percentage, safe bunks, lectures needed, and status
 * with division-by-zero guards and floating-point boundary tolerance.
 *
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
  if (total > 0 && requirementPct > 0) {
    safeBunks = Math.max(
      0,
      Math.floor((safePresent * 100 - requirementPct * total) / requirementPct + EPS)
    )
  }

  let lecturesNeeded = 0
  if (total > 0 && safePresent * 100 < requirementPct * total) {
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
    total === 0 || percentage + EPS >= requirementPct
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
