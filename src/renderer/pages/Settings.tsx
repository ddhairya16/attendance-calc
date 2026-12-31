import React, { useEffect, useState, useCallback, useRef } from 'react'
import { toLocalDateStr } from '../../shared/dateUtils'
import { getPresetConfig, normalizeAndValidateGradingConfig } from '../../shared/gradeMath'
import type {
  BackupInfo,
  CondonationCreditMode,
  CondonationScopePolicy,
  DayOfWeek,
  ExportData,
  GradingProfile,
  GradingScaleConfig,
  Holiday,
  HolidayImpactSummary,
  PurgeSummary,
  Semester,
} from '../../shared/types'
import ConfirmModal from '../components/ConfirmModal'
import GradingProfileEditor from '../components/GradingProfileEditor'
import NewSemesterModal from '../components/NewSemesterModal'
import { toast } from '../components/Toast'
import { clearUndoHistory } from '../utils/undoRedo'
import {
  IconAlertTriangle,
  IconDownload,
  IconUpload,
  IconFolderOpen,
  IconRotateCcw,
  IconPlus,
  IconPlusCircle,
  IconPencil,
  IconRefresh,
  IconTrash,
  IconSun,
  IconMoon,
} from '../components/Icons'

const ALL_DAYS: DayOfWeek[] = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

function Section({
  title,
  action,
  children,
}: {
  title: string
  action?: React.ReactNode
  children: React.ReactNode
}) {
  return (
    <div className="mb-7">
      <div className="flex items-center justify-between gap-2 mb-3">
        <h2 className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider">
          {title}
        </h2>
        {action}
      </div>
      <div className="card p-0 overflow-hidden">{children}</div>
    </div>
  )
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4 px-4 py-3 border-b border-slate-100 dark:border-white/[0.06] last:border-0">
      <span className="text-sm text-slate-600 dark:text-slate-400">{label}</span>
      <div className="flex-shrink-0">{children}</div>
    </div>
  )
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

function isValidImportObject(data: unknown): data is ExportData {
  if (!data || typeof data !== 'object') return false
  const d = data as Partial<ExportData>
  if (!d.semester || typeof d.semester !== 'object') return false
  if (typeof d.semester.name !== 'string' || !d.semester.name.trim()) return false
  if (typeof d.semester.start_date !== 'string' || typeof d.semester.end_date !== 'string') {
    return false
  }
  if (d.semester.end_date <= d.semester.start_date) return false
  if (
    typeof d.semester.requirement !== 'number' ||
    d.semester.requirement < 0 ||
    d.semester.requirement > 100
  ) {
    return false
  }
  const wd = Array.isArray(d.semester.working_days)
    ? d.semester.working_days
    : typeof d.semester.working_days === 'string'
    ? (() => {
        try {
          return JSON.parse(d.semester.working_days as unknown as string)
        } catch {
          return null
        }
      })()
    : null
  if (!Array.isArray(wd) || wd.length === 0) return false
  if (!Array.isArray(d.subjects) || !Array.isArray(d.slots)) return false
  return true
}

