import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import type {
  Note,
  NoteArchiveState,
  NoteListFilter,
  NoteSortBy,
  Semester,
  Subject,
} from '../../shared/types'
import { extractMarkdownExcerpt } from '../utils/markdownParser'
import ConfirmModal from '../components/ConfirmModal'
import { toast } from '../components/Toast'
import {
  IconAlertTriangle,
  IconArchive,
  IconBookMarked,
  IconFileText,
  IconPlus,
  IconRefresh,
  IconRotateCcw,
  IconSearch,
  IconTrash,
  IconX,
} from '../components/Icons'

function formatUpdatedAt(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  const now = new Date()
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate()
  if (sameDay) {
    return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  }
  return date.toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' })
}

export default function NotesPage() {
  const navigate = useNavigate()
  const [notes, setNotes] = useState<Note[]>([])
  const [semesters, setSemesters] = useState<Semester[]>([])
  const [subjects, setSubjects] = useState<Subject[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)

  // Filters & search
  const [searchInput, setSearchInput] = useState('')
  const [debouncedQuery, setDebouncedQuery] = useState('')
  const [semesterFilter, setSemesterFilter] = useState<string>('all') // 'all' | 'standalone' | String(id)
  const [subjectFilter, setSubjectFilter] = useState<string>('all') // 'all' | 'standalone' | String(id)
  const [archiveState, setArchiveState] = useState<NoteArchiveState>('active')
  const [sortBy, setSortBy] = useState<NoteSortBy>('updated_at')

  const [busyNoteId, setBusyNoteId] = useState<number | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<Note | null>(null)
  const [deleting, setDeleting] = useState(false)

  const reqIdRef = useRef(0)
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  // Debounce search input slightly for smooth typing
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedQuery(searchInput)
    }, 150)
    return () => clearTimeout(timer)
  }, [searchInput])

  // Keyboard shortcut Ctrl/Cmd+N for new note
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'n') {
        const el = document.activeElement
        if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA')) return
        e.preventDefault()
        navigate('/notes/new', { state: { backTo: '/notes', backLabel: 'Notes' } })
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [navigate])

  const loadMetadata = useCallback(async () => {
    try {
      const semList = await window.api.semester.getAll()
      if (!mountedRef.current) return
      setSemesters(semList)

      if (semesterFilter !== 'all' && semesterFilter !== 'standalone') {
        const semId = Number(semesterFilter)
        const subs = await window.api.subjects.getAll(semId)
        if (!mountedRef.current) return
        setSubjects(subs)
      } else {
        const subs = await window.api.subjects.getAll()
        if (!mountedRef.current) return
        setSubjects(subs)
      }
    } catch {
      // Metadata failure will surface on notes load if persistent
    }
  }, [semesterFilter])

  const loadNotes = useCallback(async () => {
    const reqId = ++reqIdRef.current
    setLoadError(null)
    try {
      const filter: NoteListFilter = {
        archiveState,
        sortBy,
      }
      if (debouncedQuery.trim()) {
        filter.query = debouncedQuery.trim()
      }
      if (semesterFilter === 'standalone') {
        filter.semesterId = null
      } else if (semesterFilter !== 'all') {
        filter.semesterId = Number(semesterFilter)
      }
      if (subjectFilter === 'standalone') {
        filter.subjectId = null
      } else if (subjectFilter !== 'all') {
        filter.subjectId = Number(subjectFilter)
      }

      const list = await window.api.notes.list(filter)
      if (!mountedRef.current || reqId !== reqIdRef.current) return
      setNotes(list)
      setLoadError(null)
    } catch (err) {
      if (mountedRef.current && reqId === reqIdRef.current) {
        setLoadError(err instanceof Error ? err.message : 'Failed to load notes')
      }
    } finally {
      if (mountedRef.current && reqId === reqIdRef.current) {
        setLoading(false)
      }
    }
  }, [archiveState, sortBy, debouncedQuery, semesterFilter, subjectFilter])

  useEffect(() => {
    void loadMetadata()
  }, [loadMetadata])

  useEffect(() => {
    void loadNotes()
  }, [loadNotes])

  useEffect(() => {
    const onRefresh = () => {
      void loadMetadata()
      void loadNotes()
    }
    window.addEventListener('notes-changed', onRefresh)
    window.addEventListener('attendance-changed', onRefresh)
    window.addEventListener('chapters-changed', onRefresh)
    return () => {
      window.removeEventListener('notes-changed', onRefresh)
      window.removeEventListener('attendance-changed', onRefresh)
      window.removeEventListener('chapters-changed', onRefresh)
    }
  }, [loadMetadata, loadNotes])

  // Merge active/selected-semester subjects with any subjects referenced by loaded notes (e.g. archived or other semesters)
  const subjectOptions = useMemo(() => {
    const map = new Map<number, { id: number; name: string; suffix?: string }>()
    for (const s of subjects) {
      map.set(s.id, { id: s.id, name: s.name })
    }
    for (const n of notes) {
      if (n.subject_id && n.subject_name && !map.has(n.subject_id)) {
        map.set(n.subject_id, {
          id: n.subject_id,
          name: n.subject_name,
          suffix: n.subject_is_archived === 1 ? 'Archived' : undefined,
        })
      }
    }
    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name))
  }, [subjects, notes])

  const hasActiveFilters =
    searchInput.trim() !== '' ||
    semesterFilter !== 'all' ||
    subjectFilter !== 'all' ||
    archiveState !== 'active'

  const resetFilters = () => {
    setSearchInput('')
    setDebouncedQuery('')
    setSemesterFilter('all')
    setSubjectFilter('all')
    setArchiveState('active')
  }

  const handleToggleArchive = async (note: Note, e: React.MouseEvent) => {
    e.stopPropagation()
    if (busyNoteId !== null) return
    setBusyNoteId(note.id)
    try {
      if (note.archived_at) {
        await window.api.notes.restore(note.id)
        toast('Note restored', 'success')
      } else {
        await window.api.notes.archive(note.id)
        toast('Note archived', 'info')
      }
      window.dispatchEvent(new CustomEvent('notes-changed'))
      await loadNotes()
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to update note', 'error')
    } finally {
      if (mountedRef.current) setBusyNoteId(null)
    }
  }

  const confirmDelete = async () => {
    if (!deleteTarget || deleting) return
    setDeleting(true)
    try {
      await window.api.notes.delete(deleteTarget.id)
      if (!mountedRef.current) return
      toast(`Deleted "${deleteTarget.title || 'Untitled note'}"`, 'success')
      setDeleteTarget(null)
      window.dispatchEvent(new CustomEvent('notes-changed'))
      await loadNotes()
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to delete note', 'error')
    } finally {
      if (mountedRef.current) setDeleting(false)
    }
  }

  const handleNewNote = () => {
    const params = new URLSearchParams()
    if (semesterFilter !== 'all' && semesterFilter !== 'standalone') {
      params.set('semesterId', semesterFilter)
    }
    if (subjectFilter !== 'all' && subjectFilter !== 'standalone') {
      params.set('subjectId', subjectFilter)
    }
    const qs = params.toString()
    navigate(qs ? `/notes/new?${qs}` : '/notes/new', {
      state: { backTo: '/notes', backLabel: 'Notes' },
    })
  }

  return (
    <div className="p-6 max-w-5xl mx-auto space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Notes
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
            Local-first Markdown notes across subjects, chapters, and semesters
          </p>
        </div>

        <button type="button" onClick={handleNewNote} className="btn-primary text-xs">
          <IconPlus size={14} />
          New Note
        </button>
      </div>

      {loadError && (
        <div className="rounded-xl border border-red-200 dark:border-red-500/30 bg-red-50 dark:bg-red-500/10 px-4 py-3 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs text-red-700 dark:text-red-300 min-w-0">
            <IconAlertTriangle size={15} className="flex-shrink-0" />
            <span className="truncate">{loadError}</span>
          </div>
          <button
            type="button"
            onClick={() => void loadNotes()}
            className="btn-secondary text-xs py-1 px-2.5 flex-shrink-0"
          >
            <IconRefresh size={12} />
            Retry
          </button>
        </div>
      )}

      {/* Search & Filters */}
      <div className="card p-3.5 space-y-3">
        <div className="relative">
          <IconSearch
            size={15}
            className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none"
          />
          <input
            type="text"
            aria-label="Search notes"
            placeholder="Search note titles and Markdown content…"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            className="w-full pl-9 pr-8 py-2 rounded-lg border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#0b0d12] text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500"
          />
          {searchInput && (
            <button
              type="button"
              aria-label="Clear search"
              onClick={() => setSearchInput('')}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
            >
              <IconX size={13} />
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Filter by semester"
              value={semesterFilter}
              onChange={(e) => {
                setSemesterFilter(e.target.value)
                setSubjectFilter('all')
              }}
              className="border border-slate-200 dark:border-white/[0.1] rounded-lg px-2.5 py-1.5 text-xs bg-white dark:bg-[#0b0d12] text-slate-800 dark:text-slate-200"
            >
              <option value="all">All semesters</option>
              <option value="standalone">Standalone (No semester)</option>
              {semesters.map((s) => (
                <option key={s.id} value={String(s.id)}>
                  {s.name}
                  {s.is_archived === 1 ? ' (Archived)' : ''}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter by subject"
              value={subjectFilter}
              onChange={(e) => setSubjectFilter(e.target.value)}
              disabled={semesterFilter === 'standalone'}
              className="border border-slate-200 dark:border-white/[0.1] rounded-lg px-2.5 py-1.5 text-xs bg-white dark:bg-[#0b0d12] text-slate-800 dark:text-slate-200 disabled:opacity-50"
            >
              <option value="all">All subjects</option>
              <option value="standalone">No subject</option>
              {subjectOptions.map((s) => (
                <option key={s.id} value={String(s.id)}>
                  {s.name}
                  {s.suffix ? ` (${s.suffix})` : ''}
                </option>
              ))}
            </select>

            {/* Archive state toggle */}
            <div
              className="inline-flex rounded-lg overflow-hidden border border-slate-200 dark:border-white/[0.1]"
              role="group"
              aria-label="Archive filter"
            >
              {(
                [
                  { key: 'active', label: 'Active' },
                  { key: 'archived', label: 'Archived' },
                  { key: 'all', label: 'All' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.key}
                  type="button"
                  aria-pressed={archiveState === opt.key}
                  onClick={() => setArchiveState(opt.key)}
                  className={`px-2.5 py-1.5 text-xs font-medium border-r last:border-r-0 border-slate-200 dark:border-white/[0.1] transition-colors ${
                    archiveState === opt.key
                      ? 'bg-[#4f46e5] dark:bg-[#6366f1] text-white'
                      : 'bg-white dark:bg-[#0b0d12] text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-[#1a1f2e]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-2">
            <label htmlFor="notes-sort-select" className="text-xs text-slate-500 dark:text-slate-400">
              Sort:
            </label>
            <select
              id="notes-sort-select"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as NoteSortBy)}
              className="border border-slate-200 dark:border-white/[0.1] rounded-lg px-2.5 py-1.5 text-xs bg-white dark:bg-[#0b0d12] text-slate-800 dark:text-slate-200"
            >
              <option value="updated_at">Recently updated</option>
              <option value="title">Title (A–Z)</option>
            </select>
          </div>
        </div>
      </div>

      {/* Notes list */}
      {loading ? (
        <div className="py-12 text-center text-sm text-slate-500 dark:text-slate-400">
          Loading notes…
        </div>
      ) : notes.length === 0 ? (
        <div className="border border-dashed border-slate-200 dark:border-white/[0.1] rounded-xl p-10 text-center bg-white/50 dark:bg-[#13161f]/40">
          <div className="w-10 h-10 rounded-xl bg-slate-100 dark:bg-[#1a1f2e] text-slate-500 dark:text-slate-400 flex items-center justify-center mx-auto mb-3">
            <IconFileText size={20} />
          </div>
          {hasActiveFilters ? (
            <>
              <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
                No notes match your current filters
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 mb-4">
                Try clearing your search query or adjusting the semester, subject, or archive filter.
              </p>
              <button type="button" onClick={resetFilters} className="btn-secondary text-xs">
                Reset filters
              </button>
            </>
          ) : (
            <>
              <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
                No notes yet
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 mb-4">
                Create standalone study notes or link notes directly to your subjects and chapters.
              </p>
              <button type="button" onClick={handleNewNote} className="btn-primary text-xs">
                <IconPlus size={14} />
                Create your first note
              </button>
            </>
          )}
        </div>
      ) : (
        <div className="space-y-2.5">
          {notes.map((note) => {
            const excerpt = note.snippet?.trim() || extractMarkdownExcerpt(note.content, 150)
            const isArchived = note.archived_at !== null
            const isBusy = busyNoteId === note.id

            return (
              <div
                key={note.id}
                onClick={() =>
                  navigate(`/notes/${note.id}`, {
                    state: { backTo: '/notes', backLabel: 'Notes' },
                  })
                }
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault()
                    navigate(`/notes/${note.id}`, {
                      state: { backTo: '/notes', backLabel: 'Notes' },
                    })
                  }
                }}
                className={`card px-4 py-3.5 flex items-start justify-between gap-4 cursor-pointer hover:border-indigo-300/80 dark:hover:border-indigo-500/40 transition-colors ${
                  isArchived ? 'opacity-80' : ''
                }`}
              >
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span
                      className={`text-sm font-semibold truncate ${
                        note.title.trim()
                          ? 'text-slate-900 dark:text-slate-100'
                          : 'text-slate-400 dark:text-slate-500 italic'
                      }`}
                    >
                      {note.title.trim() || 'Untitled note'}
                    </span>

                    {note.subject_name ? (
                      <span className="badge bg-indigo-50 text-indigo-700 border border-indigo-200/70 dark:bg-indigo-500/15 dark:text-indigo-300 dark:border-indigo-500/25 text-[11px]">
                        {note.subject_name}
                        {note.subject_is_archived === 1 ? ' (Archived)' : ''}
                      </span>
                    ) : (
                      <span className="badge bg-slate-100 text-slate-600 dark:bg-[#1a1f2e] dark:text-slate-400 text-[11px]">
                        Standalone
                      </span>
                    )}

                    {note.chapter_name && (
                      <span className="inline-flex items-center gap-1 badge bg-slate-100 text-slate-700 dark:bg-[#1a1f2e] dark:text-slate-300 text-[11px]">
                        <IconBookMarked size={11} className="text-[#4f46e5] dark:text-indigo-400" />
                        {note.chapter_name}
                      </span>
                    )}

                    {note.semester_name && (
                      <span className="text-[11px] text-slate-500 dark:text-slate-400">
                        {note.semester_name}
                        {note.semester_is_archived === 1 ? ' (Archived)' : ''}
                      </span>
                    )}

                    {isArchived && (
                      <span className="badge status-yellow text-[10px] uppercase">Archived</span>
                    )}
                  </div>

                  {excerpt && (
                    <p className="text-xs text-slate-600 dark:text-slate-400 line-clamp-2 leading-relaxed">
                      {excerpt}
                    </p>
                  )}
                </div>

                <div className="flex items-center gap-1.5 flex-shrink-0">
                  <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums mr-1">
                    {formatUpdatedAt(note.updated_at)}
                  </span>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={(e) => void handleToggleArchive(note, e)}
                    title={isArchived ? 'Restore note' : 'Archive note'}
                    aria-label={isArchived ? `Restore ${note.title || 'note'}` : `Archive ${note.title || 'note'}`}
                    className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#1a1f2e] transition-colors"
                  >
                    {isArchived ? <IconRotateCcw size={14} /> : <IconArchive size={14} />}
                  </button>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={(e) => {
                      e.stopPropagation()
                      setDeleteTarget(note)
                    }}
                    title="Delete note"
                    aria-label={`Delete ${note.title || 'note'}`}
                    className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-500/10 transition-colors"
                  >
                    <IconTrash size={14} />
                  </button>
                </div>
              </div>
            )
          })}
        </div>
      )}

      <ConfirmModal
        open={deleteTarget !== null}
        title="Delete note permanently?"
        message={`Permanently delete "${deleteTarget?.title.trim() || 'Untitled note'}"? This cannot be undone.`}
        confirmLabel="Delete note"
        variant="danger"
        loading={deleting}
        onConfirm={() => void confirmDelete()}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  )
}
