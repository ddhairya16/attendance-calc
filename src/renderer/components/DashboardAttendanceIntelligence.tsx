import React, { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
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
import { IconAlertTriangle, IconCheck, IconShieldCheck, IconX } from './Icons'

function fmt12(hhmm: string) {
  const [h, m] = hhmm.split(':').map(Number)
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`
}

type SimClassItem = {
  key: string
  subject_id: number
  subject_name?: string
  type: ComponentType
  start_time: string
  end_time: string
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

const VERDICT_CONFIG = {
  safe: { Icon: IconCheck, label: 'Safe to skip', className: 'status-green' },
  caution: { Icon: IconAlertTriangle, label: 'Better attend', className: 'status-yellow' },
  must: { Icon: IconX, label: 'Must attend', className: 'status-red' },
}

const RECORDED_STATUS_BADGE: Record<AttendanceStatus, { label: string; className: string }> = {
  present: { label: 'Marked: Present', className: 'status-green' },
  absent: { label: 'Marked: Absent', className: 'status-red' },
  cancelled: {
    label: 'Marked: Cancelled',
    className: 'bg-slate-100 text-slate-600 dark:bg-[#1a1f2e] dark:text-slate-400',
  },
  holiday: { label: 'Marked: Holiday', className: 'status-yellow' },
}

interface DashboardAttendanceIntelligenceProps {
  semester: Semester | null
  subjects: SubjectStats[]
  nowMinutes: number
  todaySlots: TimetableSlot[]
  tomorrowSlots: TimetableSlot[]
  todayOccurrences: ClassOccurrence[]
  tomorrowOccurrences: ClassOccurrence[]
  todayMarked: Map<string, AttendanceStatus>
  tomorrowMarked: Map<string, AttendanceStatus>
  todayHoliday: boolean
  tomorrowHoliday: boolean
}

export default function DashboardAttendanceIntelligence({
  semester,
  subjects,
  nowMinutes,
  todaySlots,
  tomorrowSlots,
  todayOccurrences,
  tomorrowOccurrences,
  todayMarked,
  tomorrowMarked,
  todayHoliday,
  tomorrowHoliday,
}: DashboardAttendanceIntelligenceProps) {
  const navigate = useNavigate()
  const [dayTab, setDayTab] = useState<'today' | 'tomorrow'>('today')

  const defaultReq = semester?.requirement ?? 75

  // Surface any subject OR individual component below requirement / borderline
  const componentRisks = useMemo(() => {
    const risks: Array<{
      subjectId: number
      subjectName: string
      componentType: ComponentType | 'Subject'
      percentage: number
      requirement: number
      lecturesNeeded: number
      adjustedPercentage?: number
      condonedCount?: number
      severity: 'red' | 'yellow'
      overallIsGreen: boolean
    }> = []

    for (const s of subjects) {
      const subReq = s.requirement ?? defaultReq
      const comps = s.componentStats ?? []
      let addedCompRisk = false

      for (const comp of comps) {
        if (comp.total <= 0) continue
        const compReq = comp.requirement ?? subReq
        if (comp.status === 'red' || comp.status === 'yellow' || (compReq > 0 && comp.percentage + 1e-9 < compReq)) {
          addedCompRisk = true
          risks.push({
            subjectId: s.subject.id,
            subjectName: s.subject.name,
            componentType: comp.type,
            percentage: comp.percentage,
            requirement: compReq,
            lecturesNeeded: comp.lecturesNeeded ?? 0,
            adjustedPercentage: comp.adjustedPercentage,
            condonedCount: comp.condonedCount,
            severity: comp.status === 'red' ? 'red' : 'yellow',
            overallIsGreen: s.status === 'green',
          })
        }
      }

      if (!addedCompRisk && s.total > 0 && s.status !== 'green') {
        risks.push({
          subjectId: s.subject.id,
          subjectName: s.subject.name,
          componentType: 'Subject',
          percentage: s.percentage,
          requirement: subReq,
          lecturesNeeded: s.lecturesNeeded,
          adjustedPercentage: s.adjustedPercentage,
          condonedCount: s.condonedCount,
          severity: s.status,
          overallIsGreen: false,
        })
      }
    }

    risks.sort((a, b) => {
      if (a.severity !== b.severity) return a.severity === 'red' ? -1 : 1
      return a.percentage - b.percentage
    })
    return risks
  }, [subjects, defaultReq])

  const { simulatedToday, simulatedTomorrow, todayContextLabel, tomorrowContextLabel } = useMemo(() => {
    const now = new Date()
    const tmrw = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)
    const todayStr = toLocalDateStr(now)
    const tomorrowStr = toLocalDateStr(tmrw)
    const workingDays = semester
      ? Array.isArray(semester.working_days)
        ? semester.working_days
        : JSON.parse(semester.working_days as unknown as string)
      : []

    const isTodayValid = !!semester && todayStr >= semester.start_date && todayStr <= semester.end_date
    const isTmrwValid = !!semester && tomorrowStr >= semester.start_date && tomorrowStr <= semester.end_date
    const isTodayWorking = workingDays.includes(getLocalDayOfWeek(now))
    const isTmrwWorking = workingDays.includes(getLocalDayOfWeek(tmrw))

    const toSlotItem = (s: TimetableSlot): SimClassItem => ({
      key: `slot-${s.id}`,
      subject_id: s.subject_id,
      subject_name: s.subject_name,
      type: s.type,
      start_time: s.start_time,
      end_time: s.end_time,
    })

    const toOccItem = (o: ClassOccurrence): SimClassItem => ({
      key: `occ-${o.id}`,
      subject_id: o.subject_id,
      subject_name: o.subject_name,
      type: o.slot_type,
      start_time: o.start_time,
      end_time: o.end_time,
      occurrence_kind: o.kind,
    })

    const remainingToday: SimClassItem[] = [
      ...(isTodayValid && isTodayWorking && !todayHoliday ? todaySlots.map(toSlotItem) : []),
      ...(isTodayValid ? todayOccurrences.map(toOccItem) : []),
    ]
      .filter((s) => {
        const [h, m] = s.end_time.split(':').map(Number)
        return h * 60 + m > nowMinutes
      })
      .sort((a, b) => a.start_time.localeCompare(b.start_time))

    const upcomingTmrw: SimClassItem[] = [
      ...(isTmrwValid && isTmrwWorking && !tomorrowHoliday ? tomorrowSlots.map(toSlotItem) : []),
      ...(isTmrwValid ? tomorrowOccurrences.map(toOccItem) : []),
    ].sort((a, b) => a.start_time.localeCompare(b.start_time))

    const subjectMap = new Map<number, SubjectStats['subject']>()
    const running = new Map<string, { present: number; total: number; initialTotal: number }>()

    for (const s of subjects) {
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
          results.push({ kind: 'marked', item, recordedStatus })
          continue
        }
        const subject = subjectMap.get(item.subject_id)
        if (!subject) continue
        const compKey = `${item.subject_id}:${item.type}`
        const cur = running.get(compKey) ?? { present: 0, total: 0, initialTotal: 0 }
        const targetReq = resolveComponentRequirement(defaultReq, subject, item.type)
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

    const tLabel = !isTodayValid
      ? 'Today is outside active semester dates.'
      : todayHoliday && remainingToday.length === 0
      ? 'Holiday today — no classes scheduled.'
      : !isTodayWorking && remainingToday.length === 0
      ? 'Today is a non-working day.'
      : 'No remaining classes today.'

    const tmLabel = !isTmrwValid
      ? 'Tomorrow is outside active semester dates.'
      : tomorrowHoliday && upcomingTmrw.length === 0
      ? 'Holiday tomorrow — no classes scheduled.'
      : !isTmrwWorking && upcomingTmrw.length === 0
      ? 'Tomorrow is a non-working day.'
      : 'No classes scheduled tomorrow.'

    return {
      simulatedToday: simulateList(remainingToday, todayMarked),
      simulatedTomorrow: simulateList(upcomingTmrw, tomorrowMarked),
      todayContextLabel: tLabel,
      tomorrowContextLabel: tmLabel,
    }
  }, [
    semester,
    subjects,
    nowMinutes,
    todaySlots,
    tomorrowSlots,
    todayOccurrences,
    tomorrowOccurrences,
    todayMarked,
    tomorrowMarked,
    todayHoliday,
    tomorrowHoliday,
    defaultReq,
  ])

  const activeRows = dayTab === 'today' ? simulatedToday : simulatedTomorrow
  const emptyLabel = dayTab === 'today' ? todayContextLabel : tomorrowContextLabel

  return (
    <section
      id="attendance-intelligence"
      className="card p-0 overflow-hidden"
      aria-labelledby="attendance-intelligence-heading"
    >
      <div className="px-4 py-3.5 border-b border-slate-100 dark:border-white/[0.06] flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <IconShieldCheck size={16} className="text-[#4f46e5] dark:text-indigo-400" />
          <div>
            <h2
              id="attendance-intelligence-heading"
              className="text-sm font-semibold text-slate-900 dark:text-slate-100"
            >
              Attendance Intelligence &amp; Skip Impact
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Component-aware skip simulation &amp; shortage alerts
            </p>
          </div>
        </div>

        <div className="flex rounded-lg overflow-hidden border border-slate-200 dark:border-white/[0.1]">
          <button
            type="button"
            onClick={() => setDayTab('today')}
            className={`px-2.5 py-1 text-xs font-medium border-r border-slate-200 dark:border-white/[0.1] ${
              dayTab === 'today'
                ? 'bg-[#4f46e5] dark:bg-[#6366f1] text-white'
                : 'bg-white dark:bg-[#13161f] text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-[#1a1f2e]'
            }`}
          >
            Remaining Today ({simulatedToday.length})
          </button>
          <button
            type="button"
            onClick={() => setDayTab('tomorrow')}
            className={`px-2.5 py-1 text-xs font-medium ${
              dayTab === 'tomorrow'
                ? 'bg-[#4f46e5] dark:bg-[#6366f1] text-white'
                : 'bg-white dark:bg-[#13161f] text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-[#1a1f2e]'
            }`}
          >
            Tomorrow ({simulatedTomorrow.length})
          </button>
        </div>
      </div>

      {/* Risk Callouts */}
      {componentRisks.length > 0 && (
        <div className="px-4 py-3 bg-amber-50/70 dark:bg-amber-500/[0.08] border-b border-amber-200/70 dark:border-amber-500/20 space-y-1.5">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-amber-800 dark:text-amber-300 flex items-center gap-1.5">
            <IconAlertTriangle size={12} />
            Attendance Attention Needed ({componentRisks.length})
          </div>
          <div className="flex flex-wrap gap-1.5">
            {componentRisks.map((r) => (
              <button
                key={`${r.subjectId}-${r.componentType}`}
                type="button"
                onClick={() => navigate(`/subjects/${r.subjectId}`)}
                className={`text-left text-xs px-2.5 py-1 rounded-lg border transition-colors ${
                  r.severity === 'red'
                    ? 'bg-red-50 border-red-200 text-red-800 dark:bg-red-500/15 dark:border-red-500/30 dark:text-red-200'
                    : 'bg-white border-amber-200 text-amber-900 dark:bg-[#13161f] dark:border-amber-500/30 dark:text-amber-200'
                }`}
              >
                <span className="font-semibold">{r.subjectName}</span>
                {r.componentType !== 'Subject' ? ` · ${r.componentType}` : ''}:{' '}
                <span className="tabular-nums font-bold">{r.percentage.toFixed(1)}%</span>
                <span className="text-[11px] opacity-80"> (req {r.requirement}%)</span>
                {r.condonedCount && r.adjustedPercentage !== undefined ? (
                  <span className="text-[11px] text-indigo-700 dark:text-indigo-300 ml-1 tabular-nums">
                    · Adj {r.adjustedPercentage.toFixed(1)}%
                  </span>
                ) : null}
                {r.overallIsGreen && (
                  <span className="ml-1 text-[10px] underline">Overall green</span>
                )}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Simulation Rows */}
      <div className="p-4">
        {activeRows.length === 0 ? (
          <div className="border border-dashed border-slate-200 dark:border-white/[0.1] rounded-xl p-5 text-center text-xs text-slate-500 dark:text-slate-400">
            {emptyLabel}
          </div>
        ) : (
          <div className="space-y-2">
            {activeRows.map((entry) => {
              const { item } = entry
              if (entry.kind === 'marked') {
                const badge = RECORDED_STATUS_BADGE[entry.recordedStatus]
                return (
                  <div
                    key={item.key}
                    className="rounded-xl border border-slate-200/80 dark:border-white/[0.08] px-3.5 py-2.5 flex items-center justify-between gap-3 opacity-80"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate">
                          {item.subject_name}
                        </span>
                        <span className="text-[11px] px-1.5 py-0.5 rounded bg-slate-100 dark:bg-[#1a1f2e] text-slate-500 dark:text-slate-400">
                          {item.type}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
                        {fmt12(item.start_time)} – {fmt12(item.end_time)} · Excluded from skip simulation
                      </div>
                    </div>
                    <span className={`text-[11px] px-2 py-0.5 rounded-full font-medium flex-shrink-0 ${badge.className}`}>
                      {badge.label}
                    </span>
                  </div>
                )
              }

              const cfg = VERDICT_CONFIG[entry.verdict]
              const VerdictIcon = cfg.Icon
              return (
                <div
                  key={item.key}
                  className="rounded-xl border border-slate-200/80 dark:border-white/[0.08] px-3.5 py-2.5 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {item.subject_name}
                      </span>
                      <span className="text-[11px] px-1.5 py-0.5 rounded bg-slate-100 dark:bg-[#1a1f2e] text-slate-500 dark:text-slate-400">
                        {item.type}
                      </span>
                      {item.occurrence_kind && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 uppercase">
                          {item.occurrence_kind}
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
                      {fmt12(item.start_time)} – {fmt12(item.end_time)} ·{' '}
                      {entry.noRecordsYet
                        ? `No records yet → ${entry.afterPct.toFixed(1)}% if skipped (target ${entry.targetReq}%)`
                        : `${entry.beforePct.toFixed(1)}% → ${entry.afterPct.toFixed(
                            1
                          )}% if skipped (target ${entry.targetReq}%)`}
                    </div>
                  </div>
                  <span
                    className={`inline-flex items-center gap-1 text-[11px] px-2.5 py-1 rounded-full font-medium flex-shrink-0 ${cfg.className}`}
                  >
                    <VerdictIcon size={12} />
                    {cfg.label}
                  </span>
                </div>
              )
            })}
          </div>
        )}
      </div>
    </section>
  )
}
