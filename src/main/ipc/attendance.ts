import { ipcMain } from 'electron'
import { getDb, isDbMaintenanceLocked } from '../db/database'
import { getEffectiveSlotsForDate } from '../repositories/timetableRepo'
import { runAutoAttendance } from '../services/attendanceEngine'
import { computeSemesterCondonation } from '../services/condonationService'
import {
  calculateAttendanceStats,
  resolveComponentRequirement,
  resolveSubjectRequirement,
} from '../../shared/attendanceMath'
import { calculateAdjustedAttendanceStats } from '../../shared/condonationMath'
import { getLocalDayOfWeek, isValidDateStr } from '../../shared/dateUtils'
import type {
  AttendanceRecord,
  AttendanceStatus,
  ComponentBreakdown,
  ComponentType,
  DayAttendanceSlot,
  DayOfWeek,
  OverallStats,
  Subject,
  SubjectStats,
} from '../../shared/types'

const VALID_STATUSES = new Set<AttendanceStatus>(['present', 'absent', 'cancelled', 'holiday'])
const COMPONENT_TYPES: readonly ComponentType[] = ['Lecture', 'Practical', 'Tutorial']

interface SlotWithSemester {
  id: number
  subject_id: number
  semester_id: number
  type: ComponentType
  day: DayOfWeek
  start_time: string
  end_time: string
  slot_archived: number
  effective_from: string | null
  effective_to: string | null
  sub_archived: number
  last_active_date: string | null
  sem_archived: number
}

function assertMutableAttendanceTarget(params: {
  semArchived: number
  subArchived: number
  lastActiveDate: string | null
  slotArchived?: number
  effectiveTo?: string | null
  date: string
}): void {
  if (params.semArchived !== 0) {
    throw new Error('Cannot modify attendance in an archived semester')
  }
  if (
    params.subArchived !== 0 &&
    (!params.lastActiveDate || params.date > params.lastActiveDate)
  ) {
    throw new Error('Cannot modify attendance for an archived subject after its last active date')
  }
  if (
    params.slotArchived === 1 &&
    params.effectiveTo &&
    params.date > params.effectiveTo
  ) {
    throw new Error('Cannot modify attendance for an archived timetable slot after its end date')
  }
}

