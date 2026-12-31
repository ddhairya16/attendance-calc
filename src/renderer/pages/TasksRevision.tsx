import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { parseLocalDate, toLocalDateStr } from '../../shared/dateUtils'
import type {
  AcademicEvent,
  AcademicTask,
  Subject,
  TaskPriority,
} from '../../shared/types'
import AddEventModal from '../components/AddEventModal'
import ConfirmModal from '../components/ConfirmModal'
import { toast } from '../components/Toast'
import {
  IconAlertTriangle,
  IconCheck,
  IconPencil,
  IconPlus,
  IconRefresh,
  IconTrash,
} from '../components/Icons'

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

function fmt12(hhmm: string) {
  const [h, m] = hhmm.split(':').map(Number)
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`
}

function daysUntilLabel(dateStr: string, todayStr: string): string {
  const d1 = parseLocalDate(todayStr).getTime()
  const d2 = parseLocalDate(dateStr).getTime()
  const diff = Math.round((d2 - d1) / 86_400_000)
  if (diff === 0) return 'Today'
  if (diff === 1) return 'Tomorrow'
  if (diff > 1) return `In ${diff}d`
  if (diff === -1) return 'Yesterday'
  return `${Math.abs(diff)}d ago`
}

export default function TasksRevisionPage() {
  const [tab, setTab] = useState<'tasks' | 'events'>('tasks')
  const [tasks, setTasks] = useState<AcademicTask[]>([])
  const [events, setEvents] = useState<AcademicEvent[]>([])
  const [subjects, setSubjects] = useState<Subject[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)

  // Quick-add task state
  const [taskTitle, setTaskTitle] = useState('')
  const [taskDueDate, setTaskDueDate] = useState('')
  const [taskPriority, setTaskPriority] = useState<TaskPriority>('medium')
  const [taskSubjectId, setTaskSubjectId] = useState('')
  const [addingTask, setAddingTask] = useState(false)

  // Filters
  const [taskFilter, setTaskFilter] = useState<'todo' | 'done' | 'all'>('todo')
  const [subjectFilter, setSubjectFilter] = useState<string>('all')

  // Event modal & delete confirms
  const [eventModalOpen, setEventModalOpen] = useState(false)
  const [editingEvent, setEditingEvent] = useState<AcademicEvent | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<
    | { kind: 'task'; item: AcademicTask }
    | { kind: 'event'; item: AcademicEvent }
    | null
  >(null)
  const [deleting, setDeleting] = useState(false)

  const todayStr = toLocalDateStr(new Date())

  const load = useCallback(async () => {
    setLoadError(null)
    try {
      const [tks, evs, subs] = await Promise.all([
        window.api.tasks.getAll(),
        window.api.events.getAll(),
        window.api.subjects.getAll(),
      ])
      setTasks(tks)
      setEvents(evs)
      setSubjects(subs)
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Failed to load tasks & events')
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
    window.addEventListener('planner-changed', onRefresh)
    window.addEventListener('attendance-changed', onRefresh)
    return () => {
      window.removeEventListener('planner-changed', onRefresh)
      window.removeEventListener('attendance-changed', onRefresh)
    }
  }, [load])

  const handleAddTask = async (e: React.FormEvent) => {
    e.preventDefault()
    if (addingTask) return
    const trimmed = taskTitle.trim()
    if (!trimmed) {
      toast('Enter a task title', 'error')
      return
    }
    setAddingTask(true)
    try {
      await window.api.tasks.create({
        title: trimmed,
        due_date: taskDueDate || null,
        priority: taskPriority,
        subject_id: taskSubjectId ? Number(taskSubjectId) : null,
      })
      setTaskTitle('')
      setTaskDueDate('')
      setTaskPriority('medium')
      setTaskSubjectId('')
      window.dispatchEvent(new CustomEvent('planner-changed'))
      await load()
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to add task', 'error')
    } finally {
      setAddingTask(false)
    }
  }

  const toggleTask = async (task: AcademicTask) => {
    try {
      await window.api.tasks.toggleStatus(task.id)
      window.dispatchEvent(new CustomEvent('planner-changed'))
      await load()
    } catch {
      toast('Failed to update task', 'error')
    }
  }

  const toggleEventComplete = async (ev: AcademicEvent) => {
    try {
      await window.api.events.toggleComplete(ev.id)
      window.dispatchEvent(new CustomEvent('planner-changed'))
      await load()
    } catch {
      toast('Failed to update event', 'error')
    }
  }

  const confirmDelete = async () => {
    if (!deleteTarget || deleting) return
    setDeleting(true)
    try {
      if (deleteTarget.kind === 'task') {
        await window.api.tasks.delete(deleteTarget.item.id)
        toast('Task deleted', 'success')
      } else {
        await window.api.events.delete(deleteTarget.item.id)
        toast('Event deleted', 'success')
      }
      setDeleteTarget(null)
      window.dispatchEvent(new CustomEvent('planner-changed'))
      await load()
    } catch {
      toast('Failed to delete item', 'error')
    } finally {
      setDeleting(false)
    }
  }

  const filteredTasks = useMemo(() => {
    return tasks.filter((t) => {
      if (taskFilter !== 'all' && t.status !== taskFilter) return false
      if (subjectFilter !== 'all' && String(t.subject_id ?? '') !== subjectFilter) return false
      return true
    })
  }, [tasks, taskFilter, subjectFilter])

  const filteredEvents = useMemo(() => {
    return events.filter((ev) => {
      if (subjectFilter !== 'all' && String(ev.subject_id ?? '') !== subjectFilter) return false
      return true
    })
  }, [events, subjectFilter])

  const openTaskCount = tasks.filter((t) => t.status === 'todo').length
  const upcomingEventCount = events.filter((e) => e.date >= todayStr && e.is_completed === 0).length

  if (loading) {
    return (
      <div className="flex items-center justify-center h-full text-sm text-slate-500 dark:text-slate-400">
        Loading…
      </div>
    )
  }

  return (
    <div className="p-6 max-w-4xl mx-auto space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Tasks &amp; Revision
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
            Track coursework tasks, assignment deadlines, and exams
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            setEditingEvent(null)
            setEventModalOpen(true)
          }}
          className="btn-primary text-xs"
        >
          <IconPlus size={14} />
          Add Exam / Deadline
        </button>
      </div>

      {loadError && (
        <div className="card p-4 flex items-center justify-between gap-3 border-red-200 dark:border-red-500/30">
          <div className="flex items-center gap-2 text-xs font-medium text-red-600 dark:text-red-400">
            <IconAlertTriangle size={15} />
            <span>{loadError}</span>
          </div>
          <button type="button" onClick={() => void load()} className="btn-secondary text-xs">
            <IconRefresh size={12} />
            Retry
          </button>
        </div>
      )}

      {/* Tabs + Subject Filter */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200/80 dark:border-white/[0.08] pb-2">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setTab('tasks')}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
              tab === 'tasks'
                ? 'bg-[#4f46e5] dark:bg-[#6366f1] text-white'
                : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-[#1a1f2e]'
            }`}
          >
            Tasks ({openTaskCount} open)
          </button>
          <button
            type="button"
            onClick={() => setTab('events')}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
              tab === 'events'
                ? 'bg-[#4f46e5] dark:bg-[#6366f1] text-white'
                : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-[#1a1f2e]'
            }`}
          >
            Exams &amp; Deadlines ({upcomingEventCount} upcoming)
          </button>
        </div>

        <select
          aria-label="Filter by subject"
          value={subjectFilter}
          onChange={(e) => setSubjectFilter(e.target.value)}
          className="border border-slate-200 dark:border-white/[0.1] rounded-lg px-2.5 py-1.5 text-xs bg-white dark:bg-[#13161f] text-slate-900 dark:text-slate-100"
        >
          <option value="all">All subjects</option>
          {subjects.map((s) => (
            <option key={s.id} value={String(s.id)}>
              {s.name}
            </option>
          ))}
        </select>
      </div>

      {tab === 'tasks' ? (
        <div className="space-y-4">
          {/* Quick Add Task */}
          <form onSubmit={(e) => void handleAddTask(e)} className="card p-3.5 space-y-2.5">
            <div className="grid grid-cols-1 sm:grid-cols-[1fr_140px_110px_140px_auto] gap-2">
              <input
                type="text"
                placeholder="Add a task (e.g. Solve Tutorial 4, Revise Heat Transfer)…"
                value={taskTitle}
                onChange={(e) => setTaskTitle(e.target.value)}
                className="border border-slate-200 dark:border-white/[0.1] rounded-lg px-3 py-1.5 text-xs bg-white dark:bg-[#0b0d12] text-slate-900 dark:text-slate-100"
              />
              <input
                type="date"
                aria-label="Due date"
                value={taskDueDate}
                onChange={(e) => setTaskDueDate(e.target.value)}
                className="border border-slate-200 dark:border-white/[0.1] rounded-lg px-2.5 py-1.5 text-xs bg-white dark:bg-[#0b0d12] text-slate-900 dark:text-slate-100 dark:[color-scheme:dark]"
              />
              <select
                aria-label="Priority"
                value={taskPriority}
                onChange={(e) => setTaskPriority(e.target.value as TaskPriority)}
                className="border border-slate-200 dark:border-white/[0.1] rounded-lg px-2 py-1.5 text-xs bg-white dark:bg-[#0b0d12] text-slate-900 dark:text-slate-100"
              >
                <option value="high">High</option>
                <option value="medium">Medium</option>
                <option value="low">Low</option>
              </select>
              <select
                aria-label="Task subject"
                value={taskSubjectId}
                onChange={(e) => setTaskSubjectId(e.target.value)}
                className="border border-slate-200 dark:border-white/[0.1] rounded-lg px-2 py-1.5 text-xs bg-white dark:bg-[#0b0d12] text-slate-900 dark:text-slate-100"
              >
                <option value="">No subject</option>
                {subjects.map((s) => (
                  <option key={s.id} value={String(s.id)}>
                    {s.name}
                  </option>
                ))}
              </select>
              <button type="submit" disabled={addingTask} className="btn-primary text-xs">
                <IconPlus size={14} />
                Add
              </button>
            </div>
          </form>

          {/* Task Status Filter */}
          <div className="inline-flex rounded-lg overflow-hidden border border-slate-200 dark:border-white/[0.1]">
            {(
              [
                { key: 'todo', label: 'Open' },
                { key: 'done', label: 'Completed' },
                { key: 'all', label: 'All' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.key}
                type="button"
                onClick={() => setTaskFilter(opt.key)}
                className={`px-3 py-1.5 text-xs font-medium border-r last:border-r-0 border-slate-200 dark:border-white/[0.1] ${
                  taskFilter === opt.key
                    ? 'bg-[#4f46e5] dark:bg-[#6366f1] text-white'
                    : 'bg-white dark:bg-[#13161f] text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-[#1a1f2e]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {filteredTasks.length === 0 ? (
            <div className="border border-dashed border-slate-200 dark:border-white/[0.1] rounded-xl p-8 text-center text-sm text-slate-500 dark:text-slate-400">
              No tasks in this view.
            </div>
          ) : (
            <div className="card p-0 overflow-hidden divide-y divide-slate-100 dark:divide-white/[0.06]">
              {filteredTasks.map((t) => {
                const isDone = t.status === 'done'
                const isOverdue = !isDone && !!t.due_date && t.due_date < todayStr
                return (
                  <div key={t.id} className="px-4 py-3 flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => void toggleTask(t)}
                      aria-label={isDone ? 'Mark task open' : 'Mark task done'}
                      className={`w-5 h-5 rounded-md border flex items-center justify-center flex-shrink-0 transition-colors ${
                        isDone
                          ? 'bg-emerald-500 border-emerald-500 text-white'
                          : 'border-slate-300 dark:border-white/20 hover:border-[#4f46e5]'
                      }`}
                    >
                      {isDone && <IconCheck size={12} />}
                    </button>

                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span
                          className={`text-sm font-medium ${
                            isDone
                              ? 'line-through text-slate-400 dark:text-slate-500'
                              : 'text-slate-900 dark:text-slate-100'
                          }`}
                        >
                          {t.title}
                        </span>
                        <span className={`badge text-[10px] uppercase ${PRIORITY_STYLE[t.priority]}`}>
                          {t.priority}
                        </span>
                        {t.subject_name && (
                          <span className="badge bg-slate-100 dark:bg-[#1a1f2e] text-slate-600 dark:text-slate-300 text-[10px]">
                            {t.subject_name}
                          </span>
                        )}
                      </div>
                      {t.due_date && (
                        <div
                          className={`text-xs mt-0.5 tabular-nums ${
                            isOverdue
                              ? 'text-red-600 dark:text-red-400 font-medium'
                              : 'text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          Due {t.due_date} ({daysUntilLabel(t.due_date, todayStr)})
                        </div>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() => setDeleteTarget({ kind: 'task', item: t })}
                      aria-label={`Delete ${t.title}`}
                      className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-500/10"
                    >
                      <IconTrash size={14} />
                    </button>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          {filteredEvents.length === 0 ? (
            <div className="border border-dashed border-slate-200 dark:border-white/[0.1] rounded-xl p-8 text-center text-sm text-slate-500 dark:text-slate-400">
              No exams, deadlines, or events added yet.
            </div>
          ) : (
            <div className="space-y-2.5">
              {filteredEvents.map((ev) => {
                const badge = EVENT_TYPE_BADGE[ev.event_type]
                const done = ev.is_completed === 1
                const isPast = ev.date < todayStr
                return (
                  <div
                    key={ev.id}
                    className={`card px-4 py-3 flex items-center justify-between gap-3 ${
                      done ? 'opacity-65' : ''
                    }`}
                  >
                    <div className="flex items-start gap-3 min-w-0">
                      <button
                        type="button"
                        onClick={() => void toggleEventComplete(ev)}
                        aria-label={done ? 'Mark incomplete' : 'Mark completed'}
                        className={`mt-0.5 w-5 h-5 rounded-md border flex items-center justify-center flex-shrink-0 transition-colors ${
                          done
                            ? 'bg-emerald-500 border-emerald-500 text-white'
                            : 'border-slate-300 dark:border-white/20 hover:border-[#4f46e5]'
                        }`}
                      >
                        {done && <IconCheck size={12} />}
                      </button>

                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span
                            className={`text-sm font-medium ${
                              done
                                ? 'line-through text-slate-400 dark:text-slate-500'
                                : 'text-slate-900 dark:text-slate-100'
                            }`}
                          >
                            {ev.title}
                          </span>
                          <span className={`badge text-[10px] uppercase ${badge.cls}`}>
                            {badge.label}
                          </span>
                          <span
                            className={`text-[11px] font-medium tabular-nums ${
                              !done && isPast
                                ? 'text-red-600 dark:text-red-400'
                                : 'text-slate-500 dark:text-slate-400'
                            }`}
                          >
                            {daysUntilLabel(ev.date, todayStr)}
                          </span>
                          {ev.subject_name && (
                            <span className="badge bg-slate-100 dark:bg-[#1a1f2e] text-slate-600 dark:text-slate-300 text-[10px]">
                              {ev.subject_name}
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                          {ev.date}
                          {ev.start_time
                            ? ` · ${fmt12(ev.start_time)}${ev.end_time ? ` – ${fmt12(ev.end_time)}` : ''}`
                            : ''}
                          {ev.location ? ` · ${ev.location}` : ''}
                        </div>
                        {ev.notes && (
                          <div className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                            {ev.notes}
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-1 flex-shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingEvent(ev)
                          setEventModalOpen(true)
                        }}
                        aria-label={`Edit ${ev.title}`}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-slate-800 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-[#1a1f2e]"
                      >
                        <IconPencil size={14} />
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeleteTarget({ kind: 'event', item: ev })}
                        aria-label={`Delete ${ev.title}`}
                        className="p-1.5 rounded-lg text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-500/10"
                      >
                        <IconTrash size={14} />
                      </button>
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      )}

      <AddEventModal
        open={eventModalOpen}
        editEvent={editingEvent}
        onClose={() => {
          setEventModalOpen(false)
          setEditingEvent(null)
        }}
        onSaved={() => void load()}
      />

      <ConfirmModal
        open={deleteTarget !== null}
        title={deleteTarget?.kind === 'task' ? 'Delete task?' : 'Delete event?'}
        message={`Delete "${deleteTarget?.item.title ?? ''}"?`}
        confirmLabel="Delete"
        variant="danger"
        loading={deleting}
        onConfirm={() => void confirmDelete()}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  )
}
