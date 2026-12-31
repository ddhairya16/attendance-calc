import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import type { Chapter, Note, Semester, Subject } from '../../shared/types'
import { useNavigationGuard } from '../contexts/NavigationGuardContext'
import MarkdownRenderer from '../components/MarkdownRenderer'
import ConfirmModal from '../components/ConfirmModal'
import { toast } from '../components/Toast'
import {
  applyMarkdownLinePrefix,
  applyMarkdownWrap,
  AutosaveState,
  createAutosaveController,
  handleEditorTabKey,
  insertMarkdownTable,
  TextEditResult,
  toggleChecklistInMarkdown,
} from '../utils/notesAutosave'
import {
  IconAlertTriangle,
  IconArchive,
  IconArrowLeft,
  IconCheck,
  IconCheckSquare,
  IconCode,
  IconColumns,
  IconEye,
  IconLink,
  IconList,
  IconListOrdered,
  IconPencil,
  IconQuote,
  IconRefresh,
  IconRotateCcw,
  IconSave,
  IconTable,
  IconTrash,
} from '../components/Icons'

type EditorMode = 'edit' | 'split' | 'preview'

interface NoteDraft {
  title: string
  content: string
  semester_id: number | null
  subject_id: number | null
  chapter_id: number | null
}

function getInitialEditorMode(): EditorMode {
  try {
    const saved = localStorage.getItem('notes_editor_mode')
    if (saved === 'edit' || saved === 'split' || saved === 'preview') {
      return saved
    }
  } catch {
    // ignore storage access issues
  }
  return typeof window !== 'undefined' && window.innerWidth >= 1024 ? 'split' : 'edit'
}

