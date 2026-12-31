import { ipcMain } from 'electron'
import type Database from 'better-sqlite3'
import { getDb } from '../db/database'
import { isValidDateStr } from '../../shared/dateUtils'
import { validatePositiveInt } from '../repositories/timetableRepo'
import {
  computeSemesterCondonation,
  getSemesterCondonationPolicy,
} from '../services/condonationService'
import type {
  AttendanceAdjustment,
  AttendanceAdjustmentAuditEntry,
  ComponentType,
  CondonationApprovalStatus,
  CondonationCategory,
  CondonationCreditMode,
  CondonationScopePolicy,
  CreateAttendanceAdjustmentPayload,
  DecideAttendanceAdjustmentPayload,
  UpdateAttendanceAdjustmentPayload,
} from '../../shared/types'

const VALID_CATEGORIES = new Set<CondonationCategory>(['official_duty', 'medical', 'other'])
const VALID_STATUSES = new Set<CondonationApprovalStatus>(['pending', 'approved', 'rejected'])
const VALID_COMPONENTS = new Set<ComponentType>(['Lecture', 'Practical', 'Tutorial'])

function getActiveSemesterId(db: Database.Database): number | null {
  const row = db
    .prepare(
      `SELECT id FROM semesters
       WHERE is_active = 1 AND is_archived = 0
       ORDER BY id DESC LIMIT 1`
    )
    .get() as { id: number } | undefined
  return row ? row.id : null
}

function validateSubjectInSemester(
  db: Database.Database,
  semesterId: number,
  rawSubjectId: unknown,
  actionLabel = 'add'
): number {
  const subjectId = validatePositiveInt(rawSubjectId, 'subject_id')
  const row = db
    .prepare(`SELECT id, semester_id, is_archived FROM subjects WHERE id = ?`)
    .get(subjectId) as { id: number; semester_id: number; is_archived: number } | undefined
  if (!row || row.semester_id !== semesterId) {
    throw new Error('Subject not found in semester')
  }
  if (row.is_archived !== 0) {
    throw new Error(`Cannot ${actionLabel} condonation adjustments for an archived subject`)
  }
  return subjectId
}

function assertEditableAdjustmentContext(
  db: Database.Database,
  semesterId: number,
  subjectId: number,
  actionLabel: string
): void {
  const row = db
    .prepare(
      `SELECT s.is_archived as sub_archived, sem.is_archived as sem_archived
       FROM subjects s
       JOIN semesters sem ON sem.id = s.semester_id
       WHERE s.id = ? AND sem.id = ?`
    )
    .get(subjectId, semesterId) as { sub_archived: number; sem_archived: number } | undefined

  if (!row) {
    throw new Error('Adjustment subject or semester not found')
  }
  if (row.sem_archived !== 0) {
    throw new Error(`Cannot ${actionLabel} condonation adjustments in an archived semester`)
  }
  if (row.sub_archived !== 0) {
    throw new Error(`Cannot ${actionLabel} condonation adjustments for an archived subject`)
  }
}

function parseOptionalComponent(raw: unknown): ComponentType | null {
  if (raw === undefined || raw === null || raw === '') return null
  if (typeof raw !== 'string' || !VALID_COMPONENTS.has(raw as ComponentType)) {
    throw new Error('Invalid component_type (must be Lecture, Practical, Tutorial, or null)')
  }
  return raw as ComponentType
}

function parseUnits(raw: unknown, label: string, minValue: number): number {
  if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < minValue) {
    throw new Error(`${label} must be an integer >= ${minValue}`)
  }
  return raw
}

