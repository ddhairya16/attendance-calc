// Type declarations for the API exposed by preload.ts via contextBridge
import type {
  SetupPayload,
  CreateSemesterPayload,
  CreateSubjectPayload,
  CreateSlotPayload,
  CreateChapterPayload,
  AttendanceStatus,
  DayOfWeek,
  ExportData,
  SubjectStats,
  OverallStats,
  AttendanceRecord,
  DayAttendanceSlot,
  Holiday,
  Chapter,
  FocusChapter,
  TimetableSlot,
  Semester,
  Subject,
  BackupInfo,
  TimetableApplyMode,
  PurgeSummary,
  ClassOccurrence,
  CreateClassOccurrencePayload,
  CreateClassOccurrenceResult,
  DeleteClassOccurrenceMode,
  DeleteClassOccurrenceResult,
  Assessment,
  GradingProfile,
  GradingScaleConfig,
  UpsertAssessmentPayload,
  HolidayImpactSummary,
  AcademicEvent,
  UpsertAcademicEventPayload,
  AcademicTask,
  UpsertAcademicTaskPayload,
  TaskStatus,
  AttendanceAdjustmentAccounted,
  AttendanceAdjustmentAuditEntry,
  CondonationCreditMode,
  CondonationPolicy,
  CondonationScopePolicy,
  CreateAttendanceAdjustmentPayload,
  DecideAttendanceAdjustmentPayload,
  UpdateAttendanceAdjustmentPayload,
  Note,
  NoteListFilter,
  CreateNotePayload,
  UpdateNotePayload,
} from '../shared/types'
import type { CumulativeGpaResult, SemesterGpaSummary } from '../shared/gradeMath'

