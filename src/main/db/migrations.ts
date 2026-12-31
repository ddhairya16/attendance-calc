import type Database from 'better-sqlite3'
import { getDb, getSchemaVersion } from './database'
import { GRADING_PRESETS } from '../../shared/gradeMath'

export const CURRENT_SCHEMA_VERSION = 8

export class IncompatibleDatabaseVersionError extends Error {
  readonly dbVersion: number
  readonly supportedVersion: number

  constructor(dbVersion: number, supportedVersion: number = CURRENT_SCHEMA_VERSION) {
    super(
      `Database schema version ${dbVersion} is newer than supported version ${supportedVersion}. Please update the application.`
    )
    this.name = 'IncompatibleDatabaseVersionError'
    this.dbVersion = dbVersion
    this.supportedVersion = supportedVersion
  }
}

function getTableColumns(db: Database.Database, tableName: string): Set<string> {
  const rows = db.pragma(`table_info(${tableName})`) as Array<{ name: string }>
  return new Set(rows.map((r) => r.name))
}

function seedDefaultGradingProfiles(db: Database.Database, nowIso: string): void {
  const count = (
    db.prepare(`SELECT COUNT(*) as cnt FROM grading_profiles`).get() as { cnt: number }
  ).cnt
  if (count > 0) return

  const insert = db.prepare(
    `INSERT INTO grading_profiles (
       name, institution_name, scale_type, max_points,
       passing_percentage, passing_grade_label, bands_json,
       is_default, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )

  GRADING_PRESETS.forEach((preset, idx) => {
    const c = preset.config
    insert.run(
      c.name,
      c.institution_name,
      c.scale_type,
      c.max_points,
      c.passing_percentage,
      c.passing_grade_label,
      JSON.stringify(c.bands),
      idx === 0 ? 1 : 0,
      nowIso,
      nowIso
    )
  })
}

function createFreshV4Schema(db: Database.Database, nowIso: string): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS app_meta (
      key   TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS grading_profiles (
      id                  INTEGER PRIMARY KEY AUTOINCREMENT,
      name                TEXT    NOT NULL,
      institution_name    TEXT,
      scale_type          TEXT    NOT NULL CHECK(scale_type IN ('gpa_4','gpa_5','gpa_10','percentage','custom')),
      max_points          REAL    CHECK(max_points IS NULL OR max_points > 0),
      passing_percentage  REAL    NOT NULL DEFAULT 40 CHECK(passing_percentage >= 0 AND passing_percentage <= 100),
      passing_grade_label TEXT,
      bands_json          TEXT    NOT NULL,
      is_default          INTEGER NOT NULL DEFAULT 0 CHECK(is_default IN (0,1)),
      created_at          TEXT    NOT NULL,
      updated_at          TEXT    NOT NULL
    );

    CREATE TABLE IF NOT EXISTS semesters (
      id                    INTEGER PRIMARY KEY AUTOINCREMENT,
      name                  TEXT    NOT NULL,
      start_date            TEXT    NOT NULL,
      end_date              TEXT    NOT NULL,
      working_days          TEXT    NOT NULL,
      requirement           REAL    NOT NULL DEFAULT 75 CHECK(requirement >= 0 AND requirement <= 100),
      is_active             INTEGER NOT NULL DEFAULT 1,
      is_archived           INTEGER NOT NULL DEFAULT 0,
      archived_at           TEXT,
      tracking_start_date   TEXT,
      auto_backfill_pending INTEGER NOT NULL DEFAULT 0 CHECK(auto_backfill_pending IN (0,1)),
      grading_profile_id    INTEGER REFERENCES grading_profiles(id) ON DELETE SET NULL,
      grading_snapshot_json TEXT,
      is_grades_locked         INTEGER NOT NULL DEFAULT 0 CHECK(is_grades_locked IN (0,1)),
      recorded_result_json     TEXT,
      condonation_credit_mode  TEXT    NOT NULL DEFAULT 'count_as_present' CHECK(condonation_credit_mode IN ('count_as_present','exclude_from_total')),
      condonation_scope_policy TEXT    NOT NULL DEFAULT 'allow_subject_wide' CHECK(condonation_scope_policy IN ('allow_subject_wide','component_only'))
    );

    CREATE TABLE IF NOT EXISTS subjects (
      id                    INTEGER PRIMARY KEY AUTOINCREMENT,
      semester_id           INTEGER NOT NULL REFERENCES semesters(id) ON DELETE CASCADE,
      name                  TEXT    NOT NULL,
      has_lecture           INTEGER NOT NULL DEFAULT 1,
      has_practical         INTEGER NOT NULL DEFAULT 0,
      has_tutorial          INTEGER NOT NULL DEFAULT 0,
      requirement_override  REAL CHECK(requirement_override  IS NULL OR (requirement_override  >= 0 AND requirement_override  <= 100)),
      lecture_requirement   REAL CHECK(lecture_requirement   IS NULL OR (lecture_requirement   >= 0 AND lecture_requirement   <= 100)),
      practical_requirement REAL CHECK(practical_requirement IS NULL OR (practical_requirement >= 0 AND practical_requirement <= 100)),
      tutorial_requirement  REAL CHECK(tutorial_requirement  IS NULL OR (tutorial_requirement  >= 0 AND tutorial_requirement  <= 100)),
      credits               REAL    NOT NULL DEFAULT 0 CHECK(credits >= 0),
      grading_mode          TEXT    NOT NULL DEFAULT 'graded' CHECK(grading_mode IN ('graded','pass_fail','audit')),
      exclude_from_cgpa     INTEGER NOT NULL DEFAULT 0 CHECK(exclude_from_cgpa IN (0,1)),
      grade_entry_mode      TEXT    NOT NULL DEFAULT 'auto' CHECK(grade_entry_mode IN ('auto','manual')),
      manual_grade_label    TEXT,
      manual_grade_points   REAL,
      manual_percentage     REAL CHECK(manual_percentage IS NULL OR (manual_percentage >= 0 AND manual_percentage <= 100)),
      manual_pass_status    TEXT CHECK(manual_pass_status IS NULL OR manual_pass_status IN ('pass','fail')),
      is_archived           INTEGER NOT NULL DEFAULT 0,
      archived_at           TEXT,
      last_active_date      TEXT
    );

    CREATE TABLE IF NOT EXISTS timetable_slots (
      id                INTEGER PRIMARY KEY AUTOINCREMENT,
      subject_id        INTEGER NOT NULL REFERENCES subjects(id) ON DELETE RESTRICT,
      type              TEXT    NOT NULL CHECK(type IN ('Lecture','Practical','Tutorial')),
      day               TEXT    NOT NULL CHECK(day IN ('Mon','Tue','Wed','Thu','Fri','Sat','Sun')),
      start_time        TEXT    NOT NULL,
      end_time          TEXT    NOT NULL,
      schedule_group_id TEXT    NOT NULL,
      version           INTEGER NOT NULL DEFAULT 1,
      effective_from    TEXT,
      effective_to      TEXT,
      is_archived       INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS class_occurrences (
      id               INTEGER PRIMARY KEY AUTOINCREMENT,
      semester_id      INTEGER NOT NULL REFERENCES semesters(id) ON DELETE RESTRICT,
      subject_id       INTEGER NOT NULL REFERENCES subjects(id) ON DELETE RESTRICT,
      slot_type        TEXT    NOT NULL CHECK(slot_type IN ('Lecture','Practical','Tutorial')),
      date             TEXT    NOT NULL,
      start_time       TEXT    NOT NULL,
      end_time         TEXT    NOT NULL,
      kind             TEXT    NOT NULL CHECK(kind IN ('extra','rescheduled')),
      replaces_slot_id INTEGER REFERENCES timetable_slots(id) ON DELETE SET NULL,
      replaces_date    TEXT,
      notes            TEXT,
      CHECK(end_time > start_time)
    );

    CREATE TABLE IF NOT EXISTS attendance (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      slot_id       INTEGER REFERENCES timetable_slots(id) ON DELETE SET NULL,
      occurrence_id INTEGER REFERENCES class_occurrences(id) ON DELETE SET NULL,
      semester_id   INTEGER NOT NULL REFERENCES semesters(id) ON DELETE RESTRICT,
      subject_id    INTEGER NOT NULL REFERENCES subjects(id) ON DELETE RESTRICT,
      slot_type     TEXT    NOT NULL CHECK(slot_type IN ('Lecture','Practical','Tutorial')),
      slot_day      TEXT    NOT NULL CHECK(slot_day IN ('Mon','Tue','Wed','Thu','Fri','Sat','Sun')),
      start_time    TEXT    NOT NULL,
      end_time      TEXT    NOT NULL,
      date          TEXT    NOT NULL,
      status        TEXT    NOT NULL CHECK(status IN ('present','absent','cancelled','holiday')),
      auto_marked   INTEGER NOT NULL DEFAULT 0,
      UNIQUE(slot_id, date),
      UNIQUE(occurrence_id, date),
      CHECK(slot_id IS NULL OR occurrence_id IS NULL)
    );

    CREATE TABLE IF NOT EXISTS holidays (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      semester_id INTEGER NOT NULL REFERENCES semesters(id) ON DELETE CASCADE,
      start_date  TEXT    NOT NULL,
      end_date    TEXT    NOT NULL,
      name        TEXT    NOT NULL,
      type        TEXT    NOT NULL CHECK(type IN ('full_day','range','vacation'))
    );

    CREATE TABLE IF NOT EXISTS chapters (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
      name       TEXT    NOT NULL,
      rating     INTEGER CHECK(rating IS NULL OR (rating >= 1 AND rating <= 5)),
      sort_order INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT
    );

    CREATE TABLE IF NOT EXISTS assessments (
      id             INTEGER PRIMARY KEY AUTOINCREMENT,
      semester_id    INTEGER NOT NULL REFERENCES semesters(id) ON DELETE RESTRICT,
      subject_id     INTEGER NOT NULL REFERENCES subjects(id) ON DELETE RESTRICT,
      name           TEXT    NOT NULL,
      weight         REAL    NOT NULL CHECK(weight >= 0 AND weight <= 100),
      max_marks      REAL    NOT NULL CHECK(max_marks > 0),
      obtained_marks REAL    CHECK(obtained_marks IS NULL OR (obtained_marks >= 0 AND obtained_marks <= max_marks)),
      sort_order     INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS academic_events (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      semester_id  INTEGER NOT NULL REFERENCES semesters(id) ON DELETE RESTRICT,
      subject_id   INTEGER REFERENCES subjects(id) ON DELETE RESTRICT,
      title        TEXT    NOT NULL,
      event_type   TEXT    NOT NULL CHECK(event_type IN ('exam','deadline','personal')),
      date         TEXT    NOT NULL,
      start_time   TEXT,
      end_time     TEXT,
      location     TEXT,
      notes        TEXT,
      is_completed INTEGER NOT NULL DEFAULT 0 CHECK(is_completed IN (0,1)),
      created_at   TEXT    NOT NULL,
      CHECK(end_time IS NULL OR start_time IS NULL OR end_time > start_time)
    );

    CREATE TABLE IF NOT EXISTS tasks (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      semester_id  INTEGER NOT NULL REFERENCES semesters(id) ON DELETE RESTRICT,
      subject_id   INTEGER REFERENCES subjects(id) ON DELETE RESTRICT,
      event_id     INTEGER REFERENCES academic_events(id) ON DELETE SET NULL,
      title        TEXT    NOT NULL,
      due_date     TEXT,
      priority     TEXT    NOT NULL DEFAULT 'medium' CHECK(priority IN ('low','medium','high')),
      status       TEXT    NOT NULL DEFAULT 'todo' CHECK(status IN ('todo','done')),
      notes        TEXT,
      completed_at TEXT,
      created_at   TEXT    NOT NULL
    );

    CREATE TABLE IF NOT EXISTS attendance_adjustments (
      id              INTEGER PRIMARY KEY AUTOINCREMENT,
      semester_id     INTEGER NOT NULL REFERENCES semesters(id) ON DELETE RESTRICT,
      subject_id      INTEGER NOT NULL REFERENCES subjects(id) ON DELETE RESTRICT,
      component_type  TEXT    CHECK(component_type IS NULL OR component_type IN ('Lecture','Practical','Tutorial')),
      category        TEXT    NOT NULL CHECK(category IN ('official_duty','medical','other')),
      start_date      TEXT    NOT NULL,
      end_date        TEXT    NOT NULL,
      requested_units INTEGER NOT NULL CHECK(requested_units > 0),
      approved_units  INTEGER NOT NULL DEFAULT 0 CHECK(approved_units >= 0),
      approval_status TEXT    NOT NULL DEFAULT 'pending' CHECK(approval_status IN ('pending','approved','rejected')),
      reason          TEXT,
      decision_note   TEXT,
      decided_at      TEXT,
      created_at      TEXT    NOT NULL,
      updated_at      TEXT    NOT NULL,
      CHECK(end_date >= start_date)
    );

    CREATE TABLE IF NOT EXISTS attendance_adjustment_audit (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      adjustment_id INTEGER REFERENCES attendance_adjustments(id) ON DELETE SET NULL,
      semester_id   INTEGER NOT NULL REFERENCES semesters(id) ON DELETE RESTRICT,
      subject_id    INTEGER NOT NULL REFERENCES subjects(id) ON DELETE RESTRICT,
      action        TEXT    NOT NULL CHECK(action IN ('created','edited','approved','rejected','revoked','deleted')),
      previous_json TEXT,
      next_json     TEXT,
      created_at    TEXT    NOT NULL
    );

    CREATE TABLE IF NOT EXISTS schema_migrations (
      version    INTEGER PRIMARY KEY,
      name       TEXT NOT NULL,
      applied_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS notes (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      public_id   TEXT    NOT NULL UNIQUE,
      title       TEXT    NOT NULL DEFAULT '',
      content     TEXT    NOT NULL DEFAULT '',
      semester_id INTEGER REFERENCES semesters(id) ON DELETE SET NULL,
      subject_id  INTEGER REFERENCES subjects(id)  ON DELETE SET NULL,
      chapter_id  INTEGER REFERENCES chapters(id)  ON DELETE SET NULL,
      archived_at TEXT,
      created_at  TEXT    NOT NULL,
      updated_at  TEXT    NOT NULL
    );

    CREATE VIRTUAL TABLE IF NOT EXISTS notes_fts USING fts5(
      title,
      content,
      content='notes',
      content_rowid='id',
      tokenize='unicode61 remove_diacritics 2'
    );

    CREATE TRIGGER IF NOT EXISTS trg_notes_ai AFTER INSERT ON notes BEGIN
      INSERT INTO notes_fts(rowid, title, content) VALUES (new.id, new.title, new.content);
    END;

    CREATE TRIGGER IF NOT EXISTS trg_notes_ad AFTER DELETE ON notes BEGIN
      INSERT INTO notes_fts(notes_fts, rowid, title, content) VALUES ('delete', old.id, old.title, old.content);
    END;

    CREATE TRIGGER IF NOT EXISTS trg_notes_au AFTER UPDATE OF title, content ON notes BEGIN
      INSERT INTO notes_fts(notes_fts, rowid, title, content) VALUES ('delete', old.id, old.title, old.content);
      INSERT INTO notes_fts(rowid, title, content) VALUES (new.id, new.title, new.content);
    END;

    CREATE INDEX IF NOT EXISTS idx_subjects_semester     ON subjects(semester_id);
    CREATE INDEX IF NOT EXISTS idx_semesters_active      ON semesters(is_active);
    CREATE INDEX IF NOT EXISTS idx_holidays_dates        ON holidays(start_date, end_date);
    CREATE INDEX IF NOT EXISTS idx_holidays_sem_date     ON holidays(semester_id, start_date, end_date);
    CREATE INDEX IF NOT EXISTS idx_chapters_subject      ON chapters(subject_id);
    CREATE INDEX IF NOT EXISTS idx_attendance_date       ON attendance(date);
    CREATE INDEX IF NOT EXISTS idx_attendance_slot       ON attendance(slot_id);
    CREATE INDEX IF NOT EXISTS idx_attendance_occurrence ON attendance(occurrence_id);
    CREATE INDEX IF NOT EXISTS idx_attendance_sub_date   ON attendance(subject_id, date);
    CREATE INDEX IF NOT EXISTS idx_attendance_sem_date   ON attendance(semester_id, date);
    CREATE INDEX IF NOT EXISTS idx_slots_day             ON timetable_slots(day);
    CREATE INDEX IF NOT EXISTS idx_slots_subject         ON timetable_slots(subject_id);
    CREATE INDEX IF NOT EXISTS idx_slots_group           ON timetable_slots(schedule_group_id, version);
    CREATE INDEX IF NOT EXISTS idx_occurrences_sem_date  ON class_occurrences(semester_id, date);
    CREATE INDEX IF NOT EXISTS idx_occurrences_sub_date  ON class_occurrences(subject_id, date);
    CREATE INDEX IF NOT EXISTS idx_assessments_semester  ON assessments(semester_id);
    CREATE INDEX IF NOT EXISTS idx_assessments_subject   ON assessments(subject_id);
    CREATE INDEX IF NOT EXISTS idx_events_sem_date       ON academic_events(semester_id, date);
    CREATE INDEX IF NOT EXISTS idx_events_subject        ON academic_events(subject_id);
    CREATE INDEX IF NOT EXISTS idx_tasks_sem_status      ON tasks(semester_id, status);
    CREATE INDEX IF NOT EXISTS idx_tasks_due             ON tasks(due_date);
    CREATE INDEX IF NOT EXISTS idx_tasks_subject         ON tasks(subject_id);
    CREATE INDEX IF NOT EXISTS idx_adjustments_sem_status ON attendance_adjustments(semester_id, approval_status);
    CREATE INDEX IF NOT EXISTS idx_adjustments_sub_dates  ON attendance_adjustments(subject_id, start_date, end_date);
    CREATE INDEX IF NOT EXISTS idx_adjustment_audit_sem   ON attendance_adjustment_audit(semester_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_adjustment_audit_adj   ON attendance_adjustment_audit(adjustment_id);
    CREATE INDEX IF NOT EXISTS idx_notes_semester_updated ON notes(semester_id, archived_at, updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_notes_subject_updated  ON notes(subject_id, archived_at, updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_notes_chapter_updated  ON notes(chapter_id, archived_at, updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_notes_archived_updated ON notes(archived_at, updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_notes_title            ON notes(title COLLATE NOCASE);
  `)

  seedDefaultGradingProfiles(db, nowIso)

  const insertMigration = db.prepare(
    `INSERT OR REPLACE INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)`
  )
  insertMigration.run(1, 'baseline_schema_and_indexes', nowIso)
  insertMigration.run(2, 'archival_and_timetable_versioning', nowIso)
  insertMigration.run(3, 'requirements_and_class_occurrences', nowIso)
  insertMigration.run(4, 'university_agnostic_grading_and_assessments', nowIso)
  insertMigration.run(5, 'tracking_controls_and_grade_locking', nowIso)
  insertMigration.run(6, 'academic_events_and_tasks', nowIso)
  insertMigration.run(7, 'condonation_adjustments_and_audit', nowIso)
  insertMigration.run(8, 'notes_foundation', nowIso)

  db.pragma('user_version = 8')
}

