import { randomUUID } from 'crypto'
import type Database from 'better-sqlite3'
import { addDaysToDateStr, isValidDateStr, toLocalDateStr } from '../../shared/dateUtils'
import type {
  ComponentType,
  CreateSlotPayload,
  DayOfWeek,
  TimetableApplyMode,
  TimetableSlot,
} from '../../shared/types'

export const VALID_DAYS = new Set<DayOfWeek>(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'])
export const VALID_TYPES = new Set<ComponentType>(['Lecture', 'Practical', 'Tutorial'])
const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/

export function validateSlotFields(fields: {
  type: ComponentType
  day: DayOfWeek
  start_time: string
  end_time: string
}): void {
  if (!VALID_TYPES.has(fields.type)) {
    throw new Error('Invalid slot component type')
  }
  if (!VALID_DAYS.has(fields.day)) {
    throw new Error('Invalid day of week')
  }
  if (
    typeof fields.start_time !== 'string' ||
    typeof fields.end_time !== 'string' ||
    !TIME_RE.test(fields.start_time) ||
    !TIME_RE.test(fields.end_time)
  ) {
    throw new Error('Start and end times must be in valid HH:MM (24-hour) format')
  }
  if (fields.end_time <= fields.start_time) {
    throw new Error('End time must be after start time')
  }
}

export function validatePositiveInt(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value <= 0) {
    throw new Error(`Invalid ${label}`)
  }
  return value
}

interface SlotRow extends TimetableSlot {
  schedule_group_id: string
  version: number
  effective_from: string | null
  effective_to: string | null
  is_archived: number
}

function assertDisjointGroupRanges(db: Database.Database, scheduleGroupId: string): void {
  const rows = db
    .prepare(
      `SELECT id, version, effective_from, effective_to
       FROM timetable_slots
       WHERE schedule_group_id = ?
       ORDER BY COALESCE(effective_from, '0000-01-01') ASC, version ASC, id ASC`
    )
    .all(scheduleGroupId) as Array<{
    id: number
    version: number
    effective_from: string | null
    effective_to: string | null
  }>

  for (const row of rows) {
    if (
      row.effective_from !== null &&
      row.effective_to !== null &&
      row.effective_from > row.effective_to
    ) {
      throw new Error(
        `Invalid effective range for slot ${row.id}: ${row.effective_from} > ${row.effective_to}`
      )
    }
  }

  for (let i = 1; i < rows.length; i++) {
    const prev = rows[i - 1]
    const curr = rows[i]
    const prevEnd = prev.effective_to ?? '9999-12-31'
    const currStart = curr.effective_from ?? '0000-01-01'
    if (currStart <= prevEnd) {
      throw new Error(
        `Overlapping effective date ranges in schedule group ${scheduleGroupId}: [${prev.effective_from ?? '-inf'}, ${prevEnd}] and [${currStart}, ${curr.effective_to ?? '+inf'}]`
      )
    }
  }
}

export function getActiveSlotsForSemester(
  db: Database.Database,
  semesterId: number
): TimetableSlot[] {
  return db
    .prepare(
      `SELECT ts.*, s.name as subject_name
       FROM timetable_slots ts
       JOIN subjects s ON s.id = ts.subject_id
       WHERE s.semester_id = ?
         AND s.is_archived = 0
         AND ts.is_archived = 0
       ORDER BY ts.day, ts.start_time, ts.id`
    )
    .all(semesterId) as TimetableSlot[]
}

export function getEffectiveSlotsForDate(
  db: Database.Database,
  semesterId: number,
  dayOfWeek: DayOfWeek,
  dateStr: string
): Array<TimetableSlot & { subject_name: string; semester_id: number }> {
  return db
    .prepare(
      `SELECT ts.*, s.name as subject_name, s.semester_id
       FROM timetable_slots ts
       JOIN subjects s ON s.id = ts.subject_id
       WHERE s.semester_id = ?
         AND ts.day = ?
         AND (s.is_archived = 0 OR (s.last_active_date IS NOT NULL AND s.last_active_date >= ?))
         AND (ts.effective_from IS NULL OR ts.effective_from <= ?)
         AND (ts.effective_to IS NULL OR ts.effective_to >= ?)
       ORDER BY ts.start_time, ts.id`
    )
    .all(semesterId, dayOfWeek, dateStr, dateStr, dateStr) as Array<
    TimetableSlot & { subject_name: string; semester_id: number }
  >
}

