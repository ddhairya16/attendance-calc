import { ipcMain } from 'electron'
import { getDb } from '../db/database'
import type {
  Semester,
  SetupPayload,
  DayOfWeek,
} from '../../shared/types'

export function registerSemesterHandlers(): void {
  const db = () => getDb()

  // Check if setup is complete
  ipcMain.handle('semester:isSetup', () => {
    const row = db()
      .prepare(`SELECT id FROM semesters WHERE is_active = 1 LIMIT 1`)
      .get()
    return !!row
  })

  // Complete first-run setup
  ipcMain.handle('semester:setup', (_e, payload: SetupPayload) => {
    const { semesterName, startDate, endDate, requirement, workingDays } = payload

    // Deactivate any existing active semester
    db().prepare(`UPDATE semesters SET is_active = 0`).run()

    const result = db()
      .prepare(
        `INSERT INTO semesters (name, start_date, end_date, working_days, requirement, is_active)
         VALUES (?, ?, ?, ?, ?, 1)`
      )
      .run(semesterName, startDate, endDate, JSON.stringify(workingDays), requirement)

    return { id: result.lastInsertRowid }
  })

  // Get active semester
  ipcMain.handle('semester:getActive', () => {
    const row = db()
      .prepare(`SELECT * FROM semesters WHERE is_active = 1 ORDER BY id DESC LIMIT 1`)
      .get() as (Semester & { working_days: string }) | undefined

    if (!row) return null

    return {
      ...row,
      working_days: JSON.parse(row.working_days) as DayOfWeek[],
    }
  })

  // Get all semesters
  ipcMain.handle('semester:getAll', () => {
    const rows = db()
      .prepare(`SELECT * FROM semesters ORDER BY id DESC`)
      .all() as (Semester & { working_days: string })[]

    return rows.map((r) => ({ ...r, working_days: JSON.parse(r.working_days) as DayOfWeek[] }))
  })

  // Update semester
  ipcMain.handle('semester:update', (_e, id: number, payload: Partial<SetupPayload>) => {
    const current = db()
      .prepare(`SELECT * FROM semesters WHERE id = ?`)
      .get(id) as Semester & { working_days: string }

    if (!current) throw new Error('Semester not found')

    db()
      .prepare(
        `UPDATE semesters
         SET name = ?, start_date = ?, end_date = ?, working_days = ?, requirement = ?
         WHERE id = ?`
      )
      .run(
        payload.semesterName ?? current.name,
        payload.startDate ?? current.start_date,
        payload.endDate ?? current.end_date,
        JSON.stringify(payload.workingDays ?? JSON.parse(current.working_days)),
        payload.requirement ?? current.requirement,
        id
      )

    return { ok: true }
  })

  // Switch active semester
  ipcMain.handle('semester:setActive', (_e, id: number) => {
    db().prepare(`UPDATE semesters SET is_active = 0`).run()
    db().prepare(`UPDATE semesters SET is_active = 1 WHERE id = ?`).run(id)
    return { ok: true }
  })
}
