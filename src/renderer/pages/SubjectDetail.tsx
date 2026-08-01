import React, { useEffect, useState, useCallback } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import type { SubjectStats, Subject } from '../../shared/types'

function WhatIfRow({ label, currentPresent, currentTotal, addMiss, requirement }: {
  label: string
  currentPresent: number
  currentTotal: number
  addMiss: number
  requirement: number
}) {
  const newTotal = currentTotal + addMiss
  const newPct = newTotal > 0 ? (currentPresent / newTotal) * 100 : 100
  const safe = newPct >= requirement

  return (
    <div className="flex items-center justify-between py-2.5 border-b border-[#f0f0ee] dark:border-[#2a2a2a] last:border-0">
      <span className="text-sm text-[#6b6b6b]">{label}</span>
      <div className="flex items-center gap-3">
        <span className={`text-sm font-medium tabular-nums ${safe ? 'text-[#16a34a]' : 'text-[#dc2626]'}`}>
          {newPct.toFixed(1)}%
        </span>
        <span className={`text-xs px-2 py-0.5 rounded-full font-medium ` +
          (safe ? 'bg-[#dcfce7] text-[#16a34a]' : 'bg-[#fee2e2] text-[#dc2626]')}>
          {safe ? 'Safe' : 'Risky'}
        </span>
      </div>
    </div>
  )
}

