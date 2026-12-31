import React, { useEffect, useRef, useState } from 'react'
import { isValidDateStr } from '../../shared/dateUtils'
import type { DayOfWeek, GradingProfile, Semester, TrackingStartMode } from '../../shared/types'
import { clearUndoHistory } from '../utils/undoRedo'
import { toast } from './Toast'
import { IconLayers, IconX } from './Icons'

interface NewSemesterModalProps {
  open: boolean
  onClose: () => void
  onCreated?: (newSemesterId: number) => void
}

const ALL_DAYS: DayOfWeek[] = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

const PRESETS: { label: string; days: DayOfWeek[] }[] = [
  { label: 'Mon–Fri', days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'] },
  { label: 'Mon–Sat', days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] },
]

function sameDaySet(a: DayOfWeek[], b: DayOfWeek[]): boolean {
  if (a.length !== b.length) return false
  const sortedA = [...a].sort()
  const sortedB = [...b].sort()
  return sortedA.every((d, i) => d === sortedB[i])
}

export default function NewSemesterModal({ open, onClose, onCreated }: NewSemesterModalProps) {
  const [semesterName, setSemesterName] = useState('')
  const [startDate, setStartDate] = useState('')
  const [endDate, setEndDate] = useState('')
  const [requirementInput, setRequirementInput] = useState('75')
  const [workingDays, setWorkingDays] = useState<DayOfWeek[]>(['Mon', 'Tue', 'Wed', 'Thu', 'Fri'])
  const [copyFromSemesterId, setCopyFromSemesterId] = useState<string>('')
  const [existingSemesters, setExistingSemesters] = useState<Semester[]>([])
  const [gradingProfiles, setGradingProfiles] = useState<GradingProfile[]>([])
  const [gradingProfileId, setGradingProfileId] = useState<string>('')
  const [trackingStartMode, setTrackingStartMode] = useState<TrackingStartMode>('from_today')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const nameInputRef = useRef<HTMLInputElement>(null)
  const previousFocusRef = useRef<HTMLElement | null>(null)
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose
  const savingRef = useRef(saving)
  savingRef.current = saving

  useEffect(() => {
    if (!open) return

    previousFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null
    setSemesterName('')
    setStartDate('')
    setEndDate('')
    setRequirementInput('75')
    setWorkingDays(['Mon', 'Tue', 'Wed', 'Thu', 'Fri'])
    setCopyFromSemesterId('')
    setTrackingStartMode('from_today')
    setError('')
    setSaving(false)
    savingRef.current = false

    let cancelled = false
    Promise.all([window.api.semester.getAll(), window.api.grading.getProfiles()])
      .then(([sems, profs]) => {
        if (cancelled) return
        setExistingSemesters(sems)
        setGradingProfiles(profs)
        const def = profs.find((p) => p.is_default === 1) ?? profs[0]
        setGradingProfileId(def ? String(def.id) : '')
      })
      .catch(() => {
        if (!cancelled) {
          setExistingSemesters([])
          setGradingProfiles([])
        }
      })

    const rafId = requestAnimationFrame(() => {
      nameInputRef.current?.focus()
    })

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !savingRef.current) {
        e.preventDefault()
        onCloseRef.current()
      }
    }
    window.addEventListener('keydown', handleKeyDown)

    return () => {
      cancelled = true
      cancelAnimationFrame(rafId)
      window.removeEventListener('keydown', handleKeyDown)
      if (previousFocusRef.current?.isConnected) {
        previousFocusRef.current.focus()
      }
      previousFocusRef.current = null
    }
  }, [open])

  if (!open) return null

  const toggleDay = (day: DayOfWeek) => {
    setWorkingDays((prev) =>
      prev.includes(day) ? prev.filter((d) => d !== day) : [...prev, day]
    )
    if (error) setError('')
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (saving) return

    const trimmedName = semesterName.trim()
    if (!trimmedName) {
      setError('Semester name is required')
      return
    }
    if (!startDate || !endDate) {
      setError('Both start date and end date are required')
      return
    }
    if (!isValidDateStr(startDate) || !isValidDateStr(endDate)) {
      setError('Enter valid calendar dates')
      return
    }
    if (endDate <= startDate) {
      setError('End date must be after start date')
      return
    }

    const parsedReq = Number(requirementInput)
    if (
      !requirementInput.trim() ||
      !Number.isFinite(parsedReq) ||
      parsedReq < 0 ||
      parsedReq > 100
    ) {
      setError('Requirement must be between 0 and 100')
      return
    }
    if (workingDays.length === 0) {
      setError('Select at least one working day')
      return
    }

    setSaving(true)
    setError('')
    try {
      const copyId = copyFromSemesterId ? Number(copyFromSemesterId) : null
      const profId = gradingProfileId ? Number(gradingProfileId) : null
      const res = await window.api.semester.create({
        semesterName: trimmedName,
        startDate,
        endDate,
        requirement: Math.min(100, Math.max(0, Math.round(parsedReq * 100) / 100)),
        workingDays,
        copyFromSemesterId: copyId && Number.isFinite(copyId) ? copyId : null,
        gradingProfileId: profId && Number.isFinite(profId) ? profId : null,
        trackingStartMode,
        deferHistoricalBackfill: trackingStartMode === 'from_start',
      })

      clearUndoHistory()
      await window.api.attendance.sync().catch(() => {})
      window.dispatchEvent(new CustomEvent('attendance-changed'))
      window.dispatchEvent(new CustomEvent('chapters-changed'))
      toast(`Created and switched to "${trimmedName}"`, 'success')
      onCreated?.(res.id)
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create semester')
      setSaving(false)
    }
  }

  const numericReq = Number(requirementInput)

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/50 dark:bg-[#0b0d12]/75 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="new-semester-modal-title"
      onClick={() => {
        if (!saving) onClose()
      }}
    >
      <div
        className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-xl bg-white dark:bg-[#13161f] border border-slate-200/80 dark:border-white/[0.08] shadow-2xl shadow-slate-900/10 dark:shadow-black/50"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-slate-100 dark:border-white/[0.06]">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-indigo-50 text-indigo-600 ring-1 ring-inset ring-indigo-200/70 dark:bg-indigo-500/15 dark:text-indigo-400 dark:ring-indigo-500/20 flex items-center justify-center flex-shrink-0">
              <IconLayers size={18} />
            </div>
            <div>
              <h2
                id="new-semester-modal-title"
                className="text-sm font-semibold text-slate-900 dark:text-slate-100 tracking-tight"
              >
                Create New Semester
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Previous semesters stay saved — you can switch back anytime.
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            aria-label="Close modal"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#1a1f2e] transition-colors"
          >
            <IconX size={16} />
          </button>
        </div>

        {/* Form */}
        <form onSubmit={(e) => void handleSubmit(e)} className="p-5 space-y-4">
          <div>
            <label
              htmlFor="new-sem-name"
              className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5"
            >
              Semester name
            </label>
            <input
              id="new-sem-name"
              ref={nameInputRef}
              type="text"
              placeholder="e.g. Semester 6 (Spring 2026)"
              value={semesterName}
              onChange={(e) => {
                setSemesterName(e.target.value)
                if (error) setError('')
              }}
              className="w-full border border-slate-200 dark:border-white/[0.1] rounded-lg px-3 py-2 text-sm
                         bg-white dark:bg-[#0b0d12] text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label
                htmlFor="new-sem-start"
                className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5"
              >
                Start date
              </label>
              <input
                id="new-sem-start"
                type="date"
                value={startDate}
                onChange={(e) => {
                  setStartDate(e.target.value)
                  if (error) setError('')
                }}
                className="w-full border border-slate-200 dark:border-white/[0.1] rounded-lg px-3 py-2 text-sm
                           bg-white dark:bg-[#0b0d12] text-slate-900 dark:text-slate-100 dark:[color-scheme:dark]"
              />
            </div>
            <div>
              <label
                htmlFor="new-sem-end"
                className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5"
              >
                End date
              </label>
              <input
                id="new-sem-end"
                type="date"
                value={endDate}
                onChange={(e) => {
                  setEndDate(e.target.value)
                  if (error) setError('')
                }}
                className="w-full border border-slate-200 dark:border-white/[0.1] rounded-lg px-3 py-2 text-sm
                           bg-white dark:bg-[#0b0d12] text-slate-900 dark:text-slate-100 dark:[color-scheme:dark]"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="new-sem-req"
              className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5"
            >
              Minimum attendance requirement
            </label>
            <div className="flex items-center gap-2.5">
              <input
                id="new-sem-req"
                type="number"
                min={0}
                max={100}
                step="any"
                value={requirementInput}
                onChange={(e) => {
                  setRequirementInput(e.target.value)
                  if (error) setError('')
                }}
                className="w-24 border border-slate-200 dark:border-white/[0.1] rounded-lg px-3 py-2 text-sm
                           text-center bg-white dark:bg-[#0b0d12] text-slate-900 dark:text-slate-100 tabular-nums"
              />
              <span className="text-sm text-slate-500 dark:text-slate-400">%</span>
              <div className="flex gap-1.5 ml-auto">
                {[75, 80, 85].map((r) => (
                  <button
                    type="button"
                    key={r}
                    aria-pressed={numericReq === r}
                    onClick={() => {
                      setRequirementInput(String(r))
                      if (error) setError('')
                    }}
                    className={`px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                      numericReq === r
                        ? 'bg-[#4f46e5] dark:bg-[#6366f1] text-white'
                        : 'bg-slate-100 dark:bg-[#1a1f2e] text-slate-600 dark:text-slate-300 hover:bg-slate-200/80 dark:hover:bg-[#22283a]'
                    }`}
                  >
                    {r}%
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between mb-2">
              <label
                id="new-sem-working-days-label"
                className="block text-xs font-medium text-slate-600 dark:text-slate-300"
              >
                Working days
              </label>
              <div className="flex gap-1.5">
                {PRESETS.map((p) => (
                  <button
                    type="button"
                    key={p.label}
                    aria-pressed={sameDaySet(workingDays, p.days)}
                    onClick={() => {
                      setWorkingDays(p.days)
                      if (error) setError('')
                    }}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors ${
                      sameDaySet(workingDays, p.days)
                        ? 'bg-[#4f46e5] dark:bg-[#6366f1] text-white'
                        : 'bg-slate-100 dark:bg-[#1a1f2e] text-slate-600 dark:text-slate-300 hover:bg-slate-200/80 dark:hover:bg-[#22283a]'
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>
            <div
              className="grid grid-cols-7 gap-1.5"
              role="group"
              aria-labelledby="new-sem-working-days-label"
            >
              {ALL_DAYS.map((day) => {
                const active = workingDays.includes(day)
                return (
                  <button
                    type="button"
                    key={day}
                    aria-pressed={active}
                    onClick={() => toggleDay(day)}
                    className={`py-2 rounded-lg text-xs font-medium transition-colors border ${
                      active
                        ? 'bg-[#4f46e5] dark:bg-[#6366f1] border-transparent text-white'
                        : 'bg-slate-50 dark:bg-[#0b0d12] border-slate-200 dark:border-white/[0.08] text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-[#1a1f2e]'
                    }`}
                  >
                    {day}
                  </button>
                )
              })}
            </div>
          </div>

          {gradingProfiles.length > 0 && (
            <div>
              <label
                htmlFor="new-sem-grading"
                className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5"
              >
                Grading system profile
              </label>
              <select
                id="new-sem-grading"
                value={gradingProfileId}
                onChange={(e) => setGradingProfileId(e.target.value)}
                className="w-full border border-slate-200 dark:border-white/[0.1] rounded-lg px-3 py-2 text-sm
                           bg-white dark:bg-[#0b0d12] text-slate-900 dark:text-slate-100"
              >
                {gradingProfiles.map((p) => (
                  <option key={p.id} value={String(p.id)}>
                    {p.name}
                    {p.is_default === 1 ? ' (Default)' : ''}
                  </option>
                ))}
              </select>
            </div>
          )}

          {existingSemesters.length > 0 && (
            <div>
              <label
                htmlFor="new-sem-copy"
                className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5"
              >
                Copy subjects &amp; timetable from
              </label>
              <select
                id="new-sem-copy"
                value={copyFromSemesterId}
                onChange={(e) => setCopyFromSemesterId(e.target.value)}
                className="w-full border border-slate-200 dark:border-white/[0.1] rounded-lg px-3 py-2 text-sm
                           bg-white dark:bg-[#0b0d12] text-slate-900 dark:text-slate-100"
              >
                <option value="">Start fresh (empty)</option>
                {existingSemesters.map((s) => (
                  <option key={s.id} value={String(s.id)}>
                    {s.name} ({s.start_date} → {s.end_date})
                  </option>
                ))}
              </select>
            </div>
          )}

          <div>
            <span className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
              Attendance tracking start
            </span>
            <div className="space-y-2">
              {(
                [
                  {
                    value: 'from_today' as const,
                    title: 'Start tracking from today',
                    desc: 'Only mark attendance from today onward. Past dates stay unmarked.',
                  },
                  {
                    value: 'from_start' as const,
                    title: 'Backfill from semester start (paused until timetable & holidays are ready)',
                    desc: 'Keeps auto-backfill paused until you add your timetable and holidays.',
                  },
                ]
              ).map((opt) => (
                <label
                  key={opt.value}
                  className={`flex items-start gap-2.5 p-2.5 rounded-lg border cursor-pointer transition-colors ${
                    trackingStartMode === opt.value
                      ? 'border-[#4f46e5] bg-indigo-50/70 dark:border-[#6366f1] dark:bg-indigo-500/15'
                      : 'border-slate-200 dark:border-white/[0.08] bg-slate-50/60 dark:bg-[#0b0d12]/60 hover:bg-slate-100/70 dark:hover:bg-[#1a1f2e]'
                  }`}
                >
                  <input
                    type="radio"
                    name="new-sem-tracking-mode"
                    value={opt.value}
                    checked={trackingStartMode === opt.value}
                    onChange={() => setTrackingStartMode(opt.value)}
                    className="mt-0.5 text-[#4f46e5]"
                  />
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-slate-900 dark:text-slate-100">
                      {opt.title}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                      {opt.desc}
                    </div>
                  </div>
                </label>
              ))}
            </div>
          </div>

          {error && (
            <p className="text-xs font-medium text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-500/10 border border-red-200/80 dark:border-red-500/20 px-3 py-2 rounded-lg">
              {error}
            </p>
          )}

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-100 dark:border-white/[0.06]">
            <button
              type="button"
              disabled={saving}
              onClick={onClose}
              className="btn-secondary text-xs"
            >
              Cancel
            </button>
            <button type="submit" disabled={saving} className="btn-primary text-xs">
              {saving ? 'Creating…' : 'Create & Switch'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
