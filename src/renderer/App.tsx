import React, { useEffect, useState } from 'react'
import { HashRouter, Routes, Route, Navigate } from 'react-router-dom'
import Layout from './components/Layout'
import Dashboard from './pages/Dashboard'
import Today from './pages/Today'
import SubjectsPage from './pages/Subjects'
import SubjectDetail from './pages/SubjectDetail'
import TimetablePage from './pages/Timetable'
import CanIBunk from './pages/CanIBunk'
import CalendarPage from './pages/Calendar'
import HistoryPage from './pages/History'
import SettingsPage from './pages/Settings'
import SetupWizard from './pages/SetupWizard'
import { ToastContainer } from './components/Toast'
import { setupUndoRedoListeners } from './utils/undoRedo'

export default function App() {
  const [isSetup, setIsSetup] = useState<boolean | null>(null)
  const [theme, setTheme] = useState<'light' | 'dark'>('light')

  useEffect(() => {
    async function init() {
      const [setup, savedTheme] = await Promise.all([
        window.api.semester.isSetup(),
        window.api.settings.getTheme(),
      ])
      setIsSetup(setup)
      setTheme(savedTheme)
    }
    init()
    
    // Setup global undo/redo listeners
    const cleanup = setupUndoRedoListeners()
    return () => cleanup()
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
    await window.api.settings.setTheme(t)
  }

  // Loading state while checking setup
  if (isSetup === null) {
    return (
      <div className="flex items-center justify-center h-screen bg-white text-[#6b6b6b] text-sm">
        Loading…
      </div>
    )
  }

  // First run
  if (!isSetup) {
    return <SetupWizard onComplete={() => setIsSetup(true)} />
  }

  return (
    <HashRouter>
      <Routes>
        <Route
          path="/"
          element={<Layout theme={theme} onThemeChange={handleThemeChange} />}
        >
          <Route index element={<Dashboard />} />
          <Route path="today" element={<Today />} />
          <Route path="subjects" element={<SubjectsPage />} />
          <Route path="subjects/:id" element={<SubjectDetail />} />
          <Route path="timetable" element={<TimetablePage />} />
          <Route path="bunk" element={<CanIBunk />} />
          <Route path="calendar" element={<CalendarPage />} />
          <Route path="history" element={<HistoryPage />} />
          <Route path="settings" element={<SettingsPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
      <ToastContainer />
    </HashRouter>
  )
}
