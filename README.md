# Academic Operating System (`attendance-calc` / Attendance Tracker)

A local-first, offline-capable desktop Academic Operating System built with **Electron 31**, **React 18**, **TypeScript**, **Vite 5**, **Tailwind CSS**, and **SQLite (`better-sqlite3`)**.

No mandatory accounts, cloud subscriptions, or paid AI APIs are required. Historical academic data is preserved in a local SQLite database with schema migrations, pre-migration snapshots, rolling backups, and crash recovery.

---

## Core Features

| Area | Capabilities |
|---|---|
| **Dashboard** | Unified daily operating view: Today's schedule (with future-class guard & elapsed batch marking), component-aware Attendance Intelligence / skip-impact verdicts (`Safe to skip`, `Better attend`, `Must attend`), upcoming exams/deadlines (14-day + overdue), open tasks, 1–3/5 chapter focus list, and subject health cards |
| **Academics** | **Subjects** (credits, Lecture/Practical/Tutorial components, 0–100% subject/component overrides, archival & explicit purge), **Timetable** (copy-on-write versioning `next_day` / `today`, duplicate/copy day, dated extra/rescheduled class occurrences), **Grades**, and **Condonation Adjustments** |
| **Grading (SGPA & CGPA)** | University-agnostic profiles supporting **4.0, 5.0, 10.0, percentage, and custom** scales; frozen per-semester grading snapshots; weighted assessments + manual grade entry; pass/fail & audit modes; scale-isolated CGPA; and explicit semester grade finalization/locking |
| **Condonation Adjustments** | Official Duty, Medical, and Other adjustments with explicit **Pending / Approved / Rejected** workflow, deterministic overlap allocation (zero double-crediting), `approvedUnits = appliedUnits + unusedUnits` accounting, configurable calculation (`count_as_present` vs `exclude_from_total`) and scope (`allow_subject_wide` vs `component_only`) policies, and an audit trail — without ever mutating actual attendance rows |
| **Calendar** | **Month** grid (partial-attendance daily colors, holiday markers `H`, Today & Event/Task indicators) and **Agenda / Log** (upcoming deadlines/tasks + searchable, paginated, editable Attendance Log) |
| **Tasks & Revision** | Track tasks (due date, priority, linked subject/event) and upcoming exams & deadlines |
| **Auto-Attendance** | Per-semester `last_opened_<id>` catch-up, mid-semester deferred start (`from_today` or paused `from_start` backfill), holiday awareness with impact warnings, and automatic recovery for closed-window classes & extra occurrences |
| **Data Safety** | Versioned SQLite migrations (Schema v7), pre-migration snapshots, **5 rolling online WAL backups** (`backup_1.db`–`backup_5.db`), atomic restore with startup crash recovery (`recoverPendingRestore`), full-semester JSON export, and semester structure template import |

---

## Navigation

Top-level sidebar entries:
1. **Dashboard** (`/`)
2. **Academics** (`/academics`, `/academics/timetable`, `/academics/grades`, `/academics/adjustments`)
3. **Calendar** (`/calendar`, `/calendar?view=agenda`)
4. **Tasks & Revision** (`/tasks`)
5. **Settings** (`/settings`)

Legacy routes `/today`, `/bunk`, and `/history` redirect cleanly to Dashboard (`/`) and Calendar Agenda/Log (`/calendar?view=agenda`).

---

## Development Setup

### Verified Platform Status
- **Primary / verified platform:** **Windows 11 (x64)** — development, full automated test suite, and NSIS packaging (`electron-builder --win`) are verified here.
- **macOS & Linux:** Standard Electron, Vite, and Node path-resolution safeguards (including macOS menu preservation and cross-platform Electron test executable resolution) are in place in code, though full runtime and packaging checks have not yet been executed on macOS or Linux hardware.

### Prerequisites
- **Node.js 20+** and **npm 9+**
- Native build toolchain required by `better-sqlite3` when rebuilding native addons

### Commands

```bash
# Install dependencies (runs electron-builder install-app-deps via postinstall)
npm install

# Run Vite dev server + Electron desktop app together
npm run dev

# Typecheck renderer and main-process TypeScript
npm run lint

# Build production renderer (dist/renderer) and main process (dist/main)
npm run build

# Run Vitest unit suites only
npm run test:unit

# Run Electron DB/IPC/Smoke suites (requires npm run build first)
npm run test:db

# Run all unit tests + all Electron suites
npm test

# Rebuild better-sqlite3 native addon if Node/Electron ABI changes
npm run rebuild-native

# Build Windows NSIS installer into release/
npm run dist
```

> **Note:** `npm run test:db` (and the Electron portion of `npm test`) loads compiled files from `dist/main` and `dist/renderer`. Always run `npm run build` after modifying `src/` before executing `npm test` or `npm run test:db`.

---

## Project Architecture

