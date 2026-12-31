import React, { useEffect, useState, useCallback, useMemo, useRef } from 'react'
import { useParams, useNavigate, useSearchParams } from 'react-router-dom'
import { whatIfMiss } from '../../shared/attendanceMath'
import type { Chapter, SubjectStats } from '../../shared/types'
import ChapterRatingControl, {
  CHAPTER_RATING_LEVELS,
  getChapterRatingMeta,
} from '../components/ChapterRatingControl'
import CondonationPanel from '../components/CondonationPanel'
import ConfirmModal from '../components/ConfirmModal'
import SubjectNotesTab from '../components/SubjectNotesTab'
import { toast } from '../components/Toast'
import {
  IconAlertTriangle,
  IconArrowLeft,
  IconBookMarked,
  IconCheck,
  IconFileText,
  IconPencil,
  IconPlus,
  IconRefresh,
  IconTrash,
  IconX,
} from '../components/Icons'

type ChapterFilter = 'all' | 'focus' | 'comfortable' | 'unstarted'

function WhatIfRow({
  label,
  currentPresent,
  currentTotal,
  addMiss,
  requirement,
}: {
  label: string
  currentPresent: number
  currentTotal: number
  addMiss: number
  requirement: number
}) {
  const { resultPct, safe } = whatIfMiss(currentPresent, currentTotal, addMiss, requirement)

  return (
    <div className="flex items-center justify-between py-2.5 border-b border-slate-100 dark:border-white/[0.06] last:border-0">
      <span className="text-sm text-slate-600 dark:text-slate-400">{label}</span>
      <div className="flex items-center gap-3">
        <span
          className={`text-sm font-medium tabular-nums ${
            safe ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'
          }`}
        >
          {resultPct.toFixed(1)}%
        </span>
        <span
          className={`text-xs px-2 py-0.5 rounded-full font-medium ${
            safe ? 'status-green' : 'status-red'
          }`}
        >
          {safe ? 'Safe' : 'Risky'}
        </span>
      </div>
    </div>
  )
}

