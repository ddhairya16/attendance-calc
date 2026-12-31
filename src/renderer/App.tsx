import React, { useEffect, useState, useCallback, useRef } from 'react'
import { HashRouter, Routes, Route, Navigate } from 'react-router-dom'
import Layout from './components/Layout'
import ErrorBoundary from './components/ErrorBoundary'
import { NavigationGuardProvider } from './contexts/NavigationGuardContext'
import { ToastContainer, toast } from './components/Toast'
import { IconAlertTriangle, IconRefresh } from './components/Icons'
import Dashboard from './pages/Dashboard'
import AcademicsPage from './pages/Academics'
import SubjectDetail from './pages/SubjectDetail'
import NotesPage from './pages/Notes'
import NoteEditorPage from './pages/NoteEditor'
import CalendarPage from './pages/Calendar'
import TasksRevisionPage from './pages/TasksRevision'
import SettingsPage from './pages/Settings'
import SetupWizard from './pages/SetupWizard'
import { setupUndoRedoListeners } from './utils/undoRedo'

const CLIENT_SYNC_THROTTLE_MS = 60_000

export default function App() {
  const [isSetup, setIsSetup] = useState<boolean | null>(null)
  const [initError, setInitError] = useState<string | null>(null)
  const [theme, setTheme] = useState<'light' | 'dark'>('light')
  const lastClientSyncRef = useRef<number>(0)

  const init = useCallback(async () => {
    setInitError(null)
    try {
      const [setup, savedTheme] = await Promise.all([
        window.api.semester.isSetup(),
        window.api.settings.getTheme(),
      ])
      setIsSetup(setup)
      setTheme(savedTheme)
    } catch (err) {
      console.error('[App] Initialization failed:', err)
      setInitError(err instanceof Error ? err.message : 'Failed to initialize application.')
    }
  }, [])

  useEffect(() => {
    void init()
    const cleanupUndo = setupUndoRedoListeners()
    return () => cleanupUndo()
  }, [init])

  // Subscribe to main-process auto-attendance updates and sync on focus/visibility
  useEffect(() => {
    const unsubscribeAuto = window.api.attendance.onAutoUpdated(({ markedCount }) => {
      window.dispatchEvent(new CustomEvent('attendance-changed', { detail: { background: true } }))
      if (markedCount > 0) {
        toast(
          `Auto-marked ${markedCount} lecture${markedCount !== 1 ? 's' : ''} as present`,
          'success'
        )
      }
    })

    const runThrottledSync = async () => {
      const now = Date.now()
      if (now - lastClientSyncRef.current < CLIENT_SYNC_THROTTLE_MS) return
      lastClientSyncRef.current = now
      try {
        const { markedCount } = await window.api.attendance.sync()
        if (markedCount > 0) {
          window.dispatchEvent(new CustomEvent('attendance-changed', { detail: { background: true } }))
          toast(
            `Auto-marked ${markedCount} lecture${markedCount !== 1 ? 's' : ''} as present`,
            'success'
          )
        }
      } catch {
        // Ignore background sync failures
      }
    }

    const onFocus = () => {
      void runThrottledSync()
    }
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        void runThrottledSync()
      }
    }

    const onAttendanceOrSemesterChange = async () => {
      try {
        const setup = await window.api.semester.isSetup()
        setIsSetup(setup)
      } catch {
        // ignore
      }
    }

    const onThemeChanged = (e: Event) => {
      const next = (e as CustomEvent<'light' | 'dark'>).detail
      if (next === 'light' || next === 'dark') {
        setTheme(next)
      }
    }

    window.addEventListener('focus', onFocus)
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('attendance-changed', onAttendanceOrSemesterChange)
    window.addEventListener('theme-changed', onThemeChanged)

    return () => {
      unsubscribeAuto()
      window.removeEventListener('focus', onFocus)
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('attendance-changed', onAttendanceOrSemesterChange)
      window.removeEventListener('theme-changed', onThemeChanged)
    }
  }, [])

  // Apply theme class to document
  useEffect(() => {
    if (theme === 'dark') {
      document.documentElement.classList.add('dark')
    } else {
      document.documentElement.classList.remove('dark')
    }
  }, [theme])

  const handleThemeChange = async (t: 'light' | 'dark') => {
    setTheme(t)
    window.dispatchEvent(new CustomEvent('theme-changed', { detail: t }))
    try {
      await window.api.settings.setTheme(t)
    } catch {
      toast('Failed to save theme preference', 'error')
    }
  }

  return (
    <ErrorBoundary>
      {initError ? (
        <div className="flex items-center justify-center min-h-screen p-6 bg-[#f8fafc] dark:bg-[#0b0d12] text-slate-900 dark:text-slate-100">
          <div className="card max-w-md w-full p-6 text-center">
            <div className="w-11 h-11 rounded-xl bg-red-50 text-red-600 ring-1 ring-inset ring-red-200/70 dark:bg-red-500/15 dark:text-red-400 dark:ring-red-500/20 flex items-center justify-center mx-auto mb-3">
              <IconAlertTriangle size={22} />
            </div>
            <h1 className="text-base font-semibold mb-1.5">Could not load Attendance Tracker</h1>
            <p className="text-xs text-slate-500 dark:text-slate-400 mb-5 break-words">{initError}</p>
            <button onClick={() => void init()} className="btn-primary text-xs">
              <IconRefresh size={14} />
              Retry
            </button>
          </div>
        </div>
      ) : isSetup === null ? (
        <div className="flex items-center justify-center h-screen bg-[#f8fafc] dark:bg-[#0b0d12] text-slate-500 dark:text-slate-400 text-sm">
          Loading…
        </div>
      ) : !isSetup ? (
        <SetupWizard
          onComplete={() => {
            setIsSetup(true)
            window.dispatchEvent(new CustomEvent('attendance-changed'))
          }}
        />
      ) : (
        <HashRouter>
          <NavigationGuardProvider>
            <Routes>
              <Route path="/" element={<Layout theme={theme} onThemeChange={handleThemeChange} />}>
                <Route index element={<Dashboard />} />
                <Route path="today" element={<Navigate to="/" replace />} />
                <Route path="academics" element={<AcademicsPage />} />
                <Route path="academics/timetable" element={<AcademicsPage />} />
                <Route path="academics/grades" element={<AcademicsPage />} />
                <Route path="academics/adjustments" element={<AcademicsPage />} />
                <Route path="subjects" element={<AcademicsPage />} />
                <Route path="subjects/:id" element={<SubjectDetail />} />
                <Route path="notes" element={<NotesPage />} />
                <Route path="notes/new" element={<NoteEditorPage />} />
                <Route path="notes/:noteId" element={<NoteEditorPage />} />
                <Route path="timetable" element={<AcademicsPage />} />
                <Route path="bunk" element={<Navigate to="/" replace />} />
                <Route path="calendar" element={<CalendarPage />} />
                <Route path="tasks" element={<TasksRevisionPage />} />
                <Route path="history" element={<Navigate to="/calendar?view=agenda" replace />} />
                <Route path="settings" element={<SettingsPage />} />
                <Route path="*" element={<Navigate to="/" replace />} />
              </Route>
            </Routes>
          </NavigationGuardProvider>
        </HashRouter>
      )}
      <ToastContainer />
    </ErrorBoundary>
  )
}
