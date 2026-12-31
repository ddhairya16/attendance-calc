import React, { useEffect, useState, useCallback, useRef } from 'react'
import { Outlet, NavLink, useLocation, useNavigate } from 'react-router-dom'
import type { Semester } from '../../shared/types'
import { clearUndoHistory } from '../utils/undoRedo'
import { useNavigationGuard } from '../contexts/NavigationGuardContext'
import NewSemesterModal from './NewSemesterModal'
import { toast } from './Toast'
import {
  IconDashboard,
  IconCalendarCheck,
  IconBookOpen,
  IconFileText,
  IconCalendar,
  IconListTodo,
  IconSettings,
  IconSun,
  IconMoon,
  IconChevronDown,
  IconCheck,
  IconPlusCircle,
} from './Icons'

interface LayoutProps {
  theme: 'light' | 'dark'
  onThemeChange: (t: 'light' | 'dark') => void
}

const navItems = [
  { to: '/', label: 'Dashboard', Icon: IconDashboard, exact: true },
  { to: '/academics', label: 'Academics', Icon: IconBookOpen },
  { to: '/notes', label: 'Notes', Icon: IconFileText },
  { to: '/calendar', label: 'Calendar', Icon: IconCalendar },
  { to: '/tasks', label: 'Tasks & Revision', Icon: IconListTodo },
  { to: '/settings', label: 'Settings', Icon: IconSettings },
]