export function registerAttendanceHandlers(): void {
  const db = () => getDb()

  // Get all attendance slots for a date: effective slots UNION any orphaned/historical records on that date
  ipcMain.handle('attendance:getByDate', (_e, dateStr: string) => {
    if (!isValidDateStr(dateStr)) {
      throw new Error(`Invalid date format: "${dateStr}"`)
    }

    const dayOfWeek = getLocalDayOfWeek(dateStr)

    const semester = db()
      .prepare(
        `SELECT id FROM semesters
         WHERE is_active = 1 AND is_archived = 0
         ORDER BY id DESC LIMIT 1`
      )
      .get() as { id: number } | undefined
    if (!semester) return []

    return db()
      .prepare(
        `SELECT
            ts.id as slot_id,
            NULL as occurrence_id,
            s.id as subject_id,
            ts.type as slot_type,
            ts.day as slot_day,
            ts.start_time,
            ts.end_time,
            s.name as subject_name,
            a.id,
            a.date,
            a.status,
            a.auto_marked,
            NULL as occurrence_kind,
            NULL as replaces_slot_id,
            NULL as replaces_date,
            NULL as notes
         FROM timetable_slots ts
         JOIN subjects s ON s.id = ts.subject_id
         LEFT JOIN attendance a ON a.slot_id = ts.id AND a.date = ?
         WHERE s.semester_id = ?
           AND ts.day = ?
           AND (s.is_archived = 0 OR (s.last_active_date IS NOT NULL AND s.last_active_date >= ?))
           AND (ts.effective_from IS NULL OR ts.effective_from <= ?)
           AND (ts.effective_to IS NULL OR ts.effective_to >= ?)

         UNION ALL

         SELECT
            NULL as slot_id,
            co.id as occurrence_id,
            s.id as subject_id,
            co.slot_type,
            ? as slot_day,
            co.start_time,
            co.end_time,
            s.name as subject_name,
            a.id,
            a.date,
            a.status,
            a.auto_marked,
            co.kind as occurrence_kind,
            co.replaces_slot_id,
            co.replaces_date,
            co.notes
         FROM class_occurrences co
         JOIN subjects s ON s.id = co.subject_id
         LEFT JOIN attendance a ON a.occurrence_id = co.id AND a.date = ?
         WHERE co.semester_id = ?
           AND co.date = ?
           AND (s.is_archived = 0 OR (s.last_active_date IS NOT NULL AND s.last_active_date >= ?))

         UNION ALL

         SELECT
            a.slot_id,
            a.occurrence_id,
            s.id as subject_id,
            a.slot_type,
            a.slot_day,
            a.start_time,
            a.end_time,
            s.name as subject_name,
            a.id,
            a.date,
            a.status,
            a.auto_marked,
            NULL as occurrence_kind,
            NULL as replaces_slot_id,
            NULL as replaces_date,
            NULL as notes
         FROM attendance a
         JOIN subjects s ON s.id = a.subject_id
         WHERE a.semester_id = ?
           AND a.date = ?
           AND (
             (a.slot_id IS NULL AND a.occurrence_id IS NULL)
             OR (
               a.slot_id IS NOT NULL
               AND NOT EXISTS (
                 SELECT 1
                 FROM timetable_slots ts2
                 JOIN subjects s2 ON s2.id = ts2.subject_id
                 WHERE ts2.id = a.slot_id
                   AND s2.semester_id = ?
                   AND ts2.day = ?
                   AND (s2.is_archived = 0 OR (s2.last_active_date IS NOT NULL AND s2.last_active_date >= ?))
                   AND (ts2.effective_from IS NULL OR ts2.effective_from <= ?)
                   AND (ts2.effective_to IS NULL OR ts2.effective_to >= ?)
               )
             )
             OR (
               a.occurrence_id IS NOT NULL
               AND NOT EXISTS (
                 SELECT 1
                 FROM class_occurrences co2
                 JOIN subjects s3 ON s3.id = co2.subject_id
                 WHERE co2.id = a.occurrence_id
                   AND co2.semester_id = ?
                   AND co2.date = ?
                   AND (s3.is_archived = 0 OR (s3.last_active_date IS NOT NULL AND s3.last_active_date >= ?))
               )
             )
           )
         ORDER BY start_time`
      )
      .all(
        dateStr,
        semester.id,
        dayOfWeek,
        dateStr,
        dateStr,
        dateStr,
        dayOfWeek,
        dateStr,
        semester.id,
        dateStr,
        dateStr,
        semester.id,
        dateStr,
        semester.id,
        dayOfWeek,
        dateStr,
        dateStr,
        dateStr,
        semester.id,
        dateStr,
        dateStr
      ) as DayAttendanceSlot[]
  })

  // Get attendance for a date range (active semester only, using snapshot columns)
  ipcMain.handle('attendance:getByRange', (_e, startDate: string, endDate: string) => {
    if (!isValidDateStr(startDate) || !isValidDateStr(endDate)) {
      throw new Error('Invalid date range')
    }

    const semester = db()
      .prepare(
        `SELECT id FROM semesters
         WHERE is_active = 1 AND is_archived = 0
         ORDER BY id DESC LIMIT 1`
      )
      .get() as { id: number } | undefined
    if (!semester) return []

    return db()
      .prepare(
        `SELECT
           a.id, a.slot_id, a.occurrence_id, a.semester_id, a.subject_id,
           a.slot_type, a.slot_day, a.start_time, a.end_time,
           a.date, a.status, a.auto_marked,
           s.name as subject_name,
           co.kind as occurrence_kind
         FROM attendance a
         JOIN subjects s ON s.id = a.subject_id
         LEFT JOIN timetable_slots ts ON ts.id = a.slot_id
         LEFT JOIN class_occurrences co ON co.id = a.occurrence_id
         WHERE a.semester_id = ?
           AND a.date BETWEEN ? AND ?
         ORDER BY a.date DESC, a.start_time`
      )
      .all(semester.id, startDate, endDate) as AttendanceRecord[]
  })

  // Update a single attendance record status (populating snapshot columns)
  ipcMain.handle(
    'attendance:updateStatus',
    (_e, slotId: number, date: string, status: AttendanceStatus) => {
      if (!Number.isInteger(slotId) || slotId <= 0) {
        throw new Error('Invalid slotId')
      }
      if (!isValidDateStr(date)) {
        throw new Error(`Invalid date format: "${date}"`)
      }
      if (!VALID_STATUSES.has(status)) {
        throw new Error(`Invalid attendance status: "${status}"`)
      }

      const slot = db()
        .prepare(
          `SELECT ts.id, ts.subject_id, ts.type, ts.day, ts.start_time, ts.end_time,
                  ts.is_archived as slot_archived, ts.effective_from, ts.effective_to,
                  s.semester_id, s.is_archived as sub_archived, s.last_active_date,
                  sem.is_archived as sem_archived
           FROM timetable_slots ts
           JOIN subjects s ON s.id = ts.subject_id
           JOIN semesters sem ON sem.id = s.semester_id
           WHERE ts.id = ?`
        )
        .get(slotId) as SlotWithSemester | undefined

      if (!slot) {
        throw new Error('Slot not found')
      }

      assertMutableAttendanceTarget({
        semArchived: slot.sem_archived,
        subArchived: slot.sub_archived,
        lastActiveDate: slot.last_active_date,
        slotArchived: slot.slot_archived,
        effectiveTo: slot.effective_to,
        date,
      })

      db()
        .prepare(
          `INSERT INTO attendance (
             slot_id, semester_id, subject_id,
             slot_type, slot_day, start_time, end_time,
             date, status, auto_marked
           )
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
           ON CONFLICT(slot_id, date) DO UPDATE SET
             semester_id = excluded.semester_id,
             subject_id  = excluded.subject_id,
             slot_type   = excluded.slot_type,
             slot_day    = excluded.slot_day,
             start_time  = excluded.start_time,
             end_time    = excluded.end_time,
             status      = excluded.status,
             auto_marked = 0`
        )
        .run(
          slot.id,
          slot.semester_id,
          slot.subject_id,
          slot.type,
          slot.day,
          slot.start_time,
          slot.end_time,
          date,
          status
        )

      return { ok: true }
    }
  )

  // Delete a single attendance record (useful for Undo of new records)
  ipcMain.handle('attendance:deleteRecord', (_e, slotId: number, date: string) => {
    if (!Number.isInteger(slotId) || slotId <= 0) {
      throw new Error('Invalid slotId')
    }
    if (!isValidDateStr(date)) {
      throw new Error(`Invalid date format: "${date}"`)
    }

    const slot = db()
      .prepare(
        `SELECT ts.is_archived as slot_archived, ts.effective_to,
                s.is_archived as sub_archived, s.last_active_date,
                sem.is_archived as sem_archived
         FROM timetable_slots ts
         JOIN subjects s ON s.id = ts.subject_id
         JOIN semesters sem ON sem.id = s.semester_id
         WHERE ts.id = ?`
      )
      .get(slotId) as
      | {
          slot_archived: number
          effective_to: string | null
          sub_archived: number
          last_active_date: string | null
          sem_archived: number
        }
      | undefined

    if (!slot) {
      throw new Error('Slot not found')
    }

    assertMutableAttendanceTarget({
      semArchived: slot.sem_archived,
      subArchived: slot.sub_archived,
      lastActiveDate: slot.last_active_date,
      slotArchived: slot.slot_archived,
      effectiveTo: slot.effective_to,
      date,
    })

    db().prepare(`DELETE FROM attendance WHERE slot_id = ? AND date = ?`).run(slotId, date)
    return { ok: true }
  })

  // Update status for a dated class occurrence (extra / rescheduled)
  ipcMain.handle(
    'attendance:updateOccurrenceStatus',
    (_e, occurrenceId: number, date: string, status: AttendanceStatus) => {
      if (!Number.isInteger(occurrenceId) || occurrenceId <= 0) {
        throw new Error('Invalid occurrenceId')
      }
      if (!isValidDateStr(date)) {
        throw new Error(`Invalid date format: "${date}"`)
      }
      if (!VALID_STATUSES.has(status)) {
        throw new Error(`Invalid attendance status: "${status}"`)
      }

      const occ = db()
        .prepare(
          `SELECT co.id, co.semester_id, co.subject_id, co.slot_type, co.date, co.start_time, co.end_time,
                  s.is_archived as sub_archived, s.last_active_date, sem.is_archived as sem_archived
           FROM class_occurrences co
           JOIN subjects s ON s.id = co.subject_id
           JOIN semesters sem ON sem.id = co.semester_id
           WHERE co.id = ?`
        )
        .get(occurrenceId) as
        | {
            id: number
            semester_id: number
            subject_id: number
            slot_type: ComponentType
            date: string
            start_time: string
            end_time: string
            sub_archived: number
            last_active_date: string | null
            sem_archived: number
          }
        | undefined

      if (!occ) {
        throw new Error('Class occurrence not found')
      }

      assertMutableAttendanceTarget({
        semArchived: occ.sem_archived,
        subArchived: occ.sub_archived,
        lastActiveDate: occ.last_active_date,
        date: occ.date,
      })

      const occDay = getLocalDayOfWeek(occ.date)

      db()
        .prepare(
          `INSERT INTO attendance (
             slot_id, occurrence_id, semester_id, subject_id,
             slot_type, slot_day, start_time, end_time,
             date, status, auto_marked
           )
           VALUES (NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
           ON CONFLICT(occurrence_id, date) DO UPDATE SET
             semester_id = excluded.semester_id,
             subject_id  = excluded.subject_id,
             slot_type   = excluded.slot_type,
             slot_day    = excluded.slot_day,
             start_time  = excluded.start_time,
             end_time    = excluded.end_time,
             status      = excluded.status,
             auto_marked = 0`
        )
        .run(
          occ.id,
          occ.semester_id,
          occ.subject_id,
          occ.slot_type,
          occDay,
          occ.start_time,
          occ.end_time,
          occ.date,
          status
        )

      return { ok: true }
    }
  )

  // Delete attendance record for a dated class occurrence
  ipcMain.handle(
    'attendance:deleteOccurrenceRecord',
    (_e, occurrenceId: number, date: string) => {
      if (!Number.isInteger(occurrenceId) || occurrenceId <= 0) {
        throw new Error('Invalid occurrenceId')
      }
      if (!isValidDateStr(date)) {
        throw new Error(`Invalid date format: "${date}"`)
      }

      const occ = db()
        .prepare(
          `SELECT co.date, s.is_archived as sub_archived, s.last_active_date, sem.is_archived as sem_archived
           FROM class_occurrences co
           JOIN subjects s ON s.id = co.subject_id
           JOIN semesters sem ON sem.id = co.semester_id
           WHERE co.id = ?`
        )
        .get(occurrenceId) as
        | {
            date: string
            sub_archived: number
            last_active_date: string | null
            sem_archived: number
          }
        | undefined

      if (!occ) {
        throw new Error('Class occurrence not found')
      }

      assertMutableAttendanceTarget({
        semArchived: occ.sem_archived,
        subArchived: occ.sub_archived,
        lastActiveDate: occ.last_active_date,
        date: occ.date,
      })

      db()
        .prepare(`DELETE FROM attendance WHERE occurrence_id = ? AND date = ?`)
        .run(occurrenceId, date)
      return { ok: true }
    }
  )

  // Mark all effective slots and dated occurrences for a day as a given status
  ipcMain.handle('attendance:markDay', (_e, date: string, status: AttendanceStatus) => {
    if (!isValidDateStr(date)) {
      throw new Error(`Invalid date format: "${date}"`)
    }
    if (!VALID_STATUSES.has(status)) {
      throw new Error(`Invalid attendance status: "${status}"`)
    }

    const semester = db()
      .prepare(
        `SELECT id FROM semesters
         WHERE is_active = 1 AND is_archived = 0
         ORDER BY id DESC LIMIT 1`
      )
      .get() as { id: number } | undefined

    if (!semester) return { ok: false, count: 0 }

    const dayOfWeek = getLocalDayOfWeek(date)
    const slots = getEffectiveSlotsForDate(db(), semester.id, dayOfWeek, date)
    const occurrences = db()
      .prepare(
        `SELECT co.id, co.semester_id, co.subject_id, co.slot_type, co.date, co.start_time, co.end_time
         FROM class_occurrences co
         JOIN subjects s ON s.id = co.subject_id
         WHERE co.semester_id = ?
           AND co.date = ?
           AND (s.is_archived = 0 OR (s.last_active_date IS NOT NULL AND s.last_active_date >= ?))`
      )
      .all(semester.id, date, date) as Array<{
      id: number
      semester_id: number
      subject_id: number
      slot_type: ComponentType
      date: string
      start_time: string
      end_time: string
    }>

    const upsertSlot = db().prepare(
      `INSERT INTO attendance (
         slot_id, occurrence_id, semester_id, subject_id,
         slot_type, slot_day, start_time, end_time,
         date, status, auto_marked
       )
       VALUES (?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, 0)
       ON CONFLICT(slot_id, date) DO UPDATE SET
         semester_id = excluded.semester_id,
         subject_id  = excluded.subject_id,
         slot_type   = excluded.slot_type,
         slot_day    = excluded.slot_day,
         start_time  = excluded.start_time,
         end_time    = excluded.end_time,
         status      = excluded.status,
         auto_marked = 0`
    )

    const upsertOcc = db().prepare(
      `INSERT INTO attendance (
         slot_id, occurrence_id, semester_id, subject_id,
         slot_type, slot_day, start_time, end_time,
         date, status, auto_marked
       )
       VALUES (NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
       ON CONFLICT(occurrence_id, date) DO UPDATE SET
         semester_id = excluded.semester_id,
         subject_id  = excluded.subject_id,
         slot_type   = excluded.slot_type,
         slot_day    = excluded.slot_day,
         start_time  = excluded.start_time,
         end_time    = excluded.end_time,
         status      = excluded.status,
         auto_marked = 0`
    )

    const markAll = db().transaction(() => {
      for (const slot of slots) {
        upsertSlot.run(
          slot.id,
          slot.semester_id,
          slot.subject_id,
          slot.type,
          slot.day,
          slot.start_time,
          slot.end_time,
          date,
          status
        )
      }
      for (const occ of occurrences) {
        upsertOcc.run(
          occ.id,
          occ.semester_id,
          occ.subject_id,
          occ.slot_type,
          dayOfWeek,
          occ.start_time,
          occ.end_time,
          date,
          status
        )
      }
    })

    markAll()

    return { ok: true, count: slots.length + occurrences.length }
  })

  // Get subject-level stats (with component breakdown) for active non-archived subjects using 2 aggregate queries
  ipcMain.handle('attendance:getSubjectStats', () => {
    const semester = db()
      .prepare(
        `SELECT * FROM semesters
         WHERE is_active = 1 AND is_archived = 0
         ORDER BY id DESC LIMIT 1`
      )
      .get() as { id: number; requirement: number } | undefined

    if (!semester) return []

    const subjects = db()
      .prepare(`SELECT * FROM subjects WHERE semester_id = ? AND is_archived = 0 ORDER BY name`)
      .all(semester.id) as Subject[]

    if (subjects.length === 0) return []

    const subjectRows = db()
      .prepare(
        `SELECT
           a.subject_id,
           SUM(CASE WHEN a.status = 'present'   THEN 1 ELSE 0 END) as present,
           SUM(CASE WHEN a.status = 'absent'    THEN 1 ELSE 0 END) as absent,
           SUM(CASE WHEN a.status = 'cancelled' THEN 1 ELSE 0 END) as cancelled
         FROM attendance a
         JOIN subjects s ON s.id = a.subject_id
         WHERE a.semester_id = ?
           AND s.is_archived = 0
           AND a.status != 'holiday'
         GROUP BY a.subject_id`
      )
      .all(semester.id) as Array<{
      subject_id: number
      present: number | null
      absent: number | null
      cancelled: number | null
    }>

    const componentRows = db()
      .prepare(
        `SELECT
           a.subject_id,
           a.slot_type as type,
           SUM(CASE WHEN a.status = 'present'   THEN 1 ELSE 0 END) as present,
           SUM(CASE WHEN a.status = 'absent'    THEN 1 ELSE 0 END) as absent,
           SUM(CASE WHEN a.status = 'cancelled' THEN 1 ELSE 0 END) as cancelled
         FROM attendance a
         JOIN subjects s ON s.id = a.subject_id
         WHERE a.semester_id = ?
           AND s.is_archived = 0
           AND a.status != 'holiday'
         GROUP BY a.subject_id, a.slot_type`
      )
      .all(semester.id) as Array<{
      subject_id: number
      type: ComponentType
      present: number | null
      absent: number | null
      cancelled: number | null
    }>

    const subjectSummaryMap = new Map(subjectRows.map((r) => [r.subject_id, r]))
    const componentBySubject = new Map<
      number,
      Map<ComponentType, { present: number | null; absent: number | null; cancelled: number | null }>
    >()

    for (const row of componentRows) {
      let map = componentBySubject.get(row.subject_id)
      if (!map) {
        map = new Map()
        componentBySubject.set(row.subject_id, map)
      }
      map.set(row.type, row)
    }

    const condonation = computeSemesterCondonation(db(), semester.id)

    return subjects.map((subject): SubjectStats => {
      const subjectReq = resolveSubjectRequirement(semester.requirement, subject)
      const raw = subjectSummaryMap.get(subject.id)
      const stats = calculateAttendanceStats(
        raw?.present ?? 0,
        raw?.absent ?? 0,
        raw?.cancelled ?? 0,
        subjectReq
      )

      const subjectCondoned = condonation.allocation.creditedBySubject.get(subject.id) ?? 0
      const adjustedSubj =
        subjectCondoned > 0
          ? calculateAdjustedAttendanceStats(
              raw?.present ?? 0,
              raw?.absent ?? 0,
              raw?.cancelled ?? 0,
              subjectCondoned,
              subjectReq,
              condonation.policy.credit_mode
            )
          : null

      const compMap = componentBySubject.get(subject.id) ?? new Map()
      const componentStats: ComponentBreakdown[] = []

      for (const compType of COMPONENT_TYPES) {
        const enabled =
          (compType === 'Lecture' && subject.has_lecture === 1) ||
          (compType === 'Practical' && subject.has_practical === 1) ||
          (compType === 'Tutorial' && subject.has_tutorial === 1)
        const row = compMap.get(compType)
        if (!enabled && !row) continue

        const compReq = resolveComponentRequirement(semester.requirement, subject, compType)
        const cs = calculateAttendanceStats(
          row?.present ?? 0,
          row?.absent ?? 0,
          row?.cancelled ?? 0,
          compReq
        )
        const compCondoned =
          condonation.allocation.creditedBySubjectComponent.get(`${subject.id}:${compType}`) ?? 0
        const adjustedComp =
          compCondoned > 0
            ? calculateAdjustedAttendanceStats(
                row?.present ?? 0,
                row?.absent ?? 0,
                row?.cancelled ?? 0,
                compCondoned,
                compReq,
                condonation.policy.credit_mode
              )
            : null

        componentStats.push({
          type: compType,
          total: cs.total,
          present: cs.present,
          absent: cs.absent,
          cancelled: cs.cancelled,
          percentage: cs.percentage,
          requirement: compReq,
          safeBunks: cs.safeBunks,
          lecturesNeeded: cs.lecturesNeeded,
          status: cs.status,
          ...(adjustedComp
            ? {
                condonedCount: compCondoned,
                adjustedPresent: adjustedComp.present,
                adjustedAbsent: adjustedComp.absent,
                adjustedTotal: adjustedComp.total,
                adjustedPercentage: adjustedComp.percentage,
                adjustedSafeBunks: adjustedComp.safeBunks,
                adjustedLecturesNeeded: adjustedComp.lecturesNeeded,
                adjustedStatus: adjustedComp.status,
              }
            : {}),
        })
      }

      return {
        subject,
        total: stats.total,
        present: stats.present,
        absent: stats.absent,
        cancelled: stats.cancelled,
        percentage: stats.percentage,
        requirement: subjectReq,
        safeBunks: stats.safeBunks,
        lecturesNeeded: stats.lecturesNeeded,
        maxMissable: stats.safeBunks,
        status: stats.status,
        componentStats,
        ...(adjustedSubj
          ? {
              condonedCount: subjectCondoned,
              adjustedPresent: adjustedSubj.present,
              adjustedAbsent: adjustedSubj.absent,
              adjustedTotal: adjustedSubj.total,
              adjustedPercentage: adjustedSubj.percentage,
              adjustedSafeBunks: adjustedSubj.safeBunks,
              adjustedLecturesNeeded: adjustedSubj.lecturesNeeded,
              adjustedStatus: adjustedSubj.status,
            }
          : {}),
      }
    })
  })

  // Get overall stats for active semester (includes historical archived-subject attendance)
  ipcMain.handle('attendance:getOverallStats', (): OverallStats | null => {
    const semester = db()
      .prepare(
        `SELECT * FROM semesters
         WHERE is_active = 1 AND is_archived = 0
         ORDER BY id DESC LIMIT 1`
      )
      .get() as { id: number; requirement: number } | undefined

    if (!semester) return null

    const raw = db()
      .prepare(
        `SELECT
           SUM(CASE WHEN a.status = 'present'   THEN 1 ELSE 0 END) as present,
           SUM(CASE WHEN a.status = 'absent'    THEN 1 ELSE 0 END) as absent,
           SUM(CASE WHEN a.status = 'cancelled' THEN 1 ELSE 0 END) as cancelled
         FROM attendance a
         WHERE a.semester_id = ?
           AND a.status != 'holiday'`
      )
      .get(semester.id) as
      | { present: number | null; absent: number | null; cancelled: number | null }
      | undefined

    const stats = calculateAttendanceStats(
      raw?.present ?? 0,
      raw?.absent ?? 0,
      raw?.cancelled ?? 0,
      semester.requirement
    )

    const condonation = computeSemesterCondonation(db(), semester.id)
    const totalCondoned = condonation.allocation.totalCredited
    const adjustedOverall =
      totalCondoned > 0
        ? calculateAdjustedAttendanceStats(
            raw?.present ?? 0,
            raw?.absent ?? 0,
            raw?.cancelled ?? 0,
            totalCondoned,
            semester.requirement,
            condonation.policy.credit_mode
          )
        : null

    return {
      totalLectures: stats.total,
      attended: stats.present,
      missed: stats.absent,
      percentage: stats.percentage,
      safeBunks: stats.safeBunks,
      lecturesNeeded: stats.lecturesNeeded,
      requirement: semester.requirement,
      ...(adjustedOverall
        ? {
            condonedCount: totalCondoned,
            adjustedAttended: adjustedOverall.present,
            adjustedMissed: adjustedOverall.absent,
            adjustedTotal: adjustedOverall.total,
            adjustedPercentage: adjustedOverall.percentage,
            adjustedSafeBunks: adjustedOverall.safeBunks,
            adjustedLecturesNeeded: adjustedOverall.lecturesNeeded,
          }
        : {}),
    }
  })

  // Get calendar data — per-day summary for a month (active semester, preserving archived-subject history)
  ipcMain.handle('attendance:getCalendarMonth', (_e, year: number, month: number) => {
    if (
      !Number.isInteger(year) ||
      year < 1000 ||
      year > 9999 ||
      !Number.isInteger(month) ||
      month < 1 ||
      month > 12
    ) {
      throw new Error('Invalid year or month')
    }

    const semester = db()
      .prepare(
        `SELECT id FROM semesters
         WHERE is_active = 1 AND is_archived = 0
         ORDER BY id DESC LIMIT 1`
      )
      .get() as { id: number } | undefined
    if (!semester) return []

    const daysInMonth = new Date(year, month, 0).getDate()
    const mm = String(month).padStart(2, '0')
    const startDate = `${year}-${mm}-01`
    const endDate = `${year}-${mm}-${String(daysInMonth).padStart(2, '0')}`

    return db()
      .prepare(
        `SELECT
           a.date,
           COUNT(*) as total,
           SUM(CASE WHEN a.status = 'present'   THEN 1 ELSE 0 END) as present,
           SUM(CASE WHEN a.status = 'absent'    THEN 1 ELSE 0 END) as absent,
           SUM(CASE WHEN a.status = 'cancelled' THEN 1 ELSE 0 END) as cancelled
         FROM attendance a
         WHERE a.semester_id = ?
           AND a.date BETWEEN ? AND ?
           AND a.status != 'holiday'
         GROUP BY a.date`
      )
      .all(semester.id, startDate, endDate)
  })

  // History: paginated attendance records using snapshot columns
  ipcMain.handle('attendance:getHistory', (_e, limit = 100, offset = 0) => {
    if (!Number.isInteger(limit) || limit <= 0) {
      throw new Error('Invalid limit: must be a positive integer')
    }
    if (!Number.isInteger(offset) || offset < 0) {
      throw new Error('Invalid offset: must be a non-negative integer')
    }
    const safeLimit = Math.min(limit, 1000)

    const semester = db()
      .prepare(
        `SELECT id FROM semesters
         WHERE is_active = 1 AND is_archived = 0
         ORDER BY id DESC LIMIT 1`
      )
      .get() as { id: number } | undefined

    if (!semester) return []

    return db()
      .prepare(
        `SELECT
           a.id, a.slot_id, a.occurrence_id, a.semester_id, a.subject_id,
           a.slot_type, a.slot_day, a.start_time, a.end_time,
           a.date, a.status, a.auto_marked,
           s.name as subject_name,
           co.kind as occurrence_kind
         FROM attendance a
         JOIN subjects s ON s.id = a.subject_id
         LEFT JOIN timetable_slots ts ON ts.id = a.slot_id
         LEFT JOIN class_occurrences co ON co.id = a.occurrence_id
         WHERE a.semester_id = ?
         ORDER BY a.date DESC, a.start_time
         LIMIT ? OFFSET ?`
      )
      .all(semester.id, safeLimit, offset) as AttendanceRecord[]
  })

  // Trigger auto-attendance sync manually
  ipcMain.handle('attendance:sync', () => {
    if (isDbMaintenanceLocked()) {
      return { markedCount: 0 }
    }
    return runAutoAttendance()
  })
}