export function createSlot(db: Database.Database, payload: CreateSlotPayload): { id: number } {
  const subjectId = validatePositiveInt(payload?.subject_id, 'subject_id')
  validateSlotFields(payload)

  const subject = db
    .prepare(`SELECT id, is_archived FROM subjects WHERE id = ?`)
    .get(subjectId) as { id: number; is_archived: number } | undefined
  if (!subject) {
    throw new Error('Subject not found')
  }
  if (subject.is_archived !== 0) {
    throw new Error('Cannot create timetable slot for an archived subject')
  }

  const groupId = randomUUID()
  const result = db
    .prepare(
      `INSERT INTO timetable_slots (
         subject_id, type, day, start_time, end_time,
         schedule_group_id, version, effective_from, effective_to, is_archived
       ) VALUES (?, ?, ?, ?, ?, ?, 1, NULL, NULL, 0)`
    )
    .run(subjectId, payload.type, payload.day, payload.start_time, payload.end_time, groupId)

  return { id: Number(result.lastInsertRowid) }
}

export function updateSlotVersioned(
  db: Database.Database,
  id: number,
  payload: Partial<CreateSlotPayload>,
  applyMode: TimetableApplyMode = 'next_day',
  todayStr: string = toLocalDateStr(new Date())
): { ok: boolean; versioned: boolean; id: number } {
  validatePositiveInt(id, 'slot id')
  if (applyMode !== 'next_day' && applyMode !== 'today') {
    throw new Error('Invalid timetable apply mode')
  }
  if (!isValidDateStr(todayStr)) {
    throw new Error(`Invalid todayStr: "${todayStr}"`)
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new Error('Invalid slot update payload')
  }

  const current = db.prepare(`SELECT * FROM timetable_slots WHERE id = ?`).get(id) as
    | SlotRow
    | undefined
  if (!current) {
    throw new Error('Slot not found')
  }
  if (current.is_archived !== 0) {
    throw new Error('Cannot update an archived timetable slot')
  }

  const subjectId = validatePositiveInt(payload.subject_id ?? current.subject_id, 'subject_id')
  const subject = db
    .prepare(`SELECT id, is_archived FROM subjects WHERE id = ?`)
    .get(subjectId) as { id: number; is_archived: number } | undefined
  if (!subject) {
    throw new Error('Subject not found')
  }
  if (subject.is_archived !== 0) {
    throw new Error('Cannot assign timetable slot to an archived subject')
  }

  const merged = {
    subject_id: subjectId,
    type: payload.type ?? current.type,
    day: payload.day ?? current.day,
    start_time: payload.start_time ?? current.start_time,
    end_time: payload.end_time ?? current.end_time,
  }
  validateSlotFields(merged)

  const attCount = (
    db.prepare(`SELECT COUNT(*) as cnt FROM attendance WHERE slot_id = ?`).get(id) as {
      cnt: number
    }
  ).cnt
  const hasAnyAttendance = attCount > 0
  const isFutureVersion = current.effective_from !== null && current.effective_from > todayStr

  if (!hasAnyAttendance || isFutureVersion) {
    const runInPlace = db.transaction(() => {
      if (isFutureVersion && applyMode === 'today') {
        const groupTodayAtt = (
          db
            .prepare(
              `SELECT COUNT(*) as cnt
               FROM attendance a
               JOIN timetable_slots ts ON ts.id = a.slot_id
               WHERE ts.schedule_group_id = ? AND a.date >= ?`
            )
            .get(current.schedule_group_id, todayStr) as { cnt: number }
        ).cnt

        if (groupTodayAtt > 0) {
          throw new Error(
            'Today already has an attendance record for this slot; apply changes starting tomorrow instead'
          )
        }

        const yesterdayStr = addDaysToDateStr(todayStr, -1)
        db.prepare(
          `UPDATE timetable_slots
           SET effective_to = ?, is_archived = 1
           WHERE schedule_group_id = ?
             AND id != ?
             AND (effective_to IS NULL OR effective_to >= ?)`
        ).run(yesterdayStr, current.schedule_group_id, current.id, todayStr)

        db.prepare(
          `UPDATE timetable_slots
           SET subject_id = ?, type = ?, day = ?, start_time = ?, end_time = ?, effective_from = ?
           WHERE id = ?`
        ).run(
          merged.subject_id,
          merged.type,
          merged.day,
          merged.start_time,
          merged.end_time,
          todayStr,
          id
        )
      } else {
        db.prepare(
          `UPDATE timetable_slots
           SET subject_id = ?, type = ?, day = ?, start_time = ?, end_time = ?
           WHERE id = ?`
        ).run(
          merged.subject_id,
          merged.type,
          merged.day,
          merged.start_time,
          merged.end_time,
          id
        )
      }

      assertDisjointGroupRanges(db, current.schedule_group_id)
    })

    runInPlace()
    return { ok: true, versioned: false, id }
  }

  // Historical attendance exists and slot is effective on or before todayStr
  if (applyMode === 'today') {
    const todayAtt = (
      db
        .prepare(`SELECT COUNT(*) as cnt FROM attendance WHERE slot_id = ? AND date >= ?`)
        .get(id, todayStr) as { cnt: number }
    ).cnt
    if (todayAtt > 0) {
      throw new Error(
        'Today already has an attendance record for this slot; apply changes starting tomorrow instead'
      )
    }
  }

  const yesterdayStr = addDaysToDateStr(todayStr, -1)
  const tomorrowStr = addDaysToDateStr(todayStr, 1)
  const closeAt = applyMode === 'next_day' ? todayStr : yesterdayStr
  const newFrom = applyMode === 'next_day' ? tomorrowStr : todayStr

  const runVersioned = db.transaction(() => {
    const reusableFuture = db
      .prepare(
        `SELECT ts.*
         FROM timetable_slots ts
         WHERE ts.schedule_group_id = ?
           AND ts.id != ?
           AND ts.effective_from IS NOT NULL
           AND ts.effective_from >= ?
           AND NOT EXISTS (SELECT 1 FROM attendance a WHERE a.slot_id = ts.id)
         ORDER BY ts.version DESC
         LIMIT 1`
      )
      .get(current.schedule_group_id, id, newFrom) as SlotRow | undefined

    db.prepare(
      `UPDATE timetable_slots
       SET effective_to = ?, is_archived = 1
       WHERE id = ?`
    ).run(closeAt, id)

    let activeVersionId: number
    if (reusableFuture) {
      db.prepare(
        `UPDATE timetable_slots
         SET subject_id = ?, type = ?, day = ?, start_time = ?, end_time = ?,
             effective_from = ?, effective_to = NULL, is_archived = 0
         WHERE id = ?`
      ).run(
        merged.subject_id,
        merged.type,
        merged.day,
        merged.start_time,
        merged.end_time,
        newFrom,
        reusableFuture.id
      )
      activeVersionId = reusableFuture.id
    } else {
      const maxVer = (
        db
          .prepare(
            `SELECT COALESCE(MAX(version), 0) as max_ver
             FROM timetable_slots
             WHERE schedule_group_id = ?`
          )
          .get(current.schedule_group_id) as { max_ver: number }
      ).max_ver

      const insertRes = db
        .prepare(
          `INSERT INTO timetable_slots (
             subject_id, type, day, start_time, end_time,
             schedule_group_id, version, effective_from, effective_to, is_archived
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, 0)`
        )
        .run(
          merged.subject_id,
          merged.type,
          merged.day,
          merged.start_time,
          merged.end_time,
          current.schedule_group_id,
          maxVer + 1,
          newFrom
        )
      activeVersionId = Number(insertRes.lastInsertRowid)
    }

    assertDisjointGroupRanges(db, current.schedule_group_id)
    return activeVersionId
  })

  const newId = runVersioned()
  return { ok: true, versioned: true, id: newId }
}

