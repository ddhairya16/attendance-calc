import { ipcMain } from 'electron'
import type Database from 'better-sqlite3'
import { getDb } from '../db/database'
import { validatePositiveInt } from '../repositories/timetableRepo'
import {
  calculateCumulativeGpa,
  calculateSemesterGpa,
  computeAssessmentSummary,
  normalizeAndValidateGradingConfig,
  type SemesterGpaSummary,
  type SubjectGradeEvaluation,
} from '../../shared/gradeMath'
import type {
  Assessment,
  GradingProfile,
  GradingScaleConfig,
  Semester,
  SemesterRecordedResult,
  Subject,
  UpsertAssessmentPayload,
} from '../../shared/types'

interface GradingProfileRow {
  id: number
  name: string
  institution_name: string | null
  scale_type: GradingProfile['scale_type']
  max_points: number | null
  passing_percentage: number
  passing_grade_label: string | null
  bands_json: string
  is_default: number
  created_at: string
  updated_at: string
}

function rowToProfile(row: GradingProfileRow): GradingProfile {
  return {
    id: row.id,
    name: row.name,
    institution_name: row.institution_name,
    scale_type: row.scale_type,
    max_points: row.max_points,
    passing_percentage: row.passing_percentage,
    passing_grade_label: row.passing_grade_label,
    bands: JSON.parse(row.bands_json),
    is_default: row.is_default,
    created_at: row.created_at,
    updated_at: row.updated_at,
  }
}

export function profileToConfig(profile: GradingProfile): GradingScaleConfig {
  return {
    name: profile.name,
    institution_name: profile.institution_name,
    scale_type: profile.scale_type,
    max_points: profile.max_points,
    passing_percentage: profile.passing_percentage,
    passing_grade_label: profile.passing_grade_label,
    bands: profile.bands,
  }
}

