import React, { useEffect, useState, useCallback, useMemo, useRef } from 'react'
import { toLocalDateStr } from '../../shared/dateUtils'
import type {
  AttendanceStatus,
  ClassOccurrence,
  Semester,
  TimetableSlot,
  Subject,
  DayOfWeek,
  ComponentType,
  TimetableApplyMode,
} from '../../shared/types'
import AddOccurrenceModal from '../components/AddOccurrenceModal'
import ConfirmModal from '../components/ConfirmModal'
import { toast } from '../components/Toast'
import { invalidateUndoForOccurrence, invalidateUndoForSlot } from '../utils/undoRedo'
import {
  IconPlus,
  IconPencil,
  IconCopy,
  IconRefresh,
  IconTrash,
  IconAlertTriangle,
} from '../components/Icons'

const DAYS: DayOfWeek[] = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const DAY_LABELS: Record<DayOfWeek, string> = {
  Mon: 'Monday',
  Tue: 'Tuesday',
  Wed: 'Wednesday',
  Thu: 'Thursday',
  Fri: 'Friday',
  Sat: 'Saturday',
  Sun: 'Sunday',
}
const TYPES: ComponentType[] = ['Lecture', 'Practical', 'Tutorial']
const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/

interface SlotForm {
  subject_id: number
  type: ComponentType
  day: DayOfWeek
  start_time: string
  end_time: string
}

const EMPTY_FORM = (day: DayOfWeek): SlotForm => ({
  subject_id: 0,
  type: 'Lecture',
  day,
  start_time: '09:00',
  end_time: '10:00',
})

