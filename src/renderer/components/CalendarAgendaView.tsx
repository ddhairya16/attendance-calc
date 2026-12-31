import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { parseLocalDate, toLocalDateStr } from '../../shared/dateUtils'
import type {
  AcademicEvent,
  AcademicEventType,
  AcademicTask,
  AttendanceRecord,
  AttendanceStatus,
  Subject,
} from '../../shared/types'
import { performAction } from '../utils/undoRedo'
import { toast } from './Toast'
import {
  IconAlertTriangle,
  IconCheck,
  IconListTodo,
  IconPencil,
  IconPlus,
  IconRefresh,
  IconSearch,
  IconTrash,
  IconX,
} from './Icons'

const STATUS_COLORS: Record<AttendanceStatus, string> = {
  present: 'status-green',
  absent: 'status-red',
  cancelled: 'bg-slate-100 text-slate-600 dark:bg-[#1a1f2e] dark:text-slate-400',
  holiday: 'status-yellow',
}

const EVENT_TYPE_BADGE: Record<AcademicEventType, string> = {
  exam: 'bg-red-50 text-red-700 border-red-200/70 dark:bg-red-500/15 dark:text-red-300 dark:border-red-500/25',
  deadline:
    'bg-amber-50 text-amber-800 border-amber-200/70 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/25',
  personal:
    'bg-indigo-50 text-indigo-700 border-indigo-200/70 dark:bg-indigo-500/15 dark:text-indigo-300 dark:border-indigo-500/25',
}

const PAGE_SIZE = 100

function formatShortDate(dateStr: string) {
  return parseLocalDate(dateStr).toLocaleDateString('en-IN', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  })
}

