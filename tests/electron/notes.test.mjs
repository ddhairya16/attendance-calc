import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import {
  invokeIpc,
  loadDistMain,
  registerAllIpcHandlers,
  removeDirSafe,
  runSuite,
  setUserDataDir,
  test,
  withTempAppDb,
} from './helpers/electronHarness.mjs'

const require = createRequire(import.meta.url)
const Database = require('better-sqlite3')
const databaseMod = loadDistMain('main/db/database.js')
const migrationsMod = loadDistMain('main/db/migrations.js')
const backupMod = loadDistMain('main/db/backup.js')

test('fresh migration creates notes, notes_fts, indexes, and triggers cleanly at v8', async () => {
  await withTempAppDb(async ({ db, getSchemaVersion, checkIntegrity }) => {
    assert.equal(getSchemaVersion(db), 8)
    assert.equal(checkIntegrity(db).ok, true)
    assert.deepEqual(db.pragma('foreign_key_check'), [])

    const tables = db
      .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('notes','notes_fts')`)
      .all()
      .map((r) => r.name)
      .sort()
    assert.deepEqual(tables, ['notes', 'notes_fts'])

    const triggers = db
      .prepare(`SELECT name FROM sqlite_master WHERE type = 'trigger' AND tbl_name = 'notes'`)
      .all()
      .map((r) => r.name)
      .sort()
    assert.deepEqual(triggers, ['trg_notes_ad', 'trg_notes_ai', 'trg_notes_au'])
  })
})

test('CRUD, validation, standalone/subject/chapter associations, and sort order', async () => {
  await withTempAppDb(async ({ invoke }) => {
    const sem = await invoke('semester:setup', {
      semesterName: 'Spring 2026',
      startDate: '2026-01-05',
      endDate: '2026-05-20',
      requirement: 75,
      workingDays: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
    })
    const sub = await invoke('subjects:create', {
      name: 'Algorithms',
      has_lecture: true,
      has_practical: false,
      has_tutorial: false,
    })
    const ch = await invoke('chapters:create', {
      subject_id: sub.id,
      name: 'Dynamic Programming',
      rating: 2,
    })

    // 1. Standalone note (no semester, no subject, no chapter)
    const standalone = await invoke('notes:create', {
      title: 'Beta Scratchpad',
      content: 'General study thoughts outside any semester.',
      semester_id: null,
      subject_id: null,
      chapter_id: null,
    })
    assert.ok(standalone.id > 0)
    assert.ok(typeof standalone.public_id === 'string' && standalone.public_id.length > 10)
    assert.equal(standalone.semester_id, null)
    assert.equal(standalone.subject_id, null)
    assert.equal(standalone.chapter_id, null)

    // 2. Subject-linked note (no chapter)
    const subjectNote = await invoke('notes:create', {
      title: 'Alpha Course Syllabus',
      content: 'Grading breakdown and textbooks.',
      subject_id: sub.id,
    })
    assert.equal(subjectNote.semester_id, sem.id)
    assert.equal(subjectNote.subject_id, sub.id)
    assert.equal(subjectNote.chapter_id, null)

    // 3. Chapter-linked note (auto-resolves subject_id and semester_id)
    const chapterNote = await invoke('notes:create', {
      title: 'Gamma Memoization Notes',
      content: 'Top-down vs bottom-up DP recurrences.',
      chapter_id: ch.id,
    })
    assert.equal(chapterNote.semester_id, sem.id)
    assert.equal(chapterNote.subject_id, sub.id)
    assert.equal(chapterNote.chapter_id, ch.id)

    // Counts by chapter
    const counts = await invoke('notes:getSubjectCounts', sub.id)
    assert.equal(counts.total, 2)
    assert.equal(counts.byChapter[ch.id], 1)

    // Validation: chapter belonging to different subject rejected
    const sub2 = await invoke('subjects:create', {
      name: 'Databases',
      has_lecture: true,
      has_practical: false,
      has_tutorial: false,
    })
    await assert.rejects(
      () => invoke('notes:create', { title: 'Bad', subject_id: sub2.id, chapter_id: ch.id }),
      /does not belong/
    )

    // Filtering & sorting
    const byTitle = await invoke('notes:list', { sortBy: 'title' })
    assert.deepEqual(
      byTitle.map((n) => n.title),
      ['Alpha Course Syllabus', 'Beta Scratchpad', 'Gamma Memoization Notes']
    )

    const standaloneOnly = await invoke('notes:list', { subjectId: null })
    assert.equal(standaloneOnly.length, 1)
    assert.equal(standaloneOnly[0].id, standalone.id)

    const chapterOnly = await invoke('notes:list', { subjectId: sub.id, chapterId: ch.id })
    assert.equal(chapterOnly.length, 1)
    assert.equal(chapterOnly[0].id, chapterNote.id)

    const generalSubOnly = await invoke('notes:list', { subjectId: sub.id, chapterId: null })
    assert.equal(generalSubOnly.length, 1)
    assert.equal(generalSubOnly[0].id, subjectNote.id)

    // Update association without losing content
    const reassociated = await invoke('notes:update', chapterNote.id, {
      subject_id: sub2.id,
    })
    assert.equal(reassociated.subject_id, sub2.id)
    assert.equal(reassociated.chapter_id, null)
    assert.equal(reassociated.content, 'Top-down vs bottom-up DP recurrences.')

    // Delete individual note
    await invoke('notes:delete', standalone.id)
    assert.equal(await invoke('notes:get', standalone.id), null)
  })
})

test('FTS5 search correctness, BM25 ranking, and punctuation/syntax safety', async () => {
  await withTempAppDb(async ({ invoke }) => {
    await invoke('semester:setup', {
      semesterName: 'Search Sem',
      startDate: '2026-01-01',
      endDate: '2026-06-01',
      requirement: 75,
      workingDays: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
    })

    const nTitle = await invoke('notes:create', {
      title: 'Dijkstra Shortest Path',
      content: 'Uses a priority queue.',
    })
    const nBody = await invoke('notes:create', {
      title: 'Graph Algorithms Summary',
      content: 'Covers BFS, DFS, and Dijkstra algorithm in C++ with O(E log V).',
    })
    const nArchived = await invoke('notes:create', {
      title: 'Archived Dijkstra Draft',
      content: 'Old draft about Dijkstra.',
    })
    await invoke('notes:archive', nArchived.id)

    // Title match ranks ahead of body-only match; archived excluded by default
    const results = await invoke('notes:search', 'Dijkstra')
    assert.equal(results.length, 2)
    assert.equal(results[0].id, nTitle.id)
    assert.equal(results[1].id, nBody.id)

    // Prefix search
    const prefixRes = await invoke('notes:search', 'prior*')
    assert.equal(prefixRes.length, 1)
    assert.equal(prefixRes[0].id, nTitle.id)

    // Archive filter during search
    const archivedRes = await invoke('notes:search', 'Dijkstra', { archiveState: 'archived' })
    assert.equal(archivedRes.length, 1)
    assert.equal(archivedRes[0].id, nArchived.id)

    // Punctuation & FTS5 operator strings must never throw syntax errors
    for (const tricky of ['C++', 'O(E log V)', '"unterminated', 'AND OR NOT NEAR *', '---', "' OR 1=1 --"]) {
      const safeRes = await invoke('notes:search', tricky)
      assert.ok(Array.isArray(safeRes))
    }

    // FTS updates after edit and delete
    await invoke('notes:update', nTitle.id, {
      title: 'Bellman-Ford Algorithm',
      content: 'Handles negative edge weights.',
    })
    assert.equal((await invoke('notes:search', 'Dijkstra')).length, 1)
    assert.equal((await invoke('notes:search', 'Bellman')).length, 1)

    await invoke('notes:delete', nTitle.id)
    assert.equal((await invoke('notes:search', 'Bellman')).length, 0)
  })
})

test('archival, restoration, chapter deletion, subject/semester archival & purge preservation', async () => {
  await withTempAppDb(async ({ db, invoke }) => {
    const sem1 = await invoke('semester:setup', {
      semesterName: 'Fall 2025',
      startDate: '2025-08-01',
      endDate: '2025-12-20',
      requirement: 75,
      workingDays: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
    })
    const sub1 = await invoke('subjects:create', {
      name: 'Compilers',
      has_lecture: true,
      has_practical: false,
      has_tutorial: false,
    })
    const ch1 = await invoke('chapters:create', {
      subject_id: sub1.id,
      name: 'Lexical Analysis',
    })
    const note1 = await invoke('notes:create', {
      title: 'DFA Minimization',
      content: 'Hopcroft algorithm notes.',
      chapter_id: ch1.id,
    })

    // Note archive -> blocks edit until restored -> restore works
    await invoke('notes:archive', note1.id)
    await assert.rejects(
      () => invoke('notes:update', note1.id, { title: 'Edited while archived' }),
      /archived note/i
    )
    await invoke('notes:restore', note1.id)
    const edited = await invoke('notes:update', note1.id, { title: 'DFA & NFA Minimization' })
    assert.equal(edited.title, 'DFA & NFA Minimization')

    // Chapter deletion must NOT destroy linked notes (chapter_id -> NULL, subject_id kept)
    await invoke('chapters:delete', ch1.id)
    const afterChapterDelete = await invoke('notes:get', note1.id)
    assert.ok(afterChapterDelete)
    assert.equal(afterChapterDelete.chapter_id, null)
    assert.equal(afterChapterDelete.subject_id, sub1.id)
    assert.equal(afterChapterDelete.content, 'Hopcroft algorithm notes.')

    // Subject with 0 attendance/chapters but >= 1 note must SOFT-ARCHIVE instead of hard-deleting
    const delSubRes = await invoke('subjects:delete', sub1.id)
    assert.deepEqual(delSubRes, { ok: true, archived: true })
    const noteAfterSubArchive = await invoke('notes:get', note1.id)
    assert.equal(noteAfterSubArchive.subject_id, sub1.id)
    assert.equal(noteAfterSubArchive.subject_is_archived, 1)

    // Restore subject -> note remains linked
    await invoke('subjects:restore', sub1.id)
    assert.equal((await invoke('notes:get', note1.id)).subject_is_archived, 0)

    // Semester archival preserves notes & keeps them accessible via notes:list
    const sem2 = await invoke('semester:create', {
      semesterName: 'Spring 2026',
      startDate: '2026-01-05',
      endDate: '2026-05-20',
      requirement: 75,
      workingDays: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
    })
    await invoke('semester:archive', sem1.id)

    const sem1NotesWhileArchived = await invoke('notes:list', { semesterId: sem1.id })
    assert.equal(sem1NotesWhileArchived.length, 1)
    assert.equal(sem1NotesWhileArchived[0].semester_is_archived, 1)

    // Subject purge preserves notes by detaching subject_id & chapter_id (keeping semester_id)
    const subPurgeSum = await invoke('subjects:getPurgeSummary', sub1.id)
    assert.equal(subPurgeSum.noteCount, 1)
    await invoke('subjects:purge', sub1.id)
    const noteAfterSubPurge = await invoke('notes:get', note1.id)
    assert.ok(noteAfterSubPurge)
    assert.equal(noteAfterSubPurge.subject_id, null)
    assert.equal(noteAfterSubPurge.chapter_id, null)
    assert.equal(noteAfterSubPurge.semester_id, sem1.id)

    // Semester purge preserves notes as standalone unassigned notes
    const semPurgeSum = await invoke('semester:getPurgeSummary', sem1.id)
    assert.equal(semPurgeSum.noteCount, 1)
    await invoke('semester:purge', sem1.id)
    const noteAfterSemPurge = await invoke('notes:get', note1.id)
    assert.ok(noteAfterSemPurge)
    assert.equal(noteAfterSemPurge.semester_id, null)
    assert.equal(noteAfterSemPurge.subject_id, null)
    assert.equal(noteAfterSemPurge.chapter_id, null)
    assert.deepEqual(db.pragma('foreign_key_check'), [])
    assert.equal((await invoke('semester:getActive')).id, sem2.id)
  })
})

test('persistence across DB restart, export/import with and without notes, and backup/restore', async () => {
  await withTempAppDb(async ({ db, getDb, closeDb, initDb, invoke }) => {
    const sem = await invoke('semester:setup', {
      semesterName: 'Export Sem',
      startDate: '2026-01-01',
      endDate: '2026-05-31',
      requirement: 75,
      workingDays: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
    })
    const sub = await invoke('subjects:create', {
      name: 'Linear Algebra',
      has_lecture: true,
      has_practical: false,
      has_tutorial: false,
    })
    const ch = await invoke('chapters:create', { subject_id: sub.id, name: 'Eigenvalues' })

    const semNote = await invoke('notes:create', {
      title: 'Spectral Theorem',
      content: 'Symmetric matrices have real eigenvalues.',
      chapter_id: ch.id,
    })
    const globalNote = await invoke('notes:create', {
      title: 'Global Formula Sheet',
      content: 'Cross-semester identities.',
      semester_id: null,
    })

    // 1. Restart persistence check
    closeDb()
    initDb()
    const reloadedSemNote = await invoke('notes:get', semNote.id)
    assert.equal(reloadedSemNote.title, 'Spectral Theorem')
    assert.equal((await invoke('notes:search', 'Symmetric')).length, 1)

    // 2. JSON Export includes both semester notes and standaloneNotes
    const exported = await invoke('data:export')
    assert.equal(exported.notes.length, 1)
    assert.equal(exported.notes[0].title, 'Spectral Theorem')
    assert.equal(exported.standaloneNotes.length, 1)
    assert.equal(exported.standaloneNotes[0].title, 'Global Formula Sheet')

    // 3. Create SQLite backup with WAL writes, mutate DB, and restoreBackup
    getDb().pragma('wal_autocheckpoint = 0')
    await invoke('notes:update', semNote.id, { content: 'Updated before backup.' })
    await backupMod.createBackup()
    const backups = backupMod.listBackups()
    assert.ok(backups.length >= 1)

    await invoke('notes:delete', semNote.id)
    assert.equal(await invoke('notes:get', semNote.id), null)

    await backupMod.restoreBackup(backups[0].name)
    const restoredNote = await invoke('notes:get', semNote.id)
    assert.ok(restoredNote)
    assert.equal(restoredNote.content, 'Updated before backup.')
    assert.equal((await invoke('notes:search', 'Updated')).length, 1)

    // 4. JSON Import (with notes -> remaps subject/chapter IDs & deduplicates standaloneNotes)
    const importRes = await invoke('data:importTemplate', exported)
    assert.ok(importRes.semesterId !== sem.id)
    const importedSemNotes = await invoke('notes:list', { semesterId: importRes.semesterId })
    assert.equal(importedSemNotes.length, 1)
    assert.equal(importedSemNotes[0].title, 'Spectral Theorem')
    assert.notEqual(importedSemNotes[0].subject_id, sub.id)
    assert.notEqual(importedSemNotes[0].chapter_id, ch.id)
    assert.equal(importedSemNotes[0].subject_name, 'Linear Algebra')
    assert.equal(importedSemNotes[0].chapter_name, 'Eigenvalues')
    assert.notEqual(importedSemNotes[0].public_id, semNote.public_id)

    // Legacy JSON import without `notes` field remains 100% compatible
    const legacyExport = { ...exported }
    delete legacyExport.notes
    delete legacyExport.standaloneNotes
    const legacyImport = await invoke('data:importTemplate', legacyExport)
    assert.equal((await invoke('notes:list', { semesterId: legacyImport.semesterId })).length, 0)
    assert.equal((await invoke('notes:get', globalNote.id)).title, 'Global Formula Sheet')
    assert.deepEqual(getDb().pragma('foreign_key_check'), [])

    // 5. Restoring a pre-v8 (v7) SQLite backup auto-upgrades to v8 with working notes & FTS5
    const backupsDir = backupMod.getBackupsDir()
    const v7BackupPath = path.join(backupsDir, 'pre_v8_snapshot.db')
    const v7Db = new Database(v7BackupPath)
    v7Db.pragma('foreign_keys = ON')
    v7Db.exec(`
      CREATE TABLE app_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE semesters (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, start_date TEXT NOT NULL, end_date TEXT NOT NULL, working_days TEXT NOT NULL, requirement INTEGER NOT NULL DEFAULT 75, is_active INTEGER NOT NULL DEFAULT 1);
      CREATE TABLE subjects (id INTEGER PRIMARY KEY AUTOINCREMENT, semester_id INTEGER NOT NULL REFERENCES semesters(id) ON DELETE CASCADE, name TEXT NOT NULL, has_lecture INTEGER NOT NULL DEFAULT 1, has_practical INTEGER NOT NULL DEFAULT 0, has_tutorial INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE timetable_slots (id INTEGER PRIMARY KEY AUTOINCREMENT, subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE, type TEXT NOT NULL, day TEXT NOT NULL, start_time TEXT NOT NULL, end_time TEXT NOT NULL);
      CREATE TABLE attendance (id INTEGER PRIMARY KEY AUTOINCREMENT, slot_id INTEGER NOT NULL REFERENCES timetable_slots(id) ON DELETE CASCADE, date TEXT NOT NULL, status TEXT NOT NULL, auto_marked INTEGER NOT NULL DEFAULT 0, UNIQUE(slot_id, date));
      CREATE TABLE holidays (id INTEGER PRIMARY KEY AUTOINCREMENT, semester_id INTEGER NOT NULL REFERENCES semesters(id) ON DELETE CASCADE, start_date TEXT NOT NULL, end_date TEXT NOT NULL, name TEXT NOT NULL, type TEXT NOT NULL);
      CREATE TABLE chapters (id INTEGER PRIMARY KEY AUTOINCREMENT, subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE, name TEXT NOT NULL, rating INTEGER, sort_order INTEGER NOT NULL DEFAULT 0, updated_at TEXT);
      INSERT INTO semesters (id, name, start_date, end_date, working_days, requirement, is_active)
      VALUES (1, 'Legacy V7 Sem', '2025-01-01', '2025-06-01', '["Mon","Tue"]', 75, 1);
      INSERT INTO subjects (id, semester_id, name) VALUES (1, 1, 'Legacy V7 Subject');
    `)
    migrationsMod.runMigrationsOnDb(v7Db, 7)
    v7Db.close()

    await backupMod.restoreBackup('pre_v8_snapshot.db')
    assert.equal(getDb().pragma('user_version', { simple: true }), 8)
    const afterV7RestoreNote = await invoke('notes:create', {
      title: 'Post-Restore Note',
      content: 'Created right after v7 -> v8 restore.',
      subject_id: 1,
    })
    assert.equal(afterV7RestoreNote.subject_name, 'Legacy V7 Subject')
    assert.equal((await invoke('notes:search', 'Post-Restore')).length, 1)
  })
})

test('mid-v8 migration failure rolls back cleanly leaving v7 intact', () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'att-mig-v7-v8-fail-'))
  const dbPath = path.join(tempDir, 'v7-fail.db')
  const db = new Database(dbPath)
  try {
    db.pragma('foreign_keys = ON')
    // Seed minimal v0 schema so incremental migrations stop at v7
    db.exec(`
      CREATE TABLE app_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE semesters (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, start_date TEXT NOT NULL, end_date TEXT NOT NULL, working_days TEXT NOT NULL, requirement INTEGER NOT NULL DEFAULT 75, is_active INTEGER NOT NULL DEFAULT 1);
      CREATE TABLE subjects (id INTEGER PRIMARY KEY AUTOINCREMENT, semester_id INTEGER NOT NULL REFERENCES semesters(id) ON DELETE CASCADE, name TEXT NOT NULL, has_lecture INTEGER NOT NULL DEFAULT 1, has_practical INTEGER NOT NULL DEFAULT 0, has_tutorial INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE timetable_slots (id INTEGER PRIMARY KEY AUTOINCREMENT, subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE, type TEXT NOT NULL, day TEXT NOT NULL, start_time TEXT NOT NULL, end_time TEXT NOT NULL);
      CREATE TABLE attendance (id INTEGER PRIMARY KEY AUTOINCREMENT, slot_id INTEGER NOT NULL REFERENCES timetable_slots(id) ON DELETE CASCADE, date TEXT NOT NULL, status TEXT NOT NULL, auto_marked INTEGER NOT NULL DEFAULT 0, UNIQUE(slot_id, date));
      CREATE TABLE holidays (id INTEGER PRIMARY KEY AUTOINCREMENT, semester_id INTEGER NOT NULL REFERENCES semesters(id) ON DELETE CASCADE, start_date TEXT NOT NULL, end_date TEXT NOT NULL, name TEXT NOT NULL, type TEXT NOT NULL);
      CREATE TABLE chapters (id INTEGER PRIMARY KEY AUTOINCREMENT, subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE, name TEXT NOT NULL, rating INTEGER, sort_order INTEGER NOT NULL DEFAULT 0, updated_at TEXT);
    `)
    migrationsMod.runMigrationsOnDb(db, 7)
    assert.equal(db.pragma('user_version', { simple: true }), 7)

    db.exec(`
      CREATE TRIGGER abort_v8_migration
      BEFORE INSERT ON schema_migrations
      WHEN NEW.version = 8
      BEGIN
        SELECT RAISE(ABORT, 'Simulated mid-v8 failure');
      END;
    `)

    assert.throws(() => migrationsMod.runMigrationsOnDb(db, 8), /Simulated mid-v8 failure/)
    assert.equal(db.inTransaction, false)
    assert.equal(db.pragma('user_version', { simple: true }), 7)
    assert.equal(db.pragma('foreign_keys', { simple: true }), 1)
    assert.equal(
      db.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'notes'`).get(),
      undefined
    )
  } finally {
    db.close()
    removeDirSafe(tempDir)
  }
})

await runSuite('Electron Notes Foundation Suite')
