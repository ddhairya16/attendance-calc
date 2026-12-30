import type { AttendanceStatus } from '../../shared/types'
import { toast } from '../components/Toast'

export type SingleUndoAction = {
  type: 'updateStatus'
  slotId: number
  date: string
  oldStatus: AttendanceStatus | null
  newStatus: AttendanceStatus | null
}

export type BatchUndoAction = {
  type: 'markDay'
  date: string
  items: {
    slotId: number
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
  return (
    msg.includes('FOREIGN KEY constraint failed') ||
    msg.includes('SQLITE_CONSTRAINT') ||
    msg.toLowerCase().includes('not found') ||
    msg.toLowerCase().includes('no such')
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

async function applySlotStatus(
  slotId: number,
  date: string,
  targetStatus: AttendanceStatus | null
): Promise<void> {
  if (targetStatus === null) {
    await window.api.attendance.deleteRecord(slotId, date)
  } else {
    await window.api.attendance.updateStatus(slotId, date, targetStatus)
  }
}

async function executeAction(
  action: UndoAction,
  isForward: boolean
): Promise<{ applied: number; missingCount: number }> {
  if (action.type === 'updateStatus') {
    const targetStatus = isForward ? action.newStatus : action.oldStatus
    await applySlotStatus(action.slotId, action.date, targetStatus)
    return { applied: 1, missingCount: 0 }
  }

  let applied = 0
  let missingCount = 0
  let firstUnexpectedErr: unknown = null

  for (const item of action.items) {
    const targetStatus = isForward ? item.newStatus : item.oldStatus
    try {
      await applySlotStatus(item.slotId, action.date, targetStatus)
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