function applyMigrationV1(db: Database.Database, nowIso: string): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS academic_events (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      semester_id  INTEGER NOT NULL REFERENCES semesters(id) ON DELETE RESTRICT,
      subject_id   INTEGER REFERENCES subjects(id) ON DELETE RESTRICT,
      title        TEXT    NOT NULL,
      event_type   TEXT    NOT NULL CHECK(event_type IN ('exam','deadline','personal')),
      date         TEXT    NOT NULL,
      start_time   TEXT,
      end_time     TEXT,
      location     TEXT,
      notes        TEXT,
      is_completed INTEGER NOT NULL DEFAULT 0 CHECK(is_completed IN (0,1)),
      created_at   TEXT    NOT NULL,
      CHECK(end_time IS NULL OR start_time IS NULL OR end_time > start_time)
    );

    CREATE TABLE IF NOT EXISTS tasks (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      semester_id  INTEGER NOT NULL REFERENCES semesters(id) ON DELETE RESTRICT,
      subject_id   INTEGER REFERENCES subjects(id) ON DELETE RESTRICT,
      event_id     INTEGER REFERENCES academic_events(id) ON DELETE SET NULL,
      title        TEXT    NOT NULL,
      due_date     TEXT,
      priority     TEXT    NOT NULL DEFAULT 'medium' CHECK(priority IN ('low','medium','high')),
      status       TEXT    NOT NULL DEFAULT 'todo' CHECK(status IN ('todo','done')),
      notes        TEXT,
      completed_at TEXT,
      created_at   TEXT    NOT NULL
    );

    CREATE TABLE IF NOT EXISTS schema_migrations (
      version    INTEGER PRIMARY KEY,
      name       TEXT NOT NULL,
      applied_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_subjects_semester ON subjects(semester_id);
    CREATE INDEX IF NOT EXISTS idx_slots_subject     ON timetable_slots(subject_id);
    CREATE INDEX IF NOT EXISTS idx_semesters_active  ON semesters(is_active);
    CREATE INDEX IF NOT EXISTS idx_holidays_sem_date ON holidays(semester_id, start_date, end_date);
    CREATE INDEX IF NOT EXISTS idx_attendance_date   ON attendance(date);
    CREATE INDEX IF NOT EXISTS idx_attendance_slot   ON attendance(slot_id);
    CREATE INDEX IF NOT EXISTS idx_slots_day         ON timetable_slots(day);
    CREATE INDEX IF NOT EXISTS idx_holidays_dates    ON holidays(start_date, end_date);
    CREATE INDEX IF NOT EXISTS idx_chapters_subject  ON chapters(subject_id);
  `)

  db.prepare(
    `INSERT OR REPLACE INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)`
  ).run(1, 'baseline_schema_and_indexes', nowIso)

  db.pragma('user_version = 1')
}

function applyMigrationV2(db: Database.Database, nowIso: string): void {
  // 1. Alter subjects
  const subjectCols = getTableColumns(db, 'subjects')
  if (!subjectCols.has('is_archived')) {
    db.exec(`ALTER TABLE subjects ADD COLUMN is_archived INTEGER NOT NULL DEFAULT 0`)
  }
  if (!subjectCols.has('archived_at')) {
    db.exec(`ALTER TABLE subjects ADD COLUMN archived_at TEXT`)
  }
  if (!subjectCols.has('last_active_date')) {
    db.exec(`ALTER TABLE subjects ADD COLUMN last_active_date TEXT`)
  }

  // 2. Alter semesters
  const semesterCols = getTableColumns(db, 'semesters')
  if (!semesterCols.has('is_archived')) {
    db.exec(`ALTER TABLE semesters ADD COLUMN is_archived INTEGER NOT NULL DEFAULT 0`)
  }
  if (!semesterCols.has('archived_at')) {
    db.exec(`ALTER TABLE semesters ADD COLUMN archived_at TEXT`)
  }

  // 3. Rebuild timetable_slots with ON DELETE RESTRICT on subjects(id) and versioning columns
  db.exec(`
    CREATE TABLE timetable_slots_new (
      id                INTEGER PRIMARY KEY AUTOINCREMENT,
      subject_id        INTEGER NOT NULL REFERENCES subjects(id) ON DELETE RESTRICT,
      type              TEXT    NOT NULL CHECK(type IN ('Lecture','Practical','Tutorial')),
      day               TEXT    NOT NULL CHECK(day IN ('Mon','Tue','Wed','Thu','Fri','Sat','Sun')),
      start_time        TEXT    NOT NULL,
      end_time          TEXT    NOT NULL,
      schedule_group_id TEXT    NOT NULL,
      version           INTEGER NOT NULL DEFAULT 1,
      effective_from    TEXT,
      effective_to      TEXT,
      is_archived       INTEGER NOT NULL DEFAULT 0
    );

    INSERT INTO timetable_slots_new (
      id, subject_id, type, day, start_time, end_time,
      schedule_group_id, version, effective_from, effective_to, is_archived
    )
    SELECT
      id, subject_id, type, day, start_time, end_time,
      'slot-' || id, 1, NULL, NULL, 0
    FROM timetable_slots;

    DROP TABLE timetable_slots;
    ALTER TABLE timetable_slots_new RENAME TO timetable_slots;
  `)

  // 4. Rebuild attendance with ON DELETE SET NULL on slot_id, ON DELETE RESTRICT on semester_id/subject_id, and snapshot columns
  db.exec(`
    CREATE TABLE attendance_new (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      slot_id     INTEGER REFERENCES timetable_slots(id) ON DELETE SET NULL,
      semester_id INTEGER NOT NULL REFERENCES semesters(id) ON DELETE RESTRICT,
      subject_id  INTEGER NOT NULL REFERENCES subjects(id) ON DELETE RESTRICT,
      slot_type   TEXT    NOT NULL CHECK(slot_type IN ('Lecture','Practical','Tutorial')),
      slot_day    TEXT    NOT NULL CHECK(slot_day IN ('Mon','Tue','Wed','Thu','Fri','Sat','Sun')),
      start_time  TEXT    NOT NULL,
      end_time    TEXT    NOT NULL,
      date        TEXT    NOT NULL,
      status      TEXT    NOT NULL CHECK(status IN ('present','absent','cancelled','holiday')),
      auto_marked INTEGER NOT NULL DEFAULT 0,
      UNIQUE(slot_id, date)
    );

    INSERT INTO attendance_new (
      id, slot_id, semester_id, subject_id,
      slot_type, slot_day, start_time, end_time,
      date, status, auto_marked
    )
    SELECT
      a.id, a.slot_id, s.semester_id, ts.subject_id,
      ts.type, ts.day, ts.start_time, ts.end_time,
      a.date, a.status, a.auto_marked
    FROM attendance a
    JOIN timetable_slots ts ON ts.id = a.slot_id
    JOIN subjects s ON s.id = ts.subject_id;

    DROP TABLE attendance;
    ALTER TABLE attendance_new RENAME TO attendance;
  `)

  // 5. Recreate all indexes on rebuilt tables
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_attendance_date     ON attendance(date);
    CREATE INDEX IF NOT EXISTS idx_attendance_slot     ON attendance(slot_id);
    CREATE INDEX IF NOT EXISTS idx_attendance_sub_date ON attendance(subject_id, date);
    CREATE INDEX IF NOT EXISTS idx_attendance_sem_date ON attendance(semester_id, date);
    CREATE INDEX IF NOT EXISTS idx_slots_day           ON timetable_slots(day);
    CREATE INDEX IF NOT EXISTS idx_slots_subject       ON timetable_slots(subject_id);
    CREATE INDEX IF NOT EXISTS idx_slots_group         ON timetable_slots(schedule_group_id, version);
  `)

  // 6. Verify foreign key integrity before committing
  const fkIssues = db.pragma('foreign_key_check') as unknown[]
  if (fkIssues.length > 0) {
    throw new Error(`Foreign key check failed during migration v2: ${JSON.stringify(fkIssues)}`)
  }

  // 7. Record migration and bump user_version
  db.prepare(
    `INSERT OR REPLACE INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)`
  ).run(2, 'archival_and_timetable_versioning', nowIso)

  db.pragma('user_version = 2')
}

