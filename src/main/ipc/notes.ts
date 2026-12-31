import { ipcMain, shell } from 'electron'
import { getDb } from '../db/database'
import {
  archiveNote,
  createNote,
  deleteNote,
  getNoteById,
  getSubjectNoteCountsByChapter,
  listNotes,
  restoreNote,
  updateNote,
} from '../repositories/notesRepo'
import type { CreateNotePayload, NoteListFilter, UpdateNotePayload } from '../../shared/types'

const ALLOWED_EXTERNAL_PROTOCOLS = new Set(['http:', 'https:', 'mailto:'])

export function isSafeExternalUrl(rawUrl: unknown): boolean {
  if (typeof rawUrl !== 'string') return false
  const trimmed = rawUrl.trim()
  if (!trimmed || /[\x00-\x1f\x7f]/.test(trimmed)) return false
  try {
    const parsed = new URL(trimmed)
    return ALLOWED_EXTERNAL_PROTOCOLS.has(parsed.protocol)
  } catch {
    return false
  }
}

export function registerNotesHandlers(): void {
  const db = () => getDb()

  ipcMain.handle('notes:list', (_e, filter?: NoteListFilter) => {
    return listNotes(db(), filter ?? {})
  })

  ipcMain.handle('notes:get', (_e, id: number) => {
    return getNoteById(db(), id)
  })

  ipcMain.handle(
    'notes:search',
    (_e, query: string, filter?: Omit<NoteListFilter, 'query'>) => {
      if (typeof query !== 'string') {
        throw new Error('Search query must be a string')
      }
      return listNotes(db(), { ...(filter ?? {}), query })
    }
  )

  ipcMain.handle('notes:create', (_e, payload?: CreateNotePayload) => {
    return createNote(db(), payload ?? {})
  })

  ipcMain.handle('notes:update', (_e, id: number, payload: UpdateNotePayload) => {
    return updateNote(db(), id, payload)
  })

  ipcMain.handle('notes:archive', (_e, id: number) => {
    return archiveNote(db(), id)
  })

  ipcMain.handle('notes:restore', (_e, id: number) => {
    return restoreNote(db(), id)
  })

  ipcMain.handle('notes:delete', (_e, id: number) => {
    return deleteNote(db(), id)
  })

  ipcMain.handle('notes:getSubjectCounts', (_e, subjectId: number) => {
    return getSubjectNoteCountsByChapter(db(), subjectId)
  })

  ipcMain.handle('notes:openExternalLink', async (_e, rawUrl: string) => {
    if (!isSafeExternalUrl(rawUrl)) {
      throw new Error('Blocked unsafe external link')
    }
    await shell.openExternal(rawUrl.trim())
    return { ok: true }
  })
}
