import React, { useEffect, useState, useCallback, useRef } from 'react'
import { useSearchParams } from 'react-router-dom'
import { parseLocalDate, toLocalDateStr } from '../../shared/dateUtils'
import type {
  AcademicEvent,
  AcademicTask,
  AttendanceStatus,
  DayAttendanceSlot,
  Holiday,
} from '../../shared/types'
import { performAction } from '../utils/undoRedo'
import AddOccurrenceModal from '../components/AddOccurrenceModal'
import AddEventModal from '../components/AddEventModal'
import CalendarAgendaView from '../components/CalendarAgendaView'
import { toast } from '../components/Toast'
import {
  IconAlertTriangle,
  IconChevronLeft,
  IconChevronRight,
  IconCalendar,
  IconCheck,
  IconListTodo,
  IconPencil,
  IconPlus,
  IconRefresh,
  IconTrash,
} from '../components/Icons'

const DAY_COLOR: Record<string, string> = {
  green: 'bg-emerald-500',
  yellow: 'bg-amber-500',
  red: 'bg-red-500',
  none: 'bg-slate-300 dark:bg-slate-600',
}

function fmt12(hhmm: string) {
  const [h, m] = hhmm.split(':').map(Number)
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`
}

function getDaysInMonth(year: number, month: number) {
  return new Date(year, month, 0).getDate()
}

function getFirstDayOfMonth(year: number, month: number) {
  return new Date(year, month - 1, 1).getDay()
}

type DaySummary = {
  date: string
  total: number
  present: number
  absent: number
  cancelled: number
}

function dayColor(s: DaySummary | undefined): string {
  if (!s || s.total === 0) return 'none'
  const denom = s.total - s.cancelled
  if (denom <= 0) return 'none'
  const pct = s.present / denom
  if (pct >= 1) return 'green'
  if (pct >= 0.5) return 'yellow'
  return 'red'
}

export default function CalendarPage() {
  const [year, setYear] = useState(() => new Date().getFullYear())
  const [month, setMonth] = useState(() => new Date().getMonth() + 1)
  const [summaries, setSummaries] = useState<DaySummary[]>([])
  const [selectedDate, setSelectedDate] = useState<string | null>(null)
  const [dayRecords, setDayRecords] = useState<DayAttendanceSlot[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [loadingDay, setLoadingDay] = useState(false)
  const [dayError, setDayError] = useState<string | null>(null)
  const [holidays, setHolidays] = useState<Holiday[]>([])
  const [todayStr, setTodayStr] = useState(() => toLocalDateStr(new Date()))
  const [searchParams, setSearchParams] = useSearchParams()
  const viewMode: 'month' | 'agenda' =
    searchParams.get('view') === 'agenda' ? 'agenda' : 'month'
  const setViewMode = (mode: 'month' | 'agenda') => {
    if (mode === 'agenda') {
      setSearchParams({ view: 'agenda' }, { replace: true })
    } else {
      setSearchParams({}, { replace: true })
    }
  }
  const [addOccOpen, setAddOccOpen] = useState(false)
  const [monthEvents, setMonthEvents] = useState<AcademicEvent[]>([])
  const [monthTasks, setMonthTasks] = useState<AcademicTask[]>([])
  const [eventModalOpen, setEventModalOpen] = useState(false)
  const [editEvent, setEditEvent] = useState<AcademicEvent | null>(null)
  const dayReqIdRef = useRef(0)
  const monthReqIdRef = useRef(0)

  const loadMonth = useCallback(async () => {
    const reqId = ++monthReqIdRef.current
    setLoading(true)
    setLoadError(null)
    try {
      const monthPrefix = `${year}-${String(month).padStart(2, '0')}-`
      const [data, hols, evs, tks] = await Promise.all([
        window.api.attendance.getCalendarMonth(year, month),
        window.api.holidays.getAll(),
        window.api.events.getByMonth(year, month),
        window.api.tasks.getAll(),
      ])
      if (monthReqIdRef.current === reqId) {
        setSummaries(data)
        setHolidays(hols)
        setMonthEvents(evs)
        setMonthTasks(tks.filter((t) => t.due_date && t.due_date.startsWith(monthPrefix)))
        setLoadError(null)
      }
    } catch (err) {
      if (monthReqIdRef.current === reqId) {
        setLoadError(err instanceof Error ? err.message : 'Failed to load calendar month')
      }
    } finally {
      if (monthReqIdRef.current === reqId) {
        setLoading(false)
      }
    }
  }, [year, month])

  const selectDay = useCallback(async (dateStr: string) => {
    const reqId = ++dayReqIdRef.current
    setSelectedDate(dateStr)
    setLoadingDay(true)
    setDayError(null)
    try {
      const recs = await window.api.attendance.getByDate(dateStr)
      if (dayReqIdRef.current === reqId) {
        setDayRecords(recs)
        setDayError(null)
      }
    } catch (err) {
      if (dayReqIdRef.current === reqId) {
        setDayError(err instanceof Error ? err.message : 'Failed to load day details')
      }
    } finally {
      if (dayReqIdRef.current === reqId) {
        setLoadingDay(false)
      }
    }
  }, [])

  useEffect(() => {
    void loadMonth()
  }, [loadMonth])

  useEffect(() => {
    const onRefresh = () => {
      setTodayStr(toLocalDateStr(new Date()))
      void loadMonth()
      if (selectedDate) {
        void selectDay(selectedDate)
      }
    }
    const onPlannerRefresh = () => {
      void loadMonth()
    }
    window.addEventListener('attendance-changed', onRefresh)
    window.addEventListener('planner-changed', onPlannerRefresh)
    return () => {
      window.removeEventListener('attendance-changed', onRefresh)
      window.removeEventListener('planner-changed', onPlannerRefresh)
    }
  }, [loadMonth, selectedDate, selectDay])

  const updateRecord = async (
    target: { slotId: number | null; occurrenceId: number | null; subjectId?: number },
    status: AttendanceStatus | null,
    oldStatus: AttendanceStatus | null
  ) => {
    if (!selectedDate) return
    if (target.slotId === null && target.occurrenceId === null) return
    try {
      await performAction({
        type: 'updateStatus',
        slotId: target.slotId,
        occurrenceId: target.occurrenceId,
        subjectId: target.subjectId ?? null,
        date: selectedDate,
        oldStatus,
        newStatus: status,
      })
    } catch {
      // Error toast already shown by performAction
    }
  }

  const prevMonth = () => {
    if (month === 1) {
      setYear((y) => y - 1)
      setMonth(12)
    } else {
      setMonth((m) => m - 1)
    }
    setSelectedDate(null)
    setDayRecords([])
  }

  const nextMonth = () => {
    if (month === 12) {
      setYear((y) => y + 1)
      setMonth(1)
    } else {
      setMonth((m) => m + 1)
    }
    setSelectedDate(null)
    setDayRecords([])
  }

  const jumpToToday = () => {
    const now = new Date()
    const currentStr = toLocalDateStr(now)
    setTodayStr(currentStr)
    setYear(now.getFullYear())
    setMonth(now.getMonth() + 1)
    void selectDay(currentStr)
  }

  const monthName = new Date(year, month - 1, 1).toLocaleString('default', { month: 'long' })
  const daysInMonth = getDaysInMonth(year, month)
  const firstDay = getFirstDayOfMonth(year, month)

  const summaryMap = Object.fromEntries(summaries.map((s) => [s.date, s]))

  const getHolidaysForDate = useCallback(
    (dateStr: string) => holidays.filter((h) => dateStr >= h.start_date && dateStr <= h.end_date),
    [holidays]
  )

  const selectedHolidays = selectedDate ? getHolidaysForDate(selectedDate) : []
  const selectedIsHoliday = selectedHolidays.length > 0
  const visibleHolidayRecords = selectedIsHoliday
    ? dayRecords.filter((r) => r.id !== null)
    : dayRecords

  const toggleDayEventComplete = async (ev: AcademicEvent) => {
    try {
      await window.api.events.toggleComplete(ev.id)
      window.dispatchEvent(new Event('planner-changed'))
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to update event', 'error')
    }
  }

  const deleteDayEvent = async (ev: AcademicEvent) => {
    try {
      await window.api.events.delete(ev.id)
      window.dispatchEvent(new Event('planner-changed'))
      toast('Event removed', 'info')
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to remove event', 'error')
    }
  }

  const toggleDayTask = async (task: AcademicTask) => {
    try {
      await window.api.tasks.toggleStatus(task.id)
      window.dispatchEvent(new Event('planner-changed'))
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to update task', 'error')
    }
  }

  const selectedDayEvents = selectedDate
    ? monthEvents.filter((e) => e.date === selectedDate)
    : []
  const selectedDayTasks = selectedDate
    ? monthTasks.filter((t) => t.due_date === selectedDate)
    : []

  return (
    <div className="p-6 max-w-4xl mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Calendar
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
            {viewMode === 'month'
              ? 'Inspect attendance, events, and tasks for any day'
              : 'Upcoming deadlines, exams, and searchable attendance log'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex rounded-lg overflow-hidden border border-slate-200 dark:border-white/[0.1]">
            <button
              type="button"
              onClick={() => setViewMode('month')}
              className={`px-3 py-1.5 text-xs font-medium transition-colors border-r border-slate-200 dark:border-white/[0.1] ${
                viewMode === 'month'
                  ? 'bg-[#4f46e5] dark:bg-[#6366f1] text-white'
                  : 'bg-white dark:bg-[#13161f] text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-[#1a1f2e]'
              }`}
            >
              Month
            </button>
            <button
              type="button"
              onClick={() => setViewMode('agenda')}
              className={`px-3 py-1.5 text-xs font-medium transition-colors ${
                viewMode === 'agenda'
                  ? 'bg-[#4f46e5] dark:bg-[#6366f1] text-white'
                  : 'bg-white dark:bg-[#13161f] text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-[#1a1f2e]'
              }`}
            >
              Agenda / Log
            </button>
          </div>
          <button
            type="button"
            onClick={() => {
              setEditEvent(null)
              setEventModalOpen(true)
            }}
            className="btn-secondary text-xs"
          >
            <IconPlus size={14} />
            Event / Exam
          </button>
          <button
            type="button"
            onClick={() => {
              setViewMode('month')
              jumpToToday()
            }}
            className="btn-secondary text-xs"
          >
            <IconCalendar size={14} />
            Today
          </button>
        </div>
      </div>

      {viewMode === 'agenda' ? (
        <CalendarAgendaView
          onAddEvent={() => {
            setEditEvent(null)
            setEventModalOpen(true)
          }}
          onEditEvent={(ev) => {
            setEditEvent(ev)
            setEventModalOpen(true)
          }}
        />
      ) : (
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {/* Calendar grid */}
        <div className="card">
          <div className="flex items-center justify-between mb-4">
            <button
              type="button"
              onClick={prevMonth}
              aria-label="Previous month"
              className="p-1.5 rounded-lg text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-[#1a1f2e] transition-colors"
            >
              <IconChevronLeft size={16} />
            </button>
            <span className="font-semibold text-sm text-slate-900 dark:text-slate-100">
              {monthName} {year}
            </span>
            <button
              type="button"
              onClick={nextMonth}
              aria-label="Next month"
              className="p-1.5 rounded-lg text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-[#1a1f2e] transition-colors"
            >
              <IconChevronRight size={16} />
            </button>
          </div>

          <div className="grid grid-cols-7 mb-1.5">
            {['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'].map((d) => (
              <div
                key={d}
                className="text-center text-[11px] font-medium text-slate-500 dark:text-slate-400 py-1"
              >
                {d}
              </div>
            ))}
          </div>

          {loading ? (
            <div className="text-center text-sm text-slate-500 dark:text-slate-400 py-10">
              Loading…
            </div>
          ) : loadError ? (
            <div className="py-8 px-4 text-center space-y-2.5">
              <div className="inline-flex items-center gap-1.5 text-xs font-medium text-red-600 dark:text-red-400">
                <IconAlertTriangle size={14} />
                <span>{loadError}</span>
              </div>
              <div>
                <button
                  type="button"
                  onClick={() => void loadMonth()}
                  className="btn-secondary text-xs"
                >
                  <IconRefresh size={12} />
                  Retry
                </button>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-7 gap-1">
              {Array.from({ length: firstDay }).map((_, i) => (
                <div key={`empty-${i}`} />
              ))}
              {Array.from({ length: daysInMonth }).map((_, i) => {
                const day = i + 1
                const dateStr = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(
                  2,
                  '0'
                )}`
                const summary = summaryMap[dateStr]
                const color = dayColor(summary)
                const isToday = dateStr === todayStr
                const isSelected = dateStr === selectedDate
                const matchingHolidays = getHolidaysForDate(dateStr)
                const isHoliday = matchingHolidays.length > 0
                const dayEvs = monthEvents.filter((e) => e.date === dateStr)
                const dayTks = monthTasks.filter((t) => t.due_date === dateStr)
                const hasPlannerItems = dayEvs.length > 0 || dayTks.length > 0
                const tooltipParts: string[] = []
                if (isHoliday) tooltipParts.push(matchingHolidays.map((h) => h.name).join(', '))
                if (dayEvs.length > 0) {
                  tooltipParts.push(`${dayEvs.length} event${dayEvs.length > 1 ? 's' : ''}`)
                }
                if (dayTks.length > 0) {
                  tooltipParts.push(`${dayTks.length} task${dayTks.length > 1 ? 's' : ''} due`)
                }
                const cellTooltip = tooltipParts.length > 0 ? tooltipParts.join(' · ') : undefined

                return (
                  <button
                    type="button"
                    key={day}
                    title={cellTooltip}
                    onClick={() => void selectDay(dateStr)}
                    className={`
                      relative h-10 w-full flex flex-col items-center justify-center rounded-lg text-sm
                      transition-colors
                      ${isSelected ? 'ring-2 ring-[#4f46e5] dark:ring-[#6366f1]' : ''}
                      ${isToday ? 'font-bold' : ''}
                      ${
                        isHoliday
                          ? 'bg-amber-50 dark:bg-amber-500/15 hover:bg-amber-100 dark:hover:bg-amber-500/25'
                          : 'hover:bg-slate-100 dark:hover:bg-[#1a1f2e]'
                      }
                    `}
                  >
                    <span className="text-xs text-slate-900 dark:text-slate-100 tabular-nums">
                      {day}
                    </span>
                    {isHoliday && (
                      <span className="absolute top-0.5 left-1 text-[8px] font-bold text-amber-600 dark:text-amber-400">
                        H
                      </span>
                    )}
                    {summary && summary.total > 0 && (
                      <span
                        className={`absolute bottom-1 w-1.5 h-1.5 rounded-full ${DAY_COLOR[color]}`}
                      />
                    )}
                    {hasPlannerItems && (
                      <span
                        aria-hidden="true"
                        className="absolute bottom-1 right-1.5 w-1 h-1 rounded-full bg-violet-500 dark:bg-violet-400"
                      />
                    )}
                    {isToday && (
                      <span className="absolute top-1 right-1 w-1.5 h-1.5 rounded-full bg-[#4f46e5] dark:bg-[#6366f1]" />
                    )}
                  </button>
                )
              })}
            </div>
          )}

          {/* Legend */}
          <div className="flex flex-wrap gap-x-4 gap-y-2 mt-4 pt-3 border-t border-slate-100 dark:border-white/[0.06] text-xs text-slate-500 dark:text-slate-400">
            {[
              { color: 'bg-emerald-500', label: 'All present (100%)' },
              { color: 'bg-amber-500', label: 'Partial (50–99%)' },
              { color: 'bg-red-500', label: 'Mostly absent (<50%)' },
              { color: 'bg-slate-300 dark:bg-slate-600', label: 'Cancelled only' },
            ].map(({ color, label }) => (
              <div key={label} className="flex items-center gap-1.5">
                <span className={`w-2 h-2 rounded-full ${color}`} />
                {label}
              </div>
            ))}
            <div className="flex items-center gap-1.5">
              <span className="text-[10px] font-bold text-amber-600 dark:text-amber-400">H</span>
              Holiday
            </div>
            <div className="flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-[#4f46e5] dark:bg-[#6366f1]" />
              Today
            </div>
            <div className="flex items-center gap-1.5">
              <span className="w-1.5 h-1.5 rounded-full bg-violet-500 dark:bg-violet-400" />
              Event / Task due
            </div>
          </div>
        </div>

        {/* Day detail */}
        <div>
          {selectedDate ? (
            <div>
              <div className="flex items-center justify-between gap-2 mb-3">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {parseLocalDate(selectedDate).toLocaleDateString('en-IN', {
                    weekday: 'long',
                    month: 'long',
                    day: 'numeric',
                  })}
                </h2>
                <button
                  type="button"
                  onClick={() => setAddOccOpen(true)}
                  className="btn-secondary text-xs py-1 px-2.5"
                >
                  <IconPlus size={13} />
                  Extra / Rescheduled
                </button>
              </div>

              {selectedIsHoliday && (
                <div className="border border-amber-200 dark:border-amber-500/30 bg-amber-50 dark:bg-amber-500/10 rounded-xl p-4 mb-3 space-y-1.5">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <h3 className="text-sm font-semibold text-amber-800 dark:text-amber-300">
                      {selectedHolidays.map((h) => h.name).join(' · ')}
                    </h3>
                    <div className="flex flex-wrap gap-1">
                      {selectedHolidays.map((h) => (
                        <span
                          key={h.id}
                          className="text-[10px] font-medium uppercase tracking-wider px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 dark:bg-amber-500/25 dark:text-amber-200"
                        >
                          {h.type.replace('_', ' ')}
                        </span>
                      ))}
                    </div>
                  </div>
                  <p className="text-xs text-amber-700 dark:text-amber-400">
                    This date falls on a configured holiday. Auto-attendance is skipped.
                  </p>
                </div>
              )}

              {loadingDay ? (
                <p className="text-sm text-slate-500 dark:text-slate-400">Loading…</p>
              ) : dayError ? (
                <div className="card p-5 text-center space-y-2.5">
                  <div className="inline-flex items-center gap-1.5 text-xs font-medium text-red-600 dark:text-red-400">
                    <IconAlertTriangle size={14} />
                    <span>{dayError}</span>
                  </div>
                  <div>
                    <button
                      type="button"
                      onClick={() => void selectDay(selectedDate)}
                      className="btn-secondary text-xs"
                    >
                      <IconRefresh size={12} />
                      Retry
                    </button>
                  </div>
                </div>
              ) : visibleHolidayRecords.length === 0 ? (
                !selectedIsHoliday && (
                  <div className="border border-dashed border-slate-200 dark:border-white/[0.1] rounded-xl p-6 text-center text-sm text-slate-500 dark:text-slate-400 bg-white/50 dark:bg-[#13161f]/40">
                    No classes scheduled on this day.
                  </div>
                )
              ) : (
                <div className="space-y-2.5">
                  {selectedIsHoliday && (
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Existing records found on this holiday (you can clear or update them below):
                    </p>
                  )}
                  {visibleHolidayRecords.map((rec, idx) => {
                    const isAuto = rec.auto_marked === 1
                    const hasRecord = rec.id !== null && rec.status !== null
                    const currentStatus = rec.status
                    const occurrenceId = rec.occurrence_id ?? null
                    const isOrphaned = rec.slot_id === null && occurrenceId === null

                    return (
                      <div
                        key={
                          rec.slot_id
                            ? `slot-${rec.slot_id}`
                            : occurrenceId
                            ? `occ-${occurrenceId}`
                            : `orphaned-${rec.id ?? idx}`
                        }
                        className="card px-3.5 py-3 flex flex-col gap-2"
                      >
                        <div className="flex justify-between items-start gap-2">
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                                {rec.subject_name}
                              </span>
                              {rec.occurrence_kind && (
                                <span className="badge bg-indigo-50 text-indigo-700 border border-indigo-200/70 dark:bg-indigo-500/15 dark:text-indigo-300 dark:border-indigo-500/25 text-[10px] uppercase tracking-wider">
                                  {rec.occurrence_kind}
                                </span>
                              )}
                            </div>
                            <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                              {rec.slot_type} · {fmt12(rec.start_time)} – {fmt12(rec.end_time)}
                            </div>
                          </div>
                          {!hasRecord ? (
                            <span className="badge bg-slate-100 dark:bg-[#1a1f2e] text-slate-500 dark:text-slate-400 text-[10px] uppercase tracking-wider">
                              Unmarked
                            </span>
                          ) : (
                            <span
                              className={`text-[10px] uppercase tracking-wider ${
                                isAuto ? 'badge-auto' : 'badge-manual'
                              }`}
                            >
                              {isAuto ? 'AUTO' : 'MANUAL'}
                            </span>
                          )}
                        </div>

                        {/* Segmented Control */}
                        <div className="flex rounded-lg overflow-hidden border border-slate-200 dark:border-white/[0.1]">
                          {(['present', 'absent', 'cancelled'] as AttendanceStatus[]).map(
                            (status) => {
                              const isSelected = currentStatus === status && hasRecord
                              return (
                                <button
                                  type="button"
                                  key={status}
                                  disabled={isOrphaned}
                                  title={isOrphaned ? 'Archived/orphaned record' : undefined}
                                  onClick={() => {
                                    if (isOrphaned) return
                                    void updateRecord(
                                      {
                                        slotId: rec.slot_id,
                                        occurrenceId,
                                        subjectId: rec.subject_id,
                                      },
                                      isSelected ? null : status,
                                      hasRecord ? currentStatus : null
                                    )
                                  }}
                                  className={`flex-1 text-xs py-1.5 font-medium transition-colors border-r last:border-r-0 border-slate-200 dark:border-white/[0.1] disabled:opacity-50 disabled:cursor-not-allowed ${
                                    isSelected
                                      ? status === 'present'
                                        ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300'
                                        : status === 'absent'
                                        ? 'bg-red-100 text-red-700 dark:bg-red-500/20 dark:text-red-300'
                                        : 'bg-slate-200 text-slate-800 dark:bg-[#22283a] dark:text-slate-100'
                                      : 'bg-white dark:bg-[#0b0d12] text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-[#1a1f2e]'
                                  }`}
                                >
                                  {status.charAt(0).toUpperCase() + status.slice(1)}
                                </button>
                              )
                            }
                          )}
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}

              {/* Events & Due Tasks for selected date */}
              <div className="mt-4 pt-4 border-t border-slate-100 dark:border-white/[0.06]">
                <div className="flex items-center justify-between gap-2 mb-2.5">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Events &amp; Due Tasks
                  </h3>
                  <button
                    type="button"
                    onClick={() => {
                      setEditEvent(null)
                      setEventModalOpen(true)
                    }}
                    className="btn-secondary text-xs py-1 px-2"
                  >
                    <IconPlus size={12} />
                    Event / Exam
                  </button>
                </div>

                {selectedDayEvents.length === 0 && selectedDayTasks.length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    No events or tasks scheduled on this day.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {selectedDayEvents.map((ev) => (
                      <div
                        key={`day-ev-${ev.id}`}
                        className="card p-3 flex items-start justify-between gap-2"
                      >
                        <div className="flex items-start gap-2 min-w-0">
                          <button
                            type="button"
                            onClick={() => void toggleDayEventComplete(ev)}
                            aria-label={ev.is_completed ? 'Mark incomplete' : 'Mark complete'}
                            className={`mt-0.5 w-4 h-4 rounded border flex items-center justify-center flex-shrink-0 transition-colors ${
                              ev.is_completed
                                ? 'bg-emerald-500 border-emerald-500 text-white'
                                : 'border-slate-300 dark:border-slate-600 hover:border-[#4f46e5]'
                            }`}
                          >
                            {ev.is_completed === 1 && <IconCheck size={11} />}
                          </button>
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span
                                className={`text-xs font-semibold ${
                                  ev.is_completed
                                    ? 'line-through text-slate-400 dark:text-slate-500'
                                    : 'text-slate-900 dark:text-slate-100'
                                }`}
                              >
                                {ev.title}
                              </span>
                              <span className="badge border border-slate-200 dark:border-white/[0.1] text-[10px] uppercase tracking-wider text-slate-600 dark:text-slate-300">
                                {ev.event_type}
                              </span>
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                              {ev.subject_name ? `${ev.subject_name} · ` : ''}
                              {ev.start_time
                                ? `${fmt12(ev.start_time)}${ev.end_time ? ` – ${fmt12(ev.end_time)}` : ''}`
                                : 'All day'}
                              {ev.location ? ` · ${ev.location}` : ''}
                            </div>
                          </div>
                        </div>
                        <div className="flex items-center gap-1 flex-shrink-0">
                          <button
                            type="button"
                            onClick={() => {
                              setEditEvent(ev)
                              setEventModalOpen(true)
                            }}
                            aria-label={`Edit ${ev.title}`}
                            className="p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                          >
                            <IconPencil size={12} />
                          </button>
                          <button
                            type="button"
                            onClick={() => void deleteDayEvent(ev)}
                            aria-label={`Delete ${ev.title}`}
                            className="p-1 rounded text-slate-400 hover:text-red-600 dark:hover:text-red-400"
                          >
                            <IconTrash size={12} />
                          </button>
                        </div>
                      </div>
                    ))}

                    {selectedDayTasks.map((t) => (
                      <div
                        key={`day-task-${t.id}`}
                        className="card p-3 flex items-start gap-2"
                      >
                        <button
                          type="button"
                          onClick={() => void toggleDayTask(t)}
                          aria-label={t.status === 'done' ? 'Reopen task' : 'Complete task'}
                          className={`mt-0.5 w-4 h-4 rounded border flex items-center justify-center flex-shrink-0 transition-colors ${
                            t.status === 'done'
                              ? 'bg-emerald-500 border-emerald-500 text-white'
                              : 'border-slate-300 dark:border-slate-600 hover:border-[#4f46e5]'
                          }`}
                        >
                          {t.status === 'done' && <IconCheck size={11} />}
                        </button>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              className={`text-xs font-semibold ${
                                t.status === 'done'
                                  ? 'line-through text-slate-400 dark:text-slate-500'
                                  : 'text-slate-900 dark:text-slate-100'
                              }`}
                            >
                              {t.title}
                            </span>
                            <span className="inline-flex items-center gap-1 badge border border-slate-200 dark:border-white/[0.1] text-[10px] uppercase tracking-wider text-slate-600 dark:text-slate-300">
                              <IconListTodo size={10} />
                              Task · {t.priority}
                            </span>
                          </div>
                          {t.subject_name && (
                            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                              {t.subject_name}
                            </p>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className="card flex items-center justify-center h-40 text-sm text-slate-500 dark:text-slate-400">
              Click any day on the calendar to view or edit classes
            </div>
          )}
        </div>
      </div>
      )}
      <AddOccurrenceModal
        open={addOccOpen}
        defaultDate={selectedDate ?? todayStr}
        onClose={() => setAddOccOpen(false)}
        onCreated={() => {
          void loadMonth()
          if (selectedDate) void selectDay(selectedDate)
        }}
      />
      <AddEventModal
        open={eventModalOpen}
        defaultDate={selectedDate ?? todayStr}
        editEvent={editEvent}
        onClose={() => {
          setEventModalOpen(false)
          setEditEvent(null)
        }}
        onSaved={() => {
          void loadMonth()
        }}
      />
    </div>
  )
}
