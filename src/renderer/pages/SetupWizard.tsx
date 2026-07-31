import React, { useState } from 'react'
import type { DayOfWeek } from '../../shared/types'

interface SetupWizardProps {
  onComplete: () => void
}

const ALL_DAYS: DayOfWeek[] = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const DAY_LABELS: Record<DayOfWeek, string> = {
  Mon: 'Monday',
  Tue: 'Tuesday',
  Wed: 'Wednesday',
  Thu: 'Thursday',
  Fri: 'Friday',
  Sat: 'Saturday',
  Sun: 'Sunday',
}

const PRESETS: { label: string; days: DayOfWeek[] }[] = [
  { label: 'Mon–Fri', days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'] },
  { label: 'Mon–Sat', days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] },
]

export default function SetupWizard({ onComplete }: SetupWizardProps) {
  const [step, setStep] = useState(1)
  const [semesterName, setSemesterName] = useState('')
  const [startDate, setStartDate] = useState('')
  const [endDate, setEndDate] = useState('')
  const [requirement, setRequirement] = useState(75)
  const [workingDays, setWorkingDays] = useState<DayOfWeek[]>(['Mon', 'Tue', 'Wed', 'Thu', 'Fri'])
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const toggleDay = (day: DayOfWeek) => {
    setWorkingDays((prev) =>
      prev.includes(day) ? prev.filter((d) => d !== day) : [...prev, day]
    )
  }

  const handleFinish = async () => {
    if (!semesterName.trim()) { setError('Semester name is required'); return }
    if (!startDate) { setError('Start date is required'); return }
    if (!endDate) { setError('End date is required'); return }
    if (endDate <= startDate) { setError('End date must be after start date'); return }
    if (workingDays.length === 0) { setError('Select at least one working day'); return }
    if (requirement < 1 || requirement > 100) { setError('Requirement must be between 1 and 100'); return }

    setSaving(true)
    setError('')
    try {
      await window.api.semester.setup({
        semesterName: semesterName.trim(),
        startDate,
        endDate,
        requirement,
        workingDays,
      })
      onComplete()
    } catch (e) {
      setError('Failed to save. Please try again.')
      setSaving(false)
    }
  }

  return (
    <div className="min-h-screen bg-white flex items-center justify-center p-6">
      <div className="w-full max-w-md">
        {/* Header */}
        <div className="mb-8">
          <div className="text-xs font-medium text-[#9b9b9b] uppercase tracking-widest mb-2">
            Step {step} of 2
          </div>
          <h1 className="text-2xl font-semibold text-[#1a1a1a]">
            {step === 1 ? 'Set up your semester' : 'Attendance settings'}
          </h1>
          <p className="text-[#6b6b6b] text-sm mt-1">
            {step === 1
              ? 'This takes 30 seconds. You can change everything later.'
              : 'Configure working days and minimum attendance.'}
          </p>
        </div>

        {/* Progress bar */}
        <div className="h-1 bg-[#e9e9e7] rounded-full mb-8">
          <div
            className="h-1 bg-[#2563eb] rounded-full transition-all duration-300"
            style={{ width: step === 1 ? '50%' : '100%' }}
          />
        </div>

        {step === 1 && (
          <div className="space-y-5">
            <div>
              <label className="block text-sm font-medium text-[#1a1a1a] mb-1.5">
                Semester name
              </label>
              <input
                type="text"
                placeholder="e.g. Semester 5, 2024-25"
                value={semesterName}
                onChange={(e) => setSemesterName(e.target.value)}
                className="w-full border border-[#e9e9e7] rounded-lg px-3 py-2.5 text-sm
                           focus:border-[#2563eb] outline-none transition-colors"
                autoFocus
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-sm font-medium text-[#1a1a1a] mb-1.5">
                  Start date
                </label>
                <input
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className="w-full border border-[#e9e9e7] rounded-lg px-3 py-2.5 text-sm
                             focus:border-[#2563eb] outline-none transition-colors"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-[#1a1a1a] mb-1.5">
                  End date
                </label>
                <input
                  type="date"
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  className="w-full border border-[#e9e9e7] rounded-lg px-3 py-2.5 text-sm
                             focus:border-[#2563eb] outline-none transition-colors"
                />
              </div>
            </div>

            <button
              className="w-full py-2.5 bg-[#2563eb] text-white rounded-lg text-sm font-medium
                         hover:bg-[#1d4ed8] transition-colors disabled:opacity-50"
              disabled={!semesterName.trim() || !startDate || !endDate}
              onClick={() => {
                if (endDate <= startDate) {
                  setError('End date must be after start date')
                  return
                }
                setError('')
                setStep(2)
              }}
            >
              Continue →
            </button>
          </div>
        )}

        {step === 2 && (
          <div className="space-y-5">
            <div>
              <label className="block text-sm font-medium text-[#1a1a1a] mb-1.5">
                Minimum attendance requirement
              </label>
              <div className="flex items-center gap-3">
                <input
                  type="number"
                  min={1}
                  max={100}
                  value={requirement}
                  onChange={(e) => setRequirement(Number(e.target.value))}
                  className="w-24 border border-[#e9e9e7] rounded-lg px-3 py-2.5 text-sm
                             focus:border-[#2563eb] outline-none transition-colors text-center"
                />
                <span className="text-sm text-[#6b6b6b]">%</span>
                <div className="flex gap-1.5 ml-2">
                  {[75, 80, 85].map((r) => (
                    <button
                      key={r}
                      onClick={() => setRequirement(r)}
                      className={`px-2.5 py-1 rounded text-xs font-medium transition-colors ` +
                        (requirement === r
                          ? 'bg-[#2563eb] text-white'
                          : 'bg-[#f7f7f5] text-[#6b6b6b] hover:bg-[#efefed]')}
                    >
                      {r}%
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div>
              <label className="block text-sm font-medium text-[#1a1a1a] mb-2">
                Working days
              </label>
              {/* Presets */}
              <div className="flex gap-2 mb-3">
                {PRESETS.map((p) => (
                  <button
                    key={p.label}
                    onClick={() => setWorkingDays(p.days)}
                    className={`px-3 py-1.5 rounded text-xs font-medium transition-colors ` +
                      (JSON.stringify(workingDays) === JSON.stringify(p.days)
                        ? 'bg-[#2563eb] text-white'
                        : 'bg-[#f7f7f5] text-[#6b6b6b] hover:bg-[#efefed]')}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
              {/* Day toggles */}
              <div className="flex gap-1.5">
                {ALL_DAYS.map((day) => (
                  <button
                    key={day}
                    onClick={() => toggleDay(day)}
                    className={`flex-1 py-2 rounded text-xs font-medium transition-colors ` +
                      (workingDays.includes(day)
                        ? 'bg-[#2563eb] text-white'
                        : 'bg-[#f7f7f5] text-[#6b6b6b] hover:bg-[#efefed] border border-[#e9e9e7]')}
                  >
                    {day}
                  </button>
                ))}
              </div>
            </div>

            {error && (
              <p className="text-sm text-[#dc2626] bg-[#fee2e2] px-3 py-2 rounded">{error}</p>
            )}

            <div className="flex gap-3">
              <button
                onClick={() => setStep(1)}
                className="flex-1 py-2.5 border border-[#e9e9e7] text-[#6b6b6b] rounded-lg text-sm
                           font-medium hover:bg-[#f7f7f5] transition-colors"
              >
                ← Back
              </button>
              <button
                onClick={handleFinish}
                disabled={saving || workingDays.length === 0}
                className="flex-1 py-2.5 bg-[#2563eb] text-white rounded-lg text-sm font-medium
                           hover:bg-[#1d4ed8] transition-colors disabled:opacity-50"
              >
                {saving ? 'Setting up…' : 'Get started →'}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
