import React, { useState } from 'react'
import { parseLocalDate } from '../../shared/dateUtils'
import type { AttendanceStatus, DayAttendanceSlot } from '../../shared/types'
import { performAction } from '../utils/undoRedo'
import ConfirmModal from './ConfirmModal'
import { toast } from './Toast'
import { IconBan, IconCalendar, IconCheck, IconPlus, IconX } from './Icons'

function fmt12(hhmm: string) {
  const [h, m] = hhmm.split(':').map(Number)
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`
}

function toMinutes(hhmm: string): number {
  if (!hhmm) return 0
  const [h, m] = hhmm.split(':').map(Number)
  return h * 60 + m
}

function formatDayHeading(dateStr: string): string {
  return parseLocalDate(dateStr).toLocaleDateString('en-IN', {
    weekday: 'long',
    month: 'short',
    day: 'numeric',
  })
}

const SEGMENT_BUTTONS: {
  status: 'present' | 'absent' | 'cancelled'
  label: string
  activeClass: string
}[] = [
  {
    status: 'present',
    label: 'Present',
    activeClass: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300',
  },
  {
    status: 'absent',
    label: 'Absent',
    activeClass: 'bg-red-100 text-red-700 dark:bg-red-500/20 dark:text-red-300',
  },
  {
    status: 'cancelled',
    label: 'Cancelled',
    activeClass: 'bg-slate-200 text-slate-800 dark:bg-[#22283a] dark:text-slate-100',
  },
]

interface DashboardTodayPanelProps {
  today: string
  nowMinutes: number
  records: DayAttendanceSlot[]
  isHoliday: boolean
  onOpenAddOccurrence: () => void
}

export default function DashboardTodayPanel({
  today,
  nowMinutes,
  records,
  isHoliday,
  onOpenAddOccurrence,
}: DashboardTodayPanelProps) {
  const [markingBatch, setMarkingBatch] = useState(false)
  const [futureConfirm, setFutureConfirm] = useState<{
    rec: DayAttendanceSlot
    status: AttendanceStatus
  } | null>(null)

  const visibleRecords = isHoliday ? records.filter((r) => r.id !== null) : records

  const getTimingState = (rec: DayAttendanceSlot): 'completed' | 'in_progress' | 'upcoming' => {
    const start = toMinutes(rec.start_time)
    const end = toMinutes(rec.end_time)
    if (end <= nowMinutes) return 'completed'
    if (start <= nowMinutes && nowMinutes < end) return 'in_progress'
    return 'upcoming'
  }

  const elapsedOrActiveActionable = visibleRecords.filter((r) => {
    const actionable =
      r.slot_id !== null || (r.occurrence_id !== null && r.occurrence_id !== undefined)
    if (!actionable) return false
    return getTimingState(r) !== 'upcoming'
  })

  const upcomingCount = visibleRecords.filter((r) => getTimingState(r) === 'upcoming').length
  const missedCount = visibleRecords.filter((r) => r.status === 'absent').length

  const applySlotStatus = async (rec: DayAttendanceSlot, nextStatus: AttendanceStatus | null) => {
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

  const handleSegmentClick = (rec: DayAttendanceSlot, status: AttendanceStatus, isSelected: boolean) => {
    if (isSelected) {
      void applySlotStatus(rec, null)
      return
    }
    const timing = getTimingState(rec)
    // Prevent accidentally marking unstarted future classes as Present/Absent; allow Cancelled anytime
    if (timing === 'upcoming' && (status === 'present' || status === 'absent')) {
      setFutureConfirm({ rec, status })
      return
    }
    void applySlotStatus(rec, status)
  }

  const markElapsedBatch = async (targetStatus: 'present' | 'absent') => {
    if (elapsedOrActiveActionable.length === 0 || markingBatch) return
    setMarkingBatch(true)
    try {
      const items = elapsedOrActiveActionable.map((r) => ({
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
        `Marked ${elapsedOrActiveActionable.length} started/completed class${
          elapsedOrActiveActionable.length !== 1 ? 'es' : ''
        } as ${targetStatus}`,
        'success'
      )
    } catch {
      // Error toast already shown by performAction
    } finally {
      setMarkingBatch(false)
    }
  }

  return (
    <section className="card p-0 overflow-hidden" aria-labelledby="today-schedule-heading">
      <div className="px-4 py-3.5 border-b border-slate-100 dark:border-white/[0.06] flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <h2
              id="today-schedule-heading"
              className="text-sm font-semibold text-slate-900 dark:text-slate-100"
            >
              Today&apos;s Schedule
            </h2>
            <span className="text-xs text-slate-500 dark:text-slate-400">
              {formatDayHeading(today)}
            </span>
            {missedCount > 0 && (
              <span className="badge status-red text-[10px] tabular-nums">
                {missedCount} missed today
              </span>
            )}
          </div>
          {upcomingCount > 0 && !isHoliday && (
            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
              {elapsedOrActiveActionable.length > 0
                ? `Batch actions only apply to started/completed classes (${upcomingCount} upcoming left unmarked).`
                : `Upcoming classes require confirmation before marking Present or Absent early.`}
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={onOpenAddOccurrence}
            className="btn-secondary text-xs py-1 px-2.5"
          >
            <IconPlus size={13} />
            Extra / Rescheduled
          </button>
          {!isHoliday && elapsedOrActiveActionable.length > 0 && (
            <>
              <button
                type="button"
                disabled={markingBatch}
                onClick={() => void markElapsedBatch('present')}
                className="btn-secondary text-xs py-1 px-2.5"
              >
                <IconCheck size={13} />
                All Present ({elapsedOrActiveActionable.length})
              </button>
              <button
                type="button"
                disabled={markingBatch}
                onClick={() => void markElapsedBatch('absent')}
                className="btn-danger text-xs py-1 px-2.5"
              >
                <IconX size={13} />
                All Absent ({elapsedOrActiveActionable.length})
              </button>
            </>
          )}
        </div>
      </div>

      <div className="p-4">
        {isHoliday && (
          <div className="flex items-center gap-2 bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/20 text-amber-800 dark:text-amber-300 rounded-xl px-3.5 py-2.5 text-xs mb-3">
            <IconCalendar size={14} className="flex-shrink-0" />
            <span>Today is a holiday. Automatic attendance is paused.</span>
          </div>
        )}

        {visibleRecords.length === 0 ? (
          <div className="border border-dashed border-slate-200 dark:border-white/[0.1] rounded-xl p-6 text-center text-xs text-slate-500 dark:text-slate-400">
            {isHoliday
              ? 'No manual attendance records recorded for this holiday.'
              : 'No classes scheduled today.'}
          </div>
        ) : (
          <div className="space-y-2">
            {visibleRecords.map((rec, idx) => {
              const hasRecord = rec.id !== null && rec.status !== null
              const isOrphaned =
                rec.slot_id === null &&
                (rec.occurrence_id === null || rec.occurrence_id === undefined)
              const timing = getTimingState(rec)
              const rowKey = rec.slot_id
                ? `slot-${rec.slot_id}`
                : rec.occurrence_id
                ? `occ-${rec.occurrence_id}`
                : `orphaned-${rec.id ?? idx}`

              const timingBadge =
                rec.status === 'cancelled'
                  ? {
                      label: 'Cancelled',
                      cls: 'bg-slate-100 text-slate-600 dark:bg-[#1a1f2e] dark:text-slate-400',
                    }
                  : rec.status === 'absent'
                  ? { label: 'Missed', cls: 'status-red' }
                  : timing === 'in_progress'
                  ? {
                      label: 'In progress',
                      cls: 'bg-indigo-50 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300',
                    }
                  : timing === 'upcoming'
                  ? {
                      label: 'Upcoming',
                      cls: 'bg-slate-100 text-slate-600 dark:bg-[#1a1f2e] dark:text-slate-400',
                    }
                  : hasRecord
                  ? { label: 'Completed', cls: 'status-green' }
                  : {
                      label: 'Unmarked',
                      cls: 'bg-slate-100 text-slate-600 dark:bg-[#1a1f2e] dark:text-slate-400',
                    }

              return (
                <div
                  key={rowKey}
                  className={`rounded-xl border border-slate-200/80 dark:border-white/[0.08] px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 ${
                    timing === 'upcoming' && !hasRecord ? 'opacity-85' : ''
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                        {rec.subject_name}
                      </span>
                      <span className="text-[11px] px-1.5 py-0.5 rounded bg-slate-100 dark:bg-[#1a1f2e] text-slate-500 dark:text-slate-400">
                        {rec.slot_type}
                      </span>
                      {rec.occurrence_kind && (
                        <span className="badge bg-indigo-50 text-indigo-700 border border-indigo-200/70 dark:bg-indigo-500/15 dark:text-indigo-300 dark:border-indigo-500/25 text-[10px] uppercase">
                          {rec.occurrence_kind}
                        </span>
                      )}
                      <span className={`text-[10px] px-1.5 py-0.5 rounded-full font-medium ${timingBadge.cls}`}>
                        {timingBadge.label}
                      </span>
                      {hasRecord && (
                        <span
                          className={
                            rec.auto_marked === 1
                              ? 'badge-auto text-[10px] uppercase'
                              : 'badge-manual text-[10px] uppercase'
                          }
                        >
                          {rec.auto_marked === 1 ? 'AUTO' : 'MANUAL'}
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                      {fmt12(rec.start_time)} – {fmt12(rec.end_time)}
                    </div>
                  </div>

                  <div className="inline-flex rounded-lg overflow-hidden border border-slate-200 dark:border-white/[0.1] flex-shrink-0 self-start sm:self-center">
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
                              : timing === 'upcoming' && status !== 'cancelled'
                              ? `Class hasn't started yet — click to confirm marking ${label.toLowerCase()}`
                              : `Mark ${label.toLowerCase()}`
                          }
                          onClick={() => handleSegmentClick(rec, status, isSelected)}
                          className={`px-2.5 py-1 text-xs font-medium transition-colors border-r last:border-r-0 border-slate-200 dark:border-white/[0.1] flex items-center gap-1 disabled:opacity-50 disabled:cursor-not-allowed ${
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
              )
            })}
          </div>
        )}
      </div>

      <ConfirmModal
        open={!!futureConfirm}
        title="Mark upcoming class early?"
        message={
          futureConfirm
            ? `${futureConfirm.rec.subject_name} (${fmt12(futureConfirm.rec.start_time)} – ${fmt12(
                futureConfirm.rec.end_time
              )}) hasn't started yet. Mark it as "${futureConfirm.status}" anyway?`
            : ''
        }
        confirmLabel={`Mark ${futureConfirm?.status ?? ''}`}
        onConfirm={() => {
          if (futureConfirm) {
            const { rec, status } = futureConfirm
            setFutureConfirm(null)
            void applySlotStatus(rec, status)
          }
        }}
        onCancel={() => setFutureConfirm(null)}
      />
    </section>
  )
}
