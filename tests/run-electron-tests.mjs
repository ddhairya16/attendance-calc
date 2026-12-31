import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { resolveElectronExecutable } from './electron/helpers/electronHarness.mjs'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const ROOT_DIR = path.resolve(__dirname, '..')

const ELECTRON_EXE = resolveElectronExecutable()

const DIST_MAIN_ENTRY = path.join(ROOT_DIR, 'dist', 'main', 'main', 'index.js')
const DIST_RENDERER_HTML = path.join(ROOT_DIR, 'dist', 'renderer', 'index.html')

if (!fs.existsSync(ELECTRON_EXE)) {
  console.error(`Electron executable not found at: ${ELECTRON_EXE}`)
  process.exit(1)
}

if (!fs.existsSync(DIST_MAIN_ENTRY)) {
  console.error(`Compiled main build not found at: ${DIST_MAIN_ENTRY}. Run "npm run build:electron" first.`)
  process.exit(1)
}

if (!fs.existsSync(DIST_RENDERER_HTML)) {
  console.error(`Compiled renderer build not found at: ${DIST_RENDERER_HTML}. Run "npm run build:vite" first.`)
  process.exit(1)
}

const TEST_FILES = [
  'tests/electron/migrations.test.mjs',
  'tests/electron/appParity.test.mjs',
  'tests/electron/crashRecovery.test.mjs',
  'tests/electron/subjectSemesterArchival.test.mjs',
  'tests/electron/timetableVersioning.test.mjs',
  'tests/electron/backupRecovery.test.mjs',
  'tests/electron/occurrencesAndRequirements.test.mjs',
  'tests/electron/gradingAndProfiles.test.mjs',
  'tests/electron/holidayAndMidSemester.test.mjs',
  'tests/electron/plannerAndCalendar.test.mjs',
  'tests/electron/condonationAndDashboard.test.mjs',
  'tests/electron/notes.test.mjs',
  'tests/electron/electronSmoke.test.mjs',
]

let totalPassed = 0
let totalFailed = 0
let suiteFailures = 0

for (const relTestFile of TEST_FILES) {
  const absTestFile = path.join(ROOT_DIR, relTestFile)
  const res = spawnSync(ELECTRON_EXE, [absTestFile], {
    cwd: ROOT_DIR,
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: '1',
    },
    encoding: 'utf8',
    timeout: 60000,
  })

  if (res.stdout) process.stdout.write(res.stdout)
  if (res.stderr) process.stderr.write(res.stderr)

  const summaryMatch = (res.stdout || '').match(/---\s+.+?:\s+(\d+)\s+passed,\s+(\d+)\s+failed\s+---/)
  if (summaryMatch) {
    totalPassed += Number(summaryMatch[1])
    totalFailed += Number(summaryMatch[2])
  }

  if (res.error) {
    console.error(`Failed to execute ${relTestFile}:`, res.error)
    suiteFailures++
  } else if (res.status !== 0) {
    suiteFailures++
  }
}

console.log(
  `\n========================================\nElectron Suite Total: ${totalPassed} passed, ${totalFailed} failed (${TEST_FILES.length} files, ${suiteFailures} suite failure(s))\n========================================`
)

if (totalFailed > 0 || suiteFailures > 0) {
  process.exit(1)
}
