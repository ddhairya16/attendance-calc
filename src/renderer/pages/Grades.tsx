import React, { useCallback, useEffect, useMemo, useState } from 'react'
import {
  getPresetConfig,
  normalizeAndValidateGradingConfig,
  parseGradingSnapshot,
  type CumulativeGpaResult,
  type SemesterGpaSummary,
} from '../../shared/gradeMath'
import type {
  Assessment,
  GradeEntryMode,
  GradingProfile,
  GradingScaleConfig,
  Semester,
  SemesterRecordedResult,
  Subject,
  SubjectGradingMode,
} from '../../shared/types'
import ConfirmModal from '../components/ConfirmModal'
import GradingProfileEditor from '../components/GradingProfileEditor'
import { toast } from '../components/Toast'
import {
  IconAlertTriangle,
  IconCheck,
  IconPencil,
  IconPlus,
  IconRefresh,
  IconShieldCheck,
  IconTrash,
} from '../components/Icons'

function formatGpaValue(val: number | null, scaleType: GradingScaleConfig['scale_type'] | null): string {
  if (val === null) return '—'
  if (scaleType === 'percentage') return `${val.toFixed(1)}%`
  return val.toFixed(2)
}

export default function GradesPage() {
  const [semester, setSemester] = useState<Semester | null>(null)
  const [subjects, setSubjects] = useState<Subject[]>([])
  const [assessments, setAssessments] = useState<Assessment[]>([])
  const [profiles, setProfiles] = useState<GradingProfile[]>([])
  const [summary, setSummary] = useState<{
    semesterSummaries: SemesterGpaSummary[]
    cumulative: CumulativeGpaResult
  } | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [confirmFinalizeOpen, setConfirmFinalizeOpen] = useState(false)
  const [lockingGrades, setLockingGrades] = useState(false)

  // Semester grading config editor (for unconfigured pre-v4 semesters or explicit edits)
  const [editingScale, setEditingScale] = useState(false)
  const [scaleDraft, setScaleDraft] = useState<GradingScaleConfig>(() => getPresetConfig('gpa_4'))
  const [scaleProfileId, setScaleProfileId] = useState<number | null>(null)
  const [savingScale, setSavingScale] = useState(false)

  // Expanded subject assessment panel
  const [expandedSubjectId, setExpandedSubjectId] = useState<number | null>(null)
  const [newAssessForm, setNewAssessForm] = useState<{
    subjectId: number
    name: string
    weight: string
    maxMarks: string
    obtainedMarks: string
  } | null>(null)
  const [busyId, setBusyId] = useState<number | null>(null)

  const load = useCallback(async () => {
    setLoadError(null)
    try {
      const [sem, subs, assess, profs, sum] = await Promise.all([
        window.api.semester.getActive(),
        window.api.subjects.getAll(),
        window.api.grading.getSemesterAssessments(),
        window.api.grading.getProfiles(),
        window.api.grading.getSummary(),
      ])
      setSemester(sem)
      setSubjects(subs)
      setAssessments(assess)
      setProfiles(profs)
      setSummary(sum)
      setLoadError(null)
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Failed to load grades')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    const onRefresh = () => {
      void load()
    }
    window.addEventListener('attendance-changed', onRefresh)
    window.addEventListener('grades-changed', onRefresh)
    return () => {
      window.removeEventListener('attendance-changed', onRefresh)
      window.removeEventListener('grades-changed', onRefresh)
    }
  }, [load])

  const activeConfig = useMemo(
    () => parseGradingSnapshot(semester?.grading_snapshot_json),
    [semester?.grading_snapshot_json]
  )

  const activeSemSummary = useMemo(
    () => summary?.semesterSummaries.find((s) => s.semesterId === semester?.id) ?? null,
    [summary, semester?.id]
  )

  const assessmentsBySubject = useMemo(() => {
    const map = new Map<number, Assessment[]>()
    for (const a of assessments) {
      const list = map.get(a.subject_id) ?? []
      list.push(a)
      map.set(a.subject_id, list)
    }
    return map
  }, [assessments])

  const isLocked = semester?.is_grades_locked === 1

  const recordedResult = useMemo<SemesterRecordedResult | null>(() => {
    if (!semester?.recorded_result_json) return null
    try {
      return JSON.parse(semester.recorded_result_json) as SemesterRecordedResult
    } catch {
      return null
    }
  }, [semester?.recorded_result_json])

  const openScaleEditor = () => {
    if (isLocked) return
    if (activeConfig) {
      setScaleDraft(structuredClone(activeConfig))
      setScaleProfileId(semester?.grading_profile_id ?? null)
    } else {
      const def = profiles.find((p) => p.is_default === 1) ?? profiles[0]
      if (def) {
        setScaleDraft({
          name: def.name,
          institution_name: def.institution_name,
          scale_type: def.scale_type,
          max_points: def.max_points,
          passing_percentage: def.passing_percentage,
          passing_grade_label: def.passing_grade_label,
          bands: structuredClone(def.bands),
        })
        setScaleProfileId(def.id)
      } else {
        setScaleDraft(getPresetConfig('gpa_4'))
        setScaleProfileId(null)
      }
    }
    setEditingScale(true)
  }

  const saveSemesterScale = async () => {
    if (!semester || savingScale || isLocked) return
    setSavingScale(true)
    try {
      const valid = normalizeAndValidateGradingConfig(scaleDraft)
      await window.api.grading.updateSemesterSnapshot(semester.id, valid, scaleProfileId)
      setEditingScale(false)
      toast('Semester grading system updated', 'success')
      window.dispatchEvent(new CustomEvent('grades-changed'))
      await load()
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Invalid grading configuration', 'error')
    } finally {
      setSavingScale(false)
    }
  }

  const updateSubjectMeta = async (
    sub: Subject,
    patch: {
      credits?: number
      grading_mode?: SubjectGradingMode
      exclude_from_cgpa?: boolean
      grade_entry_mode?: GradeEntryMode
      manual_grade_label?: string | null
      manual_grade_points?: number | null
      manual_percentage?: number | null
      manual_pass_status?: 'pass' | 'fail' | null
    }
  ) => {
    if (isLocked) return
    setBusyId(sub.id)
    try {
      await window.api.subjects.update(sub.id, patch)
      window.dispatchEvent(new CustomEvent('grades-changed'))
      await load()
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to update subject grading', 'error')
    } finally {
      setBusyId(null)
    }
  }

  const handleAddAssessment = async () => {
    if (!newAssessForm || isLocked) return
    const name = newAssessForm.name.trim()
    const weight = Number(newAssessForm.weight)
    const maxMarks = Number(newAssessForm.maxMarks)
    const obtainedMarks =
      newAssessForm.obtainedMarks.trim() === '' ? null : Number(newAssessForm.obtainedMarks)

    if (!name) {
      toast('Assessment name is required', 'error')
      return
    }
    if (!Number.isFinite(weight) || weight < 0 || weight > 100) {
      toast('Weight must be between 0 and 100', 'error')
      return
    }
    if (!Number.isFinite(maxMarks) || maxMarks <= 0) {
      toast('Max marks must be greater than 0', 'error')
      return
    }
    if (obtainedMarks !== null && (!Number.isFinite(obtainedMarks) || obtainedMarks < 0 || obtainedMarks > maxMarks)) {
      toast('Obtained marks must be between 0 and max marks', 'error')
      return
    }

    try {
      await window.api.grading.createAssessment({
        subject_id: newAssessForm.subjectId,
        name,
        weight,
        max_marks: maxMarks,
        obtained_marks: obtainedMarks,
      })
      setNewAssessForm(null)
      toast('Assessment added', 'success')
      window.dispatchEvent(new CustomEvent('grades-changed'))
      await load()
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to add assessment', 'error')
    }
  }

  const handleFinalizeSemester = async () => {
    if (!semester || lockingGrades) return
    setLockingGrades(true)
    try {
      await window.api.grading.finalizeSemester(semester.id)
      setConfirmFinalizeOpen(false)
      setEditingScale(false)
      setNewAssessForm(null)
      toast('Semester grades finalized and locked', 'success')
      window.dispatchEvent(new CustomEvent('grades-changed'))
      window.dispatchEvent(new CustomEvent('attendance-changed'))
      await load()
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to finalize semester grades', 'error')
    } finally {
      setLockingGrades(false)
    }
  }

  const handleUnlockSemester = async () => {
    if (!semester || lockingGrades) return
    setLockingGrades(true)
    try {
      await window.api.grading.unlockSemester(semester.id)
      toast('Semester grades unlocked for editing', 'info')
      window.dispatchEvent(new CustomEvent('grades-changed'))
      window.dispatchEvent(new CustomEvent('attendance-changed'))
      await load()
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to unlock semester grades', 'error')
    } finally {
      setLockingGrades(false)
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center h-full text-sm text-slate-500 dark:text-slate-400">
        Loading…
      </div>
    )
  }

  if (loadError && !semester && subjects.length === 0) {
    return (
      <div className="p-6 max-w-4xl mx-auto">
        <div className="card p-6 text-center max-w-md mx-auto mt-8">
          <div className="w-10 h-10 rounded-xl bg-red-50 text-red-600 ring-1 ring-inset ring-red-200/70 dark:bg-red-500/15 dark:text-red-400 dark:ring-red-500/20 flex items-center justify-center mx-auto mb-3">
            <IconAlertTriangle size={20} />
          </div>
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Could not load grades
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 mb-4 break-words">
            {loadError}
          </p>
          <button
            type="button"
            onClick={() => {
              setLoading(true)
              void load()
            }}
            className="btn-primary text-xs"
          >
            <IconRefresh size={13} />
            Retry
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className="p-6 max-w-4xl mx-auto space-y-6">
      {loadError && (
        <div className="rounded-xl border border-red-200 dark:border-red-500/30 bg-red-50 dark:bg-red-500/10 px-4 py-3 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs text-red-700 dark:text-red-300 min-w-0">
            <IconAlertTriangle size={15} className="flex-shrink-0" />
            <span className="truncate">{loadError}</span>
          </div>
          <button
            type="button"
            onClick={() => void load()}
            className="btn-secondary text-xs py-1 px-2.5 flex-shrink-0"
          >
            <IconRefresh size={12} />
            Retry
          </button>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Grades &amp; GPA
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
            {activeConfig
              ? `${activeConfig.name}${activeConfig.institution_name ? ` · ${activeConfig.institution_name}` : ''}`
              : 'Configure grading system for this semester'}
          </p>
        </div>
        {semester && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={isLocked}
              onClick={openScaleEditor}
              className="btn-secondary text-xs"
            >
              <IconPencil size={13} />
              {activeConfig ? 'Semester Scale' : 'Configure Grading System'}
            </button>
            {isLocked ? (
              <button
                type="button"
                disabled={lockingGrades}
                onClick={() => void handleUnlockSemester()}
                className="btn-secondary text-xs"
              >
                {lockingGrades ? 'Unlocking…' : 'Unlock Semester'}
              </button>
            ) : (
              <button
                type="button"
                disabled={lockingGrades}
                onClick={() => setConfirmFinalizeOpen(true)}
                className="btn-primary text-xs"
              >
                <IconShieldCheck size={13} />
                Finalize / Lock Semester Grades
              </button>
            )}
          </div>
        )}
      </div>

      {isLocked && (
        <div className="rounded-xl border border-indigo-200 dark:border-indigo-500/30 bg-indigo-50/80 dark:bg-indigo-500/10 p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <IconShieldCheck
              size={16}
              className="text-[#4f46e5] dark:text-indigo-400 mt-0.5 flex-shrink-0"
            />
            <div className="text-xs text-indigo-950 dark:text-indigo-200 leading-relaxed">
              <div className="font-semibold">
                Semester grades finalized &amp; locked
              </div>
              <div className="mt-0.5 text-indigo-800/90 dark:text-indigo-300">
                Credit, grade, scale, and assessment edits are disabled
                {recordedResult?.recordedAt
                  ? ` (recorded ${new Date(recordedResult.recordedAt).toLocaleDateString()})`
                  : ''}.
              </div>
            </div>
          </div>
          <button
            type="button"
            disabled={lockingGrades}
            onClick={() => void handleUnlockSemester()}
            className="btn-secondary text-xs flex-shrink-0"
          >
            {lockingGrades ? 'Unlocking…' : 'Unlock Semester'}
          </button>
        </div>
      )}

      {/* Unconfigured pre-v4 semester prompt */}
      {semester && !activeConfig && !editingScale && !isLocked && (
        <div className="rounded-xl border border-amber-200 dark:border-amber-500/30 bg-amber-50 dark:bg-amber-500/10 p-4 flex items-center justify-between gap-4">
          <div className="flex items-start gap-2.5">
            <IconAlertTriangle size={16} className="text-amber-600 dark:text-amber-400 mt-0.5 flex-shrink-0" />
            <div className="text-xs text-amber-900 dark:text-amber-200">
              This semester does not have a grading system configured yet. Pick a preset or define your custom university scale to calculate SGPA and CGPA.
            </div>
          </div>
          <button type="button" onClick={openScaleEditor} className="btn-primary text-xs flex-shrink-0">
            Set Scale
          </button>
        </div>
      )}

      {/* Semester Scale Snapshot Editor */}
      {editingScale && semester && (
        <div className="card space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Grading System for &ldquo;{semester.name}&rdquo;
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Changes apply only to this semester without affecting past or default profiles.
              </p>
            </div>
            {profiles.length > 0 && (
              <select
                value={scaleProfileId ?? ''}
                onChange={(e) => {
                  const id = e.target.value ? Number(e.target.value) : null
                  setScaleProfileId(id)
                  const prof = profiles.find((p) => p.id === id)
                  if (prof) {
                    setScaleDraft({
                      name: prof.name,
                      institution_name: prof.institution_name,
                      scale_type: prof.scale_type,
                      max_points: prof.max_points,
                      passing_percentage: prof.passing_percentage,
                      passing_grade_label: prof.passing_grade_label,
                      bands: structuredClone(prof.bands),
                    })
                  }
                }}
                className="border border-slate-200 dark:border-white/[0.1] rounded-lg px-2.5 py-1.5 text-xs bg-white dark:bg-[#0b0d12] text-slate-900 dark:text-slate-100"
              >
                <option value="">Load from saved profile…</option>
                {profiles.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            )}
          </div>

          <GradingProfileEditor value={scaleDraft} onChange={setScaleDraft} />

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-100 dark:border-white/[0.06]">
            <button type="button" onClick={() => setEditingScale(false)} className="btn-secondary text-xs">
              Cancel
            </button>
            <button
              type="button"
              disabled={savingScale}
              onClick={() => void saveSemesterScale()}
              className="btn-primary text-xs"
            >
              <IconCheck size={13} />
              {savingScale ? 'Saving…' : 'Save Semester Scale'}
            </button>
          </div>
        </div>
      )}

      {/* SGPA & CGPA Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="card p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Semester SGPA</div>
          <div className="text-2xl font-bold tabular-nums text-slate-900 dark:text-slate-100 mt-1">
            {activeSemSummary
              ? formatGpaValue(activeSemSummary.sgpa, activeSemSummary.scaleType)
              : '—'}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 tabular-nums">
            {activeSemSummary
              ? `${activeSemSummary.sgpaCredits} graded credits · ${activeSemSummary.earnedCredits} earned`
              : 'No graded subjects yet'}
          </div>
        </div>

        <div className="card p-4 sm:col-span-2">
          <div className="flex items-center justify-between gap-2">
            <div className="text-xs text-slate-500 dark:text-slate-400">
              Cumulative CGPA (Non-Archived Semesters)
            </div>
            {summary?.cumulative.hasMixedScales && (
              <span className="text-[10px] px-2 py-0.5 rounded-full bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300 font-medium">
                Mixed scales kept separate
              </span>
            )}
          </div>
          {!summary || summary.cumulative.groups.length === 0 ? (
            <div className="text-2xl font-bold text-slate-900 dark:text-slate-100 mt-1">—</div>
          ) : (
            <div className="flex flex-wrap gap-4 mt-1.5">
              {summary.cumulative.groups.map((g) => (
                <div key={g.scaleKey} className="min-w-[140px]">
                  <div className="text-2xl font-bold tabular-nums text-[#4f46e5] dark:text-indigo-400">
                    {g.scaleType === 'percentage' ? `${g.cgpa.toFixed(1)}%` : g.cgpa.toFixed(2)}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                    {g.label} · {g.totalCredits} cr ({g.semesterCount} sem{g.semesterCount !== 1 ? 's' : ''})
                  </div>
                </div>
              ))}
            </div>
          )}
          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-2 leading-relaxed">
            Rules: 0-credit, pass/fail, audit, and archived semesters are excluded from CGPA;
            incompatible grading scales are never converted; live assessment averages normalize across
            currently graded items; in Manual mode, Grade Label takes precedence over Percentage.
          </p>
        </div>
      </div>

      {/* Subject Grades Table / Cards */}
      {subjects.length === 0 ? (
        <div className="border border-dashed border-slate-200 dark:border-white/[0.1] rounded-xl p-8 text-center text-sm text-slate-500 dark:text-slate-400">
          Add subjects first to track credits, assessments, and grades.
        </div>
      ) : (
        <div className="space-y-3">
          {subjects.map((sub) => {
            const ev = activeSemSummary?.subjectEvaluations.find((e) => e.subjectId === sub.id)
            const subAssess = assessmentsBySubject.get(sub.id) ?? []
            const isExpanded = expandedSubjectId === sub.id
            const mode = sub.grading_mode ?? 'graded'
            const entryMode = sub.grade_entry_mode ?? 'auto'
            const totalWeight = ev?.assessmentSummary.totalConfiguredWeight ?? 0

            return (
              <div key={sub.id} className="card p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                        {sub.name}
                      </span>
                      {sub.exclude_from_cgpa === 1 && mode === 'graded' && (
                        <span className="badge bg-slate-100 dark:bg-[#1a1f2e] text-slate-600 dark:text-slate-400 text-[10px]">
                          Excluded from CGPA
                        </span>
                      )}
                      {mode !== 'graded' && (
                        <span className="badge bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 text-[10px] uppercase">
                          {mode === 'pass_fail' ? 'Pass/Fail' : 'Audit'}
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                      {sub.credits ?? 0} credits ·{' '}
                      {ev?.percentage !== null && ev?.percentage !== undefined
                        ? `${ev.percentage.toFixed(1)}%`
                        : 'No score yet'}
                      {mode === 'graded' && activeConfig && activeConfig.scale_type !== 'percentage' && ev?.gradePoints !== null && ev?.gradePoints !== undefined
                        ? ` · ${ev.gradePoints} pts`
                        : ''}
                    </div>
                  </div>

                  <div className="flex items-center gap-3">
                    <div className="text-right">
                      <div
                        className={`text-base font-bold tabular-nums ${
                          ev?.isPassing === false
                            ? 'text-red-600 dark:text-red-400'
                            : ev?.status === 'evaluated'
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-slate-400'
                        }`}
                      >
                        {ev?.gradeLabel ?? '—'}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setExpandedSubjectId(isExpanded ? null : sub.id)}
                      className="btn-secondary text-xs py-1 px-2.5"
                    >
                      {isExpanded ? 'Hide' : 'Edit & Assessments'}
                    </button>
                  </div>
                </div>

                {isExpanded && (
                  <div className="pt-3 border-t border-slate-100 dark:border-white/[0.06] space-y-4">
                    {/* Subject Grading Controls */}
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                      <div>
                        <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                          Credits
                        </label>
                        <input
                          type="number"
                          min={0}
                          step="0.5"
                          defaultValue={sub.credits ?? 0}
                          disabled={isLocked || busyId === sub.id}
                          onBlur={(e) => {
                            if (isLocked) return
                            const next = Number(e.target.value)
                            if (Number.isFinite(next) && next >= 0 && next !== (sub.credits ?? 0)) {
                              void updateSubjectMeta(sub, { credits: next })
                            }
                          }}
                          className="w-full border border-slate-200 dark:border-white/[0.1] rounded-lg px-2.5 py-1.5 text-xs bg-white dark:bg-[#0b0d12] text-slate-900 dark:text-slate-100 tabular-nums disabled:opacity-60"
                        />
                      </div>

                      <div>
                        <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                          Grading mode
                        </label>
                        <select
                          value={mode}
                          disabled={isLocked || busyId === sub.id}
                          onChange={(e) =>
                            void updateSubjectMeta(sub, {
                              grading_mode: e.target.value as SubjectGradingMode,
                            })
                          }
                          className="w-full border border-slate-200 dark:border-white/[0.1] rounded-lg px-2.5 py-1.5 text-xs bg-white dark:bg-[#0b0d12] text-slate-900 dark:text-slate-100 disabled:opacity-60"
                        >
                          <option value="graded">Graded (SGPA/CGPA)</option>
                          <option value="pass_fail">Pass / Fail</option>
                          <option value="audit">Audit</option>
                        </select>
                      </div>

                      {mode !== 'audit' && (
                        <div>
                          <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                            Grade source
                          </label>
                          <select
                            value={entryMode}
                            disabled={isLocked || busyId === sub.id}
                            onChange={(e) =>
                              void updateSubjectMeta(sub, {
                                grade_entry_mode: e.target.value as GradeEntryMode,
                              })
                            }
                            className="w-full border border-slate-200 dark:border-white/[0.1] rounded-lg px-2.5 py-1.5 text-xs bg-white dark:bg-[#0b0d12] text-slate-900 dark:text-slate-100 disabled:opacity-60"
                          >
                            <option value="auto">From assessments</option>
                            <option value="manual">Direct final grade</option>
                          </select>
                        </div>
                      )}

                      {mode === 'graded' && (
                        <div className="flex items-end pb-1.5">
                          <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={sub.exclude_from_cgpa === 1}
                              disabled={isLocked || busyId === sub.id}
                              onChange={(e) =>
                                void updateSubjectMeta(sub, {
                                  exclude_from_cgpa: e.target.checked,
                                })
                              }
                              className="rounded border-slate-300 dark:border-white/20 text-[#4f46e5]"
                            />
                            Exclude from CGPA
                          </label>
                        </div>
                      )}
                    </div>

                    {/* Direct Final Grade Entry */}
                    {mode !== 'audit' && entryMode === 'manual' && (
                      <div className="rounded-xl bg-slate-50 dark:bg-[#0b0d12]/70 border border-slate-200/70 dark:border-white/[0.06] p-3 grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                        {mode === 'pass_fail' ? (
                          <div>
                            <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                              Result
                            </label>
                            <select
                              value={sub.manual_pass_status ?? ''}
                              disabled={isLocked || busyId === sub.id}
                              onChange={(e) =>
                                void updateSubjectMeta(sub, {
                                  manual_pass_status:
                                    e.target.value === 'pass' || e.target.value === 'fail'
                                      ? e.target.value
                                      : null,
                                })
                              }
                              className="w-full border border-slate-200 dark:border-white/[0.1] rounded-lg px-2.5 py-1.5 text-xs bg-white dark:bg-[#0b0d12] text-slate-900 dark:text-slate-100 disabled:opacity-60"
                            >
                              <option value="">Select Pass/Fail…</option>
                              <option value="pass">Pass</option>
                              <option value="fail">Fail</option>
                            </select>
                          </div>
                        ) : (
                          <>
                            <div>
                              <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                                Final Grade Label
                              </label>
                              <select
                                value={sub.manual_grade_label ?? ''}
                                disabled={isLocked || busyId === sub.id}
                                onChange={(e) =>
                                  void updateSubjectMeta(sub, {
                                    manual_grade_label: e.target.value || null,
                                  })
                                }
                                className="w-full border border-slate-200 dark:border-white/[0.1] rounded-lg px-2.5 py-1.5 text-xs bg-white dark:bg-[#0b0d12] text-slate-900 dark:text-slate-100 disabled:opacity-60"
                              >
                                <option value="">Select from scale…</option>
                                {(activeConfig?.bands ?? []).map((b) => (
                                  <option key={b.label} value={b.label}>
                                    {b.label}
                                    {b.grade_points !== null ? ` (${b.grade_points})` : ''}
                                  </option>
                                ))}
                              </select>
                            </div>
                            <div>
                              <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                                Or Percentage (%)
                              </label>
                              <input
                                type="number"
                                min={0}
                                max={100}
                                step="any"
                                disabled={isLocked || busyId === sub.id}
                                defaultValue={sub.manual_percentage ?? ''}
                                placeholder="0–100"
                                onBlur={(e) => {
                                  if (isLocked) return
                                  const raw = e.target.value.trim()
                                  const next = raw === '' ? null : Number(raw)
                                  if (next === null || (Number.isFinite(next) && next >= 0 && next <= 100)) {
                                    if (next !== (sub.manual_percentage ?? null)) {
                                      void updateSubjectMeta(sub, { manual_percentage: next })
                                    }
                                  }
                                }}
                                className="w-full border border-slate-200 dark:border-white/[0.1] rounded-lg px-2.5 py-1.5 text-xs bg-white dark:bg-[#0b0d12] text-slate-900 dark:text-slate-100 tabular-nums disabled:opacity-60"
                              />
                            </div>
                            <div>
                              <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                                Points override (optional)
                              </label>
                              <input
                                type="number"
                                min={0}
                                step="any"
                                disabled={isLocked || busyId === sub.id}
                                defaultValue={sub.manual_grade_points ?? ''}
                                placeholder="Auto from label"
                                onBlur={(e) => {
                                  if (isLocked) return
                                  const raw = e.target.value.trim()
                                  const next = raw === '' ? null : Number(raw)
                                  if (next === null || (Number.isFinite(next) && next >= 0)) {
                                    if (next !== (sub.manual_grade_points ?? null)) {
                                      void updateSubjectMeta(sub, { manual_grade_points: next })
                                    }
                                  }
                                }}
                                className="w-full border border-slate-200 dark:border-white/[0.1] rounded-lg px-2.5 py-1.5 text-xs bg-white dark:bg-[#0b0d12] text-slate-900 dark:text-slate-100 tabular-nums disabled:opacity-60"
                              />
                            </div>
                          </>
                        )}
                      </div>
                    )}

                    {/* Weighted Assessments */}
                    <div>
                      <div className="flex items-center justify-between gap-2 mb-2">
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                            Weighted Assessments
                          </span>
                          <span
                            className={`text-[11px] tabular-nums ${
                              Math.abs(totalWeight - 100) < 0.01
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-amber-600 dark:text-amber-400'
                            }`}
                          >
                            ({totalWeight}% / 100% configured)
                          </span>
                        </div>
                        <button
                          type="button"
                          disabled={isLocked}
                          onClick={() =>
                            setNewAssessForm({
                              subjectId: sub.id,
                              name: '',
                              weight: '20',
                              maxMarks: '20',
                              obtainedMarks: '',
                            })
                          }
                          className="btn-secondary text-xs py-1 px-2.5"
                        >
                          <IconPlus size={12} />
                          Add Assessment
                        </button>
                      </div>

                      {subAssess.length > 0 && (
                        <div className="rounded-lg border border-slate-200/80 dark:border-white/[0.08] divide-y divide-slate-100 dark:divide-white/[0.06]">
                          {subAssess.map((a) => (
                            <div
                              key={a.id}
                              className="grid grid-cols-[1fr_70px_140px_28px] gap-2 items-center px-3 py-2 text-xs"
                            >
                              <span className="font-medium text-slate-800 dark:text-slate-200 truncate">
                                {a.name}
                              </span>
                              <span className="text-slate-500 dark:text-slate-400 tabular-nums">
                                {a.weight}% wt
                              </span>
                              <div className="flex items-center gap-1 tabular-nums">
                                <input
                                  type="number"
                                  min={0}
                                  max={a.max_marks}
                                  step="any"
                                  disabled={isLocked}
                                  defaultValue={a.obtained_marks ?? ''}
                                  placeholder="—"
                                  onBlur={async (e) => {
                                    if (isLocked) return
                                    const raw = e.target.value.trim()
                                    const next = raw === '' ? null : Number(raw)
                                    if (next === a.obtained_marks) return
                                    try {
                                      await window.api.grading.updateAssessment(a.id, {
                                        obtained_marks: next,
                                      })
                                      window.dispatchEvent(new CustomEvent('grades-changed'))
                                      await load()
                                    } catch (err) {
                                      toast(
                                        err instanceof Error ? err.message : 'Invalid marks',
                                        'error'
                                      )
                                    }
                                  }}
                                  className="w-16 border border-slate-200 dark:border-white/[0.1] rounded px-1.5 py-1 text-xs bg-white dark:bg-[#0b0d12] text-slate-900 dark:text-slate-100 text-right disabled:opacity-60"
                                />
                                <span className="text-slate-400">/ {a.max_marks}</span>
                              </div>
                              <button
                                type="button"
                                disabled={isLocked}
                                onClick={async () => {
                                  if (isLocked) return
                                  await window.api.grading.deleteAssessment(a.id)
                                  window.dispatchEvent(new CustomEvent('grades-changed'))
                                  await load()
                                }}
                                aria-label={`Delete ${a.name}`}
                                className="p-1 text-slate-400 hover:text-red-600 dark:hover:text-red-400 disabled:opacity-40 disabled:cursor-not-allowed"
                              >
                                <IconTrash size={12} />
                              </button>
                            </div>
                          ))}
                        </div>
                      )}

                      {!isLocked && newAssessForm && newAssessForm.subjectId === sub.id && (
                        <div className="mt-2 rounded-lg border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#0b0d12] p-3 grid grid-cols-2 sm:grid-cols-5 gap-2 items-end">
                          <div className="col-span-2 sm:col-span-2">
                            <label className="block text-[10px] text-slate-500 mb-1">Name</label>
                            <input
                              type="text"
                              placeholder="e.g. Midterm"
                              value={newAssessForm.name}
                              onChange={(e) =>
                                setNewAssessForm({ ...newAssessForm, name: e.target.value })
                              }
                              className="w-full border border-slate-200 dark:border-white/[0.1] rounded px-2 py-1 text-xs bg-white dark:bg-[#13161f] text-slate-900 dark:text-slate-100"
                            />
                          </div>
                          <div>
                            <label className="block text-[10px] text-slate-500 mb-1">Weight %</label>
                            <input
                              type="number"
                              min={0}
                              max={100}
                              step="any"
                              value={newAssessForm.weight}
                              onChange={(e) =>
                                setNewAssessForm({ ...newAssessForm, weight: e.target.value })
                              }
                              className="w-full border border-slate-200 dark:border-white/[0.1] rounded px-2 py-1 text-xs bg-white dark:bg-[#13161f] text-slate-900 dark:text-slate-100 tabular-nums"
                            />
                          </div>
                          <div>
                            <label className="block text-[10px] text-slate-500 mb-1">Marks / Max</label>
                            <div className="flex gap-1">
                              <input
                                type="number"
                                min={0}
                                step="any"
                                placeholder="—"
                                value={newAssessForm.obtainedMarks}
                                onChange={(e) =>
                                  setNewAssessForm({
                                    ...newAssessForm,
                                    obtainedMarks: e.target.value,
                                  })
                                }
                                className="w-1/2 border border-slate-200 dark:border-white/[0.1] rounded px-1.5 py-1 text-xs bg-white dark:bg-[#13161f] text-slate-900 dark:text-slate-100 tabular-nums"
                              />
                              <input
                                type="number"
                                min={1}
                                step="any"
                                value={newAssessForm.maxMarks}
                                onChange={(e) =>
                                  setNewAssessForm({ ...newAssessForm, maxMarks: e.target.value })
                                }
                                className="w-1/2 border border-slate-200 dark:border-white/[0.1] rounded px-1.5 py-1 text-xs bg-white dark:bg-[#13161f] text-slate-900 dark:text-slate-100 tabular-nums"
                              />
                            </div>
                          </div>
                          <div className="flex gap-1.5">
                            <button
                              type="button"
                              onClick={() => void handleAddAssessment()}
                              className="btn-primary text-xs py-1 px-2.5"
                            >
                              Save
                            </button>
                            <button
                              type="button"
                              onClick={() => setNewAssessForm(null)}
                              className="btn-secondary text-xs py-1 px-2"
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}
      <ConfirmModal
        open={confirmFinalizeOpen}
        title="Finalize and lock semester grades?"
        message={`Finalize grades for "${semester?.name ?? ''}"? This records the current SGPA/subject grade snapshot and locks credit, grade, scale, and assessment edits until unlocked.`}
        confirmLabel="Finalize & Lock"
        variant="primary"
        loading={lockingGrades}
        onConfirm={() => void handleFinalizeSemester()}
        onCancel={() => setConfirmFinalizeOpen(false)}
      />
    </div>
  )
}
