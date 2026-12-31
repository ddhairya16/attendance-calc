import { randomUUID } from 'crypto'
import type Database from 'better-sqlite3'
import { validatePositiveInt } from './timetableRepo'
import type {
  CreateNotePayload,
  Note,
  NoteArchiveState,
  NoteListFilter,
  NoteSortBy,
  UpdateNotePayload,
} from '../../shared/types'

const VALID_ARCHIVE_STATES = new Set<NoteArchiveState>(['active', 'archived', 'all'])
const VALID_SORT_BY = new Set<NoteSortBy>(['updated_at', 'title'])

const NOTE_SELECT_BASE = `
  SELECT
    n.*,
    sem.name AS semester_name,
    sem.is_archived AS semester_is_archived,
    sub.name AS subject_name,
    sub.is_archived AS subject_is_archived,
    ch.name AS chapter_name
  FROM notes n
  LEFT JOIN semesters sem ON sem.id = n.semester_id
  LEFT JOIN subjects sub ON sub.id = n.subject_id
  LEFT JOIN chapters ch ON ch.id = n.chapter_id
`

function normalizeOptionalId(raw: unknown, label: string): number | null | undefined {
  if (raw === undefined) return undefined
  if (raw === null || raw === '') return null
  return validatePositiveInt(raw, label)
}

function normalizeTitle(raw: unknown, fallback = ''): string {
  if (raw === undefined) return fallback
  if (typeof raw !== 'string') {
    throw new Error('Note title must be a string')
  }
  return raw.trim()
}

function normalizeContent(raw: unknown, fallback = ''): string {
  if (raw === undefined) return fallback
  if (typeof raw !== 'string') {
    throw new Error('Note content must be a string')
  }
  return raw
}

/**
 * Converts a user-entered search string into a safe FTS5 prefix MATCH expression.
 * Strips/quotes special syntax characters so arbitrary punctuation never triggers
 * an FTS5 parser error.
 */
