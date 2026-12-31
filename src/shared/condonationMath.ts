import { calculateAttendanceStats, type CalculatedAttendanceStats } from './attendanceMath'
import { parseLocalDate } from './dateUtils'
import type {
  AttendanceAdjustment,
  AttendanceAdjustmentAccounted,
  ComponentType,
  CondonationCreditMode,
  CondonationScopePolicy,
} from './types'

export interface EligibleAbsenceInput {
  id: number
  subject_id: number
  slot_type: ComponentType
  date: string
  start_time: string
}

export interface CondonationAllocationResult {
  accountedById: Map<number, AttendanceAdjustmentAccounted>
  creditedBySubject: Map<number, number>
  creditedBySubjectComponent: Map<string, number>
  totalCredited: number
  claimedAbsenceIds: Set<number>
}

function dateSpanDays(startDate: string, endDate: string): number {
  const s = parseLocalDate(startDate).getTime()
  const e = parseLocalDate(endDate).getTime()
  if (Number.isNaN(s) || Number.isNaN(e)) return Number.MAX_SAFE_INTEGER
  return Math.max(0, Math.round((e - s) / 86_400_000))
}

/**
 * Deterministically allocates approved condonation units onto actual recorded absence rows (`status = 'absent'`).
 *
 * Guarantees:
 * - Pending and rejected adjustments receive 0 approved/applied/unused units.
 * - Each eligible absence row ID can be claimed by at most ONE approved adjustment.
 * - Component-restricted adjustments never match absences from other components.
 * - Under `component_only` policy, subject-wide adjustments (`component_type = null`) apply 0 units.
 * - `approvedUnits === appliedUnits + unusedUnits` always holds.
 */