interface WindowApi {
  semester: {
    isSetup(): Promise<boolean>
    setup(payload: SetupPayload): Promise<{ id: number }>
    getActive(): Promise<Semester | null>
    getAll(): Promise<Semester[]>
    update(id: number, payload: Partial<SetupPayload>): Promise<{ ok: boolean }>
    setActive(id: number): Promise<{ ok: boolean }>
    create(payload: CreateSemesterPayload): Promise<{ id: number }>
    archive(id: number): Promise<{ ok: boolean }>
    restore(id: number): Promise<{ ok: boolean }>
    getPurgeSummary(id: number): Promise<PurgeSummary>
    purge(id: number): Promise<{ ok: boolean }>
    activateTracking(id: number, runBackfill?: boolean): Promise<{ ok: boolean; markedCount: number }>
  }
  subjects: {
    getAll(semesterId?: number): Promise<Subject[]>
    getArchived(): Promise<Subject[]>
    create(payload: CreateSubjectPayload): Promise<{ id: number }>
    update(id: number, payload: Partial<CreateSubjectPayload>): Promise<{ ok: boolean }>
    delete(id: number, applyMode?: TimetableApplyMode): Promise<{ ok: boolean; archived?: boolean }>
    restore(id: number): Promise<{ ok: boolean }>
    getPurgeSummary(id: number): Promise<PurgeSummary>
    purge(id: number): Promise<{ ok: boolean }>
  }
  chapters: {
    getBySubject(subjectId: number): Promise<Chapter[]>
    getAllForActiveSemester(): Promise<FocusChapter[]>
    getFocusList(maxRating?: number): Promise<FocusChapter[]>
    create(payload: CreateChapterPayload): Promise<{ id: number }>
    update(id: number, payload: { name?: string; rating?: number | null }): Promise<{ ok: boolean }>
    setRating(id: number, rating: number | null): Promise<{ ok: boolean }>
    delete(id: number): Promise<{ ok: boolean }>
  }
  grading: {
    getProfiles(): Promise<GradingProfile[]>
    createProfile(config: GradingScaleConfig, setAsDefault?: boolean): Promise<{ id: number }>
    updateProfile(id: number, config: GradingScaleConfig): Promise<{ ok: boolean }>
    setDefaultProfile(id: number): Promise<{ ok: boolean }>
    deleteProfile(id: number): Promise<{ ok: boolean }>
    updateSemesterSnapshot(
      semesterId: number,
      config: GradingScaleConfig,
      profileId?: number | null
    ): Promise<{ ok: boolean }>
    getAssessments(subjectId: number): Promise<Assessment[]>
    getSemesterAssessments(semesterId?: number): Promise<Assessment[]>
    createAssessment(payload: UpsertAssessmentPayload): Promise<{ id: number }>
    updateAssessment(
      id: number,
      payload: Partial<UpsertAssessmentPayload>
    ): Promise<{ ok: boolean }>
    deleteAssessment(id: number): Promise<{ ok: boolean }>
    getSummary(): Promise<{
      semesterSummaries: SemesterGpaSummary[]
      cumulative: CumulativeGpaResult
    }>
    finalizeSemester(semesterId: number): Promise<{ ok: boolean }>
    unlockSemester(semesterId: number): Promise<{ ok: boolean }>
  }
  events: {
    getAll(): Promise<AcademicEvent[]>
    getByDate(date: string): Promise<AcademicEvent[]>
    getByMonth(year: number, month: number): Promise<AcademicEvent[]>
    create(payload: UpsertAcademicEventPayload): Promise<{ id: number }>
    update(id: number, payload: Partial<UpsertAcademicEventPayload>): Promise<{ ok: boolean }>
    toggleComplete(id: number): Promise<{ ok: boolean; is_completed: number }>
    delete(id: number): Promise<{ ok: boolean }>
  }
  tasks: {
    getAll(): Promise<AcademicTask[]>
    create(payload: UpsertAcademicTaskPayload): Promise<{ id: number }>
    update(id: number, payload: Partial<UpsertAcademicTaskPayload>): Promise<{ ok: boolean }>
    toggleStatus(id: number): Promise<{ ok: boolean; status: TaskStatus }>
    delete(id: number): Promise<{ ok: boolean }>
  }
  condonation: {
    getAll(subjectId?: number): Promise<{
      policy: CondonationPolicy
      adjustments: AttendanceAdjustmentAccounted[]
    }>
    getAudit(subjectId?: number): Promise<AttendanceAdjustmentAuditEntry[]>
    create(payload: CreateAttendanceAdjustmentPayload): Promise<{ id: number }>
    update(id: number, payload: UpdateAttendanceAdjustmentPayload): Promise<{ ok: boolean }>
    decide(id: number, payload: DecideAttendanceAdjustmentPayload): Promise<{ ok: boolean }>
    delete(id: number): Promise<{ ok: boolean }>
    updatePolicy(
      semesterId: number,
      payload: { credit_mode?: CondonationCreditMode; scope_policy?: CondonationScopePolicy }
    ): Promise<{
      ok: boolean
      credit_mode: CondonationCreditMode
      scope_policy: CondonationScopePolicy
    }>
  }
  notes: {
    list(filter?: NoteListFilter): Promise<Note[]>
    get(id: number): Promise<Note | null>
    search(query: string, filter?: Omit<NoteListFilter, 'query'>): Promise<Note[]>
    create(payload?: CreateNotePayload): Promise<Note>
    update(id: number, payload: UpdateNotePayload): Promise<Note>
    archive(id: number): Promise<Note>
    restore(id: number): Promise<Note>
    delete(id: number): Promise<{ ok: boolean }>
    getSubjectCounts(subjectId: number): Promise<{ total: number; byChapter: Record<number, number> }>
    openExternalLink(url: string): Promise<{ ok: boolean }>
  }
  timetable: {
    getAll(): Promise<TimetableSlot[]>
    getByDay(day: DayOfWeek): Promise<TimetableSlot[]>
    getEffectiveForDate(date: string): Promise<TimetableSlot[]>
    create(payload: CreateSlotPayload): Promise<{ id: number }>
    update(
      id: number,
      payload: Partial<CreateSlotPayload>,
      applyMode?: TimetableApplyMode
    ): Promise<{ ok: boolean; versioned?: boolean; id?: number }>
    delete(id: number, applyMode?: TimetableApplyMode): Promise<{ ok: boolean; archived?: boolean }>
    duplicate(id: number): Promise<{ id: number }>
    copyDay(from: DayOfWeek, to: DayOfWeek): Promise<{ copied: number }>
  }
  occurrences: {
    getAll(): Promise<ClassOccurrence[]>
    getByDate(date: string): Promise<ClassOccurrence[]>
    create(payload: CreateClassOccurrencePayload): Promise<CreateClassOccurrenceResult>
    delete(id: number, mode?: DeleteClassOccurrenceMode): Promise<DeleteClassOccurrenceResult>
  }
  attendance: {
    getByDate(date: string): Promise<DayAttendanceSlot[]>
    getByRange(start: string, end: string): Promise<AttendanceRecord[]>
    updateStatus(slotId: number, date: string, status: AttendanceStatus): Promise<{ ok: boolean }>
    deleteRecord(slotId: number, date: string): Promise<{ ok: boolean }>
    updateOccurrenceStatus(
      occurrenceId: number,
      date: string,
      status: AttendanceStatus
    ): Promise<{ ok: boolean }>
    deleteOccurrenceRecord(occurrenceId: number, date: string): Promise<{ ok: boolean }>
    markDay(date: string, status: AttendanceStatus): Promise<{ ok: boolean; count: number }>
    getSubjectStats(): Promise<SubjectStats[]>
    getOverallStats(): Promise<OverallStats | null>
    getCalendarMonth(
      year: number,
      month: number
    ): Promise<{ date: string; total: number; present: number; absent: number; cancelled: number }[]>
    getHistory(limit: number, offset: number): Promise<AttendanceRecord[]>
    sync(): Promise<{ markedCount: number }>
    onAutoUpdated(cb: (payload: { markedCount: number }) => void): () => void
  }
  holidays: {
    getAll(): Promise<Holiday[]>
    previewImpact(payload: {
      id?: number
      startDate: string
      endDate: string
      action: 'create' | 'update' | 'delete'
    }): Promise<HolidayImpactSummary>
    create(payload: {
      startDate: string
      endDate: string
      name: string
      type: Holiday['type']
      confirmRemoveAutoMarked?: boolean
    }): Promise<{ id?: number; ok: boolean; requiresConfirmation?: boolean; autoMarkedCount?: number }>
    update(
      id: number,
      payload: {
        startDate: string
        endDate: string
        name: string
        type: Holiday['type']
        confirmRemoveAutoMarked?: boolean
        rebackfillRemovedDates?: boolean
      }
    ): Promise<{
      ok: boolean
      requiresConfirmation?: boolean
      autoMarkedCount?: number
      rebackfilledCount?: number
    }>
    delete(
      id: number,
      options?: { rebackfillDates?: boolean }
    ): Promise<{ ok: boolean; rebackfilledCount?: number }>
    rebackfillRange(startDate: string, endDate: string): Promise<{ markedCount: number }>
    isHoliday(date: string): Promise<boolean>
  }
  backups: {
    list(): Promise<BackupInfo[]>
    restore(filename: string): Promise<{ ok: boolean }>
    openFolder(): Promise<{ ok: boolean }>
  }
  settings: {
    getTheme(): Promise<'light' | 'dark'>
    setTheme(theme: 'light' | 'dark'): Promise<{ ok: boolean }>
  }
  data: {
    export(semesterId?: number): Promise<ExportData>
    importTemplate(data: ExportData): Promise<{ ok: boolean; semesterId: number }>
  }
  app: {
    getVersion(): Promise<string>
  }
}

declare global {
  interface Window {
    api: WindowApi
  }
}
