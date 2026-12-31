import React, { useEffect, useState, useCallback, useRef, useMemo } from 'react'
import { useNavigate } from 'react-router-dom'
import { countWorkingDays, parseLocalDate, toLocalDateStr } from '../../shared/dateUtils'
import type {
  AcademicEvent,
  AcademicTask,
  AttendanceStatus,
  ClassOccurrence,
  DayAttendanceSlot,
  FocusChapter,
  Holiday,
  OverallStats,
  Semester,
  SubjectStats,
  TimetableSlot,
} from '../../shared/types'
import AddEventModal from '../components/AddEventModal'
import AddOccurrenceModal from '../components/AddOccurrenceModal'
import ChapterRatingControl, { getChapterRatingMeta } from '../components/ChapterRatingControl'
import DashboardAttendanceIntelligence from '../components/DashboardAttendanceIntelligence'
import DashboardPlannerStrip from '../components/DashboardPlannerStrip'
import DashboardTodayPanel from '../components/DashboardTodayPanel'
import { toast } from '../components/Toast'
import {
  IconAlertTriangle,
  IconBookMarked,
  IconFlame,
  IconRefresh,
  IconSparkles,
  IconTarget,
} from '../components/Icons'

function getNowMinutes(d: Date): number {
  return d.getHours() * 60 + d.getMinutes()
}

function AttendanceRing({
  percentage,
  requirement,
}: {
  percentage: number
  requirement: number
}) {
  const radius = 38
  const circumference = 2 * Math.PI * radius
  const clamped = Math.max(0, Math.min(100, percentage))
  const offset = circumference - (clamped / 100) * circumference

  const strokeColor =
    percentage + 1e-9 >= requirement
      ? '#10b981'
      : percentage + 1e-9 >= requirement - 10
      ? '#f59e0b'
      : '#ef4444'

  return (
    <div className="relative w-24 h-24 flex-shrink-0 flex items-center justify-center">
      <svg className="w-24 h-24 -rotate-90" viewBox="0 0 92 92" aria-hidden="true">
        <circle
          cx="46"
          cy="46"
          r={radius}
          fill="none"
          stroke="currentColor"
          strokeWidth="7"
          className="text-slate-100 dark:text-[#1a1f2e]"
        />
        <circle
          cx="46"
          cy="46"
          r={radius}
          fill="none"
          stroke={strokeColor}
          strokeWidth="7"
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={offset}
          className="transition-all duration-500"
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="text-base font-bold tabular-nums text-slate-900 dark:text-slate-100">
          {percentage.toFixed(0)}%
        </span>
        <span className="text-[10px] font-medium text-slate-500 dark:text-slate-400 uppercase tracking-wider">
          Overall
        </span>
      </div>
    </div>
  )
}

