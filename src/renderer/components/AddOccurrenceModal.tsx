import React, { useEffect, useRef, useState } from 'react'
import { getLocalDayOfWeek, isValidDateStr, toLocalDateStr } from '../../shared/dateUtils'
import type {
  AttendanceStatus,
  ClassOccurrenceKind,
  ComponentType,
  Subject,
  TimetableSlot,
} from '../../shared/types'
import { toast } from './Toast'
import { IconAlertTriangle, IconX } from './Icons'

interface AddOccurrenceModalProps {
  open: boolean
  defaultDate?: string
  onClose: () => void
  onCreated?: () => void
}

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/

function firstEnabledComponent(subject: Subject | undefined): ComponentType {
  if (!subject) return 'Lecture'
  if (subject.has_lecture === 1) return 'Lecture'
  if (subject.has_practical === 1) return 'Practical'
  if (subject.has_tutorial === 1) return 'Tutorial'
  return 'Lecture'
}

function isPastClassEnd(dateStr: string, endTime: string): boolean {
  if (!isValidDateStr(dateStr) || !TIME_RE.test(endTime)) return false
  const todayStr = toLocalDateStr(new Date())
  if (dateStr < todayStr) return true
  if (dateStr > todayStr) return false
  const [h, m] = endTime.split(':').map(Number)
  const now = new Date()
  return h * 60 + m <= now.getHours() * 60 + now.getMinutes()
}