export default function SubjectDetail() {
  const { id } = useParams()
  const navigate = useNavigate()
  const [stats, setStats] = useState<SubjectStats | null>(null)
  const [requirement, setRequirement] = useState(75)
  const [loading, setLoading] = useState(true)

  const handleBack = () => {
    if (window.history.state && window.history.state.idx > 0) {
      navigate(-1)
    } else {
      navigate('/subjects')
    }
  }

  const load = useCallback(async () => {
    const [allStats, semester] = await Promise.all([
      window.api.attendance.getSubjectStats(),
      window.api.semester.getActive(),
    ])
    const found = allStats.find((s) => s.subject.id === Number(id))
    setStats(found ?? null)
    setRequirement(semester?.requirement ?? 75)
    setLoading(false)
  }, [id])

  useEffect(() => { load() }, [load])

  useEffect(() => {
    const onRefresh = () => load()
    window.addEventListener('attendance-changed', onRefresh)
    return () => window.removeEventListener('attendance-changed', onRefresh)
  }, [load])

  if (loading) return <div className="flex items-center justify-center h-full text-sm text-[#9b9b9b]">Loading…</div>

  if (!stats) {
    return (
      <div className="p-6 max-w-2xl mx-auto">
        <button onClick={handleBack} className="text-sm text-[#2563eb] hover:underline mb-4">← Back</button>
        <p className="text-sm text-[#9b9b9b]">Subject not found.</p>
      </div>
    )
  }

  const { subject, total, present, absent, cancelled, percentage, safeBunks, lecturesNeeded, status } = stats
  const statusColors = {
    green: { text: 'text-[#16a34a]', bg: 'bg-[#dcfce7]' },
    yellow: { text: 'text-[#ca8a04]', bg: 'bg-[#fef9c3]' },
    red: { text: 'text-[#dc2626]', bg: 'bg-[#fee2e2]' },
  }
  const c = statusColors[status]

  return (
    <div className="p-6 max-w-2xl mx-auto">
      <button
        onClick={handleBack}
        className="text-sm text-[#9b9b9b] hover:text-[#1a1a1a] dark:hover:text-[#e5e5e5] mb-5 flex items-center gap-1"
      >
        ← Back
      </button>

      {/* Header */}
      <div className="flex items-start justify-between mb-6">
        <div>
          <h1 className="text-xl font-semibold text-[#1a1a1a] dark:text-[#e5e5e5]">{subject.name}</h1>
          <div className="flex gap-1.5 mt-1.5">
            {subject.has_lecture ? <span className="badge bg-[#dbeafe] text-[#1d4ed8]">Lecture</span> : null}
            {subject.has_practical ? <span className="badge bg-[#dcfce7] text-[#16a34a]">Practical</span> : null}
            {subject.has_tutorial ? <span className="badge bg-[#fef9c3] text-[#ca8a04]">Tutorial</span> : null}
          </div>
        </div>
        <div className="text-right">
          <div className={`text-3xl font-bold tabular-nums ${c.text}`}>
            {percentage.toFixed(1)}%
          </div>
          <div className={`text-xs mt-1 px-2 py-0.5 rounded-full ${c.bg} ${c.text} font-medium`}>
            {status === 'green' ? 'On track' : status === 'yellow' ? 'Borderline' : 'Critical'}
          </div>
        </div>
      </div>

      {/* Progress bar */}
      <div className="h-2 bg-[#f0f0ee] dark:bg-[#2a2a2a] rounded-full overflow-hidden mb-6">
        <div
          className={`h-2 rounded-full transition-all ${
            status === 'green' ? 'bg-[#16a34a]' : status === 'yellow' ? 'bg-[#ca8a04]' : 'bg-[#dc2626]'
          }`}
          style={{ width: `${Math.min(100, percentage)}%` }}
        />
      </div>

      {/* Stats grid */}
      <div className="grid grid-cols-3 gap-px bg-[#e9e9e7] dark:bg-[#2a2a2a] rounded-lg overflow-hidden border border-[#e9e9e7] dark:border-[#2a2a2a] mb-5">
        {[
          { label: 'Present', value: present },
          { label: 'Absent', value: absent },
          { label: 'Total', value: total },
        ].map((s) => (
          <div key={s.label} className="bg-white dark:bg-[#191919] px-4 py-3 text-center">
            <div className="text-xl font-semibold text-[#1a1a1a] dark:text-[#e5e5e5] tabular-nums">{s.value}</div>
            <div className="text-xs text-[#9b9b9b] mt-0.5">{s.label}</div>
          </div>
        ))}
      </div>

      {/* Detail rows */}
      <div className="border border-[#e9e9e7] dark:border-[#2a2a2a] rounded-lg mb-5">
        {[
          { label: 'Requirement', value: `${requirement}%` },
          {
            label: 'Safe bunks remaining',
            value: safeBunks,
            valueClass: safeBunks > 0 ? 'text-[#16a34a] font-semibold' : 'text-[#dc2626] font-semibold',
          },
          {
            label: 'Lectures needed to reach requirement',
            value: lecturesNeeded > 0 ? lecturesNeeded : '—',
            valueClass: lecturesNeeded > 0 ? 'text-[#dc2626]' : 'text-[#16a34a]',
          },
          { label: 'Cancelled lectures', value: cancelled },
        ].map(({ label, value, valueClass }) => (
          <div
            key={label}
            className="flex items-center justify-between px-4 py-3 border-b border-[#f0f0ee] dark:border-[#2a2a2a] last:border-0"
          >
            <span className="text-sm text-[#6b6b6b]">{label}</span>
            <span className={`text-sm tabular-nums ${valueClass ?? 'text-[#1a1a1a] dark:text-[#e5e5e5]'}`}>
              {value}
            </span>
          </div>
        ))}
      </div>

      {/* What-If Calculator */}
      <div className="border border-[#e9e9e7] dark:border-[#2a2a2a] rounded-lg">
        <div className="px-4 py-3 border-b border-[#e9e9e7] dark:border-[#2a2a2a]">
          <h2 className="text-sm font-medium text-[#1a1a1a] dark:text-[#e5e5e5]">What If Calculator</h2>
          <p className="text-xs text-[#9b9b9b] mt-0.5">What happens if you miss upcoming lectures?</p>
        </div>
        <div className="px-4">
          {[1, 2, 3].map((n) => (
            <WhatIfRow
              key={n}
              label={`Miss next ${n} lecture${n > 1 ? 's' : ''}`}
              currentPresent={present}
              currentTotal={total}
              addMiss={n}
              requirement={requirement}
            />
          ))}
        </div>
      </div>
    </div>
  )
}