export function buildFtsQuery(rawQuery: string): string | null {
  const trimmed = rawQuery.trim()
  if (!trimmed) return null

  const tokens = trimmed
    .split(/\s+/)
    .map((t) => t.replace(/[\x00-\x1f\x7f"]/g, '').trim())
    .filter((t) => t.length > 0 && /[\p{L}\p{N}_]/u.test(t))

  if (tokens.length === 0) return null

  return tokens.map((t) => `"${t}"*`).join(' ')
}

function resolveAssociations(
  db: Database.Database,
  payload: {
    semester_id?: number | null
    subject_id?: number | null
    chapter_id?: number | null
  },
  current?: Note
): { semesterId: number | null; subjectId: number | null; chapterId: number | null } {
  const hasSem = payload.semester_id !== undefined
  const hasSub = payload.subject_id !== undefined
  const hasChap = payload.chapter_id !== undefined

  const rawSem = hasSem ? normalizeOptionalId(payload.semester_id, 'semester_id') : current?.semester_id ?? null
  const rawSub = hasSub ? normalizeOptionalId(payload.subject_id, 'subject_id') : current?.subject_id ?? null
  const rawChap = hasChap ? normalizeOptionalId(payload.chapter_id, 'chapter_id') : current?.chapter_id ?? null

  // If chapter_id is explicitly set (non-null), validate & infer subject/semester from it
  if (rawChap !== null && rawChap !== undefined) {
    // Only validate if chapter changed, or if parent changed alongside it
    const chapterChanged = !current || current.chapter_id !== rawChap
    const parentChanged = hasSub || hasSem
    if (chapterChanged || parentChanged) {
      const chRow = db
        .prepare(
          `SELECT c.id, c.subject_id, s.semester_id, s.is_archived AS subject_archived
           FROM chapters c
           JOIN subjects s ON s.id = c.subject_id
           WHERE c.id = ?`
        )
        .get(rawChap) as
        | { id: number; subject_id: number; semester_id: number; subject_archived: number }
        | undefined

      if (!chRow) {
        throw new Error('Chapter not found')
      }

      // If caller changed subject_id/semester_id without explicitly supplying chapter_id, clear stale chapter
      if (!hasChap && current) {
        if (hasSub && rawSub !== chRow.subject_id) {
          return resolveAssociations(db, { ...payload, chapter_id: null }, current)
        }
        if (hasSem && rawSem !== chRow.semester_id) {
          return resolveAssociations(db, { ...payload, subject_id: null, chapter_id: null }, current)
        }
      }

      if (hasSub && rawSub !== null && rawSub !== chRow.subject_id) {
        throw new Error('Chapter does not belong to the selected subject')
      }
      if (hasSem && rawSem !== null && rawSem !== chRow.semester_id) {
        throw new Error('Chapter does not belong to the selected semester')
      }
      if (chapterChanged && chRow.subject_archived === 1) {
        throw new Error('Cannot link note to a chapter of an archived subject')
      }

      return {
        semesterId: chRow.semester_id,
        subjectId: chRow.subject_id,
        chapterId: chRow.id,
      }
    }
    return {
      semesterId: rawSem ?? null,
      subjectId: rawSub ?? null,
      chapterId: rawChap,
    }
  }

  // If subject_id is set (non-null) and no chapter_id
  if (rawSub !== null && rawSub !== undefined) {
    const subjectChanged = !current || current.subject_id !== rawSub
    if (subjectChanged || hasSem) {
      const subRow = db
        .prepare(`SELECT id, semester_id, is_archived FROM subjects WHERE id = ?`)
        .get(rawSub) as { id: number; semester_id: number; is_archived: number } | undefined

      if (!subRow) {
        throw new Error('Subject not found')
      }

      if (!hasSub && hasSem && current && rawSem !== subRow.semester_id) {
        return resolveAssociations(db, { ...payload, subject_id: null, chapter_id: null }, current)
      }

      if (hasSem && rawSem !== null && rawSem !== subRow.semester_id) {
        throw new Error('Subject does not belong to the selected semester')
      }
      if (subjectChanged && subRow.is_archived === 1) {
        throw new Error('Cannot link note to an archived subject')
      }

      return {
        semesterId: subRow.semester_id,
        subjectId: subRow.id,
        chapterId: null,
      }
    }
    return {
      semesterId: rawSem ?? null,
      subjectId: rawSub,
      chapterId: null,
    }
  }

  // Only semester_id (or completely standalone)
  if (rawSem !== null && rawSem !== undefined) {
    const semesterChanged = !current || current.semester_id !== rawSem
    if (semesterChanged) {
      const semRow = db.prepare(`SELECT id FROM semesters WHERE id = ?`).get(rawSem)
      if (!semRow) {
        throw new Error('Semester not found')
      }
    }
    return {
      semesterId: rawSem,
      subjectId: null,
      chapterId: null,
    }
  }

  return {
    semesterId: null,
    subjectId: null,
    chapterId: null,
  }
}

export function getNoteById(db: Database.Database, id: number): Note | null {
  validatePositiveInt(id, 'note id')
  const row = db.prepare(`${NOTE_SELECT_BASE} WHERE n.id = ?`).get(id) as Note | undefined
  return row ?? null
}

export function listNotes(db: Database.Database, filter: NoteListFilter = {}): Note[] {
  if (filter && (typeof filter !== 'object' || Array.isArray(filter))) {
    throw new Error('Invalid note filter')
  }

  const archiveState: NoteArchiveState = filter.archiveState ?? 'active'
  if (!VALID_ARCHIVE_STATES.has(archiveState)) {
    throw new Error('Invalid archiveState filter')
  }

  const sortBy: NoteSortBy = filter.sortBy ?? 'updated_at'
  if (!VALID_SORT_BY.has(sortBy)) {
    throw new Error('Invalid sortBy option')
  }

  const where: string[] = []
  const params: unknown[] = []

  if (archiveState === 'active') {
    where.push('n.archived_at IS NULL')
  } else if (archiveState === 'archived') {
    where.push('n.archived_at IS NOT NULL')
  }

  if (filter.semesterId !== undefined) {
    if (filter.semesterId === null) {
      where.push('n.semester_id IS NULL')
    } else {
      validatePositiveInt(filter.semesterId, 'semesterId')
      where.push('n.semester_id = ?')
      params.push(filter.semesterId)
    }
  }

  if (filter.subjectId !== undefined) {
    if (filter.subjectId === null) {
      where.push('n.subject_id IS NULL')
    } else {
      validatePositiveInt(filter.subjectId, 'subjectId')
      where.push('n.subject_id = ?')
      params.push(filter.subjectId)
    }
  }

  if (filter.chapterId !== undefined) {
    if (filter.chapterId === null) {
      where.push('n.chapter_id IS NULL')
    } else {
      validatePositiveInt(filter.chapterId, 'chapterId')
      where.push('n.chapter_id = ?')
      params.push(filter.chapterId)
    }
  }

  let limitClause = ''
  if (filter.limit !== undefined) {
    validatePositiveInt(filter.limit, 'limit')
    limitClause = ' LIMIT ?'
    if (filter.offset !== undefined) {
      if (!Number.isInteger(filter.offset) || filter.offset < 0) {
        throw new Error('Invalid offset')
      }
      limitClause += ' OFFSET ?'
    }
  }

  const rawQuery = typeof filter.query === 'string' ? filter.query.trim() : ''
  const ftsQuery = rawQuery ? buildFtsQuery(rawQuery) : null

  const orderBy =
    sortBy === 'title'
      ? `ORDER BY CASE WHEN trim(n.title) = '' THEN 1 ELSE 0 END ASC, n.title COLLATE NOCASE ASC, n.updated_at DESC, n.id DESC`
      : `ORDER BY n.updated_at DESC, n.id DESC`

  if (rawQuery && ftsQuery) {
    const whereSql = where.length > 0 ? `AND ${where.join(' AND ')}` : ''
    const ftsOrder =
      sortBy === 'title'
        ? `ORDER BY CASE WHEN trim(n.title) = '' THEN 1 ELSE 0 END ASC, n.title COLLATE NOCASE ASC, bm25(notes_fts, 5.0, 1.0) ASC`
        : `ORDER BY bm25(notes_fts, 5.0, 1.0) ASC, n.updated_at DESC, n.id DESC`

    const sql = `
      SELECT
        n.*,
        sem.name AS semester_name,
        sem.is_archived AS semester_is_archived,
        sub.name AS subject_name,
        sub.is_archived AS subject_is_archived,
        ch.name AS chapter_name,
        snippet(notes_fts, 1, '', '', '…', 20) AS snippet
      FROM notes_fts
      JOIN notes n ON n.id = notes_fts.rowid
      LEFT JOIN semesters sem ON sem.id = n.semester_id
      LEFT JOIN subjects sub ON sub.id = n.subject_id
      LEFT JOIN chapters ch ON ch.id = n.chapter_id
      WHERE notes_fts MATCH ?
      ${whereSql}
      ${ftsOrder}${limitClause}
    `
    const queryParams = [ftsQuery, ...params]
    if (filter.limit !== undefined) {
      queryParams.push(filter.limit)
      if (filter.offset !== undefined) queryParams.push(filter.offset)
    }
    return db.prepare(sql).all(...queryParams) as Note[]
  }

  // Fallback for punctuation-only query strings (e.g. "+++" or "---")
  if (rawQuery && !ftsQuery) {
    const escapedLike = rawQuery.replace(/[\\%_]/g, '\\$&')
    where.push(`(n.title LIKE ? ESCAPE '\\' OR n.content LIKE ? ESCAPE '\\')`)
    params.push(`%${escapedLike}%`, `%${escapedLike}%`)
  }

  const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : ''
  const sql = `${NOTE_SELECT_BASE} ${whereSql} ${orderBy}${limitClause}`
  const queryParams = [...params]
  if (filter.limit !== undefined) {
    queryParams.push(filter.limit)
    if (filter.offset !== undefined) queryParams.push(filter.offset)
  }
  return db.prepare(sql).all(...queryParams) as Note[]
}

export function createNote(db: Database.Database, payload: CreateNotePayload = {}): Note {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new Error('Invalid note payload')
  }

  const title = normalizeTitle(payload.title, '')
  const content = normalizeContent(payload.content, '')
  const assoc = resolveAssociations(db, payload)
  const nowIso = new Date().toISOString()
  const publicId = randomUUID()

  const res = db
    .prepare(
      `INSERT INTO notes (
         public_id, title, content, semester_id, subject_id, chapter_id,
         archived_at, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?)`
    )
    .run(publicId, title, content, assoc.semesterId, assoc.subjectId, assoc.chapterId, nowIso, nowIso)

  const id = Number(res.lastInsertRowid)
  return getNoteById(db, id)!
}

export function updateNote(
  db: Database.Database,
  id: number,
  payload: UpdateNotePayload
): Note {
  validatePositiveInt(id, 'note id')
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new Error('Invalid note update payload')
  }

  const current = getNoteById(db, id)
  if (!current) {
    throw new Error('Note not found')
  }
  if (current.archived_at !== null) {
    throw new Error('Cannot edit an archived note; restore it first')
  }

  const nextTitle = normalizeTitle(payload.title, current.title)
  const nextContent = normalizeContent(payload.content, current.content)
  const assoc = resolveAssociations(db, payload, current)
  const nowIso = new Date().toISOString()

  db.prepare(
    `UPDATE notes
     SET title = ?, content = ?, semester_id = ?, subject_id = ?, chapter_id = ?, updated_at = ?
     WHERE id = ?`
  ).run(nextTitle, nextContent, assoc.semesterId, assoc.subjectId, assoc.chapterId, nowIso, id)

  return getNoteById(db, id)!
}

export function archiveNote(db: Database.Database, id: number): Note {
  validatePositiveInt(id, 'note id')
  const current = getNoteById(db, id)
  if (!current) {
    throw new Error('Note not found')
  }
  if (current.archived_at !== null) {
    return current
  }

  const nowIso = new Date().toISOString()
  db.prepare(`UPDATE notes SET archived_at = ? WHERE id = ?`).run(nowIso, id)
  return getNoteById(db, id)!
}

export function restoreNote(db: Database.Database, id: number): Note {
  validatePositiveInt(id, 'note id')
  const current = getNoteById(db, id)
  if (!current) {
    throw new Error('Note not found')
  }
  if (current.archived_at === null) {
    return current
  }

  db.prepare(`UPDATE notes SET archived_at = NULL WHERE id = ?`).run(id)
  return getNoteById(db, id)!
}

export function deleteNote(db: Database.Database, id: number): { ok: true } {
  validatePositiveInt(id, 'note id')
  const current = getNoteById(db, id)
  if (!current) {
    throw new Error('Note not found')
  }

  db.prepare(`DELETE FROM notes WHERE id = ?`).run(id)
  return { ok: true }
}

export function getSubjectNoteCountsByChapter(
  db: Database.Database,
  subjectId: number
): { total: number; byChapter: Record<number, number> } {
  validatePositiveInt(subjectId, 'subjectId')
  const rows = db
    .prepare(
      `SELECT chapter_id, COUNT(*) AS cnt
       FROM notes
       WHERE subject_id = ? AND archived_at IS NULL
       GROUP BY chapter_id`
    )
    .all(subjectId) as Array<{ chapter_id: number | null; cnt: number }>

  let total = 0
  const byChapter: Record<number, number> = {}
  for (const row of rows) {
    total += row.cnt
    if (row.chapter_id !== null) {
      byChapter[row.chapter_id] = row.cnt
    }
  }
  return { total, byChapter }
}
