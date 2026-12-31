import React, { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import type { Chapter, Note, NoteArchiveState, NoteListFilter, NoteSortBy } from '../../shared/types'
import { extractMarkdownExcerpt } from '../utils/markdownParser'
import ConfirmModal from './ConfirmModal'
import { toast } from './Toast'
import {
  IconArchive,
  IconBookMarked,
  IconFileText,
  IconPlus,
  IconRotateCcw,
  IconSearch,
  IconTrash,
  IconX,
} from './Icons'

interface SubjectNotesTabProps {
  subjectId: number
  subjectName: string
  chapters: Chapter[]
  initialChapterId?: number | null
  onChanged?: () => void
}

export default function SubjectNotesTab({
  subjectId,
  subjectName,
  chapters,
  initialChapterId = null,
  onChanged,
}: SubjectNotesTabProps) {
  const navigate = useNavigate()
  const [notes, setNotes] = useState<Note[]>([])
  const [loading, setLoading] = useState(true)
  const [searchInput, setSearchInput] = useState('')
  const [debouncedQuery, setDebouncedQuery] = useState('')
  const [chapterFilter, setChapterFilter] = useState<string>(
    initialChapterId ? String(initialChapterId) : 'all'
  )
  const [archiveState, setArchiveState] = useState<NoteArchiveState>('active')
  const [sortBy, setSortBy] = useState<NoteSortBy>('updated_at')
  const [deleteTarget, setDeleteTarget] = useState<Note | null>(null)
  const [deleting, setDeleting] = useState(false)

  useEffect(() => {
    if (initialChapterId) {
      setChapterFilter(String(initialChapterId))
    }
  }, [initialChapterId])

  useEffect(() => {
    const t = setTimeout(() => setDebouncedQuery(searchInput), 150)
    return () => clearTimeout(t)
  }, [searchInput])

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const filter: NoteListFilter = {
        subjectId,
        archiveState,
        sortBy,
      }
      if (debouncedQuery.trim()) filter.query = debouncedQuery.trim()
      if (chapterFilter === 'none') filter.chapterId = null
      else if (chapterFilter !== 'all') filter.chapterId = Number(chapterFilter)

      const list = await window.api.notes.list(filter)
      setNotes(list)
    } catch {
      toast('Failed to load subject notes', 'error')
    } finally {
      setLoading(false)
    }
  }, [subjectId, archiveState, sortBy, debouncedQuery, chapterFilter])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    const onRefresh = () => {
      void load()
    }
    window.addEventListener('notes-changed', onRefresh)
    return () => window.removeEventListener('notes-changed', onRefresh)
  }, [load])

  const handleCreateNote = () => {
    const params = new URLSearchParams({ subjectId: String(subjectId) })
    if (chapterFilter !== 'all' && chapterFilter !== 'none') {
      params.set('chapterId', chapterFilter)
    }
    navigate(`/notes/new?${params.toString()}`, {
      state: {
        backTo: `/subjects/${subjectId}?tab=notes`,
        backLabel: subjectName,
      },
    })
  }

  const handleToggleArchive = async (note: Note, e: React.MouseEvent) => {
    e.stopPropagation()
    try {
      if (note.archived_at) {
        await window.api.notes.restore(note.id)
        toast('Note restored', 'success')
      } else {
        await window.api.notes.archive(note.id)
        toast('Note archived', 'info')
      }
      window.dispatchEvent(new CustomEvent('notes-changed'))
      onChanged?.()
      await load()
    } catch {
      toast('Failed to update note', 'error')
    }
  }

  const confirmDelete = async () => {
    if (!deleteTarget || deleting) return
    setDeleting(true)
    try {
      await window.api.notes.delete(deleteTarget.id)
      toast('Note deleted', 'success')
      setDeleteTarget(null)
      window.dispatchEvent(new CustomEvent('notes-changed'))
      onChanged?.()
      await load()
    } catch {
      toast('Failed to delete note', 'error')
    } finally {
      setDeleting(false)
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Notes for {subjectName}
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            General subject notes and chapter-linked study material
          </p>
        </div>
        <button type="button" onClick={handleCreateNote} className="btn-primary text-xs">
          <IconPlus size={14} />
          New Note
        </button>
      </div>

      {/* Filter & Search Bar */}
      <div className="card p-3 space-y-2.5">
        <div className="relative">
          <IconSearch
            size={14}
            className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none"
          />
          <input
            type="text"
            aria-label={`Search notes in ${subjectName}`}
            placeholder={`Search ${subjectName} notes…`}
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            className="w-full pl-8 pr-8 py-1.5 rounded-lg border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#0b0d12] text-xs text-slate-900 dark:text-slate-100"
          />
          {searchInput && (
            <button
              type="button"
              onClick={() => setSearchInput('')}
              aria-label="Clear search"
              className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
            >
              <IconX size={12} />
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Filter by chapter"
              value={chapterFilter}
              onChange={(e) => setChapterFilter(e.target.value)}
              className="border border-slate-200 dark:border-white/[0.1] rounded-lg px-2.5 py-1 text-xs bg-white dark:bg-[#0b0d12] text-slate-800 dark:text-slate-200"
            >
              <option value="all">All chapters</option>
              <option value="none">General (No chapter)</option>
              {chapters.map((ch) => (
                <option key={ch.id} value={String(ch.id)}>
                  {ch.name}
                </option>
              ))}
            </select>

            <div className="inline-flex rounded-lg overflow-hidden border border-slate-200 dark:border-white/[0.1]">
              {(
                [
                  { key: 'active', label: 'Active' },
                  { key: 'archived', label: 'Archived' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.key}
                  type="button"
                  onClick={() => setArchiveState(opt.key)}
                  className={`px-2.5 py-1 text-xs font-medium border-r last:border-r-0 border-slate-200 dark:border-white/[0.1] ${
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

          <select
            aria-label="Sort subject notes"
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as NoteSortBy)}
            className="border border-slate-200 dark:border-white/[0.1] rounded-lg px-2.5 py-1 text-xs bg-white dark:bg-[#0b0d12] text-slate-800 dark:text-slate-200"
          >
            <option value="updated_at">Recently updated</option>
            <option value="title">Title (A–Z)</option>
          </select>
        </div>
      </div>

      {/* Notes list */}
      {loading ? (
        <div className="py-8 text-center text-xs text-slate-500 dark:text-slate-400">
          Loading notes…
        </div>
      ) : notes.length === 0 ? (
        <div className="border border-dashed border-slate-200 dark:border-white/[0.1] rounded-xl p-8 text-center bg-white/50 dark:bg-[#13161f]/40">
          <div className="w-9 h-9 rounded-xl bg-slate-100 dark:bg-[#1a1f2e] text-slate-500 dark:text-slate-400 flex items-center justify-center mx-auto mb-2.5">
            <IconFileText size={18} />
          </div>
          <p className="text-sm font-medium text-slate-700 dark:text-slate-200">
            No {archiveState === 'archived' ? 'archived ' : ''}notes for this filter
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 mb-3">
            Create a note inside {subjectName} to capture lecture summaries or chapter material.
          </p>
          {archiveState === 'active' && (
            <button type="button" onClick={handleCreateNote} className="btn-primary text-xs">
              <IconPlus size={13} />
              Create Note
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-2">
          {notes.map((n) => {
            const excerpt = n.snippet?.trim() || extractMarkdownExcerpt(n.content, 130)
            const isArchived = n.archived_at !== null
            return (
              <div
                key={n.id}
                onClick={() =>
                  navigate(`/notes/${n.id}`, {
                    state: {
                      backTo: `/subjects/${subjectId}?tab=notes`,
                      backLabel: subjectName,
                    },
                  })
                }
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault()
                    navigate(`/notes/${n.id}`, {
                      state: {
                        backTo: `/subjects/${subjectId}?tab=notes`,
                        backLabel: subjectName,
                      },
                    })
                  }
                }}
                className="card px-4 py-3 flex items-start justify-between gap-3 cursor-pointer hover:border-indigo-300/80 dark:hover:border-indigo-500/40 transition-colors"
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span
                      className={`text-sm font-semibold truncate ${
                        n.title.trim()
                          ? 'text-slate-900 dark:text-slate-100'
                          : 'text-slate-400 dark:text-slate-500 italic'
                      }`}
                    >
                      {n.title.trim() || 'Untitled note'}
                    </span>
                    {n.chapter_name && (
                      <span className="inline-flex items-center gap-1 badge bg-indigo-50 text-indigo-700 border border-indigo-200/70 dark:bg-indigo-500/15 dark:text-indigo-300 dark:border-indigo-500/25 text-[11px]">
                        <IconBookMarked size={11} />
                        {n.chapter_name}
                      </span>
                    )}
                    {isArchived && <span className="badge status-yellow text-[10px]">Archived</span>}
                  </div>
                  {excerpt && (
                    <p className="text-xs text-slate-600 dark:text-slate-400 line-clamp-2">
                      {excerpt}
                    </p>
                  )}
                </div>

                <div className="flex items-center gap-1 flex-shrink-0">
                  <button
                    type="button"
                    onClick={(e) => void handleToggleArchive(n, e)}
                    title={isArchived ? 'Restore note' : 'Archive note'}
                    className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#1a1f2e]"
                  >
                    {isArchived ? <IconRotateCcw size={13} /> : <IconArchive size={13} />}
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation()
                      setDeleteTarget(n)
                    }}
                    title="Delete note"
                    className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-500/10"
                  >
                    <IconTrash size={13} />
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
        message={`Permanently delete "${deleteTarget?.title.trim() || 'Untitled note'}"?`}
        confirmLabel="Delete"
        variant="danger"
        loading={deleting}
        onConfirm={() => void confirmDelete()}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  )
}
