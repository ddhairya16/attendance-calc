import React, { useEffect, useState, useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import type { SubjectStats, OverallStats, Semester } from '../../shared/types'

function toDateStr(d: Date) {
  return d.toISOString().slice(0, 10)
}

/**
 * Counts working days between two dates (inclusive), skipping weekends not in workingDays.
 */
function countWorkingDays(start: Date, end: Date, workingDays: string[]): number {
  const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
  let count = 0
  const cur = new Date(start)
  cur.setHours(0, 0, 0, 0)
  const endD = new Date(end)
  endD.setHours(0, 0, 0, 0)
  while (cur <= endD) {
    if (workingDays.includes(DAY_NAMES[cur.getDay()])) count++
    cur.setDate(cur.getDate() + 1)
  }
  return count
}

function StatusDot({ status }: { status: 'green' | 'yellow' | 'red' }) {
  const colors = { green: 'bg-[#16a34a]', yellow: 'bg-[#ca8a04]', red: 'bg-[#dc2626]' }
  return <span className={`inline-block w-2 h-2 rounded-full ${colors[status]}`} />
}

function Stat({ label, value, sub }: { label: string; value: string | number; sub?: string }) {
  return (
    <div>
      <div className="text-2xl font-semibold text-[#1a1a1a] dark:text-[#e5e5e5] tabular-nums">{value}</div>
      <div className="text-xs text-[#9b9b9b] mt-0.5">{label}</div>
      {sub && <div className="text-xs text-[#6b6b6b] mt-0.5">{sub}</div>}
    </div>
  )
}

export default function Dashboard() {
  const navigate = useNavigate()
  const [overall, setOverall] = useState<OverallStats | null>(null)
  const [subjects, setSubjects] = useState<SubjectStats[]>([])
  const [semester, setSemester] = useState<Semester | null>(null)
  const [loading, setLoading] = useState(true)

  const load = useCallback(async () => {
    const [ov, subs, sem] = await Promise.all([
      window.api.attendance.getOverallStats(),
      window.api.attendance.getSubjectStats(),
      window.api.semester.getActive(),
    ])
    setOverall(ov)
    setSubjects(subs)
    setSemester(sem)
    setLoading(false)
  }, [])

  useEffect(() => {
    load()
  }, [load])

  useEffect(() => {
    const onRefresh = () => load()
    window.addEventListener('attendance-changed', onRefresh)
    return () => window.removeEventListener('attendance-changed', onRefresh)
  }, [load])

  // --- Semester progress calculation ---
  const semesterProgress = (() => {
    if (!semester) return null
    const workingDays = Array.isArray(semester.working_days)
      ? semester.working_days
      : JSON.parse(semester.working_days as unknown as string)
    const start = new Date(semester.start_date)
    const end = new Date(semester.end_date)
    const today = new Date()

    const totalWorkingDays = countWorkingDays(start, end, workingDays)
    const elapsed = countWorkingDays(start, today < start ? start : today > end ? end : today, workingDays)

    const totalWeeks = Math.ceil(totalWorkingDays / workingDays.length)
    const currentWeek = Math.ceil(elapsed / workingDays.length)

    // Estimate lectures from attendance data
    const completedLectures = (overall?.attended ?? 0) + (overall?.missed ?? 0)
    const totalLectures = overall?.totalLectures ?? 0

    const req = (semester.requirement ?? 75) / 100
    const present = overall?.attended ?? 0

    // How many lectures we need to attend from here to reach requirement
    // (present + x) / (totalLectures + x) = req  → simplify for x
    const mustAttend = totalLectures > 0
      ? Math.max(0, Math.ceil(req * totalLectures - present))
      : 0
    const canMiss = Math.max(0, overall?.safeBunks ?? 0)

    const progressPct = totalWorkingDays > 0 ? Math.min(100, (elapsed / totalWorkingDays) * 100) : 0

    return { totalWeeks, currentWeek, progressPct, elapsed, totalWorkingDays, mustAttend, canMiss }
  })()

  if (loading) {
    return (
      <div className="flex items-center justify-center h-full text-sm text-[#9b9b9b]">
        Loading…
      </div>
    )
  }

  const pctColor = (pct: number, req: number) =>
    pct >= req ? 'text-[#16a34a]' : pct >= req - 10 ? 'text-[#ca8a04]' : 'text-[#dc2626]'

  const reqPct = semester?.requirement ?? 75

  return (
    <div className="p-6 max-w-4xl mx-auto">
      {/* Page header */}
      <div className="mb-6">
        <h1 className="text-xl font-semibold text-[#1a1a1a] dark:text-[#e5e5e5]">Dashboard</h1>
        <p className="text-sm text-[#9b9b9b] mt-0.5">{semester?.name ?? ''}</p>
      </div>

      {/* ── Semester Progress Bar ── */}
      {semesterProgress && (
        <div className="border border-[#e9e9e7] dark:border-[#2a2a2a] rounded-lg p-4 mb-5">
          <div className="flex items-center justify-between mb-2">
            <span className="text-sm font-medium text-[#1a1a1a] dark:text-[#e5e5e5]">
              Semester Progress
            </span>
            <span className="text-xs text-[#9b9b9b]">
              Week {semesterProgress.currentWeek} of {semesterProgress.totalWeeks}
            </span>
          </div>
          {/* Bar */}
          <div className="h-2 bg-[#f0f0ee] dark:bg-[#2a2a2a] rounded-full overflow-hidden mb-3">
            <div
              className="h-2 bg-[#2563eb] rounded-full transition-all duration-500"
              style={{ width: `${semesterProgress.progressPct}%` }}
            />
          </div>
          <div className="flex items-center justify-between text-xs text-[#6b6b6b]">
            <span>{semesterProgress.elapsed} working days completed</span>
            <span>{semesterProgress.totalWorkingDays - semesterProgress.elapsed} remaining</span>
          </div>
          {overall && overall.totalLectures > 0 && (
            <div className="mt-3 pt-3 border-t border-[#e9e9e7] dark:border-[#2a2a2a] text-xs text-[#6b6b6b] space-y-0.5">
              <div>
                To finish above <strong>{reqPct}%</strong>, attend at least{' '}
                <strong className="text-[#1a1a1a] dark:text-[#e5e5e5]">
                  {semesterProgress.mustAttend}
                </strong>{' '}
                more lectures.
              </div>
              <div>
                You may safely miss{' '}
                <strong className={semesterProgress.canMiss > 0 ? 'text-[#16a34a]' : 'text-[#dc2626]'}>
                  {semesterProgress.canMiss}
                </strong>{' '}
                more.
              </div>
            </div>
          )}
        </div>
      )}

      {/* ── Overall Stats ── */}
      {overall && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-px bg-[#e9e9e7] dark:bg-[#2a2a2a] rounded-lg overflow-hidden mb-5 border border-[#e9e9e7] dark:border-[#2a2a2a]">
          {[
            {
              label: 'Overall',
              value: `${overall.percentage.toFixed(1)}%`,
              sub: `Req. ${reqPct}%`,
              color: pctColor(overall.percentage, reqPct),
            },
            { label: 'Safe bunks', value: overall.safeBunks, sub: 'remaining', color: '' },
            { label: 'Attended', value: overall.attended, sub: 'lectures', color: '' },
            { label: 'Missed', value: overall.missed, sub: 'lectures', color: '' },
          ].map((s) => (
            <div
              key={s.label}
              className="bg-white dark:bg-[#191919] px-5 py-4"
            >
              <div className={`text-2xl font-semibold tabular-nums ${s.color || 'text-[#1a1a1a] dark:text-[#e5e5e5]'}`}>
                {s.value}
              </div>
              <div className="text-xs text-[#9b9b9b] mt-0.5">{s.label}</div>
              {s.sub && <div className="text-xs text-[#6b6b6b] mt-0.5">{s.sub}</div>}
            </div>
          ))}
        </div>
      )}

      {/* ── Can I Bunk shortcut ── */}
      <button
        onClick={() => navigate('/bunk')}
        className="w-full border border-[#e9e9e7] dark:border-[#2a2a2a] rounded-lg px-4 py-3 mb-5
                   flex items-center justify-between text-sm hover:bg-[#f7f7f5] dark:hover:bg-[#252525]
                   transition-colors text-left"
      >
        <span className="text-[#1a1a1a] dark:text-[#e5e5e5] font-medium">Can I skip tomorrow?</span>
        <span className="text-[#2563eb] text-xs">View →</span>
      </button>

      {/* ── Subject Cards ── */}
      {subjects.length === 0 ? (
        <div className="border border-dashed border-[#e9e9e7] dark:border-[#2a2a2a] rounded-lg p-8 text-center">
          <p className="text-sm text-[#9b9b9b]">No subjects yet.</p>
          <button
            onClick={() => navigate('/subjects')}
            className="mt-3 text-sm text-[#2563eb] hover:underline"
          >
            Add subjects →
          </button>
        </div>
      ) : (
        <div>
          <h2 className="text-sm font-medium text-[#9b9b9b] uppercase tracking-wide mb-3">
            Subjects
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {subjects.map((s) => (
              <SubjectCard key={s.subject.id} stats={s} requirement={reqPct} onClick={() => navigate(`/subjects/${s.subject.id}`)} />
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

function SubjectCard({
  stats,
  requirement,
  onClick,
}: {
  stats: SubjectStats
  requirement: number
  onClick: () => void
}) {
  const { subject, percentage, present, absent, total, safeBunks, status } = stats
  const statusColors = {
    green: { bar: 'bg-[#16a34a]', text: 'text-[#16a34a]', bg: 'bg-[#dcfce7]' },
    yellow: { bar: 'bg-[#ca8a04]', text: 'text-[#ca8a04]', bg: 'bg-[#fef9c3]' },
    red: { bar: 'bg-[#dc2626]', text: 'text-[#dc2626]', bg: 'bg-[#fee2e2]' },
  }
  const c = statusColors[status]

  return (
    <button
      onClick={onClick}
      className="border border-[#e9e9e7] dark:border-[#2a2a2a] rounded-lg p-4 text-left
                 hover:bg-[#f7f7f5] dark:hover:bg-[#252525] transition-colors block w-full"
    >
      <div className="flex items-start justify-between mb-3">
        <div>
          <div className="font-medium text-sm text-[#1a1a1a] dark:text-[#e5e5e5]">{subject.name}</div>
          <div className="text-xs text-[#9b9b9b] mt-0.5">
            {present}P / {absent}A / {total} total
          </div>
        </div>
        <div className={`text-lg font-semibold tabular-nums ${c.text}`}>
          {percentage.toFixed(1)}%
        </div>
      </div>

      {/* Mini progress bar */}
      <div className="h-1.5 bg-[#f0f0ee] dark:bg-[#2a2a2a] rounded-full overflow-hidden mb-3">
        <div
          className={`h-1.5 ${c.bar} rounded-full transition-all`}
          style={{ width: `${Math.min(100, percentage)}%` }}
        />
      </div>

      <div className="flex items-center justify-between">
        <div className={`text-xs px-2 py-0.5 rounded-full ${c.bg} ${c.text} font-medium`}>
          {status === 'green'
            ? `${safeBunks} safe bunk${safeBunks !== 1 ? 's' : ''}`
            : status === 'yellow'
            ? 'Borderline'
            : 'Critical'}
        </div>
        <div className="text-xs text-[#9b9b9b]">Req. {requirement}%</div>
      </div>
    </button>
  )
}