export default function NoteEditorPage() {
  const { noteId } = useParams()
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  const location = useLocation()
  const { registerGuard, confirmNavigation } = useNavigationGuard()

  const locationState = (location.state ?? null) as { backTo?: string; backLabel?: string } | null
  const isNewRoute = noteId === undefined

  const [noteRecord, setNoteRecord] = useState<Note | null>(null)
  const [draft, setDraft] = useState<NoteDraft>({
    title: '',
    content: '',
    semester_id: null,
    subject_id: null,
    chapter_id: null,
  })
  const [mode, setMode] = useState<EditorMode>(getInitialEditorMode)

  const [semesters, setSemesters] = useState<Semester[]>([])
  const [subjects, setSubjects] = useState<Subject[]>([])
  const [chapters, setChapters] = useState<Chapter[]>([])

  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [autosaveState, setAutosaveState] = useState<AutosaveState>({
    status: 'saved',
    errorMessage: null,
    hasUnsavedChanges: false,
  })
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [archiving, setArchiving] = useState(false)

  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const mountedRef = useRef(true)
  const activeNoteIdRef = useRef<number | null>(null)
  const draftRef = useRef(draft)
  draftRef.current = draft
  const noteRecordRef = useRef<Note | null>(noteRecord)
  noteRecordRef.current = noteRecord
  const reqIdRef = useRef(0)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const setEditorMode = (next: EditorMode) => {
    setMode(next)
    try {
      localStorage.setItem('notes_editor_mode', next)
    } catch {
      // ignore
    }
  }

  const autosaveRef = useRef<ReturnType<typeof createAutosaveController<NoteDraft>> | null>(null)
  if (!autosaveRef.current) {
    autosaveRef.current = createAutosaveController<NoteDraft>({
      debounceMs: 850,
      onSave: async (_ctxKey, payload) => {
        const currentId = activeNoteIdRef.current
        if (currentId === null) {
          const created = await window.api.notes.create({
            title: payload.title,
            content: payload.content,
            semester_id: payload.semester_id,
            subject_id: payload.subject_id,
            chapter_id: payload.chapter_id,
          })
          activeNoteIdRef.current = created.id
          if (mountedRef.current) {
            setNoteRecord(created)
            navigate(`/notes/${created.id}`, {
              replace: true,
              state: location.state,
            })
            window.dispatchEvent(new CustomEvent('notes-changed'))
          }
          return
        }

        const updated = await window.api.notes.update(currentId, {
          title: payload.title,
          content: payload.content,
          semester_id: payload.semester_id,
          subject_id: payload.subject_id,
          chapter_id: payload.chapter_id,
        })
        if (mountedRef.current) {
          setNoteRecord(updated)
          window.dispatchEvent(new CustomEvent('notes-changed'))
        }
      },
      onStateChange: (next) => {
        if (mountedRef.current) {
          setAutosaveState(next)
        }
      },
    })
  }

  useEffect(() => {
    return () => {
      autosaveRef.current?.destroy()
    }
  }, [])

  const loadSubjectsForSemester = useCallback(async (semId: number | null) => {
    if (!semId) {
      setSubjects([])
      return
    }
    try {
      const list = await window.api.subjects.getAll(semId)
      if (mountedRef.current) setSubjects(list)
    } catch {
      if (mountedRef.current) setSubjects([])
    }
  }, [])

  const loadChaptersForSubject = useCallback(async (subId: number | null) => {
    if (!subId) {
      setChapters([])
      return
    }
    try {
      const list = await window.api.chapters.getBySubject(subId)
      if (mountedRef.current) setChapters(list)
    } catch {
      if (mountedRef.current) setChapters([])
    }
  }, [])

  // Load initial note or initialize new draft
  useEffect(() => {
    const parsedId = isNewRoute ? null : Number(noteId)
    // Skip reload when lazy creation just promoted /notes/new -> /notes/:id
    if (parsedId !== null && parsedId === activeNoteIdRef.current && noteRecordRef.current) {
      return
    }

    const reqId = ++reqIdRef.current
    setLoading(true)
    setLoadError(null)

    const initLoad = async () => {
      try {
        const allSemesters = await window.api.semester.getAll()
        if (!mountedRef.current || reqId !== reqIdRef.current) return
        setSemesters(allSemesters)

        if (isNewRoute) {
          activeNoteIdRef.current = null
          setNoteRecord(null)
          autosaveRef.current?.resetContext('new')

          const paramSem = searchParams.get('semesterId')
          const paramSub = searchParams.get('subjectId')
          const paramChap = searchParams.get('chapterId')

          let initialSemId = paramSem ? Number(paramSem) : null
          const initialSubId = paramSub ? Number(paramSub) : null
          const initialChapId = paramChap ? Number(paramChap) : null

          if (initialSubId && !initialSemId) {
            const activeSubs = await window.api.subjects.getAll()
            const matched = activeSubs.find((s) => s.id === initialSubId)
            if (matched) initialSemId = matched.semester_id
          }

          if (!mountedRef.current || reqId !== reqIdRef.current) return

          const initialDraft: NoteDraft = {
            title: '',
            content: '',
            semester_id: Number.isInteger(initialSemId) && initialSemId! > 0 ? initialSemId : null,
            subject_id: Number.isInteger(initialSubId) && initialSubId! > 0 ? initialSubId : null,
            chapter_id: Number.isInteger(initialChapId) && initialChapId! > 0 ? initialChapId : null,
          }
          setDraft(initialDraft)
          await Promise.all([
            loadSubjectsForSemester(initialDraft.semester_id),
            loadChaptersForSubject(initialDraft.subject_id),
          ])
          return
        }

        if (!Number.isInteger(parsedId) || parsedId! <= 0) {
          setLoadError('Invalid note ID')
          return
        }

        const fetched = await window.api.notes.get(parsedId!)
        if (!mountedRef.current || reqId !== reqIdRef.current) return
        if (!fetched) {
          setLoadError('Note not found')
          return
        }

        activeNoteIdRef.current = fetched.id
        setNoteRecord(fetched)
        autosaveRef.current?.resetContext(fetched.id)
        setDraft({
          title: fetched.title,
          content: fetched.content,
          semester_id: fetched.semester_id,
          subject_id: fetched.subject_id,
          chapter_id: fetched.chapter_id,
        })
        await Promise.all([
          loadSubjectsForSemester(fetched.semester_id),
          loadChaptersForSubject(fetched.subject_id),
        ])
      } catch (err) {
        if (mountedRef.current && reqId === reqIdRef.current) {
          setLoadError(err instanceof Error ? err.message : 'Failed to load note')
        }
      } finally {
        if (mountedRef.current && reqId === reqIdRef.current) {
          setLoading(false)
        }
      }
    }

    void initLoad()
  }, [isNewRoute, noteId, searchParams, loadSubjectsForSemester, loadChaptersForSubject])

  const isArchived = noteRecord?.archived_at !== null && noteRecord?.archived_at !== undefined

  const updateDraft = useCallback(
    (updater: (prev: NoteDraft) => NoteDraft) => {
      if (isArchived) return
      const next = updater(draftRef.current)
      draftRef.current = next
      setDraft(next)

      const ctxKey = activeNoteIdRef.current ?? 'new'
      // Avoid creating empty junk notes if user opened /notes/new and cleared everything
      if (ctxKey === 'new' && !next.title.trim() && !next.content.trim()) {
        autosaveRef.current?.resetContext('new')
        return
      }
      autosaveRef.current?.scheduleSave(ctxKey, next)
    },
    [isArchived]
  )

  const handleManualSave = useCallback(async () => {
    if (isArchived) return
    const current = draftRef.current
    if (activeNoteIdRef.current === null && !current.title.trim() && !current.content.trim()) {
      toast('Enter a title or note content before saving', 'info')
      return
    }
    if (!autosaveState.hasUnsavedChanges && activeNoteIdRef.current !== null) {
      return
    }
    const controller = autosaveRef.current
    if (!controller) return
    if (autosaveState.status === 'error' || !controller.getState().hasUnsavedChanges) {
      controller.scheduleSave(activeNoteIdRef.current ?? 'new', current)
    }
    const ok = await controller.flush()
    if (!ok) {
      toast('Failed to save note', 'error')
    }
  }, [isArchived, autosaveState.hasUnsavedChanges, autosaveState.status])

  // Register navigation guard & window beforeunload
  useEffect(() => {
    const unregister = registerGuard({
      isDirty: () => autosaveState.hasUnsavedChanges && !isArchived,
      onSaveAndProceed: async () => {
        if (!autosaveRef.current) return true
        const ok = await autosaveRef.current.flush()
        if (!ok) {
          toast('Could not save changes — resolve error or discard changes', 'error')
        }
        return ok
      },
      onDiscard: () => {
        autosaveRef.current?.cancelPending()
      },
    })

    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (autosaveState.hasUnsavedChanges && !isArchived) {
        e.preventDefault()
        e.returnValue = ''
      }
    }

    window.addEventListener('beforeunload', onBeforeUnload)
    return () => {
      unregister()
      window.removeEventListener('beforeunload', onBeforeUnload)
    }
  }, [registerGuard, autosaveState.hasUnsavedChanges, isArchived])

  const applyTextareaEdit = useCallback(
    (transform: (text: string, start: number, end: number) => TextEditResult) => {
      if (isArchived) return
      const el = textareaRef.current
      const start = el ? el.selectionStart : draftRef.current.content.length
      const end = el ? el.selectionEnd : draftRef.current.content.length
      const res = transform(draftRef.current.content, start, end)

      updateDraft((prev) => ({ ...prev, content: res.nextText }))

      requestAnimationFrame(() => {
        const target = textareaRef.current
        if (!target) return
        target.focus()
        target.setSelectionRange(res.nextSelectionStart, res.nextSelectionEnd)
      })
    },
    [isArchived, updateDraft]
  )

  // Global editor Ctrl/Cmd+S shortcut
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 's') {
        e.preventDefault()
        void handleManualSave()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [handleManualSave])

  const handleTextareaKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (isArchived) return

    if (e.key === 'Tab') {
      e.preventDefault()
      applyTextareaEdit((text, s, end) => handleEditorTabKey(text, s, end, e.shiftKey))
      return
    }

    if ((e.ctrlKey || e.metaKey) && !e.altKey) {
      const k = e.key.toLowerCase()
      if (k === 'b') {
        e.preventDefault()
        applyTextareaEdit((text, s, end) => applyMarkdownWrap(text, s, end, '**', '**', 'bold'))
      } else if (k === 'i') {
        e.preventDefault()
        applyTextareaEdit((text, s, end) => applyMarkdownWrap(text, s, end, '*', '*', 'italic'))
      } else if (k === 'e') {
        e.preventDefault()
        applyTextareaEdit((text, s, end) => applyMarkdownWrap(text, s, end, '`', '`', 'code'))
      } else if (k === 'k') {
        e.preventDefault()
        applyTextareaEdit((text, s, end) =>
          applyMarkdownWrap(text, s, end, '[', '](https://)', 'link text')
        )
      }
    }
  }

  const handleSemesterChange = async (raw: string) => {
    const nextSemId = raw ? Number(raw) : null
    updateDraft((prev) => ({
      ...prev,
      semester_id: nextSemId,
      subject_id: null,
      chapter_id: null,
    }))
    setChapters([])
    await loadSubjectsForSemester(nextSemId)
  }

  const handleSubjectChange = async (raw: string) => {
    const nextSubId = raw ? Number(raw) : null
    const selectedSub = subjects.find((s) => s.id === nextSubId)
    updateDraft((prev) => ({
      ...prev,
      semester_id: selectedSub ? selectedSub.semester_id : prev.semester_id,
      subject_id: nextSubId,
      chapter_id: null,
    }))
    await loadChaptersForSubject(nextSubId)
  }

  const handleChapterChange = (raw: string) => {
    const nextChapId = raw ? Number(raw) : null
    updateDraft((prev) => ({
      ...prev,
      chapter_id: nextChapId,
    }))
  }

  const handleBack = () => {
    const target = locationState?.backTo ?? '/notes'
    confirmNavigation(() => navigate(target))
  }

  const handleArchiveToggle = async () => {
    const id = activeNoteIdRef.current
    if (!id || archiving) return
    setArchiving(true)
    try {
      if (isArchived) {
        const restored = await window.api.notes.restore(id)
        if (!mountedRef.current) return
        setNoteRecord(restored)
        toast('Note restored', 'success')
      } else {
        if (autosaveState.hasUnsavedChanges) {
          const ok = await autosaveRef.current?.flush()
          if (!ok) {
            toast('Save failed — resolve error before archiving', 'error')
            return
          }
        }
        const archived = await window.api.notes.archive(id)
        if (!mountedRef.current) return
        setNoteRecord(archived)
        toast('Note archived', 'info')
      }
      window.dispatchEvent(new CustomEvent('notes-changed'))
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Action failed', 'error')
    } finally {
      if (mountedRef.current) setArchiving(false)
    }
  }

  const handleConfirmDelete = async () => {
    const id = activeNoteIdRef.current
    if (!id || deleting) return
    setDeleting(true)
    try {
      autosaveRef.current?.cancelPending()
      await window.api.notes.delete(id)
      if (!mountedRef.current) return
      autosaveRef.current?.resetContext('deleted')
      toast('Note deleted', 'success')
      window.dispatchEvent(new CustomEvent('notes-changed'))
      navigate(locationState?.backTo ?? '/notes', { replace: true })
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to delete note', 'error')
    } finally {
      if (mountedRef.current) setDeleting(false)
    }
  }

  const subjectDropdownOptions = useMemo(() => {
    const list = subjects.map((s) => ({ id: s.id, name: s.name, archived: false }))
    if (
      draft.subject_id &&
      noteRecord?.subject_id === draft.subject_id &&
      noteRecord.subject_name &&
      !list.some((s) => s.id === draft.subject_id)
    ) {
      list.push({
        id: draft.subject_id,
        name: noteRecord.subject_name,
        archived: noteRecord.subject_is_archived === 1,
      })
    }
    return list
  }, [subjects, draft.subject_id, noteRecord])

  const backLabel = locationState?.backLabel ?? 'Notes'

  if (loading) {
    return (
      <div className="flex items-center justify-center h-full text-sm text-slate-500 dark:text-slate-400">
        Loading note…
      </div>
    )
  }

  if (loadError) {
    return (
      <div className="p-6 max-w-3xl mx-auto">
        <button
          type="button"
          onClick={handleBack}
          className="inline-flex items-center gap-1.5 text-sm text-[#4f46e5] dark:text-indigo-400 hover:underline mb-4"
        >
          <IconArrowLeft size={14} />
          Back to {backLabel}
        </button>
        <div className="card p-6 text-center max-w-md mx-auto mt-6">
          <div className="w-10 h-10 rounded-xl bg-red-50 text-red-600 ring-1 ring-inset ring-red-200/70 dark:bg-red-500/15 dark:text-red-400 dark:ring-red-500/20 flex items-center justify-center mx-auto mb-3">
            <IconAlertTriangle size={20} />
          </div>
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Could not open note
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 mb-4">{loadError}</p>
          <button type="button" onClick={() => navigate('/notes')} className="btn-primary text-xs">
            Return to Notes
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className="flex flex-col h-full min-h-0">
      {/* Top sticky toolbar */}
      <header className="sticky top-0 z-20 border-b border-slate-200/80 dark:border-white/[0.08] bg-white/90 dark:bg-[#13161f]/90 backdrop-blur-sm px-6 py-3">
        <div className="max-w-6xl mx-auto flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={handleBack}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 transition-colors"
            >
              <IconArrowLeft size={14} />
              <span>Back to {backLabel}</span>
            </button>

            <span className="h-4 w-px bg-slate-200 dark:bg-white/[0.1]" aria-hidden="true" />

            {/* Save status pill */}
            {autosaveState.status === 'saving' && (
              <span className="inline-flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
                <IconRefresh size={12} className="animate-spin" />
                Saving…
              </span>
            )}
            {autosaveState.status === 'saved' && (
              <span className="inline-flex items-center gap-1 text-xs text-emerald-600 dark:text-emerald-400">
                <IconCheck size={13} />
                {activeNoteIdRef.current === null ? 'Draft' : 'Saved'}
              </span>
            )}
            {autosaveState.status === 'unsaved' && (
              <span className="inline-flex items-center gap-1.5 text-xs text-amber-600 dark:text-amber-400 font-medium">
                <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
                Unsaved changes
              </span>
            )}
            {autosaveState.status === 'error' && (
              <span className="inline-flex items-center gap-1.5 text-xs text-red-600 dark:text-red-400 font-medium">
                <IconAlertTriangle size={12} />
                Save failed
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Mode Switcher */}
            <div
              className="inline-flex rounded-lg overflow-hidden border border-slate-200 dark:border-white/[0.1]"
              role="group"
              aria-label="Editor view mode"
            >
              {(
                [
                  { key: 'edit', label: 'Edit', Icon: IconPencil },
                  { key: 'split', label: 'Split', Icon: IconColumns },
                  { key: 'preview', label: 'Preview', Icon: IconEye },
                ] as const
              ).map(({ key, label, Icon }) => (
                <button
                  key={key}
                  type="button"
                  aria-pressed={mode === key}
                  onClick={() => setEditorMode(key)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium border-r last:border-r-0 border-slate-200 dark:border-white/[0.1] transition-colors ${
                    mode === key
                      ? 'bg-[#4f46e5] dark:bg-[#6366f1] text-white'
                      : 'bg-white dark:bg-[#0b0d12] text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-[#1a1f2e]'
                  }`}
                >
                  <Icon size={12} />
                  <span>{label}</span>
                </button>
              ))}
            </div>

            {!isArchived && (
              <button
                type="button"
                onClick={() => void handleManualSave()}
                disabled={autosaveState.status === 'saving'}
                title="Save now (Ctrl+S)"
                className="btn-primary text-xs py-1.5 px-3"
              >
                <IconSave size={13} />
                Save
              </button>
            )}

            {activeNoteIdRef.current !== null && (
              <>
                <button
                  type="button"
                  disabled={archiving}
                  onClick={() => void handleArchiveToggle()}
                  className="btn-secondary text-xs py-1.5 px-2.5"
                >
                  {isArchived ? <IconRotateCcw size={13} /> : <IconArchive size={13} />}
                  <span>{isArchived ? 'Restore' : 'Archive'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setDeleteOpen(true)}
                  aria-label="Delete note"
                  className="btn-danger text-xs py-1.5 px-2.5"
                >
                  <IconTrash size={13} />
                </button>
              </>
            )}
          </div>
        </div>
      </header>

      {/* Main Editor Body */}
      <div className="flex-1 overflow-y-auto px-6 py-5">
        <div
          className={`mx-auto space-y-4 ${
            mode === 'split' ? 'max-w-6xl' : 'max-w-3xl'
          }`}
        >
          {/* Save failure alert */}
          {autosaveState.status === 'error' && (
            <div className="rounded-xl border border-red-200 dark:border-red-500/30 bg-red-50 dark:bg-red-500/10 px-4 py-3 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-xs text-red-700 dark:text-red-300 min-w-0">
                <IconAlertTriangle size={15} className="flex-shrink-0" />
                <span className="truncate">
                  {autosaveState.errorMessage || 'Could not save note to database.'} Your edits are
                  preserved in the editor.
                </span>
              </div>
              <button
                type="button"
                onClick={() => void handleManualSave()}
                className="btn-secondary text-xs py-1 px-2.5 flex-shrink-0"
              >
                <IconRefresh size={12} />
                Retry Save
              </button>
            </div>
          )}

          {/* Archived banner */}
          {isArchived && (
            <div className="rounded-xl border border-amber-200 dark:border-amber-500/30 bg-amber-50 dark:bg-amber-500/10 px-4 py-3 flex items-center justify-between gap-3">
              <p className="text-xs text-amber-800 dark:text-amber-300">
                This note is archived and read-only. Restore it to make edits.
              </p>
              <button
                type="button"
                disabled={archiving}
                onClick={() => void handleArchiveToggle()}
                className="btn-secondary text-xs py-1 px-2.5 flex-shrink-0"
              >
                <IconRotateCcw size={12} />
                Restore Note
              </button>
            </div>
          )}

          {/* Title & Context Associations */}
          <div className="space-y-3">
            <input
              type="text"
              aria-label="Note title"
              placeholder="Note title…"
              value={draft.title}
              disabled={isArchived}
              onChange={(e) => {
                const val = e.target.value
                updateDraft((prev) => ({ ...prev, title: val }))
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !isArchived) {
                  e.preventDefault()
                  textareaRef.current?.focus()
                }
              }}
              className="w-full text-2xl font-semibold tracking-tight bg-transparent border-0 border-b border-slate-200/80 dark:border-white/[0.08] pb-2 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-[#4f46e5] dark:focus:border-[#6366f1] disabled:opacity-75"
            />

            <div className="flex flex-wrap items-center gap-2 text-xs">
              <select
                aria-label="Note semester"
                disabled={isArchived}
                value={draft.semester_id === null ? '' : String(draft.semester_id)}
                onChange={(e) => void handleSemesterChange(e.target.value)}
                className="border border-slate-200 dark:border-white/[0.1] rounded-lg px-2.5 py-1.5 text-xs bg-white dark:bg-[#13161f] text-slate-700 dark:text-slate-200 disabled:opacity-60"
              >
                <option value="">Standalone (No semester)</option>
                {semesters.map((s) => (
                  <option key={s.id} value={String(s.id)}>
                    {s.name}
                    {s.is_archived === 1 ? ' (Archived)' : ''}
                  </option>
                ))}
              </select>

              <select
                aria-label="Note subject"
                disabled={isArchived || draft.semester_id === null}
                value={draft.subject_id === null ? '' : String(draft.subject_id)}
                onChange={(e) => void handleSubjectChange(e.target.value)}
                className="border border-slate-200 dark:border-white/[0.1] rounded-lg px-2.5 py-1.5 text-xs bg-white dark:bg-[#13161f] text-slate-700 dark:text-slate-200 disabled:opacity-50"
              >
                <option value="">No subject</option>
                {subjectDropdownOptions.map((s) => (
                  <option key={s.id} value={String(s.id)}>
                    {s.name}
                    {s.archived ? ' (Archived)' : ''}
                  </option>
                ))}
              </select>

              <select
                aria-label="Note chapter"
                disabled={isArchived || draft.subject_id === null}
                value={draft.chapter_id === null ? '' : String(draft.chapter_id)}
                onChange={(e) => handleChapterChange(e.target.value)}
                className="border border-slate-200 dark:border-white/[0.1] rounded-lg px-2.5 py-1.5 text-xs bg-white dark:bg-[#13161f] text-slate-700 dark:text-slate-200 disabled:opacity-50"
              >
                <option value="">No specific chapter</option>
                {chapters.map((c) => (
                  <option key={c.id} value={String(c.id)}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Editor / Split / Preview Workspace */}
          <div
            className={
              mode === 'split'
                ? 'grid grid-cols-1 lg:grid-cols-2 gap-4 items-stretch'
                : 'block'
            }
          >
            {(mode === 'edit' || mode === 'split') && (
              <div className="card p-0 overflow-hidden flex flex-col min-h-[460px]">
                {/* Formatting Toolbar */}
                {!isArchived && (
                  <div className="px-2.5 py-1.5 border-b border-slate-200/80 dark:border-white/[0.08] bg-slate-50/80 dark:bg-[#0b0d12]/60 flex flex-wrap items-center gap-0.5">
                    {(
                      [
                        {
                          label: 'H1',
                          title: 'Heading 1',
                          onClick: () =>
                            applyTextareaEdit((t, s, e) => applyMarkdownLinePrefix(t, s, e, '# ')),
                        },
                        {
                          label: 'H2',
                          title: 'Heading 2',
                          onClick: () =>
                            applyTextareaEdit((t, s, e) => applyMarkdownLinePrefix(t, s, e, '## ')),
                        },
                        {
                          label: 'H3',
                          title: 'Heading 3',
                          onClick: () =>
                            applyTextareaEdit((t, s, e) => applyMarkdownLinePrefix(t, s, e, '### ')),
                        },
                      ] as const
                    ).map((btn) => (
                      <button
                        key={btn.label}
                        type="button"
                        title={btn.title}
                        onClick={btn.onClick}
                        className="px-2 py-1 rounded text-[11px] font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-[#1a1f2e] transition-colors"
                      >
                        {btn.label}
                      </button>
                    ))}

                    <span className="h-4 w-px bg-slate-200 dark:bg-white/[0.1] mx-1" />

                    <button
                      type="button"
                      title="Bold (Ctrl+B)"
                      aria-label="Bold"
                      onClick={() =>
                        applyTextareaEdit((t, s, e) => applyMarkdownWrap(t, s, e, '**', '**', 'bold'))
                      }
                      className="px-2 py-1 rounded text-xs font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-[#1a1f2e]"
                    >
                      B
                    </button>
                    <button
                      type="button"
                      title="Italic (Ctrl+I)"
                      aria-label="Italic"
                      onClick={() =>
                        applyTextareaEdit((t, s, e) => applyMarkdownWrap(t, s, e, '*', '*', 'italic'))
                      }
                      className="px-2 py-1 rounded text-xs italic font-serif text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-[#1a1f2e]"
                    >
                      I
                    </button>
                    <button
                      type="button"
                      title="Inline code (Ctrl+E)"
                      aria-label="Inline code"
                      onClick={() =>
                        applyTextareaEdit((t, s, e) => applyMarkdownWrap(t, s, e, '`', '`', 'code'))
                      }
                      className="p-1.5 rounded text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-[#1a1f2e]"
                    >
                      <IconCode size={13} />
                    </button>

                    <span className="h-4 w-px bg-slate-200 dark:bg-white/[0.1] mx-1" />

                    <button
                      type="button"
                      title="Bulleted list"
                      aria-label="Bulleted list"
                      onClick={() =>
                        applyTextareaEdit((t, s, e) => applyMarkdownLinePrefix(t, s, e, '- '))
                      }
                      className="p-1.5 rounded text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-[#1a1f2e]"
                    >
                      <IconList size={13} />
                    </button>
                    <button
                      type="button"
                      title="Numbered list"
                      aria-label="Numbered list"
                      onClick={() =>
                        applyTextareaEdit((t, s, e) =>
                          applyMarkdownLinePrefix(t, s, e, (idx) => `${idx + 1}. `)
                        )
                      }
                      className="p-1.5 rounded text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-[#1a1f2e]"
                    >
                      <IconListOrdered size={13} />
                    </button>
                    <button
                      type="button"
                      title="Checklist"
                      aria-label="Checklist"
                      onClick={() =>
                        applyTextareaEdit((t, s, e) => applyMarkdownLinePrefix(t, s, e, '- [ ] '))
                      }
                      className="p-1.5 rounded text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-[#1a1f2e]"
                    >
                      <IconCheckSquare size={13} />
                    </button>
                    <button
                      type="button"
                      title="Blockquote"
                      aria-label="Blockquote"
                      onClick={() =>
                        applyTextareaEdit((t, s, e) => applyMarkdownLinePrefix(t, s, e, '> '))
                      }
                      className="p-1.5 rounded text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-[#1a1f2e]"
                    >
                      <IconQuote size={13} />
                    </button>

                    <span className="h-4 w-px bg-slate-200 dark:bg-white/[0.1] mx-1" />

                    <button
                      type="button"
                      title="Code block"
                      aria-label="Code block"
                      onClick={() =>
                        applyTextareaEdit((t, s, e) =>
                          applyMarkdownWrap(t, s, e, '```\n', '\n```', 'code block')
                        )
                      }
                      className="px-2 py-1 rounded text-[11px] font-mono text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-[#1a1f2e]"
                    >
                      {'```'}
                    </button>
                    <button
                      type="button"
                      title="Insert link (Ctrl+K)"
                      aria-label="Insert link"
                      onClick={() =>
                        applyTextareaEdit((t, s, e) =>
                          applyMarkdownWrap(t, s, e, '[', '](https://)', 'link text')
                        )
                      }
                      className="p-1.5 rounded text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-[#1a1f2e]"
                    >
                      <IconLink size={13} />
                    </button>
                    <button
                      type="button"
                      title="Insert table"
                      aria-label="Insert table"
                      onClick={() =>
                        applyTextareaEdit((t, s, e) => insertMarkdownTable(t, s, e))
                      }
                      className="p-1.5 rounded text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-[#1a1f2e]"
                    >
                      <IconTable size={13} />
                    </button>
                  </div>
                )}

                <textarea
                  ref={textareaRef}
                  aria-label="Note Markdown content"
                  placeholder="Write in Markdown… Supports headings, lists, checklists, code blocks, blockquotes, links, and tables."
                  value={draft.content}
                  disabled={isArchived}
                  onChange={(e) => {
                    const val = e.target.value
                    updateDraft((prev) => ({ ...prev, content: val }))
                  }}
                  onKeyDown={handleTextareaKeyDown}
                  className="flex-1 w-full min-h-[420px] p-4 resize-y bg-white dark:bg-[#13161f] text-sm leading-7 font-mono text-slate-800 dark:text-slate-200 placeholder:text-slate-400 dark:placeholder:text-slate-500 border-0 focus:outline-none disabled:opacity-75"
                />
              </div>
            )}

            {(mode === 'preview' || mode === 'split') && (
              <div className="card p-5 min-h-[460px] overflow-y-auto">
                <MarkdownRenderer
                  content={draft.content}
                  onToggleChecklistLine={
                    isArchived
                      ? undefined
                      : (lineIdx) => {
                          updateDraft((prev) => ({
                            ...prev,
                            content: toggleChecklistInMarkdown(prev.content, lineIdx),
                          }))
                        }
                  }
                />
              </div>
            )}
          </div>
        </div>
      </div>

      <ConfirmModal
        open={deleteOpen}
        title="Delete note permanently?"
        message={`Permanently delete "${draft.title.trim() || 'Untitled note'}"? This cannot be undone.`}
        confirmLabel="Delete note"
        variant="danger"
        loading={deleting}
        onConfirm={() => void handleConfirmDelete()}
        onCancel={() => setDeleteOpen(false)}
      />
    </div>
  )
}