export function deleteOrArchiveSlot(
  db: Database.Database,
  id: number,
  todayStr: string = toLocalDateStr(new Date()),
  applyMode: TimetableApplyMode = 'next_day'
): { ok: boolean; archived: boolean } {
  validatePositiveInt(id, 'slot id')
  if (!isValidDateStr(todayStr)) {
    throw new Error(`Invalid todayStr: "${todayStr}"`)
  }
  if (applyMode !== 'next_day' && applyMode !== 'today') {
    throw new Error('Invalid timetable apply mode')
  }

  const slot = db.prepare(`SELECT * FROM timetable_slots WHERE id = ?`).get(id) as
    | SlotRow
    | undefined
  if (!slot) {
    throw new Error('Slot not found')
  }

  const attSummary = db
    .prepare(`SELECT COUNT(*) as cnt, MAX(date) as max_date FROM attendance WHERE slot_id = ?`)
    .get(id) as { cnt: number; max_date: string | null }

  if (attSummary.cnt === 0) {
    db.prepare(`DELETE FROM timetable_slots WHERE id = ?`).run(id)
    return { ok: true, archived: false }
  }

  let effectiveTo: string
  if (applyMode === 'today') {
    const todayAtt = (
      db
        .prepare(`SELECT COUNT(*) as cnt FROM attendance WHERE slot_id = ? AND date >= ?`)
        .get(id, todayStr) as { cnt: number }
    ).cnt
    if (todayAtt > 0) {
      throw new Error(
        'Today already has an attendance record for this slot; stop it starting tomorrow instead'
      )
    }

    const yesterdayStr = addDaysToDateStr(todayStr, -1)
    effectiveTo = yesterdayStr
    if (attSummary.max_date !== null && attSummary.max_date > effectiveTo) {
      effectiveTo = attSummary.max_date
    }
    if (slot.effective_from !== null && slot.effective_from > effectiveTo) {
      effectiveTo = slot.effective_from
    }
  } else {
    effectiveTo = todayStr
    if (attSummary.max_date !== null && attSummary.max_date > effectiveTo) {
      effectiveTo = attSummary.max_date
    }
    if (slot.effective_from !== null && slot.effective_from > effectiveTo) {
      effectiveTo = slot.effective_from
    }
  }

  db.prepare(
    `UPDATE timetable_slots
     SET is_archived = 1, effective_to = ?
     WHERE id = ?`
  ).run(effectiveTo, id)

  return { ok: true, archived: true }
}
