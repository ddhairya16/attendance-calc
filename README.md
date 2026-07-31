# Attendance Tracker

> **Know in 3 seconds whether you can skip your next lecture.**

A lightweight, offline Windows desktop application for tracking lecture attendance. Built with Electron, React, TypeScript, and SQLite.

---

## Core Philosophy

The application assumes you attended every lecture. The only time you interact is when you **missed** one.

**Workflow:**
1. Open app
2. Attendance updates automatically for all lectures that ended since last launch
3. If everything is correct → close app
4. If you missed something → click Present → Absent → close app

**Zero interaction required if you attended everything.**

---

## Features

| Feature | Description |
|---------|-------------|
| 🤖 Auto-attendance | Marks lectures present automatically on launch |
| 📊 Dashboard | Overall % + semester progress bar + subject cards |
| ✅ Can I Bunk? | Per-lecture verdict for today and tomorrow |
| 📅 Calendar | Monthly view with color-coded days |
| 📖 History | Full editable attendance history |
| 🏖 Holidays | Range/single day/vacation holiday management |
| 💾 Backups | Auto local backup on every launch (keeps 20) |
| 📤 Export/Import | JSON export/import for semester templates |
| 🌙 Dark mode | Full dark mode support |

---

## Tech Stack

- **Electron** — Desktop shell
- **React 18** — UI
- **TypeScript** — Type safety
- **Vite** — Build tool
- **TailwindCSS** — Styling
- **better-sqlite3** — Database
- **Electron Builder** — Windows installer

---

## Development Setup

### Prerequisites

- Node.js 18+
- npm 9+
- Windows (for building the installer)

### Install

```bash
npm install
```

### Development

```bash
npm run dev
```

This starts the Vite dev server and Electron simultaneously.

### Build Windows Installer

```bash
npm run dist
```

The `.exe` installer will be in the `release/` folder.

---

## Project Structure

```
src/
├── main/                    # Electron main process
│   ├── index.ts             # Entry point
│   ├── preload.ts           # Context bridge
│   ├── db/
│   │   ├── database.ts      # SQLite connection
│   │   ├── migrations.ts    # Schema
│   │   └── backup.ts        # Auto-backup
│   ├── services/
│   │   └── attendanceEngine.ts  # ⭐ Core auto-mark logic
│   └── ipc/
│       ├── semester.ts
│       ├── subjects.ts
│       ├── timetable.ts
│       ├── attendance.ts
│       ├── holidays.ts
│       └── misc.ts
├── renderer/                # React frontend
│   ├── pages/
│   │   ├── Dashboard.tsx
│   │   ├── Today.tsx
│   │   ├── Subjects.tsx
│   │   ├── SubjectDetail.tsx
│   │   ├── Timetable.tsx
│   │   ├── CanIBunk.tsx
│   │   ├── Calendar.tsx
│   │   ├── History.tsx
│   │   ├── Settings.tsx
│   │   └── SetupWizard.tsx
│   └── components/
│       └── Layout.tsx
└── shared/
    └── types.ts             # Shared TypeScript types
```

---

## Auto-Attendance Engine

The core feature. On every launch:

1. Reads `last_opened` timestamp from the database
2. Iterates every date from `last_opened` → `now`
3. For each working day that isn't a holiday:
   - Finds all timetable slots for that day
   - If `slot_end_time <= now` and `slot_end_time > last_opened`:
     - Inserts a `present` attendance record (if none exists)
4. Updates `last_opened` to `now`

This means **every lecture that ended while the app was closed is automatically marked Present**.

---

## Attendance Calculations

```
attendance%  = present / total × 100
safe_bunks   = floor((present − req × total) / req)
lectures_needed = ceil((req × total − present) / (1 − req))
```

Where `req` is the requirement as a decimal (e.g. 0.75 for 75%).

---

## Database

SQLite database stored at:
```
%APPDATA%\attendance-tracker\data\attendance.db
```

Backups stored at:
```
%APPDATA%\attendance-tracker\backups\
```

---

## License

MIT
