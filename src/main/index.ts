import { app, BrowserWindow, dialog, ipcMain, Menu, powerMonitor, session } from 'electron'
import net from 'net'
import path from 'path'
import { fileURLToPath, pathToFileURL } from 'url'
import { closeDb, getDb, getSchemaVersion, initDb, isDbMaintenanceLocked } from './db/database'
import {
  CURRENT_SCHEMA_VERSION,
  IncompatibleDatabaseVersionError,
  runMigrations,
} from './db/migrations'
import { createBackup, createPreMigrationBackup, recoverPendingRestore } from './db/backup'
import { runAutoAttendance } from './services/attendanceEngine'
import { toLocalDateStr } from '../shared/dateUtils'
import { registerSemesterHandlers } from './ipc/semester'
import { registerSubjectHandlers } from './ipc/subjects'
import { registerTimetableHandlers } from './ipc/timetable'
import { registerOccurrenceHandlers } from './ipc/occurrences'
import { registerAttendanceHandlers } from './ipc/attendance'
import { registerHolidayHandlers } from './ipc/holidays'
import { registerChapterHandlers } from './ipc/chapters'
import { registerGradingHandlers } from './ipc/grading'
import { registerPlannerHandlers } from './ipc/planner'
import { registerCondonationHandlers } from './ipc/condonation'
import { registerNotesHandlers } from './ipc/notes'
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
  if (isDbMaintenanceLocked()) {
    return
  }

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

function getSavedTheme(): 'light' | 'dark' {
  try {
    const row = getDb()
      .prepare(`SELECT value FROM app_meta WHERE key = 'theme'`)
      .get() as { value: string } | undefined
    return row?.value === 'dark' ? 'dark' : 'light'
  } catch {
    return 'light'
  }
}

async function createWindow(): Promise<BrowserWindow> {
  const theme = getSavedTheme()
  const backgroundColor = theme === 'dark' ? '#0b0d12' : '#f8fafc'

  const win = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 900,
    minHeight: 600,
    webPreferences: {
      preload: PRELOAD_PATH,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
    backgroundColor,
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
  const resolvedRendererHtml = path.resolve(RENDERER_HTML_PATH)

  // Deny popups and unexpected external navigations
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-prevent-unload', (event) => {
    const choice = dialog.showMessageBoxSync(win, {
      type: 'warning',
      buttons: ['Leave & Discard Unsaved Changes', 'Stay'],
      defaultId: 1,
      cancelId: 1,
      title: 'Unsaved Note Changes',
      message: 'You have unsaved changes in your note.',
      detail: 'If you close now, unsaved edits will be lost.',
    })
    if (choice === 0) {
      event.preventDefault()
    }
  })
  win.webContents.on('will-navigate', (event, targetUrl) => {
    try {
      const parsed = new URL(targetUrl)
      if (useDevServer) {
        if (parsed.origin === DEV_SERVER_URL) return
      } else if (
        parsed.protocol === 'file:' &&
        path.resolve(fileURLToPath(parsed)) === resolvedRendererHtml
      ) {
        return
      }
    } catch {
      // Malformed URL — deny navigation below
    }
    event.preventDefault()
  })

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
  // 1. Recover any interrupted restore, initialize database, snapshot before migrating, and run migrations
  try {
    const recovery = recoverPendingRestore()
    if (recovery.recovered) {
      console.warn(`[backup] Startup recovery executed: ${recovery.action}`)
    }
    initDb()
    const currentVersion = getSchemaVersion()
    if (currentVersion > CURRENT_SCHEMA_VERSION) {
      throw new IncompatibleDatabaseVersionError(currentVersion, CURRENT_SCHEMA_VERSION)
    }
    if (currentVersion < CURRENT_SCHEMA_VERSION) {
      await createPreMigrationBackup(currentVersion)
    }
    runMigrations()

    // 2. Create consistent online backup before modifying records
    await createBackup()
  } catch (err) {
    console.error('[startup] Fatal database error:', err)
    const message =
      err instanceof IncompatibleDatabaseVersionError
        ? err.message
        : `Failed to initialize or migrate the database.\n\n${
            err instanceof Error ? err.message : String(err)
          }`
    dialog.showErrorBox('Database Initialization Error', message)
    closeDb()
    app.quit()
    return
  }

  // 3. Register ALL IPC handlers BEFORE creating the window
  registerSemesterHandlers()
  registerSubjectHandlers()
  registerTimetableHandlers()
  registerOccurrenceHandlers()
  registerAttendanceHandlers()
  registerHolidayHandlers()
  registerChapterHandlers()
  registerGradingHandlers()
  registerPlannerHandlers()
  registerCondonationHandlers()
  registerNotesHandlers()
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

  // 5. Restrict default session browser permissions and keep macOS Edit/App shortcuts intact
  session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) => {
    callback(false)
  })
  session.defaultSession.setPermissionCheckHandler(() => false)

  if (process.platform === 'darwin') {
    Menu.setApplicationMenu(
      Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }, { role: 'windowMenu' }])
    )
  } else {
    Menu.setApplicationMenu(null)
  }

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