export default function Layout({ theme, onThemeChange }: LayoutProps) {
  const location = useLocation()
  const navigate = useNavigate()
  const { confirmNavigation } = useNavigationGuard()
  const [activeSemester, setActiveSemester] = useState<Semester | null>(null)
  const [semesters, setSemesters] = useState<Semester[]>([])
  const [dropdownOpen, setDropdownOpen] = useState(false)
  const [newSemModalOpen, setNewSemModalOpen] = useState(false)
  const [switchingId, setSwitchingId] = useState<number | null>(null)
  const switcherRef = useRef<HTMLDivElement>(null)
  const reqIdRef = useRef(0)
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const loadSemesters = useCallback(async () => {
    const reqId = ++reqIdRef.current
    try {
      const [active, all] = await Promise.all([
        window.api.semester.getActive(),
        window.api.semester.getAll(),
      ])
      if (!mountedRef.current || reqId !== reqIdRef.current) return
      setActiveSemester(active)
      setSemesters(all)
    } catch {
      // ignore transient error in sidebar badge
    }
  }, [])

  useEffect(() => {
    void loadSemesters()
  }, [loadSemesters, location.pathname])

  useEffect(() => {
    const onRefresh = () => {
      void loadSemesters()
    }
    window.addEventListener('attendance-changed', onRefresh)
    return () => window.removeEventListener('attendance-changed', onRefresh)
  }, [loadSemesters])

  useEffect(() => {
    if (!dropdownOpen) return
    const onMouseDown = (e: MouseEvent) => {
      if (switcherRef.current && !switcherRef.current.contains(e.target as Node)) {
        setDropdownOpen(false)
      }
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setDropdownOpen(false)
      }
    }
    window.addEventListener('mousedown', onMouseDown)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('mousedown', onMouseDown)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [dropdownOpen])

  const handleSelectSemester = (sem: Semester) => {
    if (switchingId !== null) return
    if (activeSemester && sem.id === activeSemester.id) {
      setDropdownOpen(false)
      return
    }
    confirmNavigation(async () => {
      setSwitchingId(sem.id)
      try {
        await window.api.semester.setActive(sem.id)
        clearUndoHistory()
        await window.api.attendance.sync().catch(() => {})
        if (!mountedRef.current) return
        setDropdownOpen(false)
        toast(`Switched to "${sem.name}"`, 'success')
        await loadSemesters()
        window.dispatchEvent(new CustomEvent('attendance-changed'))
        window.dispatchEvent(new CustomEvent('chapters-changed'))
        window.dispatchEvent(new CustomEvent('notes-changed'))
      } catch {
        toast('Failed to switch semester', 'error')
      } finally {
        if (mountedRef.current) {
          setSwitchingId(null)
        }
      }
    })
  }

  const activeSemesters = semesters.filter((s) => s.is_archived !== 1)
  const archivedSemestersCount = semesters.filter((s) => s.is_archived === 1).length
  const isAcademicsRoute =
    location.pathname.startsWith('/academics') ||
    location.pathname.startsWith('/subjects') ||
    location.pathname.startsWith('/timetable')

  return (
    <div className="flex h-screen overflow-hidden bg-[#f8fafc] dark:bg-[#0b0d12] text-slate-900 dark:text-slate-100">
      {/* Sidebar */}
      <aside className="w-60 flex-shrink-0 bg-white/95 dark:bg-[#0f1219] border-r border-slate-200/80 dark:border-white/[0.08] flex flex-col">
        {/* App header & Semester switcher */}
        <div className="px-3.5 pt-4 pb-3.5 border-b border-slate-200/80 dark:border-white/[0.08]">
          <div className="flex items-center justify-between gap-2 px-1">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-7 h-7 rounded-lg bg-[#4f46e5] dark:bg-[#6366f1] text-white flex items-center justify-center flex-shrink-0 shadow-sm shadow-indigo-500/20">
                <IconCalendarCheck size={15} />
              </div>
              <span className="font-semibold text-[15px] tracking-tight text-slate-900 dark:text-slate-100 truncate">
                Attendance
              </span>
            </div>
            <button
              type="button"
              disabled={switchingId !== null}
              onClick={() => {
                setDropdownOpen(false)
                setNewSemModalOpen(true)
              }}
              title="New Semester"
              className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium text-[#4f46e5] dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-500/15 hover:bg-indigo-100 dark:hover:bg-indigo-500/25 transition-colors flex-shrink-0 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <IconPlusCircle size={12} />
              <span>New</span>
            </button>
          </div>

          {/* Interactive Semester Switcher */}
          <div ref={switcherRef} className="relative mt-3">
            <button
              type="button"
              disabled={switchingId !== null}
              onClick={() => setDropdownOpen((o) => !o)}
              aria-expanded={dropdownOpen}
              aria-haspopup="listbox"
              className="w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl bg-slate-50 dark:bg-[#13161f] border border-slate-200/80 dark:border-white/[0.08] hover:border-indigo-300 dark:hover:border-indigo-500/40 hover:bg-slate-100/70 dark:hover:bg-[#1a1f2e] transition-colors text-left disabled:opacity-60 disabled:cursor-not-allowed"
            >
              <div className="min-w-0 flex-1">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Semester
                </div>
                <div className="text-xs font-medium text-slate-800 dark:text-slate-200 truncate mt-0.5">
                  {activeSemester?.name ?? 'Select semester'}
                </div>
              </div>
              <div className="flex items-center gap-1.5 flex-shrink-0">
                {activeSemester && (
                  <span className="text-[11px] font-semibold text-[#4f46e5] dark:text-indigo-400 tabular-nums bg-indigo-50 dark:bg-indigo-500/15 px-1.5 py-0.5 rounded-md">
                    {activeSemester.requirement}%
                  </span>
                )}
                <IconChevronDown
                  size={13}
                  className={`text-slate-400 transition-transform duration-150 ${
                    dropdownOpen ? 'rotate-180' : ''
                  }`}
                />
              </div>
            </button>

            {dropdownOpen && (
              <div className="absolute left-0 right-0 mt-1.5 z-40 rounded-xl bg-white dark:bg-[#13161f] border border-slate-200/90 dark:border-white/[0.1] shadow-xl shadow-slate-900/10 dark:shadow-black/50 py-1.5 overflow-hidden">
                <div
                  role="listbox"
                  aria-label="Switch semester"
                  className="max-h-56 overflow-y-auto px-1.5 space-y-0.5"
                >
                  {activeSemesters.length === 0 ? (
                    <div className="px-2.5 py-2 text-xs text-slate-500 dark:text-slate-400">
                      No active semesters
                    </div>
                  ) : (
                    activeSemesters.map((sem) => {
                      const isActive = activeSemester?.id === sem.id
                      return (
                        <button
                          key={sem.id}
                          type="button"
                          role="option"
                          aria-selected={isActive}
                          disabled={switchingId !== null}
                          onClick={() => void handleSelectSemester(sem)}
                          className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-left transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${
                            isActive
                              ? 'bg-indigo-50 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300'
                              : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#1a1f2e]'
                          }`}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="text-xs font-medium truncate">{sem.name}</div>
                            <div className="text-[10px] text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
                              {sem.start_date} → {sem.end_date} · {sem.requirement}%
                            </div>
                          </div>
                          {isActive && <IconCheck size={13} className="flex-shrink-0" />}
                        </button>
                      )
                    })
                  )}
                </div>
                <div className="mt-1.5 pt-1.5 px-1.5 border-t border-slate-100 dark:border-white/[0.06] space-y-0.5">
                  <button
                    type="button"
                    disabled={switchingId !== null}
                    onClick={() => {
                      setDropdownOpen(false)
                      setNewSemModalOpen(true)
                    }}
                    className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-xs font-medium text-[#4f46e5] dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-500/15 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    <IconPlusCircle size={14} />
                    <span>New Semester</span>
                  </button>
                  {archivedSemestersCount > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setDropdownOpen(false)
                        confirmNavigation(() => navigate('/settings'))
                      }}
                      className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-[11px] font-medium text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-[#1a1f2e] hover:text-slate-800 dark:hover:text-slate-200 transition-colors"
                    >
                      <span>Archived semesters ({archivedSemestersCount}) — Settings</span>
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Nav links */}
        <nav className="flex-1 py-3 px-2.5 overflow-y-auto space-y-0.5">
          {navItems.map(({ to, label, Icon, exact }) => (
            <NavLink
              key={to}
              to={to}
              end={exact}
              onClick={(e) => {
                if (location.pathname === to) return
                e.preventDefault()
                confirmNavigation(() => navigate(to))
              }}
              className={({ isActive }) => {
                const active =
                  isActive ||
                  (to === '/academics' && isAcademicsRoute) ||
                  (to === '/notes' && location.pathname.startsWith('/notes'))
                return (
                  `flex items-center gap-2.5 px-3 py-2 text-sm rounded-lg transition-colors duration-150 ` +
                  (active
                    ? 'bg-indigo-50 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300 font-medium'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100/80 dark:hover:bg-[#1a1f2e] hover:text-slate-900 dark:hover:text-slate-100')
                )
              }}
            >
              <Icon size={16} className="flex-shrink-0" />
              <span className="truncate">{label}</span>
            </NavLink>
          ))}
        </nav>

        {/* Footer: theme toggle + keyboard shortcut hint */}
        <div className="px-3.5 py-3.5 border-t border-slate-200/80 dark:border-white/[0.08] space-y-2.5">
          <button
            type="button"
            aria-label={theme === 'light' ? 'Switch to dark mode' : 'Switch to light mode'}
            onClick={() => onThemeChange(theme === 'light' ? 'dark' : 'light')}
            className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs font-medium text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-[#1a1f2e] hover:text-slate-900 dark:hover:text-slate-100 transition-colors"
          >
            <span className="flex items-center gap-2">
              {theme === 'light' ? <IconMoon size={14} /> : <IconSun size={14} />}
              {theme === 'light' ? 'Dark mode' : 'Light mode'}
            </span>
          </button>
          <div className="flex items-center justify-between px-2.5 text-[11px] text-slate-500 dark:text-slate-400">
            <span>Undo / Redo</span>
            <kbd className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-[#13161f] border border-slate-200/80 dark:border-white/[0.08] font-mono text-[10px] text-slate-600 dark:text-slate-400">
              Ctrl+Z
            </kbd>
          </div>
        </div>
      </aside>

      {/* Main content */}
      <main className="flex-1 overflow-y-auto">
        <Outlet key={activeSemester?.id ?? 'none'} />
      </main>

      <NewSemesterModal
        open={newSemModalOpen}
        onClose={() => setNewSemModalOpen(false)}
      />
    </div>
  )
}