function applyMigrationV3(db: Database.Database, nowIso: string): void {
  // 1. Add nullable requirement override columns to subjects (0-100 inclusive)
  const subjectCols = getTableColumns(db, 'subjects')
  if (!subjectCols.has('requirement_override')) {
    db.exec(
      `ALTER TABLE subjects ADD COLUMN requirement_override REAL CHECK(requirement_override IS NULL OR (requirement_override >= 0 AND requirement_override <= 100))`
    )
  }
  if (!subjectCols.has('lecture_requirement')) {
    db.exec(
      `ALTER TABLE subjects ADD COLUMN lecture_requirement REAL CHECK(lecture_requirement IS NULL OR (lecture_requirement >= 0 AND lecture_requirement <= 100))`
    )
  }
  if (!subjectCols.has('practical_requirement')) {
    db.exec(
      `ALTER TABLE subjects ADD COLUMN practical_requirement REAL CHECK(practical_requirement IS NULL OR (practical_requirement >= 0 AND practical_requirement <= 100))`
    )
  }
  if (!subjectCols.has('tutorial_requirement')) {
    db.exec(
      `ALTER TABLE subjects ADD COLUMN tutorial_requirement REAL CHECK(tutorial_requirement IS NULL OR (tutorial_requirement >= 0 AND tutorial_requirement <= 100))`
    )
  }

  // 2. Create class_occurrences table for dated extra & rescheduled classes
  db.exec(`
    CREATE TABLE IF NOT EXISTS class_occurrences (
      id               INTEGER PRIMARY KEY AUTOINCREMENT,
      semester_id      INTEGER NOT NULL REFERENCES semesters(id) ON DELETE RESTRICT,
      subject_id       INTEGER NOT NULL REFERENCES subjects(id) ON DELETE RESTRICT,
      slot_type        TEXT    NOT NULL CHECK(slot_type IN ('Lecture','Practical','Tutorial')),
      date             TEXT    NOT NULL,
      start_time       TEXT    NOT NULL,
      end_time         TEXT    NOT NULL,
      kind             TEXT    NOT NULL CHECK(kind IN ('extra','rescheduled')),
      replaces_slot_id INTEGER REFERENCES timetable_slots(id) ON DELETE SET NULL,
      replaces_date    TEXT,
      notes            TEXT,
      CHECK(end_time > start_time)
    );

    CREATE INDEX IF NOT EXISTS idx_occurrences_sem_date ON class_occurrences(semester_id, date);
    CREATE INDEX IF NOT EXISTS idx_occurrences_sub_date ON class_occurrences(subject_id, date);
  `)

  // 3. Rebuild attendance table to add occurrence_id with snapshot preservation
  db.exec(`
    CREATE TABLE attendance_new (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      slot_id       INTEGER REFERENCES timetable_slots(id) ON DELETE SET NULL,
      occurrence_id INTEGER REFERENCES class_occurrences(id) ON DELETE SET NULL,
      semester_id   INTEGER NOT NULL REFERENCES semesters(id) ON DELETE RESTRICT,
      subject_id    INTEGER NOT NULL REFERENCES subjects(id) ON DELETE RESTRICT,
      slot_type     TEXT    NOT NULL CHECK(slot_type IN ('Lecture','Practical','Tutorial')),
      slot_day      TEXT    NOT NULL CHECK(slot_day IN ('Mon','Tue','Wed','Thu','Fri','Sat','Sun')),
      start_time    TEXT    NOT NULL,
      end_time      TEXT    NOT NULL,
      date          TEXT    NOT NULL,
      status        TEXT    NOT NULL CHECK(status IN ('present','absent','cancelled','holiday')),
      auto_marked   INTEGER NOT NULL DEFAULT 0,
      UNIQUE(slot_id, date),
      UNIQUE(occurrence_id, date),
      CHECK(slot_id IS NULL OR occurrence_id IS NULL)
    );

    INSERT INTO attendance_new (
      id, slot_id, occurrence_id, semester_id, subject_id,
      slot_type, slot_day, start_time, end_time,
      date, status, auto_marked
    )
    SELECT
      id, slot_id, NULL, semester_id, subject_id,
      slot_type, slot_day, start_time, end_time,
      date, status, auto_marked
    FROM attendance;

    DROP TABLE attendance;
    ALTER TABLE attendance_new RENAME TO attendance;

    CREATE INDEX IF NOT EXISTS idx_attendance_date       ON attendance(date);
    CREATE INDEX IF NOT EXISTS idx_attendance_slot       ON attendance(slot_id);
    CREATE INDEX IF NOT EXISTS idx_attendance_occurrence ON attendance(occurrence_id);
    CREATE INDEX IF NOT EXISTS idx_attendance_sub_date   ON attendance(subject_id, date);
    CREATE INDEX IF NOT EXISTS idx_attendance_sem_date   ON attendance(semester_id, date);
  `)

  // 4. Verify foreign key integrity before committing
  const fkIssues = db.pragma('foreign_key_check') as unknown[]
  if (fkIssues.length > 0) {
    throw new Error(`Foreign key check failed during migration v3: ${JSON.stringify(fkIssues)}`)
  }

  // 5. Record migration and bump user_version
  db.prepare(
    `INSERT OR REPLACE INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)`
  ).run(3, 'requirements_and_class_occurrences', nowIso)

  db.pragma('user_version = 3')
}

