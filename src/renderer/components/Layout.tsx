import React from 'react'
import { Outlet, NavLink, useLocation } from 'react-router-dom'

interface LayoutProps {
  theme: 'light' | 'dark'
  onThemeChange: (t: 'light' | 'dark') => void
}

const navItems = [
  { to: '/', label: 'Dashboard', icon: '◉', exact: true },
  { to: '/today', label: 'Today', icon: '◷' },
  { to: '/bunk', label: 'Can I Bunk?', icon: '✓' },
  { to: '/subjects', label: 'Subjects', icon: '≡' },
  { to: '/timetable', label: 'Timetable', icon: '⊞' },
  { to: '/calendar', label: 'Calendar', icon: '▦' },
  { to: '/history', label: 'History', icon: '◴' },
  { to: '/settings', label: 'Settings', icon: '⚙' },
]

export default function Layout({ theme, onThemeChange }: LayoutProps) {
  const location = useLocation()

  return (
    <div className="flex h-screen overflow-hidden bg-white dark:bg-[#191919] text-[#1a1a1a] dark:text-[#e5e5e5]">
      {/* Sidebar */}
      <aside className="w-52 flex-shrink-0 border-r border-[#e9e9e7] dark:border-[#2a2a2a] flex flex-col">
        {/* App name */}
        <div className="px-5 py-5 border-b border-[#e9e9e7] dark:border-[#2a2a2a]">
          <span className="font-semibold text-[15px] tracking-tight">Attendance Tracker</span>
        </div>

        {/* Nav links */}
        <nav className="flex-1 py-3 overflow-y-auto">
          {navItems.map(({ to, label, icon, exact }) => (
            <NavLink
              key={to}
              to={to}
              end={exact}
              className={({ isActive }) =>
                `flex items-center gap-2.5 px-5 py-2 text-sm transition-colors duration-100 rounded mx-1 mb-0.5 ` +
                (isActive
                  ? 'bg-[#f0f4ff] dark:bg-[#1e2a4a] text-[#2563eb] font-medium'
                  : 'text-[#6b6b6b] dark:text-[#9b9b9b] hover:bg-[#f7f7f5] dark:hover:bg-[#252525] hover:text-[#1a1a1a] dark:hover:text-[#e5e5e5]')
              }
            >
              <span className="text-base leading-none">{icon}</span>
              {label}
            </NavLink>
          ))}
        </nav>

        {/* Theme toggle at bottom */}
        <div className="px-5 py-4 border-t border-[#e9e9e7] dark:border-[#2a2a2a]">
          <button
            onClick={() => onThemeChange(theme === 'light' ? 'dark' : 'light')}
            className="flex items-center gap-2 text-xs text-[#9b9b9b] hover:text-[#1a1a1a] dark:hover:text-[#e5e5e5] transition-colors"
          >
            <span>{theme === 'light' ? '◑' : '○'}</span>
            {theme === 'light' ? 'Dark mode' : 'Light mode'}
          </button>
        </div>
      </aside>

      {/* Main content */}
      <main className="flex-1 overflow-y-auto">
        <Outlet />
      </main>
    </div>
  )
}
