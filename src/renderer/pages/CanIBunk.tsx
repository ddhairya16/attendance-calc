import React, { useEffect, useState, useCallback, useRef } from 'react'
import { getLocalDayOfWeek, toLocalDateStr } from '../../shared/dateUtils'
import { whatIfMiss } from '../../shared/attendanceMath'
import type {
  AttendanceStatus,
  Semester,
  SubjectStats,
  TimetableSlot,
} from '../../shared/types'
import { toast } from '../components/Toast'
import { IconCheck, IconAlertTriangle, IconX, IconCalendar } from '../components/Icons'

function fmt12(hhmm: string) {
  const [h, m] = hhmm.split(':').map(Number)
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`
}

function getNowMinutes(d: Date): number {
  return d.getHours() * 60 + d.getMinutes()
}

const VERDICT_CONFIG = {
  safe: {
    Icon: IconCheck,
    label: 'Safe to skip',
    className: 'status-green',
  },
  caution: {
    Icon: IconAlertTriangle,
    label: 'Better attend',
    className: 'status-yellow',
  },
  must: {
    Icon: IconX,
    label: 'Must attend',
    className: 'status-red',
  },
}

const RECORDED_STATUS_BADGE: Record<AttendanceStatus, { label: string; className: string }> = {
  present: { label: 'Already marked: Present', className: 'status-green' },
  absent: { label: 'Already marked: Absent', className: 'status-red' },
  cancelled: {
    label: 'Already marked: Cancelled',
    className: 'bg-slate-100 text-slate-600 dark:bg-[#1a1f2e] dark:text-slate-400',
  },
  holiday: { label: 'Already marked: Holiday', className: 'status-yellow' },
}

type BunkRowItem =
  | {
      kind: 'unmarked'
      slot: TimetableSlot
      verdict: 'safe' | 'caution' | 'must'
      beforePct: number
      afterPct: number
      noRecordsYet: boolean
    }
  | {
      kind: 'marked'
      slot: TimetableSlot
      recordedStatus: AttendanceStatus
    }

export default function CanIBunk() {
  const [todaySlots, setTodaySlots] = useState<TimetableSlot[]>([])
  const [tomorrowSlots, setTomorrowSlots] = useState<TimetableSlot[]>([])
  const [todayMarked, setTodayMarked] = useState<Map<number, AttendanceStatus>>(new Map())
  const [tomorrowMarked, setTomorrowMarked] = useState<Map<number, AttendanceStatus>>(new Map())
  const [subjectStats, setSubjectStats] = useState<SubjectStats[]>([])
  const [semester, setSemester] = useState<Semester | null>(null)
  const [todayHoliday, setTodayHoliday] = useState(false)
  const [tomorrowHoliday, setTomorrowHoliday] = useState(false)
  const [todayInBounds, setTodayInBounds] = useState(true)
  const [tomorrowInBounds, setTomorrowInBounds] = useState(true)
  const [todayWorking, setTodayWorking] = useState(true)
  const [tomorrowWorking, setTomorrowWorking] = useState(true)
  const [nowMinutes, setNowMinutes] = useState(() => getNowMinutes(new Date()))
  const [loading, setLoading] = useState(true)
  const todayStrRef = useRef(toLocalDateStr(new Date()))

  const load = useCallback(async () => {
    try {
      const now = new Date()
      const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)

      const todayDay = getLocalDayOfWeek(now)
      const tomorrowDay = getLocalDayOfWeek(tomorrow)

      const todayStr = toLocalDateStr(now)
      const tomorrowStr = toLocalDateStr(tomorrow)
      todayStrRef.current = todayStr

      const [today, tmrw, todayAttendance, tmrwAttendance, stats, sem, holToday, holTmrw] =
        await Promise.all([
          window.api.timetable.getByDay(todayDay),
          window.api.timetable.getByDay(tomorrowDay),
          window.api.attendance.getByDate(todayStr),
          window.api.attendance.getByDate(tomorrowStr),
          window.api.attendance.getSubjectStats(),
          window.api.semester.getActive(),
          window.api.holidays.isHoliday(todayStr),
          window.api.holidays.isHoliday(tomorrowStr),
        ])

      const workingDays = sem
        ? Array.isArray(sem.working_days)
          ? sem.working_days
          : JSON.parse(sem.working_days as unknown as string)
        : []

      const isTodayValid =
        !!sem && todayStr >= sem.start_date && todayStr <= sem.end_date
      const isTmrwValid =
        !!sem && tomorrowStr >= sem.start_date && tomorrowStr <= sem.end_date

      const isTodayWorking = workingDays.includes(todayDay)
      const isTmrwWorking = workingDays.includes(tomorrowDay)

      const sortedToday =
        isTodayValid && isTodayWorking
          ? [...today].sort((a, b) => a.start_time.localeCompare(b.start_time))
          : []

      const sortedTmrw =
        isTmrwValid && isTmrwWorking
          ? [...tmrw].sort((a, b) => a.start_time.localeCompare(b.start_time))
          : []

      const tMarked = new Map<number, AttendanceStatus>()
      for (const rec of todayAttendance) {
        if (rec.status !== null) tMarked.set(rec.slot_id, rec.status)
      }

      const tmMarked = new Map<number, AttendanceStatus>()
      for (const rec of tmrwAttendance) {
        if (rec.status !== null) tmMarked.set(rec.slot_id, rec.status)
      }

      setNowMinutes(getNowMinutes(now))
      setTodaySlots(sortedToday)
      setTomorrowSlots(sortedTmrw)
      setTodayMarked(tMarked)
      setTomorrowMarked(tmMarked)
      setSubjectStats(stats)
      setSemester(sem)
      setTodayHoliday(holToday)
      setTomorrowHoliday(holTmrw)
      setTodayInBounds(isTodayValid)
      setTomorrowInBounds(isTmrwValid)
      setTodayWorking(isTodayWorking)
      setTomorrowWorking(isTmrwWorking)
    } catch {
      toast('Failed to load bunk planner', 'error')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    const onRefresh = () => {
      void load()
    }
    const tickClock = () => {
      const now = new Date()
      setNowMinutes(getNowMinutes(now))
      const currentStr = toLocalDateStr(now)
      if (currentStr !== todayStrRef.current) {
        todayStrRef.current = currentStr
        void load()
      }
    }

    window.addEventListener('attendance-changed', onRefresh)
    window.addEventListener('focus', tickClock)
    const timer = setInterval(tickClock, 60_000)

    return () => {
      window.removeEventListener('attendance-changed', onRefresh)
      window.removeEventListener('focus', tickClock)
      clearInterval(timer)
    }
  }, [load])

  const req = semester?.requirement ?? 75

  const remainingTodaySlots = todaySlots.filter((s) => {
    const [h, m] = s.end_time.split(':').map(Number)
    return h * 60 + m > nowMinutes
  })

  // Cumulative simulation across unmarked Today's remaining -> Tomorrow's classes
  const { simulatedToday, simulatedTomorrow } = (() => {
    const running = new Map<number, { present: number; total: number; initialTotal: number }>()
    for (const s of subjectStats) {
      running.set(s.subject.id, {
        present: s.present,
        total: s.total,
        initialTotal: s.total,
      })
    }

    const simulateList = (
      list: TimetableSlot[],
      markedMap: Map<number, AttendanceStatus>
    ): BunkRowItem[] => {
      const results: BunkRowItem[] = []
      for (const slot of list) {
        const recordedStatus = markedMap.get(slot.id) ?? null
        if (recordedStatus !== null) {
          results.push({
            kind: 'marked',
            slot,
            recordedStatus,
          })
          continue
        }

        const cur = running.get(slot.subject_id)
        if (!cur) continue
        const beforePct = cur.total > 0 ? (cur.present / cur.total) * 100 : 100
        const sim = whatIfMiss(cur.present, cur.total, 1, req)
        results.push({
          kind: 'unmarked',
          slot,
          verdict: sim.verdict,
          beforePct,
          afterPct: sim.resultPct,
          noRecordsYet: cur.initialTotal === 0,
        })
        running.set(slot.subject_id, {
          ...cur,
          total: cur.total + 1,
        })
      }
      return results
    }

    const simToday = todayHoliday ? [] : simulateList(remainingTodaySlots, todayMarked)
    const simTomorrow = tomorrowHoliday ? [] : simulateList(tomorrowSlots, tomorrowMarked)
    return { simulatedToday: simToday, simulatedTomorrow: simTomorrow }
  })()

  if (loading) {
    return (
      <div className="flex items-center justify-center h-full text-sm text-slate-500 dark:text-slate-400">
        Loading…
      </div>
    )
  }

  return (
    <div className="p-6 max-w-2xl mx-auto">
      <div className="mb-6">
        <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
          Can I Bunk?
        </h1>
        <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
          Cumulative impact for unmarked classes (req. {req}%)
        </p>
      </div>

      {/* Today's remaining */}
      <Section title="Today's Remaining Classes">
        {!todayInBounds ? (
          <EmptyNote text="Today is outside the active semester dates." />
        ) : todayHoliday ? (
          <HolidayNote />
        ) : !todayWorking ? (
          <EmptyNote text="Today is a non-working day." />
        ) : simulatedToday.length === 0 ? (
          <EmptyNote text="No remaining classes today." />
        ) : (
          simulatedToday.map((item) => <VerdictRow key={item.slot.id} item={item} />)
        )}
      </Section>

      {/* Tomorrow */}
      <Section title="Tomorrow's Classes">
        {!tomorrowInBounds ? (
          <EmptyNote text="Tomorrow is outside the active semester dates." />
        ) : tomorrowHoliday ? (
          <HolidayNote />
        ) : !tomorrowWorking ? (
          <EmptyNote text="Tomorrow is a non-working day." />
        ) : simulatedTomorrow.length === 0 ? (
          <EmptyNote text="No classes scheduled tomorrow." />
        ) : (
          simulatedTomorrow.map((item) => <VerdictRow key={item.slot.id} item={item} />)
        )}
      </Section>
    </div>
  )
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="mb-6">
      <h2 className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-3">
        {title}
      </h2>
      <div className="space-y-2.5">{children}</div>
    </div>
  )
}

function HolidayNote() {
  return (
    <div className="flex items-center gap-2.5 bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/20 text-amber-800 dark:text-amber-300 rounded-xl px-4 py-3 text-sm">
      <IconCalendar size={16} className="flex-shrink-0" />
      <span>Holiday — no classes scheduled.</span>
    </div>
  )
}

function EmptyNote({ text }: { text: string }) {
  return (
    <div className="border border-dashed border-slate-200 dark:border-white/[0.1] rounded-xl px-4 py-6 text-center text-sm text-slate-500 dark:text-slate-400 bg-white/50 dark:bg-[#13161f]/40">
      {text}
    </div>
  )
}

function VerdictRow({ item }: { item: BunkRowItem }) {
  const { slot } = item

  if (item.kind === 'marked') {
    const badge = RECORDED_STATUS_BADGE[item.recordedStatus]
    return (
      <div className="card px-4 py-3.5 flex items-center gap-3 opacity-80">
        <div className="text-xs text-slate-500 dark:text-slate-400 w-32 flex-shrink-0 tabular-nums">
          {fmt12(slot.start_time)} – {fmt12(slot.end_time)}
        </div>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2">
            <span className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
              {slot.subject_name}
            </span>
            <span className="text-[11px] px-1.5 py-0.5 rounded bg-slate-100 dark:bg-[#1a1f2e] text-slate-500 dark:text-slate-400 flex-shrink-0">
              {slot.type}
            </span>
          </div>
          <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Already recorded — excluded from skip simulation
          </div>
        </div>
        <div className={`text-xs px-2.5 py-1 rounded-full font-medium flex-shrink-0 ${badge.className}`}>
          {badge.label}
        </div>
      </div>
    )
  }

  const { verdict, beforePct, afterPct, noRecordsYet } = item
  const cfg = VERDICT_CONFIG[verdict]
  const VerdictIcon = cfg.Icon

  return (
    <div className="card px-4 py-3.5 flex items-center gap-3">
      <div className="text-xs text-slate-500 dark:text-slate-400 w-32 flex-shrink-0 tabular-nums">
        {fmt12(slot.start_time)} – {fmt12(slot.end_time)}
      </div>
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2">
          <span className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
            {slot.subject_name}
          </span>
          <span className="text-[11px] px-1.5 py-0.5 rounded bg-slate-100 dark:bg-[#1a1f2e] text-slate-500 dark:text-slate-400 flex-shrink-0">
            {slot.type}
          </span>
        </div>
        <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
          {noRecordsYet
            ? `No classes recorded yet · ${afterPct.toFixed(1)}% if skipped`
            : `${beforePct.toFixed(1)}% → ${afterPct.toFixed(1)}% if skipped`}
        </div>
      </div>
      <div className={`inline-flex items-center gap-1.5 text-xs px-2.5 py-1 rounded-full font-medium flex-shrink-0 ${cfg.className}`}>
        <VerdictIcon size={13} />
        {cfg.label}
      </div>
    </div>
  )
}
