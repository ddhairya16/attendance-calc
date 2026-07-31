import React, { useEffect, useState, useCallback } from 'react'
import type { Subject } from '../../shared/types'

interface SubjectForm {
  name: string
  has_lecture: boolean
  has_practical: boolean
  has_tutorial: boolean
}

const EMPTY_FORM: SubjectForm = {
  name: '',
  has_lecture: true,
  has_practical: false,
  has_tutorial: false,
}

export default function SubjectsPage() {
  const [subjects, setSubjects] = useState<Subject[]>([])
  const [loading, setLoading] = useState(true)
  const [showForm, setShowForm] = useState(false)
  const [form, setForm] = useState<SubjectForm>(EMPTY_FORM)
  const [editId, setEditId] = useState<number | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    const subs = await window.api.subjects.getAll()
    setSubjects(subs)
    setLoading(false)
  }, [])

  useEffect(() => { load() }, [load])

  const openAdd = () => {
    setForm(EMPTY_FORM)
    setEditId(null)
    setError('')
    setShowForm(true)
  }

  const openEdit = (s: Subject) => {
    setForm({
      name: s.name,
      has_lecture: !!s.has_lecture,
      has_practical: !!s.has_practical,
      has_tutorial: !!s.has_tutorial,
    })
    setEditId(s.id)
    setError('')
    setShowForm(true)
  }

  const handleSave = async () => {
    if (!form.name.trim()) { setError('Name is required'); return }
    if (!form.has_lecture && !form.has_practical && !form.has_tutorial) {
      setError('Select at least one component')
      return
    }
    setSaving(true)
    setError('')
    try {
      if (editId !== null) {
        await window.api.subjects.update(editId, form)
      } else {
        await window.api.subjects.create(form)
      }
      setShowForm(false)
      await load()
    } catch {
      setError('Save failed. Please try again.')
    }
    setSaving(false)
  }

  const handleDelete = async (id: number, name: string) => {
    if (!confirm(`Delete "${name}"? This will also remove all timetable slots and attendance records.`)) return
    await window.api.subjects.delete(id)
    load()
  }

  if (loading) return <div className="flex items-center justify-center h-full text-sm text-[#9b9b9b]">Loading…</div>

  return (
    <div className="p-6 max-w-2xl mx-auto">
      <div className="flex items-center justify-between mb-6">
        <h1 className="text-xl font-semibold text-[#1a1a1a] dark:text-[#e5e5e5]">Subjects</h1>
        <button onClick={openAdd} className="btn-primary text-sm">+ Add subject</button>
      </div>

      {/* Form */}
      {showForm && (
        <div className="border border-[#e9e9e7] dark:border-[#2a2a2a] rounded-lg p-4 mb-5 bg-[#fafafa] dark:bg-[#252525]">
          <h2 className="text-sm font-medium mb-4 text-[#1a1a1a] dark:text-[#e5e5e5]">
            {editId ? 'Edit subject' : 'New subject'}
          </h2>
          <div className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-[#6b6b6b] mb-1.5">Subject name</label>
              <input
                type="text"
                placeholder="e.g. Mathematics"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                className="w-full border border-[#e9e9e7] rounded-lg px-3 py-2 text-sm
                           focus:border-[#2563eb] outline-none bg-white dark:bg-[#191919]
                           dark:border-[#333] dark:text-[#e5e5e5]"
                autoFocus
                onKeyDown={(e) => e.key === 'Enter' && handleSave()}
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#6b6b6b] mb-2">Components</label>
              <div className="flex gap-2">
                {(['has_lecture', 'has_practical', 'has_tutorial'] as const).map((key) => {
                  const labels = { has_lecture: 'Lecture', has_practical: 'Practical', has_tutorial: 'Tutorial' }
                  return (
                    <button
                      key={key}
                      onClick={() => setForm({ ...form, [key]: !form[key] })}
                      className={`px-3 py-1.5 rounded text-xs font-medium transition-colors ` +
                        (form[key]
                          ? 'bg-[#2563eb] text-white'
                          : 'bg-[#f7f7f5] dark:bg-[#2a2a2a] text-[#6b6b6b] border border-[#e9e9e7] dark:border-[#333] hover:bg-[#efefed]')}
                    >
                      {labels[key]}
                    </button>
                  )
                })}
              </div>
            </div>
            {error && <p className="text-xs text-[#dc2626]">{error}</p>}
            <div className="flex gap-2 pt-1">
              <button onClick={handleSave} disabled={saving} className="btn-primary text-sm">
                {saving ? 'Saving…' : editId ? 'Save changes' : 'Add subject'}
              </button>
              <button onClick={() => setShowForm(false)} className="btn-secondary text-sm">Cancel</button>
            </div>
          </div>
        </div>
      )}

      {/* Subject list */}
      {subjects.length === 0 ? (
        <div className="border border-dashed border-[#e9e9e7] dark:border-[#2a2a2a] rounded-lg p-10 text-center">
          <p className="text-sm text-[#9b9b9b]">No subjects yet. Add your first subject.</p>
        </div>
      ) : (
        <div className="space-y-2">
          {subjects.map((s) => (
            <div
              key={s.id}
              className="flex items-center gap-3 border border-[#e9e9e7] dark:border-[#2a2a2a]
                         rounded-lg px-4 py-3"
            >
              <div className="flex-1 min-w-0">
                <div className="text-sm font-medium text-[#1a1a1a] dark:text-[#e5e5e5]">{s.name}</div>
                <div className="flex gap-1.5 mt-1">
                  {s.has_lecture ? <span className="badge bg-[#dbeafe] text-[#1d4ed8]">Lecture</span> : null}
                  {s.has_practical ? <span className="badge bg-[#dcfce7] text-[#16a34a]">Practical</span> : null}
                  {s.has_tutorial ? <span className="badge bg-[#fef9c3] text-[#ca8a04]">Tutorial</span> : null}
                </div>
              </div>
              <button
                onClick={() => openEdit(s)}
                className="text-xs text-[#6b6b6b] hover:text-[#1a1a1a] dark:hover:text-[#e5e5e5] transition-colors px-2 py-1"
              >
                Edit
              </button>
              <button
                onClick={() => handleDelete(s.id, s.name)}
                className="text-xs text-[#dc2626] hover:opacity-80 px-2 py-1"
              >
                Delete
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
