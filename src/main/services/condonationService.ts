import type Database from 'better-sqlite3'
import { allocateCondonations, type CondonationAllocationResult, type EligibleAbsenceInput } from '../../shared/condonationMath'
import type {
  AttendanceAdjustment,
  AttendanceAdjustmentAccounted,
  CondonationCreditMode,
  CondonationPolicy,
  CondonationScopePolicy,
} from '../../shared/types'

interface SemesterPolicyRow {
  id: number
  condonation_credit_mode?: CondonationCreditMode
  condonation_scope_policy?: CondonationScopePolicy
}

export function getSemesterCondonationPolicy(
  db: Database.Database,
  semesterId: number
): CondonationPolicy {
  const row = db
    .prepare(
      `SELECT id, condonation_credit_mode, condonation_scope_policy
       FROM semesters
       WHERE id = ?`
    )
    .get(semesterId) as SemesterPolicyRow | undefined

  return {
    credit_mode:
      row?.condonation_credit_mode === 'exclude_from_total'
        ? 'exclude_from_total'
        : 'count_as_present',
    scope_policy:
      row?.condonation_scope_policy === 'component_only'
        ? 'component_only'
        : 'allow_subject_wide',
  }
}

export interface SemesterCondonationSnapshot {
  policy: CondonationPolicy
  adjustments: AttendanceAdjustmentAccounted[]
  allocation: CondonationAllocationResult
}

/**
 * Loads all adjustments and actual recorded absences (`status = 'absent'`) for `semesterId`
 * and runs deterministic overlap-safe allocation.
 */
export function computeSemesterCondonation(
  db: Database.Database,
  semesterId: number
): SemesterCondonationSnapshot {
  const policy = getSemesterCondonationPolicy(db, semesterId)

  const rawAdjustments = db
    .prepare(
      `SELECT a.*, s.name as subject_name, s.is_archived as subject_is_archived
       FROM attendance_adjustments a
       JOIN subjects s ON s.id = a.subject_id
       WHERE a.semester_id = ?
       ORDER BY a.created_at DESC, a.id DESC`
    )
    .all(semesterId) as AttendanceAdjustment[]

  const absences = db
    .prepare(
      `SELECT id, subject_id, slot_type, date, start_time
       FROM attendance
       WHERE semester_id = ?
         AND status = 'absent'
       ORDER BY date ASC, start_time ASC, id ASC`
    )
    .all(semesterId) as EligibleAbsenceInput[]

  const allocation = allocateCondonations(absences, rawAdjustments, policy.scope_policy)
  const adjustments = rawAdjustments.map((adj) => allocation.accountedById.get(adj.id)!)

  return { policy, adjustments, allocation }
}
