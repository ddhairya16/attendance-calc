// Type declarations for the API exposed by preload.ts via contextBridge
import type {
  SetupPayload,
  CreateSubjectPayload,
  CreateSlotPayload,
  AttendanceStatus,
  DayOfWeek,
  ExportData,
  SubjectStats,
  AttendanceRecord,
  Holiday,
  TimetableSlot,
  Semester,
} from '../shared/types'

interface WindowApi {
  semester: {
    isSetup(): Promise<boolean>
    setup(payload: SetupPayload): Promise<{ id: number }>
    getActive(): Promise<Semester | null>
    getAll(): Promise<Semester[]>
    update(id: number, payload: Partial<SetupPayload>): Promise<{ ok: boolean }>
    setActive(id: number): Promise<{ ok: boolean }>
  }
  subjects: {
    getAll(): Promise<import('../shared/types').Subject[]>
    create(payload: CreateSubjectPayload): Promise<{ id: number }>
    update(id: number, payload: Partial<CreateSubjectPayload>): Promise<{ ok: boolean }>
    delete(id: number): Promise<{ ok: boolean }>
  }
  timetable: {
    getAll(): Promise<TimetableSlot[]>
    getByDay(day: DayOfWeek): Promise<TimetableSlot[]>
    create(payload: CreateSlotPayload): Promise<{ id: number }>
    update(id: number, payload: Partial<CreateSlotPayload>): Promise<{ ok: boolean }>
    delete(id: number): Promise<{ ok: boolean }>
    duplicate(id: number): Promise<{ id: number }>
    copyDay(from: DayOfWeek, to: DayOfWeek): Promise<{ copied: number }>
  }
  attendance: {
    getByDate(date: string): Promise<AttendanceRecord[]>
    getByRange(start: string, end: string): Promise<AttendanceRecord[]>
    updateStatus(slotId: number, date: string, status: AttendanceStatus): Promise<{ ok: boolean }>
    deleteRecord(slotId: number, date: string): Promise<{ ok: boolean }>
    markDay(date: string, status: AttendanceStatus): Promise<{ ok: boolean; count: number }>
    getSubjectStats(): Promise<SubjectStats[]>
    getOverallStats(): Promise<import('../shared/types').OverallStats | null>
    getCalendarMonth(
      year: number,
      month: number
    ): Promise<{ date: string; total: number; present: number; absent: number; cancelled: number }[]>
    getHistory(limit: number, offset: number): Promise<AttendanceRecord[]>
  }
  holidays: {
    getAll(): Promise<Holiday[]>
    create(payload: {
      startDate: string
      endDate: string
      name: string
      type: Holiday['type']
    }): Promise<{ id: number }>
    update(
      id: number,
      payload: { startDate: string; endDate: string; name: string; type: Holiday['type'] }
    ): Promise<{ ok: boolean }>
    delete(id: number): Promise<{ ok: boolean }>
    isHoliday(date: string): Promise<boolean>
  }
  backups: {
    list(): Promise<string[]>
    openFolder(): Promise<{ ok: boolean }>
  }
  settings: {
    getTheme(): Promise<'light' | 'dark'>
    setTheme(theme: 'light' | 'dark'): Promise<{ ok: boolean }>
  }
  data: {
    export(): Promise<ExportData>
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