function applyMigrationV4(db: Database.Database, nowIso: string): void {
  // 1. Create grading_profiles table and seed university-agnostic presets
  db.exec(`
    CREATE TABLE IF NOT EXISTS grading_profiles (
      id                  INTEGER PRIMARY KEY AUTOINCREMENT,
      name                TEXT    NOT NULL,
      institution_name    TEXT,
      scale_type          TEXT    NOT NULL CHECK(scale_type IN ('gpa_4','gpa_5','gpa_10','percentage','custom')),
      max_points          REAL    CHECK(max_points IS NULL OR max_points > 0),
      passing_percentage  REAL    NOT NULL DEFAULT 40 CHECK(passing_percentage >= 0 AND passing_percentage <= 100),
      passing_grade_label TEXT,
      bands_json          TEXT    NOT NULL,
      is_default          INTEGER NOT NULL DEFAULT 0 CHECK(is_default IN (0,1)),
      created_at          TEXT    NOT NULL,
      updated_at          TEXT    NOT NULL
    );
  `)
  seedDefaultGradingProfiles(db, nowIso)

  // 2. Extend semesters with grading profile reference & frozen snapshot (NULL on pre-v4 semesters)
  const semesterCols = getTableColumns(db, 'semesters')
  if (!semesterCols.has('grading_profile_id')) {
    db.exec(
      `ALTER TABLE semesters ADD COLUMN grading_profile_id INTEGER REFERENCES grading_profiles(id) ON DELETE SET NULL`
    )
  }
  if (!semesterCols.has('grading_snapshot_json')) {
    db.exec(`ALTER TABLE semesters ADD COLUMN grading_snapshot_json TEXT`)
  }

  // 3. Extend subjects with credits, grading mode, CGPA exclusion, and direct grade entry fields
  const subjectCols = getTableColumns(db, 'subjects')
  if (!subjectCols.has('credits')) {
    db.exec(`ALTER TABLE subjects ADD COLUMN credits REAL NOT NULL DEFAULT 0 CHECK(credits >= 0)`)
  }
  if (!subjectCols.has('grading_mode')) {
    db.exec(
      `ALTER TABLE subjects ADD COLUMN grading_mode TEXT NOT NULL DEFAULT 'graded' CHECK(grading_mode IN ('graded','pass_fail','audit'))`
    )
  }
  if (!subjectCols.has('exclude_from_cgpa')) {
    db.exec(
      `ALTER TABLE subjects ADD COLUMN exclude_from_cgpa INTEGER NOT NULL DEFAULT 0 CHECK(exclude_from_cgpa IN (0,1))`
    )
  }
  if (!subjectCols.has('grade_entry_mode')) {
    db.exec(
      `ALTER TABLE subjects ADD COLUMN grade_entry_mode TEXT NOT NULL DEFAULT 'auto' CHECK(grade_entry_mode IN ('auto','manual'))`
    )
  }
  if (!subjectCols.has('manual_grade_label')) {
    db.exec(`ALTER TABLE subjects ADD COLUMN manual_grade_label TEXT`)
  }
  if (!subjectCols.has('manual_grade_points')) {
    db.exec(`ALTER TABLE subjects ADD COLUMN manual_grade_points REAL`)
  }
  if (!subjectCols.has('manual_percentage')) {
    db.exec(
      `ALTER TABLE subjects ADD COLUMN manual_percentage REAL CHECK(manual_percentage IS NULL OR (manual_percentage >= 0 AND manual_percentage <= 100))`
    )
  }
  if (!subjectCols.has('manual_pass_status')) {
    db.exec(
      `ALTER TABLE subjects ADD COLUMN manual_pass_status TEXT CHECK(manual_pass_status IS NULL OR manual_pass_status IN ('pass','fail'))`
    )
  }

  // 4. Create assessments table
  db.exec(`
    CREATE TABLE IF NOT EXISTS assessments (
      id             INTEGER PRIMARY KEY AUTOINCREMENT,
      semester_id    INTEGER NOT NULL REFERENCES semesters(id) ON DELETE RESTRICT,
      subject_id     INTEGER NOT NULL REFERENCES subjects(id) ON DELETE RESTRICT,
      name           TEXT    NOT NULL,
      weight         REAL    NOT NULL CHECK(weight >= 0 AND weight <= 100),
      max_marks      REAL    NOT NULL CHECK(max_marks > 0),
      obtained_marks REAL    CHECK(obtained_marks IS NULL OR (obtained_marks >= 0 AND obtained_marks <= max_marks)),
      sort_order     INTEGER NOT NULL DEFAULT 0
    );

    CREATE INDEX IF NOT EXISTS idx_assessments_semester ON assessments(semester_id);
    CREATE INDEX IF NOT EXISTS idx_assessments_subject  ON assessments(subject_id);
  `)

  // 5. Verify foreign key integrity before committing
  const fkIssues = db.pragma('foreign_key_check') as unknown[]
  if (fkIssues.length > 0) {
    throw new Error(`Foreign key check failed during migration v4: ${JSON.stringify(fkIssues)}`)
  }

  // 6. Record migration and bump user_version
  db.prepare(
    `INSERT OR REPLACE INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)`
  ).run(4, 'university_agnostic_grading_and_assessments', nowIso)

  db.pragma('user_version = 4')
}

