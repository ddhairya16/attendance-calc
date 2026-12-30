import React, { useEffect, useState, useCallback, useMemo } from 'react'
import type { TimetableSlot, Subject, DayOfWeek, ComponentType } from '../../shared/types'
import ConfirmModal from '../components/ConfirmModal'
import { toast } from '../components/Toast'
import {
  IconPlus,
  IconPencil,
  IconCopy,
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

export default function TimetablePage() {
  const [slots, setSlots] = useState<TimetableSlot[]>([])
  const [subjects, setSubjects] = useState<Subject[]>([])
  const [loading, setLoading] = useState(true)
  const [viewMode, setViewMode] = useState<'day' | 'week'>('day')
  const [activeDay, setActiveDay] = useState<DayOfWeek>('Mon')
  const [showForm, setShowForm] = useState(false)
  const [form, setForm] = useState<SlotForm>(EMPTY_FORM('Mon'))
  const [editId, setEditId] = useState<number | null>(null)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [busySlotId, setBusySlotId] = useState<number | null>(null)
  const [copyTarget, setCopyTarget] = useState<DayOfWeek>('Tue')
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null)
  const [confirmCopyOpen, setConfirmCopyOpen] = useState(false)
  const [copying, setCopying] = useState(false)

  const load = useCallback(async () => {
    try {
      const [sl, subs] = await Promise.all([
        window.api.timetable.getAll(),
        window.api.subjects.getAll(),
      ])
      setSlots(sl)
      setSubjects(subs)
    } catch {
      toast('Failed to load timetable', 'error')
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
        await window.api.timetable.update(editId, form)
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
      setError(e instanceof Error ? e.message : 'Save failed')
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = async () => {
    if (confirmDeleteId === null) return
    setBusySlotId(confirmDeleteId)
    try {
      await window.api.timetable.delete(confirmDeleteId)
      if (editId === confirmDeleteId) {
        setShowForm(false)
        setEditId(null)
      }
      toast('Slot deleted', 'success')
      setConfirmDeleteId(null)
      await load()
      window.dispatchEvent(new CustomEvent('attendance-changed'))
    } catch {
      toast('Failed to delete slot', 'error')
    } finally {
      setBusySlotId(null)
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

  return (
    <div className={`p-6 mx-auto ${viewMode === 'week' ? 'max-w-6xl' : 'max-w-3xl'}`}>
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
                          <div className="flex items-center justify-between mt-1">
                            <span className="text-[10px] text-slate-500 dark:text-slate-400">
                              {slot.type}
                            </span>
                            {isOverlap && (
                              <span className="text-[10px] font-medium text-amber-600 dark:text-amber-400">
                                Overlap
                              </span>
                            )}
                          </div>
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
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                          {slot.subject_name}
                        </span>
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
                        onClick={() => setConfirmDeleteId(slot.id)}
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

      <ConfirmModal
        open={confirmDeleteId !== null}
        title="Delete timetable slot?"
        message="Delete this scheduled slot? Existing attendance records linked to this slot will also be removed."
        confirmLabel="Delete slot"
        variant="danger"
        loading={busySlotId !== null}
        onConfirm={() => void handleDelete()}
        onCancel={() => setConfirmDeleteId(null)}
      />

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
    </div>
  )
}