export default function Dashboard() {
  const navigate = useNavigate()
  const [overall, setOverall] = useState<OverallStats | null>(null)
  const [subjects, setSubjects] = useState<SubjectStats[]>([])
  const [semester, setSemester] = useState<Semester | null>(null)
  const [holidays, setHolidays] = useState<Holiday[]>([])
  const [focusChapters, setFocusChapters] = useState<FocusChapter[]>([])
  const [allChapters, setAllChapters] = useState<FocusChapter[]>([])
  const [updatingChapterId, setUpdatingChapterId] = useState<number | null>(null)
  const [todayStr, setTodayStr] = useState(() => toLocalDateStr(new Date()))
  const [nowMinutes, setNowMinutes] = useState(() => getNowMinutes(new Date()))
  const [todayRecords, setTodayRecords] = useState<DayAttendanceSlot[]>([])
  const [todayHoliday, setTodayHoliday] = useState(false)
  const [tomorrowHoliday, setTomorrowHoliday] = useState(false)
  const [todaySlots, setTodaySlots] = useState<TimetableSlot[]>([])
  const [tomorrowSlots, setTomorrowSlots] = useState<TimetableSlot[]>([])
  const [todayOccurrences, setTodayOccurrences] = useState<ClassOccurrence[]>([])
  const [tomorrowOccurrences, setTomorrowOccurrences] = useState<ClassOccurrence[]>([])
  const [todayMarked, setTodayMarked] = useState<Map<string, AttendanceStatus>>(new Map())
  const [tomorrowMarked, setTomorrowMarked] = useState<Map<string, AttendanceStatus>>(new Map())
  const [events, setEvents] = useState<AcademicEvent[]>([])
  const [tasks, setTasks] = useState<AcademicTask[]>([])
  const [pendingCondonationsCount, setPendingCondonationsCount] = useState(0)
  const [addOccOpen, setAddOccOpen] = useState(false)
  const [addEventOpen, setAddEventOpen] = useState(false)
  const [activatingTracking, setActivatingTracking] = useState(false)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const todayRef = useRef(todayStr)
  const reqIdRef = useRef(0)
  const mountedRef = useRef(true)
  const skipNextChaptersEventRef = useRef(false)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const load = useCallback(async () => {
    const reqId = ++reqIdRef.current
    setLoadError(null)
    try {
      const now = new Date()
      const currentTodayStr = toLocalDateStr(now)
      const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)
      const tomorrowStr = toLocalDateStr(tomorrow)

      const [
        ov,
        subs,
        sem,
        hols,
        focus,
        chapters,
        dayRecs,
        holToday,
        holTmrw,
        tSlots,
        tmSlots,
        tOccs,
        tmOccs,
        tmAtt,
        evs,
        tks,
        condonationData,
      ] = await Promise.all([
        window.api.attendance.getOverallStats(),
        window.api.attendance.getSubjectStats(),
        window.api.semester.getActive(),
        window.api.holidays.getAll(),
        window.api.chapters.getFocusList(3),
        window.api.chapters.getAllForActiveSemester(),
        window.api.attendance.getByDate(currentTodayStr),
        window.api.holidays.isHoliday(currentTodayStr),
        window.api.holidays.isHoliday(tomorrowStr),
        window.api.timetable.getEffectiveForDate(currentTodayStr),
        window.api.timetable.getEffectiveForDate(tomorrowStr),
        window.api.occurrences.getByDate(currentTodayStr),
        window.api.occurrences.getByDate(tomorrowStr),
        window.api.attendance.getByDate(tomorrowStr),
        window.api.events.getAll(),
        window.api.tasks.getAll(),
        window.api.condonation.getAll(),
      ])
      if (!mountedRef.current || reqId !== reqIdRef.current) return

      const mapMarked = (recs: DayAttendanceSlot[]) => {
        const m = new Map<string, AttendanceStatus>()
        for (const rec of recs) {
          if (rec.status === null) continue
          if (rec.slot_id !== null) m.set(`slot-${rec.slot_id}`, rec.status)
          else if (rec.occurrence_id !== null && rec.occurrence_id !== undefined) {
            m.set(`occ-${rec.occurrence_id}`, rec.status)
          }
        }
        return m
      }

      todayRef.current = currentTodayStr
      setTodayStr(currentTodayStr)
      setNowMinutes(getNowMinutes(now))
      setOverall(ov)
      setSubjects(subs)
      setSemester(sem)
      setHolidays(hols)
      setFocusChapters(
        focus
          .filter((ch) => ch.rating !== null && ch.rating <= 3)
          .sort((a, b) => (a.rating ?? 99) - (b.rating ?? 99))
      )
      setAllChapters(chapters)
      setTodayRecords(dayRecs)
      setTodayHoliday(holToday)
      setTomorrowHoliday(holTmrw)
      setTodaySlots(tSlots)
      setTomorrowSlots(tmSlots)
      setTodayOccurrences(tOccs)
      setTomorrowOccurrences(tmOccs)
      setTodayMarked(mapMarked(dayRecs))
      setTomorrowMarked(mapMarked(tmAtt))
      setEvents(evs)
      setTasks(tks)
      setPendingCondonationsCount(
        condonationData.adjustments.filter((a) => a.approval_status === 'pending').length
      )
      setLoadError(null)
    } catch (err) {
      if (mountedRef.current && reqId === reqIdRef.current) {
        setLoadError(err instanceof Error ? err.message : 'Failed to load dashboard data')
      }
    } finally {
      if (mountedRef.current && reqId === reqIdRef.current) {
        setLoading(false)
      }
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    const onRefresh = () => {
      void load()
    }
    const onChaptersChanged = () => {
      if (skipNextChaptersEventRef.current) {
        skipNextChaptersEventRef.current = false
        return
      }
      void load()
    }
    const tickClock = () => {
      const now = new Date()
      setNowMinutes(getNowMinutes(now))
      const nowStr = toLocalDateStr(now)
      if (nowStr !== todayRef.current) {
        todayRef.current = nowStr
        setTodayStr(nowStr)
        void load()
      }
    }

    window.addEventListener('attendance-changed', onRefresh)
    window.addEventListener('condonation-changed', onRefresh)
    window.addEventListener('planner-changed', onRefresh)
    window.addEventListener('chapters-changed', onChaptersChanged)
    window.addEventListener('focus', tickClock)

    const timer = setInterval(tickClock, 30_000)

    return () => {
      window.removeEventListener('attendance-changed', onRefresh)
      window.removeEventListener('condonation-changed', onRefresh)
      window.removeEventListener('planner-changed', onRefresh)
      window.removeEventListener('chapters-changed', onChaptersChanged)
      window.removeEventListener('focus', tickClock)
      clearInterval(timer)
    }
  }, [load])

  const handleChapterRatingChange = async (chapterId: number, nextRating: number | null) => {
    setUpdatingChapterId(chapterId)
    try {
      await window.api.chapters.setRating(chapterId, nextRating)
      if (nextRating === null) {
        toast('Cleared chapter rating — moved back to Not started')
      } else if (nextRating >= 4) {
        toast('Marked comfortable — removed from focus list', 'success')
      }
      skipNextChaptersEventRef.current = true
      window.dispatchEvent(new CustomEvent('chapters-changed'))
      await load()
    } catch {
      toast('Failed to update chapter rating', 'error')
    } finally {
      if (mountedRef.current) {
        setUpdatingChapterId(null)
      }
    }
  }

  const chapterSummaryBySubject = useMemo(() => {
    const map = new Map<number, { total: number; started: number; focus: number }>()
    for (const ch of allChapters) {
      const entry = map.get(ch.subject_id) ?? { total: 0, started: 0, focus: 0 }
      entry.total += 1
      if (ch.rating !== null) {
        entry.started += 1
        if (ch.rating <= 3) {
          entry.focus += 1
        }
      }
      map.set(ch.subject_id, entry)
    }
    return map
  }, [allChapters])

  const hasAnyStartedChapter = useMemo(
    () => allChapters.some((ch) => ch.rating !== null),
    [allChapters]
  )

  const semesterProgress = (() => {
    if (!semester) return null
    const workingDays = Array.isArray(semester.working_days)
      ? semester.working_days
      : (JSON.parse(semester.working_days as unknown as string) as Semester['working_days'])

    const totalWorkingDays = countWorkingDays(
      semester.start_date,
      semester.end_date,
      workingDays,
      holidays
    )

    const notStartedYet = todayStr < semester.start_date
    const startsInDays = notStartedYet
      ? Math.max(
          1,
          Math.round(
            (parseLocalDate(semester.start_date).getTime() - parseLocalDate(todayStr).getTime()) /
              86_400_000
          )
        )
      : 0

    const elapsed = notStartedYet
      ? 0
      : countWorkingDays(
          semester.start_date,
          todayStr > semester.end_date ? semester.end_date : todayStr,
          workingDays,
          holidays
        )

    const daysPerWeek = workingDays.length
    const totalWeeks = daysPerWeek > 0 ? Math.ceil(totalWorkingDays / daysPerWeek) : 0
    const currentWeek =
      notStartedYet || daysPerWeek === 0
        ? 0
        : Math.max(1, Math.ceil(elapsed / daysPerWeek))

    const progressPct =
      totalWorkingDays > 0 ? Math.min(100, (elapsed / totalWorkingDays) * 100) : 0

    return {
      totalWeeks,
      currentWeek,
      progressPct,
      elapsed,
      totalWorkingDays,
      notStartedYet,
      startsInDays,
      mustAttend: overall?.lecturesNeeded ?? 0,
      canMiss: overall?.safeBunks === -1 ? -1 : Math.max(0, overall?.safeBunks ?? 0),
    }
  })()

  if (loading) {
    return (
      <div className="flex items-center justify-center h-full text-sm text-slate-500 dark:text-slate-400">
        Loading…
      </div>
    )
  }

  if (loadError && !overall && !semester && subjects.length === 0) {
    return (
      <div className="p-6 max-w-5xl mx-auto">
        <div className="card p-6 text-center max-w-md mx-auto mt-8">
          <div className="w-10 h-10 rounded-xl bg-red-50 text-red-600 ring-1 ring-inset ring-red-200/70 dark:bg-red-500/15 dark:text-red-400 dark:ring-red-500/20 flex items-center justify-center mx-auto mb-3">
            <IconAlertTriangle size={20} />
          </div>
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Could not load dashboard
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 mb-4 break-words">
            {loadError}
          </p>
          <button
            type="button"
            onClick={() => {
              setLoading(true)
              void load()
            }}
            className="btn-primary text-xs"
          >
            <IconRefresh size={13} />
            Retry
          </button>
        </div>
      </div>
    )
  }

  const reqPct = semester?.requirement ?? 75

  const handleActivateTracking = async (runBackfill: boolean) => {
    if (!semester || activatingTracking) return
    setActivatingTracking(true)
    try {
      const res = await window.api.semester.activateTracking(semester.id, runBackfill)
      if (runBackfill) {
        toast(
          res.markedCount > 0
            ? `Tracking activated — backfilled ${res.markedCount} past class${
                res.markedCount !== 1 ? 'es' : ''
              } as present`
            : 'Tracking activated from semester start',
          'success'
        )
      } else {
        toast('Tracking activated from today — past dates kept unmarked', 'success')
      }
      window.dispatchEvent(new CustomEvent('attendance-changed'))
      await load()
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to activate tracking', 'error')
    } finally {
      if (mountedRef.current) {
        setActivatingTracking(false)
      }
    }
  }

  const pctColor = (pct: number, req: number) =>
    pct + 1e-9 >= req
      ? 'text-emerald-600 dark:text-emerald-400'
      : pct + 1e-9 >= req - 10
      ? 'text-amber-600 dark:text-amber-400'
      : 'text-red-600 dark:text-red-400'

  return (
    <div className="p-6 max-w-5xl mx-auto space-y-6">
      {semester?.auto_backfill_pending === 1 && (
        <div className="rounded-xl border border-amber-200 dark:border-amber-500/30 bg-amber-50 dark:bg-amber-500/10 px-4 py-3.5 flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <div className="text-sm font-semibold text-amber-900 dark:text-amber-200">
              Historical attendance tracking is paused
            </div>
            <p className="text-xs text-amber-800 dark:text-amber-300 leading-relaxed">
              Auto-attendance has not started marking classes yet so you can finish setting up
              subjects, weekly timetable slots, and holidays first. Choose whether to backfill past
              dates once ready, or start cleanly from today without touching past dates.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 flex-shrink-0">
            <button
              type="button"
              onClick={() => navigate('/academics/timetable')}
              className="btn-secondary text-xs py-1.5 px-3"
            >
              Open Timetable
            </button>
            <button
              type="button"
              disabled={activatingTracking}
              onClick={() => void handleActivateTracking(false)}
              className="btn-secondary text-xs py-1.5 px-3"
            >
              Start from Today (No Backfill)
            </button>
            <button
              type="button"
              disabled={activatingTracking}
              onClick={() => void handleActivateTracking(true)}
              className="btn-primary text-xs py-1.5 px-3"
            >
              {activatingTracking ? 'Activating…' : 'Backfill History & Start'}
            </button>
          </div>
        </div>
      )}
      {loadError && (
        <div className="rounded-xl border border-red-200 dark:border-red-500/30 bg-red-50 dark:bg-red-500/10 px-4 py-3 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs text-red-700 dark:text-red-300 min-w-0">
            <IconAlertTriangle size={15} className="flex-shrink-0" />
            <span className="truncate">{loadError}</span>
          </div>
          <button
            type="button"
            onClick={() => void load()}
            className="btn-secondary text-xs py-1 px-2.5 flex-shrink-0"
          >
            <IconRefresh size={12} />
            Retry
          </button>
        </div>
      )}
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Dashboard
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
            {semester?.name ?? 'Active Semester'}
          </p>
        </div>
        {semester && (
          <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-indigo-50 dark:bg-indigo-500/15 border border-indigo-200/70 dark:border-indigo-500/20 text-xs font-medium text-[#4f46e5] dark:text-indigo-300 tabular-nums">
            <IconTarget size={13} />
            <span>Target {reqPct}%</span>
          </div>
        )}
      </div>

      {/* Top Hero Summary: Overall Ring + Bento Stats + Semester Progress */}
      {(overall || semesterProgress) && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {overall && (
            <div className="card lg:col-span-7 flex flex-col justify-between gap-4 p-5">
              <div className="flex items-center gap-5">
                <AttendanceRing percentage={overall.percentage} requirement={reqPct} />
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                    Overall Attendance
                  </div>
                  <div
                    className={`text-3xl font-bold tabular-nums tracking-tight mt-0.5 ${pctColor(
                      overall.percentage,
                      reqPct
                    )}`}
                  >
                    {overall.percentage.toFixed(1)}%
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 mt-1 tabular-nums flex flex-wrap items-center gap-2">
                    <span>
                      {overall.totalLectures === 0
                        ? '0 counted classes yet (starts at 100% until first class is recorded)'
                        : `${overall.attended} attended out of ${overall.totalLectures} counted classes`}
                    </span>
                    {(overall.condonedCount ?? 0) > 0 && overall.adjustedPercentage !== undefined && (
                      <span className="badge bg-indigo-50 text-indigo-700 border border-indigo-200/70 dark:bg-indigo-500/15 dark:text-indigo-300 dark:border-indigo-500/25 text-[11px]">
                        Adjusted: {overall.adjustedPercentage.toFixed(1)}% (+
                        {overall.condonedCount} condoned)
                      </span>
                    )}
                  </div>
                </div>
              </div>

              {/* 4 Bento Stat Tiles */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div className="rounded-xl bg-slate-50 dark:bg-[#0b0d12] border border-slate-200/70 dark:border-white/[0.06] px-3 py-2.5">
                  <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    Attended
                  </div>
                  <div className="text-lg font-bold tabular-nums text-slate-900 dark:text-slate-100 mt-0.5">
                    {overall.attended}
                  </div>
                </div>

                <div className="rounded-xl bg-slate-50 dark:bg-[#0b0d12] border border-slate-200/70 dark:border-white/[0.06] px-3 py-2.5">
                  <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    Missed
                  </div>
                  <div className="text-lg font-bold tabular-nums text-slate-900 dark:text-slate-100 mt-0.5">
                    {overall.missed}
                  </div>
                </div>

                <div className="rounded-xl bg-slate-50 dark:bg-[#0b0d12] border border-slate-200/70 dark:border-white/[0.06] px-3 py-2.5">
                  <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    Safe Bunks
                  </div>
                  <div
                    className={`text-lg font-bold tabular-nums mt-0.5 ${
                      overall.safeBunks > 0 || overall.safeBunks === -1
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-slate-900 dark:text-slate-100'
                    }`}
                  >
                    {overall.safeBunks === -1 ? '∞' : overall.safeBunks}
                  </div>
                </div>

                <div className="rounded-xl bg-slate-50 dark:bg-[#0b0d12] border border-slate-200/70 dark:border-white/[0.06] px-3 py-2.5">
                  <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    Needed
                  </div>
                  <div
                    className={`text-lg font-bold tabular-nums mt-0.5 ${
                      overall.lecturesNeeded > 0 || overall.lecturesNeeded === -1
                        ? 'text-red-600 dark:text-red-400'
                        : 'text-emerald-600 dark:text-emerald-400'
                    }`}
                  >
                    {overall.lecturesNeeded === -1 ? '∞' : overall.lecturesNeeded}
                  </div>
                </div>
              </div>
            </div>
          )}

          {semesterProgress && (
            <div className="card lg:col-span-5 flex flex-col justify-between p-5">
              <div>
                <div className="flex items-center justify-between gap-2 mb-3">
                  <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Semester Progress
                  </span>
                  <span className="text-xs font-medium text-[#4f46e5] dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-500/15 px-2 py-0.5 rounded-md tabular-nums">
                    {semesterProgress.notStartedYet
                      ? `Starts in ${semesterProgress.startsInDays} day${
                          semesterProgress.startsInDays !== 1 ? 's' : ''
                        }`
                      : `Week ${semesterProgress.currentWeek} of ${semesterProgress.totalWeeks}`}
                  </span>
                </div>

                <div className="h-2 bg-slate-100 dark:bg-[#1a1f2e] rounded-full overflow-hidden mb-2.5">
                  <div
                    className="h-2 bg-[#4f46e5] dark:bg-[#6366f1] rounded-full transition-all duration-500"
                    style={{ width: `${semesterProgress.progressPct}%` }}
                  />
                </div>

                <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                  <span>{semesterProgress.elapsed} working days done</span>
                  <span>
                    {Math.max(0, semesterProgress.totalWorkingDays - semesterProgress.elapsed)}{' '}
                    remaining
                  </span>
                </div>

                {overall && overall.totalLectures > 0 && (
                  <div className="mt-3.5 pt-3.5 border-t border-slate-100 dark:border-white/[0.06] text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                    {semesterProgress.mustAttend === -1 ? (
                      <span className="text-red-600 dark:text-red-400 font-medium">
                        100% target cannot be recovered mathematically after a missed lecture.
                      </span>
                    ) : semesterProgress.mustAttend > 0 ? (
                      <span>
                        Attend at least{' '}
                        <strong className="text-red-600 dark:text-red-400 tabular-nums">
                          {semesterProgress.mustAttend}
                        </strong>{' '}
                        more consecutive lecture
                        {semesterProgress.mustAttend !== 1 ? 's' : ''} to reach{' '}
                        <strong className="text-slate-800 dark:text-slate-200">{reqPct}%</strong>.
                      </span>
                    ) : semesterProgress.canMiss === -1 ? (
                      <span>
                        On track above{' '}
                        <strong className="text-slate-800 dark:text-slate-200">{reqPct}%</strong> —
                        unlimited safe bunks remaining.
                      </span>
                    ) : (
                      <span>
                        On track above{' '}
                        <strong className="text-slate-800 dark:text-slate-200">{reqPct}%</strong> —
                        you can safely skip{' '}
                        <strong className="text-emerald-600 dark:text-emerald-400 tabular-nums">
                          {semesterProgress.canMiss}
                        </strong>{' '}
                        more lecture{semesterProgress.canMiss !== 1 ? 's' : ''}.
                      </span>
                    )}
                  </div>
                )}
              </div>

              {pendingCondonationsCount > 0 && (
                <button
                  type="button"
                  onClick={() => navigate('/academics/adjustments')}
                  className="mt-4 w-full flex items-center justify-between px-3 py-2 rounded-xl bg-amber-50 dark:bg-amber-500/10 border border-amber-200/80 dark:border-amber-500/25 hover:border-amber-300 dark:hover:border-amber-500/40 transition-colors text-left"
                >
                  <span className="text-xs font-medium text-amber-800 dark:text-amber-300">
                    {pendingCondonationsCount} condonation request
                    {pendingCondonationsCount !== 1 ? 's' : ''} pending review
                  </span>
                  <span className="text-xs font-semibold text-amber-700 dark:text-amber-300">
                    Review →
                  </span>
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {/* Daily Operating Workspace: Schedule & Intelligence (left) + Approaching & Open Tasks (right) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <div className="lg:col-span-7 space-y-5">
          <DashboardTodayPanel
            today={todayStr}
            nowMinutes={nowMinutes}
            records={todayRecords}
            isHoliday={todayHoliday}
            onOpenAddOccurrence={() => setAddOccOpen(true)}
          />

          <DashboardAttendanceIntelligence
            semester={semester}
            subjects={subjects}
            nowMinutes={nowMinutes}
            todaySlots={todaySlots}
            tomorrowSlots={tomorrowSlots}
            todayOccurrences={todayOccurrences}
            tomorrowOccurrences={tomorrowOccurrences}
            todayMarked={todayMarked}
            tomorrowMarked={tomorrowMarked}
            todayHoliday={todayHoliday}
            tomorrowHoliday={tomorrowHoliday}
          />
        </div>

        <div className="lg:col-span-5">
          <DashboardPlannerStrip
            todayStr={todayStr}
            events={events}
            tasks={tasks}
            onOpenAddEvent={() => setAddEventOpen(true)}
            onChanged={() => void load()}
          />
        </div>
      </div>

      {/* Chapters to Pay Attention To */}
      <section aria-labelledby="focus-chapters-heading">
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-2">
            <IconFlame size={15} className="text-amber-500" />
            <h2
              id="focus-chapters-heading"
              className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider"
            >
              Chapters to Pay Attention To
            </h2>
            {focusChapters.length > 0 && (
              <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-amber-100/80 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300 tabular-nums">
                {focusChapters.length}
              </span>
            )}
          </div>
          <span className="text-xs text-slate-500 dark:text-slate-400">
            Started chapters rated 1–3/5
          </span>
        </div>

        {focusChapters.length === 0 ? (
          <div className="card p-5 flex items-center justify-between gap-4 border-dashed">
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-xl bg-slate-100 dark:bg-[#1a1f2e] text-slate-500 dark:text-slate-400 flex items-center justify-center flex-shrink-0">
                {hasAnyStartedChapter ? (
                  <IconSparkles size={17} className="text-emerald-500" />
                ) : (
                  <IconBookMarked size={17} className="text-[#4f46e5] dark:text-indigo-400" />
                )}
              </div>
              <div>
                <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
                  {hasAnyStartedChapter
                    ? 'All started chapters are 4–5/5 comfortable — nothing urgent right now'
                    : 'No chapters started yet — rate chapters inside a subject when you begin studying them'}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {hasAnyStartedChapter
                    ? 'Any chapter rated 1–3/5 will automatically appear here for quick revision.'
                    : 'Unrated chapters stay hidden until you assign a 1–5 comfort rating.'}
                </p>
              </div>
            </div>
            {subjects.length > 0 && (
              <button
                type="button"
                onClick={() => navigate('/academics')}
                className="btn-secondary text-xs flex-shrink-0"
              >
                Open Subjects
              </button>
            )}
          </div>
        ) : (
          <div className="space-y-2.5">
            {focusChapters.map((ch) => {
              const meta = getChapterRatingMeta(ch.rating)
              return (
                <div
                  key={ch.id}
                  className="card px-4 py-3.5 flex flex-col md:flex-row md:items-center justify-between gap-3 hover:border-slate-300 dark:hover:border-white/[0.14] transition-colors"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {ch.name}
                      </span>
                      <button
                        type="button"
                        onClick={() => navigate(`/subjects/${ch.subject_id}`)}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-medium bg-indigo-50 text-[#4f46e5] hover:bg-indigo-100 dark:bg-indigo-500/15 dark:text-indigo-300 dark:hover:bg-indigo-500/25 transition-colors"
                      >
                        {ch.subject_name}
                      </button>
                      {meta && (
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-medium border ${meta.pillClass}`}
                        >
                          {meta.shortLabel}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex-shrink-0">
                    <ChapterRatingControl
                      compact
                      value={ch.rating}
                      disabled={updatingChapterId === ch.id}
                      onChange={(next) => void handleChapterRatingChange(ch.id, next)}
                    />
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </section>

      {/* Subject Health Grid */}
      {subjects.length === 0 ? (
        !loadError && (
          <div className="border border-dashed border-slate-200 dark:border-white/[0.1] rounded-xl p-8 text-center bg-white/50 dark:bg-[#13161f]/40">
            <p className="text-sm text-slate-500 dark:text-slate-400">No subjects yet.</p>
            <button
              type="button"
              onClick={() => navigate('/academics')}
              className="mt-3 text-sm font-medium text-[#4f46e5] dark:text-indigo-400 hover:underline"
            >
              Add subjects →
            </button>
          </div>
        )
      ) : (
        <section>
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider">
              Subjects ({subjects.length})
            </h2>
            <button
              type="button"
              onClick={() => navigate('/academics')}
              className="text-xs font-medium text-[#4f46e5] dark:text-indigo-400 hover:underline"
            >
              Manage subjects →
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {subjects.map((s) => (
              <SubjectCard
                key={s.subject.id}
                stats={s}
                requirement={s.requirement ?? reqPct}
                chapterSummary={chapterSummaryBySubject.get(s.subject.id)}
                onClick={() => navigate(`/subjects/${s.subject.id}`)}
              />
            ))}
          </div>
        </section>
      )}

      <AddOccurrenceModal
        open={addOccOpen}
        defaultDate={todayStr}
        onClose={() => setAddOccOpen(false)}
        onCreated={() => void load()}
      />
      <AddEventModal
        open={addEventOpen}
        defaultDate={todayStr}
        onClose={() => setAddEventOpen(false)}
        onSaved={() => void load()}
      />
    </div>
  )
}

function SubjectCard({
  stats,
  requirement,
  chapterSummary,
  onClick,
}: {
  stats: SubjectStats
  requirement: number
  chapterSummary?: { total: number; started: number; focus: number }
  onClick: () => void
}) {
  const { subject, percentage, present, absent, total, safeBunks, lecturesNeeded, status } = stats
  const statusColors = {
    green: {
      bar: 'bg-emerald-500',
      text: 'text-emerald-600 dark:text-emerald-400',
      badge: 'status-green',
    },
    yellow: {
      bar: 'bg-amber-500',
      text: 'text-amber-600 dark:text-amber-400',
      badge: 'status-yellow',
    },
    red: {
      bar: 'bg-red-500',
      text: 'text-red-600 dark:text-red-400',
      badge: 'status-red',
    },
  }
  const c = statusColors[status]

  const pillLabel =
    total === 0
      ? 'No classes yet'
      : status === 'green'
      ? safeBunks === -1
        ? '∞ safe bunks'
        : `${safeBunks} safe bunk${safeBunks !== 1 ? 's' : ''}`
      : lecturesNeeded === -1
      ? '100% unreachable'
      : `Need ${lecturesNeeded} more`

  const chapterBadge = (() => {
    if (!chapterSummary || chapterSummary.total === 0) {
      return {
        text: 'No chapters yet',
        cls: 'text-slate-500 dark:text-slate-400 bg-slate-100/80 dark:bg-[#1a1f2e]',
      }
    }
    if (chapterSummary.started === 0) {
      return {
        text: `${chapterSummary.total} ch · not started`,
        cls: 'text-slate-600 dark:text-slate-400 bg-slate-100 dark:bg-[#1a1f2e]',
      }
    }
    if (chapterSummary.focus > 0) {
      return {
        text: `${chapterSummary.focus} need focus · ${chapterSummary.started} started`,
        cls: 'text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-500/15',
      }
    }
    return {
      text: `${chapterSummary.started} started · comfortable`,
      cls: 'text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-500/15',
    }
  })()

  const shortComponents = (stats.componentStats ?? []).filter((comp) => {
    if (comp.total <= 0) return false
    const compReq = comp.requirement ?? requirement
    return (
      comp.status === 'red' ||
      comp.status === 'yellow' ||
      (compReq > 0 && comp.percentage + 1e-9 < compReq)
    )
  })

  return (
    <button
      type="button"
      onClick={onClick}
      className="card text-left w-full hover:-translate-y-0.5 hover:border-indigo-300/70 dark:hover:border-indigo-500/35 hover:shadow-md hover:shadow-slate-900/[0.04] dark:hover:bg-[#1a1f2e]/70 transition-all block group"
    >
      <div className="flex items-start justify-between gap-3 mb-3">
        <div className="min-w-0">
          <div className="font-semibold text-sm text-slate-900 dark:text-slate-100 truncate group-hover:text-[#4f46e5] dark:group-hover:text-indigo-400 transition-colors">
            {subject.name}
          </div>
          <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
            {present}P · {absent}A · {total} total
          </div>
        </div>
        <div className={`text-right flex-shrink-0`}>
          <div className={`text-lg font-bold tabular-nums ${c.text}`}>
            {percentage.toFixed(1)}%
          </div>
          {(stats.condonedCount ?? 0) > 0 && stats.adjustedPercentage !== undefined && (
            <div className="text-[11px] font-medium text-indigo-600 dark:text-indigo-400 tabular-nums">
              Adj: {stats.adjustedPercentage.toFixed(1)}%
            </div>
          )}
        </div>
      </div>

      <div className="h-1.5 bg-slate-100 dark:bg-[#1a1f2e] rounded-full overflow-hidden mb-3">
        <div
          className={`h-1.5 ${c.bar} rounded-full transition-all duration-300`}
          style={{ width: `${Math.min(100, percentage)}%` }}
        />
      </div>

      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-1.5 flex-wrap">
          <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${c.badge}`}>
            {pillLabel}
          </span>
          <span className={`text-[11px] px-2 py-0.5 rounded-full font-medium ${chapterBadge.cls}`}>
            {chapterBadge.text}
          </span>
          {shortComponents.map((comp) => {
            const compReq = comp.requirement ?? requirement
            const badgeCls = comp.status === 'red' ? 'status-red' : 'status-yellow'
            return (
              <span
                key={comp.type}
                className={`inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full font-medium tabular-nums ${badgeCls}`}
              >
                <IconAlertTriangle size={11} />
                {comp.type} {comp.percentage.toFixed(0)}% (&lt; {compReq}%)
              </span>
            )
          })}
        </div>
        <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
          Req. {requirement}%
        </span>
      </div>
    </button>
  )
}