function fmt12(hhmm: string) {
  const [h, m] = hhmm.split(':').map(Number)
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`
}

interface CalendarAgendaViewProps {
  onAddEvent: () => void
  onEditEvent: (ev: AcademicEvent) => void
}

export default function CalendarAgendaView({
  onAddEvent,
  onEditEvent,
}: CalendarAgendaViewProps) {
  const [events, setEvents] = useState<AcademicEvent[]>([])
  const [tasks, setTasks] = useState<AcademicTask[]>([])
  const [showCompleted, setShowCompleted] = useState(false)
  const [plannerLoading, setPlannerLoading] = useState(true)
  const [plannerError, setPlannerError] = useState<string | null>(null)

  const [records, setRecords] = useState<AttendanceRecord[]>([])
  const [subjects, setSubjects] = useState<Subject[]>([])
  const [logLoading, setLogLoading] = useState(true)
  const [logError, setLogError] = useState<string | null>(null)
  const [hasMore, setHasMore] = useState(true)
  const recordsCountRef = useRef(0)

  const [search, setSearch] = useState('')
  const [subjectFilter, setSubjectFilter] = useState('all')
  const [statusFilter, setStatusFilter] = useState<'all' | 'present' | 'absent' | 'cancelled'>('all')

  const loadPlanner = useCallback(async () => {
    setPlannerLoading(true)
    setPlannerError(null)
    try {
      const [evs, tks] = await Promise.all([
        window.api.events.getAll(),
        window.api.tasks.getAll(),
      ])
      setEvents(evs)
      setTasks(tks)
    } catch (err) {
      setPlannerError(err instanceof Error ? err.message : 'Failed to load events and tasks')
    } finally {
      setPlannerLoading(false)
    }
  }, [])

  const loadLog = useCallback(async (off = 0, limit = PAGE_SIZE) => {
    setLogLoading(true)
    setLogError(null)
    try {
      const [recs, subs] = await Promise.all([
        window.api.attendance.getHistory(limit, off),
        off === 0 ? window.api.subjects.getAll() : Promise.resolve(null),
      ])
      if (off === 0) {
        recordsCountRef.current = recs.length
        setRecords(recs)
        if (subs) setSubjects(subs)
      } else {
        setRecords((prev) => {
          const next = [...prev, ...recs]
          recordsCountRef.current = next.length
          return next
        })
      }
      setHasMore(recs.length === limit)
    } catch (err) {
      if (off === 0) {
        setLogError(err instanceof Error ? err.message : 'Failed to load attendance log')
      } else {
        toast('Failed to load older records', 'error')
      }
    } finally {
      setLogLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadPlanner()
    void loadLog(0, PAGE_SIZE)
  }, [loadPlanner, loadLog])

  useEffect(() => {
    const onAttRefresh = () => {
      const reloadLimit = Math.min(1000, Math.max(PAGE_SIZE, recordsCountRef.current))
      void loadLog(0, reloadLimit)
    }
    const onPlannerRefresh = () => {
      void loadPlanner()
    }
    window.addEventListener('attendance-changed', onAttRefresh)
    window.addEventListener('planner-changed', onPlannerRefresh)
    return () => {
      window.removeEventListener('attendance-changed', onAttRefresh)
      window.removeEventListener('planner-changed', onPlannerRefresh)
    }
  }, [loadLog, loadPlanner])

  const toggleEventComplete = async (ev: AcademicEvent) => {
    try {
      await window.api.events.toggleComplete(ev.id)
      window.dispatchEvent(new Event('planner-changed'))
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to update event', 'error')
    }
  }

  const deleteEvent = async (ev: AcademicEvent) => {
    try {
      await window.api.events.delete(ev.id)
      window.dispatchEvent(new Event('planner-changed'))
      toast('Event removed', 'info')
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to remove event', 'error')
    }
  }

  const toggleTask = async (task: AcademicTask) => {
    try {
      await window.api.tasks.toggleStatus(task.id)
      window.dispatchEvent(new Event('planner-changed'))
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to update task', 'error')
    }
  }

  const setAttendanceStatus = async (
    rec: AttendanceRecord,
    next: 'present' | 'absent' | 'cancelled' | null
  ) => {
    const occId = rec.occurrence_id ?? null
    if (rec.slot_id === null && occId === null) return
    const targetStatus = next !== null && rec.status === next ? null : next
    try {
      await performAction({
        type: 'updateStatus',
        slotId: rec.slot_id,
        occurrenceId: occId,
        subjectId: rec.subject_id ?? null,
        date: rec.date,
        oldStatus: rec.status,
        newStatus: targetStatus,
      })
    } catch {
      // Error toast already shown by performAction
    }
  }

  const todayStr = toLocalDateStr(new Date())

  const agendaItems = useMemo(() => {
    type Item =
      | { kind: 'event'; date: string; done: boolean; event: AcademicEvent }
      | { kind: 'task'; date: string; done: boolean; task: AcademicTask }

    const items: Item[] = []
    for (const ev of events) {
      const done = ev.is_completed === 1
      if (!showCompleted && done) continue
      items.push({ kind: 'event', date: ev.date, done, event: ev })
    }
    for (const t of tasks) {
      if (!t.due_date) continue
      const done = t.status === 'done'
      if (!showCompleted && done) continue
      items.push({ kind: 'task', date: t.due_date, done, task: t })
    }
    items.sort((a, b) => a.date.localeCompare(b.date))
    return items
  }, [events, tasks, showCompleted])

  const filteredRecords = useMemo(() => {
    const q = search.trim().toLowerCase()
    return records.filter((rec) => {
      if (subjectFilter !== 'all' && (rec.subject_name ?? '') !== subjectFilter) return false
      if (statusFilter !== 'all' && rec.status !== statusFilter) return false
      if (q) {
        const hay = `${rec.subject_name ?? ''} ${rec.slot_type ?? ''} ${rec.date}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
  }, [records, search, subjectFilter, statusFilter])

  const subjectNames = useMemo(() => {
    const names = new Set<string>(subjects.map((s) => s.name))
    for (const r of records) {
      if (r.subject_name) names.add(r.subject_name)
    }
    return Array.from(names).sort((a, b) => a.localeCompare(b))
  }, [subjects, records])

  return (
    <div className="space-y-6">
      {/* Upcoming Events & Due Tasks */}
      <section className="card">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Upcoming Events &amp; Due Tasks
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Exams, deadlines, personal events, and dated tasks in the active semester
            </p>
          </div>
          <div className="flex items-center gap-2">
            <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-400 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={showCompleted}
                onChange={(e) => setShowCompleted(e.target.checked)}
                className="rounded border-slate-300 dark:border-slate-600"
              />
              Show completed
            </label>
            <button type="button" onClick={onAddEvent} className="btn-secondary text-xs py-1 px-2.5">
              <IconPlus size={13} />
              Event / Exam
            </button>
          </div>
        </div>

        {plannerLoading ? (
          <p className="text-xs text-slate-500 dark:text-slate-400 py-4">Loading…</p>
        ) : plannerError ? (
          <div className="py-4 text-center space-y-2">
            <div className="inline-flex items-center gap-1.5 text-xs text-red-600 dark:text-red-400">
              <IconAlertTriangle size={14} />
              <span>{plannerError}</span>
            </div>
            <div>
              <button
                type="button"
                onClick={() => void loadPlanner()}
                className="btn-secondary text-xs"
              >
                <IconRefresh size={12} />
                Retry
              </button>
            </div>
          </div>
        ) : agendaItems.length === 0 ? (
          <div className="border border-dashed border-slate-200 dark:border-white/[0.1] rounded-xl p-6 text-center text-xs text-slate-500 dark:text-slate-400">
            No scheduled exams, deadlines, or dated tasks{showCompleted ? '' : ' remaining'}.
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-white/[0.06]">
            {agendaItems.map((item) => {
              const isOverdue = !item.done && item.date < todayStr
              if (item.kind === 'event') {
                const ev = item.event
                return (
                  <div
                    key={`ev-${ev.id}`}
                    className="py-2.5 flex items-center justify-between gap-3"
                  >
                    <div className="flex items-start gap-2.5 min-w-0">
                      <button
                        type="button"
                        onClick={() => void toggleEventComplete(ev)}
                        aria-label={ev.is_completed ? 'Mark event incomplete' : 'Mark event complete'}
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
                            className={`text-sm font-medium ${
                              ev.is_completed
                                ? 'line-through text-slate-400 dark:text-slate-500'
                                : 'text-slate-900 dark:text-slate-100'
                            }`}
                          >
                            {ev.title}
                          </span>
                          <span
                            className={`badge border text-[10px] uppercase tracking-wider ${EVENT_TYPE_BADGE[ev.event_type]}`}
                          >
                            {ev.event_type}
                          </span>
                          {ev.subject_name && (
                            <span className="text-[11px] text-slate-500 dark:text-slate-400 truncate max-w-[180px]">
                              · {ev.subject_name}
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 flex flex-wrap gap-2">
                          <span
                            className={
                              isOverdue ? 'text-red-600 dark:text-red-400 font-medium' : undefined
                            }
                          >
                            {formatShortDate(ev.date)}
                            {isOverdue ? ' (Past due)' : ''}
                          </span>
                          {ev.start_time && (
                            <span>
                              {fmt12(ev.start_time)}
                              {ev.end_time ? ` – ${fmt12(ev.end_time)}` : ''}
                            </span>
                          )}
                          {ev.location && <span>{ev.location}</span>}
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-1 flex-shrink-0">
                      <button
                        type="button"
                        onClick={() => onEditEvent(ev)}
                        aria-label={`Edit ${ev.title}`}
                        className="p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#1a1f2e]"
                      >
                        <IconPencil size={13} />
                      </button>
                      <button
                        type="button"
                        onClick={() => void deleteEvent(ev)}
                        aria-label={`Delete ${ev.title}`}
                        className="p-1 rounded text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-500/10"
                      >
                        <IconTrash size={13} />
                      </button>
                    </div>
                  </div>
                )
              }

              const t = item.task
              return (
                <div
                  key={`task-${t.id}`}
                  className="py-2.5 flex items-center justify-between gap-3"
                >
                  <div className="flex items-start gap-2.5 min-w-0">
                    <button
                      type="button"
                      onClick={() => void toggleTask(t)}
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
                          className={`text-sm font-medium ${
                            t.status === 'done'
                              ? 'line-through text-slate-400 dark:text-slate-500'
                              : 'text-slate-900 dark:text-slate-100'
                          }`}
                        >
                          {t.title}
                        </span>
                        <span className="inline-flex items-center gap-1 badge border border-slate-200 dark:border-white/[0.1] text-slate-600 dark:text-slate-300 text-[10px] uppercase tracking-wider">
                          <IconListTodo size={10} />
                          Task · {t.priority}
                        </span>
                        {t.subject_name && (
                          <span className="text-[11px] text-slate-500 dark:text-slate-400 truncate max-w-[180px]">
                            · {t.subject_name}
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                        <span
                          className={
                            isOverdue ? 'text-red-600 dark:text-red-400 font-medium' : undefined
                          }
                        >
                          Due {formatShortDate(item.date)}
                          {isOverdue ? ' (Overdue)' : ''}
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </section>

      {/* Attendance Log */}
      <section>
        <div className="mb-3">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Attendance Log
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Search and edit logged attendance records for the active semester
          </p>
        </div>

        {records.length > 0 && (
          <div className="flex flex-wrap items-center gap-2.5 mb-4">
            <div className="relative flex-1 min-w-[200px]">
              <IconSearch
                size={14}
                className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none"
              />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search subject, type, or date…"
                className="input pl-8 py-1.5 text-xs"
              />
            </div>

            <select
              value={subjectFilter}
              onChange={(e) => setSubjectFilter(e.target.value)}
              aria-label="Filter attendance log by subject"
              className="input w-auto py-1.5 text-xs"
            >
              <option value="all">All subjects</option>
              {subjectNames.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>

            <div className="flex rounded-lg overflow-hidden border border-slate-200 dark:border-white/[0.1]">
              {(['all', 'present', 'absent', 'cancelled'] as const).map((st) => (
                <button
                  type="button"
                  key={st}
                  onClick={() => setStatusFilter(st)}
                  className={`px-2.5 py-1.5 text-xs font-medium transition-colors border-r last:border-r-0 border-slate-200 dark:border-white/[0.1] ${
                    statusFilter === st
                      ? 'bg-[#4f46e5] dark:bg-[#6366f1] text-white'
                      : 'bg-white dark:bg-[#13161f] text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-[#1a1f2e]'
                  }`}
                >
                  {st.charAt(0).toUpperCase() + st.slice(1)}
                </button>
              ))}
            </div>
          </div>
        )}

        {logLoading && records.length === 0 ? (
          <div className="card py-8 text-center text-xs text-slate-500 dark:text-slate-400">
            Loading…
          </div>
        ) : logError && records.length === 0 ? (
          <div className="card p-6 text-center space-y-2.5">
            <div className="inline-flex items-center gap-1.5 text-xs font-medium text-red-600 dark:text-red-400">
              <IconAlertTriangle size={14} />
              <span>{logError}</span>
            </div>
            <div>
              <button
                type="button"
                onClick={() => void loadLog(0, PAGE_SIZE)}
                className="btn-secondary text-xs"
              >
                <IconRefresh size={12} />
                Retry
              </button>
            </div>
          </div>
        ) : records.length === 0 ? (
          <div className="border border-dashed border-slate-200 dark:border-white/[0.1] rounded-xl p-8 text-center bg-white/50 dark:bg-[#13161f]/40">
            <p className="text-sm text-slate-500 dark:text-slate-400">
              No attendance records yet.
            </p>
          </div>
        ) : filteredRecords.length === 0 ? (
          <div className="border border-dashed border-slate-200 dark:border-white/[0.1] rounded-xl p-8 text-center bg-white/50 dark:bg-[#13161f]/40">
            <p className="text-sm text-slate-500 dark:text-slate-400">
              No loaded records match the current filters.
            </p>
            {hasMore && (
              <button
                type="button"
                onClick={() => void loadLog(records.length, PAGE_SIZE)}
                disabled={logLoading}
                className="mt-3 btn-secondary text-xs"
              >
                {logLoading ? 'Loading…' : 'Load older records'}
              </button>
            )}
          </div>
        ) : (
          <>
            <div className="card p-0 overflow-hidden">
              <div className="overflow-x-auto">
                <div className="min-w-[560px]">
                  <div className="grid grid-cols-[88px_minmax(150px,1fr)_68px_80px_60px_104px] gap-2 px-3 py-3 items-center bg-slate-50/80 dark:bg-[#0b0d12]/60 border-b border-slate-100 dark:border-white/[0.06]">
                    {['Date', 'Subject', 'Type', 'Status', 'Source', 'Actions'].map((h, i) => (
                      <div
                        key={h}
                        className={`text-[11px] font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider ${
                          i === 5 ? 'text-right' : ''
                        }`}
                      >
                        {h}
                      </div>
                    ))}
                  </div>

                  {filteredRecords.map((rec) => {
                    const isOrphaned =
                      rec.slot_id === null &&
                      (rec.occurrence_id === null || rec.occurrence_id === undefined)
                    return (
                      <div
                        key={rec.id}
                        className="grid grid-cols-[88px_minmax(150px,1fr)_68px_80px_60px_104px] gap-2 px-3 py-3 items-center border-b border-slate-100 dark:border-white/[0.06] last:border-0 hover:bg-slate-50/70 dark:hover:bg-[#1a1f2e]/50 transition-colors"
                      >
                        <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap">
                          {formatShortDate(rec.date)}
                        </div>
                        <div
                          className="text-sm font-medium text-slate-900 dark:text-slate-100 min-w-0 flex items-center gap-1.5"
                          title={rec.subject_name}
                        >
                          <span className="truncate">{rec.subject_name}</span>
                          {rec.occurrence_kind && (
                            <span className="badge bg-indigo-50 text-indigo-700 border border-indigo-200/70 dark:bg-indigo-500/15 dark:text-indigo-300 dark:border-indigo-500/25 text-[10px] uppercase tracking-wider flex-shrink-0">
                              {rec.occurrence_kind}
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                          {rec.slot_type}
                        </div>
                        <div>
                          <span
                            className={`text-[11px] px-2 py-0.5 rounded-full font-medium whitespace-nowrap ${STATUS_COLORS[rec.status]}`}
                          >
                            {rec.status.charAt(0).toUpperCase() + rec.status.slice(1)}
                          </span>
                        </div>
                        <div>
                          {rec.auto_marked === 1 ? (
                            <span className="badge-auto text-[10px] uppercase tracking-wider">
                              AUTO
                            </span>
                          ) : (
                            <span className="badge-manual text-[10px] uppercase tracking-wider">
                              MANUAL
                            </span>
                          )}
                        </div>
                        <div className="flex justify-end items-center gap-0.5">
                          {(['present', 'absent', 'cancelled'] as const).map((st) => {
                            const active = rec.status === st
                            return (
                              <button
                                type="button"
                                key={st}
                                disabled={isOrphaned}
                                onClick={() => void setAttendanceStatus(rec, st)}
                                title={
                                  isOrphaned
                                    ? 'Archived/orphaned record'
                                    : active
                                    ? `Clear ${st} status (unmark)`
                                    : `Mark ${st}`
                                }
                                aria-pressed={active}
                                className={`px-1.5 py-0.5 rounded text-[11px] font-medium transition-colors ${
                                  active
                                    ? 'bg-slate-200 dark:bg-[#22283a] text-slate-900 dark:text-slate-100 hover:bg-slate-300 dark:hover:bg-[#2b3248]'
                                    : isOrphaned
                                    ? 'text-slate-400 dark:text-slate-600 opacity-50 cursor-not-allowed'
                                    : 'text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-[#1a1f2e] hover:text-slate-900 dark:hover:text-slate-100'
                                }`}
                              >
                                {st === 'present' ? 'P' : st === 'absent' ? 'A' : 'C'}
                              </button>
                            )
                          })}
                          <button
                            type="button"
                            disabled={isOrphaned}
                            onClick={() => void setAttendanceStatus(rec, null)}
                            title={
                              isOrphaned ? 'Archived/orphaned record' : 'Clear status (unmark)'
                            }
                            aria-label="Clear status"
                            className={`p-0.5 rounded text-slate-400 transition-colors ${
                              isOrphaned
                                ? 'opacity-50 cursor-not-allowed'
                                : 'hover:bg-slate-100 dark:hover:bg-[#1a1f2e] hover:text-slate-700 dark:hover:text-slate-200'
                            }`}
                          >
                            <IconX size={12} />
                          </button>
                        </div>
                      </div>
                    )
                  })}
                </div>
              </div>
            </div>

            {hasMore && (
              <div className="mt-4 text-center">
                <button
                  type="button"
                  onClick={() => void loadLog(records.length, PAGE_SIZE)}
                  disabled={logLoading}
                  className="btn-secondary text-xs"
                >
                  {logLoading ? 'Loading…' : 'Load older records'}
                </button>
              </div>
            )}
          </>
        )}
      </section>
    </div>
  )
}