function applyMigrationV5(db: Database.Database, nowIso: string): void {
  const semesterCols = getTableColumns(db, 'semesters')
  if (!semesterCols.has('tracking_start_date')) {
    db.exec(`ALTER TABLE semesters ADD COLUMN tracking_start_date TEXT`)
  }
  if (!semesterCols.has('auto_backfill_pending')) {
    db.exec(
      `ALTER TABLE semesters ADD COLUMN auto_backfill_pending INTEGER NOT NULL DEFAULT 0 CHECK(auto_backfill_pending IN (0,1))`
    )
  }
  if (!semesterCols.has('is_grades_locked')) {
    db.exec(
      `ALTER TABLE semesters ADD COLUMN is_grades_locked INTEGER NOT NULL DEFAULT 0 CHECK(is_grades_locked IN (0,1))`
    )
  }
  if (!semesterCols.has('recorded_result_json')) {
    db.exec(`ALTER TABLE semesters ADD COLUMN recorded_result_json TEXT`)
  }

  db.prepare(
    `INSERT OR REPLACE INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)`
  ).run(5, 'tracking_controls_and_grade_locking', nowIso)

  db.pragma('user_version = 5')
}

function applyMigrationV6(db: Database.Database, nowIso: string): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS academic_events (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      semester_id  INTEGER NOT NULL REFERENCES semesters(id) ON DELETE RESTRICT,
      subject_id   INTEGER REFERENCES subjects(id) ON DELETE RESTRICT,
      title        TEXT    NOT NULL,
      event_type   TEXT    NOT NULL CHECK(event_type IN ('exam','deadline','personal')),
      date         TEXT    NOT NULL,
      start_time   TEXT,
      end_time     TEXT,
      location     TEXT,
      notes        TEXT,
      is_completed INTEGER NOT NULL DEFAULT 0 CHECK(is_completed IN (0,1)),
      created_at   TEXT    NOT NULL,
      CHECK(end_time IS NULL OR start_time IS NULL OR end_time > start_time)
    );

    CREATE TABLE IF NOT EXISTS tasks (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      semester_id  INTEGER NOT NULL REFERENCES semesters(id) ON DELETE RESTRICT,
      subject_id   INTEGER REFERENCES subjects(id) ON DELETE RESTRICT,
      event_id     INTEGER REFERENCES academic_events(id) ON DELETE SET NULL,
      title        TEXT    NOT NULL,
      due_date     TEXT,
      priority     TEXT    NOT NULL DEFAULT 'medium' CHECK(priority IN ('low','medium','high')),
      status       TEXT    NOT NULL DEFAULT 'todo' CHECK(status IN ('todo','done')),
      notes        TEXT,
      completed_at TEXT,
      created_at   TEXT    NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_events_sem_date  ON academic_events(semester_id, date);
    CREATE INDEX IF NOT EXISTS idx_events_subject   ON academic_events(subject_id);
    CREATE INDEX IF NOT EXISTS idx_tasks_sem_status ON tasks(semester_id, status);
    CREATE INDEX IF NOT EXISTS idx_tasks_due        ON tasks(due_date);
    CREATE INDEX IF NOT EXISTS idx_tasks_subject    ON tasks(subject_id);
  `)

  const fkIssues = db.pragma('foreign_key_check') as unknown[]
  if (fkIssues.length > 0) {
    throw new Error(`Foreign key check failed during migration v6: ${JSON.stringify(fkIssues)}`)
  }

  db.prepare(
    `INSERT OR REPLACE INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)`
  ).run(6, 'academic_events_and_tasks', nowIso)

  db.pragma('user_version = 6')
}

function applyMigrationV7(db: Database.Database, nowIso: string): void {
  const semesterCols = getTableColumns(db, 'semesters')
  if (!semesterCols.has('condonation_credit_mode')) {
    db.exec(
      `ALTER TABLE semesters ADD COLUMN condonation_credit_mode TEXT NOT NULL DEFAULT 'count_as_present' CHECK(condonation_credit_mode IN ('count_as_present','exclude_from_total'))`
    )
  }
  if (!semesterCols.has('condonation_scope_policy')) {
    db.exec(
      `ALTER TABLE semesters ADD COLUMN condonation_scope_policy TEXT NOT NULL DEFAULT 'allow_subject_wide' CHECK(condonation_scope_policy IN ('allow_subject_wide','component_only'))`
    )
  }

  db.exec(`
    CREATE TABLE IF NOT EXISTS attendance_adjustments (
      id              INTEGER PRIMARY KEY AUTOINCREMENT,
      semester_id     INTEGER NOT NULL REFERENCES semesters(id) ON DELETE RESTRICT,
      subject_id      INTEGER NOT NULL REFERENCES subjects(id) ON DELETE RESTRICT,
      component_type  TEXT    CHECK(component_type IS NULL OR component_type IN ('Lecture','Practical','Tutorial')),
      category        TEXT    NOT NULL CHECK(category IN ('official_duty','medical','other')),
      start_date      TEXT    NOT NULL,
      end_date        TEXT    NOT NULL,
      requested_units INTEGER NOT NULL CHECK(requested_units > 0),
      approved_units  INTEGER NOT NULL DEFAULT 0 CHECK(approved_units >= 0),
      approval_status TEXT    NOT NULL DEFAULT 'pending' CHECK(approval_status IN ('pending','approved','rejected')),
      reason          TEXT,
      decision_note   TEXT,
      decided_at      TEXT,
      created_at      TEXT    NOT NULL,
      updated_at      TEXT    NOT NULL,
      CHECK(end_date >= start_date)
    );

    CREATE TABLE IF NOT EXISTS attendance_adjustment_audit (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      adjustment_id INTEGER REFERENCES attendance_adjustments(id) ON DELETE SET NULL,
      semester_id   INTEGER NOT NULL REFERENCES semesters(id) ON DELETE RESTRICT,
      subject_id    INTEGER NOT NULL REFERENCES subjects(id) ON DELETE RESTRICT,
      action        TEXT    NOT NULL CHECK(action IN ('created','edited','approved','rejected','revoked','deleted')),
      previous_json TEXT,
      next_json     TEXT,
      created_at    TEXT    NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_adjustments_sem_status ON attendance_adjustments(semester_id, approval_status);
    CREATE INDEX IF NOT EXISTS idx_adjustments_sub_dates  ON attendance_adjustments(subject_id, start_date, end_date);
    CREATE INDEX IF NOT EXISTS idx_adjustment_audit_sem   ON attendance_adjustment_audit(semester_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_adjustment_audit_adj   ON attendance_adjustment_audit(adjustment_id);
  `)

  const fkIssues = db.pragma('foreign_key_check') as unknown[]
  if (fkIssues.length > 0) {
    throw new Error(`Foreign key check failed during migration v7: ${JSON.stringify(fkIssues)}`)
  }

  db.prepare(
    `INSERT OR REPLACE INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)`
  ).run(7, 'condonation_adjustments_and_audit', nowIso)

  db.pragma('user_version = 7')
}

function applyMigrationV8(db: Database.Database, nowIso: string): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS notes (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      public_id   TEXT    NOT NULL UNIQUE,
      title       TEXT    NOT NULL DEFAULT '',
      content     TEXT    NOT NULL DEFAULT '',
      semester_id INTEGER REFERENCES semesters(id) ON DELETE SET NULL,
      subject_id  INTEGER REFERENCES subjects(id)  ON DELETE SET NULL,
      chapter_id  INTEGER REFERENCES chapters(id)  ON DELETE SET NULL,
      archived_at TEXT,
      created_at  TEXT    NOT NULL,
      updated_at  TEXT    NOT NULL
    );

    CREATE VIRTUAL TABLE IF NOT EXISTS notes_fts USING fts5(
      title,
      content,
      content='notes',
      content_rowid='id',
      tokenize='unicode61 remove_diacritics 2'
    );

    CREATE TRIGGER IF NOT EXISTS trg_notes_ai AFTER INSERT ON notes BEGIN
      INSERT INTO notes_fts(rowid, title, content) VALUES (new.id, new.title, new.content);
    END;

    CREATE TRIGGER IF NOT EXISTS trg_notes_ad AFTER DELETE ON notes BEGIN
      INSERT INTO notes_fts(notes_fts, rowid, title, content) VALUES ('delete', old.id, old.title, old.content);
    END;

    CREATE TRIGGER IF NOT EXISTS trg_notes_au AFTER UPDATE OF title, content ON notes BEGIN
      INSERT INTO notes_fts(notes_fts, rowid, title, content) VALUES ('delete', old.id, old.title, old.content);
      INSERT INTO notes_fts(rowid, title, content) VALUES (new.id, new.title, new.content);
    END;

    CREATE INDEX IF NOT EXISTS idx_notes_semester_updated ON notes(semester_id, archived_at, updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_notes_subject_updated  ON notes(subject_id, archived_at, updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_notes_chapter_updated  ON notes(chapter_id, archived_at, updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_notes_archived_updated ON notes(archived_at, updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_notes_title            ON notes(title COLLATE NOCASE);

    INSERT INTO notes_fts(notes_fts) VALUES('rebuild');
  `)

  const fkIssues = db.pragma('foreign_key_check') as unknown[]
  if (fkIssues.length > 0) {
    throw new Error(`Foreign key check failed during migration v8: ${JSON.stringify(fkIssues)}`)
  }

  db.prepare(
    `INSERT OR REPLACE INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)`
  ).run(8, 'notes_foundation', nowIso)

  db.pragma('user_version = 8')
}