function fmt12(hhmm: string) {
  const [h, m] = hhmm.split(':').map(Number)
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`
}

function getOverlappingSlotIds(daySlots: TimetableSlot[]): Set<number> {
  const overlapping = new Set<number>()
  const sorted = [...daySlots].sort((a, b) => a.start_time.localeCompare(b.start_time))
  for (let i = 0; i < sorted.length; i++) {
    for (let j = i + 1; j < sorted.length; j++) {
      if (sorted[j].start_time < sorted[i].end_time) {
        overlapping.add(sorted[i].id)
        overlapping.add(sorted[j].id)
      }
    }
  }
  return overlapping
}

function isTypeEnabledForSubject(subject: Subject | undefined, type: ComponentType): boolean {
  if (!subject) return true
  if (type === 'Lecture') return subject.has_lecture === 1
  if (type === 'Practical') return subject.has_practical === 1
  return subject.has_tutorial === 1
}

function firstEnabledType(subject: Subject | undefined): ComponentType {
  if (!subject) return 'Lecture'
  if (subject.has_lecture === 1) return 'Lecture'
  if (subject.has_practical === 1) return 'Practical'
  if (subject.has_tutorial === 1) return 'Tutorial'
  return 'Lecture'
}

function formatIpcError(err: unknown, fallback: string): string {
  if (!(err instanceof Error)) return fallback
  return (
    err.message.replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/i, '').trim() ||
    fallback
  )
}

export default function TimetablePage() {
  const [activeSemester, setActiveSemester] = useState<Semester | null>(null)
  const [slots, setSlots] = useState<TimetableSlot[]>([])
  const [occurrences, setOccurrences] = useState<ClassOccurrence[]>([])
  const [subjects, setSubjects] = useState<Subject[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [activatingTracking, setActivatingTracking] = useState(false)
  const [viewMode, setViewMode] = useState<'day' | 'week'>('day')
  const [activeDay, setActiveDay] = useState<DayOfWeek>('Mon')
  const [showForm, setShowForm] = useState(false)
  const [addOccOpen, setAddOccOpen] = useState(false)
  const [deleteOccTarget, setDeleteOccTarget] = useState<ClassOccurrence | null>(null)
  const [deleteOccPrompt, setDeleteOccPrompt] = useState<{
    occ: ClassOccurrence
    existingStatus: AttendanceStatus
    existingAutoMarked: number
  } | null>(null)
  const [deletingOcc, setDeletingOcc] = useState(false)
  const [form, setForm] = useState<SlotForm>(EMPTY_FORM('Mon'))
  const [editId, setEditId] = useState<number | null>(null)
  const [applyMode, setApplyMode] = useState<TimetableApplyMode>('next_day')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [busySlotId, setBusySlotId] = useState<number | null>(null)
  const [copyTarget, setCopyTarget] = useState<DayOfWeek>('Tue')
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null)
  const [deleteApplyMode, setDeleteApplyMode] = useState<TimetableApplyMode>('next_day')
  const [confirmCopyOpen, setConfirmCopyOpen] = useState(false)
  const [copying, setCopying] = useState(false)
  const todayStr = toLocalDateStr(new Date())

  const deleteSlotCancelRef = useRef<HTMLButtonElement>(null)
  const deleteSlotPrevFocusRef = useRef<HTMLElement | null>(null)
  const busySlotIdRef = useRef(busySlotId)
  busySlotIdRef.current = busySlotId

  const deleteOccCancelRef = useRef<HTMLButtonElement>(null)
  const deleteOccPrevFocusRef = useRef<HTMLElement | null>(null)
  const deletingOccRef = useRef(deletingOcc)
  deletingOccRef.current = deletingOcc

  const load = useCallback(async () => {
    setLoadError(null)
    try {
      const [sem, sl, subs, occs] = await Promise.all([
        window.api.semester.getActive(),
        window.api.timetable.getAll(),
        window.api.subjects.getAll(),
        window.api.occurrences.getAll(),
      ])
      setActiveSemester(sem)
      setSlots(sl)
      setSubjects(subs)
      setOccurrences(occs)
      setLoadError(null)
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Failed to load timetable')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (confirmDeleteId === null) return
    deleteSlotPrevFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null
    const rafId = requestAnimationFrame(() => {
      deleteSlotCancelRef.current?.focus()
    })
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && busySlotIdRef.current === null) {
        e.preventDefault()
        setConfirmDeleteId(null)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => {
      cancelAnimationFrame(rafId)
      window.removeEventListener('keydown', onKeyDown)
      if (deleteSlotPrevFocusRef.current?.isConnected) {
        deleteSlotPrevFocusRef.current.focus()
      }
      deleteSlotPrevFocusRef.current = null
    }
  }, [confirmDeleteId])

  useEffect(() => {
    if (!deleteOccPrompt) return
    deleteOccPrevFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null
    const rafId = requestAnimationFrame(() => {
      deleteOccCancelRef.current?.focus()
    })
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !deletingOccRef.current) {
        e.preventDefault()
        setDeleteOccPrompt(null)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => {
      cancelAnimationFrame(rafId)
      window.removeEventListener('keydown', onKeyDown)
      if (deleteOccPrevFocusRef.current?.isConnected) {
        deleteOccPrevFocusRef.current.focus()
      }
      deleteOccPrevFocusRef.current = null
    }
  }, [deleteOccPrompt])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    const onRefresh = () => {
      void load()
    }
    window.addEventListener('attendance-changed', onRefresh)
    return () => window.removeEventListener('attendance-changed', onRefresh)
  }, [load])

  // Keep copyTarget synced away from activeDay
  useEffect(() => {
    if (copyTarget === activeDay) {
      const next = DAYS.find((d) => d !== activeDay)
      if (next) setCopyTarget(next)
    }
  }, [activeDay, copyTarget])

  const daySlots = useMemo(
    () =>
      slots
        .filter((s) => s.day === activeDay)
        .sort((a, b) => a.start_time.localeCompare(b.start_time)),
    [slots, activeDay]
  )

  const overlapIdsByDay = useMemo(() => {
    const map = new Map<DayOfWeek, Set<number>>()
    for (const day of DAYS) {
      map.set(day, getOverlappingSlotIds(slots.filter((s) => s.day === day)))
    }
    return map
  }, [slots])

  const activeOverlaps = overlapIdsByDay.get(activeDay) ?? new Set<number>()

  const selectedSubject = subjects.find((s) => s.id === form.subject_id)
  const componentMismatch =
    form.subject_id > 0 && !isTypeEnabledForSubject(selectedSubject, form.type)

  const openAdd = (dayOverride?: DayOfWeek) => {
    const targetDay = dayOverride ?? activeDay
    const defaultSub = subjects[0]
    setForm({
      ...EMPTY_FORM(targetDay),
      subject_id: defaultSub ? defaultSub.id : 0,
      type: firstEnabledType(defaultSub),
    })
    setEditId(null)
    setApplyMode('next_day')
    setError('')
    setShowForm(true)
  }

  const openEdit = (slot: TimetableSlot) => {
    setForm({
      subject_id: slot.subject_id,
      type: slot.type,
      day: slot.day,
      start_time: slot.start_time,
      end_time: slot.end_time,
    })
    setEditId(slot.id)
    setApplyMode('next_day')
    setError('')
    setShowForm(true)
  }

  const handleSave = async () => {
    if (!form.subject_id) {
      setError('Select a subject')
      return
    }
    if (!TIME_RE.test(form.start_time) || !TIME_RE.test(form.end_time)) {
      setError('Enter valid start and end times')
      return
    }
    if (form.end_time <= form.start_time) {
      setError('End time must be after start time')
      return
    }

    setSaving(true)
    setError('')
    try {
      if (editId !== null) {
        await window.api.timetable.update(editId, form, applyMode)
        toast('Slot updated', 'success')
      } else {
        await window.api.timetable.create(form)
        toast('Slot added', 'success')
      }
      setActiveDay(form.day)
      setShowForm(false)
      setEditId(null)
      await load()
      window.dispatchEvent(new CustomEvent('attendance-changed'))
    } catch (e) {
      setError(formatIpcError(e, 'Save failed'))
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = async () => {
    if (confirmDeleteId === null) return
    setBusySlotId(confirmDeleteId)
    try {
      const res = await window.api.timetable.delete(confirmDeleteId, deleteApplyMode)
      invalidateUndoForSlot(confirmDeleteId)
      if (editId === confirmDeleteId) {
        setShowForm(false)
        setEditId(null)
      }
      if (res.archived === true) {
        toast('Slot archived — historical attendance preserved', 'info')
      } else {
        toast('Slot deleted', 'success')
      }
      setConfirmDeleteId(null)
      await load()
      window.dispatchEvent(new CustomEvent('attendance-changed'))
    } catch (e) {
      toast(formatIpcError(e, 'Failed to delete slot'), 'error')
    } finally {
      setBusySlotId(null)
    }
  }

  const handleActivateTracking = async (runBackfill: boolean) => {
    if (!activeSemester || activatingTracking) return
    setActivatingTracking(true)
    try {
      const res = await window.api.semester.activateTracking(activeSemester.id, runBackfill)
      if (runBackfill) {
        toast(
          res.markedCount > 0
            ? `Tracking started — backfilled ${res.markedCount} class${res.markedCount !== 1 ? 'es' : ''}`
            : 'Tracking started from semester start',
          'success'
        )
      } else {
        toast('Tracking started from today', 'success')
      }
      await load()
      window.dispatchEvent(new CustomEvent('attendance-changed'))
    } catch (e) {
      toast(formatIpcError(e, 'Failed to activate tracking'), 'error')
    } finally {
      setActivatingTracking(false)
    }
  }

  const handleDuplicate = async (id: number) => {
    setBusySlotId(id)
    try {
      await window.api.timetable.duplicate(id)
      toast('Slot duplicated', 'success')
      await load()
      window.dispatchEvent(new CustomEvent('attendance-changed'))
    } catch {
      toast('Failed to duplicate slot', 'error')
    } finally {
      setBusySlotId(null)
    }
  }

  const handleCopyDay = async () => {
    if (copyTarget === activeDay) {
      toast('Source and destination must be different days', 'error')
      return
    }
    setCopying(true)
    try {
      const res = await window.api.timetable.copyDay(activeDay, copyTarget)
      toast(`Copied ${res.copied} slot${res.copied !== 1 ? 's' : ''} to ${DAY_LABELS[copyTarget]}`, 'success')
      setConfirmCopyOpen(false)
      await load()
      window.dispatchEvent(new CustomEvent('attendance-changed'))
    } catch {
      toast('Failed to copy day slots', 'error')
    } finally {
      setCopying(false)
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center h-full text-sm text-slate-500 dark:text-slate-400">
        Loading…
      </div>
    )
  }

  if (loadError && slots.length === 0 && subjects.length === 0 && occurrences.length === 0) {
    return (
      <div className="p-6 max-w-3xl mx-auto">
        <div className="card p-6 text-center max-w-md mx-auto mt-8">
          <div className="w-10 h-10 rounded-xl bg-red-50 text-red-600 ring-1 ring-inset ring-red-200/70 dark:bg-red-500/15 dark:text-red-400 dark:ring-red-500/20 flex items-center justify-center mx-auto mb-3">
            <IconAlertTriangle size={20} />
          </div>
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Could not load timetable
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
    <div className={`p-6 mx-auto ${viewMode === 'week' ? 'max-w-6xl' : 'max-w-3xl'}`}>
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

      {activeSemester?.auto_backfill_pending === 1 && (
        <div className="mb-5 rounded-xl border border-amber-200 dark:border-amber-500/30 bg-amber-50 dark:bg-amber-500/10 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <IconAlertTriangle
              size={16}
              className="text-amber-600 dark:text-amber-400 mt-0.5 flex-shrink-0"
            />
            <div className="text-xs text-amber-900 dark:text-amber-200 leading-relaxed">
              <div className="font-semibold">
                Historical backfill is paused for &ldquo;{activeSemester.name}&rdquo;
              </div>
              <div className="mt-0.5">
                Finish configuring your timetable slots and holidays, then choose when auto-attendance should begin.
              </div>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 flex-shrink-0">
            <button
              type="button"
              disabled={activatingTracking}
              onClick={() => void handleActivateTracking(false)}
              className="btn-secondary text-xs"
            >
              Start From Today Instead
            </button>
            <button
              type="button"
              disabled={activatingTracking}
              onClick={() => void handleActivateTracking(true)}
              className="btn-primary text-xs"
            >
              {activatingTracking ? 'Activating…' : 'Backfill History & Start Tracking'}
            </button>
          </div>
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Timetable
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
            Weekly recurring schedule
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div className="inline-flex rounded-lg overflow-hidden border border-slate-200 dark:border-white/[0.1]">
            {(['day', 'week'] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => setViewMode(mode)}
                className={`px-3 py-1.5 text-xs font-medium transition-colors ${
                  viewMode === mode
                    ? 'bg-[#4f46e5] dark:bg-[#6366f1] text-white'
                    : 'bg-white dark:bg-[#13161f] text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-[#1a1f2e]'
                }`}
              >
                {mode === 'day' ? 'Day View' : 'Weekly Grid'}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => setAddOccOpen(true)}
            className="btn-secondary text-sm"
          >
            <IconPlus size={15} />
            Extra / Rescheduled
          </button>
          <button type="button" onClick={() => openAdd()} className="btn-primary text-sm">
            <IconPlus size={15} />
            Add slot
          </button>
        </div>
      </div>

      {/* Inline form */}
      {showForm && (
        <div className="card mb-5 bg-slate-50/70 dark:bg-[#13161f]">
          <h2 className="text-sm font-semibold mb-4 text-slate-900 dark:text-slate-100">
            {editId !== null ? 'Edit slot' : 'New slot'}
          </h2>
          <div className="grid grid-cols-2 gap-3">
            <div className="col-span-2">
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                Subject
              </label>
              {subjects.length === 0 ? (
                <p className="text-xs text-red-600 dark:text-red-400">
                  No subjects found. Add subjects first.
                </p>
              ) : (
                <select
                  value={form.subject_id}
                  onChange={(e) => {
                    const nextId = Number(e.target.value)
                    const nextSub = subjects.find((s) => s.id === nextId)
                    setForm({
                      ...form,
                      subject_id: nextId,
                      type:
                        editId === null && nextSub
                          ? firstEnabledType(nextSub)
                          : form.type,
                    })
                    if (error) setError('')
                  }}
                  className="w-full border border-slate-200 dark:border-white/[0.1] rounded-lg px-3 py-2 text-sm
                             bg-white dark:bg-[#0b0d12] text-slate-900 dark:text-slate-100"
                >
                  <option value={0}>Select subject…</option>
                  {subjects.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              )}
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                Type
              </label>
              <select
                value={form.type}
                onChange={(e) => setForm({ ...form, type: e.target.value as ComponentType })}
                className="w-full border border-slate-200 dark:border-white/[0.1] rounded-lg px-3 py-2 text-sm
                           bg-white dark:bg-[#0b0d12] text-slate-900 dark:text-slate-100"
              >
                {TYPES.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                Day
              </label>
              <select
                value={form.day}
                onChange={(e) => setForm({ ...form, day: e.target.value as DayOfWeek })}
                className="w-full border border-slate-200 dark:border-white/[0.1] rounded-lg px-3 py-2 text-sm
                           bg-white dark:bg-[#0b0d12] text-slate-900 dark:text-slate-100"
              >
                {DAYS.map((d) => (
                  <option key={d} value={d}>
                    {DAY_LABELS[d]}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                Start time
              </label>
              <input
                type="time"
                value={form.start_time}
                onChange={(e) => {
                  setForm({ ...form, start_time: e.target.value })
                  if (error) setError('')
                }}
                className="w-full border border-slate-200 dark:border-white/[0.1] rounded-lg px-3 py-2 text-sm
                           bg-white dark:bg-[#0b0d12] text-slate-900 dark:text-slate-100 dark:[color-scheme:dark]"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                End time
              </label>
              <input
                type="time"
                value={form.end_time}
                onChange={(e) => {
                  setForm({ ...form, end_time: e.target.value })
                  if (error) setError('')
                }}
                className="w-full border border-slate-200 dark:border-white/[0.1] rounded-lg px-3 py-2 text-sm
                           bg-white dark:bg-[#0b0d12] text-slate-900 dark:text-slate-100 dark:[color-scheme:dark]"
              />
            </div>
          </div>

          {editId !== null && (
            <div className="mt-3">
              <span className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                Effective date
              </span>
              <div className="flex flex-wrap gap-2">
                {(
                  [
                    { value: 'next_day', label: 'Apply starting tomorrow (recommended)' },
                    { value: 'today', label: 'Apply starting today' },
                  ] as const
                ).map((opt) => (
                  <label
                    key={opt.value}
                    className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border text-xs cursor-pointer transition-colors ${
                      applyMode === opt.value
                        ? 'border-[#4f46e5] bg-indigo-50/70 text-[#4f46e5] dark:border-[#6366f1] dark:bg-indigo-500/15 dark:text-indigo-300 font-medium'
                        : 'border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#0b0d12] text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    <input
                      type="radio"
                      name="timetable-apply-mode"
                      value={opt.value}
                      checked={applyMode === opt.value}
                      onChange={() => {
                        setApplyMode(opt.value)
                        if (error) setError('')
                      }}
                      className="sr-only"
                    />
                    <span>{opt.label}</span>
                  </label>
                ))}
              </div>
            </div>
          )}

          {componentMismatch && selectedSubject && (
            <div className="flex items-center gap-2 mt-3 text-xs text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/20 rounded-lg px-3 py-2">
              <IconAlertTriangle size={14} className="flex-shrink-0" />
              <span>
                Note: &ldquo;{selectedSubject.name}&rdquo; does not have {form.type} enabled in Subjects.
              </span>
            </div>
          )}

          {error && (
            <p className="text-xs font-medium text-red-600 dark:text-red-400 mt-3">{error}</p>
          )}
          <div className="flex gap-2 mt-4">
            <button
              type="button"
              onClick={() => void handleSave()}
              disabled={saving}
              className="btn-primary text-sm"
            >
              {saving ? 'Saving…' : editId !== null ? 'Save changes' : 'Add slot'}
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
      )}

      {viewMode === 'week' ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-7 gap-3">
          {DAYS.map((day) => {
            const list = slots
              .filter((s) => s.day === day)
              .sort((a, b) => a.start_time.localeCompare(b.start_time))
            const dayOverlaps = overlapIdsByDay.get(day) ?? new Set<number>()

            return (
              <div key={day} className="card p-3 flex flex-col min-h-[220px]">
                <div className="flex items-center justify-between pb-2 mb-2 border-b border-slate-100 dark:border-white/[0.06]">
                  <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    {day}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveDay(day)
                      openAdd(day)
                    }}
                    title={`Add slot on ${DAY_LABELS[day]}`}
                    className="p-1 rounded hover:bg-slate-100 dark:hover:bg-[#1a1f2e] text-slate-500 dark:text-slate-400"
                  >
                    <IconPlus size={13} />
                  </button>
                </div>

                {list.length === 0 ? (
                  <div className="flex-1 flex items-center justify-center text-[11px] text-slate-400 dark:text-slate-500">
                    Free
                  </div>
                ) : (
                  <div className="space-y-2">
                    {list.map((slot) => {
                      const isOverlap = dayOverlaps.has(slot.id)
                      const isFutureStart = !!slot.effective_from && slot.effective_from > todayStr
                      return (
                        <button
                          type="button"
                          key={slot.id}
                          onClick={() => {
                            setActiveDay(day)
                            openEdit(slot)
                          }}
                          className={`w-full text-left p-2 rounded-lg border transition-colors ${
                            isOverlap
                              ? 'border-amber-300 dark:border-amber-500/40 bg-amber-50/70 dark:bg-amber-500/10'
                              : 'border-slate-200/80 dark:border-white/[0.08] bg-slate-50 dark:bg-[#0b0d12] hover:border-indigo-400/60 dark:hover:border-indigo-500/40'
                          }`}
                        >
                          <div className="text-[10px] text-slate-500 dark:text-slate-400 tabular-nums">
                            {fmt12(slot.start_time)} – {fmt12(slot.end_time)}
                          </div>
                          <div className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate mt-0.5">
                            {slot.subject_name}
                          </div>
                          <div className="flex items-center justify-between gap-1 mt-1">
                            <span className="text-[10px] text-slate-500 dark:text-slate-400">
                              {slot.type}
                            </span>
                            {isOverlap && (
                              <span className="text-[10px] font-medium text-amber-600 dark:text-amber-400">
                                Overlap
                              </span>
                            )}
                          </div>
                          {isFutureStart && (
                            <div className="mt-1">
                              <span className="inline-block text-[10px] font-medium text-indigo-600 dark:text-indigo-400">
                                Starts {slot.effective_from}
                              </span>
                            </div>
                          )}
                        </button>
                      )
                    })}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      ) : (
        <>
          {/* Day tabs */}
          <div className="flex gap-1.5 mb-5 overflow-x-auto pb-1">
            {DAYS.map((day) => {
              const count = slots.filter((s) => s.day === day).length
              const hasOverlap = (overlapIdsByDay.get(day)?.size ?? 0) > 0
              return (
                <button
                  type="button"
                  key={day}
                  onClick={() => {
                    setActiveDay(day)
                    setShowForm(false)
                  }}
                  className={`px-3 py-1.5 rounded-lg text-sm font-medium whitespace-nowrap transition-colors flex items-center gap-1.5 ` +
                    (activeDay === day
                      ? 'bg-[#4f46e5] dark:bg-[#6366f1] text-white'
                      : 'bg-white dark:bg-[#13161f] border border-slate-200 dark:border-white/[0.08] text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-[#1a1f2e]')}
                >
                  <span>{day}</span>
                  {count > 0 && <span className="text-xs opacity-75 tabular-nums">{count}</span>}
                  {hasOverlap && (
                    <span
                      className="w-1.5 h-1.5 rounded-full bg-amber-400"
                      title="Time overlap detected"
                    />
                  )}
                </button>
              )
            })}
          </div>

          {activeOverlaps.size > 0 && (
            <div className="flex items-center gap-2 mb-4 px-3.5 py-2.5 rounded-xl bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/20 text-xs text-amber-800 dark:text-amber-300">
              <IconAlertTriangle size={15} className="flex-shrink-0" />
              <span>Some slots on {DAY_LABELS[activeDay]} overlap in time.</span>
            </div>
          )}

          {/* Slot list */}
          {daySlots.length === 0 ? (
            <div className="border border-dashed border-slate-200 dark:border-white/[0.1] rounded-xl p-8 text-center bg-white/50 dark:bg-[#13161f]/40">
              <p className="text-sm text-slate-500 dark:text-slate-400">
                No slots on {DAY_LABELS[activeDay]}.
              </p>
              <button
                type="button"
                onClick={() => openAdd()}
                className="mt-2 text-sm font-medium text-[#4f46e5] dark:text-indigo-400 hover:underline"
              >
                Add a slot →
              </button>
            </div>
          ) : (
            <div className="space-y-2.5 mb-5">
              {daySlots.map((slot) => {
                const isOverlap = activeOverlaps.has(slot.id)
                const isBusy = busySlotId === slot.id
                const isFutureStart = !!slot.effective_from && slot.effective_from > todayStr
                return (
                  <div
                    key={slot.id}
                    className={`card px-4 py-3 flex items-center gap-3 ${
                      isOverlap ? 'border-amber-300 dark:border-amber-500/40' : ''
                    }`}
                  >
                    <div className="text-xs text-slate-500 dark:text-slate-400 w-32 flex-shrink-0 tabular-nums">
                      {fmt12(slot.start_time)} – {fmt12(slot.end_time)}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                          {slot.subject_name}
                        </span>
                        {isFutureStart && (
                          <span className="badge bg-indigo-50 text-indigo-700 border border-indigo-200/70 dark:bg-indigo-500/15 dark:text-indigo-300 dark:border-indigo-500/25 text-[10px]">
                            Starts {slot.effective_from}
                          </span>
                        )}
                        {isOverlap && (
                          <span className="badge status-yellow text-[10px]">Overlap</span>
                        )}
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400">{slot.type}</div>
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => openEdit(slot)}
                        title="Edit slot"
                        className="p-1.5 rounded-lg text-slate-400 hover:text-slate-800 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-[#1a1f2e] transition-colors"
                      >
                        <IconPencil size={14} />
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleDuplicate(slot.id)}
                        title="Duplicate slot"
                        className="p-1.5 rounded-lg text-slate-400 hover:text-slate-800 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-[#1a1f2e] transition-colors"
                      >
                        <IconCopy size={14} />
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => {
                          setDeleteApplyMode('next_day')
                          setConfirmDeleteId(slot.id)
                        }}
                        title="Delete slot"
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

          {/* Copy day */}
          {daySlots.length > 0 && (
            <div className="flex items-center gap-2.5 pt-4 border-t border-slate-200/80 dark:border-white/[0.08]">
              <span className="text-xs text-slate-500 dark:text-slate-400">
                Copy {DAY_LABELS[activeDay]} to
              </span>
              <select
                value={copyTarget}
                onChange={(e) => setCopyTarget(e.target.value as DayOfWeek)}
                className="border border-slate-200 dark:border-white/[0.1] rounded-lg px-2.5 py-1.5 text-xs
                           bg-white dark:bg-[#13161f] text-slate-900 dark:text-slate-100"
              >
                {DAYS.filter((d) => d !== activeDay).map((d) => (
                  <option key={d} value={d}>
                    {DAY_LABELS[d]}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => setConfirmCopyOpen(true)}
                className="btn-secondary text-xs"
              >
                Copy
              </button>
            </div>
          )}
        </>
      )}

      {/* Dated Extra & Rescheduled Classes */}
      <div className="mt-8 pt-6 border-t border-slate-200/80 dark:border-white/[0.08]">
        <div className="flex items-center justify-between gap-3 mb-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Dated Classes (Extra &amp; Rescheduled)
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              One-off classes integrated with attendance and history. Deleting a rescheduled class never reverses displaced slot cancellations.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setAddOccOpen(true)}
            className="btn-secondary text-xs flex-shrink-0"
          >
            <IconPlus size={13} />
            Add dated class
          </button>
        </div>

        {occurrences.length === 0 ? (
          <div className="border border-dashed border-slate-200 dark:border-white/[0.1] rounded-xl p-6 text-center bg-white/50 dark:bg-[#13161f]/40">
            <p className="text-xs text-slate-500 dark:text-slate-400">
              No extra or rescheduled classes scheduled yet.
            </p>
          </div>
        ) : (
          <div className="space-y-2">
            {occurrences.map((occ) => (
              <div
                key={occ.id}
                className="card px-4 py-3 flex items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                      {occ.subject_name}
                    </span>
                    <span className="badge bg-indigo-50 text-indigo-700 border border-indigo-200/70 dark:bg-indigo-500/15 dark:text-indigo-300 dark:border-indigo-500/25 text-[10px] uppercase tracking-wider">
                      {occ.kind}
                    </span>
                    <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                      {occ.date} · {fmt12(occ.start_time)} – {fmt12(occ.end_time)} · {occ.slot_type}
                    </span>
                  </div>
                  {(occ.replaces_date || occ.notes) && (
                    <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      {occ.replaces_date ? `Replaces slot on ${occ.replaces_date}` : ''}
                      {occ.replaces_date && occ.notes ? ' · ' : ''}
                      {occ.notes ?? ''}
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  disabled={deletingOcc}
                  onClick={() => setDeleteOccTarget(occ)}
                  title="Delete dated class"
                  className="p-1.5 rounded-lg text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-500/10 transition-colors flex-shrink-0"
                >
                  <IconTrash size={14} />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {confirmDeleteId !== null && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/50 dark:bg-[#0b0d12]/75 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-slot-modal-title"
          onClick={() => {
            if (busySlotId === null) setConfirmDeleteId(null)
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
                  id="delete-slot-modal-title"
                  className="text-sm font-semibold text-slate-900 dark:text-slate-100 tracking-tight"
                >
                  Delete timetable slot?
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-400 mt-1.5 leading-relaxed">
                  Slots with existing attendance records are archived so your history is preserved. Choose when to stop this slot:
                </p>

                <div className="mt-3 space-y-2">
                  {(
                    [
                      {
                        value: 'next_day' as const,
                        label: 'Stop starting tomorrow',
                        desc: "Keeps today's class intact and ends the slot after today.",
                      },
                      {
                        value: 'today' as const,
                        label: 'Remove starting today',
                        desc: 'Ends the slot immediately (including today).',
                      },
                    ]
                  ).map((opt) => (
                    <label
                      key={opt.value}
                      className={`flex items-start gap-2.5 p-2.5 rounded-lg border cursor-pointer transition-colors ${
                        deleteApplyMode === opt.value
                          ? 'border-[#4f46e5] bg-indigo-50/70 dark:border-[#6366f1] dark:bg-indigo-500/15'
                          : 'border-slate-200 dark:border-white/[0.08] bg-slate-50/60 dark:bg-[#0b0d12]/60'
                      }`}
                    >
                      <input
                        type="radio"
                        name="delete-slot-apply-mode"
                        value={opt.value}
                        checked={deleteApplyMode === opt.value}
                        disabled={busySlotId !== null}
                        onChange={() => setDeleteApplyMode(opt.value)}
                        className="mt-0.5 text-[#4f46e5]"
                      />
                      <div>
                        <div className="text-xs font-medium text-slate-900 dark:text-slate-100">
                          {opt.label}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {opt.desc}
                        </div>
                      </div>
                    </label>
                  ))}
                </div>
              </div>
            </div>

            <div className="flex justify-end gap-2 mt-5 pt-3 border-t border-slate-100 dark:border-white/[0.06]">
              <button
                ref={deleteSlotCancelRef}
                type="button"
                disabled={busySlotId !== null}
                onClick={() => setConfirmDeleteId(null)}
                className="btn-secondary text-xs"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busySlotId !== null}
                onClick={() => void handleDelete()}
                className="btn-danger text-xs"
              >
                {busySlotId !== null ? 'Working…' : 'Delete slot'}
              </button>
            </div>
          </div>
        </div>
      )}

      <ConfirmModal
        open={confirmCopyOpen}
        title="Copy timetable day?"
        message={`Copy all ${daySlots.length} slot${daySlots.length !== 1 ? 's' : ''} from ${DAY_LABELS[activeDay]} to ${DAY_LABELS[copyTarget]}?`}
        confirmLabel="Copy slots"
        variant="primary"
        loading={copying}
        onConfirm={() => void handleCopyDay()}
        onCancel={() => setConfirmCopyOpen(false)}
      />

      <ConfirmModal
        open={deleteOccTarget !== null}
        title="Delete dated class?"
        message={`Remove ${deleteOccTarget?.kind ?? ''} class for ${deleteOccTarget?.subject_name ?? ''} on ${deleteOccTarget?.date ?? ''}? Any displaced slot cancellation will remain as recorded.`}
        confirmLabel="Continue"
        variant="danger"
        loading={deletingOcc}
        onConfirm={async () => {
          if (!deleteOccTarget) return
          setDeletingOcc(true)
          try {
            const deletedId = deleteOccTarget.id
            const res = await window.api.occurrences.delete(deletedId)
            if (!res.ok && res.requiresConfirmation) {
              setDeleteOccPrompt({
                occ: deleteOccTarget,
                existingStatus: res.existingStatus,
                existingAutoMarked: res.existingAutoMarked,
              })
              setDeleteOccTarget(null)
              return
            }
            invalidateUndoForOccurrence(deletedId)
            setDeleteOccTarget(null)
            window.dispatchEvent(new CustomEvent('attendance-changed'))
            toast('Dated class deleted', 'success')
            await load()
          } catch {
            toast('Failed to delete dated class', 'error')
          } finally {
            setDeletingOcc(false)
          }
        }}
        onCancel={() => setDeleteOccTarget(null)}
      />

      {deleteOccPrompt && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/50 dark:bg-[#0b0d12]/75 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-occ-prompt-title"
          onClick={() => {
            if (!deletingOcc) setDeleteOccPrompt(null)
          }}
        >
          <div
            className="card w-full max-w-md p-5 shadow-xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <h3
              id="delete-occ-prompt-title"
              className="text-base font-semibold text-slate-900 dark:text-slate-100"
            >
              Dated class has attendance recorded
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              {deleteOccPrompt.occ.subject_name} on {deleteOccPrompt.occ.date} already has a{' '}
              <strong>{deleteOccPrompt.existingStatus}</strong> attendance record (
              {deleteOccPrompt.existingAutoMarked === 1 ? 'auto-marked' : 'manual'}). Choose how to
              delete it:
            </p>
            <div className="flex flex-col gap-2">
              <button
                type="button"
                disabled={deletingOcc}
                onClick={async () => {
                  setDeletingOcc(true)
                  try {
                    const deletedId = deleteOccPrompt.occ.id
                    await window.api.occurrences.delete(deletedId, 'preserve_snapshot')
                    invalidateUndoForOccurrence(deletedId)
                    setDeleteOccPrompt(null)
                    window.dispatchEvent(new CustomEvent('attendance-changed'))
                    toast('Class deleted; attendance snapshot preserved', 'info')
                    await load()
                  } finally {
                    setDeletingOcc(false)
                  }
                }}
                className="btn-secondary text-xs justify-center"
              >
                Remove class &amp; preserve historical snapshot
              </button>
              <button
                type="button"
                disabled={deletingOcc}
                onClick={async () => {
                  setDeletingOcc(true)
                  try {
                    const deletedId = deleteOccPrompt.occ.id
                    await window.api.occurrences.delete(
                      deletedId,
                      'delete_with_attendance'
                    )
                    invalidateUndoForOccurrence(deletedId)
                    setDeleteOccPrompt(null)
                    window.dispatchEvent(new CustomEvent('attendance-changed'))
                    toast('Class and its attendance record deleted', 'success')
                    await load()
                  } finally {
                    setDeletingOcc(false)
                  }
                }}
                className="btn-danger text-xs justify-center"
              >
                Delete class &amp; its attendance record
              </button>
              <button
                ref={deleteOccCancelRef}
                type="button"
                disabled={deletingOcc}
                onClick={() => setDeleteOccPrompt(null)}
                className="text-xs text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200 py-1.5"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      <AddOccurrenceModal
        open={addOccOpen}
        onClose={() => setAddOccOpen(false)}
        onCreated={() => void load()}
      />
    </div>
  )
}
