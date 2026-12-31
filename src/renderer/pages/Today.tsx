import React, { useEffect, useState, useCallback, useRef } from 'react'
import { parseLocalDate, toLocalDateStr } from '../../shared/dateUtils'
import type { AttendanceStatus, DayAttendanceSlot } from '../../shared/types'
import { performAction } from '../utils/undoRedo'
import AddOccurrenceModal from '../components/AddOccurrenceModal'
import { toast } from '../components/Toast'
import { IconCheck, IconX, IconBan, IconCalendar, IconPlus } from '../components/Icons'

function fmt12(hhmm: string) {
  const [h, m] = hhmm.split(':').map(Number)
  const ampm = h >= 12 ? 'PM' : 'AM'
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${ampm}`
}

function formatDate(dateStr: string) {
  return parseLocalDate(dateStr).toLocaleDateString('en-IN', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  })
}

function getNowMinutes(d: Date): number {
  return d.getHours() * 60 + d.getMinutes()
}

const SEGMENT_BUTTONS: {
  status: 'present' | 'absent' | 'cancelled'
  label: string
  activeClass: string
}[] = [
  {
    status: 'present',
    label: 'Present',
    activeClass:
      'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300',
  },
  {
    status: 'absent',
    label: 'Absent',
    activeClass: 'bg-red-100 text-red-700 dark:bg-red-500/20 dark:text-red-300',
  },
  {
    status: 'cancelled',
    label: 'Cancelled',
    activeClass:
      'bg-slate-200 text-slate-800 dark:bg-[#22283a] dark:text-slate-100',
  },
]

export default function Today() {
  const [today, setToday] = useState(() => toLocalDateStr(new Date()))
  const [nowMinutes, setNowMinutes] = useState(() => getNowMinutes(new Date()))
  const [records, setRecords] = useState<DayAttendanceSlot[]>([])
  const [isHoliday, setIsHoliday] = useState(false)
  const [loading, setLoading] = useState(true)
  const [marking, setMarking] = useState(false)
  const [addOccOpen, setAddOccOpen] = useState(false)
  const todayRef = useRef(today)

  const load = useCallback(async (dateToLoad = todayRef.current) => {
    try {
      const [recs, holiday] = await Promise.all([
        window.api.attendance.getByDate(dateToLoad),
        window.api.holidays.isHoliday(dateToLoad),
      ])
      setRecords(recs)
      setIsHoliday(holiday)
    } catch {
      toast("Failed to load today's schedule", 'error')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    todayRef.current = today
    void load(today)
  }, [today, load])

  useEffect(() => {
    const onRefresh = () => {
      void load(todayRef.current)
    }
    const tickClock = () => {
      const now = new Date()
      setNowMinutes(getNowMinutes(now))
      const currentStr = toLocalDateStr(now)
      if (currentStr !== todayRef.current) {
        todayRef.current = currentStr
        setToday(currentStr)
      }
    }

    window.addEventListener('attendance-changed', onRefresh)
    window.addEventListener('focus', tickClock)
    const timer = setInterval(tickClock, 30_000)

    return () => {
      window.removeEventListener('attendance-changed', onRefresh)
      window.removeEventListener('focus', tickClock)
      clearInterval(timer)
    }
  }, [load])

  const setSlotStatus = async (
    rec: DayAttendanceSlot,
    nextStatus: AttendanceStatus | null
  ) => {
    if (rec.slot_id === null && (rec.occurrence_id === null || rec.occurrence_id === undefined)) {
      return
    }
    try {
      await performAction({
        type: 'updateStatus',
        slotId: rec.slot_id,
        occurrenceId: rec.occurrence_id ?? null,
        subjectId: rec.subject_id ?? null,
        date: today,
        oldStatus: rec.id !== null ? rec.status : null,
        newStatus: nextStatus,
      })
    } catch {
      // Error toast already shown by performAction
    }
  }

  const markDayBatch = async (targetStatus: 'present' | 'absent') => {
    const actionable = records.filter(
      (r) => r.slot_id !== null || (r.occurrence_id !== null && r.occurrence_id !== undefined)
    )
    if (actionable.length === 0) return
    setMarking(true)
    try {
      const items = actionable.map((r) => ({
        slotId: r.slot_id,
        occurrenceId: r.occurrence_id ?? null,
        subjectId: r.subject_id ?? null,
        oldStatus: r.id !== null ? r.status : null,
        newStatus: targetStatus,
      }))
      await performAction({
        type: 'markDay',
        date: today,
        items,
      })
      toast(
        `Marked ${actionable.length} class${actionable.length !== 1 ? 'es' : ''} as ${targetStatus}`,
        'success'
      )
    } catch {
      // Error toast already shown by performAction
    } finally {
      setMarking(false)
    }
  }

  const slotEndMinutes = (rec: DayAttendanceSlot) => {
    if (!rec.end_time) return 0
    const [h, m] = rec.end_time.split(':').map(Number)
    return h * 60 + m
  }

  const visibleRecords = isHoliday ? records.filter((r) => r.id !== null) : records
  const completed = visibleRecords.filter((r) => slotEndMinutes(r) <= nowMinutes)
  const upcoming = visibleRecords.filter((r) => slotEndMinutes(r) > nowMinutes)

  if (loading) {
    return (
      <div className="flex items-center justify-center h-full text-sm text-slate-500 dark:text-slate-400">
        Loading…
      </div>
    )
  }

  return (
    <div className="p-6 max-w-2xl mx-auto">
      <div className="flex items-center justify-between gap-4 mb-6">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Today
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
            {formatDate(today)}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setAddOccOpen(true)}
            className="btn-secondary text-xs"
          >
            <IconPlus size={14} />
            Extra / Rescheduled
          </button>
          {!isHoliday &&
            records.some(
              (r) =>
                r.slot_id !== null || (r.occurrence_id !== null && r.occurrence_id !== undefined)
            ) && (
              <>
                <button
                  type="button"
                  onClick={() => void markDayBatch('present')}
                  disabled={marking}
                  className="btn-secondary text-xs"
                >
                  <IconCheck size={14} />
                  All Present
                </button>
                <button
                  type="button"
                  onClick={() => void markDayBatch('absent')}
                  disabled={marking}
                  className="btn-danger text-xs"
                >
                  <IconX size={14} />
                  All Absent
                </button>
              </>
            )}
        </div>
      </div>

      {isHoliday && (
        <div className="flex items-center gap-2.5 bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/20 text-amber-800 dark:text-amber-300 rounded-xl px-4 py-3 text-sm mb-5">
          <IconCalendar size={16} className="flex-shrink-0" />
          <span>Today is a holiday. Attendance is not tracked automatically.</span>
        </div>
      )}

      {isHoliday && visibleRecords.length > 0 && (
        <p className="text-xs text-slate-500 dark:text-slate-400 mb-3">
          Existing records found on this holiday (you can clear or update them below):
        </p>
      )}

      {!isHoliday && visibleRecords.length === 0 && (
        <div className="border border-dashed border-slate-200 dark:border-white/[0.1] rounded-xl p-8 text-center bg-white/50 dark:bg-[#13161f]/40">
          <p className="text-sm text-slate-500 dark:text-slate-400">No classes scheduled today.</p>
        </div>
      )}

      {completed.length > 0 && (
        <div className="mb-6">
          <h2 className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-3">
            Completed ({completed.length})
          </h2>
          <div className="space-y-2.5">
            {completed.map((rec, idx) => (
              <LectureRow
                key={
                  rec.slot_id
                    ? `slot-${rec.slot_id}`
                    : rec.occurrence_id
                    ? `occ-${rec.occurrence_id}`
                    : `orphaned-${rec.id ?? idx}`
                }
                rec={rec}
                onSetStatus={setSlotStatus}
              />
            ))}
          </div>
        </div>
      )}

      {upcoming.length > 0 && (
        <div>
          <h2 className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-3">
            Upcoming ({upcoming.length})
          </h2>
          <div className="space-y-2.5">
            {upcoming.map((rec, idx) => (
              <LectureRow
                key={
                  rec.slot_id
                    ? `slot-${rec.slot_id}`
                    : rec.occurrence_id
                    ? `occ-${rec.occurrence_id}`
                    : `orphaned-${rec.id ?? idx}`
                }
                rec={rec}
                onSetStatus={setSlotStatus}
                dimmed
              />
            ))}
          </div>
        </div>
      )}

      <AddOccurrenceModal
        open={addOccOpen}
        defaultDate={today}
        onClose={() => setAddOccOpen(false)}
        onCreated={() => void load(today)}
      />
    </div>
  )
}

function LectureRow({
  rec,
  onSetStatus,
  dimmed = false,
}: {
  rec: DayAttendanceSlot
  onSetStatus: (rec: DayAttendanceSlot, next: AttendanceStatus | null) => Promise<void>
  dimmed?: boolean
}) {
  const hasRecord = rec.id !== null && rec.status !== null
  const isOrphaned =
    rec.slot_id === null && (rec.occurrence_id === null || rec.occurrence_id === undefined)

  return (
    <div
      className={`card px-4 py-3.5 flex flex-col sm:flex-row sm:items-center gap-3 ${
        dimmed ? 'opacity-85' : ''
      }`}
    >
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
            {rec.subject_name}
          </span>
          {rec.occurrence_kind && (
            <span className="badge bg-indigo-50 text-indigo-700 border border-indigo-200/70 dark:bg-indigo-500/15 dark:text-indigo-300 dark:border-indigo-500/25 text-[10px] uppercase tracking-wider">
              {rec.occurrence_kind}
            </span>
          )}
          {!hasRecord ? (
            <span className="badge bg-slate-100 dark:bg-[#1a1f2e] text-slate-500 dark:text-slate-400 text-[10px] uppercase tracking-wider">
              Unmarked
            </span>
          ) : rec.auto_marked === 1 ? (
            <span className="badge-auto text-[10px] uppercase tracking-wider">AUTO</span>
          ) : (
            <span className="badge-manual text-[10px] uppercase tracking-wider">MANUAL</span>
          )}
        </div>
        <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
          {fmt12(rec.start_time)} – {fmt12(rec.end_time)} · {rec.slot_type}
        </div>
      </div>

      {/* 3-state segmented control (click active state again to clear back to unmarked) */}
      <div className="flex items-center gap-1.5 flex-shrink-0">
        <div className="inline-flex rounded-lg overflow-hidden border border-slate-200 dark:border-white/[0.1]">
          {SEGMENT_BUTTONS.map(({ status, label, activeClass }) => {
            const isSelected = hasRecord && rec.status === status
            return (
              <button
                key={status}
                type="button"
                disabled={isOrphaned}
                title={
                  isOrphaned
                    ? 'Archived/orphaned record'
                    : isSelected
                    ? `Click to clear ${label.toLowerCase()}`
                    : `Mark ${label.toLowerCase()}`
                }
                onClick={() => {
                  if (isOrphaned) return
                  void onSetStatus(rec, isSelected ? null : status)
                }}
                className={`px-2.5 py-1.5 text-xs font-medium transition-colors border-r last:border-r-0 border-slate-200 dark:border-white/[0.1] flex items-center gap-1 disabled:opacity-50 disabled:cursor-not-allowed ${
                  isSelected
                    ? activeClass
                    : 'bg-white dark:bg-[#0b0d12] text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-[#1a1f2e]'
                }`}
              >
                {status === 'cancelled' && <IconBan size={11} />}
                {label}
              </button>
            )
          })}
        </div>
      </div>
    </div>
  )
}
