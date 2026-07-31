import React, { useEffect, useState, useCallback } from 'react'
import type { TimetableSlot, SubjectStats, Semester, DayOfWeek } from '../../shared/types'

const DAY_NAMES: Record<number, DayOfWeek> = {
  0: 'Sun', 1: 'Mon', 2: 'Tue', 3: 'Wed', 4: 'Thu', 5: 'Fri', 6: 'Sat',
}

function fmt12(hhmm: string) {
  const [h, m] = hhmm.split(':').map(Number)
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`
}

function getVerdict(
  currentPresent: number,
  currentTotal: number,
  requirement: number
): { verdict: 'safe' | 'caution' | 'must'; afterPct: number } {
  const newTotal = currentTotal + 1
  const afterPct = newTotal > 0 ? (currentPresent / newTotal) * 100 : 100
  const req = requirement
  const verdict: 'safe' | 'caution' | 'must' =
    afterPct >= req ? 'safe' : afterPct >= req - 10 ? 'caution' : 'must'
  return { verdict, afterPct }
}

const VERDICT_CONFIG = {
  safe: { icon: '✅', label: 'Safe to skip', className: 'bg-[#dcfce7] text-[#16a34a]' },
  caution: { icon: '⚠️', label: 'Better attend', className: 'bg-[#fef9c3] text-[#ca8a04]' },
  must: { icon: '❌', label: 'Must attend', className: 'bg-[#fee2e2] text-[#dc2626]' },
}

export default function CanIBunk() {
  const [todaySlots, setTodaySlots] = useState<TimetableSlot[]>([])
  const [tomorrowSlots, setTomorrowSlots] = useState<TimetableSlot[]>([])
  const [subjectStats, setSubjectStats] = useState<SubjectStats[]>([])
  const [semester, setSemester] = useState<Semester | null>(null)
  const [todayHoliday, setTodayHoliday] = useState(false)
  const [tomorrowHoliday, setTomorrowHoliday] = useState(false)
  const [loading, setLoading] = useState(true)

  const load = useCallback(async () => {
    const now = new Date()
    const tomorrow = new Date(now)
    tomorrow.setDate(tomorrow.getDate() + 1)

    const todayDay = DAY_NAMES[now.getDay()]
    const tomorrowDay = DAY_NAMES[tomorrow.getDay()]

    const todayStr = now.toISOString().slice(0, 10)
    const tomorrowStr = tomorrow.toISOString().slice(0, 10)

    const [today, tmrw, stats, sem, holToday, holTmrw] = await Promise.all([
      window.api.timetable.getByDay(todayDay),
      window.api.timetable.getByDay(tomorrowDay),
      window.api.attendance.getSubjectStats(),
      window.api.semester.getActive(),
      window.api.holidays.isHoliday(todayStr),
      window.api.holidays.isHoliday(tomorrowStr),
    ])

    // Filter today's slots to only show remaining (not yet ended)
    const nowMinutes = now.getHours() * 60 + now.getMinutes()
    const remainingToday = today.filter((s) => {
      const [h, m] = s.end_time.split(':').map(Number)
      return h * 60 + m > nowMinutes
    })

    setTodaySlots(remainingToday)
    setTomorrowSlots(tmrw)
    setSubjectStats(stats)
    setSemester(sem)
    setTodayHoliday(holToday)
    setTomorrowHoliday(holTmrw)
    setLoading(false)
  }, [])

  useEffect(() => { load() }, [load])

  const req = semester?.requirement ?? 75

  const getStats = (subjectId: number): SubjectStats | undefined =>
    subjectStats.find((s) => s.subject.id === subjectId)

  if (loading) return <div className="flex items-center justify-center h-full text-sm text-[#9b9b9b]">Loading…</div>

  return (
    <div className="p-6 max-w-2xl mx-auto">
      <h1 className="text-xl font-semibold text-[#1a1a1a] dark:text-[#e5e5e5] mb-1">Can I Bunk?</h1>
      <p className="text-sm text-[#9b9b9b] mb-6">
        Based on your current attendance (req. {req}%)
      </p>

      {/* Today's remaining */}
      <Section title="Today's Remaining Classes">
        {todayHoliday ? (
          <HolidayNote />
        ) : todaySlots.length === 0 ? (
          <EmptyNote text="No more classes today." />
        ) : (
          todaySlots.map((slot) => {
            const stats = getStats(slot.subject_id)
            if (!stats) return null
            const { verdict, afterPct } = getVerdict(stats.present, stats.total, req)
            return (
              <VerdictRow key={slot.id} slot={slot} verdict={verdict} currentPct={stats.percentage} afterPct={afterPct} />
            )
          })
        )}
      </Section>

      {/* Tomorrow */}
      <Section title="Tomorrow's Classes">
        {tomorrowHoliday ? (
          <HolidayNote />
        ) : tomorrowSlots.length === 0 ? (
          <EmptyNote text="No classes scheduled tomorrow." />
        ) : (
          tomorrowSlots.map((slot) => {
            const stats = getStats(slot.subject_id)
            if (!stats) return null
            const { verdict, afterPct } = getVerdict(stats.present, stats.total, req)
            return (
              <VerdictRow key={slot.id} slot={slot} verdict={verdict} currentPct={stats.percentage} afterPct={afterPct} />
            )
          })
        )}
      </Section>
    </div>
  )
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="mb-6">
      <h2 className="text-xs font-medium text-[#9b9b9b] uppercase tracking-wide mb-3">{title}</h2>
      <div className="space-y-2">{children}</div>
    </div>
  )
}

function HolidayNote() {
  return (
    <div className="bg-[#fef9c3] text-[#ca8a04] rounded-lg px-4 py-3 text-sm">
      🏖 Holiday — no classes.
    </div>
  )
}

function EmptyNote({ text }: { text: string }) {
  return <p className="text-sm text-[#9b9b9b]">{text}</p>
}

function VerdictRow({
  slot,
  verdict,
  currentPct,
  afterPct,
}: {
  slot: TimetableSlot
  verdict: 'safe' | 'caution' | 'must'
  currentPct: number
  afterPct: number
}) {
  const cfg = VERDICT_CONFIG[verdict]

  return (
    <div className="flex items-center gap-3 border border-[#e9e9e7] dark:border-[#2a2a2a] rounded-lg px-4 py-3">
      <div className="text-xs text-[#9b9b9b] w-28 flex-shrink-0 tabular-nums">
        {fmt12(slot.start_time)} – {fmt12(slot.end_time)}
      </div>
      <div className="flex-1 min-w-0">
        <div className="text-sm font-medium text-[#1a1a1a] dark:text-[#e5e5e5] truncate">
          {slot.subject_name}
        </div>
        <div className="text-xs text-[#9b9b9b]">
          Now {currentPct.toFixed(1)}% → {afterPct.toFixed(1)}% if missed
        </div>
      </div>
      <div className={`text-xs px-2.5 py-1 rounded-full font-medium ${cfg.className}`}>
        {cfg.icon} {cfg.label}
      </div>
    </div>
  )
}