export default function SettingsPage() {
  const [semester, setSemester] = useState<Semester | null>(null)
  const [allSemesters, setAllSemesters] = useState<Semester[]>([])
  const [holidays, setHolidays] = useState<Holiday[]>([])
  const [backups, setBackups] = useState<BackupInfo[]>([])
  const [appVersion, setAppVersion] = useState<string>('')
  const [theme, setTheme] = useState<'light' | 'dark'>('light')
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)

  // Grading profiles
  const [gradingProfiles, setGradingProfiles] = useState<GradingProfile[]>([])
  const [editingProfileId, setEditingProfileId] = useState<number | 'new' | null>(null)
  const [profileDraft, setProfileDraft] = useState<GradingScaleConfig>(() => getPresetConfig('gpa_4'))
  const [savingProfile, setSavingProfile] = useState(false)

  // New semester modal
  const [newSemModalOpen, setNewSemModalOpen] = useState(false)
  const [switchingSemester, setSwitchingSemester] = useState(false)

  // Edit semester
  const [editSem, setEditSem] = useState(false)
  const [semError, setSemError] = useState('')
  const [savingSem, setSavingSem] = useState(false)
  const [savingPolicy, setSavingPolicy] = useState(false)
  const [semForm, setSemForm] = useState({
    semesterName: '',
    startDate: '',
    endDate: '',
    requirement: '75',
    workingDays: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'] as DayOfWeek[],
  })

  // Holiday form
  const [showHolForm, setShowHolForm] = useState(false)
  const [editHolId, setEditHolId] = useState<number | null>(null)
  const [holError, setHolError] = useState('')
  const [savingHol, setSavingHol] = useState(false)
  const [holForm, setHolForm] = useState({
    name: '',
    startDate: '',
    endDate: '',
    type: 'full_day' as Holiday['type'],
  })

  // Confirm modals
  const [deleteHolTarget, setDeleteHolTarget] = useState<Holiday | null>(null)
  const [deleteHolImpact, setDeleteHolImpact] = useState<HolidayImpactSummary | null>(null)
  const [deleteRebackfillDates, setDeleteRebackfillDates] = useState(false)
  const [deletingHol, setDeletingHol] = useState(false)
  const [holidayImpactPrompt, setHolidayImpactPrompt] = useState<{
    mode: 'create' | 'update'
    holidayId: number | null
    payload: {
      name: string
      startDate: string
      endDate: string
      type: Holiday['type']
    }
    impact: HolidayImpactSummary
  } | null>(null)
  const [rebackfillRemovedDates, setRebackfillRemovedDates] = useState(false)
  const [restoreTarget, setRestoreTarget] = useState<BackupInfo | null>(null)
  const [restoring, setRestoring] = useState(false)
  const [pendingImportData, setPendingImportData] = useState<ExportData | null>(null)
  const [importing, setImporting] = useState(false)
  const [busySemId, setBusySemId] = useState<number | null>(null)
  const [purgeSemTarget, setPurgeSemTarget] = useState<Semester | null>(null)
  const [purgeSemSummary, setPurgeSemSummary] = useState<PurgeSummary | null>(null)
  const [loadingPurgeSemSummary, setLoadingPurgeSemSummary] = useState(false)
  const [purgeSemConfirmName, setPurgeSemConfirmName] = useState('')
  const [purgingSem, setPurgingSem] = useState(false)

  const reqIdRef = useRef(0)
  const purgeSemReqIdRef = useRef(0)
  const mountedRef = useRef(true)
  const skipNextAttendanceEventRef = useRef(false)
  const editSemRef = useRef(editSem)
  editSemRef.current = editSem
  const purgeSemInputRef = useRef<HTMLInputElement>(null)
  const purgeSemPrevFocusRef = useRef<HTMLElement | null>(null)
  const purgingSemRef = useRef(purgingSem)
  purgingSemRef.current = purgingSem
  const holImpactCancelRef = useRef<HTMLButtonElement>(null)
  const holImpactPrevFocusRef = useRef<HTMLElement | null>(null)
  const savingHolRef = useRef(savingHol)
  savingHolRef.current = savingHol
  const deleteHolCancelRef = useRef<HTMLButtonElement>(null)
  const deleteHolPrevFocusRef = useRef<HTMLElement | null>(null)
  const deletingHolRef = useRef(deletingHol)
  deletingHolRef.current = deletingHol

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  useEffect(() => {
    if (!purgeSemTarget) return
    purgeSemPrevFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null
    const rafId = requestAnimationFrame(() => {
      purgeSemInputRef.current?.focus()
    })
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !purgingSemRef.current) {
        e.preventDefault()
        setPurgeSemTarget(null)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => {
      cancelAnimationFrame(rafId)
      window.removeEventListener('keydown', onKeyDown)
      if (purgeSemPrevFocusRef.current?.isConnected) {
        purgeSemPrevFocusRef.current.focus()
      }
      purgeSemPrevFocusRef.current = null
    }
  }, [purgeSemTarget])

  useEffect(() => {
    if (!holidayImpactPrompt) return
    holImpactPrevFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null
    const rafId = requestAnimationFrame(() => {
      holImpactCancelRef.current?.focus()
    })
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !savingHolRef.current) {
        e.preventDefault()
        setHolidayImpactPrompt(null)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => {
      cancelAnimationFrame(rafId)
      window.removeEventListener('keydown', onKeyDown)
      if (holImpactPrevFocusRef.current?.isConnected) {
        holImpactPrevFocusRef.current.focus()
      }
      holImpactPrevFocusRef.current = null
    }
  }, [holidayImpactPrompt])

  useEffect(() => {
    if (!deleteHolTarget) return
    deleteHolPrevFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null
    const rafId = requestAnimationFrame(() => {
      deleteHolCancelRef.current?.focus()
    })
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !deletingHolRef.current) {
        e.preventDefault()
        setDeleteHolTarget(null)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => {
      cancelAnimationFrame(rafId)
      window.removeEventListener('keydown', onKeyDown)
      if (deleteHolPrevFocusRef.current?.isConnected) {
        deleteHolPrevFocusRef.current.focus()
      }
      deleteHolPrevFocusRef.current = null
    }
  }, [deleteHolTarget])

  const resetTransientForms = useCallback(() => {
    setEditSem(false)
    setSemError('')
    setShowHolForm(false)
    setEditHolId(null)
    setHolError('')
    setHolidayImpactPrompt(null)
    setDeleteHolTarget(null)
    setDeleteHolImpact(null)
    setPendingImportData(null)
    setPurgeSemTarget(null)
    setPurgeSemSummary(null)
    setPurgeSemConfirmName('')
  }, [])

  const populateSemForm = useCallback((sem: Semester | null) => {
    if (!sem) return
    const wd = Array.isArray(sem.working_days)
      ? sem.working_days
      : (JSON.parse(sem.working_days as unknown as string) as DayOfWeek[])
    setSemForm({
      semesterName: sem.name,
      startDate: sem.start_date,
      endDate: sem.end_date,
      requirement: String(sem.requirement),
      workingDays: wd,
    })
  }, [])

  const load = useCallback(async () => {
    const reqId = ++reqIdRef.current
    setLoadError(null)
    try {
      const [sem, sems, hols, bups, ver, savedTheme, profs] = await Promise.all([
        window.api.semester.getActive(),
        window.api.semester.getAll(),
        window.api.holidays.getAll(),
        window.api.backups.list(),
        window.api.app.getVersion(),
        window.api.settings.getTheme(),
        window.api.grading.getProfiles(),
      ])
      if (!mountedRef.current || reqId !== reqIdRef.current) return
      setSemester(sem)
      setAllSemesters(sems)
      if (!editSemRef.current) {
        populateSemForm(sem)
      }
      setHolidays(hols)
      setBackups(bups)
      setAppVersion(ver)
      setTheme(savedTheme)
      setGradingProfiles(profs)
      setLoadError(null)
    } catch (err) {
      if (mountedRef.current && reqId === reqIdRef.current) {
        setLoadError(err instanceof Error ? err.message : 'Failed to load settings')
      }
    } finally {
      if (mountedRef.current && reqId === reqIdRef.current) {
        setLoading(false)
      }
    }
  }, [populateSemForm])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    const onThemeChanged = (e: Event) => {
      const next = (e as CustomEvent<'light' | 'dark'>).detail
      if (next === 'light' || next === 'dark') {
        setTheme(next)
      }
    }
    const onAttendanceChanged = (e: Event) => {
      if (skipNextAttendanceEventRef.current) {
        skipNextAttendanceEventRef.current = false
        return
      }
      const isBackground = Boolean(
        (e as CustomEvent<{ background?: boolean }>)?.detail?.background
      )
      if (!isBackground) {
        resetTransientForms()
      }
      void load()
    }
    window.addEventListener('theme-changed', onThemeChanged)
    window.addEventListener('attendance-changed', onAttendanceChanged)
    return () => {
      window.removeEventListener('theme-changed', onThemeChanged)
      window.removeEventListener('attendance-changed', onAttendanceChanged)
    }
  }, [load, resetTransientForms])

  const openEditSemester = () => {
    populateSemForm(semester)
    setSemError('')
    setEditSem(true)
  }

  const saveSemester = async () => {
    if (!semester) return
    const trimmedName = semForm.semesterName.trim()
    if (!trimmedName) {
      setSemError('Semester name is required')
      return
    }
    if (!semForm.startDate || !semForm.endDate) {
      setSemError('Start and end dates are required')
      return
    }
    if (semForm.endDate <= semForm.startDate) {
      setSemError('End date must be after start date')
      return
    }
    const req = Number(semForm.requirement)
    if (!semForm.requirement.trim() || !Number.isFinite(req) || req < 0 || req > 100) {
      setSemError('Requirement must be between 0 and 100')
      return
    }
    if (semForm.workingDays.length === 0) {
      setSemError('Select at least one working day')
      return
    }

    setSavingSem(true)
    setSemError('')
    try {
      await window.api.semester.update(semester.id, {
        semesterName: trimmedName,
        startDate: semForm.startDate,
        endDate: semForm.endDate,
        requirement: req,
        workingDays: semForm.workingDays,
      })
      if (!mountedRef.current) return
      setEditSem(false)
      toast('Semester settings saved', 'success')
      skipNextAttendanceEventRef.current = true
      window.dispatchEvent(new CustomEvent('attendance-changed'))
      await load()
    } catch (e) {
      if (mountedRef.current) {
        setSemError(e instanceof Error ? e.message : 'Failed to save semester settings')
      }
    } finally {
      if (mountedRef.current) {
        setSavingSem(false)
      }
    }
  }

  const handleSwitchSemester = async (id: number) => {
    if (switchingSemester) return
    if (semester && id === semester.id) return
    setSwitchingSemester(true)
    try {
      await window.api.semester.setActive(id)
      clearUndoHistory()
      await window.api.attendance.sync().catch(() => {})
      if (!mountedRef.current) return
      resetTransientForms()
      toast('Switched active semester', 'success')
      skipNextAttendanceEventRef.current = true
      window.dispatchEvent(new CustomEvent('attendance-changed'))
      window.dispatchEvent(new CustomEvent('chapters-changed'))
      await load()
    } catch {
      toast('Failed to switch semester', 'error')
    } finally {
      if (mountedRef.current) {
        setSwitchingSemester(false)
      }
    }
  }

  const handleArchiveSemester = async (s: Semester) => {
    if (s.is_active === 1 || busySemId !== null) return
    setBusySemId(s.id)
    try {
      await window.api.semester.archive(s.id)
      clearUndoHistory()
      if (!mountedRef.current) return
      toast(`Archived "${s.name}"`, 'info')
      skipNextAttendanceEventRef.current = true
      window.dispatchEvent(new CustomEvent('attendance-changed'))
      window.dispatchEvent(new CustomEvent('chapters-changed'))
      await load()
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Failed to archive semester', 'error')
    } finally {
      if (mountedRef.current) setBusySemId(null)
    }
  }

  const handleRestoreSemester = async (s: Semester) => {
    if (busySemId !== null) return
    setBusySemId(s.id)
    try {
      await window.api.semester.restore(s.id)
      if (!mountedRef.current) return
      toast(`Restored "${s.name}"`, 'success')
      skipNextAttendanceEventRef.current = true
      window.dispatchEvent(new CustomEvent('attendance-changed'))
      window.dispatchEvent(new CustomEvent('chapters-changed'))
      await load()
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Failed to restore semester', 'error')
    } finally {
      if (mountedRef.current) setBusySemId(null)
    }
  }

  const openSemesterPurgeDialog = async (s: Semester) => {
    if (s.is_active === 1) return
    const reqId = ++purgeSemReqIdRef.current
    setPurgeSemTarget(s)
    setPurgeSemSummary(null)
    setPurgeSemConfirmName('')
    setLoadingPurgeSemSummary(true)
    try {
      const summary = await window.api.semester.getPurgeSummary(s.id)
      if (!mountedRef.current || reqId !== purgeSemReqIdRef.current) return
      setPurgeSemSummary(summary)
    } catch {
      if (mountedRef.current && reqId === purgeSemReqIdRef.current) {
        toast('Failed to load semester deletion summary', 'error')
        setPurgeSemTarget(null)
      }
    } finally {
      if (mountedRef.current && reqId === purgeSemReqIdRef.current) {
        setLoadingPurgeSemSummary(false)
      }
    }
  }

  const confirmPurgeSemester = async () => {
    if (!purgeSemTarget || purgeSemConfirmName !== purgeSemTarget.name || purgingSem) return
    setPurgingSem(true)
    try {
      await window.api.semester.purge(purgeSemTarget.id)
      clearUndoHistory()
      if (!mountedRef.current) return
      toast(`Permanently deleted "${purgeSemTarget.name}"`, 'success')
      setPurgeSemTarget(null)
      setPurgeSemSummary(null)
      setPurgeSemConfirmName('')
      skipNextAttendanceEventRef.current = true
      window.dispatchEvent(new CustomEvent('attendance-changed'))
      window.dispatchEvent(new CustomEvent('chapters-changed'))
      await load()
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Failed to permanently delete semester', 'error')
    } finally {
      if (mountedRef.current) setPurgingSem(false)
    }
  }

  const toggleWorkingDay = (day: DayOfWeek) => {
    setSemForm((f) => ({
      ...f,
      workingDays: f.workingDays.includes(day)
        ? f.workingDays.filter((d) => d !== day)
        : [...f.workingDays, day],
    }))
    if (semError) setSemError('')
  }

  const openAddHoliday = () => {
    setHolForm({ name: '', startDate: '', endDate: '', type: 'full_day' })
    setEditHolId(null)
    setHolError('')
    setShowHolForm(true)
  }

  const openEditHoliday = (h: Holiday) => {
    setHolForm({
      name: h.name,
      startDate: h.start_date,
      endDate: h.end_date,
      type: h.type,
    })
    setEditHolId(h.id)
    setHolError('')
    setShowHolForm(true)
  }

  const commitHolidaySave = async (options: {
    mode: 'create' | 'update'
    holidayId: number | null
    payload: {
      name: string
      startDate: string
      endDate: string
      type: Holiday['type']
    }
    confirmRemoveAutoMarked: boolean
    rebackfillRemoved: boolean
  }) => {
    setSavingHol(true)
    setHolError('')
    try {
      if (options.mode === 'update' && options.holidayId !== null) {
        const res = await window.api.holidays.update(options.holidayId, {
          ...options.payload,
          confirmRemoveAutoMarked: options.confirmRemoveAutoMarked,
          rebackfillRemovedDates: options.rebackfillRemoved,
        })
        if (res.requiresConfirmation && !options.confirmRemoveAutoMarked) {
          setHolidayImpactPrompt({
            mode: 'update',
            holidayId: options.holidayId,
            payload: options.payload,
            impact: {
              autoMarkedCount: res.autoMarkedCount ?? 0,
              manualCount: 0,
              removedDates: [],
            },
          })
          setRebackfillRemovedDates(false)
          return
        }
        toast(
          res.rebackfilledCount && res.rebackfilledCount > 0
            ? `Holiday updated — re-backfilled ${res.rebackfilledCount} class${res.rebackfilledCount !== 1 ? 'es' : ''}`
            : 'Holiday updated',
          'success'
        )
      } else {
        const res = await window.api.holidays.create({
          ...options.payload,
          confirmRemoveAutoMarked: options.confirmRemoveAutoMarked,
        })
        if (res.requiresConfirmation && !options.confirmRemoveAutoMarked) {
          setHolidayImpactPrompt({
            mode: 'create',
            holidayId: null,
            payload: options.payload,
            impact: {
              autoMarkedCount: res.autoMarkedCount ?? 0,
              manualCount: 0,
              removedDates: [],
            },
          })
          setRebackfillRemovedDates(false)
          return
        }
        toast('Holiday added', 'success')
      }
      if (!mountedRef.current) return
      setHolidayImpactPrompt(null)
      setShowHolForm(false)
      setEditHolId(null)
      skipNextAttendanceEventRef.current = true
      window.dispatchEvent(new CustomEvent('attendance-changed'))
      await load()
    } catch (e) {
      if (mountedRef.current) {
        setHolError(e instanceof Error ? e.message : 'Failed to save holiday')
        setHolidayImpactPrompt(null)
      }
    } finally {
      if (mountedRef.current) {
        setSavingHol(false)
      }
    }
  }

  const saveHoliday = async () => {
    const trimmedName = holForm.name.trim()
    if (!trimmedName) {
      setHolError('Holiday name is required')
      return
    }
    if (!holForm.startDate) {
      setHolError('Start date is required')
      return
    }
    const endDate = holForm.endDate || holForm.startDate
    if (endDate < holForm.startDate) {
      setHolError('End date must be on or after start date')
      return
    }

    const payload = {
      name: trimmedName,
      startDate: holForm.startDate,
      endDate,
      type: holForm.type,
    }
    const mode = editHolId !== null ? 'update' : 'create'

    setSavingHol(true)
    setHolError('')
    try {
      const impact = await window.api.holidays.previewImpact({
        id: editHolId ?? undefined,
        startDate: payload.startDate,
        endDate: payload.endDate,
        action: mode,
      })
      if (!mountedRef.current) return

      if (impact.autoMarkedCount > 0 || (mode === 'update' && impact.removedDates.length > 0)) {
        setRebackfillRemovedDates(false)
        setHolidayImpactPrompt({
          mode,
          holidayId: editHolId,
          payload,
          impact,
        })
        setSavingHol(false)
        return
      }
    } catch (e) {
      if (mountedRef.current) {
        setHolError(e instanceof Error ? e.message : 'Failed to preview holiday impact')
        setSavingHol(false)
      }
      return
    }

    await commitHolidaySave({
      mode,
      holidayId: editHolId,
      payload,
      confirmRemoveAutoMarked: false,
      rebackfillRemoved: false,
    })
  }

  const openDeleteHolidayDialog = async (h: Holiday) => {
    setDeleteHolTarget(h)
    setDeleteHolImpact(null)
    setDeleteRebackfillDates(false)
    try {
      const impact = await window.api.holidays.previewImpact({
        id: h.id,
        startDate: h.start_date,
        endDate: h.end_date,
        action: 'delete',
      })
      if (mountedRef.current) {
        setDeleteHolImpact(impact)
      }
    } catch {
      // Non-fatal: user can still confirm delete without preview counts
    }
  }

  const confirmDeleteHoliday = async () => {
    if (!deleteHolTarget) return
    setDeletingHol(true)
    try {
      const res = await window.api.holidays.delete(deleteHolTarget.id, {
        rebackfillDates: deleteRebackfillDates,
      })
      if (!mountedRef.current) return
      if (editHolId === deleteHolTarget.id) {
        setShowHolForm(false)
        setEditHolId(null)
        setHolError('')
      }
      toast(
        res.rebackfilledCount && res.rebackfilledCount > 0
          ? `Deleted "${deleteHolTarget.name}" — re-backfilled ${res.rebackfilledCount} class${res.rebackfilledCount !== 1 ? 'es' : ''}`
          : `Deleted "${deleteHolTarget.name}"`,
        'success'
      )
      setDeleteHolTarget(null)
      setDeleteHolImpact(null)
      skipNextAttendanceEventRef.current = true
      window.dispatchEvent(new CustomEvent('attendance-changed'))
      await load()
    } catch {
      toast('Failed to delete holiday', 'error')
    } finally {
      if (mountedRef.current) {
        setDeletingHol(false)
      }
    }
  }

  const handleExport = async (semesterId?: number) => {
    try {
      const data = await window.api.data.export(semesterId)
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `attendance-export-${toLocalDateStr(new Date())}.json`
      a.click()
      URL.revokeObjectURL(url)
      toast('Data exported', 'success')
    } catch {
      toast('Export failed', 'error')
    }
  }

  const handlePickImportFile = () => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = '.json'
    input.onchange = async (e) => {
      const file = (e.target as HTMLInputElement).files?.[0]
      if (!file) return
      try {
        const text = await file.text()
        const parsed: unknown = JSON.parse(text)
        if (!isValidImportObject(parsed)) {
          toast('Invalid semester JSON format', 'error')
          return
        }
        setPendingImportData(parsed)
      } catch {
        toast('Could not parse JSON file', 'error')
      }
    }
    input.click()
  }

  const confirmImport = async () => {
    if (!pendingImportData) return
    setImporting(true)
    try {
      await window.api.data.importTemplate(pendingImportData)
      clearUndoHistory()
      if (!mountedRef.current) return
      resetTransientForms()
      toast('Semester imported and activated!', 'success')
      skipNextAttendanceEventRef.current = true
      window.dispatchEvent(new CustomEvent('attendance-changed'))
      window.dispatchEvent(new CustomEvent('chapters-changed'))
      await load()
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Import failed', 'error')
    } finally {
      if (mountedRef.current) {
        setImporting(false)
      }
    }
  }

  const confirmRestoreBackup = async () => {
    if (!restoreTarget) return
    setRestoring(true)
    try {
      await window.api.backups.restore(restoreTarget.name)
      clearUndoHistory()
      if (!mountedRef.current) return
      resetTransientForms()
      toast(`Restored backup "${restoreTarget.name}"`, 'success')
      setRestoreTarget(null)
      skipNextAttendanceEventRef.current = true
      window.dispatchEvent(new CustomEvent('attendance-changed'))
      window.dispatchEvent(new CustomEvent('chapters-changed'))
      await load()
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Failed to restore backup', 'error')
    } finally {
      if (mountedRef.current) {
        setRestoring(false)
      }
    }
  }

  const handleOpenBackupFolder = async () => {
    try {
      await window.api.backups.openFolder()
    } catch {
      toast('Failed to open backups folder', 'error')
    }
  }

  const toggleTheme = async (next: 'light' | 'dark') => {
    setTheme(next)
    try {
      await window.api.settings.setTheme(next)
      window.dispatchEvent(new CustomEvent('theme-changed', { detail: next }))
    } catch {
      toast('Failed to save theme', 'error')
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center h-full text-sm text-slate-500 dark:text-slate-400">
        Loading…
      </div>
    )
  }

  if (loadError && !semester && allSemesters.length === 0) {
    return (
      <div className="p-6 max-w-2xl mx-auto">
        <div className="card p-6 text-center max-w-md mx-auto mt-8">
          <div className="w-10 h-10 rounded-xl bg-red-50 text-red-600 ring-1 ring-inset ring-red-200/70 dark:bg-red-500/15 dark:text-red-400 dark:ring-red-500/20 flex items-center justify-center mx-auto mb-3">
            <IconAlertTriangle size={20} />
          </div>
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Could not load settings
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 mb-4 break-words">
            {loadError}
          </p>
          <button
            type="button"
            onClick={() => {
              setLoading(true)
              void load()
            }}
            className="btn-primary text-xs"
          >
            <IconRefresh size={13} />
            Retry
          </button>
        </div>
      </div>
    )
  }

  const selectableSemesters = allSemesters.filter((s) => s.is_archived !== 1)

  return (
    <div className="p-6 max-w-2xl mx-auto">
      {loadError && (
        <div className="mb-4 rounded-xl border border-red-200 dark:border-red-500/30 bg-red-50 dark:bg-red-500/10 px-4 py-3 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs text-red-700 dark:text-red-300 min-w-0">
            <IconAlertTriangle size={15} className="flex-shrink-0" />
            <span className="truncate">{loadError}</span>
          </div>
          <button
            type="button"
            onClick={() => void load()}
            className="btn-secondary text-xs py-1 px-2.5 flex-shrink-0"
          >
            <IconRefresh size={12} />
            Retry
          </button>
        </div>
      )}
      <div className="mb-6">
        <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
          Settings
        </h1>
        <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
          Manage semesters, holidays, backups, and appearance
        </p>
      </div>

      {/* Semesters: Switcher + New Semester */}
      <Section
        title="Semesters"
        action={
          <button
            type="button"
            onClick={() => setNewSemModalOpen(true)}
            className="btn-primary text-xs"
          >
            <IconPlusCircle size={14} />
            New Semester
          </button>
        }
      >
        <Row label="Active semester">
          {selectableSemesters.length > 1 ? (
            <select
              aria-label="Active semester"
              disabled={switchingSemester}
              value={semester?.id ?? ''}
              onChange={(e) => void handleSwitchSemester(Number(e.target.value))}
              className="border border-slate-200 dark:border-white/[0.1] rounded-lg px-2.5 py-1.5 text-xs
                         bg-white dark:bg-[#0b0d12] text-slate-900 dark:text-slate-100 disabled:opacity-50"
            >
              {selectableSemesters.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.start_date} → {s.end_date})
                </option>
              ))}
            </select>
          ) : (
            <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
              {semester?.name ?? 'None'}
            </span>
          )}
        </Row>
        <Row label="Stored semesters">
          <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {allSemesters.length} semester{allSemesters.length !== 1 ? 's' : ''} saved
          </span>
        </Row>
        {allSemesters.map((s) => {
          const isCurrent = s.is_active === 1 && s.is_archived !== 1
          const isArchived = s.is_archived === 1
          const isBusy = busySemId === s.id
          return (
            <div
              key={s.id}
              className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-b border-slate-100 dark:border-white/[0.06] last:border-0"
            >
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                    {s.name}
                  </span>
                  {isCurrent && (
                    <span className="badge bg-indigo-50 text-indigo-700 border border-indigo-200/70 dark:bg-indigo-500/15 dark:text-indigo-300 dark:border-indigo-500/25 text-[10px]">
                      Active
                    </span>
                  )}
                  {isArchived && (
                    <span className="badge bg-slate-100 text-slate-600 dark:bg-[#1a1f2e] dark:text-slate-400 text-[10px]">
                      Archived
                    </span>
                  )}
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
                  {s.start_date} → {s.end_date} · {s.requirement}% req.
                </div>
              </div>
              {s.is_active !== 1 && (
                <div className="flex items-center gap-2 flex-shrink-0">
                  {isArchived ? (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleRestoreSemester(s)}
                      className="btn-secondary text-xs py-1 px-2.5"
                    >
                      <IconRotateCcw size={12} />
                      Restore
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleArchiveSemester(s)}
                      className="btn-secondary text-xs py-1 px-2.5"
                    >
                      Archive
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void openSemesterPurgeDialog(s)}
                    title={`Permanently delete ${s.name}`}
                    className="btn-danger text-xs py-1 px-2.5"
                  >
                    <IconTrash size={12} />
                    Permanently Delete
                  </button>
                </div>
              )}
            </div>
          )
        })}
      </Section>

      {/* Semester details */}
      <Section title="Semester Configuration">
        {!editSem ? (
          <>
            <Row label="Semester name">
              <span className="text-sm font-medium text-slate-900 dark:text-slate-100">
                {semester?.name}
              </span>
            </Row>
            <Row label="Date range">
              <span className="text-sm text-slate-900 dark:text-slate-100 tabular-nums">
                {semester?.start_date} → {semester?.end_date}
              </span>
            </Row>
            <Row label="Requirement">
              <span className="text-sm text-slate-900 dark:text-slate-100 tabular-nums">
                {semester?.requirement}%
              </span>
            </Row>
            <Row label="Working days">
              <span className="text-sm text-slate-900 dark:text-slate-100">
                {(Array.isArray(semester?.working_days)
                  ? semester?.working_days
                  : JSON.parse((semester?.working_days as unknown as string) ?? '[]')
                ).join(', ')}
              </span>
            </Row>
            <div className="px-4 py-3">
              <button type="button" onClick={openEditSemester} className="btn-secondary text-xs">
                <IconPencil size={13} />
                Edit semester
              </button>
            </div>
          </>
        ) : (
          <div className="p-4 space-y-4">
            <div>
              <label
                htmlFor="edit-sem-name"
                className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5"
              >
                Semester name
              </label>
              <input
                id="edit-sem-name"
                type="text"
                value={semForm.semesterName}
                onChange={(e) => {
                  setSemForm({ ...semForm, semesterName: e.target.value })
                  if (semError) setSemError('')
                }}
                className="w-full border border-slate-200 dark:border-white/[0.1] rounded-lg px-3 py-2 text-sm
                           bg-white dark:bg-[#0b0d12] text-slate-900 dark:text-slate-100"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="edit-sem-start"
                  className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5"
                >
                  Start date
                </label>
                <input
                  id="edit-sem-start"
                  type="date"
                  value={semForm.startDate}
                  onChange={(e) => {
                    setSemForm({ ...semForm, startDate: e.target.value })
                    if (semError) setSemError('')
                  }}
                  className="w-full border border-slate-200 dark:border-white/[0.1] rounded-lg px-3 py-2 text-sm
                             bg-white dark:bg-[#0b0d12] text-slate-900 dark:text-slate-100 dark:[color-scheme:dark]"
                />
              </div>
              <div>
                <label
                  htmlFor="edit-sem-end"
                  className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5"
                >
                  End date
                </label>
                <input
                  id="edit-sem-end"
                  type="date"
                  value={semForm.endDate}
                  onChange={(e) => {
                    setSemForm({ ...semForm, endDate: e.target.value })
                    if (semError) setSemError('')
                  }}
                  className="w-full border border-slate-200 dark:border-white/[0.1] rounded-lg px-3 py-2 text-sm
                             bg-white dark:bg-[#0b0d12] text-slate-900 dark:text-slate-100 dark:[color-scheme:dark]"
                />
              </div>
            </div>

            <div>
              <label
                htmlFor="edit-sem-req"
                className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5"
              >
                Requirement (%)
              </label>
              <input
                id="edit-sem-req"
                type="number"
                min={0}
                max={100}
                step="any"
                value={semForm.requirement}
                onChange={(e) => {
                  setSemForm({ ...semForm, requirement: e.target.value })
                  if (semError) setSemError('')
                }}
                className="w-24 border border-slate-200 dark:border-white/[0.1] rounded-lg px-3 py-2 text-sm
                           bg-white dark:bg-[#0b0d12] text-slate-900 dark:text-slate-100 text-center tabular-nums"
              />
            </div>

            <div>
              <label
                id="edit-sem-working-days-label"
                className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-2"
              >
                Working days
              </label>
              <div
                className="grid grid-cols-7 gap-1.5"
                role="group"
                aria-labelledby="edit-sem-working-days-label"
              >
                {ALL_DAYS.map((day) => {
                  const active = semForm.workingDays.includes(day)
                  return (
                    <button
                      type="button"
                      key={day}
                      aria-pressed={active}
                      onClick={() => toggleWorkingDay(day)}
                      className={`py-2 rounded-lg text-xs font-medium transition-colors ` +
                        (active
                          ? 'bg-[#4f46e5] dark:bg-[#6366f1] text-white'
                          : 'bg-slate-100 dark:bg-[#1a1f2e] text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-white/[0.08]')}
                    >
                      {day}
                    </button>
                  )
                })}
              </div>
            </div>

            {semError && (
              <p className="text-xs font-medium text-red-600 dark:text-red-400">{semError}</p>
            )}

            <div className="flex gap-2">
              <button
                type="button"
                disabled={savingSem}
                onClick={() => void saveSemester()}
                className="btn-primary text-xs"
              >
                {savingSem ? 'Saving…' : 'Save changes'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setEditSem(false)
                  setSemError('')
                }}
                className="btn-secondary text-xs"
              >
                Cancel
              </button>
            </div>
          </div>
        )}
      </Section>

      {/* Condonation Policy */}
      {semester && (
        <Section title="Attendance Condonation Policy">
          <div className="px-4 py-2.5 bg-slate-50/70 dark:bg-[#0b0d12]/60 border-b border-slate-100 dark:border-white/[0.06] text-xs text-slate-500 dark:text-slate-400">
            1 condonation unit equals 1 recorded absent class. Counting as attended adds applied units
            to attended classes; excluding removes them from counted total. Overlapping adjustments never
            double-credit the same absence.
          </div>
          <Row label="Calculation policy for excused absences">
            <select
              aria-label="Condonation calculation policy"
              disabled={savingPolicy}
              value={semester.condonation_credit_mode ?? 'count_as_present'}
              onChange={async (e) => {
                const mode = e.target.value as CondonationCreditMode
                setSavingPolicy(true)
                try {
                  await window.api.condonation.updatePolicy(semester.id, { credit_mode: mode })
                  toast('Condonation calculation policy updated', 'success')
                  skipNextAttendanceEventRef.current = true
                  window.dispatchEvent(new CustomEvent('attendance-changed'))
                  window.dispatchEvent(new CustomEvent('condonation-changed'))
                  await load()
                } catch (err) {
                  toast(err instanceof Error ? err.message : 'Failed to update policy', 'error')
                } finally {
                  if (mountedRef.current) setSavingPolicy(false)
                }
              }}
              className="border border-slate-200 dark:border-white/[0.1] rounded-lg px-2.5 py-1.5 text-xs
                         bg-white dark:bg-[#0b0d12] text-slate-900 dark:text-slate-100 disabled:opacity-50"
            >
              <option value="count_as_present">Count excused absence as attended</option>
              <option value="exclude_from_total">Exclude excused absence from total</option>
            </select>
          </Row>
          <Row label="Component scope rule">
            <select
              aria-label="Condonation component scope rule"
              disabled={savingPolicy}
              value={semester.condonation_scope_policy ?? 'allow_subject_wide'}
              onChange={async (e) => {
                const scope = e.target.value as CondonationScopePolicy
                setSavingPolicy(true)
                try {
                  await window.api.condonation.updatePolicy(semester.id, { scope_policy: scope })
                  toast('Condonation scope rule updated', 'success')
                  skipNextAttendanceEventRef.current = true
                  window.dispatchEvent(new CustomEvent('attendance-changed'))
                  window.dispatchEvent(new CustomEvent('condonation-changed'))
                  await load()
                } catch (err) {
                  toast(err instanceof Error ? err.message : 'Failed to update scope rule', 'error')
                } finally {
                  if (mountedRef.current) setSavingPolicy(false)
                }
              }}
              className="border border-slate-200 dark:border-white/[0.1] rounded-lg px-2.5 py-1.5 text-xs
                         bg-white dark:bg-[#0b0d12] text-slate-900 dark:text-slate-100 disabled:opacity-50"
            >
              <option value="allow_subject_wide">Allow subject-wide &amp; component-specific</option>
              <option value="component_only">Require specific component (no spillover)</option>
            </select>
          </Row>
        </Section>
      )}

      {/* Academic Grading System */}
      <div className="mb-7">
        <div className="flex items-center justify-between mb-3">
          <div>
            <h2 className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider">
              Academic Grading System
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Default profiles apply to new semesters only. Existing semesters retain their saved grading snapshot.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              setProfileDraft(getPresetConfig('custom'))
              setEditingProfileId('new')
            }}
            className="btn-primary text-xs flex-shrink-0"
          >
            <IconPlus size={14} />
            New profile
          </button>
        </div>

        {editingProfileId !== null && (
          <div className="card mb-3 space-y-4 bg-slate-50/70 dark:bg-[#13161f]">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              {editingProfileId === 'new' ? 'Create Grading Profile' : 'Edit Grading Profile'}
            </h3>
            <GradingProfileEditor value={profileDraft} onChange={setProfileDraft} />
            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100 dark:border-white/[0.06]">
              <button
                type="button"
                onClick={() => setEditingProfileId(null)}
                className="btn-secondary text-xs"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={savingProfile}
                onClick={async () => {
                  setSavingProfile(true)
                  try {
                    const valid = normalizeAndValidateGradingConfig(profileDraft)
                    if (editingProfileId === 'new') {
                      await window.api.grading.createProfile(valid, false)
                      toast('Grading profile created', 'success')
                    } else {
                      await window.api.grading.updateProfile(editingProfileId, valid)
                      toast('Grading profile updated (existing semesters unchanged)', 'success')
                    }
                    setEditingProfileId(null)
                    await load()
                  } catch (e) {
                    toast(
                      e instanceof Error ? e.message : 'Invalid grading configuration',
                      'error'
                    )
                  } finally {
                    setSavingProfile(false)
                  }
                }}
                className="btn-primary text-xs"
              >
                {savingProfile ? 'Saving…' : 'Save Profile'}
              </button>
            </div>
          </div>
        )}

        <div className="card p-0 overflow-hidden">
          {gradingProfiles.map((p) => (
            <div
              key={p.id}
              className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-b border-slate-100 dark:border-white/[0.06] last:border-0"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-sm font-medium text-slate-900 dark:text-slate-100">
                    {p.name}
                  </span>
                  {p.is_default === 1 && (
                    <span className="badge status-green text-[10px]">Default for new semesters</span>
                  )}
                  {p.institution_name && (
                    <span className="text-xs text-slate-500 dark:text-slate-400">
                      · {p.institution_name}
                    </span>
                  )}
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                  {p.scale_type === 'percentage'
                    ? 'Percentage (0–100%)'
                    : `${p.max_points}-point scale`}{' '}
                  · Pass ≥ {p.passing_percentage}%
                  {p.passing_grade_label ? ` (${p.passing_grade_label})` : ''} · {p.bands.length} bands
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                {p.is_default !== 1 && (
                  <button
                    type="button"
                    onClick={async () => {
                      await window.api.grading.setDefaultProfile(p.id)
                      toast(`"${p.name}" set as default for new semesters`, 'success')
                      await load()
                    }}
                    className="btn-secondary text-xs py-1 px-2.5"
                  >
                    Set Default
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setProfileDraft({
                      name: p.name,
                      institution_name: p.institution_name,
                      scale_type: p.scale_type,
                      max_points: p.max_points,
                      passing_percentage: p.passing_percentage,
                      passing_grade_label: p.passing_grade_label,
                      bands: structuredClone(p.bands),
                    })
                    setEditingProfileId(p.id)
                  }}
                  title="Edit profile"
                  className="p-1.5 rounded-lg text-slate-400 hover:text-slate-800 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-[#1a1f2e]"
                >
                  <IconPencil size={14} />
                </button>
                {gradingProfiles.length > 1 && (
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        await window.api.grading.deleteProfile(p.id)
                        toast('Grading profile deleted', 'success')
                        await load()
                      } catch (e) {
                        toast(e instanceof Error ? e.message : 'Cannot delete profile', 'error')
                      }
                    }}
                    title="Delete profile"
                    className="p-1.5 rounded-lg text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-500/10"
                  >
                    <IconTrash size={14} />
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Holiday Manager */}
      <div className="mb-7">
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider">
            Holidays
          </h2>
          <button type="button" onClick={openAddHoliday} className="btn-primary text-xs">
            <IconPlus size={14} />
            Add holiday
          </button>
        </div>

        {showHolForm && (
          <div className="card mb-3 bg-slate-50/70 dark:bg-[#13161f]">
            <div className="space-y-3">
              <div>
                <label
                  htmlFor="holiday-name-input"
                  className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5"
                >
                  Holiday name
                </label>
                <input
                  id="holiday-name-input"
                  type="text"
                  placeholder="e.g. Diwali"
                  value={holForm.name}
                  onChange={(e) => {
                    setHolForm({ ...holForm, name: e.target.value })
                    if (holError) setHolError('')
                  }}
                  className="w-full border border-slate-200 dark:border-white/[0.1] rounded-lg px-3 py-2 text-sm
                             bg-white dark:bg-[#0b0d12] text-slate-900 dark:text-slate-100"
                  autoFocus
                />
              </div>
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label
                    htmlFor="holiday-start-input"
                    className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5"
                  >
                    Start date
                  </label>
                  <input
                    id="holiday-start-input"
                    type="date"
                    value={holForm.startDate}
                    onChange={(e) => {
                      setHolForm({
                        ...holForm,
                        startDate: e.target.value,
                        endDate: holForm.endDate || e.target.value,
                      })
                      if (holError) setHolError('')
                    }}
                    className="w-full border border-slate-200 dark:border-white/[0.1] rounded-lg px-2 py-2 text-xs
                               bg-white dark:bg-[#0b0d12] text-slate-900 dark:text-slate-100 dark:[color-scheme:dark]"
                  />
                </div>
                <div>
                  <label
                    htmlFor="holiday-end-input"
                    className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5"
                  >
                    End date
                  </label>
                  <input
                    id="holiday-end-input"
                    type="date"
                    value={holForm.endDate}
                    onChange={(e) => {
                      setHolForm({ ...holForm, endDate: e.target.value })
                      if (holError) setHolError('')
                    }}
                    className="w-full border border-slate-200 dark:border-white/[0.1] rounded-lg px-2 py-2 text-xs
                               bg-white dark:bg-[#0b0d12] text-slate-900 dark:text-slate-100 dark:[color-scheme:dark]"
                  />
                </div>
                <div>
                  <label
                    htmlFor="holiday-type-select"
                    className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5"
                  >
                    Type
                  </label>
                  <select
                    id="holiday-type-select"
                    value={holForm.type}
                    onChange={(e) =>
                      setHolForm({ ...holForm, type: e.target.value as Holiday['type'] })
                    }
                    className="w-full border border-slate-200 dark:border-white/[0.1] rounded-lg px-2 py-2 text-xs
                               bg-white dark:bg-[#0b0d12] text-slate-900 dark:text-slate-100"
                  >
                    <option value="full_day">Full day</option>
                    <option value="range">Range</option>
                    <option value="vacation">Vacation</option>
                  </select>
                </div>
              </div>
              {holError && (
                <p className="text-xs font-medium text-red-600 dark:text-red-400">{holError}</p>
              )}
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={savingHol}
                  onClick={() => void saveHoliday()}
                  className="btn-primary text-xs"
                >
                  {savingHol ? 'Saving…' : editHolId !== null ? 'Save' : 'Add'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowHolForm(false)
                    setEditHolId(null)
                    setHolError('')
                  }}
                  className="btn-secondary text-xs"
                >
                  Cancel
                </button>
              </div>
            </div>
          </div>
        )}

        <div className="card p-0 overflow-hidden">
          {holidays.length === 0 ? (
            <div className="px-4 py-6 text-center text-sm text-slate-500 dark:text-slate-400">
              No holidays added.
            </div>
          ) : (
            holidays.map((h) => (
              <div
                key={h.id}
                className="flex items-center gap-3 px-4 py-3 border-b border-slate-100 dark:border-white/[0.06] last:border-0"
              >
                <div className="flex-1 min-w-0">
                  <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                    {h.name}
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                    {h.start_date === h.end_date ? h.start_date : `${h.start_date} → ${h.end_date}`}
                    {' · '}
                    {h.type.replace('_', ' ')}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => openEditHoliday(h)}
                  title="Edit holiday"
                  aria-label={`Edit holiday ${h.name}`}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-slate-800 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-[#1a1f2e] transition-colors"
                >
                  <IconPencil size={14} />
                </button>
                <button
                  type="button"
                  onClick={() => void openDeleteHolidayDialog(h)}
                  title="Delete holiday"
                  aria-label={`Delete holiday ${h.name}`}
                  className="p-1.5 rounded-lg text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-500/10 transition-colors"
                >
                  <IconTrash size={14} />
                </button>
              </div>
            ))
          )}
        </div>
      </div>

      {/* Appearance & App */}
      <Section title="Appearance">
        <Row label="Theme">
          <div
            className="inline-flex rounded-lg overflow-hidden border border-slate-200 dark:border-white/[0.1]"
            role="group"
            aria-label="Theme"
          >
            {(['light', 'dark'] as const).map((t) => (
              <button
                type="button"
                key={t}
                aria-pressed={theme === t}
                onClick={() => void toggleTheme(t)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium transition-colors ${
                  theme === t
                    ? 'bg-[#4f46e5] dark:bg-[#6366f1] text-white'
                    : 'bg-white dark:bg-[#0b0d12] text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-[#1a1f2e]'
                }`}
              >
                {t === 'light' ? <IconSun size={13} /> : <IconMoon size={13} />}
                {t === 'light' ? 'Light' : 'Dark'}
              </button>
            ))}
          </div>
        </Row>
        {appVersion && (
          <Row label="App version">
            <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
              v{appVersion}
            </span>
          </Row>
        )}
      </Section>

      {/* Import / Export */}
      <Section title="Data">
        <div className="px-4 py-2.5 bg-slate-50/70 dark:bg-[#0b0d12]/60 border-b border-slate-100 dark:border-white/[0.06] text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
          <strong>Export</strong> saves a full JSON snapshot of the active semester (attendance, grades,
          events, tasks, adjustments, and notes). <strong>Import</strong> creates a new semester from
          structure &amp; notes (subjects, timetable slots, holidays, chapters, and notes) — use{' '}
          <strong>Backups → Restore</strong> to restore a complete database.
        </div>
        <Row label="Export active semester data as JSON">
          <button type="button" onClick={() => void handleExport()} className="btn-secondary text-xs">
            <IconDownload size={13} />
            Export
          </button>
        </Row>
        <Row label="Import semester template from JSON">
          <button type="button" onClick={handlePickImportFile} className="btn-secondary text-xs">
            <IconUpload size={13} />
            Import
          </button>
        </Row>
      </Section>

      {/* Backups */}
      <Section title="Backups">
        <Row label={`${backups.length} backup${backups.length !== 1 ? 's' : ''} stored`}>
          <button
            type="button"
            onClick={() => void handleOpenBackupFolder()}
            className="btn-secondary text-xs"
          >
            <IconFolderOpen size={13} />
            Open folder
          </button>
        </Row>
        {backups.map((b) => (
          <Row key={b.name} label={b.name}>
            <div className="flex items-center gap-3">
              <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                {new Date(b.mtimeMs).toLocaleString('en-IN', {
                  month: 'short',
                  day: 'numeric',
                  hour: '2-digit',
                  minute: '2-digit',
                })}{' '}
                · {formatBytes(b.sizeBytes)}
              </span>
              <button
                type="button"
                onClick={() => setRestoreTarget(b)}
                className="btn-secondary text-xs py-1 px-2.5"
              >
                <IconRotateCcw size={12} />
                Restore
              </button>
            </div>
          </Row>
        ))}
      </Section>

      <NewSemesterModal
        open={newSemModalOpen}
        onClose={() => setNewSemModalOpen(false)}
        onCreated={() => {
          resetTransientForms()
          skipNextAttendanceEventRef.current = true
          void load()
        }}
      />

      {holidayImpactPrompt && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/50 dark:bg-[#0b0d12]/75 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-labelledby="holiday-impact-title"
          onClick={() => {
            if (!savingHol) setHolidayImpactPrompt(null)
          }}
        >
          <div
            className="w-full max-w-md rounded-xl bg-white dark:bg-[#13161f] border border-slate-200/80 dark:border-white/[0.08] shadow-2xl shadow-slate-900/10 dark:shadow-black/50 p-5"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3.5">
              <div className="mt-0.5 flex-shrink-0 w-9 h-9 rounded-xl flex items-center justify-center ring-1 ring-inset bg-amber-50 text-amber-600 ring-amber-200/70 dark:bg-amber-500/15 dark:text-amber-400 dark:ring-amber-500/20">
                <IconAlertTriangle size={18} />
              </div>
              <div className="flex-1 min-w-0">
                <h3
                  id="holiday-impact-title"
                  className="text-sm font-semibold text-slate-900 dark:text-slate-100 tracking-tight"
                >
                  Confirm holiday attendance impact
                </h3>
                <div className="text-xs text-slate-600 dark:text-slate-400 mt-1.5 space-y-2 leading-relaxed">
                  {holidayImpactPrompt.impact.autoMarkedCount > 0 && (
                    <p>
                      Saving &ldquo;{holidayImpactPrompt.payload.name}&rdquo; will remove{' '}
                      <strong className="text-slate-900 dark:text-slate-100">
                        {holidayImpactPrompt.impact.autoMarkedCount} auto-marked
                      </strong>{' '}
                      attendance record{holidayImpactPrompt.impact.autoMarkedCount !== 1 ? 's' : ''} inside this date range.{' '}
                      {holidayImpactPrompt.impact.manualCount > 0
                        ? `${holidayImpactPrompt.impact.manualCount} manual record${holidayImpactPrompt.impact.manualCount !== 1 ? 's are' : ' is'} preserved.`
                        : 'Any manual attendance records are preserved.'}
                    </p>
                  )}
                  {holidayImpactPrompt.mode === 'update' &&
                    holidayImpactPrompt.impact.removedDates.length > 0 && (
                      <label className="flex items-start gap-2 p-2.5 rounded-lg border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#0b0d12] cursor-pointer text-slate-700 dark:text-slate-300">
                        <input
                          type="checkbox"
                          checked={rebackfillRemovedDates}
                          disabled={savingHol}
                          onChange={(e) => setRebackfillRemovedDates(e.target.checked)}
                          className="mt-0.5 rounded border-slate-300 dark:border-white/20 text-[#4f46e5]"
                        />
                        <span>
                          Re-backfill auto-attendance for{' '}
                          <strong>{holidayImpactPrompt.impact.removedDates.length}</strong> newly
                          un-holidayed date
                          {holidayImpactPrompt.impact.removedDates.length !== 1 ? 's' : ''}
                        </span>
                      </label>
                    )}
                </div>
              </div>
            </div>
            <div className="flex justify-end gap-2 mt-5 pt-3 border-t border-slate-100 dark:border-white/[0.06]">
              <button
                ref={holImpactCancelRef}
                type="button"
                disabled={savingHol}
                onClick={() => setHolidayImpactPrompt(null)}
                className="btn-secondary text-xs"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={savingHol}
                onClick={() =>
                  void commitHolidaySave({
                    mode: holidayImpactPrompt.mode,
                    holidayId: holidayImpactPrompt.holidayId,
                    payload: holidayImpactPrompt.payload,
                    confirmRemoveAutoMarked: true,
                    rebackfillRemoved: rebackfillRemovedDates,
                  })
                }
                className="btn-primary text-xs"
              >
                {savingHol ? 'Saving…' : 'Confirm & Save'}
              </button>
            </div>
          </div>
        </div>
      )}

      {deleteHolTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/50 dark:bg-[#0b0d12]/75 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-holiday-title"
          onClick={() => {
            if (!deletingHol) setDeleteHolTarget(null)
          }}
        >
          <div
            className="w-full max-w-md rounded-xl bg-white dark:bg-[#13161f] border border-slate-200/80 dark:border-white/[0.08] shadow-2xl shadow-slate-900/10 dark:shadow-black/50 p-5"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3.5">
              <div className="mt-0.5 flex-shrink-0 w-9 h-9 rounded-xl flex items-center justify-center ring-1 ring-inset bg-red-50 text-red-600 ring-red-200/70 dark:bg-red-500/15 dark:text-red-400 dark:ring-red-500/20">
                <IconAlertTriangle size={18} />
              </div>
              <div className="flex-1 min-w-0">
                <h3
                  id="delete-holiday-title"
                  className="text-sm font-semibold text-slate-900 dark:text-slate-100 tracking-tight"
                >
                  Delete holiday?
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-400 mt-1.5 leading-relaxed">
                  Delete holiday &ldquo;{deleteHolTarget.name}&rdquo; (
                  {deleteHolTarget.start_date === deleteHolTarget.end_date
                    ? deleteHolTarget.start_date
                    : `${deleteHolTarget.start_date} → ${deleteHolTarget.end_date}`}
                  )?
                </p>

                <label className="mt-3 flex items-start gap-2 p-2.5 rounded-lg border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#0b0d12] cursor-pointer text-xs text-slate-700 dark:text-slate-300">
                  <input
                    type="checkbox"
                    checked={deleteRebackfillDates}
                    disabled={deletingHol}
                    onChange={(e) => setDeleteRebackfillDates(e.target.checked)}
                    className="mt-0.5 rounded border-slate-300 dark:border-white/20 text-[#4f46e5]"
                  />
                  <span>
                    Re-backfill auto-attendance for{' '}
                    {deleteHolImpact && deleteHolImpact.removedDates.length > 0 ? (
                      <>
                        <strong>{deleteHolImpact.removedDates.length}</strong> newly un-holidayed
                        date{deleteHolImpact.removedDates.length !== 1 ? 's' : ''}
                      </>
                    ) : (
                      'newly un-holidayed dates'
                    )}
                  </span>
                </label>
              </div>
            </div>
            <div className="flex justify-end gap-2 mt-5 pt-3 border-t border-slate-100 dark:border-white/[0.06]">
              <button
                ref={deleteHolCancelRef}
                type="button"
                disabled={deletingHol}
                onClick={() => setDeleteHolTarget(null)}
                className="btn-secondary text-xs"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deletingHol}
                onClick={() => void confirmDeleteHoliday()}
                className="btn-danger text-xs"
              >
                {deletingHol ? 'Deleting…' : 'Delete'}
              </button>
            </div>
          </div>
        </div>
      )}

      <ConfirmModal
        open={!!pendingImportData}
        title="Import semester template?"
        message={`Import "${pendingImportData?.semester.name ?? ''}" as the new active semester? Your existing semester will be preserved in history.`}
        confirmLabel="Import & Activate"
        variant="primary"
        loading={importing}
        onConfirm={() => void confirmImport()}
        onCancel={() => setPendingImportData(null)}
      />

      <ConfirmModal
        open={!!restoreTarget}
        title="Restore database backup?"
        message={`Restore "${restoreTarget?.name ?? ''}"? This replaces the current database with the selected backup snapshot.`}
        confirmLabel="Restore backup"
        variant="danger"
        loading={restoring}
        onConfirm={() => void confirmRestoreBackup()}
        onCancel={() => setRestoreTarget(null)}
      />

      {purgeSemTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/50 dark:bg-[#0b0d12]/75 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-labelledby="purge-semester-title"
          onClick={() => {
            if (!purgingSem) setPurgeSemTarget(null)
          }}
        >
          <div
            className="w-full max-w-md rounded-xl bg-white dark:bg-[#13161f] border border-slate-200/80 dark:border-white/[0.08] shadow-2xl shadow-slate-900/10 dark:shadow-black/50 p-5"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3.5">
              <div className="mt-0.5 flex-shrink-0 w-9 h-9 rounded-xl flex items-center justify-center ring-1 ring-inset bg-red-50 text-red-600 ring-red-200/70 dark:bg-red-500/15 dark:text-red-400 dark:ring-red-500/20">
                <IconAlertTriangle size={18} />
              </div>
              <div className="flex-1 min-w-0">
                <h3
                  id="purge-semester-title"
                  className="text-sm font-semibold text-slate-900 dark:text-slate-100 tracking-tight"
                >
                  Permanently delete &ldquo;{purgeSemTarget.name}&rdquo;?
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-400 mt-1.5 leading-relaxed">
                  This action cannot be undone. Everything in this semester will be permanently erased:
                </p>

                {loadingPurgeSemSummary || !purgeSemSummary ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-2">
                    Loading impact summary…
                  </p>
                ) : (
                  <ul className="mt-2.5 space-y-1 text-xs text-slate-700 dark:text-slate-300 bg-slate-50 dark:bg-[#0b0d12] border border-slate-200/80 dark:border-white/[0.08] rounded-lg px-3 py-2 tabular-nums">
                    <li>{purgeSemSummary.subjectCount ?? 0} subjects</li>
                    <li>{purgeSemSummary.slotCount} timetable slots</li>
                    <li>{purgeSemSummary.attendanceCount} attendance records</li>
                    {(purgeSemSummary.assessmentCount ?? 0) > 0 && (
                      <li>{purgeSemSummary.assessmentCount} assessments</li>
                    )}
                    <li>{purgeSemSummary.chapterCount} chapters</li>
                    <li>{purgeSemSummary.holidayCount ?? 0} holidays</li>
                    {(purgeSemSummary.noteCount ?? 0) > 0 && (
                      <li className="text-indigo-700 dark:text-indigo-300">
                        {purgeSemSummary.noteCount} note{purgeSemSummary.noteCount !== 1 ? 's' : ''} (preserved as standalone)
                      </li>
                    )}
                  </ul>
                )}

                <div className="mt-3">
                  <button
                    type="button"
                    onClick={() => void handleExport(purgeSemTarget.id)}
                    className="btn-secondary text-xs w-full justify-center"
                  >
                    <IconDownload size={13} />
                    Export JSON Backup Before Deleting
                  </button>
                </div>

                <div className="mt-3">
                  <label
                    htmlFor="purge-semester-confirm-input"
                    className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5"
                  >
                    Type <span className="font-semibold text-slate-900 dark:text-slate-100">{purgeSemTarget.name}</span> to confirm
                  </label>
                  <input
                    ref={purgeSemInputRef}
                    id="purge-semester-confirm-input"
                    type="text"
                    value={purgeSemConfirmName}
                    onChange={(e) => setPurgeSemConfirmName(e.target.value)}
                    placeholder={purgeSemTarget.name}
                    disabled={purgingSem}
                    className="w-full border border-slate-200 dark:border-white/[0.1] rounded-lg px-3 py-2 text-xs
                               bg-white dark:bg-[#0b0d12] text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>
            </div>

            <div className="flex justify-end gap-2 mt-5 pt-3 border-t border-slate-100 dark:border-white/[0.06]">
              <button
                type="button"
                disabled={purgingSem}
                onClick={() => setPurgeSemTarget(null)}
                className="btn-secondary text-xs"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={
                  purgingSem ||
                  loadingPurgeSemSummary ||
                  !purgeSemSummary ||
                  purgeSemConfirmName !== purgeSemTarget.name
                }
                onClick={() => void confirmPurgeSemester()}
                className="btn-danger text-xs disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {purgingSem ? 'Deleting…' : 'Permanently Delete'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