```text
src/
├── main/
│   ├── index.ts                      # Electron entry, window security, auto-attendance sync
│   ├── preload.ts                    # Sandboxed contextBridge IPC API (window.api)
│   ├── db/
│   │   ├── database.ts               # better-sqlite3 connection, WAL, maintenance mutex
│   │   ├── migrations.ts             # Schema v7 + incremental v0->v7 migrations
│   │   └── backup.ts                 # Pre-migration backups, 5 rolling WAL backups, restore recovery
│   ├── repositories/
│   │   └── timetableRepo.ts          # Date-effective copy-on-write timetable versioning
│   ├── services/
│   │   ├── attendanceEngine.ts       # Per-semester auto-attendance & range backfill
│   │   └── condonationService.ts     # Deterministic condonation policy & snapshot loading
│   └── ipc/
│       ├── semester.ts               # Setup, switching, archive/restore/purge, tracking activation
│       ├── subjects.ts               # Subjects, 0-100% overrides, grade-lock/archive/purge guards
│       ├── timetable.ts              # Timetable CRUD, versioning, duplicate, copy day
│       ├── occurrences.ts            # Extra & rescheduled dated class occurrences
│       ├── attendance.ts             # Attendance marking, stats (actual & adjusted), calendar, history
│       ├── condonation.ts            # Condonation CRUD, approval decisions, policy & audit trail
│       ├── grading.ts                # Profiles, assessments, SGPA/CGPA summary, finalize/unlock
│       ├── holidays.ts               # Holiday CRUD, impact preview, safe shrink/delete re-backfill
│       ├── chapters.ts               # Syllabus chapters & 1-5 comfort ratings
│       ├── planner.ts                # Academic events (exams/deadlines) & tasks
│       └── misc.ts                   # Backups list/restore, theme, JSON export & template import
├── renderer/
│   ├── App.tsx                       # Router, legacy redirects, sync listeners, SetupWizard gate
│   ├── components/
│   │   ├── Layout.tsx                # Sidebar, semester switcher, undo shortcut hint
│   │   ├── DashboardTodayPanel.tsx
│   │   ├── DashboardAttendanceIntelligence.tsx
│   │   ├── DashboardPlannerStrip.tsx
│   │   ├── CalendarAgendaView.tsx    # Upcoming events/tasks + searchable Attendance Log
│   │   ├── CondonationPanel.tsx
│   │   ├── GradingProfileEditor.tsx
│   │   ├── AddEventModal.tsx
│   │   ├── AddOccurrenceModal.tsx
│   │   ├── NewSemesterModal.tsx
│   │   └── ConfirmModal.tsx / ErrorBoundary.tsx / ChapterRatingControl.tsx / Toast.tsx
│   ├── pages/
│   │   ├── Dashboard.tsx
│   │   ├── Academics.tsx             # Tabs: Subjects | Timetable | Grades | Adjustments
│   │   ├── Subjects.tsx / SubjectDetail.tsx
│   │   ├── Timetable.tsx / Grades.tsx
│   │   ├── Calendar.tsx
│   │   ├── TasksRevision.tsx
│   │   ├── Settings.tsx
│   │   └── SetupWizard.tsx
│   └── utils/undoRedo.ts             # Serialized Ctrl+Z / Ctrl+Y undo stack with selective pruning
└── shared/
    ├── types.ts                      # Shared domain & IPC contracts
    ├── attendanceMath.ts             # Override precedence & 0-100% bounds/status calculations
    ├── condonationMath.ts            # Overlap-safe condonation allocation & adjusted stats
    ├── gradeMath.ts                  # University-agnostic SGPA/CGPA evaluation & scale presets
    └── dateUtils.ts                  # Local YYYY-MM-DD & working-day math
```

---

## Core Calculation & Data Rules

- **Attendance Requirement Precedence:** `Component %` (`Lecture`/`Practical`/`Tutorial`) > `Subject %` > `Semester Default %`. Valid range is `0–100%` (`0%` returns `safeBunks = -1` displayed as `∞`; `100%` returns `lecturesNeeded = -1` once any class is missed). Counting starts at `100%` when `0` counted classes exist.
- **Condonation Adjustments:** `1 unit = 1 recorded absent class`. Pending and rejected adjustments apply `0` units. Approved adjustments allocate unclaimed matching absences deterministically (`approvedUnits = appliedUnits + unusedUnits`). `count_as_present` shifts applied units from absent to attended; `exclude_from_total` removes applied units from total counted classes. Actual attendance rows are never modified.
- **Grading & CGPA:** Zero-credit, pass/fail, audit, and archived semesters are excluded from CGPA; incompatible grading scales are never converted with multiplication factors. Live assessment weights normalize over graded items. Finalizing a semester locks `recorded_result_json` until explicitly unlocked.
- **Data Export vs Template Import:** JSON export outputs all semester data (`attendance`, `grades`, `events`, `tasks`, `adjustments`, structure). JSON template import creates a new semester from structure only (`subjects`, `slots`, `holidays`, `chapters`). Use **SQLite Backups → Restore** to restore a full historical database.

---

## Database & Backups

User data is stored outside the project inside Electron's `userData` directory:
- **Database:** `<userData>/data/attendance.db` (Schema **v7**, WAL mode)
- **Backups:** `<userData>/backups/` (`backup_1.db` through `backup_5.db`, plus `pre-migration-v*` and `pre-restore-*` snapshots)
- Typical locations:
  - **Windows:** `%APPDATA%\attendance-tracker\`
  - **macOS:** `~/Library/Application Support/attendance-tracker/`
  - **Linux:** `~/.config/attendance-tracker/`

---

## License

[MIT](LICENSE)
