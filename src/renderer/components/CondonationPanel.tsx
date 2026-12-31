import React, { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { parseLocalDate, toLocalDateStr } from '../../shared/dateUtils'
import type {
  AttendanceAdjustmentAccounted,
  AttendanceAdjustmentAuditEntry,
  ComponentType,
  CondonationApprovalStatus,
  CondonationCategory,
  CondonationPolicy,
  Subject,
} from '../../shared/types'
import ConfirmModal from './ConfirmModal'
import { toast } from './Toast'
import {
  IconAlertTriangle,
  IconCheck,
  IconHistory,
  IconPencil,
  IconPlus,
  IconRefresh,
  IconTrash,
  IconX,
} from './Icons'

const CATEGORY_META: Record<CondonationCategory, { label: string; cls: string }> = {
  official_duty: {
    label: 'Official Duty',
    cls: 'bg-indigo-50 text-indigo-700 border-indigo-200/70 dark:bg-indigo-500/15 dark:text-indigo-300 dark:border-indigo-500/25',
  },
  medical: {
    label: 'Medical',
    cls: 'bg-sky-50 text-sky-700 border-sky-200/70 dark:bg-sky-500/15 dark:text-sky-300 dark:border-sky-500/25',
  },
  other: {
    label: 'Other',
    cls: 'bg-slate-100 text-slate-700 border-slate-200/70 dark:bg-[#1a1f2e] dark:text-slate-300 dark:border-white/[0.1]',
  },
}

const STATUS_META: Record<CondonationApprovalStatus, { label: string; cls: string }> = {
  pending: { label: 'Pending', cls: 'status-yellow' },
  approved: { label: 'Approved', cls: 'status-green' },
  rejected: { label: 'Rejected', cls: 'status-red' },
}

const COMPONENT_OPTIONS: Array<{ value: '' | ComponentType; label: string }> = [
  { value: '', label: 'All eligible components (subject-wide)' },
  { value: 'Lecture', label: 'Lecture only' },
  { value: 'Practical', label: 'Practical only' },
  { value: 'Tutorial', label: 'Tutorial only' },
]

function formatShortDate(dateStr: string): string {
  return parseLocalDate(dateStr).toLocaleDateString('en-IN', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  })
}

function notifyAllChanged(): void {
  window.dispatchEvent(new CustomEvent('attendance-changed'))
  window.dispatchEvent(new CustomEvent('condonation-changed'))
}

interface CondonationPanelProps {
  subjectId?: number
  subjectName?: string
  subjects?: Subject[]
  title?: string
}

