import React, { useEffect, useState, useCallback, useMemo, useRef } from 'react'
import { parseLocalDate } from '../../shared/dateUtils'
import type { AttendanceRecord, AttendanceStatus, Subject } from '../../shared/types'
import { performAction } from '../utils/undoRedo'
import { toast } from '../components/Toast'
import { IconAlertTriangle, IconRefresh, IconSearch, IconX } from '../components/Icons'

const STATUS_COLORS: Record<AttendanceStatus, string> = {
  present: 'status-green',
  absent: 'status-red',
  cancelled: 'bg-slate-100 text-slate-600 dark:bg-[#1a1f2e] dark:text-slate-400',
  holiday: 'status-yellow',
}

function formatDate(dateStr: string) {
  return parseLocalDate(dateStr).toLocaleDateString('en-IN', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  })
}

const PAGE_SIZE = 100

export default function HistoryPage() {
  const [records, setRecords] = useState<AttendanceRecord[]>([])
  const [subjects, setSubjects] = useState<Subject[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [hasMore, setHasMore] = useState(true)
  const recordsCountRef = useRef(0)

  // Filters
  const [search, setSearch] = useState('')
  const [subjectFilter, setSubjectFilter] = useState('all')
  const [statusFilter, setStatusFilter] = useState<'all' | 'present' | 'absent' | 'cancelled'>('all')

  const load = useCallback(async (off = 0, limit = PAGE_SIZE) => {
    setLoading(true)
    setLoadError(null)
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
      setLoadError(null)
    } catch (err) {
      if (off === 0) {
        setLoadError(err instanceof Error ? err.message : 'Failed to load attendance history')
      } else {
        toast('Failed to load older records', 'error')
      }
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load(0, PAGE_SIZE)
  }, [load])

  useEffect(() => {
    const onRefresh = () => {
      const reloadLimit = Math.min(1000, Math.max(PAGE_SIZE, recordsCountRef.current))
      void load(0, reloadLimit)
    }
    window.addEventListener('attendance-changed', onRefresh)
    return () => window.removeEventListener('attendance-changed', onRefresh)
  }, [load])

  const setStatus = async (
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

  const loadMore = () => {
    void load(records.length, PAGE_SIZE)
  }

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

  if (loading && records.length === 0) {
    return (
      <div className="flex items-center justify-center h-full text-sm text-slate-500 dark:text-slate-400">
        Loading…
      </div>
    )
  }

  if (loadError && records.length === 0) {
    return (
      <div className="p-6 max-w-4xl mx-auto">
        <div className="card p-6 text-center max-w-md mx-auto mt-8">
          <div className="w-10 h-10 rounded-xl bg-red-50 text-red-600 ring-1 ring-inset ring-red-200/70 dark:bg-red-500/15 dark:text-red-400 dark:ring-red-500/20 flex items-center justify-center mx-auto mb-3">
            <IconAlertTriangle size={20} />
          </div>
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Could not load history
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 mb-4 break-words">
            {loadError}
          </p>
          <button
            type="button"
            onClick={() => void load(0, PAGE_SIZE)}
            className="btn-primary text-xs"
          >
            <IconRefresh size={13} />
            Retry
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className="p-6 max-w-4xl mx-auto">
      {loadError && (
        <div className="mb-4 rounded-xl border border-red-200 dark:border-red-500/30 bg-red-50 dark:bg-red-500/10 px-4 py-3 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs text-red-700 dark:text-red-300 min-w-0">
            <IconAlertTriangle size={15} className="flex-shrink-0" />
            <span className="truncate">{loadError}</span>
          </div>
          <button
            type="button"
            onClick={() => void load(0, Math.min(1000, Math.max(PAGE_SIZE, records.length)))}
            className="btn-secondary text-xs py-1 px-2.5 flex-shrink-0"
          >
            <IconRefresh size={12} />
            Retry
          </button>
        </div>
      )}
      <div className="mb-5">
        <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
          History
        </h1>
        <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
          All logged attendance records for the active semester
        </p>
      </div>

      {/* Filters */}
      {records.length > 0 && (
        <div className="flex flex-wrap items-center gap-2.5 mb-4">
          <div className="relative flex-1 min-w-[200px]">
            <IconSearch
              size={14}
              className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 dark:text-slate-500 pointer-events-none"
            />
            <input
              type="text"
              placeholder="Search subject, type, or YYYY-MM-DD…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full pl-8 pr-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-white/[0.1]
                         bg-white dark:bg-[#13161f] text-slate-900 dark:text-slate-100"
            />
          </div>

          <select
            value={subjectFilter}
            onChange={(e) => setSubjectFilter(e.target.value)}
            className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-white/[0.1]
                       bg-white dark:bg-[#13161f] text-slate-900 dark:text-slate-100"
          >
            <option value="all">All subjects</option>
            {subjectNames.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>

          <div className="inline-flex rounded-lg overflow-hidden border border-slate-200 dark:border-white/[0.1]">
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

      {records.length === 0 ? (
        <div className="border border-dashed border-slate-200 dark:border-white/[0.1] rounded-xl p-8 text-center bg-white/50 dark:bg-[#13161f]/40">
          <p className="text-sm text-slate-500 dark:text-slate-400">No attendance records yet.</p>
        </div>
      ) : filteredRecords.length === 0 ? (
        <div className="border border-dashed border-slate-200 dark:border-white/[0.1] rounded-xl p-8 text-center bg-white/50 dark:bg-[#13161f]/40">
          <p className="text-sm text-slate-500 dark:text-slate-400">
            No loaded records match the current filters.
          </p>
          {hasMore && (
            <button
              type="button"
              onClick={loadMore}
              disabled={loading}
              className="mt-3 btn-secondary text-xs"
            >
              {loading ? 'Loading…' : 'Load older records'}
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
                      className="grid grid-cols-[88px_minmax(150px,1fr)_68px_80px_60px_104px] gap-2 px-3 py-3 items-center
                                 border-b border-slate-100 dark:border-white/[0.06] last:border-0
                                 hover:bg-slate-50/70 dark:hover:bg-[#1a1f2e]/50 transition-colors"
                    >
                      <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap">
                        {formatDate(rec.date)}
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
                          className={`text-[11px] px-2 py-0.5 rounded-full font-medium whitespace-nowrap ${
                            STATUS_COLORS[rec.status]
                          }`}
                        >
                          {rec.status.charAt(0).toUpperCase() + rec.status.slice(1)}
                        </span>
                      </div>
                      <div>
                        {rec.auto_marked === 1 ? (
                          <span className="badge-auto text-[10px] uppercase tracking-wider">AUTO</span>
                        ) : (
                          <span className="badge-manual text-[10px] uppercase tracking-wider">MANUAL</span>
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
                              onClick={() => void setStatus(rec, st)}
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
                          onClick={() => void setStatus(rec, null)}
                          title={isOrphaned ? 'Archived/orphaned record' : 'Clear status (unmark)'}
                          aria-label="Clear status"
                          className={`p-0.5 rounded text-slate-400 transition-colors ${
                            isOrphaned
                              ? 'opacity-50 cursor-not-allowed'
                              : 'hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-500/10 dark:hover:text-red-400'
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
            <button
              type="button"
              onClick={loadMore}
              disabled={loading}
              className="mt-4 w-full btn-secondary py-2 text-xs"
            >
              {loading ? 'Loading…' : 'Load more'}
            </button>
          )}
        </>
      )}
    </div>
  )
}
