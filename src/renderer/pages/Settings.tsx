import React, { useEffect, useState, useCallback } from 'react'
import type { Semester, Holiday, DayOfWeek, ExportData } from '../../shared/types'

const ALL_DAYS: DayOfWeek[] = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const DAY_LABELS: Record<DayOfWeek, string> = {
  Mon: 'Monday', Tue: 'Tuesday', Wed: 'Wednesday', Thu: 'Thursday',
  Fri: 'Friday', Sat: 'Saturday', Sun: 'Sunday',
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="mb-8">
      <h2 className="text-xs font-medium text-[#9b9b9b] uppercase tracking-wide mb-3">{title}</h2>
      <div className="border border-[#e9e9e7] dark:border-[#2a2a2a] rounded-lg overflow-hidden">
        {children}
      </div>
    </div>
  )
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between px-4 py-3 border-b border-[#f0f0ee] dark:border-[#2a2a2a] last:border-0">
      <span className="text-sm text-[#6b6b6b]">{label}</span>
      <div className="flex-shrink-0">{children}</div>
    </div>
  )
}

export default function SettingsPage() {
  const [semester, setSemester] = useState<Semester | null>(null)
  const [holidays, setHolidays] = useState<Holiday[]>([])
  const [backups, setBackups] = useState<string[]>([])
  const [loading, setLoading] = useState(true)

  // Edit semester
  const [editSem, setEditSem] = useState(false)
  const [semForm, setSemForm] = useState({
    semesterName: '',
    startDate: '',
    endDate: '',
    requirement: 75,
    workingDays: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'] as DayOfWeek[],
  })

  // Holiday form
  const [showHolForm, setShowHolForm] = useState(false)
  const [editHolId, setEditHolId] = useState<number | null>(null)
  const [holForm, setHolForm] = useState({
    name: '',
    startDate: '',
    endDate: '',
    type: 'full_day' as Holiday['type'],
  })

  const load = useCallback(async () => {
    const [sem, hols, bups] = await Promise.all([
      window.api.semester.getActive(),
      window.api.holidays.getAll(),
      window.api.backups.list(),
    ])
    setSemester(sem)
    if (sem) {
      const wd = Array.isArray(sem.working_days)
        ? sem.working_days
        : JSON.parse(sem.working_days as unknown as string)
      setSemForm({
        semesterName: sem.name,
        startDate: sem.start_date,
        endDate: sem.end_date,
        requirement: sem.requirement,
        workingDays: wd,
      })
    }
    setHolidays(hols)
    setBackups(bups)
    setLoading(false)
  }, [])

  useEffect(() => { load() }, [load])

  const saveSemester = async () => {
    if (!semester) return
    await window.api.semester.update(semester.id, semForm)
    setEditSem(false)
    load()
  }

  const toggleWorkingDay = (day: DayOfWeek) => {
    setSemForm((f) => ({
      ...f,
      workingDays: f.workingDays.includes(day)
        ? f.workingDays.filter((d) => d !== day)
        : [...f.workingDays, day],
    }))
  }

  const openAddHoliday = () => {
    setHolForm({ name: '', startDate: '', endDate: '', type: 'full_day' })
    setEditHolId(null)
    setShowHolForm(true)
  }

  const openEditHoliday = (h: Holiday) => {
    setHolForm({ name: h.name, startDate: h.start_date, endDate: h.end_date, type: h.type })
    setEditHolId(h.id)
    setShowHolForm(true)
  }

  const saveHoliday = async () => {
    if (!holForm.name.trim() || !holForm.startDate) return
    const payload = {
      name: holForm.name,
      startDate: holForm.startDate,
      endDate: holForm.endDate || holForm.startDate,
      type: holForm.type,
    }
    if (editHolId !== null) {
      await window.api.holidays.update(editHolId, payload)
    } else {
      await window.api.holidays.create(payload)
    }
    setShowHolForm(false)
    load()
  }

  const deleteHoliday = async (id: number, name: string) => {
    if (!confirm(`Delete holiday "${name}"?`)) return
    await window.api.holidays.delete(id)
    load()
  }

  const handleExport = async () => {
    const data = await window.api.data.export()
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `attendance-export-${new Date().toISOString().slice(0, 10)}.json`
    a.click()
    URL.revokeObjectURL(url)
  }

  const handleImport = async () => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = '.json'
    input.onchange = async (e) => {
      const file = (e.target as HTMLInputElement).files?.[0]
      if (!file) return
      try {
        const text = await file.text()
        const data = JSON.parse(text) as ExportData
        if (!confirm('This will create a new semester from the imported data. Continue?')) return
        await window.api.data.importTemplate(data)
        alert('Import successful! Reload the app to see the new semester.')
      } catch {
        alert('Import failed. Please check the file format.')
      }
    }
    input.click()
  }

  if (loading) return <div className="flex items-center justify-center h-full text-sm text-[#9b9b9b]">Loading…</div>

  return (
    <div className="p-6 max-w-2xl mx-auto">
      <h1 className="text-xl font-semibold text-[#1a1a1a] dark:text-[#e5e5e5] mb-6">Settings</h1>

      {/* ── Semester ── */}
      <Section title="Semester">
        {!editSem ? (
          <>
            <Row label="Semester name">
              <span className="text-sm text-[#1a1a1a] dark:text-[#e5e5e5]">{semester?.name}</span>
            </Row>
            <Row label="Date range">
              <span className="text-sm text-[#1a1a1a] dark:text-[#e5e5e5] tabular-nums">
                {semester?.start_date} → {semester?.end_date}
              </span>
            </Row>
            <Row label="Requirement">
              <span className="text-sm text-[#1a1a1a] dark:text-[#e5e5e5]">{semester?.requirement}%</span>
            </Row>
            <Row label="Working days">
              <span className="text-sm text-[#1a1a1a] dark:text-[#e5e5e5]">
                {(Array.isArray(semester?.working_days)
                  ? semester?.working_days
                  : JSON.parse(semester?.working_days as unknown as string ?? '[]')
                ).join(', ')}
              </span>
            </Row>
            <div className="px-4 py-3">
              <button onClick={() => setEditSem(true)} className="btn-secondary text-sm">
                Edit semester
              </button>
            </div>
          </>
        ) : (
          <div className="p-4 space-y-4">
            <div>
              <label className="block text-xs font-medium text-[#6b6b6b] mb-1.5">Semester name</label>
              <input
                type="text"
                value={semForm.semesterName}
                onChange={(e) => setSemForm({ ...semForm, semesterName: e.target.value })}
                className="w-full border border-[#e9e9e7] dark:border-[#333] rounded-lg px-3 py-2 text-sm
                           focus:border-[#2563eb] outline-none bg-white dark:bg-[#191919] dark:text-[#e5e5e5]"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-[#6b6b6b] mb-1.5">Start date</label>
                <input type="date" value={semForm.startDate}
                  onChange={(e) => setSemForm({ ...semForm, startDate: e.target.value })}
                  className="w-full border border-[#e9e9e7] dark:border-[#333] rounded-lg px-3 py-2 text-sm
                             focus:border-[#2563eb] outline-none bg-white dark:bg-[#191919] dark:text-[#e5e5e5]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#6b6b6b] mb-1.5">End date</label>
                <input type="date" value={semForm.endDate}
                  onChange={(e) => setSemForm({ ...semForm, endDate: e.target.value })}
                  className="w-full border border-[#e9e9e7] dark:border-[#333] rounded-lg px-3 py-2 text-sm
                             focus:border-[#2563eb] outline-none bg-white dark:bg-[#191919] dark:text-[#e5e5e5]"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium text-[#6b6b6b] mb-1.5">Requirement (%)</label>
              <input
                type="number" min={1} max={100}
                value={semForm.requirement}
                onChange={(e) => setSemForm({ ...semForm, requirement: Number(e.target.value) })}
                className="w-24 border border-[#e9e9e7] dark:border-[#333] rounded-lg px-3 py-2 text-sm
                           focus:border-[#2563eb] outline-none bg-white dark:bg-[#191919] dark:text-[#e5e5e5] text-center"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#6b6b6b] mb-2">Working days</label>
              <div className="flex gap-1.5">
                {ALL_DAYS.map((day) => (
                  <button
                    key={day}
                    onClick={() => toggleWorkingDay(day)}
                    className={`flex-1 py-2 rounded text-xs font-medium transition-colors ` +
                      (semForm.workingDays.includes(day)
                        ? 'bg-[#2563eb] text-white'
                        : 'bg-[#f7f7f5] dark:bg-[#2a2a2a] text-[#6b6b6b] border border-[#e9e9e7] dark:border-[#333]')}
                  >
                    {day}
                  </button>
                ))}
              </div>
            </div>
            <div className="flex gap-2">
              <button onClick={saveSemester} className="btn-primary text-sm">Save</button>
              <button onClick={() => setEditSem(false)} className="btn-secondary text-sm">Cancel</button>
            </div>
          </div>
        )}
      </Section>

      {/* ── Holiday Manager ── */}
      <div className="mb-8">
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-xs font-medium text-[#9b9b9b] uppercase tracking-wide">Holidays</h2>
          <button onClick={openAddHoliday} className="btn-primary text-xs">+ Add holiday</button>
        </div>

        {showHolForm && (
          <div className="border border-[#e9e9e7] dark:border-[#2a2a2a] rounded-lg p-4 mb-3 bg-[#fafafa] dark:bg-[#252525]">
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-[#6b6b6b] mb-1.5">Holiday name</label>
                <input
                  type="text"
                  placeholder="e.g. Diwali"
                  value={holForm.name}
                  onChange={(e) => setHolForm({ ...holForm, name: e.target.value })}
                  className="w-full border border-[#e9e9e7] dark:border-[#333] rounded-lg px-3 py-2 text-sm
                             focus:border-[#2563eb] outline-none bg-white dark:bg-[#191919] dark:text-[#e5e5e5]"
                  autoFocus
                />
              </div>
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#6b6b6b] mb-1.5">Start date</label>
                  <input type="date" value={holForm.startDate}
                    onChange={(e) => setHolForm({
                      ...holForm,
                      startDate: e.target.value,
                      endDate: holForm.endDate || e.target.value,
                    })}
                    className="w-full border border-[#e9e9e7] dark:border-[#333] rounded-lg px-2 py-2 text-xs
                               focus:border-[#2563eb] outline-none bg-white dark:bg-[#191919] dark:text-[#e5e5e5]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#6b6b6b] mb-1.5">End date</label>
                  <input type="date" value={holForm.endDate}
                    onChange={(e) => setHolForm({ ...holForm, endDate: e.target.value })}
                    className="w-full border border-[#e9e9e7] dark:border-[#333] rounded-lg px-2 py-2 text-xs
                               focus:border-[#2563eb] outline-none bg-white dark:bg-[#191919] dark:text-[#e5e5e5]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#6b6b6b] mb-1.5">Type</label>
                  <select
                    value={holForm.type}
                    onChange={(e) => setHolForm({ ...holForm, type: e.target.value as Holiday['type'] })}
                    className="w-full border border-[#e9e9e7] dark:border-[#333] rounded-lg px-2 py-2 text-xs
                               focus:border-[#2563eb] outline-none bg-white dark:bg-[#191919] dark:text-[#e5e5e5]"
                  >
                    <option value="full_day">Full day</option>
                    <option value="range">Range</option>
                    <option value="vacation">Vacation</option>
                  </select>
                </div>
              </div>
              <div className="flex gap-2">
                <button onClick={saveHoliday} className="btn-primary text-sm">
                  {editHolId ? 'Save' : 'Add'}
                </button>
                <button onClick={() => setShowHolForm(false)} className="btn-secondary text-sm">Cancel</button>
              </div>
            </div>
          </div>
        )}

        <div className="border border-[#e9e9e7] dark:border-[#2a2a2a] rounded-lg overflow-hidden">
          {holidays.length === 0 ? (
            <div className="px-4 py-6 text-center text-sm text-[#9b9b9b]">No holidays added.</div>
          ) : (
            holidays.map((h) => (
              <div
                key={h.id}
                className="flex items-center gap-3 px-4 py-3 border-b border-[#f0f0ee] dark:border-[#2a2a2a] last:border-0"
              >
                <div className="flex-1 min-w-0">
                  <div className="text-sm font-medium text-[#1a1a1a] dark:text-[#e5e5e5]">{h.name}</div>
                  <div className="text-xs text-[#9b9b9b]">
                    {h.start_date === h.end_date ? h.start_date : `${h.start_date} → ${h.end_date}`}
                    {' · '}{h.type.replace('_', ' ')}
                  </div>
                </div>
                <button
                  onClick={() => openEditHoliday(h)}
                  className="text-xs text-[#6b6b6b] hover:text-[#1a1a1a] dark:hover:text-[#e5e5e5] px-2 py-1"
                >Edit</button>
                <button
                  onClick={() => deleteHoliday(h.id, h.name)}
                  className="text-xs text-[#dc2626] hover:opacity-80 px-2 py-1"
                >Delete</button>
              </div>
            ))
          )}
        </div>
      </div>

      {/* ── Import / Export ── */}
      <Section title="Data">
        <Row label="Export all data as JSON">
          <button onClick={handleExport} className="btn-secondary text-xs">Export</button>
        </Row>
        <Row label="Import semester template from JSON">
          <button onClick={handleImport} className="btn-secondary text-xs">Import</button>
        </Row>
      </Section>

      {/* ── Backups ── */}
      <Section title="Backups">
        <Row label={`${backups.length} backup${backups.length !== 1 ? 's' : ''} stored`}>
          <button onClick={() => window.api.backups.openFolder()} className="btn-secondary text-xs">
            Open folder
          </button>
        </Row>
        {backups.slice(0, 5).map((b) => (
          <Row key={b} label={b}>
            <span className="text-xs text-[#9b9b9b]">Local</span>
          </Row>
        ))}
        {backups.length > 5 && (
          <div className="px-4 py-2 text-xs text-[#9b9b9b]">
            +{backups.length - 5} more…
          </div>
        )}
      </Section>
    </div>
  )
}
