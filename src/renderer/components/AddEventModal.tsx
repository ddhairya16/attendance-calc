import React, { useEffect, useRef, useState } from 'react'
import { isValidDateStr, toLocalDateStr } from '../../shared/dateUtils'
import type { AcademicEvent, AcademicEventType, Subject } from '../../shared/types'
import { toast } from './Toast'
import { IconX } from './Icons'

interface AddEventModalProps {
  open: boolean
  defaultDate?: string
  defaultType?: AcademicEventType
  editEvent?: AcademicEvent | null
  onClose: () => void
  onSaved?: () => void
}

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/

export default function AddEventModal({
  open,
  defaultDate,
  defaultType = 'exam',
  editEvent = null,
  onClose,
  onSaved,
}: AddEventModalProps) {
  const [subjects, setSubjects] = useState<Subject[]>([])
  const [title, setTitle] = useState('')
  const [eventType, setEventType] = useState<AcademicEventType>(defaultType)
  const [subjectId, setSubjectId] = useState<string>('')
  const [date, setDate] = useState<string>(() => defaultDate ?? toLocalDateStr(new Date()))
  const [startTime, setStartTime] = useState('')
  const [endTime, setEndTime] = useState('')
  const [location, setLocation] = useState('')
  const [notes, setNotes] = useState('')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const titleInputRef = useRef<HTMLInputElement>(null)
  const prevFocusedRef = useRef<HTMLElement | null>(null)
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose
  const savingRef = useRef(saving)
  savingRef.current = saving

  useEffect(() => {
    if (!open) return
    prevFocusedRef.current = document.activeElement as HTMLElement | null

    if (editEvent) {
      setTitle(editEvent.title)
      setEventType(editEvent.event_type)
      setSubjectId(editEvent.subject_id ? String(editEvent.subject_id) : '')
      setDate(editEvent.date)
      setStartTime(editEvent.start_time ?? '')
      setEndTime(editEvent.end_time ?? '')
      setLocation(editEvent.location ?? '')
      setNotes(editEvent.notes ?? '')
    } else {
      setTitle('')
      setEventType(defaultType)
      setSubjectId('')
      setDate(defaultDate ?? toLocalDateStr(new Date()))
      setStartTime('')
      setEndTime('')
      setLocation('')
      setNotes('')
    }
    setError('')

    void window.api.subjects
      .getAll()
      .then(setSubjects)
      .catch(() => {})

    const rafId = requestAnimationFrame(() => titleInputRef.current?.focus())
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !savingRef.current) {
        e.preventDefault()
        onCloseRef.current()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => {
      cancelAnimationFrame(rafId)
      window.removeEventListener('keydown', onKeyDown)
      prevFocusedRef.current?.focus?.()
    }
  }, [open, editEvent, defaultDate, defaultType])

  if (!open) return null

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (saving) return

    const trimmedTitle = title.trim()
    if (!trimmedTitle) {
      setError('Title is required')
      return
    }
    if (!isValidDateStr(date)) {
      setError('Valid date is required')
      return
    }
    if (startTime && !TIME_RE.test(startTime)) {
      setError('Invalid start time')
      return
    }
    if (endTime && !TIME_RE.test(endTime)) {
      setError('Invalid end time')
      return
    }
    if (startTime && endTime && endTime <= startTime) {
      setError('End time must be after start time')
      return
    }

    setSaving(true)
    setError('')
    try {
      const payload = {
        title: trimmedTitle,
        event_type: eventType,
        subject_id: subjectId ? Number(subjectId) : null,
        date,
        start_time: startTime || null,
        end_time: endTime || null,
        location: location.trim() || null,
        notes: notes.trim() || null,
      }
      if (editEvent) {
        await window.api.events.update(editEvent.id, payload)
        toast('Event updated', 'success')
      } else {
        await window.api.events.create(payload)
        toast('Event added', 'success')
      }
      window.dispatchEvent(new CustomEvent('planner-changed'))
      onSaved?.()
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save event')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/50 dark:bg-[#0b0d12]/75 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="add-event-title"
      onClick={() => {
        if (!saving) onClose()
      }}
    >
      <div
        className="card w-full max-w-md p-5 shadow-xl max-h-[90vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3 mb-4">
          <h2 id="add-event-title" className="text-base font-semibold text-slate-900 dark:text-slate-100">
            {editEvent ? 'Edit Event' : 'Add Exam / Deadline / Event'}
          </h2>
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            aria-label="Close"
            className="p-1 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#1a1f2e]"
          >
            <IconX size={16} />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3.5">
          <div className="grid grid-cols-3 gap-2">
            {(
              [
                { value: 'exam', label: 'Exam' },
                { value: 'deadline', label: 'Deadline' },
                { value: 'personal', label: 'Event' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => setEventType(opt.value)}
                className={`py-2 px-2.5 rounded-lg text-xs font-medium border transition-colors ${
                  eventType === opt.value
                    ? 'bg-[#4f46e5] dark:bg-[#6366f1] text-white border-transparent'
                    : 'bg-white dark:bg-[#0b0d12] text-slate-600 dark:text-slate-300 border-slate-200 dark:border-white/[0.1]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
              Title
            </label>
            <input
              ref={titleInputRef}
              type="text"
              value={title}
              onChange={(e) => {
                setTitle(e.target.value)
                if (error) setError('')
              }}
              placeholder="e.g. Midterm Exam or Lab Report Submission"
              className="w-full border border-slate-200 dark:border-white/[0.1] rounded-lg px-3 py-2 text-xs bg-white dark:bg-[#0b0d12] text-slate-900 dark:text-slate-100"
            />
          </div>

          <div className="grid grid-cols-2 gap-2.5">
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
                Subject (optional)
              </label>
              <select
                value={subjectId}
                onChange={(e) => setSubjectId(e.target.value)}
                className="w-full border border-slate-200 dark:border-white/[0.1] rounded-lg px-2.5 py-2 text-xs bg-white dark:bg-[#0b0d12] text-slate-900 dark:text-slate-100"
              >
                <option value="">General / None</option>
                {subjects.map((s) => (
                  <option key={s.id} value={String(s.id)}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                Start time (optional)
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
                End time (optional)
              </label>
              <input
                type="time"
                value={endTime}
                onChange={(e) => setEndTime(e.target.value)}
                className="w-full border border-slate-200 dark:border-white/[0.1] rounded-lg px-2.5 py-2 text-xs bg-white dark:bg-[#0b0d12] text-slate-900 dark:text-slate-100 dark:[color-scheme:dark]"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
              Location / Room (optional)
            </label>
            <input
              type="text"
              value={location}
              onChange={(e) => setLocation(e.target.value)}
              placeholder="e.g. Hall B or Room 302"
              className="w-full border border-slate-200 dark:border-white/[0.1] rounded-lg px-3 py-2 text-xs bg-white dark:bg-[#0b0d12] text-slate-900 dark:text-slate-100"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
              Notes (optional)
            </label>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Syllabus scope, rubric, or reminders"
              className="w-full border border-slate-200 dark:border-white/[0.1] rounded-lg px-3 py-2 text-xs bg-white dark:bg-[#0b0d12] text-slate-900 dark:text-slate-100 resize-none"
            />
          </div>

          {error && <p className="text-xs font-medium text-red-600 dark:text-red-400">{error}</p>}

          <div className="flex justify-end gap-2 pt-1">
            <button type="button" disabled={saving} onClick={onClose} className="btn-secondary text-xs">
              Cancel
            </button>
            <button type="submit" disabled={saving} className="btn-primary text-xs">
              {saving ? 'Saving…' : editEvent ? 'Save Changes' : 'Add'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
