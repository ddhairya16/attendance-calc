// Shared types between main and renderer processes

export type DayOfWeek = 'Mon' | 'Tue' | 'Wed' | 'Thu' | 'Fri' | 'Sat' | 'Sun'

export type ComponentType = 'Lecture' | 'Practical' | 'Tutorial'

export type AttendanceStatus = 'present' | 'absent' | 'cancelled' | 'holiday'

export type TimetableApplyMode = 'next_day' | 'today'

export type TrackingStartMode = 'from_start' | 'from_today'

export interface SemesterRecordedSubjectSnapshot {
  subjectId: number
  subjectName: string
  credits: number
  gradingMode: SubjectGradingMode
  excludeFromCgpa: boolean
  percentage: number | null
  gradeLabel: string | null
  gradePoints: number | null
  isPassing: boolean | null
}

export interface SemesterRecordedResult {
  recordedAt: string
  scaleType: GradingScaleType | null
  maxPoints: number | null
  scaleName: string | null
  sgpa: number | null
  sgpaCredits: number
  earnedCredits: number
  cgpaCredits: number
  cgpaWeightedSum: number
  subjectSnapshots: SemesterRecordedSubjectSnapshot[]
}

export interface HolidayImpactSummary {
  autoMarkedCount: number
  manualCount: number
  removedDates: string[]
}

export type GradingScaleType = 'gpa_4' | 'gpa_5' | 'gpa_10' | 'percentage' | 'custom'
export type SubjectGradingMode = 'graded' | 'pass_fail' | 'audit'
export type GradeEntryMode = 'auto' | 'manual'

export interface GradeBand {
  label: string
  min_percentage: number
  grade_points: number | null
  is_passing: boolean
}

export interface GradingScaleConfig {
  name: string
  institution_name: string | null
  scale_type: GradingScaleType
  max_points: number | null
  passing_percentage: number
  passing_grade_label: string | null
  bands: GradeBand[]
}

export interface GradingProfile extends GradingScaleConfig {
  id: number
  is_default: number
  created_at: string
  updated_at: string
}

export interface Assessment {
  id: number
  semester_id: number
  subject_id: number
  name: string
  weight: number
  max_marks: number
  obtained_marks: number | null
  sort_order: number
}

export type AcademicEventType = 'exam' | 'deadline' | 'personal'
export type TaskPriority = 'low' | 'medium' | 'high'
export type TaskStatus = 'todo' | 'done'

export interface AcademicEvent {
  id: number
  semester_id: number
  subject_id: number | null
  subject_name?: string | null
  title: string
  event_type: AcademicEventType
  date: string // YYYY-MM-DD
  start_time: string | null // HH:MM
  end_time: string | null // HH:MM
  location: string | null
  notes: string | null
  is_completed: number // 0|1
  created_at: string
}

export interface UpsertAcademicEventPayload {
  subject_id?: number | null
  title: string
  event_type: AcademicEventType
  date: string
  start_time?: string | null
  end_time?: string | null
  location?: string | null
  notes?: string | null
  is_completed?: boolean
}

export interface AcademicTask {
  id: number
  semester_id: number
  subject_id: number | null
  subject_name?: string | null
  event_id: number | null
  event_title?: string | null
  title: string
  due_date: string | null // YYYY-MM-DD
  priority: TaskPriority
  status: TaskStatus
  notes: string | null
  completed_at: string | null
  created_at: string
}

export interface UpsertAcademicTaskPayload {
  subject_id?: number | null
  event_id?: number | null
  title: string
  due_date?: string | null
  priority?: TaskPriority
  status?: TaskStatus
  notes?: string | null
}

export interface PurgeSummary {
  subjectCount?: number
  slotCount: number
  occurrenceCount?: number
  attendanceCount: number
  chapterCount: number
  holidayCount?: number
  assessmentCount?: number
  eventCount?: number
  taskCount?: number
  adjustmentCount?: number
  noteCount?: number
}