export default function SubjectDetail() {
  const { id } = useParams()
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const subjectId = Number(id)

  const activeTab = searchParams.get('tab') === 'notes' ? 'notes' : 'overview'
  const chapterIdParamRaw = searchParams.get('chapterId')
  const selectedChapterParam =
    chapterIdParamRaw && Number.isInteger(Number(chapterIdParamRaw)) && Number(chapterIdParamRaw) > 0
      ? Number(chapterIdParamRaw)
      : null

  const [stats, setStats] = useState<SubjectStats | null>(null)
  const [chapters, setChapters] = useState<Chapter[]>([])
  const [noteCounts, setNoteCounts] = useState<{ total: number; byChapter: Record<number, number> }>({
    total: 0,
    byChapter: {},
  })
  const [requirement, setRequirement] = useState(75)
  const [customMiss, setCustomMiss] = useState(1)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)

  // Chapters state
  const [newChapterName, setNewChapterName] = useState('')
  const [newChapterRating, setNewChapterRating] = useState<number | null>(null)
  const [addingChapter, setAddingChapter] = useState(false)
  const [chapterFilter, setChapterFilter] = useState<ChapterFilter>('all')
  const [editingChapterId, setEditingChapterId] = useState<number | null>(null)
  const [editingChapterName, setEditingChapterName] = useState('')
  const [busyChapterId, setBusyChapterId] = useState<number | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<Chapter | null>(null)
  const [deletingChapter, setDeletingChapter] = useState(false)
  const reqIdRef = useRef(0)
  const mountedRef = useRef(true)
  const skipNextChaptersEventRef = useRef(false)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  // Reset per-subject UI state whenever route param subjectId changes
  useEffect(() => {
    setLoading(true)
    setNewChapterName('')
    setNewChapterRating(null)
    setChapterFilter('all')
    setEditingChapterId(null)
    setEditingChapterName('')
    setDeleteTarget(null)
    setBusyChapterId(null)
  }, [subjectId])

  const handleBack = () => {
    if (window.history.state && window.history.state.idx > 0) {
      navigate(-1)
    } else {
      navigate('/academics')
    }
  }

  const load = useCallback(async () => {
    const reqId = ++reqIdRef.current
    setLoadError(null)
    try {
      if (!Number.isInteger(subjectId) || subjectId <= 0) {
        if (!mountedRef.current || reqId !== reqIdRef.current) return
        setStats(null)
        setChapters([])
        return
      }

      const [allStats, semester] = await Promise.all([
        window.api.attendance.getSubjectStats(),
        window.api.semester.getActive(),
      ])
      if (!mountedRef.current || reqId !== reqIdRef.current) return

      const found = allStats.find((s) => s.subject.id === subjectId) ?? null
      setStats(found)
      setRequirement(found?.requirement ?? semester?.requirement ?? 75)

      if (!found) {
        setChapters([])
        setNoteCounts({ total: 0, byChapter: {} })
        return
      }

      const [subjectChapters, subjectNoteCounts] = await Promise.all([
        window.api.chapters.getBySubject(subjectId),
        window.api.notes.getSubjectCounts(subjectId),
      ])
      if (!mountedRef.current || reqId !== reqIdRef.current) return
      setChapters(subjectChapters)
      setNoteCounts(subjectNoteCounts)
      setLoadError(null)
    } catch (err) {
      if (mountedRef.current && reqId === reqIdRef.current) {
        setLoadError(err instanceof Error ? err.message : 'Failed to load subject details')
      }
    } finally {
      if (mountedRef.current && reqId === reqIdRef.current) {
        setLoading(false)
      }
    }
  }, [subjectId])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    const onAttendanceChanged = () => {
      void load()
    }
    const onChaptersChanged = () => {
      if (skipNextChaptersEventRef.current) {
        skipNextChaptersEventRef.current = false
        return
      }
      void load()
    }
    const onNotesChanged = () => {
      void load()
    }
    window.addEventListener('attendance-changed', onAttendanceChanged)
    window.addEventListener('chapters-changed', onChaptersChanged)
    window.addEventListener('notes-changed', onNotesChanged)
    return () => {
      window.removeEventListener('attendance-changed', onAttendanceChanged)
      window.removeEventListener('chapters-changed', onChaptersChanged)
      window.removeEventListener('notes-changed', onNotesChanged)
    }
  }, [load])

  const emitChaptersChangedAndReload = async () => {
    skipNextChaptersEventRef.current = true
    window.dispatchEvent(new CustomEvent('chapters-changed'))
    await load()
  }

  const handleAddChapter = async (e: React.FormEvent) => {
    e.preventDefault()
    if (addingChapter || !stats) return
    const trimmed = newChapterName.trim()
    if (!trimmed) {
      toast('Enter a chapter name', 'error')
      return
    }
    setAddingChapter(true)
    try {
      await window.api.chapters.create({
        subject_id: stats.subject.id,
        name: trimmed,
        rating: newChapterRating,
      })
      if (!mountedRef.current) return
      setNewChapterName('')
      setNewChapterRating(null)
      toast('Chapter added', 'success')
      await emitChaptersChangedAndReload()
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to add chapter', 'error')
    } finally {
      if (mountedRef.current) {
        setAddingChapter(false)
      }
    }
  }

  const handleSetRating = async (chapterId: number, nextRating: number | null) => {
    setBusyChapterId(chapterId)
    try {
      await window.api.chapters.setRating(chapterId, nextRating)
      await emitChaptersChangedAndReload()
    } catch {
      toast('Failed to update comfort rating', 'error')
    } finally {
      if (mountedRef.current) {
        setBusyChapterId(null)
      }
    }
  }

  const startEditChapter = (ch: Chapter) => {
    setEditingChapterId(ch.id)
    setEditingChapterName(ch.name)
  }

  const saveEditChapter = async (ch: Chapter) => {
    const trimmed = editingChapterName.trim()
    if (!trimmed) {
      toast('Chapter name cannot be empty', 'error')
      return
    }
    if (trimmed === ch.name) {
      setEditingChapterId(null)
      return
    }
    setBusyChapterId(ch.id)
    try {
      await window.api.chapters.update(ch.id, { name: trimmed })
      if (!mountedRef.current) return
      setEditingChapterId(null)
      toast('Chapter renamed', 'success')
      await emitChaptersChangedAndReload()
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to rename chapter', 'error')
    } finally {
      if (mountedRef.current) {
        setBusyChapterId(null)
      }
    }
  }

  const confirmDeleteChapter = async () => {
    if (!deleteTarget) return
    setDeletingChapter(true)
    try {
      await window.api.chapters.delete(deleteTarget.id)
      if (!mountedRef.current) return
      if (editingChapterId === deleteTarget.id) {
        setEditingChapterId(null)
      }
      toast(`Deleted "${deleteTarget.name}"`, 'success')
      setDeleteTarget(null)
      await emitChaptersChangedAndReload()
    } catch {
      toast('Failed to delete chapter', 'error')
    } finally {
      if (mountedRef.current) {
        setDeletingChapter(false)
      }
    }
  }

  const chapterCounts = useMemo(() => {
    let focus = 0
    let comfortable = 0
    let unstarted = 0
    for (const ch of chapters) {
      if (ch.rating === null) unstarted++
      else if (ch.rating <= 3) focus++
      else comfortable++
    }
    return { all: chapters.length, focus, comfortable, unstarted }
  }, [chapters])

  const filteredChapters = useMemo(() => {
    return chapters.filter((ch) => {
      if (chapterFilter === 'focus') return ch.rating !== null && ch.rating <= 3
      if (chapterFilter === 'comfortable') return ch.rating !== null && ch.rating >= 4
      if (chapterFilter === 'unstarted') return ch.rating === null
      return true
    })
  }, [chapters, chapterFilter])

  if (loading) {
    return (
      <div className="flex items-center justify-center h-full text-sm text-slate-500 dark:text-slate-400">
        Loading…
      </div>
    )
  }

  if (loadError && !stats) {
    return (
      <div className="p-6 max-w-3xl mx-auto">
        <button
          type="button"
          onClick={handleBack}
          className="inline-flex items-center gap-1.5 text-sm text-[#4f46e5] dark:text-indigo-400 hover:underline mb-4"
        >
          <IconArrowLeft size={14} />
          Back
        </button>
        <div className="card p-6 text-center max-w-md mx-auto mt-4">
          <div className="w-10 h-10 rounded-xl bg-red-50 text-red-600 ring-1 ring-inset ring-red-200/70 dark:bg-red-500/15 dark:text-red-400 dark:ring-red-500/20 flex items-center justify-center mx-auto mb-3">
            <IconAlertTriangle size={20} />
          </div>
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Could not load subject details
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

  if (!stats) {
    return (
      <div className="p-6 max-w-3xl mx-auto">
        <button
          type="button"
          onClick={handleBack}
          className="inline-flex items-center gap-1.5 text-sm text-[#4f46e5] dark:text-indigo-400 hover:underline mb-4"
        >
          <IconArrowLeft size={14} />
          Back
        </button>
        <p className="text-sm text-slate-500 dark:text-slate-400">Subject not found.</p>
      </div>
    )
  }

  const {
    subject,
    total,
    present,
    absent,
    cancelled,
    percentage,
    safeBunks,
    lecturesNeeded,
    status,
    componentStats,
  } = stats

  const statusColors = {
    green: {
      text: 'text-emerald-600 dark:text-emerald-400',
      bar: 'bg-emerald-500',
      badge: 'status-green',
    },
    yellow: {
      text: 'text-amber-600 dark:text-amber-400',
      bar: 'bg-amber-500',
      badge: 'status-yellow',
    },
    red: {
      text: 'text-red-600 dark:text-red-400',
      bar: 'bg-red-500',
      badge: 'status-red',
    },
  }
  const c = statusColors[status]

  const customSim = whatIfMiss(present, total, customMiss, requirement)
  const shortComponents = (componentStats ?? []).filter((comp) => {
    if (comp.total <= 0) return false
    const compReq = comp.requirement ?? requirement
    return (
      comp.status === 'red' ||
      comp.status === 'yellow' ||
      (compReq > 0 && comp.percentage + 1e-9 < compReq)
    )
  })

  return (
    <div className="p-6 max-w-3xl mx-auto space-y-6">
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
      <div>
        <button
          type="button"
          onClick={handleBack}
          className="inline-flex items-center gap-1.5 text-sm text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 mb-4 transition-colors"
        >
          <IconArrowLeft size={14} />
          Back
        </button>

        {/* Header */}
        <div className="flex items-start justify-between gap-4">
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
              {subject.name}
            </h1>
            <div className="flex flex-wrap gap-1.5 mt-2">
              {subject.has_lecture ? (
                <span className="badge bg-indigo-50 text-indigo-700 border border-indigo-200/70 dark:bg-indigo-500/15 dark:text-indigo-300 dark:border-indigo-500/25">
                  Lecture
                </span>
              ) : null}
              {subject.has_practical ? <span className="badge status-green">Practical</span> : null}
              {subject.has_tutorial ? <span className="badge status-yellow">Tutorial</span> : null}
            </div>
          </div>
          <div className="text-right flex-shrink-0">
            <div className={`text-3xl font-bold tabular-nums ${c.text}`}>
              {percentage.toFixed(1)}%
            </div>
            <div className="flex items-center justify-end gap-1.5 mt-1 flex-wrap">
              <span
                className={`inline-block text-xs px-2.5 py-0.5 rounded-full font-medium ${c.badge}`}
              >
                {total === 0
                  ? 'No classes yet'
                  : status === 'green'
                  ? 'Actual: On track'
                  : status === 'yellow'
                  ? 'Actual: Borderline'
                  : 'Actual: Critical'}
              </span>
              {(stats.condonedCount ?? 0) > 0 && stats.adjustedPercentage !== undefined && (
                <span className="inline-block text-xs px-2.5 py-0.5 rounded-full font-medium bg-indigo-50 text-indigo-700 border border-indigo-200/70 dark:bg-indigo-500/15 dark:text-indigo-300 dark:border-indigo-500/25 tabular-nums">
                  Adjusted: {stats.adjustedPercentage.toFixed(1)}% (+{stats.condonedCount})
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Progress bar */}
        <div className="h-2 bg-slate-200/70 dark:bg-[#1a1f2e] rounded-full overflow-hidden mt-4">
          <div
            className={`h-2 rounded-full transition-all duration-300 ${c.bar}`}
            style={{ width: `${Math.min(100, percentage)}%` }}
          />
        </div>
      </div>

      {shortComponents.length > 0 && (
        <div className="rounded-xl border border-amber-200 dark:border-amber-500/30 bg-amber-50 dark:bg-amber-500/10 px-4 py-3 flex items-start gap-2.5">
          <IconAlertTriangle
            size={16}
            className="text-amber-600 dark:text-amber-400 mt-0.5 flex-shrink-0"
          />
          <div className="text-xs text-amber-900 dark:text-amber-200 leading-relaxed">
            <div className="font-semibold">
              Component attendance shortage
              {status === 'green' ? ' (overall subject % is on track)' : ''}
            </div>
            <div className="mt-0.5 tabular-nums">
              {shortComponents
                .map(
                  (comp) =>
                    `${comp.type}: ${comp.percentage.toFixed(1)}% (target ${comp.requirement ?? requirement}%)`
                )
                .join(' · ')}
            </div>
          </div>
        </div>
      )}

      {/* Workspace Tabs */}
      <div className="border-b border-slate-200/80 dark:border-white/[0.08] flex items-center gap-1">
        <button
          type="button"
          onClick={() => setSearchParams({})}
          className={`px-3.5 py-2 text-sm font-medium border-b-2 transition-colors whitespace-nowrap ${
            activeTab === 'overview'
              ? 'border-[#4f46e5] dark:border-[#6366f1] text-[#4f46e5] dark:text-indigo-300'
              : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
          }`}
        >
          Overview &amp; Chapters
        </button>
        <button
          type="button"
          onClick={() => setSearchParams({ tab: 'notes' })}
          className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium border-b-2 transition-colors whitespace-nowrap ${
            activeTab === 'notes'
              ? 'border-[#4f46e5] dark:border-[#6366f1] text-[#4f46e5] dark:text-indigo-300'
              : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
          }`}
        >
          <IconFileText size={14} />
          <span>Notes</span>
          {noteCounts.total > 0 && (
            <span className="text-[11px] px-1.5 py-0.5 rounded-full bg-indigo-50 text-[#4f46e5] dark:bg-indigo-500/15 dark:text-indigo-300 tabular-nums">
              {noteCounts.total}
            </span>
          )}
        </button>
      </div>

      {activeTab === 'notes' ? (
        <SubjectNotesTab
          subjectId={subject.id}
          subjectName={subject.name}
          chapters={chapters}
          initialChapterId={selectedChapterParam}
          onChanged={() => void load()}
        />
      ) : (
        <>

      {/* Chapters & Comfort Rating */}
      <section className="card p-0 overflow-hidden" aria-labelledby="chapters-section-title">
        <div className="px-5 py-4 border-b border-slate-100 dark:border-white/[0.06] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-indigo-50 dark:bg-indigo-500/15 text-[#4f46e5] dark:text-indigo-400 flex items-center justify-center flex-shrink-0">
              <IconBookMarked size={16} />
            </div>
            <div>
              <h2
                id="chapters-section-title"
                className="text-sm font-semibold text-slate-900 dark:text-slate-100"
              >
                Chapters &amp; Comfort Rating
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Leave unstarted chapters unrated; chapters rated 1–3/5 appear on your Dashboard focus list.
              </p>
            </div>
          </div>
        </div>

        {/* Quick-add form */}
        <form
          onSubmit={(e) => void handleAddChapter(e)}
          className="px-5 py-3.5 bg-slate-50/70 dark:bg-[#0b0d12]/60 border-b border-slate-100 dark:border-white/[0.06] flex flex-col sm:flex-row gap-2.5"
        >
          <input
            type="text"
            aria-label="New chapter name"
            placeholder="Add chapter (e.g. Dynamic Programming)…"
            value={newChapterName}
            onChange={(e) => setNewChapterName(e.target.value)}
            className="flex-1 border border-slate-200 dark:border-white/[0.1] rounded-lg px-3 py-2 text-sm
                       bg-white dark:bg-[#13161f] text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500"
          />
          <select
            aria-label="Initial comfort rating"
            value={newChapterRating === null ? '' : String(newChapterRating)}
            onChange={(e) =>
              setNewChapterRating(e.target.value === '' ? null : Number(e.target.value))
            }
            className="border border-slate-200 dark:border-white/[0.1] rounded-lg px-2.5 py-2 text-xs font-medium
                       bg-white dark:bg-[#13161f] text-slate-700 dark:text-slate-200"
          >
            <option value="">Not started (unrated)</option>
            {CHAPTER_RATING_LEVELS.map((lvl) => (
              <option key={lvl.value} value={String(lvl.value)}>
                {lvl.shortLabel}
              </option>
            ))}
          </select>
          <button type="submit" disabled={addingChapter} className="btn-primary text-xs whitespace-nowrap">
            <IconPlus size={14} />
            {addingChapter ? 'Adding…' : 'Add chapter'}
          </button>
        </form>

        {/* Filter bar */}
        {chapters.length > 0 && (
          <div className="px-5 py-2.5 border-b border-slate-100 dark:border-white/[0.06] flex flex-wrap gap-1.5">
            {(
              [
                { key: 'all', label: `All (${chapterCounts.all})` },
                { key: 'focus', label: `Needs Focus 1–3 (${chapterCounts.focus})` },
                { key: 'comfortable', label: `Comfortable 4–5 (${chapterCounts.comfortable})` },
                { key: 'unstarted', label: `Not Started (${chapterCounts.unstarted})` },
              ] as const
            ).map((tab) => (
              <button
                key={tab.key}
                type="button"
                aria-pressed={chapterFilter === tab.key}
                onClick={() => setChapterFilter(tab.key)}
                className={`px-2.5 py-1 rounded-lg text-xs font-medium transition-colors ${
                  chapterFilter === tab.key
                    ? 'bg-indigo-50 text-[#4f46e5] dark:bg-indigo-500/15 dark:text-indigo-300'
                    : 'text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-[#1a1f2e] hover:text-slate-800 dark:hover:text-slate-200'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        )}

        {/* Chapters list */}
        {chapters.length === 0 ? (
          <div className="px-5 py-8 text-center">
            <p className="text-sm text-slate-500 dark:text-slate-400">
              No chapters added for {subject.name} yet.
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              Add syllabus units above — leave them unrated until you start studying them.
            </p>
          </div>
        ) : filteredChapters.length === 0 ? (
          <div className="px-5 py-7 text-center text-sm text-slate-500 dark:text-slate-400">
            No chapters match this filter.
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-white/[0.06]">
            {filteredChapters.map((ch) => {
              const meta = getChapterRatingMeta(ch.rating)
              const isEditing = editingChapterId === ch.id
              const isBusy = busyChapterId === ch.id

              return (
                <div
                  key={ch.id}
                  className="px-5 py-3.5 flex flex-col gap-2.5 hover:bg-slate-50/70 dark:hover:bg-[#1a1f2e]/40 transition-colors"
                >
                  <div className="flex items-center justify-between gap-3">
                    {isEditing ? (
                      <div className="flex items-center gap-2 flex-1 min-w-0">
                        <input
                          type="text"
                          aria-label="Edit chapter name"
                          value={editingChapterName}
                          onChange={(e) => setEditingChapterName(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') void saveEditChapter(ch)
                            if (e.key === 'Escape') setEditingChapterId(null)
                          }}
                          autoFocus
                          className="flex-1 border border-slate-300 dark:border-white/[0.15] rounded-lg px-2.5 py-1 text-sm bg-white dark:bg-[#0b0d12] text-slate-900 dark:text-slate-100"
                        />
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void saveEditChapter(ch)}
                          className="btn-primary px-2.5 py-1 text-xs"
                        >
                          <IconCheck size={13} />
                          Save
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingChapterId(null)}
                          className="btn-secondary px-2 py-1 text-xs"
                          aria-label="Cancel rename"
                        >
                          <IconX size={13} />
                        </button>
                      </div>
                    ) : (
                      <div className="flex items-center gap-2 min-w-0 flex-1 flex-wrap">
                        <span className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                          {ch.name}
                        </span>
                        {meta ? (
                          <span
                            className={`inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-medium border ${meta.pillClass}`}
                          >
                            {meta.shortLabel}
                          </span>
                        ) : (
                          <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-medium bg-slate-100 text-slate-500 border border-slate-200/80 dark:bg-[#1a1f2e] dark:text-slate-400 dark:border-white/[0.08]">
                            Not started
                          </span>
                        )}
                        {(noteCounts.byChapter[ch.id] ?? 0) > 0 && (
                          <button
                            type="button"
                            onClick={() => setSearchParams({ tab: 'notes', chapterId: String(ch.id) })}
                            title="View notes for this chapter"
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-medium bg-indigo-50 text-[#4f46e5] border border-indigo-200/70 hover:bg-indigo-100 dark:bg-indigo-500/15 dark:text-indigo-300 dark:border-indigo-500/25 dark:hover:bg-indigo-500/25 transition-colors tabular-nums"
                          >
                            <IconFileText size={11} />
                            <span>
                              {noteCounts.byChapter[ch.id]} note
                              {noteCounts.byChapter[ch.id] !== 1 ? 's' : ''}
                            </span>
                          </button>
                        )}
                      </div>
                    )}

                    {!isEditing && (
                      <div className="flex items-center gap-1 flex-shrink-0">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() =>
                            navigate(`/notes/new?subjectId=${subject.id}&chapterId=${ch.id}`, {
                              state: {
                                backTo: `/subjects/${subject.id}?tab=notes`,
                                backLabel: subject.name,
                              },
                            })
                          }
                          title="New note for this chapter"
                          aria-label={`New note for ${ch.name}`}
                          className="p-1.5 rounded-lg text-slate-400 hover:text-[#4f46e5] dark:hover:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-500/15 transition-colors"
                        >
                          <IconPlus size={13} />
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => startEditChapter(ch)}
                          title="Rename chapter"
                          aria-label={`Rename ${ch.name}`}
                          className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#1a1f2e] transition-colors"
                        >
                          <IconPencil size={13} />
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => setDeleteTarget(ch)}
                          title="Delete chapter"
                          aria-label={`Delete ${ch.name}`}
                          className="p-1.5 rounded-lg text-red-500 hover:bg-red-50 dark:hover:bg-red-500/10 transition-colors"
                        >
                          <IconTrash size={13} />
                        </button>
                      </div>
                    )}
                  </div>

                  <div>
                    <ChapterRatingControl
                      value={ch.rating}
                      disabled={isBusy}
                      onChange={(next) => void handleSetRating(ch.id, next)}
                    />
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </section>

      {/* Stats grid */}
      <div className="grid grid-cols-3 gap-3">
        {[
          { label: 'Present', value: present },
          { label: 'Absent', value: absent },
          { label: 'Total', value: total },
        ].map((s) => (
          <div key={s.label} className="card text-center py-3.5">
            <div className="text-xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
              {s.value}
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">{s.label}</div>
          </div>
        ))}
      </div>

      {/* Detail rows */}
      <div className="card p-0 overflow-hidden">
        {[
          { label: 'Requirement', value: `${requirement}%` },
          {
            label: 'Safe bunks remaining',
            value: safeBunks === -1 ? '∞ (0% requirement)' : total === 0 ? '—' : safeBunks,
            valueClass:
              safeBunks === -1
                ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                : total === 0
                ? 'text-slate-500 dark:text-slate-400'
                : safeBunks > 0
                ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                : 'text-red-600 dark:text-red-400 font-semibold',
          },
          {
            label: 'Lectures needed to reach requirement',
            value:
              lecturesNeeded === -1
                ? 'Impossible (100% req)'
                : lecturesNeeded > 0
                ? lecturesNeeded
                : '—',
            valueClass:
              lecturesNeeded === -1 || lecturesNeeded > 0
                ? 'text-red-600 dark:text-red-400 font-medium'
                : 'text-emerald-600 dark:text-emerald-400',
          },
          { label: 'Cancelled classes', value: cancelled },
        ].map(({ label, value, valueClass }) => (
          <div
            key={label}
            className="flex items-center justify-between px-4 py-3 border-b border-slate-100 dark:border-white/[0.06] last:border-0"
          >
            <span className="text-sm text-slate-600 dark:text-slate-400">{label}</span>
            <span className={`text-sm tabular-nums ${valueClass ?? 'text-slate-900 dark:text-slate-100'}`}>
              {value}
            </span>
          </div>
        ))}
      </div>

      {/* Component-wise breakdown */}
      {componentStats && componentStats.length > 0 && (
        <div className="card p-0 overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-100 dark:border-white/[0.06]">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Component Breakdown
            </h2>
          </div>
          <div className="divide-y divide-slate-100 dark:divide-white/[0.06]">
            {componentStats.map((comp) => {
              const compReq = comp.requirement ?? requirement
              const compOk = comp.total === 0 || compReq <= 0 || comp.percentage + 1e-9 >= compReq
              const compSubLabel =
                comp.safeBunks === -1
                  ? '∞ safe bunks'
                  : compOk && comp.total > 0 && comp.safeBunks !== undefined
                  ? `${comp.safeBunks} safe bunk${comp.safeBunks !== 1 ? 's' : ''}`
                  : comp.lecturesNeeded === -1
                  ? '100% unreachable'
                  : comp.lecturesNeeded && comp.lecturesNeeded > 0
                  ? `Need ${comp.lecturesNeeded}`
                  : null
              return (
                <div
                  key={comp.type}
                  className="flex items-center justify-between px-4 py-3 gap-4"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-medium text-slate-900 dark:text-slate-100">
                        {comp.type}
                      </span>
                      <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                        Target {compReq}%
                      </span>
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                      {comp.present}P · {comp.absent}A · {comp.cancelled}C ({comp.total} counted)
                    </div>
                  </div>
                  <div className="text-right">
                    <div
                      className={`text-sm font-semibold tabular-nums ${
                        compOk
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-red-600 dark:text-red-400'
                      }`}
                    >
                      {comp.total > 0 ? `${comp.percentage.toFixed(1)}%` : '—'}
                    </div>
                    {(comp.condonedCount ?? 0) > 0 && comp.adjustedPercentage !== undefined && (
                      <div className="text-[11px] font-medium text-indigo-600 dark:text-indigo-400 tabular-nums">
                        Adjusted: {comp.adjustedPercentage.toFixed(1)}% (+{comp.condonedCount})
                      </div>
                    )}
                    {compSubLabel && (
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                        {compSubLabel}
                      </div>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      )}

      {/* What-If Calculator */}
      <div className="card p-0 overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-100 dark:border-white/[0.06]">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            What-If Calculator
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Simulate missing upcoming classes
          </p>
        </div>

        {/* Interactive slider / stepper */}
        <div className="px-4 py-3.5 bg-slate-50/70 dark:bg-[#0b0d12]/60 border-b border-slate-100 dark:border-white/[0.06]">
          <div className="flex items-center justify-between gap-4 mb-2">
            <label className="text-xs font-medium text-slate-600 dark:text-slate-400">
              Miss next{' '}
              <strong className="text-slate-900 dark:text-slate-100 tabular-nums">
                {customMiss}
              </strong>{' '}
              class{customMiss !== 1 ? 'es' : ''}
            </label>
            <div className="flex items-center gap-2.5">
              <span
                className={`text-sm font-semibold tabular-nums ${
                  customSim.safe
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-red-600 dark:text-red-400'
                }`}
              >
                {customSim.resultPct.toFixed(1)}%
              </span>
              <span
                className={`text-xs px-2 py-0.5 rounded-full font-medium ${
                  customSim.safe ? 'status-green' : 'status-red'
                }`}
              >
                {customSim.safe ? 'Safe' : 'Risky'}
              </span>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setCustomMiss((n) => Math.max(1, n - 1))}
              className="btn-secondary px-2 py-1 text-xs"
              aria-label="Decrease missed classes"
            >
              −
            </button>
            <input
              type="range"
              aria-label="Custom missed classes simulation"
              min={1}
              max={15}
              value={customMiss}
              onChange={(e) => setCustomMiss(Number(e.target.value))}
              className="flex-1 accent-[#4f46e5] dark:accent-[#6366f1] cursor-pointer"
            />
            <button
              type="button"
              onClick={() => setCustomMiss((n) => Math.min(15, n + 1))}
              className="btn-secondary px-2 py-1 text-xs"
              aria-label="Increase missed classes"
            >
              +
            </button>
          </div>
        </div>

        <div className="px-4">
          {[1, 2, 3].map((n) => (
            <WhatIfRow
              key={n}
              label={`Miss next ${n} class${n > 1 ? 'es' : ''}`}
              currentPresent={present}
              currentTotal={total}
              addMiss={n}
              requirement={requirement}
            />
          ))}
        </div>
      </div>

      {/* Duty & Medical Condonation Adjustments */}
      <CondonationPanel subjectId={subject.id} subjectName={subject.name} />
        </>
      )}

      <ConfirmModal
        open={!!deleteTarget}
        title="Delete chapter?"
        message={
          deleteTarget && (noteCounts.byChapter[deleteTarget.id] ?? 0) > 0
            ? `Delete "${deleteTarget.name}" from ${subject.name}? Its ${noteCounts.byChapter[deleteTarget.id]} linked note(s) will be preserved as general notes under ${subject.name}.`
            : `Delete "${deleteTarget?.name ?? ''}" from ${subject.name}?`
        }
        confirmLabel="Delete chapter"
        variant="danger"
        loading={deletingChapter}
        onConfirm={() => void confirmDeleteChapter()}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  )
}
