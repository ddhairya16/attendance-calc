import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

export const ROOT_DIR = path.resolve(__dirname, '../../..')
export const DIST_MAIN_DIR = path.join(ROOT_DIR, 'dist', 'main')

const require = createRequire(import.meta.url)
const Module = require('node:module')

let currentUserDataDir = os.tmpdir()
const ipcHandlers = new Map()
let mockInstalled = false

export function installElectronMock() {
  if (mockInstalled) return
  mockInstalled = true

  const electronMock = {
    app: {
      getPath(name) {
        if (name === 'userData') return currentUserDataDir
        return os.tmpdir()
      },
      getVersion() {
        return '1.0.0-test'
      },
    },
    ipcMain: {
      handle(channel, handler) {
        ipcHandlers.set(channel, handler)
      },
      removeHandler(channel) {
        ipcHandlers.delete(channel)
      },
    },
    shell: {
      openPath() {
        return Promise.resolve('')
      },
    },
    dialog: {
      showErrorBox() {},
    },
  }

  const origLoad = Module._load
  Module._load = function patchedLoad(request, parent, isMain) {
    if (request === 'electron') {
      return electronMock
    }
    return origLoad.call(this, request, parent, isMain)
  }
}

export function loadDistMain(relPath) {
  installElectronMock()
  return require(path.join(DIST_MAIN_DIR, relPath))
}

export function registerAllIpcHandlers() {
  ipcHandlers.clear()
  const { registerSemesterHandlers } = loadDistMain('main/ipc/semester.js')
  const { registerSubjectHandlers } = loadDistMain('main/ipc/subjects.js')
  const { registerTimetableHandlers } = loadDistMain('main/ipc/timetable.js')
  const { registerOccurrenceHandlers } = loadDistMain('main/ipc/occurrences.js')
  const { registerAttendanceHandlers } = loadDistMain('main/ipc/attendance.js')
  const { registerHolidayHandlers } = loadDistMain('main/ipc/holidays.js')
  const { registerChapterHandlers } = loadDistMain('main/ipc/chapters.js')
  const { registerGradingHandlers } = loadDistMain('main/ipc/grading.js')
  const { registerPlannerHandlers } = loadDistMain('main/ipc/planner.js')
  const { registerCondonationHandlers } = loadDistMain('main/ipc/condonation.js')
  const { registerNotesHandlers } = loadDistMain('main/ipc/notes.js')
  const { registerMiscHandlers } = loadDistMain('main/ipc/misc.js')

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
}

export async function invokeIpc(channel, ...args) {
  const handler = ipcHandlers.get(channel)
  if (!handler) {
    throw new Error(`No IPC handler registered for channel: ${channel}`)
  }
  return await handler({}, ...args)
}

export function resolveElectronExecutable() {
  const pathTxt = path.join(ROOT_DIR, 'node_modules', 'electron', 'path.txt')
  if (fs.existsSync(pathTxt)) {
    const relBin = fs.readFileSync(pathTxt, 'utf8').trim()
    if (relBin) {
      const candidate = path.join(ROOT_DIR, 'node_modules', 'electron', 'dist', relBin)
      if (fs.existsSync(candidate)) {
        return candidate
      }
    }
  }
  const fallbackName =
    process.platform === 'darwin'
      ? path.join('Electron.app', 'Contents', 'MacOS', 'Electron')
      : process.platform === 'win32'
      ? 'electron.exe'
      : 'electron'
  return path.join(ROOT_DIR, 'node_modules', 'electron', 'dist', fallbackName)
}

export function setUserDataDir(dir) {
  currentUserDataDir = dir
}

export function removeDirSafe(dir) {
  if (dir && fs.existsSync(dir)) {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

export async function withTempAppDb(fn, { migrate = true } = {}) {
  installElectronMock()
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'att-electron-test-'))
  setUserDataDir(tempDir)

  const databaseMod = loadDistMain('main/db/database.js')
  const migrationsMod = loadDistMain('main/db/migrations.js')
  registerAllIpcHandlers()

  let db = databaseMod.initDb()
  if (migrate) {
    migrationsMod.runMigrations(db)
  }

  try {
    return await fn({
      userDataDir: tempDir,
      db,
      getDb: databaseMod.getDb,
      getDbPath: databaseMod.getDbPath,
      initDb: databaseMod.initDb,
      closeDb: databaseMod.closeDb,
      getSchemaVersion: databaseMod.getSchemaVersion,
      checkIntegrity: databaseMod.checkIntegrity,
      invoke: invokeIpc,
    })
  } finally {
    try {
      databaseMod.closeDb()
    } catch {
      // Ignore close errors during cleanup
    }
    removeDirSafe(tempDir)
  }
}

const tests = []

export function test(name, fn) {
  tests.push({ name, fn })
}

export async function runSuite(suiteName) {
  let passed = 0
  let failed = 0
  console.log(`\n=== ${suiteName} (${tests.length} tests) ===`)
  for (const t of tests) {
    try {
      await t.fn()
      passed++
      console.log(`  PASS  ${t.name}`)
    } catch (err) {
      failed++
      console.error(`  FAIL  ${t.name}`)
      console.error(err && err.stack ? err.stack : String(err))
    }
  }
  console.log(`--- ${suiteName}: ${passed} passed, ${failed} failed ---`)
  if (failed > 0) {
    process.exitCode = 1
  }
  return { passed, failed }
}
