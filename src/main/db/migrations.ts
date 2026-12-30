import { getDb } from './database'

/**
 * Creates all tables if they don't exist.
 * Uses IF NOT EXISTS so this is safe to call on every launch.
 */
export function runMigrations(): void {
  const db = getDb()

  db.exec(`
    -- Key-value store for app settings
    CREATE TABLE IF NOT EXISTS app_meta (
      key   TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    -- Semesters (supports multiple for history)
    CREATE TABLE IF NOT EXISTS semesters (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      name         TEXT    NOT NULL,
      start_date   TEXT    NOT NULL,  -- YYYY-MM-DD
      end_date     TEXT    NOT NULL,  -- YYYY-MM-DD
      working_days TEXT    NOT NULL,  -- JSON array of DayOfWeek
      requirement  REAL    NOT NULL DEFAULT 75,
      is_active    INTEGER NOT NULL DEFAULT 1
    );

    -- Subjects within a semester
    CREATE TABLE IF NOT EXISTS subjects (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      semester_id   INTEGER NOT NULL REFERENCES semesters(id) ON DELETE CASCADE,
      name          TEXT    NOT NULL,
      has_lecture   INTEGER NOT NULL DEFAULT 1,
      has_practical INTEGER NOT NULL DEFAULT 0,
      has_tutorial  INTEGER NOT NULL DEFAULT 0
    );

    -- Weekly timetable slots
    CREATE TABLE IF NOT EXISTS timetable_slots (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
      type       TEXT    NOT NULL CHECK(type IN ('Lecture','Practical','Tutorial')),
      day        TEXT    NOT NULL CHECK(day IN ('Mon','Tue','Wed','Thu','Fri','Sat','Sun')),
      start_time TEXT    NOT NULL,  -- HH:MM (24h)
      end_time   TEXT    NOT NULL   -- HH:MM (24h)
    );

    -- One record per lecture per date
    CREATE TABLE IF NOT EXISTS attendance (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      slot_id     INTEGER NOT NULL REFERENCES timetable_slots(id) ON DELETE CASCADE,
      date        TEXT    NOT NULL,  -- YYYY-MM-DD
      status      TEXT    NOT NULL CHECK(status IN ('present','absent','cancelled','holiday')),
      auto_marked INTEGER NOT NULL DEFAULT 0,
      UNIQUE(slot_id, date)
    );

    -- Holiday ranges
    CREATE TABLE IF NOT EXISTS holidays (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      semester_id INTEGER NOT NULL REFERENCES semesters(id) ON DELETE CASCADE,
      start_date  TEXT    NOT NULL,  -- YYYY-MM-DD
      end_date    TEXT    NOT NULL,  -- YYYY-MM-DD
      name        TEXT    NOT NULL,
      type        TEXT    NOT NULL CHECK(type IN ('full_day','range','vacation'))
    );

    -- Chapters within a subject with optional comfort rating (1..5 or NULL = unrated)
    CREATE TABLE IF NOT EXISTS chapters (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
      name       TEXT    NOT NULL,
      rating     INTEGER CHECK(rating IS NULL OR (rating >= 1 AND rating <= 5)),
      sort_order INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT
    );

    -- Indexes for fast attendance lookups
    CREATE INDEX IF NOT EXISTS idx_attendance_date   ON attendance(date);
    CREATE INDEX IF NOT EXISTS idx_attendance_slot   ON attendance(slot_id);
    CREATE INDEX IF NOT EXISTS idx_slots_day         ON timetable_slots(day);
    CREATE INDEX IF NOT EXISTS idx_holidays_dates    ON holidays(start_date, end_date);
    CREATE INDEX IF NOT EXISTS idx_chapters_subject  ON chapters(subject_id);
  `)
}
