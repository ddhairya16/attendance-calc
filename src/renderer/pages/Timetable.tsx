import React, { useEffect, useState, useCallback } from 'react'
import type { TimetableSlot, Subject, DayOfWeek, ComponentType, CreateSlotPayload } from '../../shared/types'

const DAYS: DayOfWeek[] = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const DAY_LABELS: Record<DayOfWeek, string> = {
  Mon: 'Monday', Tue: 'Tuesday', Wed: 'Wednesday', Thu: 'Thursday',
  Fri: 'Friday', Sat: 'Saturday', Sun: 'Sunday',
}
const TYPES: ComponentType[] = ['Lecture', 'Practical', 'Tutorial']

interface SlotForm {
  subject_id: number
  type: ComponentType
  day: DayOfWeek
  start_time: string
  end_time: string
}

const EMPTY_FORM = (day: DayOfWeek): SlotForm => ({
  subject_id: 0,
  type: 'Lecture',
  day,
  start_time: '09:00',
  end_time: '10:00',
})

function fmt12(hhmm: string) {
  const [h, m] = hhmm.split(':').map(Number)
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`
}

export default function TimetablePage() {
  const [slots, setSlots] = useState<TimetableSlot[]>([])
  const [subjects, setSubjects] = useState<Subject[]>([])
  const [loading, setLoading] = useState(true)
  const [activeDay, setActiveDay] = useState<DayOfWeek>('Mon')
  const [showForm, setShowForm] = useState(false)
  const [form, setForm] = useState<SlotForm>(EMPTY_FORM('Mon'))
  const [editId, setEditId] = useState<number | null>(null)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [copyTarget, setCopyTarget] = useState<DayOfWeek>('Tue')

  const load = useCallback(async () => {
    const [sl, subs] = await Promise.all([
      window.api.timetable.getAll(),
      window.api.subjects.getAll(),
    ])
    setSlots(sl)
    setSubjects(subs)
    setLoading(false)
  }, [])

  useEffect(() => { load() }, [load])

  const daySlots = slots
    .filter((s) => s.day === activeDay)
    .sort((a, b) => a.start_time.localeCompare(b.start_time))

  const openAdd = () => {
    setForm(EMPTY_FORM(activeDay))
    setEditId(null)
    setError('')
    setShowForm(true)
  }

  const openEdit = (slot: TimetableSlot) => {
    setForm({
      subject_id: slot.subject_id,
      type: slot.type,
      day: slot.day,
      start_time: slot.start_time,
      end_time: slot.end_time,
    })
    setEditId(slot.id)
    setError('')
    setShowForm(true)
  }

  const handleSave = async () => {
    if (!form.subject_id) { setError('Select a subject'); return }
    if (form.end_time <= form.start_time) { setError('End time must be after start time'); return }
    setSaving(true)
    setError('')
    try {
      if (editId !== null) {
        await window.api.timetable.update(editId, form)
      } else {
        await window.api.timetable.create(form)
      }
      setShowForm(false)
      await load()
    } catch {
      setError('Save failed')
    }
    setSaving(false)
  }

  const handleDelete = async (id: number) => {
    if (!confirm('Delete this slot?')) return
    await window.api.timetable.delete(id)
    load()
  }

  const handleDuplicate = async (id: number) => {
    await window.api.timetable.duplicate(id)
    load()
  }

  const handleCopyDay = async () => {
    if (copyTarget === activeDay) { alert('Source and destination are the same day'); return }
    if (!confirm(`Copy ${DAY_LABELS[activeDay]} timetable to ${DAY_LABELS[copyTarget]}?`)) return
    await window.api.timetable.copyDay(activeDay, copyTarget)
    load()
  }

  if (loading) return <div className="flex items-center justify-center h-full text-sm text-[#9b9b9b]">Loading…</div>

  return (
    <div className="p-6 max-w-3xl mx-auto">
      <div className="flex items-center justify-between mb-6">
        <h1 className="text-xl font-semibold text-[#1a1a1a] dark:text-[#e5e5e5]">Timetable</h1>
        <button onClick={openAdd} className="btn-primary text-sm">+ Add slot</button>
      </div>

      {/* Day tabs */}
      <div className="flex gap-1 mb-5 overflow-x-auto pb-1">
        {DAYS.map((day) => {
          const count = slots.filter((s) => s.day === day).length
          return (
            <button
              key={day}
              onClick={() => { setActiveDay(day); setShowForm(false) }}
              className={`px-3 py-1.5 rounded text-sm font-medium whitespace-nowrap transition-colors relative ` +
                (activeDay === day
                  ? 'bg-[#2563eb] text-white'
                  : 'bg-[#f7f7f5] dark:bg-[#252525] text-[#6b6b6b] hover:bg-[#efefed]')}
            >
              {day}
              {count > 0 && (
                <span className={`ml-1 text-xs opacity-75`}>{count}</span>
              )}
            </button>
          )
        })}
      </div>

      {/* Inline form */}
      {showForm && (
        <div className="border border-[#e9e9e7] dark:border-[#2a2a2a] rounded-lg p-4 mb-5 bg-[#fafafa] dark:bg-[#252525]">
          <h2 className="text-sm font-medium mb-4 text-[#1a1a1a] dark:text-[#e5e5e5]">
            {editId ? 'Edit slot' : 'New slot'}
          </h2>
          <div className="grid grid-cols-2 gap-3">
            {/* Subject */}
            <div className="col-span-2">
              <label className="block text-xs font-medium text-[#6b6b6b] mb-1.5">Subject</label>
              {subjects.length === 0 ? (
                <p className="text-xs text-[#dc2626]">No subjects found. Add subjects first.</p>
              ) : (
                <select
                  value={form.subject_id}
                  onChange={(e) => setForm({ ...form, subject_id: Number(e.target.value) })}
                  className="w-full border border-[#e9e9e7] dark:border-[#333] rounded-lg px-3 py-2 text-sm
                             focus:border-[#2563eb] outline-none bg-white dark:bg-[#191919] dark:text-[#e5e5e5]"
                >
                  <option value={0}>Select subject…</option>
                  {subjects.map((s) => (
                    <option key={s.id} value={s.id}>{s.name}</option>
                  ))}
                </select>
              )}
            </div>
            {/* Type */}
            <div>
              <label className="block text-xs font-medium text-[#6b6b6b] mb-1.5">Type</label>
              <select
                value={form.type}
                onChange={(e) => setForm({ ...form, type: e.target.value as ComponentType })}
                className="w-full border border-[#e9e9e7] dark:border-[#333] rounded-lg px-3 py-2 text-sm
                           focus:border-[#2563eb] outline-none bg-white dark:bg-[#191919] dark:text-[#e5e5e5]"
              >
                {TYPES.map((t) => <option key={t}>{t}</option>)}
              </select>
            </div>
            {/* Day */}
            <div>
              <label className="block text-xs font-medium text-[#6b6b6b] mb-1.5">Day</label>
              <select
                value={form.day}
                onChange={(e) => setForm({ ...form, day: e.target.value as DayOfWeek })}
                className="w-full border border-[#e9e9e7] dark:border-[#333] rounded-lg px-3 py-2 text-sm
                           focus:border-[#2563eb] outline-none bg-white dark:bg-[#191919] dark:text-[#e5e5e5]"
              >
                {DAYS.map((d) => <option key={d} value={d}>{DAY_LABELS[d]}</option>)}
              </select>
            </div>
            {/* Times */}
            <div>
              <label className="block text-xs font-medium text-[#6b6b6b] mb-1.5">Start time</label>
              <input
                type="time"
                value={form.start_time}
                onChange={(e) => setForm({ ...form, start_time: e.target.value })}
                className="w-full border border-[#e9e9e7] dark:border-[#333] rounded-lg px-3 py-2 text-sm
                           focus:border-[#2563eb] outline-none bg-white dark:bg-[#191919] dark:text-[#e5e5e5]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#6b6b6b] mb-1.5">End time</label>
              <input
                type="time"
                value={form.end_time}
                onChange={(e) => setForm({ ...form, end_time: e.target.value })}
                className="w-full border border-[#e9e9e7] dark:border-[#333] rounded-lg px-3 py-2 text-sm
                           focus:border-[#2563eb] outline-none bg-white dark:bg-[#191919] dark:text-[#e5e5e5]"
              />
            </div>
          </div>
          {error && <p className="text-xs text-[#dc2626] mt-2">{error}</p>}
          <div className="flex gap-2 mt-4">
            <button onClick={handleSave} disabled={saving} className="btn-primary text-sm">
              {saving ? 'Saving…' : editId ? 'Save changes' : 'Add slot'}
            </button>
            <button onClick={() => setShowForm(false)} className="btn-secondary text-sm">Cancel</button>
          </div>
        </div>
      )}

      {/* Slot list */}
      {daySlots.length === 0 ? (
        <div className="border border-dashed border-[#e9e9e7] dark:border-[#2a2a2a] rounded-lg p-8 text-center">
          <p className="text-sm text-[#9b9b9b]">No slots on {DAY_LABELS[activeDay]}.</p>
          <button onClick={openAdd} className="mt-2 text-sm text-[#2563eb] hover:underline">
            Add a slot →
          </button>
        </div>
      ) : (
        <div className="space-y-2 mb-5">
          {daySlots.map((slot) => (
            <div
              key={slot.id}
              className="flex items-center gap-3 border border-[#e9e9e7] dark:border-[#2a2a2a] rounded-lg px-4 py-3"
            >
              <div className="text-xs text-[#9b9b9b] w-28 flex-shrink-0 tabular-nums">
                {fmt12(slot.start_time)} – {fmt12(slot.end_time)}
              </div>
              <div className="flex-1 min-w-0">
                <div className="text-sm font-medium text-[#1a1a1a] dark:text-[#e5e5e5] truncate">
                  {slot.subject_name}
                </div>
                <div className="text-xs text-[#9b9b9b]">{slot.type}</div>
              </div>
              <div className="flex gap-1">
                <button
                  onClick={() => openEdit(slot)}
                  className="text-xs text-[#6b6b6b] hover:text-[#1a1a1a] dark:hover:text-[#e5e5e5] px-2 py-1"
                >Edit</button>
                <button
                  onClick={() => handleDuplicate(slot.id)}
                  className="text-xs text-[#6b6b6b] hover:text-[#1a1a1a] dark:hover:text-[#e5e5e5] px-2 py-1"
                >Dup</button>
                <button
                  onClick={() => handleDelete(slot.id)}
                  className="text-xs text-[#dc2626] hover:opacity-80 px-2 py-1"
                >Del</button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Copy day */}
      {daySlots.length > 0 && (
        <div className="flex items-center gap-2 pt-4 border-t border-[#e9e9e7] dark:border-[#2a2a2a]">
          <span className="text-xs text-[#9b9b9b]">Copy {activeDay} to</span>
          <select
            value={copyTarget}
            onChange={(e) => setCopyTarget(e.target.value as DayOfWeek)}
            className="border border-[#e9e9e7] dark:border-[#333] rounded px-2 py-1 text-xs
                       bg-white dark:bg-[#191919] dark:text-[#e5e5e5]"
          >
            {DAYS.filter((d) => d !== activeDay).map((d) => (
              <option key={d} value={d}>{DAY_LABELS[d]}</option>
            ))}
          </select>
          <button onClick={handleCopyDay} className="btn-secondary text-xs">Copy</button>
        </div>
      )}
    </div>
  )
}
