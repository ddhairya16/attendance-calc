import React, { useEffect, useState, useCallback, useRef } from 'react'
import { parseLocalDate, toLocalDateStr } from '../../shared/dateUtils'
import type { AttendanceStatus, DayAttendanceSlot, Holiday } from '../../shared/types'
import { performAction } from '../utils/undoRedo'
import { toast } from '../components/Toast'
import { IconChevronLeft, IconChevronRight, IconCalendar } from '../components/Icons'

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
  const [loadingDay, setLoadingDay] = useState(false)
  const [holidays, setHolidays] = useState<Holiday[]>([])
  const [todayStr, setTodayStr] = useState(() => toLocalDateStr(new Date()))
  const dayReqIdRef = useRef(0)
  const monthReqIdRef = useRef(0)

  const loadMonth = useCallback(async () => {
    const reqId = ++monthReqIdRef.current
    setLoading(true)
    try {
      const [data, hols] = await Promise.all([
        window.api.attendance.getCalendarMonth(year, month),
        window.api.holidays.getAll(),
      ])
      if (monthReqIdRef.current === reqId) {
        setSummaries(data)
        setHolidays(hols)
      }
    } catch {
      if (monthReqIdRef.current === reqId) {
        toast('Failed to load calendar month', 'error')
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
    try {
      const recs = await window.api.attendance.getByDate(dateStr)
      if (dayReqIdRef.current === reqId) {
        setDayRecords(recs)
      }
    } catch {
      if (dayReqIdRef.current === reqId) {
        toast('Failed to load day details', 'error')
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
    window.addEventListener('attendance-changed', onRefresh)
    return () => window.removeEventListener('attendance-changed', onRefresh)
  }, [loadMonth, selectedDate, selectDay])

  const updateRecord = async (
    slotId: number,
    status: AttendanceStatus | null,
    oldStatus: AttendanceStatus | null
  ) => {
    if (!selectedDate) return
    try {
      await performAction({
        type: 'updateStatus',
        slotId,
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

  const isDateHoliday = useCallback(
    (dateStr: string) => holidays.some((h) => dateStr >= h.start_date && dateStr <= h.end_date),
    [holidays]
  )

  const selectedIsHoliday = selectedDate ? isDateHoliday(selectedDate) : false
  const visibleHolidayRecords = selectedIsHoliday
    ? dayRecords.filter((r) => r.id !== null)
    : dayRecords

  return (
    <div className="p-6 max-w-4xl mx-auto">
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Calendar
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
            Inspect or edit attendance for any day
          </p>
        </div>
        <button type="button" onClick={jumpToToday} className="btn-secondary text-xs">
          <IconCalendar size={14} />
          Today
        </button>
      </div>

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
                const isHoliday = isDateHoliday(dateStr)

                return (
                  <button
                    type="button"
                    key={day}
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
                    {isToday && (
                      <span className="absolute top-1 right-1 w-1.5 h-1.5 rounded-full bg-[#4f46e5] dark:bg-[#6366f1]" />
                    )}
                  </button>
                )
              })}
            </div>
          )}

          {/* Legend */}
          <div className="flex flex-wrap gap-4 mt-4 pt-3 border-t border-slate-100 dark:border-white/[0.06] text-xs text-slate-500 dark:text-slate-400">
            {[
              { color: 'bg-emerald-500', label: 'All present' },
              { color: 'bg-amber-500', label: 'Partial' },
              { color: 'bg-red-500', label: 'Mostly absent' },
              { color: 'bg-slate-300 dark:bg-slate-600', label: 'Cancelled only' },
            ].map(({ color, label }) => (
              <div key={label} className="flex items-center gap-1.5">
                <span className={`w-2 h-2 rounded-full ${color}`} />
                {label}
              </div>
            ))}
          </div>
        </div>

        {/* Day detail */}
        <div>
          {selectedDate ? (
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 mb-3">
                {parseLocalDate(selectedDate).toLocaleDateString('en-IN', {
                  weekday: 'long',
                  month: 'long',
                  day: 'numeric',
                })}
              </h2>

              {selectedIsHoliday && (
                <div className="border border-amber-200 dark:border-amber-500/30 bg-amber-50 dark:bg-amber-500/10 rounded-xl p-4 mb-3">
                  <h3 className="text-sm font-semibold text-amber-800 dark:text-amber-300 mb-1">
                    Holiday
                  </h3>
                  <p className="text-xs text-amber-700 dark:text-amber-400">
                    This date falls on a configured holiday. Auto-attendance is skipped.
                  </p>
                </div>
              )}

              {loadingDay ? (
                <p className="text-sm text-slate-500 dark:text-slate-400">Loading…</p>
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
                  {visibleHolidayRecords.map((rec) => {
                    const isAuto = rec.auto_marked === 1
                    const hasRecord = rec.id !== null && rec.status !== null
                    const currentStatus = rec.status

                    return (
                      <div key={rec.slot_id} className="card px-3.5 py-3 flex flex-col gap-2">
                        <div className="flex justify-between items-start gap-2">
                          <div className="flex-1 min-w-0">
                            <div className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                              {rec.subject_name}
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
                                  onClick={() =>
                                    void updateRecord(
                                      rec.slot_id,
                                      isSelected ? null : status,
                                      hasRecord ? currentStatus : null
                                    )
                                  }
                                  className={`flex-1 text-xs py-1.5 font-medium transition-colors border-r last:border-r-0 border-slate-200 dark:border-white/[0.1] ${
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
            </div>
          ) : (
            <div className="card flex items-center justify-center h-40 text-sm text-slate-500 dark:text-slate-400">
              Click any day on the calendar to view or edit classes
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
