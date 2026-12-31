import React from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import SubjectsPage from './Subjects'
import TimetablePage from './Timetable'
import GradesPage from './Grades'
import CondonationPanel from '../components/CondonationPanel'

export default function AcademicsPage() {
  const location = useLocation()
  const navigate = useNavigate()
  const isTimetableTab =
    location.pathname.startsWith('/academics/timetable') || location.pathname === '/timetable'
  const isGradesTab = location.pathname.startsWith('/academics/grades')
  const isAdjustmentsTab = location.pathname.startsWith('/academics/adjustments')

  return (
    <div>
      <div className="border-b border-slate-200/80 dark:border-white/[0.08] bg-white/70 dark:bg-[#13161f]/70 backdrop-blur-sm px-6 pt-4">
        <div className="max-w-4xl mx-auto flex items-center justify-between gap-4">
          <div className="flex items-center gap-1 overflow-x-auto">
            {[
              {
                label: 'Subjects',
                path: '/academics',
                active: !isTimetableTab && !isGradesTab && !isAdjustmentsTab,
              },
              { label: 'Timetable', path: '/academics/timetable', active: isTimetableTab },
              { label: 'Grades', path: '/academics/grades', active: isGradesTab },
              { label: 'Adjustments', path: '/academics/adjustments', active: isAdjustmentsTab },
            ].map((tab) => (
              <button
                key={tab.path}
                type="button"
                onClick={() => navigate(tab.path)}
                className={`px-3.5 py-2 text-sm font-medium border-b-2 transition-colors whitespace-nowrap ${
                  tab.active
                    ? 'border-[#4f46e5] dark:border-[#6366f1] text-[#4f46e5] dark:text-indigo-300'
                    : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {isTimetableTab ? (
        <TimetablePage />
      ) : isGradesTab ? (
        <GradesPage />
      ) : isAdjustmentsTab ? (
        <div className="p-6 max-w-4xl mx-auto">
          <CondonationPanel title="All Condonation Adjustments" />
        </div>
      ) : (
        <SubjectsPage />
      )}
    </div>
  )
}
