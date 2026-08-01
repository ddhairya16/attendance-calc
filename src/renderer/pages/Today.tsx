import React, { useEffect, useState, useCallback } from 'react'
import type { AttendanceRecord, AttendanceStatus } from '../../shared/types'
import { performAction } from '../utils/undoRedo'

function toDateStr(d: Date) {
  return d.toISOString().slice(0, 10)
}

const STATUS_LABELS: Record<AttendanceStatus, string> = {
  present: 'Present',
  absent: 'Absent',
  cancelled: 'Cancelled',
  holiday: 'Holiday',
}

const STATUS_COLORS: Record<AttendanceStatus, string> = {
  present: 'bg-[#dcfce7] text-[#16a34a]',
  absent: 'bg-[#fee2e2] text-[#dc2626]',
  cancelled: 'bg-[#f7f7f5] text-[#9b9b9b]',
  holiday: 'bg-[#f7f7f5] text-[#9b9b9b]',
}

function fmt12(hhmm: string) {
  const [h, m] = hhmm.split(':').map(Number)
  const ampm = h >= 12 ? 'PM' : 'AM'
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${ampm}`
}

function formatDate(dateStr: string) {
  const d = new Date(dateStr + 'T00:00:00')
  return d.toLocaleDateString('en-IN', { weekday: 'long', month: 'long', day: 'numeric' })
}

export default function Today() {
  const today = toDateStr(new Date())
  const [records, setRecords] = useState<AttendanceRecord[]>([])
  const [isHoliday, setIsHoliday] = useState(false)
  const [loading, setLoading] = useState(true)
  const [marking, setMarking] = useState(false)

  const now = new Date()
  const nowMinutes = now.getHours() * 60 + now.getMinutes()

  const load = useCallback(async () => {
    const [recs, holiday] = await Promise.all([
      window.api.attendance.getByDate(today),
      window.api.holidays.isHoliday(today),
    ])
    setRecords(recs)
    setIsHoliday(holiday)
    setLoading(false)
  }, [today])

  useEffect(() => { load() }, [load])

  useEffect(() => {
    const onRefresh = () => load()
    window.addEventListener('attendance-changed', onRefresh)
    return () => window.removeEventListener('attendance-changed', onRefresh)
  }, [load])

  const toggleStatus = async (rec: AttendanceRecord) => {
    const next: AttendanceStatus = rec.status === 'present' ? 'absent' : 'present'
    await performAction({
      type: 'updateStatus',
      slotId: rec.slot_id,
      date: today,
      oldStatus: rec.status,
      newStatus: next
    })
  }

  const markAllAbsent = async () => {
    setMarking(true)
    await window.api.attendance.markDay(today, 'absent')
    await load()
    setMarking(false)
  }

  const markAllPresent = async () => {
    setMarking(true)
    await window.api.attendance.markDay(today, 'present')
    await load()
    setMarking(false)
  }

  const slotEndMinutes = (rec: AttendanceRecord) => {
    if (!rec.end_time) return 0
    const [h, m] = rec.end_time.split(':').map(Number)
    return h * 60 + m
  }

  const completed = records.filter((r) => slotEndMinutes(r) <= nowMinutes)
  const upcoming = records.filter((r) => slotEndMinutes(r) > nowMinutes)

  if (loading) {
    return <div className="flex items-center justify-center h-full text-sm text-[#9b9b9b]">Loading…</div>
  }

  return (
    <div className="p-6 max-w-2xl mx-auto">
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-xl font-semibold text-[#1a1a1a] dark:text-[#e5e5e5]">Today</h1>
          <p className="text-sm text-[#9b9b9b] mt-0.5">{formatDate(today)}</p>
        </div>
        {records.length > 0 && (
          <div className="flex gap-2">
            <button
              onClick={markAllPresent}
              disabled={marking}
              className="btn-secondary text-xs"
            >
              All Present
            </button>
            <button
              onClick={markAllAbsent}
              disabled={marking}
              className="btn-danger text-xs"
            >
              All Absent
            </button>
          </div>
        )}
      </div>

      {isHoliday && (
        <div className="bg-[#fef9c3] text-[#ca8a04] rounded-lg px-4 py-3 text-sm mb-5">
          🏖 Today is a holiday. No attendance tracked.
        </div>
      )}

      {!isHoliday && records.length === 0 && (
        <div className="border border-dashed border-[#e9e9e7] dark:border-[#2a2a2a] rounded-lg p-8 text-center">
          <p className="text-sm text-[#9b9b9b]">No classes scheduled today.</p>
        </div>
      )}

      {/* Completed lectures */}
      {completed.length > 0 && (
        <div className="mb-6">
          <h2 className="text-xs font-medium text-[#9b9b9b] uppercase tracking-wide mb-3">
            Completed
          </h2>
          <div className="space-y-2">
            {completed.map((rec) => (
              <LectureRow key={rec.id} rec={rec} onToggle={toggleStatus} />
            ))}
          </div>
        </div>
      )}

      {/* Upcoming lectures */}
      {upcoming.length > 0 && (
        <div>
          <h2 className="text-xs font-medium text-[#9b9b9b] uppercase tracking-wide mb-3">
            Upcoming
          </h2>
          <div className="space-y-2">
            {upcoming.map((rec) => (
              <LectureRow key={rec.id} rec={rec} onToggle={toggleStatus} dimmed />
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

function LectureRow({
  rec,
  onToggle,
  dimmed = false,
}: {
  rec: AttendanceRecord
  onToggle: (rec: AttendanceRecord) => void
  dimmed?: boolean
}) {
  const canToggle = rec.status === 'present' || rec.status === 'absent'

  return (
    <div
      className={`flex items-center gap-3 border border-[#e9e9e7] dark:border-[#2a2a2a] rounded-lg px-4 py-3
                  ${dimmed ? 'opacity-50' : ''}`}
    >
      {/* Time */}
      <div className="text-xs text-[#9b9b9b] w-28 flex-shrink-0 tabular-nums">
        {rec.start_time ? `${fmt12(rec.start_time)} – ${fmt12(rec.end_time!)}` : ''}
      </div>

      {/* Subject + type */}
      <div className="flex-1 min-w-0">
        <div className="text-sm font-medium text-[#1a1a1a] dark:text-[#e5e5e5] truncate">
          {rec.subject_name}
        </div>
        <div className="text-xs text-[#9b9b9b]">{rec.slot_type}</div>
      </div>

      {/* Auto badge */}
      {rec.auto_marked === 1 ? (
        <span className="text-[10px] px-1.5 py-0.5 rounded-sm font-semibold uppercase tracking-wider bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400">AUTO</span>
      ) : (
        <span className="text-[10px] px-1.5 py-0.5 rounded-sm font-semibold uppercase tracking-wider bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-400">MANUAL</span>
      )}

      {/* Status toggle */}
      <button
        onClick={() => canToggle && onToggle(rec)}
        disabled={!canToggle}
        className={`px-3 py-1 rounded text-xs font-medium transition-colors min-w-[76px] text-center
                    ${STATUS_COLORS[rec.status]}
                    ${canToggle ? 'hover:opacity-80 cursor-pointer' : 'cursor-default'}`}
      >
        {STATUS_LABELS[rec.status]}
      </button>
    </div>
  )
}