export function runMigrationsOnDb(
  db: Database.Database,
  targetVersion: number = CURRENT_SCHEMA_VERSION
): void {
  const currentVersion = getSchemaVersion(db)

  if (currentVersion > CURRENT_SCHEMA_VERSION) {
    throw new IncompatibleDatabaseVersionError(currentVersion, CURRENT_SCHEMA_VERSION)
  }

  const effectiveTarget = Math.min(CURRENT_SCHEMA_VERSION, Math.max(currentVersion, targetVersion))

  if (currentVersion >= effectiveTarget) {
    return
  }

  if (db.inTransaction) {
    throw new Error('Cannot run database migrations while a transaction is active')
  }

  // Must disable foreign keys OUTSIDE the transaction so SQLite allows table rebuilds
  db.pragma('foreign_keys = OFF')
  if (Number(db.pragma('foreign_keys', { simple: true })) !== 0) {
    throw new Error('Failed to disable foreign_keys before running migrations')
  }

  const nowIso = new Date().toISOString()

  try {
    db.exec('BEGIN IMMEDIATE')

    const hasSemesters = Boolean(
      db.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'semesters'`).get()
    )

    if (!hasSemesters) {
      createFreshV4Schema(db, nowIso)
    } else {
      let version = currentVersion
      if (version === 0 && effectiveTarget >= 1) {
        applyMigrationV1(db, nowIso)
        version = 1
      }
      if (version < 2 && effectiveTarget >= 2) {
        applyMigrationV2(db, nowIso)
        version = 2
      }
      if (version < 3 && effectiveTarget >= 3) {
        applyMigrationV3(db, nowIso)
        version = 3
      }
      if (version < 4 && effectiveTarget >= 4) {
        applyMigrationV4(db, nowIso)
        version = 4
      }
      if (version < 5 && effectiveTarget >= 5) {
        applyMigrationV5(db, nowIso)
        version = 5
      }
      if (version < 6 && effectiveTarget >= 6) {
        applyMigrationV6(db, nowIso)
        version = 6
      }
      if (version < 7 && effectiveTarget >= 7) {
        applyMigrationV7(db, nowIso)
        version = 7
      }
      if (version < 8 && effectiveTarget >= 8) {
        applyMigrationV8(db, nowIso)
      }
    }

    db.exec('COMMIT')
  } catch (err) {
    if (db.inTransaction) {
      db.exec('ROLLBACK')
    }
    throw err
  } finally {
    db.pragma('foreign_keys = ON')
  }

  const quickRows = db.pragma('quick_check') as Array<Record<string, unknown>>
  const quickMessages = quickRows.map((row) => String(Object.values(row)[0]))
  if (quickMessages.length !== 1 || quickMessages[0] !== 'ok') {
    throw new Error(`Database quick_check failed after migrations: ${quickMessages.join('; ')}`)
  }
}

export function runMigrations(dbInstance: Database.Database = getDb()): void {
  runMigrationsOnDb(dbInstance)
}