function insertAudit(
  db: Database.Database,
  params: {
    adjustmentId: number | null
    semesterId: number
    subjectId: number
    action: AttendanceAdjustmentAuditEntry['action']
    previous: unknown | null
    next: unknown | null
    nowIso: string
  }
): void {
  db.prepare(
    `INSERT INTO attendance_adjustment_audit (
       adjustment_id, semester_id, subject_id, action, previous_json, next_json, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(
    params.adjustmentId,
    params.semesterId,
    params.subjectId,
    params.action,
    params.previous !== null ? JSON.stringify(params.previous) : null,
    params.next !== null ? JSON.stringify(params.next) : null,
    params.nowIso
  )
}

export function registerCondonationHandlers(): void {
  const db = () => getDb()

  ipcMain.handle('condonation:getAll', (_e, subjectId?: number) => {
    const semId = getActiveSemesterId(db())
    if (!semId) {
      return {
        policy: { credit_mode: 'count_as_present', scope_policy: 'allow_subject_wide' },
        adjustments: [],
      }
    }

    const { policy, adjustments } = computeSemesterCondonation(db(), semId)
    const filtered =
      subjectId !== undefined && subjectId !== null
        ? adjustments.filter((a) => a.subject_id === subjectId)
        : adjustments

    return { policy, adjustments: filtered }
  })

  ipcMain.handle('condonation:getAudit', (_e, subjectId?: number) => {
    const semId = getActiveSemesterId(db())
    if (!semId) return []

    if (subjectId !== undefined && subjectId !== null) {
      validatePositiveInt(subjectId, 'subject_id')
      return db()
        .prepare(
          `SELECT au.*, s.name as subject_name
           FROM attendance_adjustment_audit au
           LEFT JOIN subjects s ON s.id = au.subject_id
           WHERE au.semester_id = ? AND au.subject_id = ?
           ORDER BY au.created_at DESC, au.id DESC`
        )
        .all(semId, subjectId) as AttendanceAdjustmentAuditEntry[]
    }

    return db()
      .prepare(
        `SELECT au.*, s.name as subject_name
         FROM attendance_adjustment_audit au
         LEFT JOIN subjects s ON s.id = au.subject_id
         WHERE au.semester_id = ?
         ORDER BY au.created_at DESC, au.id DESC`
      )
      .all(semId) as AttendanceAdjustmentAuditEntry[]
  })

  ipcMain.handle('condonation:create', (_e, payload: CreateAttendanceAdjustmentPayload) => {
    const semId = getActiveSemesterId(db())
    if (!semId) throw new Error('No active semester')

    const subjectId = validateSubjectInSemester(db(), semId, payload?.subject_id)
    const componentType = parseOptionalComponent(payload?.component_type)

    if (!VALID_CATEGORIES.has(payload?.category)) {
      throw new Error('Invalid adjustment category')
    }
    if (!isValidDateStr(payload?.start_date) || !isValidDateStr(payload?.end_date)) {
      throw new Error('Invalid adjustment date range')
    }
    if (payload.end_date < payload.start_date) {
      throw new Error('End date must be on or after start date')
    }

    const requestedUnits = parseUnits(payload?.requested_units, 'Requested units', 1)
    const reason =
      typeof payload?.reason === 'string' && payload.reason.trim() ? payload.reason.trim() : null

    const policy = getSemesterCondonationPolicy(db(), semId)
    if (policy.scope_policy === 'component_only' && componentType === null) {
      throw new Error('Active policy requires specifying a component (Lecture, Practical, or Tutorial)')
    }

    const nowIso = new Date().toISOString()

    // Always create adjustments explicitly as 'pending' with approved_units = 0
    const createdId = db().transaction(() => {
      const res = db()
        .prepare(
          `INSERT INTO attendance_adjustments (
             semester_id, subject_id, component_type, category,
             start_date, end_date, requested_units, approved_units,
             approval_status, reason, decision_note, decided_at,
             created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, 'pending', ?, NULL, NULL, ?, ?)`
        )
        .run(
          semId,
          subjectId,
          componentType,
          payload.category,
          payload.start_date,
          payload.end_date,
          requestedUnits,
          reason,
          nowIso,
          nowIso
        )

      const newId = Number(res.lastInsertRowid)
      const createdRow = db()
        .prepare(`SELECT * FROM attendance_adjustments WHERE id = ?`)
        .get(newId) as AttendanceAdjustment

      insertAudit(db(), {
        adjustmentId: newId,
        semesterId: semId,
        subjectId,
        action: 'created',
        previous: null,
        next: createdRow,
        nowIso,
      })

      return newId
    })()

    return { id: createdId }
  })

  ipcMain.handle(
    'condonation:update',
    (_e, id: number, payload: UpdateAttendanceAdjustmentPayload) => {
      validatePositiveInt(id, 'adjustment id')
      const current = db()
        .prepare(`SELECT * FROM attendance_adjustments WHERE id = ?`)
        .get(id) as AttendanceAdjustment | undefined
      if (!current) throw new Error('Adjustment not found')

      assertEditableAdjustmentContext(db(), current.semester_id, current.subject_id, 'edit')

      const subjectId =
        payload.subject_id !== undefined
          ? validateSubjectInSemester(db(), current.semester_id, payload.subject_id, 'edit')
          : current.subject_id
      const componentType =
        payload.component_type !== undefined
          ? parseOptionalComponent(payload.component_type)
          : current.component_type
      const category = payload.category ?? current.category
      if (!VALID_CATEGORIES.has(category)) {
        throw new Error('Invalid adjustment category')
      }

      const policy = getSemesterCondonationPolicy(db(), current.semester_id)
      if (policy.scope_policy === 'component_only' && componentType === null) {
        throw new Error(
          'Active policy requires specifying a component (Lecture, Practical, or Tutorial)'
        )
      }

      const startDate = payload.start_date ?? current.start_date
      const endDate = payload.end_date ?? current.end_date
      if (!isValidDateStr(startDate) || !isValidDateStr(endDate)) {
        throw new Error('Invalid adjustment date range')
      }
      if (endDate < startDate) {
        throw new Error('End date must be on or after start date')
      }

      const requestedUnits =
        payload.requested_units !== undefined
          ? parseUnits(payload.requested_units, 'Requested units', 1)
          : current.requested_units

      const approvedUnits =
        current.approval_status !== 'approved'
          ? 0
          : payload.approved_units !== undefined
          ? parseUnits(payload.approved_units, 'Approved units', 0)
          : current.approved_units

      const reason =
        payload.reason !== undefined
          ? typeof payload.reason === 'string' && payload.reason.trim()
            ? payload.reason.trim()
            : null
          : current.reason

      const nowIso = new Date().toISOString()

      db().transaction(() => {
        db()
          .prepare(
            `UPDATE attendance_adjustments
             SET subject_id = ?, component_type = ?, category = ?,
                 start_date = ?, end_date = ?, requested_units = ?,
                 approved_units = ?, reason = ?, updated_at = ?
             WHERE id = ?`
          )
          .run(
            subjectId,
            componentType,
            category,
            startDate,
            endDate,
            requestedUnits,
            approvedUnits,
            reason,
            nowIso,
            id
          )

        const updatedRow = db()
          .prepare(`SELECT * FROM attendance_adjustments WHERE id = ?`)
          .get(id) as AttendanceAdjustment

        insertAudit(db(), {
          adjustmentId: id,
          semesterId: current.semester_id,
          subjectId,
          action: 'edited',
          previous: current,
          next: updatedRow,
          nowIso,
        })
      })()

      return { ok: true }
    }
  )

  ipcMain.handle(
    'condonation:decide',
    (_e, id: number, payload: DecideAttendanceAdjustmentPayload) => {
      validatePositiveInt(id, 'adjustment id')
      if (!payload || !VALID_STATUSES.has(payload.status)) {
        throw new Error('Invalid approval status')
      }

      const current = db()
        .prepare(`SELECT * FROM attendance_adjustments WHERE id = ?`)
        .get(id) as AttendanceAdjustment | undefined
      if (!current) throw new Error('Adjustment not found')

      assertEditableAdjustmentContext(db(), current.semester_id, current.subject_id, 'decide')

      const nextStatus = payload.status
      if (nextStatus === 'approved') {
        const policy = getSemesterCondonationPolicy(db(), current.semester_id)
        if (policy.scope_policy === 'component_only' && current.component_type === null) {
          throw new Error(
            'Active policy requires specifying a component (Lecture, Practical, or Tutorial)'
          )
        }
      }
      const decisionNote =
        payload.decision_note !== undefined
          ? typeof payload.decision_note === 'string' && payload.decision_note.trim()
            ? payload.decision_note.trim()
            : null
          : current.decision_note

      const nextApprovedUnits =
        nextStatus === 'approved'
          ? parseUnits(
              payload.approved_units !== undefined ? payload.approved_units : current.requested_units,
              'Approved units',
              0
            )
          : 0

      const nowIso = new Date().toISOString()
      const decidedAt = nextStatus === 'pending' ? null : nowIso
      const action: AttendanceAdjustmentAuditEntry['action'] =
        nextStatus === 'approved'
          ? 'approved'
          : nextStatus === 'rejected'
          ? 'rejected'
          : 'revoked'

      db().transaction(() => {
        db()
          .prepare(
            `UPDATE attendance_adjustments
             SET approval_status = ?, approved_units = ?, decision_note = ?,
                 decided_at = ?, updated_at = ?
             WHERE id = ?`
          )
          .run(nextStatus, nextApprovedUnits, decisionNote, decidedAt, nowIso, id)

        const updatedRow = db()
          .prepare(`SELECT * FROM attendance_adjustments WHERE id = ?`)
          .get(id) as AttendanceAdjustment

        insertAudit(db(), {
          adjustmentId: id,
          semesterId: current.semester_id,
          subjectId: current.subject_id,
          action,
          previous: current,
          next: updatedRow,
          nowIso,
        })
      })()

      return { ok: true }
    }
  )

  ipcMain.handle('condonation:delete', (_e, id: number) => {
    validatePositiveInt(id, 'adjustment id')
    const current = db()
      .prepare(`SELECT * FROM attendance_adjustments WHERE id = ?`)
      .get(id) as AttendanceAdjustment | undefined
    if (!current) throw new Error('Adjustment not found')

    assertEditableAdjustmentContext(db(), current.semester_id, current.subject_id, 'delete')

    const nowIso = new Date().toISOString()

    db().transaction(() => {
      insertAudit(db(), {
        adjustmentId: id,
        semesterId: current.semester_id,
        subjectId: current.subject_id,
        action: 'deleted',
        previous: current,
        next: null,
        nowIso,
      })
      db().prepare(`DELETE FROM attendance_adjustments WHERE id = ?`).run(id)
    })()

    return { ok: true }
  })

  ipcMain.handle(
    'condonation:updatePolicy',
    (
      _e,
      semesterId: number,
      payload: { credit_mode?: CondonationCreditMode; scope_policy?: CondonationScopePolicy }
    ) => {
      validatePositiveInt(semesterId, 'semester id')
      const sem = db()
        .prepare(
          `SELECT id, is_archived, condonation_credit_mode, condonation_scope_policy
           FROM semesters WHERE id = ?`
        )
        .get(semesterId) as
        | {
            id: number
            is_archived: number
            condonation_credit_mode: CondonationCreditMode
            condonation_scope_policy: CondonationScopePolicy
          }
        | undefined
      if (!sem) throw new Error('Semester not found')
      if (sem.is_archived !== 0) {
        throw new Error('Cannot change condonation policy on an archived semester')
      }

      const nextCreditMode = payload?.credit_mode ?? sem.condonation_credit_mode ?? 'count_as_present'
      if (nextCreditMode !== 'count_as_present' && nextCreditMode !== 'exclude_from_total') {
        throw new Error('Invalid condonation credit mode')
      }

      const nextScopePolicy =
        payload?.scope_policy ?? sem.condonation_scope_policy ?? 'allow_subject_wide'
      if (nextScopePolicy !== 'allow_subject_wide' && nextScopePolicy !== 'component_only') {
        throw new Error('Invalid condonation scope policy')
      }

      db()
        .prepare(
          `UPDATE semesters
           SET condonation_credit_mode = ?, condonation_scope_policy = ?
           WHERE id = ?`
        )
        .run(nextCreditMode, nextScopePolicy, semesterId)

      return { ok: true, credit_mode: nextCreditMode, scope_policy: nextScopePolicy }
    }
  )
}
