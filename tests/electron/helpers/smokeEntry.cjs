const path = require('node:path')
const { app } = require('electron')

const userDataDir = process.env.ATT_TEST_USERDATA
if (!userDataDir) {
  console.error('ATT_TEST_USERDATA env var is required')
  app.exit(1)
}

app.setPath('userData', userDataDir)

const consoleErrors = []
const pageFailures = []

const timeout = setTimeout(() => {
  console.error('Smoke test timed out after 20000ms')
  app.exit(1)
}, 20000)
timeout.unref()

app.on('browser-window-created', (_event, win) => {
  // Keep BrowserWindow hidden throughout automated smoke test
  win.show = () => {}

  win.webContents.on('console-message', (_e, level, message, line, sourceId) => {
    if (level >= 3) {
      consoleErrors.push(`[console error] ${message} (${sourceId}:${line})`)
    }
  })

  win.webContents.on('did-fail-load', (_e, errorCode, errorDesc, validatedURL) => {
    pageFailures.push(`did-fail-load (${errorCode}): ${errorDesc} at ${validatedURL}`)
  })

  win.webContents.on('render-process-gone', (_e, details) => {
    pageFailures.push(`render-process-gone: ${details.reason}`)
  })

  win.webContents.on('dom-ready', () => {
    win.webContents
      .executeJavaScript(
        `window.__smokeErrors = [];
         window.addEventListener('error', (e) => window.__smokeErrors.push(e.message || 'error'));
         window.addEventListener('unhandledrejection', (e) => window.__smokeErrors.push(String(e.reason)));`
      )
      .catch(() => {})
  })

  win.webContents.on('did-finish-load', async () => {
    try {
      // Allow React mount and initial IPC effects to settle
      await new Promise((r) => setTimeout(r, 250))

      const result = await win.webContents.executeJavaScript(`(async () => {
        const api = window.api;
        const namespaces = api ? Object.keys(api).sort() : [];
        const sandboxed = typeof window.require === 'undefined' && typeof window.process === 'undefined';
        const rootLen = document.getElementById('root') ? document.getElementById('root').innerHTML.length : 0;

        const version = await api.app.getVersion();
        const setupBefore = await api.semester.isSetup();
        const sem = await api.semester.setup({
          semesterName: 'Smoke Sem',
          startDate: '2025-01-01',
          endDate: '2025-06-01',
          requirement: 75,
          workingDays: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
        });
        const setupAfter = await api.semester.isSetup();
        const sub = await api.subjects.create({
          name: 'Smoke Subject',
          has_lecture: true,
          has_practical: false,
          has_tutorial: false,
        });
        const subjects = await api.subjects.getAll();
        const overall = await api.attendance.getOverallStats();
        await api.settings.setTheme('dark');
        const theme = await api.settings.getTheme();

        window.__xssExecuted = false;
        const createdNote = await api.notes.create({
          title: 'Smoke Note',
          content: '# Heading\\n\\n<script>window.__xssExecuted = true;</script>\\n\\n[bad](javascript:alert(1))',
          subject_id: sub.id,
        });
        const foundNotes = await api.notes.search('Smoke Note');

        // Navigate UI to Notes library & Note editor in real BrowserWindow
        window.dispatchEvent(new CustomEvent('attendance-changed'));
        window.location.hash = '#/notes';
        let notesUiText = '';
        for (let i = 0; i < 20; i++) {
          await new Promise((r) => setTimeout(r, 100));
          notesUiText = document.body.innerText || '';
          if (notesUiText.includes('Smoke Note')) break;
        }
        window.location.hash = '#/notes/' + createdNote.id;
        for (let i = 0; i < 20; i++) {
          await new Promise((r) => setTimeout(r, 100));
          if ((document.body.innerText || '').includes('Heading')) break;
        }

        return {
          namespaces,
          sandboxed,
          rootLen,
          version,
          setupBefore,
          setupAfter,
          semId: sem.id,
          subId: sub.id,
          subjectsCount: subjects.length,
          subjectName: subjects[0] && subjects[0].name,
          overallPct: overall && overall.percentage,
          theme,
          noteId: createdNote.id,
          noteSearchCount: foundNotes.length,
          notesUiRendered: notesUiText.includes('Smoke Note'),
          xssExecuted: window.__xssExecuted === true,
          pageErrors: window.__smokeErrors || [],
        };
      })()`)

      const payload = {
        ...result,
        consoleErrors,
        pageFailures,
      }
      console.log('SMOKE_RESULT:' + JSON.stringify(payload))
      clearTimeout(timeout)
      app.exit(0)
    } catch (err) {
      console.error('Smoke execution error:', err && err.stack ? err.stack : String(err))
      clearTimeout(timeout)
      app.exit(1)
    }
  })
})

// Boot the real compiled main process entry
require(path.resolve(__dirname, '../../../dist/main/main/index.js'))
