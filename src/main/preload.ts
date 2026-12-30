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
  },

  // Subjects
  subjects: {
    getAll: () => ipcRenderer.invoke('subjects:getAll'),
    create: (payload: unknown) => ipcRenderer.invoke('subjects:create', payload),
    update: (id: number, payload: unknown) => ipcRenderer.invoke('subjects:update', id, payload),
    delete: (id: number) => ipcRenderer.invoke('subjects:delete', id),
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

  // Timetable
  timetable: {
    getAll: () => ipcRenderer.invoke('timetable:getAll'),
    getByDay: (day: string) => ipcRenderer.invoke('timetable:getByDay', day),
    create: (payload: unknown) => ipcRenderer.invoke('timetable:create', payload),
    update: (id: number, payload: unknown) => ipcRenderer.invoke('timetable:update', id, payload),
    delete: (id: number) => ipcRenderer.invoke('timetable:delete', id),
    duplicate: (id: number) => ipcRenderer.invoke('timetable:duplicate', id),
    copyDay: (from: string, to: string) => ipcRenderer.invoke('timetable:copyDay', from, to),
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
    create: (payload: unknown) => ipcRenderer.invoke('holidays:create', payload),
    update: (id: number, payload: unknown) => ipcRenderer.invoke('holidays:update', id, payload),
    delete: (id: number) => ipcRenderer.invoke('holidays:delete', id),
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
    export: () => ipcRenderer.invoke('data:export'),
    importTemplate: (data: unknown) => ipcRenderer.invoke('data:importTemplate', data),
  },
  app: {
    getVersion: () => ipcRenderer.invoke('app:getVersion'),
  },
})
