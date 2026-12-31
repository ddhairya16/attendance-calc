import type { AttendanceStatus } from '../../shared/types'
import { toast } from '../components/Toast'

export type SingleUndoAction = {
  type: 'updateStatus'
  slotId?: number | null
  occurrenceId?: number | null
  subjectId?: number | null
  date: string
  oldStatus: AttendanceStatus | null
  newStatus: AttendanceStatus | null
}

export type BatchUndoAction = {
  type: 'markDay'
  date: string
  items: {
    slotId?: number | null
    occurrenceId?: number | null
    subjectId?: number | null
    oldStatus: AttendanceStatus | null
    newStatus: AttendanceStatus | null
  }[]
  label?: string
}

export type UndoAction = SingleUndoAction | BatchUndoAction

const MAX_HISTORY = 50

let undoStack: UndoAction[] = []
let redoStack: UndoAction[] = []
let actionQueue: Promise<void> = Promise.resolve()

function enqueue<T>(fn: () => Promise<T>): Promise<T> {
  const run = actionQueue.then(fn, fn)
  actionQueue = run.then(
    () => undefined,
    () => undefined
  )
  return run
}

export function clearUndoHistory(): void {
  undoStack = []
  redoStack = []
}

function pruneStackWhere(
  stack: UndoAction[],
  shouldDropTarget: (target: {
    slotId?: number | null
    occurrenceId?: number | null
    subjectId?: number | null
    date: string
  }) => boolean
): UndoAction[] {
  const next: UndoAction[] = []
  for (const action of stack) {
    if (action.type === 'updateStatus') {
      if (
        !shouldDropTarget({
          slotId: action.slotId,
          occurrenceId: action.occurrenceId,
          subjectId: action.subjectId,
          date: action.date,
        })
      ) {
        next.push(action)
      }
    } else {
      const keptItems = action.items.filter(
        (item) =>
          !shouldDropTarget({
            slotId: item.slotId,
            occurrenceId: item.occurrenceId,
            subjectId: item.subjectId,
            date: action.date,
          })
      )
      if (keptItems.length > 0) {
        next.push({ ...action, items: keptItems })
      }
    }
  }
  return next
}

/**
 * Selectively prunes undo/redo entries referencing a specific slot (optionally from `fromDate` onward)
 * so archival/deletion does not wipe unrelated undo history.
 */
export function invalidateUndoForSlot(slotId: number, fromDate?: string | null): void {
  const pred = (t: { slotId?: number | null; date: string }) =>
    t.slotId === slotId && (!fromDate || t.date >= fromDate)
  undoStack = pruneStackWhere(undoStack, pred)
  redoStack = pruneStackWhere(redoStack, pred)
}

/**
 * Selectively prunes undo/redo entries for a subject (and optional list of its slot IDs).
 */
export function invalidateUndoForSubject(
  subjectId: number,
  slotIds: number[] = [],
  fromDate?: string | null
): void {
  const slotSet = new Set(slotIds)
  const pred = (t: { slotId?: number | null; subjectId?: number | null; date: string }) => {
    const matchesEntity = t.subjectId === subjectId || (t.slotId != null && slotSet.has(t.slotId))
    return matchesEntity && (!fromDate || t.date >= fromDate)
  }
  undoStack = pruneStackWhere(undoStack, pred)
  redoStack = pruneStackWhere(redoStack, pred)
}

export function invalidateUndoForOccurrence(occurrenceId: number): void {
  const pred = (t: { occurrenceId?: number | null }) => t.occurrenceId === occurrenceId
  undoStack = pruneStackWhere(undoStack, pred)
  redoStack = pruneStackWhere(redoStack, pred)
}

export async function performAction(action: UndoAction): Promise<void> {
  return enqueue(async () => {
    try {
      await executeAction(action, true)
      undoStack.push(action)
      if (undoStack.length > MAX_HISTORY) {
        undoStack.shift()
      }
      redoStack = []
      notifyRefresh()
    } catch (err) {
      console.error('[undoRedo] Action failed:', err)
      toast('Failed to save attendance change', 'error')
      throw err
    }
  })
}

function isMissingReferenceError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err)
  const lower = msg.toLowerCase()
  return (
    msg.includes('FOREIGN KEY constraint failed') ||
    msg.includes('SQLITE_CONSTRAINT') ||
    lower.includes('not found') ||
    lower.includes('no such') ||
    lower.includes('archived')
  )
}

