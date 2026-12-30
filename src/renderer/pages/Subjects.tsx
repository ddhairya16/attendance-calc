import React, { useEffect, useState, useCallback, useMemo, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import type { FocusChapter, Subject } from '../../shared/types'
import ConfirmModal from '../components/ConfirmModal'
import { toast } from '../components/Toast'
import {
  IconBookMarked,
  IconChevronRight,
  IconPencil,
  IconPlus,
  IconTrash,
} from '../components/Icons'

interface SubjectForm {
  name: string
  has_lecture: boolean
  has_practical: boolean
  has_tutorial: boolean
}

const EMPTY_FORM: SubjectForm = {
  name: '',
  has_lecture: true,
  has_practical: false,
  has_tutorial: false,
}

export default function SubjectsPage() {
  const navigate = useNavigate()
  const [subjects, setSubjects] = useState<Subject[]>([])
  const [chapters, setChapters] = useState<FocusChapter[]>([])
  const [loading, setLoading] = useState(true)
  const [showForm, setShowForm] = useState(false)
  const [form, setForm] = useState<SubjectForm>(EMPTY_FORM)
  const [editId, setEditId] = useState<number | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [deleteTarget, setDeleteTarget] = useState<Subject | null>(null)
  const [deleting, setDeleting] = useState(false)
  const reqIdRef = useRef(0)
  const mountedRef = useRef(true)
  const skipNextAttendanceEventRef = useRef(false)
  const skipNextChaptersEventRef = useRef(false)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const load = useCallback(async () => {
    const reqId = ++reqIdRef.current
    try {
      const [subs, chs] = await Promise.all([
        window.api.subjects.getAll(),
        window.api.chapters.getAllForActiveSemester(),
      ])
      if (!mountedRef.current || reqId !== reqIdRef.current) return
      setSubjects(subs)
      setChapters(chs)
    } catch {
      if (mountedRef.current && reqId === reqIdRef.current) {
        toast('Failed to load subjects', 'error')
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
    const onAttendanceChanged = () => {
      if (skipNextAttendanceEventRef.current) {
        skipNextAttendanceEventRef.current = false
        return
      }
      setShowForm(false)
      setEditId(null)
      setForm(EMPTY_FORM)
      setError('')
      setDeleteTarget(null)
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

    setSaving(true)
    setError('')
    try {
      const payload = {
        ...form,
        name: trimmedName,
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
      await window.api.subjects.delete(deleteTarget.id)
      if (!mountedRef.current) return
      if (editId === deleteTarget.id) {
        setShowForm(false)
        setEditId(null)
        setForm(EMPTY_FORM)
      }
      toast(`Deleted "${deleteTarget.name}"`, 'success')
      setDeleteTarget(null)
      skipNextAttendanceEventRef.current = true
      skipNextChaptersEventRef.current = true
      window.dispatchEvent(new CustomEvent('attendance-changed'))
      window.dispatchEvent(new CustomEvent('chapters-changed'))
      await load()
    } catch {
      toast('Failed to delete subject', 'error')
    } finally {
      if (mountedRef.current) {
        setDeleting(false)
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

  return (
    <div className="p-6 max-w-3xl mx-auto">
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
                        Lecture
                      </span>
                    ) : null}
                    {s.has_practical ? (
                      <span className="badge status-green">Practical</span>
                    ) : null}
                    {s.has_tutorial ? (
                      <span className="badge status-yellow">Tutorial</span>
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

      <ConfirmModal
        open={!!deleteTarget}
        title="Delete subject?"
        message={`Delete "${deleteTarget?.name ?? ''}"? This will also permanently remove all timetable slots, chapters, and attendance records for this subject.`}
        confirmLabel="Delete subject"
        variant="danger"
        loading={deleting}
        onConfirm={() => void confirmDelete()}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  )
}
