import React, { useMemo } from 'react'
import { useNavigate } from 'react-router-dom'
import { addDaysToDateStr, parseLocalDate } from '../../shared/dateUtils'
import type { AcademicEvent, AcademicTask, TaskPriority } from '../../shared/types'
import { toast } from './Toast'
import { IconCheck, IconPlus } from './Icons'

const PRIORITY_STYLE: Record<TaskPriority, string> = {
  high: 'status-red',
  medium: 'status-yellow',
  low: 'bg-slate-100 text-slate-600 dark:bg-[#1a1f2e] dark:text-slate-400',
}

const EVENT_TYPE_BADGE: Record<AcademicEvent['event_type'], { label: string; cls: string }> = {
  exam: { label: 'Exam', cls: 'status-red' },
  deadline: { label: 'Deadline', cls: 'status-yellow' },
  personal: {
    label: 'Event',
    cls: 'bg-indigo-50 text-indigo-700 border border-indigo-200/70 dark:bg-indigo-500/15 dark:text-indigo-300 dark:border-indigo-500/25',
  },
}

function relativeDateLabel(dateStr: string, todayStr: string): { label: string; urgent: boolean } {
  const diff = Math.round(
    (parseLocalDate(dateStr).getTime() - parseLocalDate(todayStr).getTime()) / 86_400_000
  )
  if (diff < 0) return { label: `${Math.abs(diff)}d overdue`, urgent: true }
  if (diff === 0) return { label: 'Today', urgent: true }
  if (diff === 1) return { label: 'Tomorrow', urgent: true }
  return { label: `In ${diff}d`, urgent: diff <= 3 }
}

interface DashboardPlannerStripProps {
  todayStr: string
  events: AcademicEvent[]
  tasks: AcademicTask[]
  onOpenAddEvent: () => void
  onChanged: () => void
}

