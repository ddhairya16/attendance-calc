import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  ROOT_DIR,
  removeDirSafe,
  resolveElectronExecutable,
  runSuite,
  test,
} from './helpers/electronHarness.mjs'

const ELECTRON_EXE = resolveElectronExecutable()
const SMOKE_ENTRY = path.join(ROOT_DIR, 'tests', 'electron', 'helpers', 'smokeEntry.cjs')

test('launches real hidden BrowserWindow with sandbox/contextIsolation, verifies window.api, IPC round-trip, and zero errors', () => {
  const tempUserData = fs.mkdtempSync(path.join(os.tmpdir(), 'att-smoke-userdata-'))
  try {
    const childEnv = { ...process.env }
    delete childEnv.ELECTRON_RUN_AS_NODE
    childEnv.NODE_ENV = 'production'
    childEnv.ATT_TEST_USERDATA = tempUserData

    const res = spawnSync(ELECTRON_EXE, [SMOKE_ENTRY], {
      cwd: ROOT_DIR,
      env: childEnv,
      encoding: 'utf8',
      timeout: 25000,
    })

    if (res.error) throw res.error
    assert.equal(
      res.status,
      0,
      `Electron smoke process exited with ${res.status}.\nSTDOUT:\n${res.stdout}\nSTDERR:\n${res.stderr}`
    )

    const markerLine = (res.stdout || '')
      .split(/\r?\n/)
      .find((line) => line.startsWith('SMOKE_RESULT:'))
    assert.ok(markerLine, `Missing SMOKE_RESULT marker.\nSTDOUT:\n${res.stdout}\nSTDERR:\n${res.stderr}`)

    const result = JSON.parse(markerLine.slice('SMOKE_RESULT:'.length))

    assert.equal(result.sandboxed, true, 'Renderer must run with sandbox: true and nodeIntegration: false')
    assert.ok(result.rootLen > 0, 'Renderer #root should render non-empty UI')
    assert.deepEqual(result.namespaces, [
      'app',
      'attendance',
      'backups',
      'chapters',
      'condonation',
      'data',
      'events',
      'grading',
      'holidays',
      'notes',
      'occurrences',
      'semester',
      'settings',
      'subjects',
      'tasks',
      'timetable',
    ])
    assert.equal(typeof result.version, 'string')
    assert.equal(result.setupBefore, false)
    assert.equal(result.setupAfter, true)
    assert.ok(result.semId > 0)
    assert.ok(result.subId > 0)
    assert.equal(result.subjectsCount, 1)
    assert.equal(result.subjectName, 'Smoke Subject')
    assert.equal(result.overallPct, 100)
    assert.equal(result.theme, 'dark')
    assert.ok(result.noteId > 0)
    assert.equal(result.noteSearchCount, 1)
    assert.equal(result.notesUiRendered, true)
    assert.equal(result.xssExecuted, false)
    assert.deepEqual(result.consoleErrors, [], `Unexpected console errors: ${JSON.stringify(result.consoleErrors)}`)
    assert.deepEqual(result.pageErrors, [], `Unexpected page errors: ${JSON.stringify(result.pageErrors)}`)
    assert.deepEqual(result.pageFailures, [], `Unexpected page failures: ${JSON.stringify(result.pageFailures)}`)
  } finally {
    removeDirSafe(tempUserData)
  }
})

await runSuite('Electron BrowserWindow Smoke Suite')
