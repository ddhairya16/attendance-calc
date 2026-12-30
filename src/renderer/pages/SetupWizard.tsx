import React, { useState } from 'react'
import type { DayOfWeek } from '../../shared/types'
import { IconArrowLeft, IconCalendarCheck, IconCheck } from '../components/Icons'
import { toast } from '../components/Toast'

interface SetupWizardProps {
  onComplete: () => void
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

export default function SetupWizard({ onComplete }: SetupWizardProps) {
  const [step, setStep] = useState(1)
  const [semesterName, setSemesterName] = useState('')
  const [startDate, setStartDate] = useState('')
  const [endDate, setEndDate] = useState('')
  const [requirementInput, setRequirementInput] = useState('75')
  const [workingDays, setWorkingDays] = useState<DayOfWeek[]>(['Mon', 'Tue', 'Wed', 'Thu', 'Fri'])
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const toggleDay = (day: DayOfWeek) => {
    setWorkingDays((prev) =>
      prev.includes(day) ? prev.filter((d) => d !== day) : [...prev, day]
    )
  }

  const handleStep1Continue = () => {
    if (!semesterName.trim()) {
      setError('Semester name is required')
      return
    }
    if (!startDate || !endDate) {
      setError('Both start date and end date are required')
      return
    }
    if (endDate <= startDate) {
      setError('End date must be after start date')
      return
    }
    setError('')
    setStep(2)
  }

  const handleFinish = async () => {
    if (!semesterName.trim()) {
      setError('Semester name is required')
      return
    }
    if (!startDate || !endDate || endDate <= startDate) {
      setError('End date must be after start date')
      return
    }
    if (workingDays.length === 0) {
      setError('Select at least one working day')
      return
    }

    const parsedReq = Number(requirementInput)
    if (!requirementInput.trim() || !Number.isFinite(parsedReq) || parsedReq < 1 || parsedReq > 100) {
      setError('Requirement must be between 1 and 100')
      return
    }

    setSaving(true)
    setError('')
    try {
      await window.api.semester.setup({
        semesterName: semesterName.trim(),
        startDate,
        endDate,
        requirement: Math.min(100, Math.max(1, Math.round(parsedReq * 100) / 100)),
        workingDays,
      })
      toast('Semester setup complete!', 'success')
      onComplete()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to save. Please try again.')
      setSaving(false)
    }
  }

  const numericReq = Number(requirementInput)

  return (
    <div className="min-h-screen bg-[#f8fafc] dark:bg-[#0b0d12] text-slate-900 dark:text-slate-100 flex items-center justify-center p-6">
      <div className="w-full max-w-md card p-6 sm:p-7">
        {/* Step indicators */}
        <div className="flex items-center justify-between mb-6">
          <div className="flex items-center gap-2">
            <div className="w-7 h-7 rounded-lg bg-[#4f46e5] dark:bg-[#6366f1] text-white flex items-center justify-center shadow-sm shadow-indigo-500/20">
              <IconCalendarCheck size={15} />
            </div>
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Step {step} of 2
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            {[1, 2].map((s) => (
              <span
                key={s}
                className={`h-1.5 rounded-full transition-all duration-300 ${
                  s === step
                    ? 'w-6 bg-[#4f46e5] dark:bg-[#6366f1]'
                    : s < step
                    ? 'w-3 bg-emerald-500'
                    : 'w-3 bg-slate-200 dark:bg-[#1a1f2e]'
                }`}
              />
            ))}
          </div>
        </div>

        {/* Header */}
        <div className="mb-6">
          <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            {step === 1 ? 'Set up your semester' : 'Attendance settings'}
          </h1>
          <p className="text-slate-500 dark:text-slate-400 text-sm mt-1">
            {step === 1
              ? 'Takes 30 seconds. You can adjust everything later in Settings.'
              : 'Configure working days and minimum attendance threshold.'}
          </p>
        </div>

        {step === 1 && (
          <div className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                Semester name
              </label>
              <input
                type="text"
                placeholder="e.g. Semester 5, 2024-25"
                value={semesterName}
                onChange={(e) => {
                  setSemesterName(e.target.value)
                  if (error) setError('')
                }}
                onKeyDown={(e) => e.key === 'Enter' && handleStep1Continue()}
                className="w-full border border-slate-200 dark:border-white/[0.1] rounded-lg px-3 py-2.5 text-sm
                           transition-colors bg-white dark:bg-[#0b0d12]
                           text-slate-900 dark:text-slate-100"
                autoFocus
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                  Start date
                </label>
                <input
                  type="date"
                  value={startDate}
                  onChange={(e) => {
                    setStartDate(e.target.value)
                    if (error) setError('')
                  }}
                  className="w-full border border-slate-200 dark:border-white/[0.1] rounded-lg px-3 py-2.5 text-sm
                             transition-colors bg-white dark:bg-[#0b0d12]
                             text-slate-900 dark:text-slate-100 dark:[color-scheme:dark]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                  End date
                </label>
                <input
                  type="date"
                  value={endDate}
                  onChange={(e) => {
                    setEndDate(e.target.value)
                    if (error) setError('')
                  }}
                  className="w-full border border-slate-200 dark:border-white/[0.1] rounded-lg px-3 py-2.5 text-sm
                             transition-colors bg-white dark:bg-[#0b0d12]
                             text-slate-900 dark:text-slate-100 dark:[color-scheme:dark]"
                />
              </div>
            </div>

            {error && (
              <p className="text-xs font-medium text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/20 px-3 py-2 rounded-lg">
                {error}
              </p>
            )}

            <button
              type="button"
              className="w-full btn-primary py-2.5"
              onClick={handleStep1Continue}
            >
              Continue →
            </button>
          </div>
        )}

        {step === 2 && (
          <div className="space-y-5">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                Minimum attendance requirement
              </label>
              <div className="flex items-center gap-2.5">
                <input
                  type="number"
                  min={1}
                  max={100}
                  value={requirementInput}
                  onChange={(e) => {
                    setRequirementInput(e.target.value)
                    if (error) setError('')
                  }}
                  className="w-24 border border-slate-200 dark:border-white/[0.1] rounded-lg px-3 py-2 text-sm
                             transition-colors text-center bg-white dark:bg-[#0b0d12]
                             text-slate-900 dark:text-slate-100 tabular-nums"
                />
                <span className="text-sm text-slate-500 dark:text-slate-400">%</span>
                <div className="flex gap-1.5 ml-auto">
                  {[75, 80, 85].map((r) => (
                    <button
                      type="button"
                      key={r}
                      onClick={() => {
                        setRequirementInput(String(r))
                        if (error) setError('')
                      }}
                      className={`px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors ` +
                        (numericReq === r
                          ? 'bg-[#4f46e5] dark:bg-[#6366f1] text-white'
                          : 'bg-slate-100 dark:bg-[#1a1f2e] text-slate-600 dark:text-slate-300 hover:bg-slate-200/80 dark:hover:bg-[#22283a]')}
                    >
                      {r}%
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-2">
                Working days
              </label>
              <div className="flex gap-2 mb-2.5">
                {PRESETS.map((p) => (
                  <button
                    type="button"
                    key={p.label}
                    onClick={() => {
                      setWorkingDays(p.days)
                      if (error) setError('')
                    }}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ` +
                      (sameDaySet(workingDays, p.days)
                        ? 'bg-[#4f46e5] dark:bg-[#6366f1] text-white'
                        : 'bg-slate-100 dark:bg-[#1a1f2e] text-slate-600 dark:text-slate-300 hover:bg-slate-200/80 dark:hover:bg-[#22283a]')}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
              <div className="grid grid-cols-7 gap-1.5">
                {ALL_DAYS.map((day) => (
                  <button
                    type="button"
                    key={day}
                    onClick={() => {
                      toggleDay(day)
                      if (error) setError('')
                    }}
                    className={`py-2 rounded-lg text-xs font-medium transition-colors ` +
                      (workingDays.includes(day)
                        ? 'bg-[#4f46e5] dark:bg-[#6366f1] text-white'
                        : 'bg-slate-100 dark:bg-[#1a1f2e] text-slate-600 dark:text-slate-300 hover:bg-slate-200/80 dark:hover:bg-[#22283a] border border-slate-200 dark:border-white/[0.08]')}
                  >
                    {day}
                  </button>
                ))}
              </div>
            </div>

            {error && (
              <p className="text-xs font-medium text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/20 px-3 py-2 rounded-lg">
                {error}
              </p>
            )}

            <div className="flex gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => {
                  setError('')
                  setStep(1)
                }}
                className="flex-1 btn-secondary py-2.5"
              >
                <IconArrowLeft size={14} />
                Back
              </button>
              <button
                type="button"
                onClick={handleFinish}
                disabled={saving || workingDays.length === 0}
                className="flex-1 btn-primary py-2.5"
              >
                <IconCheck size={14} />
                {saving ? 'Setting up…' : 'Get started'}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