export async function undo(): Promise<void> {
  return enqueue(async () => {
    if (undoStack.length === 0) return
    const action = undoStack[undoStack.length - 1]
    try {
      const { applied, missingCount } = await executeAction(action, false)
      undoStack.pop()
      if (applied > 0) {
        redoStack.push(action)
        if (missingCount > 0) {
          toast(`Undid ${applied} item(s); ${missingCount} deleted slot(s) skipped`, 'info')
        } else {
          toast(action.type === 'markDay' ? 'Undid day update' : 'Undone')
        }
        notifyRefresh()
      } else {
        toast('Cannot undo: slot or subject no longer exists', 'error')
      }
    } catch (err) {
      console.error('[undoRedo] Undo failed:', err)
      if (isMissingReferenceError(err)) {
        undoStack.pop()
        toast('Cannot undo: slot or subject no longer exists', 'error')
      } else {
        toast('Failed to undo change', 'error')
      }
    }
  })
}

export async function redo(): Promise<void> {
  return enqueue(async () => {
    if (redoStack.length === 0) return
    const action = redoStack[redoStack.length - 1]
    try {
      const { applied, missingCount } = await executeAction(action, true)
      redoStack.pop()
      if (applied > 0) {
        undoStack.push(action)
        if (missingCount > 0) {
          toast(`Redid ${applied} item(s); ${missingCount} deleted slot(s) skipped`, 'info')
        } else {
          toast(action.type === 'markDay' ? 'Redid day update' : 'Redone')
        }
        notifyRefresh()
      } else {
        toast('Cannot redo: slot or subject no longer exists', 'error')
      }
    } catch (err) {
      console.error('[undoRedo] Redo failed:', err)
      if (isMissingReferenceError(err)) {
        redoStack.pop()
        toast('Cannot redo: slot or subject no longer exists', 'error')
      } else {
        toast('Failed to redo change', 'error')
      }
    }
  })
}

async function applyTargetStatus(
  target: { slotId?: number | null; occurrenceId?: number | null },
  date: string,
  targetStatus: AttendanceStatus | null
): Promise<void> {
  if (target.occurrenceId && target.occurrenceId > 0) {
    if (targetStatus === null) {
      await window.api.attendance.deleteOccurrenceRecord(target.occurrenceId, date)
    } else {
      await window.api.attendance.updateOccurrenceStatus(target.occurrenceId, date, targetStatus)
    }
    return
  }

  if (!target.slotId || target.slotId <= 0) {
    throw new Error('Slot or occurrence reference not found')
  }

  if (targetStatus === null) {
    await window.api.attendance.deleteRecord(target.slotId, date)
  } else {
    await window.api.attendance.updateStatus(target.slotId, date, targetStatus)
  }
}

async function executeAction(
  action: UndoAction,
  isForward: boolean
): Promise<{ applied: number; missingCount: number }> {
  if (action.type === 'updateStatus') {
    const targetStatus = isForward ? action.newStatus : action.oldStatus
    await applyTargetStatus(
      { slotId: action.slotId, occurrenceId: action.occurrenceId },
      action.date,
      targetStatus
    )
    return { applied: 1, missingCount: 0 }
  }

  let applied = 0
  let missingCount = 0
  let firstUnexpectedErr: unknown = null

  for (const item of action.items) {
    const targetStatus = isForward ? item.newStatus : item.oldStatus
    try {
      await applyTargetStatus(
        { slotId: item.slotId, occurrenceId: item.occurrenceId },
        action.date,
        targetStatus
      )
      applied++
    } catch (err) {
      if (isMissingReferenceError(err)) {
        missingCount++
      } else if (!firstUnexpectedErr) {
        firstUnexpectedErr = err
      }
    }
  }

  if (applied === 0 && firstUnexpectedErr) {
    throw firstUnexpectedErr
  }
  return { applied, missingCount }
}

function notifyRefresh(): void {
  window.dispatchEvent(new CustomEvent('attendance-changed'))
}

function isEditableElement(el: Element | null): boolean {
  if (!el || !(el instanceof HTMLElement)) return false
  const tag = el.tagName
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true
  if (el.isContentEditable) return true
  return !!el.closest('[contenteditable="true"]')
}

export function setupUndoRedoListeners(): () => void {
  const handleKeyDown = (e: KeyboardEvent) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return
    if (isEditableElement(document.activeElement)) return

    const key = e.key.toLowerCase()
    if (key === 'z') {
      e.preventDefault()
      if (e.shiftKey) {
        void redo()
      } else {
        void undo()
      }
    } else if (key === 'y') {
      e.preventDefault()
      void redo()
    }
  }

  window.addEventListener('keydown', handleKeyDown)
  return () => window.removeEventListener('keydown', handleKeyDown)
}
