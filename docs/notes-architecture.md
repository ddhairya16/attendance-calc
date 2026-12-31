# Notes Foundation Architecture (Milestone 3 — Checkpoint 3A)

## 1. Data Model (`notes` + `notes_fts`)

Introduced in schema migration **v8** (`notes_foundation`):

- `notes`:
  - `id` (`INTEGER PRIMARY KEY AUTOINCREMENT`)
  - `public_id` (`TEXT NOT NULL UNIQUE`): UUID v4 generated on creation for stable cross-export, wikilink, and asset identity.
  - `title` (`TEXT NOT NULL DEFAULT ''`)
  - `content` (`TEXT NOT NULL DEFAULT ''`): Offline-first CommonMark / GFM Markdown.
  - `semester_id` (`INTEGER REFERENCES semesters(id) ON DELETE SET NULL`)
  - `subject_id` (`INTEGER REFERENCES subjects(id) ON DELETE SET NULL`)
  - `chapter_id` (`INTEGER REFERENCES chapters(id) ON DELETE SET NULL`)
  - `archived_at` (`TEXT`): Nullable ISO-8601 timestamp (`NULL` = active).
  - `created_at` (`TEXT NOT NULL`), `updated_at` (`TEXT NOT NULL`).
- Indexes:
  - `idx_notes_semester_updated(semester_id, archived_at, updated_at DESC)`
  - `idx_notes_subject_updated(subject_id, archived_at, updated_at DESC)`
  - `idx_notes_chapter_updated(chapter_id, archived_at, updated_at DESC)`
  - `idx_notes_archived_updated(archived_at, updated_at DESC)`
  - `idx_notes_title(title COLLATE NOCASE)`
- Full-Text Search:
  - `notes_fts` external-content FTS5 virtual table (`content='notes'`, `content_rowid='id'`, `tokenize='unicode61 remove_diacritics 2'`) synchronized via `AFTER INSERT`, `AFTER DELETE`, and `AFTER UPDATE OF title, content` triggers.
  - User search queries are tokenized and quoted via `buildFtsQuery()` so arbitrary punctuation (`C++`, `O(n)`, quotes, operators) never raises FTS5 syntax errors.

## 2. Lifecycle, Archival & Purge Guarantees

- **Standalone Notes**: `semester_id = NULL, subject_id = NULL, chapter_id = NULL`.
- **Chapter Deletion (`chapters:delete`)**: `ON DELETE SET NULL` detaches `chapter_id -> NULL` while preserving `subject_id`, `semester_id`, and note content.
- **Subject Archival (`subjects:delete`)**: Subjects with linked notes are soft-archived (`is_archived = 1`), preserving all linked notes and their associations. Restoring the subject (`subjects:restore`) restores full visibility under the subject.
- **Subject Purge (`subjects:purge`)**: Explicitly detaches `subject_id = NULL, chapter_id = NULL` inside the purge transaction, preserving notes under their semester rather than silently destroying them.
- **Semester Archival (`semester:archive`) & Restore (`semester:restore`)**: Notes remain untouched (`archived_at` unchanged) and remain searchable/readable in the global Notes workspace (`All semesters` or selecting the archived semester).
- **Semester Purge (`semester:purge`)**: Explicitly detaches `semester_id = NULL, subject_id = NULL, chapter_id = NULL`, preserving historical notes as unassigned standalone notes.

## 3. Backup, Restore & JSON Export/Import Compatibility

- **SQLite Backups (`src/main/db/backup.ts`)**: Rolling backups and pre-migration/pre-restore snapshots use SQLite's online `backup()` API, capturing `notes` and `notes_fts`. Legacy pre-v8 `.db` backups remain restorable and auto-upgrade cleanly to v8.
- **JSON Export (`data:export`)**:
  - Semester-scoped exports include `notes` belonging to that semester.
  - Unfiltered active-semester exports from Settings also include `standaloneNotes` (`semester_id IS NULL`) so no notes are silently omitted.
- **JSON Import (`data:importTemplate`)**:
  - Backward compatible with legacy exports that omit `notes` / `standaloneNotes`.
  - Remaps `subject_id` and `chapter_id` to newly created semester IDs inside a single transaction and regenerates `public_id` on collision.
  - Because `data:importTemplate` creates a *new* semester from a template rather than overwriting the full database, full multi-semester restoration with exact historical IDs should use **Settings → Backups → Restore**.

## 4. Planned Milestone 3 Linking Architecture (Deferred Beyond 3A)

Checkpoint 3A intentionally keeps the schema lean while establishing clean extension hooks for later checkpoints:

- **Wikilinks (`[[Title]]` / `[[note:<public_id>]]`)**: A future `note_links(source_note_id, target_note_id, anchor_text)` table populated on note save from AST parsing. Relying on `public_id` ensures links survive JSON template imports.
- **PDFs & Study Resources**: A future `resources(id, public_id, kind, storage_rel_path, semester_id, subject_id, chapter_id)` + `note_resources(note_id, resource_id)` bridge storing binary files under `userData/data/attachments/` rather than SQLite BLOBs.
- **Excalidraw Easels**: Stored as JSON scene files or `resources` entries referenced via `![[excalidraw:<public_id>]]`.
- **Formula Library & Flashcards**: Future `formulas` and `flashcards` tables referencing `notes(id) ON DELETE SET NULL`, allowing derivation notes or revision cards to trace back to source notes without blocking note deletion.
