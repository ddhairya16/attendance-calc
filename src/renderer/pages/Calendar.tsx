import React, { useEffect, useState, useCallback } from 'react'
import type { AttendanceRecord, AttendanceStatus, Holiday } from '../../shared/types'
import { performAction } from '../utils/undoRedo'

const STATUS_COLORS: Record<AttendanceStatus, string> = {
  present: 'bg-[#dcfce7] text-[#16a34a]',
  absent: 'bg-[#fee2e2] text-[#dc2626]',
  cancelled: 'bg-[#f7f7f5] text-[#9b9b9b]',
  holiday: 'bg-[#f7f7f5] text-[#9b9b9b]',
}

const DAY_COLOR: Record<string, string> = {
  green: 'bg-[#16a34a]',
  yellow: 'bg-[#ca8a04]',
  red: 'bg-[#dc2626]',
  none: 'bg-[#e9e9e7] dark:bg-[#333]',
}

function fmt12(hhmm: string) {
  const [h, m] = hhmm.split(':').map(Number)
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`
}

function getDaysInMonth(year: number, month: number) {
  return new Date(year, month, 0).getDate()
}

function getFirstDayOfMonth(year: number, month: number) {
  // Returns 0=Sun ... 6=Sat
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
  const pct = s.present / (s.total - s.cancelled)
  if (pct >= 1) return 'green'
  if (pct >= 0.5) return 'yellow'
  return 'red'
}

export default function CalendarPage() {
  const now = new Date()
  const [year, setYear] = useState(now.getFullYear())
  const [month, setMonth] = useState(now.getMonth() + 1)
  const [summaries, setSummaries] = useState<DaySummary[]>([])
  const [selectedDate, setSelectedDate] = useState<string | null>(null)
  const [dayRecords, setDayRecords] = useState<AttendanceRecord[]>([])
  const [loading, setLoading] = useState(true)
  const [loadingDay, setLoadingDay] = useState(false)
  const [holidays, setHolidays] = useState<Holiday[]>([])

  const loadMonth = useCallback(async () => {
    setLoading(true)
    const [data, hols] = await Promise.all([
      window.api.attendance.getCalendarMonth(year, month),
      window.api.holidays.getAll()
    ])
    setSummaries(data)
    setHolidays(hols)
    setLoading(false)
  }, [year, month])

  useEffect(() => { loadMonth() }, [loadMonth])

  useEffect(() => {
    const onRefresh = () => {
      loadMonth()
      if (selectedDate) {
        selectDay(selectedDate)
      }
    }
    window.addEventListener('attendance-changed', onRefresh)
    return () => window.removeEventListener('attendance-changed', onRefresh)
  }, [loadMonth, selectedDate])

  const selectDay = async (dateStr: string) => {
    setSelectedDate(dateStr)
    setLoadingDay(true)
    const recs = await window.api.attendance.getByDate(dateStr)
    setDayRecords(recs)
    setLoadingDay(false)
  }

  const updateRecord = async (slotId: number, status: AttendanceStatus | null, oldStatus: AttendanceStatus | null) => {
    if (!selectedDate) return
    await performAction({
      type: 'updateStatus',
      slotId,
      date: selectedDate,
      oldStatus,
      newStatus: status
    })
  }

  const prevMonth = () => {
    if (month === 1) { setYear(y => y - 1); setMonth(12) }
    else setMonth(m => m - 1)
    setSelectedDate(null)
  }
  const nextMonth = () => {
    if (month === 12) { setYear(y => y + 1); setMonth(1) }
    else setMonth(m => m + 1)
    setSelectedDate(null)
  }

  const monthName = new Date(year, month - 1, 1).toLocaleString('default', { month: 'long' })
  const daysInMonth = getDaysInMonth(year, month)
  const firstDay = getFirstDayOfMonth(year, month) // 0=Sun

  const summaryMap = Object.fromEntries(summaries.map((s) => [s.date, s]))

  const isDateHoliday = useCallback((dateStr: string) => {
    return holidays.some(h => dateStr >= h.start_date && dateStr <= h.end_date)
  }, [holidays])

  const todayStr = now.toISOString().slice(0, 10)

  return (
    <div className="p-6 max-w-3xl mx-auto">
      <h1 className="text-xl font-semibold text-[#1a1a1a] dark:text-[#e5e5e5] mb-6">Calendar</h1>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {/* Calendar grid */}
        <div>
          {/* Month nav */}
          <div className="flex items-center justify-between mb-4">
            <button
              onClick={prevMonth}
              className="p-1 text-[#6b6b6b] hover:text-[#1a1a1a] dark:hover:text-[#e5e5e5]"
            >
              ‹
            </button>
            <span className="font-medium text-sm text-[#1a1a1a] dark:text-[#e5e5e5]">
              {monthName} {year}
            </span>
            <button
              onClick={nextMonth}
              className="p-1 text-[#6b6b6b] hover:text-[#1a1a1a] dark:hover:text-[#e5e5e5]"
            >
              ›
            </button>
          </div>

          {/* Day headers */}
          <div className="grid grid-cols-7 mb-1">
            {['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'].map((d) => (
              <div key={d} className="text-center text-xs text-[#9b9b9b] py-1">{d}</div>
            ))}
          </div>

          {/* Day cells */}
          {loading ? (
            <div className="text-center text-sm text-[#9b9b9b] py-8">Loading…</div>
          ) : (
            <div className="grid grid-cols-7 gap-0.5">
              {/* Empty cells for offset */}
              {Array.from({ length: firstDay }).map((_, i) => (
                <div key={`empty-${i}`} />
              ))}
              {Array.from({ length: daysInMonth }).map((_, i) => {
                const day = i + 1
                const dateStr = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
                const summary = summaryMap[dateStr]
                const color = dayColor(summary)
                const isToday = dateStr === todayStr
                const isSelected = dateStr === selectedDate
                const isHoliday = isDateHoliday(dateStr)

                return (
                  <button
                    key={day}
                    onClick={() => selectDay(dateStr)}
                    className={`
                      relative h-9 w-full flex flex-col items-center justify-center rounded text-sm
                      transition-colors
                      ${isSelected ? 'ring-2 ring-[#2563eb]' : ''}
                      ${isToday ? 'font-semibold' : ''}
                      ${isHoliday ? 'bg-amber-50/50 dark:bg-amber-900/20 hover:bg-amber-100 dark:hover:bg-amber-900/40' : summary && summary.total > 0 ? 'hover:opacity-80' : 'hover:bg-[#f7f7f5] dark:hover:bg-[#252525]'}
                    `}
                  >
                    <span className="text-xs text-[#1a1a1a] dark:text-[#e5e5e5] z-10">{day}</span>
                    {isHoliday && (
                      <span className="absolute top-1 left-1 text-[8px] font-bold text-amber-600 dark:text-amber-500 bg-amber-100 dark:bg-amber-900/50 px-1 rounded-[2px]">H</span>
                    )}
                    {summary && summary.total > 0 && (
                      <span
                        className={`absolute bottom-1 w-1.5 h-1.5 rounded-full ${DAY_COLOR[color]}`}
                      />
                    )}
                    {isToday && (
                      <span className="absolute top-1 right-1 w-1 h-1 rounded-full bg-[#2563eb]" />
                    )}
                  </button>
                )
              })}
            </div>
          )}

          {/* Legend */}
          <div className="flex gap-4 mt-4 text-xs text-[#9b9b9b]">
            {[
              { color: 'bg-[#16a34a]', label: 'Full' },
              { color: 'bg-[#ca8a04]', label: 'Partial' },
              { color: 'bg-[#dc2626]', label: 'Mostly absent' },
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
              <h2 className="text-sm font-medium text-[#1a1a1a] dark:text-[#e5e5e5] mb-3">
                {new Date(selectedDate + 'T00:00:00').toLocaleDateString('en-IN', {
                  weekday: 'long', month: 'long', day: 'numeric',
                })}
              </h2>
              {isDateHoliday(selectedDate) ? (
                <div className="border border-amber-200 dark:border-amber-900/50 bg-amber-50 dark:bg-amber-900/10 rounded-lg p-4">
                  <h3 className="text-sm font-semibold text-amber-800 dark:text-amber-500 mb-1">Holiday</h3>
                  <p className="text-xs text-amber-700 dark:text-amber-400">This is a holiday. Attendance is not counted on this day.</p>
                </div>
              ) : loadingDay ? (
                <p className="text-sm text-[#9b9b9b]">Loading…</p>
              ) : dayRecords.length === 0 ? (
                <p className="text-sm text-[#9b9b9b]">No classes on this day.</p>
              ) : (
                <div className="space-y-2">
                  {dayRecords.map((rec) => {
                    const isAuto = rec.auto_marked === 1
                    const hasRecord = !!rec.id
                    const currentStatus = rec.status

                    return (
                      <div
                        key={rec.slot_id}
                        className="flex flex-col gap-2 border border-[#e9e9e7] dark:border-[#2a2a2a] rounded-lg px-3 py-2.5"
                      >
                        <div className="flex justify-between items-start">
                          <div className="flex-1 min-w-0">
                            <div className="text-sm font-medium text-[#1a1a1a] dark:text-[#e5e5e5] truncate">
                              {rec.subject_name}
                            </div>
                            <div className="text-xs text-[#9b9b9b]">
                              {rec.slot_type} · {rec.start_time ? fmt12(rec.start_time) : ''}
                            </div>
                          </div>
                          {hasRecord && (
                            <span className={`text-[10px] px-1.5 py-0.5 rounded-sm font-semibold uppercase tracking-wider ${isAuto ? 'bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400' : 'bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-400'}`}>
                              {isAuto ? 'AUTO' : 'MANUAL'}
                            </span>
                          )}
                        </div>

                        {/* Segmented Control */}
                        <div className="flex rounded-md overflow-hidden border border-[#e9e9e7] dark:border-[#333] mt-1">
                            {(['present', 'absent', 'cancelled'] as AttendanceStatus[]).map(status => {
                              const isSelected = currentStatus === status && hasRecord
                              return (
                                <button
                                  key={status}
                                  onClick={() => updateRecord(rec.slot_id, isSelected ? null : status, hasRecord ? currentStatus : null)}
                                  className={`flex-1 text-xs py-1.5 font-medium transition-colors border-r last:border-r-0 border-[#e9e9e7] dark:border-[#333] ${
                                    isSelected
                                      ? status === 'present' ? 'bg-[#dcfce7] text-[#16a34a] dark:bg-[#16a34a]/20' 
                                        : status === 'absent' ? 'bg-[#fee2e2] text-[#dc2626] dark:bg-[#dc2626]/20'
                                        : 'bg-[#f7f7f5] text-[#1a1a1a] dark:bg-[#333] dark:text-[#e5e5e5]'
                                      : 'bg-white dark:bg-[#1a1a1a] text-[#6b6b6b] hover:bg-[#f7f7f5] dark:hover:bg-[#252525]'
                                  }`}
                                >
                                  {status.charAt(0).toUpperCase() + status.slice(1)}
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
          ) : (
            <div className="flex items-center justify-center h-32 text-sm text-[#9b9b9b]">
              Click a day to view details
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
