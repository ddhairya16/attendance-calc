import { toast } from '../components/Toast'

export type UndoAction = {
  type: 'updateStatus'
  slotId: number
  date: string
  oldStatus: 'present' | 'absent' | 'cancelled' | 'holiday' | null // null means it was empty before
  newStatus: 'present' | 'absent' | 'cancelled' | 'holiday' | null // null means delete record
}

const MAX_HISTORY = 50

let undoStack: UndoAction[] = []
let redoStack: UndoAction[] = []

export async function performAction(action: UndoAction) {
  // We execute the action
  await executeAction(action, true)
  
  // Save to undo stack
  undoStack.push(action)
  if (undoStack.length > MAX_HISTORY) {
    undoStack.shift() // remove oldest
  }
  
  // Clear redo stack on new action
  redoStack = []
  
  notifyRefresh()
}

export async function undo() {
  if (undoStack.length === 0) return
  const action = undoStack.pop()!
  
  // Perform inverse
  await executeAction(action, false)
  
  redoStack.push(action)
  toast('Undone')
  notifyRefresh()
}

export async function redo() {
  if (redoStack.length === 0) return
  const action = redoStack.pop()!
  
  // Perform action again
  await executeAction(action, true)
  
  undoStack.push(action)
  toast('Redone')
  notifyRefresh()
}

async function executeAction(action: UndoAction, isForward: boolean) {
  const targetStatus = isForward ? action.newStatus : action.oldStatus
  if (targetStatus === null) {
    // Delete record (it was empty before)
    await window.api.attendance.deleteRecord(action.slotId, action.date)
  } else {
    await window.api.attendance.updateStatus(action.slotId, action.date, targetStatus)
  }
}

function notifyRefresh() {
  window.dispatchEvent(new CustomEvent('attendance-changed'))
}

export function setupUndoRedoListeners() {
  const handleKeyDown = (e: KeyboardEvent) => {
    // Ctrl+Z or Cmd+Z
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
      if (e.shiftKey) {
        redo() // Ctrl+Shift+Z
      } else {
        undo() // Ctrl+Z
      }
    }
    // Ctrl+Y or Cmd+Y
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
      redo()
    }
  }

  window.addEventListener('keydown', handleKeyDown)
  return () => window.removeEventListener('keydown', handleKeyDown)
}
