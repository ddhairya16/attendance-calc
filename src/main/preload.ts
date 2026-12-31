import { contextBridge, ipcRenderer } from 'electron'

/**
 * Preload script — exposes a typed API surface to the renderer
 * via contextBridge. The renderer never has access to Node APIs directly.
 */
contextBridge.exposeInMainWorld('api', {
  // Semester
  semester: {
    isSetup: () => ipcRenderer.invoke('semester:isSetup'),
    setup: (payload: unknown) => ipcRenderer.invoke('semester:setup', payload),
    getActive: () => ipcRenderer.invoke('semester:getActive'),
    getAll: () => ipcRenderer.invoke('semester:getAll'),
    update: (id: number, payload: unknown) => ipcRenderer.invoke('semester:update', id, payload),
    setActive: (id: number) => ipcRenderer.invoke('semester:setActive', id),
    create: (payload: unknown) => ipcRenderer.invoke('semester:create', payload),
    archive: (id: number) => ipcRenderer.invoke('semester:archive', id),
    restore: (id: number) => ipcRenderer.invoke('semester:restore', id),
    getPurgeSummary: (id: number) => ipcRenderer.invoke('semester:getPurgeSummary', id),
    purge: (id: number) => ipcRenderer.invoke('semester:purge', id),
    activateTracking: (id: number, runBackfill?: boolean) =>
      ipcRenderer.invoke('semester:activateTracking', id, runBackfill),
  },

  // Subjects
  subjects: {
    getAll: (semesterId?: number) => ipcRenderer.invoke('subjects:getAll', semesterId),
    getArchived: () => ipcRenderer.invoke('subjects:getArchived'),
    create: (payload: unknown) => ipcRenderer.invoke('subjects:create', payload),
    update: (id: number, payload: unknown) => ipcRenderer.invoke('subjects:update', id, payload),
    delete: (id: number, applyMode?: unknown) =>
      ipcRenderer.invoke('subjects:delete', id, applyMode),
    restore: (id: number) => ipcRenderer.invoke('subjects:restore', id),
    getPurgeSummary: (id: number) => ipcRenderer.invoke('subjects:getPurgeSummary', id),
    purge: (id: number) => ipcRenderer.invoke('subjects:purge', id),
  },

  // Chapters
  chapters: {
    getBySubject: (subjectId: number) => ipcRenderer.invoke('chapters:getBySubject', subjectId),
    getAllForActiveSemester: () => ipcRenderer.invoke('chapters:getAllForActiveSemester'),
    getFocusList: (maxRating?: number) => ipcRenderer.invoke('chapters:getFocusList', maxRating),
    create: (payload: unknown) => ipcRenderer.invoke('chapters:create', payload),
    update: (id: number, payload: unknown) => ipcRenderer.invoke('chapters:update', id, payload),
    setRating: (id: number, rating: number | null) =>
      ipcRenderer.invoke('chapters:setRating', id, rating),
    delete: (id: number) => ipcRenderer.invoke('chapters:delete', id),
  },

  // Grading & Assessments
  grading: {
    getProfiles: () => ipcRenderer.invoke('grading:getProfiles'),
    createProfile: (config: unknown, setAsDefault?: boolean) =>
      ipcRenderer.invoke('grading:createProfile', config, setAsDefault),
    updateProfile: (id: number, config: unknown) =>
      ipcRenderer.invoke('grading:updateProfile', id, config),
    setDefaultProfile: (id: number) => ipcRenderer.invoke('grading:setDefaultProfile', id),
    deleteProfile: (id: number) => ipcRenderer.invoke('grading:deleteProfile', id),
    updateSemesterSnapshot: (semesterId: number, config: unknown, profileId?: number | null) =>
      ipcRenderer.invoke('grading:updateSemesterSnapshot', semesterId, config, profileId),
    getAssessments: (subjectId: number) => ipcRenderer.invoke('grading:getAssessments', subjectId),
    getSemesterAssessments: (semesterId?: number) =>
      ipcRenderer.invoke('grading:getSemesterAssessments', semesterId),
    createAssessment: (payload: unknown) => ipcRenderer.invoke('grading:createAssessment', payload),
    updateAssessment: (id: number, payload: unknown) =>
      ipcRenderer.invoke('grading:updateAssessment', id, payload),
    deleteAssessment: (id: number) => ipcRenderer.invoke('grading:deleteAssessment', id),
    getSummary: () => ipcRenderer.invoke('grading:getSummary'),
    finalizeSemester: (semesterId: number) =>
      ipcRenderer.invoke('grading:finalizeSemester', semesterId),
    unlockSemester: (semesterId: number) =>
      ipcRenderer.invoke('grading:unlockSemester', semesterId),
  },

  // Events & Tasks
  events: {
    getAll: () => ipcRenderer.invoke('events:getAll'),
    getByDate: (date: string) => ipcRenderer.invoke('events:getByDate', date),
    getByMonth: (year: number, month: number) => ipcRenderer.invoke('events:getByMonth', year, month),
    create: (payload: unknown) => ipcRenderer.invoke('events:create', payload),
    update: (id: number, payload: unknown) => ipcRenderer.invoke('events:update', id, payload),
    toggleComplete: (id: number) => ipcRenderer.invoke('events:toggleComplete', id),
    delete: (id: number) => ipcRenderer.invoke('events:delete', id),
  },
  tasks: {
    getAll: () => ipcRenderer.invoke('tasks:getAll'),
    create: (payload: unknown) => ipcRenderer.invoke('tasks:create', payload),
    update: (id: number, payload: unknown) => ipcRenderer.invoke('tasks:update', id, payload),
    toggleStatus: (id: number) => ipcRenderer.invoke('tasks:toggleStatus', id),
    delete: (id: number) => ipcRenderer.invoke('tasks:delete', id),
  },

  // Condonation & Attendance Adjustments
  condonation: {
    getAll: (subjectId?: number) => ipcRenderer.invoke('condonation:getAll', subjectId),
    getAudit: (subjectId?: number) => ipcRenderer.invoke('condonation:getAudit', subjectId),
    create: (payload: unknown) => ipcRenderer.invoke('condonation:create', payload),
    update: (id: number, payload: unknown) => ipcRenderer.invoke('condonation:update', id, payload),
    decide: (id: number, payload: unknown) => ipcRenderer.invoke('condonation:decide', id, payload),
    delete: (id: number) => ipcRenderer.invoke('condonation:delete', id),
    updatePolicy: (semesterId: number, payload: unknown) =>
      ipcRenderer.invoke('condonation:updatePolicy', semesterId, payload),
  },

  // Notes
  notes: {
    list: (filter?: unknown) => ipcRenderer.invoke('notes:list', filter),
    get: (id: number) => ipcRenderer.invoke('notes:get', id),
    search: (query: string, filter?: unknown) => ipcRenderer.invoke('notes:search', query, filter),
    create: (payload?: unknown) => ipcRenderer.invoke('notes:create', payload),
    update: (id: number, payload: unknown) => ipcRenderer.invoke('notes:update', id, payload),
    archive: (id: number) => ipcRenderer.invoke('notes:archive', id),
    restore: (id: number) => ipcRenderer.invoke('notes:restore', id),
    delete: (id: number) => ipcRenderer.invoke('notes:delete', id),
    getSubjectCounts: (subjectId: number) => ipcRenderer.invoke('notes:getSubjectCounts', subjectId),
    openExternalLink: (url: string) => ipcRenderer.invoke('notes:openExternalLink', url),
  },

  // Timetable
  timetable: {
    getAll: () => ipcRenderer.invoke('timetable:getAll'),
    getByDay: (day: string) => ipcRenderer.invoke('timetable:getByDay', day),
    getEffectiveForDate: (date: string) => ipcRenderer.invoke('timetable:getEffectiveForDate', date),
    create: (payload: unknown) => ipcRenderer.invoke('timetable:create', payload),
    update: (id: number, payload: unknown, applyMode?: unknown) =>
      ipcRenderer.invoke('timetable:update', id, payload, applyMode),
    delete: (id: number, applyMode?: unknown) =>
      ipcRenderer.invoke('timetable:delete', id, applyMode),
    duplicate: (id: number) => ipcRenderer.invoke('timetable:duplicate', id),
    copyDay: (from: string, to: string) => ipcRenderer.invoke('timetable:copyDay', from, to),
  },

  // Dated Class Occurrences (extra & rescheduled)
  occurrences: {
    getAll: () => ipcRenderer.invoke('occurrences:getAll'),
    getByDate: (date: string) => ipcRenderer.invoke('occurrences:getByDate', date),
    create: (payload: unknown) => ipcRenderer.invoke('occurrences:create', payload),
    delete: (id: number, mode?: unknown) => ipcRenderer.invoke('occurrences:delete', id, mode),
  },

  // Attendance
  attendance: {
    getByDate: (date: string) => ipcRenderer.invoke('attendance:getByDate', date),
    getByRange: (start: string, end: string) =>
      ipcRenderer.invoke('attendance:getByRange', start, end),
    updateStatus: (slotId: number, date: string, status: string) =>
      ipcRenderer.invoke('attendance:updateStatus', slotId, date, status),
    deleteRecord: (slotId: number, date: string) =>
      ipcRenderer.invoke('attendance:deleteRecord', slotId, date),
    updateOccurrenceStatus: (occurrenceId: number, date: string, status: string) =>
      ipcRenderer.invoke('attendance:updateOccurrenceStatus', occurrenceId, date, status),
    deleteOccurrenceRecord: (occurrenceId: number, date: string) =>
      ipcRenderer.invoke('attendance:deleteOccurrenceRecord', occurrenceId, date),
    markDay: (date: string, status: string) =>
      ipcRenderer.invoke('attendance:markDay', date, status),
    getSubjectStats: () => ipcRenderer.invoke('attendance:getSubjectStats'),
    getOverallStats: () => ipcRenderer.invoke('attendance:getOverallStats'),
    getCalendarMonth: (year: number, month: number) =>
      ipcRenderer.invoke('attendance:getCalendarMonth', year, month),
    getHistory: (limit: number, offset: number) =>
      ipcRenderer.invoke('attendance:getHistory', limit, offset),
    sync: () => ipcRenderer.invoke('attendance:sync'),
    onAutoUpdated: (cb: (payload: { markedCount: number }) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, payload: { markedCount: number }) => {
        cb(payload)
      }
      ipcRenderer.on('attendance:auto-updated', listener)
      return () => {
        ipcRenderer.removeListener('attendance:auto-updated', listener)
      }
    },
  },

  // Holidays
  holidays: {
    getAll: () => ipcRenderer.invoke('holidays:getAll'),
    previewImpact: (payload: unknown) => ipcRenderer.invoke('holidays:previewImpact', payload),
    create: (payload: unknown) => ipcRenderer.invoke('holidays:create', payload),
    update: (id: number, payload: unknown) => ipcRenderer.invoke('holidays:update', id, payload),
    delete: (id: number, options?: unknown) => ipcRenderer.invoke('holidays:delete', id, options),
    rebackfillRange: (startDate: string, endDate: string) =>
      ipcRenderer.invoke('holidays:rebackfillRange', startDate, endDate),
    isHoliday: (date: string) => ipcRenderer.invoke('holidays:isHoliday', date),
  },

  // Misc
  backups: {
    list: () => ipcRenderer.invoke('backups:list'),
    restore: (filename: string) => ipcRenderer.invoke('backups:restore', filename),
    openFolder: () => ipcRenderer.invoke('backups:openFolder'),
  },
  settings: {
    getTheme: () => ipcRenderer.invoke('settings:getTheme'),
    setTheme: (theme: string) => ipcRenderer.invoke('settings:setTheme', theme),
  },
  data: {
    export: (semesterId?: number) => ipcRenderer.invoke('data:export', semesterId),
    importTemplate: (data: unknown) => ipcRenderer.invoke('data:importTemplate', data),
  },
  app: {
    getVersion: () => ipcRenderer.invoke('app:getVersion'),
  },
})