export type CondonationCategory = 'official_duty' | 'medical' | 'other'
export type CondonationApprovalStatus = 'pending' | 'approved' | 'rejected'
export type CondonationCreditMode = 'count_as_present' | 'exclude_from_total'
export type CondonationScopePolicy = 'allow_subject_wide' | 'component_only'

export interface AttendanceAdjustment {
  id: number
  semester_id: number
  subject_id: number
  subject_name?: string
  subject_is_archived?: number
  component_type: ComponentType | null
  category: CondonationCategory
  start_date: string
  end_date: string
  requested_units: number
  approved_units: number
  approval_status: CondonationApprovalStatus
  reason: string | null
  decision_note: string | null
  decided_at: string | null
  created_at: string
  updated_at: string
}

export interface AttendanceAdjustmentAccounted extends AttendanceAdjustment {
  approvedUnits: number
  appliedUnits: number
  unusedUnits: number
  eligibleAbsenceCount: number
  unclaimedEligibleCount: number
  unusedReason: string | null
  allocatedAbsenceIds: number[]
}

export interface AttendanceAdjustmentAuditEntry {
  id: number
  adjustment_id: number | null
  semester_id: number
  subject_id: number
  subject_name?: string | null
  action: 'created' | 'edited' | 'approved' | 'rejected' | 'revoked' | 'deleted'
  previous_json: string | null
  next_json: string | null
  created_at: string
}

export interface CreateAttendanceAdjustmentPayload {
  subject_id: number
  component_type?: ComponentType | null
  category: CondonationCategory
  start_date: string
  end_date: string
  requested_units: number
  reason?: string | null
}

export interface UpdateAttendanceAdjustmentPayload {
  subject_id?: number
  component_type?: ComponentType | null
  category?: CondonationCategory
  start_date?: string
  end_date?: string
  requested_units?: number
  approved_units?: number
  reason?: string | null
}

export interface DecideAttendanceAdjustmentPayload {
  status: CondonationApprovalStatus
  approved_units?: number
  decision_note?: string | null
}

export interface CondonationPolicy {
  credit_mode: CondonationCreditMode
  scope_policy: CondonationScopePolicy
}

export type ClassOccurrenceKind = 'extra' | 'rescheduled'

export interface Semester {
  id: number
  name: string
  start_date: string // YYYY-MM-DD
  end_date: string   // YYYY-MM-DD
  working_days: DayOfWeek[] // JSON stored
  requirement: number // percentage e.g. 75
  is_active: number
  is_archived?: number
  archived_at?: string | null
  tracking_start_date?: string | null
  auto_backfill_pending?: number
  grading_profile_id?: number | null
  grading_snapshot_json?: string | null
  is_grades_locked?: number
  recorded_result_json?: string | null
  condonation_credit_mode?: CondonationCreditMode
  condonation_scope_policy?: CondonationScopePolicy
}

export interface Subject {
  id: number
  semester_id: number
  name: string
  has_lecture: number // 0|1
  has_practical: number
  has_tutorial: number
  requirement_override?: number | null
  lecture_requirement?: number | null
  practical_requirement?: number | null
  tutorial_requirement?: number | null
  credits?: number
  grading_mode?: SubjectGradingMode
  exclude_from_cgpa?: number
  grade_entry_mode?: GradeEntryMode
  manual_grade_label?: string | null
  manual_grade_points?: number | null
  manual_percentage?: number | null
  manual_pass_status?: 'pass' | 'fail' | null
  is_archived?: number
  archived_at?: string | null
  last_active_date?: string | null
}

export interface TimetableSlot {
  id: number
  subject_id: number
  subject_name?: string // joined
  type: ComponentType
  day: DayOfWeek
  start_time: string // HH:MM
  end_time: string   // HH:MM
  schedule_group_id?: string
  version?: number
  effective_from?: string | null
  effective_to?: string | null
  is_archived?: number
}

export interface ClassOccurrence {
  id: number
  semester_id: number
  subject_id: number
  subject_name?: string
  slot_type: ComponentType
  date: string // YYYY-MM-DD
  start_time: string // HH:MM
  end_time: string // HH:MM
  kind: ClassOccurrenceKind
  replaces_slot_id: number | null
  replaces_date: string | null
  notes: string | null
}

