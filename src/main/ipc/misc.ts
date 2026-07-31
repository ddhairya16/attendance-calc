import { ipcMain, shell } from 'electron'
import { getDb } from '../db/database'
import { listBackups, getBackupsDir } from '../db/backup'
import type { ExportData, AttendanceRecord, Holiday, Subject, TimetableSlot } from '../../shared/types'

export function registerMiscHandlers(): void {
  const db = () => getDb()

  // Backups
  ipcMain.handle('backups:list', () => listBackups())
  ipcMain.handle('backups:openFolder', () => {
    shell.openPath(getBackupsDir())
    return { ok: true }
  })

  // Theme
  ipcMain.handle('settings:getTheme', () => {
    const row = db()
      .prepare(`SELECT value FROM app_meta WHERE key = 'theme'`)
      .get() as { value: string } | undefined
    return row?.value ?? 'light'
  })

  ipcMain.handle('settings:setTheme', (_e, theme: 'light' | 'dark') => {
    db()
      .prepare(`INSERT OR REPLACE INTO app_meta (key, value) VALUES ('theme', ?)`)
      .run(theme)
    return { ok: true }
  })

  // Export all data as JSON
  ipcMain.handle('data:export', () => {
    const semester = db()
      .prepare(`SELECT * FROM semesters WHERE is_active = 1 ORDER BY id DESC LIMIT 1`)
      .get() as { id: number } | undefined

    if (!semester) throw new Error('No active semester')

    const semesterData = db()
      .prepare(`SELECT * FROM semesters WHERE id = ?`)
      .get(semester.id)

    const subjects = db()
      .prepare(`SELECT * FROM subjects WHERE semester_id = ?`)
      .all(semester.id) as Subject[]

    const slots = db()
      .prepare(
        `SELECT ts.* FROM timetable_slots ts
         JOIN subjects s ON s.id = ts.subject_id
         WHERE s.semester_id = ?`
      )
      .all(semester.id) as TimetableSlot[]

    const attendance = db()
      .prepare(
        `SELECT a.* FROM attendance a
         JOIN timetable_slots ts ON ts.id = a.slot_id
         JOIN subjects s ON s.id = ts.subject_id
         WHERE s.semester_id = ?`
      )
      .all(semester.id) as AttendanceRecord[]

    const holidays = db()
      .prepare(`SELECT * FROM holidays WHERE semester_id = ?`)
      .all(semester.id) as Holiday[]

    const exportData: ExportData = {
      version: '1.0.0',
      exportedAt: new Date().toISOString(),
      semester: semesterData as ExportData['semester'],
      subjects,
      slots,
      attendance,
      holidays,
    }

    return exportData
  })

  // Import data from JSON (subjects + slots + settings only, not attendance)
  ipcMain.handle('data:importTemplate', (_e, data: ExportData) => {
    // Deactivate current semesters
    db().prepare(`UPDATE semesters SET is_active = 0`).run()

    // Insert new semester
    const semResult = db()
      .prepare(
        `INSERT INTO semesters (name, start_date, end_date, working_days, requirement, is_active)
         VALUES (?, ?, ?, ?, ?, 1)`
      )
      .run(
        data.semester.name,
        data.semester.start_date,
        data.semester.end_date,
        typeof data.semester.working_days === 'string'
          ? data.semester.working_days
          : JSON.stringify(data.semester.working_days),
        data.semester.requirement
      )

    const newSemesterId = semResult.lastInsertRowid as number
    const subjectIdMap: Record<number, number> = {}

    // Insert subjects
    for (const subject of data.subjects) {
      const r = db()
        .prepare(
          `INSERT INTO subjects (semester_id, name, has_lecture, has_practical, has_tutorial)
           VALUES (?, ?, ?, ?, ?)`
        )
        .run(newSemesterId, subject.name, subject.has_lecture, subject.has_practical, subject.has_tutorial)
      subjectIdMap[subject.id] = r.lastInsertRowid as number
    }

    // Insert slots (remapping subject IDs)
    for (const slot of data.slots) {
      const newSubjectId = subjectIdMap[slot.subject_id]
      if (!newSubjectId) continue
      db()
        .prepare(
          `INSERT INTO timetable_slots (subject_id, type, day, start_time, end_time)
           VALUES (?, ?, ?, ?, ?)`
        )
        .run(newSubjectId, slot.type, slot.day, slot.start_time, slot.end_time)
    }

    return { ok: true, semesterId: newSemesterId }
  })
}