export default function DashboardPlannerStrip({
  todayStr,
  events,
  tasks,
  onOpenAddEvent,
  onChanged,
}: DashboardPlannerStripProps) {
  const navigate = useNavigate()

  const horizonEnd = addDaysToDateStr(todayStr, 14)

  const upcomingEvents = useMemo(() => {
    return events
      .filter((ev) => ev.is_completed === 0 && ev.date <= horizonEnd)
      .sort((a, b) => a.date.localeCompare(b.date))
  }, [events, horizonEnd])

  const openTasks = useMemo(() => {
    const prioWeight: Record<TaskPriority, number> = { high: 0, medium: 1, low: 2 }
    return tasks
      .filter((t) => t.status === 'todo')
      .slice()
      .sort((a, b) => {
        if (a.due_date && b.due_date) {
          const d = a.due_date.localeCompare(b.due_date)
          if (d !== 0) return d
        } else if (a.due_date) return -1
        else if (b.due_date) return 1
        return prioWeight[a.priority] - prioWeight[b.priority]
      })
  }, [tasks])

  const toggleEvent = async (ev: AcademicEvent) => {
    try {
      await window.api.events.toggleComplete(ev.id)
      window.dispatchEvent(new CustomEvent('planner-changed'))
      onChanged()
    } catch {
      toast('Failed to update event', 'error')
    }
  }

  const toggleTask = async (t: AcademicTask) => {
    try {
      await window.api.tasks.toggleStatus(t.id)
      window.dispatchEvent(new CustomEvent('planner-changed'))
      onChanged()
    } catch {
      toast('Failed to update task', 'error')
    }
  }

  const visibleEvents = upcomingEvents.slice(0, 5)
  const visibleTasks = openTasks.slice(0, 5)

  return (
    <div className="space-y-4">
      {/* Upcoming Exams & Deadlines */}
      <section className="card p-0 overflow-hidden" aria-labelledby="upcoming-events-heading">
        <div className="px-4 py-3 border-b border-slate-100 dark:border-white/[0.06] flex items-center justify-between gap-2">
          <div>
            <h2
              id="upcoming-events-heading"
              className="text-sm font-semibold text-slate-900 dark:text-slate-100"
            >
              Upcoming Exams &amp; Deadlines
            </h2>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Next 14 days &amp; past due
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onOpenAddEvent}
              className="btn-secondary text-xs py-1 px-2"
            >
              <IconPlus size={12} />
              Event
            </button>
            <button
              type="button"
              onClick={() => navigate('/calendar?view=agenda')}
              className="text-xs font-medium text-[#4f46e5] dark:text-indigo-400 hover:underline"
            >
              All →
            </button>
          </div>
        </div>

        <div className="p-3.5">
          {visibleEvents.length === 0 ? (
            <div className="text-xs text-slate-500 dark:text-slate-400 py-3 text-center">
              No exams or deadlines in the next 14 days.
            </div>
          ) : (
            <div className="space-y-2">
              {visibleEvents.map((ev) => {
                const rel = relativeDateLabel(ev.date, todayStr)
                const badge = EVENT_TYPE_BADGE[ev.event_type]
                return (
                  <div
                    key={ev.id}
                    className="flex items-start gap-2.5 rounded-lg border border-slate-200/70 dark:border-white/[0.07] px-3 py-2"
                  >
                    <button
                      type="button"
                      onClick={() => void toggleEvent(ev)}
                      aria-label={`Mark ${ev.title} complete`}
                      className="mt-0.5 w-4 h-4 rounded border border-slate-300 dark:border-slate-600 hover:border-[#4f46e5] flex items-center justify-center flex-shrink-0"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                          {ev.title}
                        </span>
                        <span className={`text-[10px] px-1.5 py-0.5 rounded-full font-medium ${badge.cls}`}>
                          {badge.label}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                        <span className={rel.urgent ? 'text-red-600 dark:text-red-400 font-medium' : ''}>
                          {rel.label}
                        </span>
                        {ev.subject_id && ev.subject_name && (
                          <button
                            type="button"
                            onClick={() => navigate(`/subjects/${ev.subject_id}`)}
                            className="text-[#4f46e5] dark:text-indigo-400 hover:underline truncate max-w-[140px]"
                          >
                            · {ev.subject_name}
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                )
              })}
              {upcomingEvents.length > visibleEvents.length && (
                <button
                  type="button"
                  onClick={() => navigate('/calendar?view=agenda')}
                  className="w-full text-center text-[11px] font-medium text-[#4f46e5] dark:text-indigo-400 hover:underline pt-1"
                >
                  View {upcomingEvents.length - visibleEvents.length} more upcoming →
                </button>
              )}
            </div>
          )}
        </div>
      </section>

      {/* Open Tasks */}
      <section className="card p-0 overflow-hidden" aria-labelledby="open-tasks-heading">
        <div className="px-4 py-3 border-b border-slate-100 dark:border-white/[0.06] flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h2
              id="open-tasks-heading"
              className="text-sm font-semibold text-slate-900 dark:text-slate-100"
            >
              Open Tasks
            </h2>
            {openTasks.length > 0 && (
              <span className="text-[11px] font-semibold px-1.5 py-0.5 rounded-full bg-slate-100 dark:bg-[#1a1f2e] text-slate-600 dark:text-slate-300 tabular-nums">
                {openTasks.length}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={() => navigate('/tasks')}
            className="text-xs font-medium text-[#4f46e5] dark:text-indigo-400 hover:underline"
          >
            Manage →
          </button>
        </div>

        <div className="p-3.5">
          {visibleTasks.length === 0 ? (
            <div className="text-xs text-slate-500 dark:text-slate-400 py-3 text-center">
              All clear — no open tasks.
            </div>
          ) : (
            <div className="space-y-2">
              {visibleTasks.map((t) => {
                const rel = t.due_date ? relativeDateLabel(t.due_date, todayStr) : null
                return (
                  <div
                    key={t.id}
                    className="flex items-start gap-2.5 rounded-lg border border-slate-200/70 dark:border-white/[0.07] px-3 py-2"
                  >
                    <button
                      type="button"
                      onClick={() => void toggleTask(t)}
                      aria-label={`Complete task ${t.title}`}
                      className="mt-0.5 w-4 h-4 rounded border border-slate-300 dark:border-slate-600 hover:border-[#4f46e5] flex items-center justify-center flex-shrink-0 text-transparent hover:text-indigo-400"
                    >
                      <IconCheck size={10} />
                    </button>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate">
                          {t.title}
                        </span>
                        <span className={`text-[10px] px-1.5 py-0.5 rounded-full font-medium ${PRIORITY_STYLE[t.priority]}`}>
                          {t.priority}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                        {rel && (
                          <span className={rel.urgent ? 'text-red-600 dark:text-red-400 font-medium' : ''}>
                            Due {rel.label}
                          </span>
                        )}
                        {t.subject_id && t.subject_name && (
                          <button
                            type="button"
                            onClick={() => navigate(`/subjects/${t.subject_id}`)}
                            className="text-[#4f46e5] dark:text-indigo-400 hover:underline truncate max-w-[140px]"
                          >
                            {rel ? '· ' : ''}
                            {t.subject_name}
                          </button>
                        )}
                        {t.event_title && (
                          <span className="truncate max-w-[140px]">· {t.event_title}</span>
                        )}
                      </div>
                    </div>
                  </div>
                )
              })}
              {openTasks.length > visibleTasks.length && (
                <button
                  type="button"
                  onClick={() => navigate('/tasks')}
                  className="w-full text-center text-[11px] font-medium text-[#4f46e5] dark:text-indigo-400 hover:underline pt-1"
                >
                  Open {openTasks.length - visibleTasks.length} more task
                  {openTasks.length - visibleTasks.length !== 1 ? 's' : ''} →
                </button>
              )}
            </div>
          )}
        </div>
      </section>
    </div>
  )
}