export interface AttendanceRecord {
  id: number
  slot_id: number | null
  occurrence_id?: number | null
  semester_id?: number
  subject_id?: number
  date: string // YYYY-MM-DD
  status: AttendanceStatus
  auto_marked: number // 0|1
  // joined / snapshot fields
  subject_name?: string
  slot_type?: ComponentType
  slot_day?: DayOfWeek
  start_time?: string
  end_time?: string
  occurrence_kind?: ClassOccurrenceKind | null
}

export interface DayAttendanceSlot {
  id: number | null
  slot_id: number | null
  occurrence_id?: number | null
  subject_id?: number
  date: string | null // YYYY-MM-DD
  status: AttendanceStatus | null
  auto_marked: number | null
  subject_name: string
  slot_type: ComponentType
  slot_day: DayOfWeek
  start_time: string
  end_time: string
  occurrence_kind?: ClassOccurrenceKind | null
  replaces_slot_id?: number | null
  replaces_date?: string | null
  notes?: string | null
}

export interface Holiday {
  id: number
  semester_id: number
  start_date: string // YYYY-MM-DD
  end_date: string   // YYYY-MM-DD
  name: string
  type: 'full_day' | 'range' | 'vacation'
}

export interface Chapter {
  id: number
  subject_id: number
  name: string
  rating: number | null // 1..5 comfort rating, null = not started / cleared
  sort_order: number
  updated_at: string | null
}

export interface FocusChapter extends Chapter {
  subject_name: string
}

export interface AppMeta {
  key: string
  value: string
}

export interface BackupInfo {
  name: string
  mtimeMs: number
  sizeBytes: number
}

// --- Calculated types ---

export interface ComponentBreakdown {
  type: ComponentType
  total: number
  present: number
  absent: number
  cancelled: number
  percentage: number
  requirement?: number
  safeBunks?: number
  lecturesNeeded?: number
  status?: 'green' | 'yellow' | 'red'
  condonedCount?: number
  adjustedPresent?: number
  adjustedAbsent?: number
  adjustedTotal?: number
  adjustedPercentage?: number
  adjustedSafeBunks?: number
  adjustedLecturesNeeded?: number
  adjustedStatus?: 'green' | 'yellow' | 'red'
}

export interface SubjectStats {
  subject: Subject
  total: number
  present: number
  absent: number
  cancelled: number
  percentage: number
  requirement?: number
  safeBunks: number
  lecturesNeeded: number
  maxMissable: number
  status: 'green' | 'yellow' | 'red'
  componentStats?: ComponentBreakdown[]
  condonedCount?: number
  adjustedPresent?: number
  adjustedAbsent?: number
  adjustedTotal?: number
  adjustedPercentage?: number
  adjustedSafeBunks?: number
  adjustedLecturesNeeded?: number
  adjustedStatus?: 'green' | 'yellow' | 'red'
}

export interface OverallStats {
  totalLectures: number
  attended: number
  missed: number
  percentage: number
  safeBunks: number
  lecturesNeeded: number
  requirement: number
  condonedCount?: number
  adjustedAttended?: number
  adjustedMissed?: number
  adjustedTotal?: number
  adjustedPercentage?: number
  adjustedSafeBunks?: number
  adjustedLecturesNeeded?: number
}

export interface SemesterProgress {
  startDate: string
  endDate: string
  totalWorkingDays: number
  elapsedWorkingDays: number
  currentWeek: number
  totalWeeks: number
  completedLectures: number
  remainingLectures: number
  // requirement math
  requiredToAttend: number
  canStillMiss: number
}

export interface BunkVerdict {
  slot: TimetableSlot
  subjectName: string
  currentPct: number
  afterMissPct: number
  verdict: 'safe' | 'caution' | 'must'
}

export interface WhatIfResult {
  missCount: number
  resultPct: number
  safe: boolean
}

// --- IPC types ---