export function allocateCondonations(
  absences: EligibleAbsenceInput[],
  adjustments: AttendanceAdjustment[],
  scopePolicy: CondonationScopePolicy = 'allow_subject_wide'
): CondonationAllocationResult {
  const sortedAbsencesBySubject = new Map<number, EligibleAbsenceInput[]>()
  for (const row of absences) {
    let list = sortedAbsencesBySubject.get(row.subject_id)
    if (!list) {
      list = []
      sortedAbsencesBySubject.set(row.subject_id, list)
    }
    list.push(row)
  }
  for (const list of sortedAbsencesBySubject.values()) {
    list.sort((a, b) => {
      if (a.date !== b.date) return a.date.localeCompare(b.date)
      if (a.start_time !== b.start_time) return a.start_time.localeCompare(b.start_time)
      return a.id - b.id
    })
  }

  const accountedById = new Map<number, AttendanceAdjustmentAccounted>()
  const claimedAbsenceIds = new Set<number>()
  const creditedBySubject = new Map<number, number>()
  const creditedBySubjectComponent = new Map<string, number>()
  let totalCredited = 0

  const matchAbsences = (adj: AttendanceAdjustment): EligibleAbsenceInput[] => {
    if (scopePolicy === 'component_only' && adj.component_type === null) {
      return []
    }
    const subjectAbsences = sortedAbsencesBySubject.get(adj.subject_id) ?? []
    return subjectAbsences.filter((a) => {
      if (a.date < adj.start_date || a.date > adj.end_date) return false
      if (adj.component_type !== null && a.slot_type !== adj.component_type) return false
      return true
    })
  }

  // Deterministic pass over approved adjustments:
  // 1) component-specific before subject-wide so narrower rules aren't starved
  // 2) narrower date spans before wider spans
  // 3) earlier start_date, end_date, created_at, id
  const approvedSorted = adjustments
    .filter((adj) => adj.approval_status === 'approved' && adj.approved_units > 0)
    .slice()
    .sort((a, b) => {
      const aSpec = a.component_type !== null ? 0 : 1
      const bSpec = b.component_type !== null ? 0 : 1
      if (aSpec !== bSpec) return aSpec - bSpec

      const spanDiff = dateSpanDays(a.start_date, a.end_date) - dateSpanDays(b.start_date, b.end_date)
      if (spanDiff !== 0) return spanDiff

      if (a.start_date !== b.start_date) return a.start_date.localeCompare(b.start_date)
      if (a.end_date !== b.end_date) return a.end_date.localeCompare(b.end_date)
      if (a.created_at !== b.created_at) return a.created_at.localeCompare(b.created_at)
      return a.id - b.id
    })

  for (const adj of approvedSorted) {
    const approvedUnits = Math.max(0, Math.floor(adj.approved_units))
    const eligible = matchAbsences(adj)
    const unclaimedBefore = eligible.filter((a) => !claimedAbsenceIds.has(a.id))
    const allocated = unclaimedBefore.slice(0, approvedUnits)
    const allocatedIds: number[] = []

    for (const ab of allocated) {
      claimedAbsenceIds.add(ab.id)
      allocatedIds.push(ab.id)
      creditedBySubject.set(ab.subject_id, (creditedBySubject.get(ab.subject_id) ?? 0) + 1)
      const compKey = `${ab.subject_id}:${ab.slot_type}`
      creditedBySubjectComponent.set(compKey, (creditedBySubjectComponent.get(compKey) ?? 0) + 1)
      totalCredited += 1
    }

    const appliedUnits = allocatedIds.length
    const unusedUnits = Math.max(0, approvedUnits - appliedUnits)
    const alreadyClaimedByOthers = eligible.length - unclaimedBefore.length

    let unusedReason: string | null = null
    if (unusedUnits > 0) {
      if (scopePolicy === 'component_only' && adj.component_type === null) {
        unusedReason =
          'Active policy requires a specific component; subject-wide adjustments cannot apply.'
      } else if (eligible.length === 0) {
        unusedReason =
          'No eligible recorded absences match this subject/component in the selected date range.'
      } else if (alreadyClaimedByOthers > 0 && unclaimedBefore.length < approvedUnits) {
        unusedReason = `${alreadyClaimedByOthers} matching absence${
          alreadyClaimedByOthers === 1 ? ' was' : 's were'
        } already credited by another approved adjustment.`
      } else {
        unusedReason = `Only ${appliedUnits} eligible absence${
          appliedUnits === 1 ? '' : 's'
        } recorded in this date range.`
      }
    }

    accountedById.set(adj.id, {
      ...adj,
      approvedUnits,
      appliedUnits,
      unusedUnits,
      eligibleAbsenceCount: eligible.length,
      unclaimedEligibleCount: Math.max(0, unclaimedBefore.length - appliedUnits),
      unusedReason,
      allocatedAbsenceIds: allocatedIds,
    })
  }

  // Populate pending, rejected, and 0-unit entries accurately too
  for (const adj of adjustments) {
    if (accountedById.has(adj.id)) continue
    const eligible = matchAbsences(adj)
    const unclaimedCount = eligible.filter((a) => !claimedAbsenceIds.has(a.id)).length
    accountedById.set(adj.id, {
      ...adj,
      approvedUnits: 0,
      appliedUnits: 0,
      unusedUnits: 0,
      eligibleAbsenceCount: eligible.length,
      unclaimedEligibleCount: unclaimedCount,
      unusedReason: null,
      allocatedAbsenceIds: [],
    })
  }

  return {
    accountedById,
    creditedBySubject,
    creditedBySubjectComponent,
    totalCredited,
    claimedAbsenceIds,
  }
}

/**
 * Computes adjusted attendance stats without mutating actual attendance records.
 */
export function calculateAdjustedAttendanceStats(
  present: number,
  absent: number,
  cancelled: number,
  appliedCondonationUnits: number,
  requirementPct: number,
  creditMode: CondonationCreditMode = 'count_as_present'
): CalculatedAttendanceStats {
  const safePresent = Math.max(0, present)
  const safeAbsent = Math.max(0, absent)
  const safeCancelled = Math.max(0, cancelled)
  const safeApplied = Math.max(0, Math.min(safeAbsent, Math.floor(appliedCondonationUnits)))

  if (creditMode === 'exclude_from_total') {
    return calculateAttendanceStats(
      safePresent,
      safeAbsent - safeApplied,
      safeCancelled,
      requirementPct
    )
  }

  return calculateAttendanceStats(
    safePresent + safeApplied,
    safeAbsent - safeApplied,
    safeCancelled,
    requirementPct
  )
}
