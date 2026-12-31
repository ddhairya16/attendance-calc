import React, { useEffect, useState, useCallback, useMemo, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { toLocalDateStr } from '../../shared/dateUtils'
import type { FocusChapter, PurgeSummary, Subject, SubjectGradingMode } from '../../shared/types'
import ConfirmModal from '../components/ConfirmModal'
import { toast } from '../components/Toast'
import { invalidateUndoForSubject } from '../utils/undoRedo'
import {
  IconAlertTriangle,
  IconBookMarked,
  IconChevronDown,
  IconChevronRight,
  IconDownload,
  IconPencil,
  IconPlus,
  IconRefresh,
  IconRotateCcw,
  IconTrash,
} from '../components/Icons'

interface SubjectForm {
  name: string
  has_lecture: boolean
  has_practical: boolean
  has_tutorial: boolean
  credits: string
  grading_mode: SubjectGradingMode
  exclude_from_cgpa: boolean
  requirement_override: string
  lecture_requirement: string
  practical_requirement: string
  tutorial_requirement: string
}

const EMPTY_FORM: SubjectForm = {
  name: '',
  has_lecture: true,
  has_practical: false,
  has_tutorial: false,
  credits: '0',
  grading_mode: 'graded',
  exclude_from_cgpa: false,
  requirement_override: '',
  lecture_requirement: '',
  practical_requirement: '',
  tutorial_requirement: '',
}

function parseOptionalReqField(raw: string, label: string): number | null {
  const trimmed = raw.trim()
  if (!trimmed) return null
  const num = Number(trimmed)
  if (!Number.isFinite(num) || num < 0 || num > 100) {
    throw new Error(`${label} must be between 0 and 100`)
  }
  return Math.round(num * 100) / 100
}

export default function SubjectsPage() {
  const navigate = useNavigate()
  const [subjects, setSubjects] = useState<Subject[]>([])
  const [archivedSubjects, setArchivedSubjects] = useState<Subject[]>([])
  const [showArchived, setShowArchived] = useState(true)
  const [chapters, setChapters] = useState<FocusChapter[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [showForm, setShowForm] = useState(false)
  const [form, setForm] = useState<SubjectForm>(EMPTY_FORM)
  const [editId, setEditId] = useState<number | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [deleteTarget, setDeleteTarget] = useState<Subject | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [restoringId, setRestoringId] = useState<number | null>(null)
  const [purgeTarget, setPurgeTarget] = useState<Subject | null>(null)
  const [purgeSummary, setPurgeSummary] = useState<PurgeSummary | null>(null)
  const [loadingPurgeSummary, setLoadingPurgeSummary] = useState(false)
  const [purgeConfirmName, setPurgeConfirmName] = useState('')
  const [purging, setPurging] = useState(false)
  const [exportingBackup, setExportingBackup] = useState(false)
  const reqIdRef = useRef(0)
  const purgeReqIdRef = useRef(0)
  const mountedRef = useRef(true)
  const skipNextAttendanceEventRef = useRef(false)
  const skipNextChaptersEventRef = useRef(false)
  const purgeInputRef = useRef<HTMLInputElement>(null)
  const purgePrevFocusRef = useRef<HTMLElement | null>(null)
  const purgingRef = useRef(purging)
  purgingRef.current = purging

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  useEffect(() => {
    if (!purgeTarget) return
    purgePrevFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null
    const rafId = requestAnimationFrame(() => {
      purgeInputRef.current?.focus()
    })
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !purgingRef.current) {
        e.preventDefault()
        setPurgeTarget(null)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => {
      cancelAnimationFrame(rafId)
      window.removeEventListener('keydown', onKeyDown)
      if (purgePrevFocusRef.current?.isConnected) {
        purgePrevFocusRef.current.focus()
      }
      purgePrevFocusRef.current = null
    }
  }, [purgeTarget])

  const load = useCallback(async () => {
    const reqId = ++reqIdRef.current
    setLoadError(null)
    try {
      const [subs, archivedSubs, chs] = await Promise.all([
        window.api.subjects.getAll(),
        window.api.subjects.getArchived(),
        window.api.chapters.getAllForActiveSemester(),
      ])
      if (!mountedRef.current || reqId !== reqIdRef.current) return
      setSubjects(subs)
      setArchivedSubjects(archivedSubs)
      setChapters(chs)
      setLoadError(null)
    } catch (err) {
      if (mountedRef.current && reqId === reqIdRef.current) {
        setLoadError(err instanceof Error ? err.message : 'Failed to load subjects')
      }
    } finally {
      if (mountedRef.current && reqId === reqIdRef.current) {
        setLoading(false)
      }
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    const onAttendanceChanged = (e: Event) => {
      if (skipNextAttendanceEventRef.current) {
        skipNextAttendanceEventRef.current = false
        return
      }
      const isBackground = Boolean(
        (e as CustomEvent<{ background?: boolean }>)?.detail?.background
      )
      if (!isBackground) {
        setShowForm(false)
        setEditId(null)
        setForm(EMPTY_FORM)
        setError('')
        setDeleteTarget(null)
        setPurgeTarget(null)
        setPurgeSummary(null)
        setPurgeConfirmName('')
      }
      void load()
    }
    const onChaptersChanged = () => {
      if (skipNextChaptersEventRef.current) {
        skipNextChaptersEventRef.current = false
        return
      }
      void load()
    }
    window.addEventListener('attendance-changed', onAttendanceChanged)
    window.addEventListener('chapters-changed', onChaptersChanged)
    return () => {
      window.removeEventListener('attendance-changed', onAttendanceChanged)
      window.removeEventListener('chapters-changed', onChaptersChanged)
    }
  }, [load])

  const chapterSummaryBySubject = useMemo(() => {
    const map = new Map<number, { total: number; focus: number; started: number }>()
    for (const ch of chapters) {
      const entry = map.get(ch.subject_id) ?? { total: 0, focus: 0, started: 0 }
      entry.total += 1
      if (ch.rating !== null) {
        entry.started += 1
        if (ch.rating <= 3) entry.focus += 1
      }
      map.set(ch.subject_id, entry)
    }
    return map
  }, [chapters])

  const openAdd = () => {
    setForm(EMPTY_FORM)
    setEditId(null)
    setError('')
    setShowForm(true)
  }

  const openEdit = (s: Subject) => {
    setForm({
      name: s.name,
      has_lecture: !!s.has_lecture,
      has_practical: !!s.has_practical,
      has_tutorial: !!s.has_tutorial,
      credits: String(s.credits ?? 0),
      grading_mode: s.grading_mode ?? 'graded',
      exclude_from_cgpa: s.exclude_from_cgpa === 1,
      requirement_override:
        s.requirement_override !== undefined && s.requirement_override !== null
          ? String(s.requirement_override)
          : '',
      lecture_requirement:
        s.lecture_requirement !== undefined && s.lecture_requirement !== null
          ? String(s.lecture_requirement)
          : '',
      practical_requirement:
        s.practical_requirement !== undefined && s.practical_requirement !== null
          ? String(s.practical_requirement)
          : '',
      tutorial_requirement:
        s.tutorial_requirement !== undefined && s.tutorial_requirement !== null
          ? String(s.tutorial_requirement)
          : '',
    })
    setEditId(s.id)
    setError('')
    setShowForm(true)
  }

  const handleSave = async () => {
    if (saving) return
    const trimmedName = form.name.trim()
    if (!trimmedName) {
      setError('Subject name is required')
      return
    }
    const duplicate = subjects.some(
      (s) => s.id !== editId && s.name.trim().toLowerCase() === trimmedName.toLowerCase()
    )
    if (duplicate) {
      setError('A subject with this name already exists')
      return
    }
    if (!form.has_lecture && !form.has_practical && !form.has_tutorial) {
      setError('Select at least one component')
      return
    }

    const parsedCredits = form.credits.trim() === '' ? 0 : Number(form.credits)
    if (!Number.isFinite(parsedCredits) || parsedCredits < 0) {
      setError('Credits must be 0 or greater')
      return
    }

    let reqOverride: number | null = null
    let lecReq: number | null = null
    let pracReq: number | null = null
    let tutReq: number | null = null
    try {
      reqOverride = parseOptionalReqField(form.requirement_override, 'Subject target')
      lecReq = form.has_lecture
        ? parseOptionalReqField(form.lecture_requirement, 'Lecture target')
        : null
      pracReq = form.has_practical
        ? parseOptionalReqField(form.practical_requirement, 'Practical target')
        : null
      tutReq = form.has_tutorial
        ? parseOptionalReqField(form.tutorial_requirement, 'Tutorial target')
        : null
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Invalid requirement override')
      return
    }

    setSaving(true)
    setError('')
    try {
      const payload = {
        name: trimmedName,
        has_lecture: form.has_lecture,
        has_practical: form.has_practical,
        has_tutorial: form.has_tutorial,
        credits: parsedCredits,
        grading_mode: form.grading_mode,
        exclude_from_cgpa: form.exclude_from_cgpa,
        requirement_override: reqOverride,
        lecture_requirement: lecReq,
        practical_requirement: pracReq,
        tutorial_requirement: tutReq,
      }
      if (editId !== null) {
        await window.api.subjects.update(editId, payload)
        toast('Subject updated', 'success')
      } else {
        await window.api.subjects.create(payload)
        toast('Subject added', 'success')
      }
      if (!mountedRef.current) return
      setShowForm(false)
      setEditId(null)
      setForm(EMPTY_FORM)
      skipNextAttendanceEventRef.current = true
      window.dispatchEvent(new CustomEvent('attendance-changed'))
      await load()
    } catch (e) {
      if (mountedRef.current) {
        setError(e instanceof Error ? e.message : 'Save failed. Please try again.')
      }
    } finally {
      if (mountedRef.current) {
        setSaving(false)
      }
    }
  }

  const confirmDelete = async () => {
    if (!deleteTarget) return
    setDeleting(true)
    try {
      const targetSubjectId = deleteTarget.id
      const allSlots = await window.api.timetable.getAll().catch(() => [])
      const subjectSlotIds = allSlots
        .filter((sl) => sl.subject_id === targetSubjectId)
        .map((sl) => sl.id)
      const res = await window.api.subjects.delete(targetSubjectId)
      if (!mountedRef.current) return
      invalidateUndoForSubject(targetSubjectId, subjectSlotIds)
      if (editId === deleteTarget.id) {
        setShowForm(false)
        setEditId(null)
        setForm(EMPTY_FORM)
      }
      if (res.archived === true) {
        toast('Subject archived — historical attendance and chapters preserved', 'info')
      } else {
        toast(`Deleted "${deleteTarget.name}"`, 'success')
      }
      setDeleteTarget(null)
      skipNextAttendanceEventRef.current = true
      skipNextChaptersEventRef.current = true
      window.dispatchEvent(new CustomEvent('attendance-changed'))
      window.dispatchEvent(new CustomEvent('chapters-changed'))
      await load()
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Failed to delete subject', 'error')
    } finally {
      if (mountedRef.current) {
        setDeleting(false)
      }
    }
  }

  const handleRestore = async (subject: Subject) => {
    if (restoringId !== null) return
    setRestoringId(subject.id)
    try {
      await window.api.subjects.restore(subject.id)
      if (!mountedRef.current) return
      toast(`Restored "${subject.name}"`, 'success')
      skipNextAttendanceEventRef.current = true
      skipNextChaptersEventRef.current = true
      window.dispatchEvent(new CustomEvent('attendance-changed'))
      window.dispatchEvent(new CustomEvent('chapters-changed'))
      await load()
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Failed to restore subject', 'error')
    } finally {
      if (mountedRef.current) {
        setRestoringId(null)
      }
    }
  }

  const openPurgeDialog = async (subject: Subject) => {
    const reqId = ++purgeReqIdRef.current
    setPurgeTarget(subject)
    setPurgeSummary(null)
    setPurgeConfirmName('')
    setLoadingPurgeSummary(true)
    try {
      const summary = await window.api.subjects.getPurgeSummary(subject.id)
      if (!mountedRef.current || reqId !== purgeReqIdRef.current) return
      setPurgeSummary(summary)
    } catch {
      if (mountedRef.current && reqId === purgeReqIdRef.current) {
        toast('Failed to load deletion summary', 'error')
        setPurgeTarget(null)
      }
    } finally {
      if (mountedRef.current && reqId === purgeReqIdRef.current) {
        setLoadingPurgeSummary(false)
      }
    }
  }

  const handleExportBeforePurge = async () => {
    if (exportingBackup) return
    setExportingBackup(true)
    try {
      const data = await window.api.data.export()
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `attendance-export-${toLocalDateStr(new Date())}.json`
      a.click()
      URL.revokeObjectURL(url)
      toast('JSON backup exported', 'success')
    } catch {
      toast('Failed to export JSON backup', 'error')
    } finally {
      if (mountedRef.current) {
        setExportingBackup(false)
      }
    }
  }

  const confirmPurge = async () => {
    if (!purgeTarget || purgeConfirmName !== purgeTarget.name || purging) return
    setPurging(true)
    try {
      const targetSubjectId = purgeTarget.id
      const allSlots = await window.api.timetable.getAll().catch(() => [])
      const subjectSlotIds = allSlots
        .filter((sl) => sl.subject_id === targetSubjectId)
        .map((sl) => sl.id)
      await window.api.subjects.purge(targetSubjectId)
      if (!mountedRef.current) return
      invalidateUndoForSubject(targetSubjectId, subjectSlotIds)
      toast(`Permanently deleted "${purgeTarget.name}"`, 'success')
      setPurgeTarget(null)
      setPurgeSummary(null)
      setPurgeConfirmName('')
      skipNextAttendanceEventRef.current = true
      skipNextChaptersEventRef.current = true
      window.dispatchEvent(new CustomEvent('attendance-changed'))
      window.dispatchEvent(new CustomEvent('chapters-changed'))
      await load()
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Failed to permanently delete subject', 'error')
    } finally {
      if (mountedRef.current) {
        setPurging(false)
      }
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center h-full text-sm text-slate-500 dark:text-slate-400">
        Loading…
      </div>
    )
  }

  if (loadError && subjects.length === 0 && archivedSubjects.length === 0) {
    return (
      <div className="p-6 max-w-3xl mx-auto">
        <div className="card p-6 text-center max-w-md mx-auto mt-8">
          <div className="w-10 h-10 rounded-xl bg-red-50 text-red-600 ring-1 ring-inset ring-red-200/70 dark:bg-red-500/15 dark:text-red-400 dark:ring-red-500/20 flex items-center justify-center mx-auto mb-3">
            <IconAlertTriangle size={20} />
          </div>
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Could not load subjects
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
    <div className="p-6 max-w-3xl mx-auto">
      {loadError && (
        <div className="mb-4 rounded-xl border border-red-200 dark:border-red-500/30 bg-red-50 dark:bg-red-500/10 px-4 py-3 flex items-center justify-between gap-3">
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
      <div className="flex items-center justify-between mb-6 gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Subjects
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
            Manage courses, components, and syllabus chapters
          </p>
        </div>
        <button type="button" onClick={openAdd} className="btn-primary text-sm">
          <IconPlus size={15} />
          Add subject
        </button>
      </div>

      {/* Form */}
      {showForm && (
        <div className="card mb-5 bg-slate-50/70 dark:bg-[#13161f]">
          <h2 className="text-sm font-semibold mb-4 text-slate-900 dark:text-slate-100">
            {editId !== null ? 'Edit subject' : 'New subject'}
          </h2>
          <div className="space-y-4">
            <div>
              <label
                htmlFor="subject-name-input"
                className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5"
              >
                Subject name
              </label>
              <input
                id="subject-name-input"
                type="text"
                placeholder="e.g. Mathematics"
                value={form.name}
                onChange={(e) => {
                  setForm({ ...form, name: e.target.value })
                  if (error) setError('')
                }}
                className="w-full border border-slate-200 dark:border-white/[0.1] rounded-lg px-3 py-2 text-sm
                           bg-white dark:bg-[#0b0d12] text-slate-900 dark:text-slate-100"
                autoFocus
                onKeyDown={(e) => e.key === 'Enter' && void handleSave()}
              />
            </div>
            <div>
              <label
                id="subject-components-label"
                className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-2"
              >
                Components
              </label>
              <div
                className="flex flex-wrap gap-2"
                role="group"
                aria-labelledby="subject-components-label"
              >
                {(['has_lecture', 'has_practical', 'has_tutorial'] as const).map((key) => {
                  const labels = {
                    has_lecture: 'Lecture',
                    has_practical: 'Practical',
                    has_tutorial: 'Tutorial',
                  }
                  return (
                    <button
                      type="button"
                      key={key}
                      aria-pressed={form[key]}
                      onClick={() => {
                        setForm({ ...form, [key]: !form[key] })
                        if (error) setError('')
                      }}
                      className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ` +
                        (form[key]
                          ? 'bg-[#4f46e5] dark:bg-[#6366f1] text-white'
                          : 'bg-white dark:bg-[#1a1f2e] text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-white/[0.08] hover:bg-slate-100 dark:hover:bg-[#22283a]')}
                    >
                      {labels[key]}
                    </button>
                  )
                })}
              </div>
            </div>

            {/* Credits & Grading Mode */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div>
                <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                  Credits
                </label>
                <input
                  type="number"
                  min={0}
                  step="0.5"
                  value={form.credits}
                  onChange={(e) => setForm({ ...form, credits: e.target.value })}
                  className="w-full border border-slate-200 dark:border-white/[0.1] rounded-lg px-2.5 py-1.5 text-xs bg-white dark:bg-[#0b0d12] text-slate-900 dark:text-slate-100 tabular-nums"
                />
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                  Subjects with 0 credits stay excluded from SGPA/CGPA.
                </p>
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                  Grading mode
                </label>
                <select
                  value={form.grading_mode}
                  onChange={(e) =>
                    setForm({ ...form, grading_mode: e.target.value as SubjectGradingMode })
                  }
                  className="w-full border border-slate-200 dark:border-white/[0.1] rounded-lg px-2.5 py-1.5 text-xs bg-white dark:bg-[#0b0d12] text-slate-900 dark:text-slate-100"
                >
                  <option value="graded">Graded (SGPA/CGPA)</option>
                  <option value="pass_fail">Pass / Fail</option>
                  <option value="audit">Audit</option>
                </select>
              </div>
              {form.grading_mode === 'graded' && (
                <div className="flex items-end pb-1.5">
                  <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={form.exclude_from_cgpa}
                      onChange={(e) =>
                        setForm({ ...form, exclude_from_cgpa: e.target.checked })
                      }
                      className="rounded border-slate-300 dark:border-white/20 text-[#4f46e5]"
                    />
                    Exclude from CGPA
                  </label>
                </div>
              )}
            </div>

            {/* Optional Attendance Requirement Overrides */}
            <div className="rounded-xl border border-slate-200/80 dark:border-white/[0.08] bg-white/70 dark:bg-[#0b0d12]/60 p-3 space-y-2.5">
              <div className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Attendance Target Overrides (optional, 0–100%)
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Precedence: Component % &gt; Subject % &gt; Semester default. 0% grants unlimited safe
                bunks; 100% leaves zero margin after any absence.
              </p>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div>
                  <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                    Subject %
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    step="any"
                    placeholder="Default"
                    value={form.requirement_override}
                    onChange={(e) => {
                      setForm({ ...form, requirement_override: e.target.value })
                      if (error) setError('')
                    }}
                    className="w-full border border-slate-200 dark:border-white/[0.1] rounded-lg px-2.5 py-1.5 text-xs bg-white dark:bg-[#0b0d12] text-slate-900 dark:text-slate-100 tabular-nums"
                  />
                </div>
                {form.has_lecture && (
                  <div>
                    <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                      Lecture %
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={100}
                      step="any"
                      placeholder="Inherit"
                      value={form.lecture_requirement}
                      onChange={(e) => {
                        setForm({ ...form, lecture_requirement: e.target.value })
                        if (error) setError('')
                      }}
                      className="w-full border border-slate-200 dark:border-white/[0.1] rounded-lg px-2.5 py-1.5 text-xs bg-white dark:bg-[#0b0d12] text-slate-900 dark:text-slate-100 tabular-nums"
                    />
                  </div>
                )}
                {form.has_practical && (
                  <div>
                    <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                      Practical %
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={100}
                      step="any"
                      placeholder="Inherit"
                      value={form.practical_requirement}
                      onChange={(e) => {
                        setForm({ ...form, practical_requirement: e.target.value })
                        if (error) setError('')
                      }}
                      className="w-full border border-slate-200 dark:border-white/[0.1] rounded-lg px-2.5 py-1.5 text-xs bg-white dark:bg-[#0b0d12] text-slate-900 dark:text-slate-100 tabular-nums"
                    />
                  </div>
                )}
                {form.has_tutorial && (
                  <div>
                    <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                      Tutorial %
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={100}
                      step="any"
                      placeholder="Inherit"
                      value={form.tutorial_requirement}
                      onChange={(e) => {
                        setForm({ ...form, tutorial_requirement: e.target.value })
                        if (error) setError('')
                      }}
                      className="w-full border border-slate-200 dark:border-white/[0.1] rounded-lg px-2.5 py-1.5 text-xs bg-white dark:bg-[#0b0d12] text-slate-900 dark:text-slate-100 tabular-nums"
                    />
                  </div>
                )}
              </div>
            </div>

            {error && (
              <p className="text-xs font-medium text-red-600 dark:text-red-400">{error}</p>
            )}
            <div className="flex gap-2 pt-1">
              <button
                type="button"
                onClick={() => void handleSave()}
                disabled={saving}
                className="btn-primary text-sm"
              >
                {saving ? 'Saving…' : editId !== null ? 'Save changes' : 'Add subject'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowForm(false)
                  setEditId(null)
                }}
                className="btn-secondary text-sm"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Subject list */}
      {subjects.length === 0 ? (
        <div className="border border-dashed border-slate-200 dark:border-white/[0.1] rounded-xl p-10 text-center bg-white/50 dark:bg-[#13161f]/40">
          <p className="text-sm text-slate-500 dark:text-slate-400">
            No subjects yet. Add your first subject to build your timetable.
          </p>
        </div>
      ) : (
        <div className="space-y-2.5">
          {subjects.map((s) => {
            const chInfo = chapterSummaryBySubject.get(s.id)
            const totalCh = chInfo?.total ?? 0
            const focusCh = chInfo?.focus ?? 0

            return (
              <div
                key={s.id}
                className="card px-4 py-3.5 flex flex-col sm:flex-row sm:items-center gap-3 hover:border-indigo-300/70 dark:hover:border-indigo-500/35 transition-colors"
              >
                <button
                  type="button"
                  onClick={() => navigate(`/subjects/${s.id}`)}
                  className="flex-1 min-w-0 text-left group"
                >
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate group-hover:text-[#4f46e5] dark:group-hover:text-indigo-400 transition-colors">
                      {s.name}
                    </span>
                    <span className="inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded-md bg-slate-100 text-slate-600 dark:bg-[#1a1f2e] dark:text-slate-300">
                      <IconBookMarked size={11} className="text-[#4f46e5] dark:text-indigo-400" />
                      {totalCh === 0
                        ? 'No chapters yet'
                        : focusCh > 0
                        ? `${totalCh} chapter${totalCh !== 1 ? 's' : ''} · ${focusCh} need focus`
                        : `${totalCh} chapter${totalCh !== 1 ? 's' : ''}`}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1.5 mt-2">
                    {s.has_lecture ? (
                      <span className="badge bg-indigo-50 text-indigo-700 border border-indigo-200/70 dark:bg-indigo-500/15 dark:text-indigo-300 dark:border-indigo-500/25">
                        Lecture{s.lecture_requirement !== null && s.lecture_requirement !== undefined ? ` (${s.lecture_requirement}%)` : ''}
                      </span>
                    ) : null}
                    {s.has_practical ? (
                      <span className="badge status-green">
                        Practical{s.practical_requirement !== null && s.practical_requirement !== undefined ? ` (${s.practical_requirement}%)` : ''}
                      </span>
                    ) : null}
                    {s.has_tutorial ? (
                      <span className="badge status-yellow">
                        Tutorial{s.tutorial_requirement !== null && s.tutorial_requirement !== undefined ? ` (${s.tutorial_requirement}%)` : ''}
                      </span>
                    ) : null}
                    {s.requirement_override !== null && s.requirement_override !== undefined ? (
                      <span className="badge bg-slate-100 text-slate-700 dark:bg-[#1a1f2e] dark:text-slate-300 tabular-nums">
                        Target {s.requirement_override}%
                      </span>
                    ) : null}
                  </div>
                </button>

                <div className="flex items-center gap-1 flex-shrink-0">
                  <button
                    type="button"
                    onClick={() => navigate(`/subjects/${s.id}`)}
                    className="inline-flex items-center gap-1 text-xs font-medium text-[#4f46e5] dark:text-indigo-300 px-2.5 py-1.5 rounded-lg bg-indigo-50/70 dark:bg-indigo-500/10 hover:bg-indigo-100 dark:hover:bg-indigo-500/20 transition-colors"
                  >
                    Open chapters &amp; stats
                    <IconChevronRight size={13} />
                  </button>
                  <button
                    type="button"
                    onClick={() => openEdit(s)}
                    title="Edit subject"
                    aria-label={`Edit ${s.name}`}
                    className="p-1.5 rounded-lg text-slate-400 hover:text-slate-800 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-[#1a1f2e] transition-colors"
                  >
                    <IconPencil size={14} />
                  </button>
                  <button
                    type="button"
                    onClick={() => setDeleteTarget(s)}
                    title="Delete subject"
                    aria-label={`Delete ${s.name}`}
                    className="p-1.5 rounded-lg text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-500/10 transition-colors"
                  >
                    <IconTrash size={14} />
                  </button>
                </div>
              </div>
            )
          })}
        </div>
      )}

      {/* Archived subjects */}
      {archivedSubjects.length > 0 && (
        <div className="mt-8">
          <button
            type="button"
            onClick={() => setShowArchived((v) => !v)}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider hover:text-slate-800 dark:hover:text-slate-200 transition-colors mb-3"
          >
            {showArchived ? <IconChevronDown size={14} /> : <IconChevronRight size={14} />}
            <span>Archived ({archivedSubjects.length})</span>
          </button>

          {showArchived && (
            <div className="space-y-2">
              {archivedSubjects.map((s) => (
                <div
                  key={s.id}
                  className="card px-4 py-3 flex flex-col sm:flex-row sm:items-center gap-3 opacity-90"
                >
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm font-medium text-slate-700 dark:text-slate-300 truncate">
                        {s.name}
                      </span>
                      <span className="badge bg-slate-100 text-slate-600 dark:bg-[#1a1f2e] dark:text-slate-400 text-[10px]">
                        Archived
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 flex-shrink-0">
                    <button
                      type="button"
                      disabled={restoringId === s.id}
                      onClick={() => void handleRestore(s)}
                      className="btn-secondary text-xs py-1 px-2.5"
                    >
                      <IconRotateCcw size={12} />
                      {restoringId === s.id ? 'Restoring…' : 'Restore'}
                    </button>
                    <button
                      type="button"
                      onClick={() => void openPurgeDialog(s)}
                      className="btn-danger text-xs py-1 px-2.5"
                    >
                      <IconTrash size={12} />
                      Permanently Delete
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      <ConfirmModal
        open={!!deleteTarget}
        title="Delete subject?"
        message={`Delete "${deleteTarget?.name ?? ''}"? Subjects with attendance records, chapters, or notes will be archived so your history is preserved.`}
        confirmLabel="Delete subject"
        variant="danger"
        loading={deleting}
        onConfirm={() => void confirmDelete()}
        onCancel={() => setDeleteTarget(null)}
      />

      {purgeTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/50 dark:bg-[#0b0d12]/75 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-labelledby="purge-subject-title"
          onClick={() => {
            if (!purging) setPurgeTarget(null)
          }}
        >
          <div
            className="w-full max-w-md rounded-xl bg-white dark:bg-[#13161f] border border-slate-200/80 dark:border-white/[0.08] shadow-2xl shadow-slate-900/10 dark:shadow-black/50 p-5"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3.5">
              <div className="mt-0.5 flex-shrink-0 w-9 h-9 rounded-xl flex items-center justify-center ring-1 ring-inset bg-red-50 text-red-600 ring-red-200/70 dark:bg-red-500/15 dark:text-red-400 dark:ring-red-500/20">
                <IconAlertTriangle size={18} />
              </div>
              <div className="flex-1 min-w-0">
                <h3
                  id="purge-subject-title"
                  className="text-sm font-semibold text-slate-900 dark:text-slate-100 tracking-tight"
                >
                  Permanently delete &ldquo;{purgeTarget.name}&rdquo;?
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-400 mt-1.5 leading-relaxed">
                  This action cannot be undone. All linked records will be permanently erased:
                </p>

                {loadingPurgeSummary || !purgeSummary ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-2">
                    Loading impact summary…
                  </p>
                ) : (
                  <ul className="mt-2.5 space-y-1 text-xs text-slate-700 dark:text-slate-300 bg-slate-50 dark:bg-[#0b0d12] border border-slate-200/80 dark:border-white/[0.08] rounded-lg px-3 py-2 tabular-nums">
                    <li>{purgeSummary.attendanceCount} attendance records</li>
                    <li>{purgeSummary.slotCount} timetable slots</li>
                    {(purgeSummary.occurrenceCount ?? 0) > 0 && (
                      <li>{purgeSummary.occurrenceCount} extra/rescheduled classes</li>
                    )}
                    {(purgeSummary.assessmentCount ?? 0) > 0 && (
                      <li>{purgeSummary.assessmentCount} assessments</li>
                    )}
                    <li>{purgeSummary.chapterCount} chapters</li>
                    {(purgeSummary.noteCount ?? 0) > 0 && (
                      <li className="text-indigo-700 dark:text-indigo-300">
                        {purgeSummary.noteCount} note{purgeSummary.noteCount !== 1 ? 's' : ''} (preserved as unassigned)
                      </li>
                    )}
                  </ul>
                )}

                <div className="mt-3">
                  <button
                    type="button"
                    disabled={exportingBackup}
                    onClick={() => void handleExportBeforePurge()}
                    className="btn-secondary text-xs w-full justify-center"
                  >
                    <IconDownload size={13} />
                    {exportingBackup ? 'Exporting…' : 'Export JSON Backup Before Deleting'}
                  </button>
                </div>

                <div className="mt-3">
                  <label
                    htmlFor="purge-subject-confirm-input"
                    className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5"
                  >
                    Type <span className="font-semibold text-slate-900 dark:text-slate-100">{purgeTarget.name}</span> to confirm
                  </label>
                  <input
                    ref={purgeInputRef}
                    id="purge-subject-confirm-input"
                    type="text"
                    value={purgeConfirmName}
                    onChange={(e) => setPurgeConfirmName(e.target.value)}
                    placeholder={purgeTarget.name}
                    disabled={purging}
                    className="w-full border border-slate-200 dark:border-white/[0.1] rounded-lg px-3 py-2 text-xs
                               bg-white dark:bg-[#0b0d12] text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>
            </div>

            <div className="flex justify-end gap-2 mt-5 pt-3 border-t border-slate-100 dark:border-white/[0.06]">
              <button
                type="button"
                disabled={purging}
                onClick={() => setPurgeTarget(null)}
                className="btn-secondary text-xs"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={
                  purging ||
                  loadingPurgeSummary ||
                  !purgeSummary ||
                  purgeConfirmName !== purgeTarget.name
                }
                onClick={() => void confirmPurge()}
                className="btn-danger text-xs disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {purging ? 'Deleting…' : 'Permanently Delete'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