export interface SetupPayload {
  semesterName: string
  startDate: string
  endDate: string
  requirement: number
  workingDays: DayOfWeek[]
  gradingConfig?: GradingScaleConfig | null
  gradingProfileId?: number | null
  trackingStartMode?: TrackingStartMode
  deferHistoricalBackfill?: boolean
}

export interface CreateSubjectPayload {
  name: string
  has_lecture: boolean
  has_practical: boolean
  has_tutorial: boolean
  requirement_override?: number | null
  lecture_requirement?: number | null
  practical_requirement?: number | null
  tutorial_requirement?: number | null
  credits?: number
  grading_mode?: SubjectGradingMode
  exclude_from_cgpa?: boolean
  grade_entry_mode?: GradeEntryMode
  manual_grade_label?: string | null
  manual_grade_points?: number | null
  manual_percentage?: number | null
  manual_pass_status?: 'pass' | 'fail' | null
}

export interface UpsertAssessmentPayload {
  subject_id: number
  name: string
  weight: number
  max_marks: number
  obtained_marks?: number | null
  sort_order?: number
}

export interface CreateClassOccurrencePayload {
  subject_id: number
  slot_type: ComponentType
  date: string
  start_time: string
  end_time: string
  kind: ClassOccurrenceKind
  replaces_slot_id?: number | null
  replaces_date?: string | null
  notes?: string | null
  cancelDisplacedSlot?: boolean
  confirmReplaceExisting?: boolean
  initialStatus?: AttendanceStatus | null
}

export type CreateClassOccurrenceResult =
  | { ok: true; id: number }
  | {
      ok: false
      requiresConfirmation: true
      existingStatus: AttendanceStatus
      existingAutoMarked: number
    }

export type DeleteClassOccurrenceMode = 'preserve_snapshot' | 'delete_with_attendance'

export type DeleteClassOccurrenceResult =
  | { ok: true; preservedSnapshot: boolean; deletedAttendance: boolean }
  | {
      ok: false
      requiresConfirmation: true
      existingStatus: AttendanceStatus
      existingAutoMarked: number
    }

export interface CreateSlotPayload {
  subject_id: number
  type: ComponentType
  day: DayOfWeek
  start_time: string
  end_time: string
}

export interface CreateChapterPayload {
  subject_id: number
  name: string
  rating?: number | null
}

export interface CreateSemesterPayload extends SetupPayload {
  copyFromSemesterId?: number | null
}

export interface ExportData {
  version: string
  exportedAt: string
  semester: Semester
  subjects: Subject[]
  slots: TimetableSlot[]
  attendance: AttendanceRecord[]
  holidays: Holiday[]
  chapters?: Chapter[]
  classOccurrences?: ClassOccurrence[]
  assessments?: Assessment[]
  events?: AcademicEvent[]
  tasks?: AcademicTask[]
  adjustments?: AttendanceAdjustment[]
  notes?: Note[]
  standaloneNotes?: Note[]
}

export type NoteArchiveState = 'active' | 'archived' | 'all'
export type NoteSortBy = 'updated_at' | 'title'

export interface Note {
  id: number
  public_id: string
  title: string
  content: string
  semester_id: number | null
  subject_id: number | null
  chapter_id: number | null
  archived_at: string | null
  created_at: string
  updated_at: string
  // Joined display fields (optional)
  semester_name?: string | null
  semester_is_archived?: number | null
  subject_name?: string | null
  subject_is_archived?: number | null
  chapter_name?: string | null
  snippet?: string | null
}

export interface NoteListFilter {
  query?: string
  semesterId?: number | null
  subjectId?: number | null
  chapterId?: number | null
  archiveState?: NoteArchiveState
  sortBy?: NoteSortBy
  limit?: number
  offset?: number
}

export interface CreateNotePayload {
  title?: string
  content?: string
  semester_id?: number | null
  subject_id?: number | null
  chapter_id?: number | null
}

export interface UpdateNotePayload {
  title?: string
  content?: string
  semester_id?: number | null
  subject_id?: number | null
  chapter_id?: number | null
}
