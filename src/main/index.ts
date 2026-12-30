import { app, BrowserWindow, ipcMain, Menu, powerMonitor } from 'electron'
import net from 'net'
import path from 'path'
import { closeDb, initDb } from './db/database'
import { runMigrations } from './db/migrations'
import { createBackup } from './db/backup'
import { runAutoAttendance } from './services/attendanceEngine'
import { toLocalDateStr } from '../shared/dateUtils'
import { registerSemesterHandlers } from './ipc/semester'
import { registerSubjectHandlers } from './ipc/subjects'
import { registerTimetableHandlers } from './ipc/timetable'
import { registerAttendanceHandlers } from './ipc/attendance'
import { registerHolidayHandlers } from './ipc/holidays'
import { registerChapterHandlers } from './ipc/chapters'
import { registerMiscHandlers } from './ipc/misc'

const PRELOAD_PATH = path.join(__dirname, 'preload.js')
const RENDERER_HTML_PATH = path.join(__dirname, '../../renderer/index.html')
const DEV_SERVER_URL = 'http://localhost:5173'
const FOCUS_DEBOUNCE_MS = 60_000
const SYNC_INTERVAL_MS = 5 * 60 * 1000

let lastSyncAt = 0
let lastKnownDate = toLocalDateStr(new Date())
let syncTimer: ReturnType<typeof setInterval> | null = null

function isViteDevServerRunning(): Promise<boolean> {
  if (app.isPackaged) return Promise.resolve(false)
  if (process.env.NODE_ENV === 'production') return Promise.resolve(false)

  return new Promise((resolve) => {
    const socket = net.createConnection({ host: '127.0.0.1', port: 5173 })
    const done = (result: boolean) => {
      socket.removeAllListeners()
      socket.destroy()
      resolve(result)
    }
    socket.setTimeout(300)
    socket.once('connect', () => done(true))
    socket.once('timeout', () => done(false))
    socket.once('error', () => done(false))
  })
}

function syncAutoAttendance(force: boolean): void {
  const nowMs = Date.now()
  const todayStr = toLocalDateStr(new Date())
  const dateRolledOver = todayStr !== lastKnownDate

  if (!force && !dateRolledOver && nowMs - lastSyncAt < FOCUS_DEBOUNCE_MS) {
    return
  }

  lastSyncAt = nowMs
  lastKnownDate = todayStr

  try {
    const { markedCount } = runAutoAttendance()
    if (markedCount > 0 || dateRolledOver) {
      for (const win of BrowserWindow.getAllWindows()) {
        if (!win.isDestroyed()) {
          win.webContents.send('attendance:auto-updated', { markedCount })
        }
      }
    }
  } catch (err) {
    console.error('[auto-attendance] Sync error:', err)
  }
}

async function createWindow(): Promise<BrowserWindow> {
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

  // Show window only when fully ready — avoids white flash
  win.once('ready-to-show', () => {
    if (!win.isDestroyed()) win.show()
  })

  // Fallback so the window never remains permanently hidden if load fails
  win.webContents.on('did-fail-load', (_e, errorCode, errorDesc, validatedURL) => {
    console.error(`[window] Failed to load ${validatedURL}: (${errorCode}) ${errorDesc}`)
    if (!win.isDestroyed() && !win.isVisible()) {
      win.show()
    }
  })

  const useDevServer = await isViteDevServerRunning()
  if (useDevServer) {
    await win.loadURL(DEV_SERVER_URL)
    win.webContents.openDevTools()
  } else {
    await win.loadFile(RENDERER_HTML_PATH)
  }

  // Check for missed classes / date rollover when window regains focus (debounced)
  win.on('focus', () => {
    syncAutoAttendance(false)
  })

  return win
}

app.whenReady().then(async () => {
  // 1. Initialize database and run schema migrations (idempotent)
  initDb()
  runMigrations()

  // 2. Create consistent online backup before modifying records
  await createBackup()

  // 3. Register ALL IPC handlers BEFORE creating the window
  registerSemesterHandlers()
  registerSubjectHandlers()
  registerTimetableHandlers()
  registerAttendanceHandlers()
  registerHolidayHandlers()
  registerChapterHandlers()
  registerMiscHandlers()
  ipcMain.handle('app:getVersion', () => app.getVersion())

  // 4. Auto-mark attendance for lectures that ended while app was closed
  try {
    const { markedCount } = runAutoAttendance()
    lastSyncAt = Date.now()
    lastKnownDate = toLocalDateStr(new Date())
    console.log(`[auto-attendance] Marked ${markedCount} lecture(s) as present`)
  } catch (err) {
    console.error('[auto-attendance] Error:', err)
  }

  // 5. Disable default application menu to prevent random input freezes on Windows
  Menu.setApplicationMenu(null)

  // 6. Create the window
  await createWindow()

  // 7. Re-sync auto-attendance on system resume and periodically while open
  powerMonitor.on('resume', () => {
    syncAutoAttendance(true)
  })

  syncTimer = setInterval(() => {
    syncAutoAttendance(true)
  }, SYNC_INTERVAL_MS)
})

app.on('will-quit', () => {
  if (syncTimer) {
    clearInterval(syncTimer)
    syncTimer = null
  }
  closeDb()
})

app.on('window-all-closed', () => {
  app.quit()
})

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    void createWindow().catch((err) => console.error('[window] Create error:', err))
  }
})
