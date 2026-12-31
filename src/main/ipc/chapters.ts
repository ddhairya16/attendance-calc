import { ipcMain } from 'electron'
import { getDb } from '../db/database'
import type { Chapter, CreateChapterPayload, FocusChapter } from '../../shared/types'

function validateChapterName(name: unknown): string {
  const trimmed = typeof name === 'string' ? name.trim() : ''
  if (!trimmed) {
    throw new Error('Chapter name is required')
  }
  return trimmed
}

function validateRating(rating: unknown): number | null {
  if (rating === null) return null
  if (typeof rating === 'number' && Number.isInteger(rating) && rating >= 1 && rating <= 5) {
    return rating
  }
  throw new Error('Rating must be null or an integer between 1 and 5')
}

export function registerChapterHandlers(): void {
  const db = () => getDb()

  // Get chapters for a specific subject
  ipcMain.handle('chapters:getBySubject', (_e, subjectId: number) => {
    if (typeof subjectId !== 'number' || !Number.isInteger(subjectId) || subjectId <= 0) {
      throw new Error('Invalid subject id')
    }

    return db()
      .prepare(
        `SELECT * FROM chapters
         WHERE subject_id = ?
         ORDER BY sort_order ASC, id ASC`
      )
      .all(subjectId) as Chapter[]
  })

  // Get all chapters across the active semester (joined with subject name)
  ipcMain.handle('chapters:getAllForActiveSemester', () => {
    const semester = db()
      .prepare(`SELECT id FROM semesters WHERE is_active = 1 AND is_archived = 0 ORDER BY id DESC LIMIT 1`)
      .get() as { id: number } | undefined

    if (!semester) return []

    return db()
      .prepare(
        `SELECT c.*, s.name AS subject_name
         FROM chapters c
         JOIN subjects s ON s.id = c.subject_id
         WHERE s.semester_id = ? AND s.is_archived = 0
         ORDER BY s.name ASC, c.sort_order ASC, c.id ASC`
      )
      .all(semester.id) as FocusChapter[]
  })

  // Get rated chapters needing focus (rating IS NOT NULL AND rating <= maxRating)
  ipcMain.handle('chapters:getFocusList', (_e, maxRating = 3) => {
    const limitRating = maxRating === undefined ? 3 : maxRating
    if (
      typeof limitRating !== 'number' ||
      !Number.isInteger(limitRating) ||
      limitRating < 1 ||
      limitRating > 5
    ) {
      throw new Error('maxRating must be an integer between 1 and 5')
    }

    const semester = db()
      .prepare(`SELECT id FROM semesters WHERE is_active = 1 AND is_archived = 0 ORDER BY id DESC LIMIT 1`)
      .get() as { id: number } | undefined

    if (!semester) return []

    return db()
      .prepare(
        `SELECT c.*, s.name AS subject_name
         FROM chapters c
         JOIN subjects s ON s.id = c.subject_id
         WHERE s.semester_id = ? AND s.is_archived = 0 AND c.rating IS NOT NULL AND c.rating <= ?
         ORDER BY c.rating ASC, c.updated_at DESC, c.id ASC`
      )
      .all(semester.id, limitRating) as FocusChapter[]
  })

  // Create a chapter under a subject
  ipcMain.handle('chapters:create', (_e, payload: CreateChapterPayload) => {
    if (
      !payload ||
      typeof payload.subject_id !== 'number' ||
      !Number.isInteger(payload.subject_id) ||
      payload.subject_id <= 0
    ) {
      throw new Error('Invalid subject id')
    }

    const subjectExists = db()
      .prepare(`SELECT id FROM subjects WHERE id = ?`)
      .get(payload.subject_id)
    if (!subjectExists) {
      throw new Error('Subject not found')
    }

    const name = validateChapterName(payload.name)
    const rating = payload.rating === undefined ? null : validateRating(payload.rating)

    const orderRow = db()
      .prepare(`SELECT COALESCE(MAX(sort_order), -1) + 1 AS next_order FROM chapters WHERE subject_id = ?`)
      .get(payload.subject_id) as { next_order: number }

    const updatedAt = rating !== null ? new Date().toISOString() : null

    const result = db()
      .prepare(
        `INSERT INTO chapters (subject_id, name, rating, sort_order, updated_at)
         VALUES (?, ?, ?, ?, ?)`
      )
      .run(payload.subject_id, name, rating, orderRow.next_order, updatedAt)

    return { id: Number(result.lastInsertRowid) }
  })

  // Update a chapter's name and/or rating
  ipcMain.handle(
    'chapters:update',
    (_e, id: number, payload: { name?: string; rating?: number | null }) => {
      if (typeof id !== 'number' || !Number.isInteger(id) || id <= 0) {
        throw new Error('Invalid chapter id')
      }

      const current = db()
        .prepare(`SELECT * FROM chapters WHERE id = ?`)
        .get(id) as Chapter | undefined
      if (!current) {
        throw new Error('Chapter not found')
      }

      if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
        throw new Error('Invalid update payload')
      }

      const nextName = payload.name !== undefined ? validateChapterName(payload.name) : current.name
      const nextRating =
        payload.rating !== undefined ? validateRating(payload.rating) : current.rating
      const nextUpdatedAt =
        payload.rating !== undefined
          ? nextRating === null
            ? null
            : new Date().toISOString()
          : current.updated_at

      db()
        .prepare(
          `UPDATE chapters
           SET name = ?, rating = ?, updated_at = ?
           WHERE id = ?`
        )
        .run(nextName, nextRating, nextUpdatedAt, id)

      return { ok: true }
    }
  )

  // Set or clear comfort rating for a chapter
  ipcMain.handle('chapters:setRating', (_e, id: number, rating: number | null) => {
    if (typeof id !== 'number' || !Number.isInteger(id) || id <= 0) {
      throw new Error('Invalid chapter id')
    }

    const exists = db().prepare(`SELECT id FROM chapters WHERE id = ?`).get(id)
    if (!exists) {
      throw new Error('Chapter not found')
    }

    const validRating = validateRating(rating)
    const updatedAt = validRating === null ? null : new Date().toISOString()

    db()
      .prepare(`UPDATE chapters SET rating = ?, updated_at = ? WHERE id = ?`)
      .run(validRating, updatedAt, id)

    return { ok: true }
  })

  // Delete a chapter
  ipcMain.handle('chapters:delete', (_e, id: number) => {
    if (typeof id !== 'number' || !Number.isInteger(id) || id <= 0) {
      throw new Error('Invalid chapter id')
    }

    db().prepare(`DELETE FROM chapters WHERE id = ?`).run(id)
    return { ok: true }
  })
}