export default function CondonationPanel({
  subjectId,
  subjectName,
  subjects: passedSubjects,
  title = 'Duty & Medical Condonation Adjustments',
}: CondonationPanelProps) {
  const navigate = useNavigate()
  const [adjustments, setAdjustments] = useState<AttendanceAdjustmentAccounted[]>([])
  const [audit, setAudit] = useState<AttendanceAdjustmentAuditEntry[]>([])
  const [policy, setPolicy] = useState<CondonationPolicy>({
    credit_mode: 'count_as_present',
    scope_policy: 'allow_subject_wide',
  })
  const [subjects, setSubjects] = useState<Subject[]>(passedSubjects ?? [])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [statusFilter, setStatusFilter] = useState<'all' | CondonationApprovalStatus>('all')
  const [showAudit, setShowAudit] = useState(false)

  // Add / Edit Form State
  const [showForm, setShowForm] = useState(false)
  const [editingAdj, setEditingAdj] = useState<AttendanceAdjustmentAccounted | null>(null)
  const [formSubjectId, setFormSubjectId] = useState<string>(subjectId ? String(subjectId) : '')
  const [formCategory, setFormCategory] = useState<CondonationCategory>('official_duty')
  const [formComponent, setFormComponent] = useState<'' | ComponentType>('')
  const [formStartDate, setFormStartDate] = useState(() => toLocalDateStr(new Date()))
  const [formEndDate, setFormEndDate] = useState(() => toLocalDateStr(new Date()))
  const [formRequestedUnits, setFormRequestedUnits] = useState('1')
  const [formApprovedUnits, setFormApprovedUnits] = useState('1')
  const [formReason, setFormReason] = useState('')
  const [formError, setFormError] = useState('')
  const [savingForm, setSavingForm] = useState(false)

  // Decision modal state (Approve / Reject with explicit approved units & note)
  const [decisionTarget, setDecisionTarget] = useState<{
    adj: AttendanceAdjustmentAccounted
    mode: 'approved' | 'rejected'
  } | null>(null)
  const [decisionUnits, setDecisionUnits] = useState('1')
  const [decisionNote, setDecisionNote] = useState('')
  const [deciding, setDeciding] = useState(false)

  // Delete confirm
  const [deleteTarget, setDeleteTarget] = useState<AttendanceAdjustmentAccounted | null>(null)
  const [deleting, setDeleting] = useState(false)

  const load = useCallback(async () => {
    setLoadError(null)
    try {
      const [res, auditRows, fetchedSubjects] = await Promise.all([
        window.api.condonation.getAll(subjectId),
        window.api.condonation.getAudit(subjectId),
        passedSubjects ? Promise.resolve(passedSubjects) : window.api.subjects.getAll(),
      ])
      setPolicy(res.policy)
      setAdjustments(res.adjustments)
      setAudit(auditRows)
      setSubjects(fetchedSubjects)
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Failed to load condonation adjustments')
    } finally {
      setLoading(false)
    }
  }, [subjectId, passedSubjects])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    const onRefresh = () => {
      void load()
    }
    window.addEventListener('condonation-changed', onRefresh)
    window.addEventListener('attendance-changed', onRefresh)
    return () => {
      window.removeEventListener('condonation-changed', onRefresh)
      window.removeEventListener('attendance-changed', onRefresh)
    }
  }, [load])

  const openCreateForm = () => {
    const today = toLocalDateStr(new Date())
    setEditingAdj(null)
    setFormSubjectId(subjectId ? String(subjectId) : String(subjects[0]?.id ?? ''))
    setFormCategory('official_duty')
    setFormComponent(policy.scope_policy === 'component_only' ? 'Lecture' : '')
    setFormStartDate(today)
    setFormEndDate(today)
    setFormRequestedUnits('1')
    setFormApprovedUnits('1')
    setFormReason('')
    setFormError('')
    setShowForm(true)
  }

  const openEditForm = (adj: AttendanceAdjustmentAccounted) => {
    if (adj.subject_is_archived === 1) {
      toast('Restore this archived subject first before editing its adjustment', 'info')
      return
    }
    setEditingAdj(adj)
    setFormSubjectId(String(adj.subject_id))
    setFormCategory(adj.category)
    setFormComponent(adj.component_type ?? '')
    setFormStartDate(adj.start_date)
    setFormEndDate(adj.end_date)
    setFormRequestedUnits(String(adj.requested_units))
    setFormApprovedUnits(String(adj.approved_units))
    setFormReason(adj.reason ?? '')
    setFormError('')
    setShowForm(true)
  }

  const handleSaveForm = async (e: React.FormEvent) => {
    e.preventDefault()
    if (savingForm) return

    const sid = Number(formSubjectId)
    if (!Number.isInteger(sid) || sid <= 0) {
      setFormError('Select a subject')
      return
    }
    if (!formStartDate || !formEndDate) {
      setFormError('Start and end dates are required')
      return
    }
    if (formEndDate < formStartDate) {
      setFormError('End date must be on or after start date')
      return
    }
    if (policy.scope_policy === 'component_only' && !formComponent) {
      setFormError('Active policy requires selecting a specific component')
      return
    }
    const reqUnits = Number(formRequestedUnits)
    if (!Number.isInteger(reqUnits) || reqUnits <= 0) {
      setFormError('Requested units must be a whole number >= 1')
      return
    }

    setSavingForm(true)
    setFormError('')
    try {
      if (editingAdj) {
        const appUnits = Number(formApprovedUnits)
        if (editingAdj.approval_status === 'approved' && (!Number.isInteger(appUnits) || appUnits < 0)) {
          setFormError('Approved units must be an integer >= 0')
          setSavingForm(false)
          return
        }
        const archivedOriginal =
          editingAdj.subject_is_archived === 1 || !subjects.some((s) => s.id === editingAdj.subject_id)
        await window.api.condonation.update(editingAdj.id, {
          subject_id: archivedOriginal ? editingAdj.subject_id : sid,
          component_type: formComponent || null,
          category: formCategory,
          start_date: formStartDate,
          end_date: formEndDate,
          requested_units: reqUnits,
          ...(editingAdj.approval_status === 'approved' ? { approved_units: appUnits } : {}),
          reason: formReason.trim() || null,
        })
        toast('Adjustment updated', 'success')
      } else {
        await window.api.condonation.create({
          subject_id: sid,
          component_type: formComponent || null,
          category: formCategory,
          start_date: formStartDate,
          end_date: formEndDate,
          requested_units: reqUnits,
          reason: formReason.trim() || null,
        })
        toast('Submitted as pending — approve it to apply to adjusted attendance', 'info')
      }
      setShowForm(false)
      setEditingAdj(null)
      notifyAllChanged()
      await load()
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to save adjustment')
    } finally {
      setSavingForm(false)
    }
  }

  const openDecision = (adj: AttendanceAdjustmentAccounted, mode: 'approved' | 'rejected') => {
    setDecisionTarget({ adj, mode })
    setDecisionUnits(String(adj.requested_units))
    setDecisionNote(adj.decision_note ?? '')
  }

  const confirmDecision = async () => {
    if (!decisionTarget || deciding) return
    const { adj, mode } = decisionTarget
    const units = Number(decisionUnits)
    if (mode === 'approved' && (!Number.isInteger(units) || units < 0)) {
      toast('Approved units must be an integer >= 0', 'error')
      return
    }
    setDeciding(true)
    try {
      await window.api.condonation.decide(adj.id, {
        status: mode,
        ...(mode === 'approved' ? { approved_units: units } : {}),
        decision_note: decisionNote.trim() || null,
      })
      toast(
        mode === 'approved'
          ? `Approved (${units} unit${units === 1 ? '' : 's'})`
          : 'Marked adjustment rejected',
        'success'
      )
      setDecisionTarget(null)
      notifyAllChanged()
      await load()
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to record decision', 'error')
    } finally {
      setDeciding(false)
    }
  }

  const revokeToPending = async (adj: AttendanceAdjustmentAccounted) => {
    try {
      await window.api.condonation.decide(adj.id, {
        status: 'pending',
        decision_note: null,
      })
      toast('Reverted adjustment back to pending (0 units applied)', 'info')
      notifyAllChanged()
      await load()
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to revoke adjustment', 'error')
    }
  }

  const confirmDelete = async () => {
    if (!deleteTarget || deleting) return
    setDeleting(true)
    try {
      await window.api.condonation.delete(deleteTarget.id)
      toast('Adjustment deleted and remaining allocations updated', 'info')
      setDeleteTarget(null)
      notifyAllChanged()
      await load()
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to delete adjustment', 'error')
    } finally {
      setDeleting(false)
    }
  }

  const visibleAdjustments =
    statusFilter === 'all'
      ? adjustments
      : adjustments.filter((a) => a.approval_status === statusFilter)

  const summary = adjustments.reduce(
    (acc, a) => {
      if (a.approval_status === 'pending') acc.pending += 1
      if (a.approval_status === 'approved') {
        acc.approvedCount += 1
        acc.approvedUnits += a.approvedUnits
        acc.appliedUnits += a.appliedUnits
        acc.unusedUnits += a.unusedUnits
      }
      return acc
    },
    { pending: 0, approvedCount: 0, approvedUnits: 0, appliedUnits: 0, unusedUnits: 0 }
  )

  return (
    <div className="space-y-4">
      <div className="card p-0 overflow-hidden">
        <div className="px-4 py-3.5 border-b border-slate-100 dark:border-white/[0.06] flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              {title}
              {subjectName ? ` — ${subjectName}` : ''}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              1 unit = 1 recorded absent class. Actual records stay unchanged; component-specific and
              narrower-range adjustments claim eligible absences first so no absence is credited twice.
            </p>
          </div>
          <div className="flex items-center gap-2">
            {audit.length > 0 && (
              <button
                type="button"
                onClick={() => setShowAudit((v) => !v)}
                className="btn-secondary text-xs py-1.5 px-2.5"
              >
                <IconHistory size={13} />
                {showAudit ? 'Hide audit' : `Audit (${audit.length})`}
              </button>
            )}
            <button
              type="button"
              disabled={subjects.length === 0}
              onClick={openCreateForm}
              className="btn-primary text-xs py-1.5 px-3"
            >
              <IconPlus size={13} />
              Add adjustment
            </button>
          </div>
        </div>

        {/* Policy & Summary Bar */}
        <div className="px-4 py-2.5 bg-slate-50/70 dark:bg-[#0b0d12]/60 border-b border-slate-100 dark:border-white/[0.06] flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex flex-wrap items-center gap-2 text-slate-600 dark:text-slate-400">
            <span>
              Mode:{' '}
              <strong className="text-slate-800 dark:text-slate-200">
                {policy.credit_mode === 'exclude_from_total'
                  ? 'Exclude excused absences from total'
                  : 'Count excused absences as attended'}
              </strong>
            </span>
            <span>·</span>
            <span>
              Scope:{' '}
              <strong className="text-slate-800 dark:text-slate-200">
                {policy.scope_policy === 'component_only'
                  ? 'Component-specific only'
                  : 'Subject-wide & component-specific'}
              </strong>
            </span>
            <button
              type="button"
              onClick={() => navigate('/settings')}
              className="text-[#4f46e5] dark:text-indigo-400 hover:underline font-medium"
            >
              Change policy
            </button>
          </div>
          {summary.approvedCount > 0 && (
            <div className="flex items-center gap-2 tabular-nums font-medium">
              <span className="text-slate-700 dark:text-slate-300">
                Approved: {summary.approvedUnits}
              </span>
              <span className="text-emerald-600 dark:text-emerald-400">
                Applied: {summary.appliedUnits}
              </span>
              <span className="text-amber-600 dark:text-amber-400">
                Unused: {summary.unusedUnits}
              </span>
            </div>
          )}
        </div>

        {/* Status Filter Pills */}
        {adjustments.length > 0 && (
          <div className="px-4 py-2 border-b border-slate-100 dark:border-white/[0.06] flex flex-wrap items-center gap-1.5">
            {(['all', 'pending', 'approved', 'rejected'] as const).map((st) => {
              const count =
                st === 'all'
                  ? adjustments.length
                  : adjustments.filter((a) => a.approval_status === st).length
              return (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStatusFilter(st)}
                  className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors ${
                    statusFilter === st
                      ? 'bg-[#4f46e5] dark:bg-[#6366f1] text-white'
                      : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-[#1a1f2e]'
                  }`}
                >
                  {st.charAt(0).toUpperCase() + st.slice(1)} ({count})
                </button>
              )
            })}
          </div>
        )}

        {/* Inline Add/Edit Form */}
        {showForm && (
          <form
            onSubmit={(e) => void handleSaveForm(e)}
            className="p-4 border-b border-slate-100 dark:border-white/[0.06] bg-indigo-50/30 dark:bg-indigo-500/[0.04] space-y-3"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-700 dark:text-slate-200">
                {editingAdj ? 'Edit Adjustment' : 'Submit Condonation Adjustment (Pending)'}
              </h3>
              <button
                type="button"
                onClick={() => {
                  setShowForm(false)
                  setEditingAdj(null)
                }}
                aria-label="Close adjustment form"
                className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <IconX size={14} />
              </button>
            </div>

            {formError && (
              <div className="rounded-lg bg-red-50 dark:bg-red-500/15 border border-red-200 dark:border-red-500/30 px-3 py-2 text-xs text-red-700 dark:text-red-300">
                {formError}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {!subjectId && (
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Subject
                  </label>
                  <select
                    value={formSubjectId}
                    disabled={
                      !!editingAdj &&
                      (editingAdj.subject_is_archived === 1 ||
                        !subjects.some((s) => s.id === editingAdj.subject_id))
                    }
                    onChange={(e) => setFormSubjectId(e.target.value)}
                    className="input text-xs py-1.5 disabled:opacity-60"
                  >
                    {editingAdj &&
                      !subjects.some((s) => s.id === editingAdj.subject_id) && (
                        <option value={editingAdj.subject_id}>
                          {editingAdj.subject_name ?? 'Archived Subject'} (Archived)
                        </option>
                      )}
                    {subjects.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Category
                </label>
                <select
                  value={formCategory}
                  onChange={(e) => setFormCategory(e.target.value as CondonationCategory)}
                  className="input text-xs py-1.5"
                >
                  <option value="official_duty">Official Duty</option>
                  <option value="medical">Medical</option>
                  <option value="other">Other</option>
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Component Scope
                </label>
                <select
                  value={formComponent}
                  onChange={(e) => setFormComponent(e.target.value as '' | ComponentType)}
                  className="input text-xs py-1.5"
                >
                  {COMPONENT_OPTIONS.filter(
                    (opt) => policy.scope_policy !== 'component_only' || opt.value !== ''
                  ).map((opt) => (
                    <option key={opt.value || 'all'} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Start Date
                </label>
                <input
                  type="date"
                  value={formStartDate}
                  onChange={(e) => {
                    const next = e.target.value
                    setFormStartDate(next)
                    if (formEndDate < next) setFormEndDate(next)
                  }}
                  className="input text-xs py-1.5"
                />
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                  End Date
                </label>
                <input
                  type="date"
                  value={formEndDate}
                  min={formStartDate}
                  onChange={(e) => setFormEndDate(e.target.value)}
                  className="input text-xs py-1.5"
                />
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Requested Units
                </label>
                <input
                  type="number"
                  min={1}
                  step={1}
                  value={formRequestedUnits}
                  onChange={(e) => setFormRequestedUnits(e.target.value)}
                  className="input text-xs py-1.5"
                />
              </div>

              {editingAdj?.approval_status === 'approved' && (
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Approved Units
                  </label>
                  <input
                    type="number"
                    min={0}
                    step={1}
                    value={formApprovedUnits}
                    onChange={(e) => setFormApprovedUnits(e.target.value)}
                    className="input text-xs py-1.5"
                  />
                </div>
              )}
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                Reason / Supporting Notes
              </label>
              <input
                type="text"
                value={formReason}
                onChange={(e) => setFormReason(e.target.value)}
                placeholder="e.g. Technical symposium OD letter, Medical certificate Ref #..."
                className="input text-xs py-1.5"
              />
            </div>

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setShowForm(false)
                  setEditingAdj(null)
                }}
                className="btn-secondary text-xs py-1.5 px-3"
              >
                Cancel
              </button>
              <button type="submit" disabled={savingForm} className="btn-primary text-xs py-1.5 px-3">
                {savingForm ? 'Saving…' : editingAdj ? 'Save changes' : 'Submit as Pending'}
              </button>
            </div>
          </form>
        )}

        {/* List Body */}
        {loading ? (
          <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">Loading…</div>
        ) : loadError ? (
          <div className="p-6 text-center space-y-2">
            <div className="inline-flex items-center gap-1.5 text-xs text-red-600 dark:text-red-400">
              <IconAlertTriangle size={14} />
              <span>{loadError}</span>
            </div>
            <div>
              <button type="button" onClick={() => void load()} className="btn-secondary text-xs">
                <IconRefresh size={12} />
                Retry
              </button>
            </div>
          </div>
        ) : visibleAdjustments.length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
            {adjustments.length === 0
              ? 'No Official Duty or Medical condonation adjustments recorded yet.'
              : `No ${statusFilter} adjustments.`}
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-white/[0.06]">
            {visibleAdjustments.map((adj) => {
              const cat = CATEGORY_META[adj.category]
              const st = STATUS_META[adj.approval_status]
              const isSubjectArchived = adj.subject_is_archived === 1
              return (
                <div key={adj.id} className="p-4 space-y-2.5">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className={`text-[11px] px-2 py-0.5 rounded-full font-medium ${st.cls}`}>
                          {st.label}
                        </span>
                        <span
                          className={`badge border text-[10px] uppercase tracking-wider ${cat.cls}`}
                        >
                          {cat.label}
                        </span>
                        <span className="badge border border-slate-200 dark:border-white/[0.1] text-[10px] uppercase tracking-wider text-slate-600 dark:text-slate-300">
                          {adj.component_type ?? 'All Components'}
                        </span>
                        {!subjectId && adj.subject_name && (
                          <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                            {adj.subject_name}
                          </span>
                        )}
                        {isSubjectArchived && (
                          <span className="badge bg-slate-100 text-slate-600 dark:bg-[#1a1f2e] dark:text-slate-400 text-[10px]">
                            Archived subject
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-slate-600 dark:text-slate-400 tabular-nums">
                        {formatShortDate(adj.start_date)}
                        {adj.end_date !== adj.start_date
                          ? ` → ${formatShortDate(adj.end_date)}`
                          : ''}{' '}
                        · Requested: <strong className="text-slate-800 dark:text-slate-200">{adj.requested_units}</strong> · Eligible absences in range:{' '}
                        <strong className="text-slate-800 dark:text-slate-200">
                          {adj.eligibleAbsenceCount}
                        </strong>
                      </div>
                      {adj.reason && (
                        <p className="text-xs text-slate-600 dark:text-slate-400">{adj.reason}</p>
                      )}
                      {adj.decision_note && (
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 italic">
                          Decision note: {adj.decision_note}
                        </p>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 flex-shrink-0">
                      {adj.approval_status !== 'approved' && (
                        <button
                          type="button"
                          disabled={isSubjectArchived}
                          title={
                            isSubjectArchived
                              ? 'Restore archived subject before deciding adjustments'
                              : undefined
                          }
                          onClick={() => openDecision(adj, 'approved')}
                          className="btn-secondary text-xs py-1 px-2.5 text-emerald-700 dark:text-emerald-300 disabled:opacity-45 disabled:cursor-not-allowed"
                        >
                          <IconCheck size={12} />
                          Approve
                        </button>
                      )}
                      {adj.approval_status === 'pending' && (
                        <button
                          type="button"
                          disabled={isSubjectArchived}
                          title={
                            isSubjectArchived
                              ? 'Restore archived subject before deciding adjustments'
                              : undefined
                          }
                          onClick={() => openDecision(adj, 'rejected')}
                          className="btn-secondary text-xs py-1 px-2.5 text-red-600 dark:text-red-400 disabled:opacity-45 disabled:cursor-not-allowed"
                        >
                          <IconX size={12} />
                          Reject
                        </button>
                      )}
                      {adj.approval_status !== 'pending' && (
                        <button
                          type="button"
                          disabled={isSubjectArchived}
                          title={
                            isSubjectArchived
                              ? 'Restore archived subject before revoking adjustments'
                              : undefined
                          }
                          onClick={() => void revokeToPending(adj)}
                          className="btn-secondary text-xs py-1 px-2.5 disabled:opacity-45 disabled:cursor-not-allowed"
                        >
                          Revoke to Pending
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={isSubjectArchived}
                        title={
                          isSubjectArchived
                            ? 'Restore archived subject before editing adjustment'
                            : 'Edit adjustment'
                        }
                        onClick={() => openEditForm(adj)}
                        aria-label="Edit adjustment"
                        className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#1a1f2e] disabled:opacity-40 disabled:cursor-not-allowed"
                      >
                        <IconPencil size={13} />
                      </button>
                      <button
                        type="button"
                        disabled={isSubjectArchived}
                        title={
                          isSubjectArchived
                            ? 'Restore archived subject before deleting adjustment'
                            : 'Delete adjustment'
                        }
                        onClick={() => setDeleteTarget(adj)}
                        aria-label="Delete adjustment"
                        className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-500/10 disabled:opacity-40 disabled:cursor-not-allowed"
                      >
                        <IconTrash size={13} />
                      </button>
                    </div>
                  </div>

                  {/* Accounting Breakdown Row */}
                  <div className="rounded-lg bg-slate-50 dark:bg-[#0b0d12] border border-slate-200/70 dark:border-white/[0.06] px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs tabular-nums">
                    <div className="flex flex-wrap items-center gap-4">
                      <span>
                        Approved:{' '}
                        <strong className="text-slate-900 dark:text-slate-100">
                          {adj.approvedUnits}
                        </strong>
                      </span>
                      <span>
                        Applied:{' '}
                        <strong className="text-emerald-600 dark:text-emerald-400">
                          {adj.appliedUnits}
                        </strong>
                      </span>
                      <span>
                        Unused:{' '}
                        <strong
                          className={
                            adj.unusedUnits > 0
                              ? 'text-amber-600 dark:text-amber-400'
                              : 'text-slate-600 dark:text-slate-400'
                          }
                        >
                          {adj.unusedUnits}
                        </strong>
                      </span>
                    </div>
                    {adj.approval_status === 'pending' && (
                      <span className="text-slate-500 dark:text-slate-400">
                        Pending approval — does not affect adjusted attendance yet.
                      </span>
                    )}
                    {adj.approval_status === 'rejected' && (
                      <span className="text-slate-500 dark:text-slate-400">
                        Rejected — 0 units applied.
                      </span>
                    )}
                    {adj.unusedReason && (
                      <span className="text-amber-700 dark:text-amber-300">{adj.unusedReason}</span>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>

      {/* Collapsible Audit Trail */}
      {showAudit && audit.length > 0 && (
        <div className="card p-0 overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-100 dark:border-white/[0.06]">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Adjustment Audit Trail
            </h3>
          </div>
          <div className="divide-y divide-slate-100 dark:divide-white/[0.06] max-h-64 overflow-y-auto">
            {audit.map((entry) => (
              <div
                key={entry.id}
                className="px-4 py-2.5 flex items-center justify-between gap-3 text-xs"
              >
                <div className="min-w-0">
                  <span className="font-semibold uppercase text-slate-700 dark:text-slate-200 mr-2">
                    {entry.action}
                  </span>
                  {entry.subject_name && (
                    <span className="text-slate-600 dark:text-slate-400">
                      {entry.subject_name}
                    </span>
                  )}
                </div>
                <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums flex-shrink-0">
                  {new Date(entry.created_at).toLocaleString()}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Decision Modal (Approve / Reject) */}
      {decisionTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-xs"
          onKeyDown={(e) => {
            if (e.key === 'Escape' && !deciding) setDecisionTarget(null)
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            className="card max-w-md w-full p-5 space-y-4 shadow-2xl"
          >
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              {decisionTarget.mode === 'approved'
                ? 'Approve Condonation Adjustment'
                : 'Reject Condonation Adjustment'}
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {decisionTarget.adj.subject_name ?? subjectName} ·{' '}
              {formatShortDate(decisionTarget.adj.start_date)} to{' '}
              {formatShortDate(decisionTarget.adj.end_date)} ·{' '}
              {decisionTarget.adj.eligibleAbsenceCount} eligible absence
              {decisionTarget.adj.eligibleAbsenceCount === 1 ? '' : 's'} currently found.
            </p>

            {decisionTarget.mode === 'approved' && (
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Approved Units (Requested: {decisionTarget.adj.requested_units})
                </label>
                <input
                  type="number"
                  min={0}
                  step={1}
                  value={decisionUnits}
                  onChange={(e) => setDecisionUnits(e.target.value)}
                  className="input text-sm"
                />
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Decision Note (Optional)
              </label>
              <input
                type="text"
                value={decisionNote}
                onChange={(e) => setDecisionNote(e.target.value)}
                placeholder="e.g. Verified HOD/Dean signature"
                className="input text-sm"
              />
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={deciding}
                onClick={() => setDecisionTarget(null)}
                className="btn-secondary text-xs"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deciding}
                onClick={() => void confirmDecision()}
                className={
                  decisionTarget.mode === 'approved' ? 'btn-primary text-xs' : 'btn-danger text-xs'
                }
              >
                {deciding
                  ? 'Saving…'
                  : decisionTarget.mode === 'approved'
                  ? 'Confirm Approval'
                  : 'Confirm Rejection'}
              </button>
            </div>
          </div>
        </div>
      )}

      <ConfirmModal
        open={!!deleteTarget}
        title="Delete condonation adjustment?"
        message="This permanently removes the adjustment record (and keeps an entry in the audit trail). Any remaining overlapping approved adjustments will automatically re-allocate eligible absences."
        confirmLabel="Delete adjustment"
        variant="danger"
        loading={deleting}
        onConfirm={() => void confirmDelete()}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  )
}