export function resolveSemesterGradingForCreation(
  db: Database.Database,
  options: {
    gradingConfig?: GradingScaleConfig | null
    gradingProfileId?: number | null
    saveAsDefaultProfile?: boolean
  }
): { gradingProfileId: number | null; gradingSnapshotJson: string | null } {
  const nowIso = new Date().toISOString()

  if (options.gradingConfig) {
    const valid = normalizeAndValidateGradingConfig(options.gradingConfig)
    const snapshotJson = JSON.stringify(valid)

    if (options.saveAsDefaultProfile) {
      db.prepare(`UPDATE grading_profiles SET is_default = 0`).run()
      const res = db
        .prepare(
          `INSERT INTO grading_profiles (
             name, institution_name, scale_type, max_points,
             passing_percentage, passing_grade_label, bands_json,
             is_default, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
        )
        .run(
          valid.name,
          valid.institution_name,
          valid.scale_type,
          valid.max_points,
          valid.passing_percentage,
          valid.passing_grade_label,
          JSON.stringify(valid.bands),
          nowIso,
          nowIso
        )
      return {
        gradingProfileId: Number(res.lastInsertRowid),
        gradingSnapshotJson: snapshotJson,
      }
    }

    return {
      gradingProfileId: options.gradingProfileId ?? null,
      gradingSnapshotJson: snapshotJson,
    }
  }

  if (options.gradingProfileId !== undefined && options.gradingProfileId !== null) {
    validatePositiveInt(options.gradingProfileId, 'gradingProfileId')
    const row = db
      .prepare(`SELECT * FROM grading_profiles WHERE id = ?`)
      .get(options.gradingProfileId) as GradingProfileRow | undefined
    if (!row) {
      throw new Error('Selected grading profile not found')
    }
    const config = profileToConfig(rowToProfile(row))
    return {
      gradingProfileId: row.id,
      gradingSnapshotJson: JSON.stringify(config),
    }
  }

  const defaultRow = db
    .prepare(`SELECT * FROM grading_profiles WHERE is_default = 1 ORDER BY id ASC LIMIT 1`)
    .get() as GradingProfileRow | undefined
  if (!defaultRow) {
    return { gradingProfileId: null, gradingSnapshotJson: null }
  }

  return {
    gradingProfileId: defaultRow.id,
    gradingSnapshotJson: JSON.stringify(profileToConfig(rowToProfile(defaultRow))),
  }
}

function validateAssessmentFields(
  payload: Partial<UpsertAssessmentPayload>,
  requireAll: boolean
): {
  name?: string
  weight?: number
  max_marks?: number
  obtained_marks?: number | null
  sort_order?: number
} {
  const out: {
    name?: string
    weight?: number
    max_marks?: number
    obtained_marks?: number | null
    sort_order?: number
  } = {}

  if (requireAll || payload.name !== undefined) {
    const name = typeof payload.name === 'string' ? payload.name.trim() : ''
    if (!name) throw new Error('Assessment name is required')
    out.name = name
  }

  if (requireAll || payload.weight !== undefined) {
    if (
      typeof payload.weight !== 'number' ||
      !Number.isFinite(payload.weight) ||
      payload.weight < 0 ||
      payload.weight > 100
    ) {
      throw new Error('Assessment weight must be between 0 and 100')
    }
    out.weight = Math.round(payload.weight * 100) / 100
  }

  if (requireAll || payload.max_marks !== undefined) {
    if (typeof payload.max_marks !== 'number' || !Number.isFinite(payload.max_marks) || payload.max_marks <= 0) {
      throw new Error('Maximum marks must be greater than 0')
    }
    out.max_marks = Math.round(payload.max_marks * 100) / 100
  }

  if (payload.obtained_marks !== undefined) {
    if (payload.obtained_marks === null) {
      out.obtained_marks = null
    } else if (
      typeof payload.obtained_marks !== 'number' ||
      !Number.isFinite(payload.obtained_marks) ||
      payload.obtained_marks < 0
    ) {
      throw new Error('Obtained marks must be a non-negative number or blank')
    } else {
      out.obtained_marks = Math.round(payload.obtained_marks * 100) / 100
    }
  } else if (requireAll) {
    out.obtained_marks = null
  }

  if (payload.sort_order !== undefined) {
    if (typeof payload.sort_order !== 'number' || !Number.isInteger(payload.sort_order)) {
      throw new Error('Invalid sort_order')
    }
    out.sort_order = payload.sort_order
  }

  return out
}

function parseRecordedResult(json: string | null | undefined): SemesterRecordedResult | null {
  if (!json) return null
  try {
    const parsed = JSON.parse(json) as Partial<SemesterRecordedResult>
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.subjectSnapshots)) {
      return null
    }
    return parsed as SemesterRecordedResult
  } catch {
    return null
  }
}

function buildSummaryFromRecordedResult(
  sem: Pick<Semester, 'id' | 'name'>,
  recorded: SemesterRecordedResult,
  subjects: Subject[],
  assessmentsBySub: Map<number, Assessment[]>
): SemesterGpaSummary {
  const subjectMap = new Map(subjects.map((s) => [s.id, s]))

  const subjectEvaluations: SubjectGradeEvaluation[] = recorded.subjectSnapshots.map((snap) => {
    const subject = subjectMap.get(snap.subjectId)
    const assessmentSummary = computeAssessmentSummary(assessmentsBySub.get(snap.subjectId) ?? [])
    const numericValueForGpa =
      recorded.scaleType === 'percentage' ? snap.percentage : snap.gradePoints

    const status: SubjectGradeEvaluation['status'] =
      snap.gradingMode === 'audit'
        ? 'audit'
        : snap.gradingMode === 'pass_fail'
        ? snap.isPassing === null
          ? 'pending'
          : 'evaluated'
        : numericValueForGpa !== null
        ? 'evaluated'
        : 'pending'

    const includedInSgpa =
      snap.gradingMode === 'graded' && numericValueForGpa !== null && snap.credits > 0
    const includedInCgpa = includedInSgpa && !snap.excludeFromCgpa

    return {
      subjectId: snap.subjectId,
      subjectName: snap.subjectName,
      credits: snap.credits,
      gradingMode: snap.gradingMode,
      excludeFromCgpa: snap.excludeFromCgpa,
      gradeEntryMode: subject?.grade_entry_mode ?? 'auto',
      assessmentSummary,
      percentage: snap.percentage,
      gradeLabel: snap.gradeLabel,
      gradePoints: snap.gradePoints,
      numericValueForGpa,
      isPassing: snap.isPassing,
      includedInSgpa,
      includedInCgpa,
      status,
    }
  })

  return {
    semesterId: sem.id,
    semesterName: sem.name,
    scaleType: recorded.scaleType,
    maxPoints: recorded.maxPoints,
    scaleName: recorded.scaleName,
    sgpa: recorded.sgpa,
    sgpaCredits: recorded.sgpaCredits,
    earnedCredits: recorded.earnedCredits,
    cgpaCredits: recorded.cgpaCredits,
    cgpaWeightedSum: recorded.cgpaWeightedSum,
    subjectEvaluations,
  }
}

export function registerGradingHandlers(): void {
  const db = () => getDb()

  // Profiles
  ipcMain.handle('grading:getProfiles', () => {
    const rows = db()
      .prepare(`SELECT * FROM grading_profiles ORDER BY is_default DESC, id ASC`)
      .all() as GradingProfileRow[]
    return rows.map(rowToProfile)
  })

  ipcMain.handle(
    'grading:createProfile',
    (_e, config: GradingScaleConfig, setAsDefault = false) => {
      const valid = normalizeAndValidateGradingConfig(config)
      const nowIso = new Date().toISOString()

      const createTx = db().transaction(() => {
        if (setAsDefault) {
          db().prepare(`UPDATE grading_profiles SET is_default = 0`).run()
        }
        const res = db()
          .prepare(
            `INSERT INTO grading_profiles (
               name, institution_name, scale_type, max_points,
               passing_percentage, passing_grade_label, bands_json,
               is_default, created_at, updated_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            valid.name,
            valid.institution_name,
            valid.scale_type,
            valid.max_points,
            valid.passing_percentage,
            valid.passing_grade_label,
            JSON.stringify(valid.bands),
            setAsDefault ? 1 : 0,
            nowIso,
            nowIso
          )
        return Number(res.lastInsertRowid)
      })

      return { id: createTx() }
    }
  )

  // Updates ONLY the template profile (never modifies any existing semester's grading_snapshot_json)
  ipcMain.handle('grading:updateProfile', (_e, id: number, config: GradingScaleConfig) => {
    validatePositiveInt(id, 'grading profile id')
    const existing = db().prepare(`SELECT id FROM grading_profiles WHERE id = ?`).get(id)
    if (!existing) throw new Error('Grading profile not found')

    const valid = normalizeAndValidateGradingConfig(config)
    const nowIso = new Date().toISOString()

    db()
      .prepare(
        `UPDATE grading_profiles
         SET name = ?, institution_name = ?, scale_type = ?, max_points = ?,
             passing_percentage = ?, passing_grade_label = ?, bands_json = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(
        valid.name,
        valid.institution_name,
        valid.scale_type,
        valid.max_points,
        valid.passing_percentage,
        valid.passing_grade_label,
        JSON.stringify(valid.bands),
        nowIso,
        id
      )

    return { ok: true }
  })

  ipcMain.handle('grading:setDefaultProfile', (_e, id: number) => {
    validatePositiveInt(id, 'grading profile id')
    const existing = db().prepare(`SELECT id FROM grading_profiles WHERE id = ?`).get(id)
    if (!existing) throw new Error('Grading profile not found')

    const tx = db().transaction(() => {
      db().prepare(`UPDATE grading_profiles SET is_default = 0`).run()
      db().prepare(`UPDATE grading_profiles SET is_default = 1 WHERE id = ?`).run(id)
    })
    tx()
    return { ok: true }
  })

  ipcMain.handle('grading:deleteProfile', (_e, id: number) => {
    validatePositiveInt(id, 'grading profile id')
    const existing = db()
      .prepare(`SELECT id, is_default FROM grading_profiles WHERE id = ?`)
      .get(id) as { id: number; is_default: number } | undefined
    if (!existing) throw new Error('Grading profile not found')

    const total = (
      db().prepare(`SELECT COUNT(*) as cnt FROM grading_profiles`).get() as { cnt: number }
    ).cnt
    if (total <= 1) {
      throw new Error('Cannot delete the only remaining grading profile')
    }

    const tx = db().transaction(() => {
      db().prepare(`DELETE FROM grading_profiles WHERE id = ?`).run(id)
      if (existing.is_default === 1) {
        const next = db()
          .prepare(`SELECT id FROM grading_profiles ORDER BY id ASC LIMIT 1`)
          .get() as { id: number } | undefined
        if (next) {
          db().prepare(`UPDATE grading_profiles SET is_default = 1 WHERE id = ?`).run(next.id)
        }
      }
    })
    tx()
    return { ok: true }
  })

  // Explicitly updates a single semester's frozen grading snapshot
  ipcMain.handle(
    'grading:updateSemesterSnapshot',
    (_e, semesterId: number, config: GradingScaleConfig, profileId?: number | null) => {
      validatePositiveInt(semesterId, 'semester id')
      const sem = db()
        .prepare(`SELECT id, is_archived, is_grades_locked FROM semesters WHERE id = ?`)
        .get(semesterId) as
        | { id: number; is_archived: number; is_grades_locked: number }
        | undefined
      if (!sem) throw new Error('Semester not found')
      if (sem.is_archived === 1) {
        throw new Error('Cannot edit grading system on an archived semester')
      }
      if (sem.is_grades_locked === 1) {
        throw new Error(
          'Semester grades are finalized; unlock the semester in Grades before changing the grading system'
        )
      }

      const valid = normalizeAndValidateGradingConfig(config)
      const resolvedProfileId =
        profileId !== undefined && profileId !== null
          ? validatePositiveInt(profileId, 'grading profile id')
          : null

      db()
        .prepare(
          `UPDATE semesters
           SET grading_profile_id = ?, grading_snapshot_json = ?
           WHERE id = ?`
        )
        .run(resolvedProfileId, JSON.stringify(valid), semesterId)

      return { ok: true }
    }
  )

  // Assessments
  ipcMain.handle('grading:getAssessments', (_e, subjectId: number) => {
    validatePositiveInt(subjectId, 'subject id')
    return db()
      .prepare(`SELECT * FROM assessments WHERE subject_id = ? ORDER BY sort_order ASC, id ASC`)
      .all(subjectId) as Assessment[]
  })

  ipcMain.handle('grading:getSemesterAssessments', (_e, semesterId?: number) => {
    let targetSemId = semesterId
    if (targetSemId !== undefined) {
      validatePositiveInt(targetSemId, 'semester id')
    } else {
      const active = db()
        .prepare(
          `SELECT id FROM semesters WHERE is_active = 1 AND is_archived = 0 ORDER BY id DESC LIMIT 1`
        )
        .get() as { id: number } | undefined
      if (!active) return []
      targetSemId = active.id
    }

    return db()
      .prepare(
        `SELECT * FROM assessments WHERE semester_id = ? ORDER BY subject_id ASC, sort_order ASC, id ASC`
      )
      .all(targetSemId) as Assessment[]
  })

  ipcMain.handle('grading:createAssessment', (_e, payload: UpsertAssessmentPayload) => {
    const subjectId = validatePositiveInt(payload?.subject_id, 'subject_id')
    const subject = db()
      .prepare(
        `SELECT s.id, s.semester_id, s.is_archived, sem.is_archived as sem_archived, sem.is_grades_locked as sem_grades_locked
         FROM subjects s
         JOIN semesters sem ON sem.id = s.semester_id
         WHERE s.id = ?`
      )
      .get(subjectId) as
      | {
          id: number
          semester_id: number
          is_archived: number
          sem_archived: number
          sem_grades_locked: number
        }
      | undefined
    if (!subject) throw new Error('Subject not found')
    if (subject.sem_grades_locked === 1) {
      throw new Error(
        'Semester grades are finalized; unlock the semester in Grades before editing assessments'
      )
    }
    if (subject.is_archived !== 0 || subject.sem_archived !== 0) {
      throw new Error('Cannot add assessment to an archived subject or semester')
    }

    const valid = validateAssessmentFields(payload, true)
    if (
      valid.obtained_marks !== undefined &&
      valid.obtained_marks !== null &&
      valid.max_marks !== undefined &&
      valid.obtained_marks > valid.max_marks
    ) {
      throw new Error('Obtained marks cannot exceed maximum marks')
    }

    const nextOrder =
      valid.sort_order ??
      ((
        db()
          .prepare(`SELECT COALESCE(MAX(sort_order), -1) + 1 as next_order FROM assessments WHERE subject_id = ?`)
          .get(subjectId) as { next_order: number }
      ).next_order)

    const res = db()
      .prepare(
        `INSERT INTO assessments (semester_id, subject_id, name, weight, max_marks, obtained_marks, sort_order)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        subject.semester_id,
        subjectId,
        valid.name,
        valid.weight,
        valid.max_marks,
        valid.obtained_marks ?? null,
        nextOrder
      )

    return { id: Number(res.lastInsertRowid) }
  })

  ipcMain.handle(
    'grading:updateAssessment',
    (_e, id: number, payload: Partial<UpsertAssessmentPayload>) => {
      validatePositiveInt(id, 'assessment id')
      const current = db()
        .prepare(
          `SELECT a.*, s.is_archived as sub_archived, sem.is_archived as sem_archived, sem.is_grades_locked as sem_grades_locked
           FROM assessments a
           JOIN subjects s ON s.id = a.subject_id
           JOIN semesters sem ON sem.id = a.semester_id
           WHERE a.id = ?`
        )
        .get(id) as
        | (Assessment & {
            sub_archived: number
            sem_archived: number
            sem_grades_locked: number
          })
        | undefined
      if (!current) throw new Error('Assessment not found')
      if (current.sem_grades_locked === 1) {
        throw new Error(
          'Semester grades are finalized; unlock the semester in Grades before editing assessments'
        )
      }
      if (current.sub_archived !== 0 || current.sem_archived !== 0) {
        throw new Error('Cannot edit assessment for an archived subject or semester')
      }

      const valid = validateAssessmentFields(payload ?? {}, false)
      const nextName = valid.name ?? current.name
      const nextWeight = valid.weight ?? current.weight
      const nextMax = valid.max_marks ?? current.max_marks
      const nextObtained =
        valid.obtained_marks !== undefined ? valid.obtained_marks : current.obtained_marks
      const nextOrder = valid.sort_order ?? current.sort_order

      if (nextObtained !== null && nextObtained > nextMax) {
        throw new Error('Obtained marks cannot exceed maximum marks')
      }

      db()
        .prepare(
          `UPDATE assessments
           SET name = ?, weight = ?, max_marks = ?, obtained_marks = ?, sort_order = ?
           WHERE id = ?`
        )
        .run(nextName, nextWeight, nextMax, nextObtained, nextOrder, id)

      return { ok: true }
    }
  )

  ipcMain.handle('grading:deleteAssessment', (_e, id: number) => {
    validatePositiveInt(id, 'assessment id')
    const existing = db()
      .prepare(
        `SELECT a.id, s.is_archived as sub_archived, sem.is_archived as sem_archived, sem.is_grades_locked as sem_grades_locked
         FROM assessments a
         JOIN subjects s ON s.id = a.subject_id
         JOIN semesters sem ON sem.id = a.semester_id
         WHERE a.id = ?`
      )
      .get(id) as
      | { id: number; sub_archived: number; sem_archived: number; sem_grades_locked: number }
      | undefined
    if (!existing) throw new Error('Assessment not found')
    if (existing.sem_grades_locked === 1) {
      throw new Error(
        'Semester grades are finalized; unlock the semester in Grades before editing assessments'
      )
    }
    if (existing.sub_archived !== 0 || existing.sem_archived !== 0) {
      throw new Error('Cannot delete assessment from an archived subject or semester')
    }
    db().prepare(`DELETE FROM assessments WHERE id = ?`).run(id)
    return { ok: true }
  })

  ipcMain.handle('grading:finalizeSemester', (_e, semesterId: number) => {
    validatePositiveInt(semesterId, 'semester id')
    const sem = db()
      .prepare(`SELECT * FROM semesters WHERE id = ?`)
      .get(semesterId) as (Omit<Semester, 'working_days'> & { working_days: string }) | undefined
    if (!sem) throw new Error('Semester not found')

    const subjects = db()
      .prepare(`SELECT * FROM subjects WHERE semester_id = ? AND is_archived = 0 ORDER BY name ASC`)
      .all(semesterId) as Subject[]

    const assessments = db()
      .prepare(`SELECT * FROM assessments WHERE semester_id = ? ORDER BY sort_order ASC, id ASC`)
      .all(semesterId) as Assessment[]

    const assessmentsBySub = new Map<number, Assessment[]>()
    for (const a of assessments) {
      const list = assessmentsBySub.get(a.subject_id) ?? []
      list.push(a)
      assessmentsBySub.set(a.subject_id, list)
    }

    const summary = calculateSemesterGpa(sem, subjects, assessmentsBySub)
    const recorded: SemesterRecordedResult = {
      recordedAt: new Date().toISOString(),
      scaleType: summary.scaleType,
      maxPoints: summary.maxPoints,
      scaleName: summary.scaleName,
      sgpa: summary.sgpa,
      sgpaCredits: summary.sgpaCredits,
      earnedCredits: summary.earnedCredits,
      cgpaCredits: summary.cgpaCredits,
      cgpaWeightedSum: summary.cgpaWeightedSum,
      subjectSnapshots: summary.subjectEvaluations.map((ev) => ({
        subjectId: ev.subjectId,
        subjectName: ev.subjectName,
        credits: ev.credits,
        gradingMode: ev.gradingMode,
        excludeFromCgpa: ev.excludeFromCgpa,
        percentage: ev.percentage,
        gradeLabel: ev.gradeLabel,
        gradePoints: ev.gradePoints,
        isPassing: ev.isPassing,
      })),
    }

    db()
      .prepare(
        `UPDATE semesters
         SET is_grades_locked = 1, recorded_result_json = ?
         WHERE id = ?`
      )
      .run(JSON.stringify(recorded), semesterId)

    return { ok: true }
  })

  ipcMain.handle('grading:unlockSemester', (_e, semesterId: number) => {
    validatePositiveInt(semesterId, 'semester id')
    const sem = db().prepare(`SELECT id FROM semesters WHERE id = ?`).get(semesterId)
    if (!sem) throw new Error('Semester not found')

    db().prepare(`UPDATE semesters SET is_grades_locked = 0 WHERE id = ?`).run(semesterId)
    return { ok: true }
  })

  // Computed summary across all non-archived semesters (SGPA per semester + scale-safe CGPA)
  ipcMain.handle('grading:getSummary', () => {
    const semesters = db()
      .prepare(`SELECT * FROM semesters WHERE is_archived = 0 ORDER BY start_date ASC, id ASC`)
      .all() as Array<Omit<Semester, 'working_days'> & { working_days: string }>

    const allSubjects = db()
      .prepare(`SELECT * FROM subjects WHERE is_archived = 0 ORDER BY name ASC`)
      .all() as Subject[]

    const allAssessments = db()
      .prepare(`SELECT * FROM assessments ORDER BY sort_order ASC, id ASC`)
      .all() as Assessment[]

    const subjectsBySem = new Map<number, Subject[]>()
    for (const sub of allSubjects) {
      const list = subjectsBySem.get(sub.semester_id) ?? []
      list.push(sub)
      subjectsBySem.set(sub.semester_id, list)
    }

    const assessmentsBySub = new Map<number, Assessment[]>()
    for (const a of allAssessments) {
      const list = assessmentsBySub.get(a.subject_id) ?? []
      list.push(a)
      assessmentsBySub.set(a.subject_id, list)
    }

    const semesterSummaries: SemesterGpaSummary[] = semesters.map((sem) => {
      const subjects = subjectsBySem.get(sem.id) ?? []
      if (sem.is_grades_locked === 1) {
        const recorded = parseRecordedResult(sem.recorded_result_json)
        if (recorded) {
          return buildSummaryFromRecordedResult(sem, recorded, subjects, assessmentsBySub)
        }
      }
      return calculateSemesterGpa(sem, subjects, assessmentsBySub)
    })

    const cumulative = calculateCumulativeGpa(semesterSummaries)

    return {
      semesterSummaries,
      cumulative,
    }
  })
}
