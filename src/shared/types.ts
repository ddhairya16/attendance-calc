// Shared types between main and renderer processes

export type DayOfWeek = 'Mon' | 'Tue' | 'Wed' | 'Thu' | 'Fri' | 'Sat' | 'Sun'

export type ComponentType = 'Lecture' | 'Practical' | 'Tutorial'

export type AttendanceStatus = 'present' | 'absent' | 'cancelled' | 'holiday'

export interface Semester {
  id: number
  name: string
  start_date: string // YYYY-MM-DD
  end_date: string   // YYYY-MM-DD
  working_days: DayOfWeek[] // JSON stored
  requirement: number // percentage e.g. 75
  is_active: number
}

export interface Subject {
  id: number
  semester_id: number
  name: string
  has_lecture: number // 0|1
  has_practical: number
  has_tutorial: number
}

export interface TimetableSlot {
  id: number
  subject_id: number
  subject_name?: string // joined
  type: ComponentType
  day: DayOfWeek
  start_time: string // HH:MM
  end_time: string   // HH:MM
}

export interface AttendanceRecord {
  id: number
  slot_id: number
  date: string // YYYY-MM-DD
  status: AttendanceStatus
  auto_marked: number // 0|1
  // joined fields
  subject_name?: string
  slot_type?: ComponentType
  slot_day?: DayOfWeek
  start_time?: string
  end_time?: string
}

export interface Holiday {
  id: number
  semester_id: number
  start_date: string // YYYY-MM-DD
  end_date: string   // YYYY-MM-DD
  name: string
  type: 'full_day' | 'range' | 'vacation'
}

export interface AppMeta {
  key: string
  value: string
}

// --- Calculated types ---

export interface SubjectStats {
  subject: Subject
  total: number
  present: number
  absent: number
  cancelled: number
  percentage: number
  safeBunks: number
  lecturesNeeded: number
  maxMissable: number
  status: 'green' | 'yellow' | 'red'
}

export interface OverallStats {
  totalLectures: number
  attended: number
  missed: number
  percentage: number
  safeBunks: number
  requirement: number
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
}

export interface CreateSubjectPayload {
  name: string
  has_lecture: boolean
  has_practical: boolean
  has_tutorial: boolean
}

export interface CreateSlotPayload {
  subject_id: number
  type: ComponentType
  day: DayOfWeek
  start_time: string
  end_time: string
}

export interface ExportData {
  version: string
  exportedAt: string
  semester: Semester
  subjects: Subject[]
  slots: TimetableSlot[]
  attendance: AttendanceRecord[]
  holidays: Holiday[]
}