export default function AddOccurrenceModal({
  open,
  defaultDate,
  onClose,
  onCreated,
}: AddOccurrenceModalProps) {
  const [subjects, setSubjects] = useState<Subject[]>([])
  const [slots, setSlots] = useState<TimetableSlot[]>([])
  const [kind, setKind] = useState<ClassOccurrenceKind>('extra')
  const [subjectId, setSubjectId] = useState<number>(0)
  const [slotType, setSlotType] = useState<ComponentType>('Lecture')
  const [date, setDate] = useState<string>(() => defaultDate ?? toLocalDateStr(new Date()))
  const [startTime, setStartTime] = useState('10:00')
  const [endTime, setEndTime] = useState('11:00')
  const [replacesSlotId, setReplacesSlotId] = useState<number | ''>('')
  const [replacesDate, setReplacesDate] = useState<string>(() => defaultDate ?? toLocalDateStr(new Date()))
  const [cancelDisplacedSlot, setCancelDisplacedSlot] = useState(true)
  const [initialStatus, setInitialStatus] = useState<AttendanceStatus | ''>('present')
  const [notes, setNotes] = useState('')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [conflictPrompt, setConflictPrompt] = useState<{
    existingStatus: AttendanceStatus
    existingAutoMarked: number
  } | null>(null)
  const firstFocusRef = useRef<HTMLButtonElement>(null)
  const previousFocusRef = useRef<HTMLElement | null>(null)
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose
  const savingRef = useRef(saving)
  savingRef.current = saving

  useEffect(() => {
    if (!open) return
    previousFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null
    const initialDate = defaultDate ?? toLocalDateStr(new Date())
    setKind('extra')
    setDate(initialDate)
    setReplacesDate(initialDate)
    setReplacesSlotId('')
    setCancelDisplacedSlot(true)
    setStartTime('10:00')
    setEndTime('11:00')
    setInitialStatus('present')
    setNotes('')
    setError('')
    setConflictPrompt(null)

    void Promise.all([window.api.subjects.getAll(), window.api.timetable.getAll()])
      .then(([subs, sl]) => {
        setSubjects(subs)
        setSlots(sl)
        if (subs.length > 0) {
          setSubjectId(subs[0].id)
          setSlotType(firstEnabledComponent(subs[0]))
        }
      })
      .catch(() => {
        toast('Failed to load subjects and timetable', 'error')
      })

    const rafId = requestAnimationFrame(() => {
      firstFocusRef.current?.focus()
    })

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !savingRef.current) {
        e.preventDefault()
        onCloseRef.current()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => {
      cancelAnimationFrame(rafId)
      window.removeEventListener('keydown', handleKeyDown)
      if (previousFocusRef.current?.isConnected) {
        previousFocusRef.current.focus()
      }
      previousFocusRef.current = null
    }
  }, [open, defaultDate])

  if (!open) return null

  const selectedSubject = subjects.find((s) => s.id === subjectId)
  const isPast = isPastClassEnd(date, endTime)

  const matchingSlotsForReplaces = slots.filter((s) => {
    if (s.subject_id !== subjectId) return false
    if (isValidDateStr(replacesDate)) {
      return s.day === getLocalDayOfWeek(replacesDate)
    }
    return true
  })

  const handleSubjectChange = (nextId: number) => {
    setSubjectId(nextId)
    const sub = subjects.find((s) => s.id === nextId)
    setSlotType(firstEnabledComponent(sub))
    setReplacesSlotId('')
    if (error) setError('')
  }

  const submit = async (confirmReplaceExisting = false) => {
    if (saving) return
    if (!subjectId) {
      setError('Select a subject')
      return
    }
    if (!isValidDateStr(date)) {
      setError('Enter a valid class date')
      return
    }
    if (!TIME_RE.test(startTime) || !TIME_RE.test(endTime) || endTime <= startTime) {
      setError('End time must be after start time')
      return
    }
    if (kind === 'rescheduled' && replacesSlotId !== '' && !isValidDateStr(replacesDate)) {
      setError('Enter a valid displaced slot date')
      return
    }

    setSaving(true)
    setError('')
    try {
      const result = await window.api.occurrences.create({
        subject_id: subjectId,
        slot_type: slotType,
        date,
        start_time: startTime,
        end_time: endTime,
        kind,
        replaces_slot_id: kind === 'rescheduled' && replacesSlotId !== '' ? replacesSlotId : null,
        replaces_date: kind === 'rescheduled' && replacesSlotId !== '' ? replacesDate : null,
        cancelDisplacedSlot: kind === 'rescheduled' && replacesSlotId !== '' ? cancelDisplacedSlot : false,
        confirmReplaceExisting,
        initialStatus: isPast ? (initialStatus || null) : null,
        notes: notes.trim() || null,
      })

      if (!result.ok && result.requiresConfirmation) {
        setConflictPrompt({
          existingStatus: result.existingStatus,
          existingAutoMarked: result.existingAutoMarked,
        })
        setSaving(false)
        return
      }

      window.dispatchEvent(new CustomEvent('attendance-changed'))
      toast(
        kind === 'extra' ? 'Extra class added' : 'Rescheduled class added',
        'success'
      )
      onCreated?.()
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save class occurrence')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/50 dark:bg-[#0b0d12]/75 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="add-occ-title"
      onClick={() => {
        if (!saving) onClose()
      }}
    >
      <div
        className="card w-full max-w-md p-5 shadow-xl max-h-[90vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3 mb-4">
          <h2 id="add-occ-title" className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Add Extra / Rescheduled Class
          </h2>
          <button
            ref={firstFocusRef}
            type="button"
            disabled={saving}
            onClick={onClose}
            aria-label="Close"
            className="p-1 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#1a1f2e]"
          >
            <IconX size={16} />
          </button>
        </div>

        <div className="space-y-3.5">
          {/* Kind */}
          <div className="grid grid-cols-2 gap-2">
            {(['extra', 'rescheduled'] as const).map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => {
                  setKind(k)
                  setConflictPrompt(null)
                }}
                className={`py-2 px-3 rounded-lg text-xs font-medium border transition-colors ${
                  kind === k
                    ? 'bg-[#4f46e5] dark:bg-[#6366f1] text-white border-transparent'
                    : 'bg-white dark:bg-[#0b0d12] text-slate-600 dark:text-slate-300 border-slate-200 dark:border-white/[0.1]'
                }`}
              >
                {k === 'extra' ? 'Extra Class' : 'Rescheduled Class'}
              </button>
            ))}
          </div>

          {/* Subject & Component */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                Subject
              </label>
              <select
                value={subjectId}
                onChange={(e) => handleSubjectChange(Number(e.target.value))}
                className="w-full border border-slate-200 dark:border-white/[0.1] rounded-lg px-2.5 py-2 text-xs bg-white dark:bg-[#0b0d12] text-slate-900 dark:text-slate-100"
              >
                {subjects.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                Component
              </label>
              <select
                value={slotType}
                onChange={(e) => setSlotType(e.target.value as ComponentType)}
                className="w-full border border-slate-200 dark:border-white/[0.1] rounded-lg px-2.5 py-2 text-xs bg-white dark:bg-[#0b0d12] text-slate-900 dark:text-slate-100"
              >
                {(['Lecture', 'Practical', 'Tutorial'] as const)
                  .filter((t) => {
                    if (!selectedSubject) return true
                    if (t === 'Lecture') return selectedSubject.has_lecture === 1
                    if (t === 'Practical') return selectedSubject.has_practical === 1
                    return selectedSubject.has_tutorial === 1
                  })
                  .map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
              </select>
            </div>
          </div>

          {/* Date & Time */}
          <div className="grid grid-cols-3 gap-2.5">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                Date
              </label>
              <input
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="w-full border border-slate-200 dark:border-white/[0.1] rounded-lg px-2.5 py-2 text-xs bg-white dark:bg-[#0b0d12] text-slate-900 dark:text-slate-100 dark:[color-scheme:dark]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                Start
              </label>
              <input
                type="time"
                value={startTime}
                onChange={(e) => setStartTime(e.target.value)}
                className="w-full border border-slate-200 dark:border-white/[0.1] rounded-lg px-2.5 py-2 text-xs bg-white dark:bg-[#0b0d12] text-slate-900 dark:text-slate-100 dark:[color-scheme:dark]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                End
              </label>
              <input
                type="time"
                value={endTime}
                onChange={(e) => setEndTime(e.target.value)}
                className="w-full border border-slate-200 dark:border-white/[0.1] rounded-lg px-2.5 py-2 text-xs bg-white dark:bg-[#0b0d12] text-slate-900 dark:text-slate-100 dark:[color-scheme:dark]"
              />
            </div>
          </div>

          {/* Displaced slot options when rescheduled */}
          {kind === 'rescheduled' && (
            <div className="rounded-xl border border-slate-200/80 dark:border-white/[0.08] bg-slate-50/70 dark:bg-[#0b0d12]/60 p-3 space-y-2.5">
              <div className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Displaced regular slot (optional)
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                    Original date
                  </label>
                  <input
                    type="date"
                    value={replacesDate}
                    onChange={(e) => {
                      setReplacesDate(e.target.value)
                      setReplacesSlotId('')
                      setConflictPrompt(null)
                    }}
                    className="w-full border border-slate-200 dark:border-white/[0.1] rounded-lg px-2 py-1.5 text-xs bg-white dark:bg-[#0b0d12] text-slate-900 dark:text-slate-100 dark:[color-scheme:dark]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                    Original slot
                  </label>
                  <select
                    value={replacesSlotId}
                    onChange={(e) => {
                      setReplacesSlotId(e.target.value ? Number(e.target.value) : '')
                      setConflictPrompt(null)
                    }}
                    className="w-full border border-slate-200 dark:border-white/[0.1] rounded-lg px-2 py-1.5 text-xs bg-white dark:bg-[#0b0d12] text-slate-900 dark:text-slate-100"
                  >
                    <option value="">None / standalone</option>
                    {matchingSlotsForReplaces.map((sl) => (
                      <option key={sl.id} value={sl.id}>
                        {sl.type} ({sl.start_time}–{sl.end_time})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {replacesSlotId !== '' && (
                <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={cancelDisplacedSlot}
                    onChange={(e) => {
                      setCancelDisplacedSlot(e.target.checked)
                      setConflictPrompt(null)
                    }}
                    className="rounded border-slate-300 dark:border-white/20 text-[#4f46e5]"
                  />
                  Mark displaced slot on {replacesDate} as Cancelled
                </label>
              )}
            </div>
          )}

          {/* Initial status for past classes */}
          {isPast && (
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                Initial attendance status (class already ended)
              </label>
              <select
                value={initialStatus}
                onChange={(e) => setInitialStatus(e.target.value as AttendanceStatus | '')}
                className="w-full border border-slate-200 dark:border-white/[0.1] rounded-lg px-2.5 py-2 text-xs bg-white dark:bg-[#0b0d12] text-slate-900 dark:text-slate-100"
              >
                <option value="present">Present</option>
                <option value="absent">Absent</option>
                <option value="cancelled">Cancelled</option>
                <option value="">Leave unmarked</option>
              </select>
            </div>
          )}

          {/* Notes */}
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
              Notes (optional)
            </label>
            <input
              type="text"
              placeholder="e.g. Makeup lab or room change"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="w-full border border-slate-200 dark:border-white/[0.1] rounded-lg px-2.5 py-2 text-xs bg-white dark:bg-[#0b0d12] text-slate-900 dark:text-slate-100"
            />
          </div>

          {conflictPrompt && (
            <div className="rounded-xl border border-amber-300 dark:border-amber-500/40 bg-amber-50 dark:bg-amber-500/10 p-3 space-y-2 text-xs text-amber-900 dark:text-amber-200">
              <div className="flex items-start gap-2">
                <IconAlertTriangle size={15} className="flex-shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
                <div>
                  The displaced slot on <strong>{replacesDate}</strong> already has an attendance record (
                  <strong>{conflictPrompt.existingStatus}</strong>,{' '}
                  {conflictPrompt.existingAutoMarked === 1 ? 'auto-marked' : 'manual'}). Overwrite it to{' '}
                  <strong>Cancelled</strong>?
                </div>
              </div>
              <div className="flex gap-2 justify-end">
                <button
                  type="button"
                  onClick={() => setConflictPrompt(null)}
                  className="btn-secondary text-xs py-1 px-2.5"
                >
                  Back
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void submit(true)}
                  className="btn-primary text-xs py-1 px-2.5"
                >
                  Confirm &amp; Replace
                </button>
              </div>
            </div>
          )}

          {error && <p className="text-xs font-medium text-red-600 dark:text-red-400">{error}</p>}

          {!conflictPrompt && (
            <div className="flex justify-end gap-2 pt-1">
              <button type="button" onClick={onClose} className="btn-secondary text-xs">
                Cancel
              </button>
              <button
                type="button"
                disabled={saving || subjects.length === 0}
                onClick={() => void submit(false)}
                className="btn-primary text-xs"
              >
                {saving ? 'Saving…' : 'Save Class'}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
