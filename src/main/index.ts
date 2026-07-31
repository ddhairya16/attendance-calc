import { app, BrowserWindow, ipcMain, Menu } from 'electron'
import path from 'path'
import { initDb } from './db/database'
import { runMigrations } from './db/migrations'
import { createBackup } from './db/backup'
import { runAutoAttendance } from './services/attendanceEngine'
import { registerSemesterHandlers } from './ipc/semester'
import { registerSubjectHandlers } from './ipc/subjects'
import { registerTimetableHandlers } from './ipc/timetable'
import { registerAttendanceHandlers } from './ipc/attendance'
import { registerHolidayHandlers } from './ipc/holidays'
import { registerMiscHandlers } from './ipc/misc'

const isDev = process.env.NODE_ENV === 'development' || !app.isPackaged

// Preload script is always in the same dist/main directory as this file
// In dev: dist/main/preload.js (compiled by tsc)
// In prod: inside asar at dist/main/preload.js
const PRELOAD_PATH = path.join(__dirname, 'preload.js')

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 900,
    minHeight: 600,
    webPreferences: {
      preload: PRELOAD_PATH,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false, // needed for better-sqlite3 via preload
    },
    backgroundColor: '#ffffff',
    show: false, // show after ready-to-show to avoid flash
    title: 'Attendance Tracker',
    autoHideMenuBar: true,
  })

  if (isDev) {
    win.loadURL('http://localhost:5173')
    win.webContents.openDevTools()
  } else {
    win.loadFile(path.join(__dirname, '../../renderer/index.html'))
  }

  // Show window only when fully ready — avoids white flash
  win.once('ready-to-show', () => {
    win.show()
  })

  return win
}

app.whenReady().then(() => {
  // 1. Initialize database
  initDb()

  // 2. Run schema migrations (idempotent)
  runMigrations()

  // 3. Create backup before doing anything else
  createBackup()

  // 4. Auto-mark attendance for lectures that ended while app was closed
  try {
    const { markedCount } = runAutoAttendance()
    console.log(`[auto-attendance] Marked ${markedCount} lecture(s) as present`)
  } catch (err) {
    console.error('[auto-attendance] Error:', err)
  }

  // 5. Register all IPC handlers
  registerSemesterHandlers()
  registerSubjectHandlers()
  registerTimetableHandlers()
  registerAttendanceHandlers()
  registerHolidayHandlers()
  registerMiscHandlers()

  // 6. Disable default application menu to prevent random input freezes on Windows
  // (when autoHideMenuBar is true, pressing Alt traps keyboard focus in the hidden menu)
  Menu.setApplicationMenu(null)

  // 7. Create the window
  createWindow()

  // Handle app:getAutoMarkedCount from renderer
  ipcMain.handle('app:getVersion', () => app.getVersion())
})

app.on('window-all-closed', () => {
  app.quit()
})

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    createWindow()
  }
})
