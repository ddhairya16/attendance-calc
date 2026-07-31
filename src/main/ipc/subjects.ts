import { ipcMain } from 'electron'
import { getDb } from '../db/database'
import type { Subject, CreateSubjectPayload } from '../../shared/types'

export function registerSubjectHandlers(): void {
  const db = () => getDb()

  // Get all subjects for active semester
  ipcMain.handle('subjects:getAll', () => {
    const semester = db()
      .prepare(`SELECT id FROM semesters WHERE is_active = 1 ORDER BY id DESC LIMIT 1`)
      .get() as { id: number } | undefined

    if (!semester) return []

    return db()
      .prepare(`SELECT * FROM subjects WHERE semester_id = ? ORDER BY name`)
      .all(semester.id) as Subject[]
  })

  // Create subject
  ipcMain.handle('subjects:create', (_e, payload: CreateSubjectPayload) => {
    const semester = db()
      .prepare(`SELECT id FROM semesters WHERE is_active = 1 ORDER BY id DESC LIMIT 1`)
      .get() as { id: number } | undefined

    if (!semester) throw new Error('No active semester')

    const result = db()
      .prepare(
        `INSERT INTO subjects (semester_id, name, has_lecture, has_practical, has_tutorial)
         VALUES (?, ?, ?, ?, ?)`
      )
      .run(
        semester.id,
        payload.name,
        payload.has_lecture ? 1 : 0,
        payload.has_practical ? 1 : 0,
        payload.has_tutorial ? 1 : 0
      )

    return { id: result.lastInsertRowid }
  })

  // Update subject
  ipcMain.handle('subjects:update', (_e, id: number, payload: Partial<CreateSubjectPayload>) => {
    const current = db()
      .prepare(`SELECT * FROM subjects WHERE id = ?`)
      .get(id) as Subject | undefined

    if (!current) throw new Error('Subject not found')

    db()
      .prepare(
        `UPDATE subjects
         SET name = ?, has_lecture = ?, has_practical = ?, has_tutorial = ?
         WHERE id = ?`
      )
      .run(
        payload.name ?? current.name,
        payload.has_lecture !== undefined ? (payload.has_lecture ? 1 : 0) : current.has_lecture,
        payload.has_practical !== undefined ? (payload.has_practical ? 1 : 0) : current.has_practical,
        payload.has_tutorial !== undefined ? (payload.has_tutorial ? 1 : 0) : current.has_tutorial,
        id
      )

    return { ok: true }
  })

  // Delete subject (cascades to slots and attendance)
  ipcMain.handle('subjects:delete', (_e, id: number) => {
    db().prepare(`DELETE FROM subjects WHERE id = ?`).run(id)
    return { ok: true }
  })
}
