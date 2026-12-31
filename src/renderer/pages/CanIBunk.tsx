import React, { useEffect, useState, useCallback, useRef } from 'react'
import { getLocalDayOfWeek, toLocalDateStr } from '../../shared/dateUtils'
import { resolveComponentRequirement, whatIfMiss } from '../../shared/attendanceMath'
import type {
  AttendanceStatus,
  ClassOccurrence,
  ComponentType,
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

type SimClassItem = {
  key: string
  subject_id: number
  subject_name?: string
  type: ComponentType
  start_time: string
  end_time: string
  slot_id: number | null
  occurrence_id: number | null
  occurrence_kind?: ClassOccurrence['kind']
}

type BunkRowItem =
  | {
      kind: 'unmarked'
      item: SimClassItem
      verdict: 'safe' | 'caution' | 'must'
      beforePct: number
      afterPct: number
      targetReq: number
      noRecordsYet: boolean
    }
  | {
      kind: 'marked'
      item: SimClassItem
      recordedStatus: AttendanceStatus
    }

export default function CanIBunk() {
  const [todayItems, setTodayItems] = useState<SimClassItem[]>([])
  const [tomorrowItems, setTomorrowItems] = useState<SimClassItem[]>([])
  const [todayMarked, setTodayMarked] = useState<Map<string, AttendanceStatus>>(new Map())
  const [tomorrowMarked, setTomorrowMarked] = useState<Map<string, AttendanceStatus>>(new Map())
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
  const [loadError, setLoadError] = useState<string | null>(null)
  const todayStrRef = useRef(toLocalDateStr(new Date()))

  const load = useCallback(async () => {
    setLoadError(null)
    try {
      const now = new Date()
      const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)

      const todayDay = getLocalDayOfWeek(now)
      const tomorrowDay = getLocalDayOfWeek(tomorrow)

      const todayStr = toLocalDateStr(now)
      const tomorrowStr = toLocalDateStr(tomorrow)
      todayStrRef.current = todayStr

      const [
        today,
        tmrw,
        todayOccs,
        tmrwOccs,
        todayAttendance,
        tmrwAttendance,
        stats,
        sem,
        holToday,
        holTmrw,
      ] = await Promise.all([
        window.api.timetable.getEffectiveForDate(todayStr),
        window.api.timetable.getEffectiveForDate(tomorrowStr),
        window.api.occurrences.getByDate(todayStr),
        window.api.occurrences.getByDate(tomorrowStr),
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

      const toSlotItem = (s: TimetableSlot): SimClassItem => ({
        key: `slot-${s.id}`,
        subject_id: s.subject_id,
        subject_name: s.subject_name,
        type: s.type,
        start_time: s.start_time,
        end_time: s.end_time,
        slot_id: s.id,
        occurrence_id: null,
      })

      const toOccItem = (o: ClassOccurrence): SimClassItem => ({
        key: `occ-${o.id}`,
        subject_id: o.subject_id,
        subject_name: o.subject_name,
        type: o.slot_type,
        start_time: o.start_time,
        end_time: o.end_time,
        slot_id: null,
        occurrence_id: o.id,
        occurrence_kind: o.kind,
      })

      const combinedToday: SimClassItem[] = [
        ...(isTodayValid && isTodayWorking && !holToday ? today.map(toSlotItem) : []),
        ...(isTodayValid ? todayOccs.map(toOccItem) : []),
      ].sort((a, b) => a.start_time.localeCompare(b.start_time))

      const combinedTmrw: SimClassItem[] = [
        ...(isTmrwValid && isTmrwWorking && !holTmrw ? tmrw.map(toSlotItem) : []),
        ...(isTmrwValid ? tmrwOccs.map(toOccItem) : []),
      ].sort((a, b) => a.start_time.localeCompare(b.start_time))

      const tMarked = new Map<string, AttendanceStatus>()
      for (const rec of todayAttendance) {
        if (rec.status === null) continue
        if (rec.slot_id !== null) tMarked.set(`slot-${rec.slot_id}`, rec.status)
        else if (rec.occurrence_id !== null && rec.occurrence_id !== undefined) {
          tMarked.set(`occ-${rec.occurrence_id}`, rec.status)
        }
      }

      const tmMarked = new Map<string, AttendanceStatus>()
      for (const rec of tmrwAttendance) {
        if (rec.status === null) continue
        if (rec.slot_id !== null) tmMarked.set(`slot-${rec.slot_id}`, rec.status)
        else if (rec.occurrence_id !== null && rec.occurrence_id !== undefined) {
          tmMarked.set(`occ-${rec.occurrence_id}`, rec.status)
        }
      }

      setNowMinutes(getNowMinutes(now))
      setTodayItems(combinedToday)
      setTomorrowItems(combinedTmrw)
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
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to load bunk planner'
      setLoadError(message)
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

  const remainingTodayItems = todayItems.filter((s) => {
    const [h, m] = s.end_time.split(':').map(Number)
    return h * 60 + m > nowMinutes
  })

  // Cumulative simulation at the component level (${subject_id}:${type}) across unmarked Today's remaining -> Tomorrow's classes
  const { simulatedToday, simulatedTomorrow } = (() => {
    const subjectMap = new Map<number, SubjectStats['subject']>()
    const running = new Map<
      string,
      {
        present: number
        total: number
        initialTotal: number
      }
    >()
    for (const s of subjectStats) {
      subjectMap.set(s.subject.id, s.subject)
      for (const comp of s.componentStats ?? []) {
        running.set(`${s.subject.id}:${comp.type}`, {
          present: comp.present,
          total: comp.total,
          initialTotal: comp.total,
        })
      }
    }

    const simulateList = (
      list: SimClassItem[],
      markedMap: Map<string, AttendanceStatus>
    ): BunkRowItem[] => {
      const results: BunkRowItem[] = []
      for (const item of list) {
        const recordedStatus = markedMap.get(item.key) ?? null
        if (recordedStatus !== null) {
          results.push({
            kind: 'marked',
            item,
            recordedStatus,
          })
          continue
        }

        const subject = subjectMap.get(item.subject_id)
        if (!subject) continue
        const compKey = `${item.subject_id}:${item.type}`
        const cur = running.get(compKey) ?? { present: 0, total: 0, initialTotal: 0 }
        const targetReq = resolveComponentRequirement(req, subject, item.type)
        const beforePct = cur.total > 0 ? (cur.present / cur.total) * 100 : 100
        const sim = whatIfMiss(cur.present, cur.total, 1, targetReq)
        results.push({
          kind: 'unmarked',
          item,
          verdict: sim.verdict,
          beforePct,
          afterPct: sim.resultPct,
          targetReq,
          noRecordsYet: cur.initialTotal === 0,
        })
        running.set(compKey, {
          present: cur.present,
          total: cur.total + 1,
          initialTotal: cur.initialTotal,
        })
      }
      return results
    }

    const simToday = simulateList(remainingTodayItems, todayMarked)
    const simTomorrow = simulateList(tomorrowItems, tomorrowMarked)
    return { simulatedToday: simToday, simulatedTomorrow: simTomorrow }
  })()

  if (loading) {
    return (
      <div className="flex items-center justify-center h-full text-sm text-slate-500 dark:text-slate-400">
        Loading…
      </div>
    )
  }

  if (loadError) {
    return (
      <div className="p-6 max-w-2xl mx-auto">
        <div className="card border-red-200 dark:border-red-500/30 p-5 flex items-start gap-3">
          <IconAlertTriangle size={18} className="text-red-600 dark:text-red-400 flex-shrink-0 mt-0.5" />
          <div className="flex-1 min-w-0">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Could not load bunk planner
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 break-words">
              {loadError}
            </p>
            <button
              type="button"
              onClick={() => {
                setLoading(true)
                void load()
              }}
              className="btn-primary mt-3 text-xs"
            >
              Retry
            </button>
          </div>
        </div>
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
          Cumulative component impact for unmarked classes (default req. {req}%)
        </p>
      </div>

      {/* Today's remaining */}
      <Section title="Today's Remaining Classes">
        {!todayInBounds ? (
          <EmptyNote text="Today is outside the active semester dates." />
        ) : todayHoliday && simulatedToday.length === 0 ? (
          <HolidayNote />
        ) : !todayWorking && simulatedToday.length === 0 ? (
          <EmptyNote text="Today is a non-working day." />
        ) : simulatedToday.length === 0 ? (
          <EmptyNote text="No remaining classes today." />
        ) : (
          simulatedToday.map((entry) => <VerdictRow key={entry.item.key} entry={entry} />)
        )}
      </Section>

      {/* Tomorrow */}
      <Section title="Tomorrow's Classes">
        {!tomorrowInBounds ? (
          <EmptyNote text="Tomorrow is outside the active semester dates." />
        ) : tomorrowHoliday && simulatedTomorrow.length === 0 ? (
          <HolidayNote />
        ) : !tomorrowWorking && simulatedTomorrow.length === 0 ? (
          <EmptyNote text="Tomorrow is a non-working day." />
        ) : simulatedTomorrow.length === 0 ? (
          <EmptyNote text="No classes scheduled tomorrow." />
        ) : (
          simulatedTomorrow.map((entry) => <VerdictRow key={entry.item.key} entry={entry} />)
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

function VerdictRow({ entry }: { entry: BunkRowItem }) {
  const { item } = entry

  if (entry.kind === 'marked') {
    const badge = RECORDED_STATUS_BADGE[entry.recordedStatus]
    return (
      <div className="card px-4 py-3.5 flex items-center gap-3 opacity-80">
        <div className="text-xs text-slate-500 dark:text-slate-400 w-32 flex-shrink-0 tabular-nums">
          {fmt12(item.start_time)} – {fmt12(item.end_time)}
        </div>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2">
            <span className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
              {item.subject_name}
            </span>
            <span className="text-[11px] px-1.5 py-0.5 rounded bg-slate-100 dark:bg-[#1a1f2e] text-slate-500 dark:text-slate-400 flex-shrink-0">
              {item.type}
            </span>
            {item.occurrence_kind && (
              <span className="text-[10px] px-1.5 py-0.5 rounded bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 uppercase">
                {item.occurrence_kind}
              </span>
            )}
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

  const { verdict, beforePct, afterPct, targetReq, noRecordsYet } = entry
  const cfg = VERDICT_CONFIG[verdict]
  const VerdictIcon = cfg.Icon

  return (
    <div className="card px-4 py-3.5 flex items-center gap-3">
      <div className="text-xs text-slate-500 dark:text-slate-400 w-32 flex-shrink-0 tabular-nums">
        {fmt12(item.start_time)} – {fmt12(item.end_time)}
      </div>
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2">
          <span className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
            {item.subject_name}
          </span>
          <span className="text-[11px] px-1.5 py-0.5 rounded bg-slate-100 dark:bg-[#1a1f2e] text-slate-500 dark:text-slate-400 flex-shrink-0">
            {item.type}
          </span>
          {item.occurrence_kind && (
            <span className="text-[10px] px-1.5 py-0.5 rounded bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 uppercase">
              {item.occurrence_kind}
            </span>
          )}
        </div>
        <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
          {noRecordsYet
            ? `No classes recorded yet · ${afterPct.toFixed(1)}% if skipped (${item.type}, target ${targetReq}%)`
            : `${beforePct.toFixed(1)}% → ${afterPct.toFixed(1)}% if skipped (${item.type}, target ${targetReq}%)`}
        </div>
      </div>
      <div className={`inline-flex items-center gap-1.5 text-xs px-2.5 py-1 rounded-full font-medium flex-shrink-0 ${cfg.className}`}>
        <VerdictIcon size={13} />
        {cfg.label}
      </div>
    </div>
  )
}
