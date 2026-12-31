export type SaveStatus = 'saved' | 'saving' | 'unsaved' | 'error'

export interface AutosaveState {
  status: SaveStatus
  errorMessage: string | null
  hasUnsavedChanges: boolean
}

export interface AutosaveController<TPayload> {
  scheduleSave: (contextKey: string | number, payload: TPayload) => void
  flush: () => Promise<boolean>
  cancelPending: () => void
  resetContext: (contextKey: string | number) => void
  getState: () => AutosaveState
  destroy: () => void
}

export function createAutosaveController<TPayload>(options: {
  debounceMs?: number
  onSave: (contextKey: string | number, payload: TPayload) => Promise<void>
  onStateChange?: (state: AutosaveState) => void
}): AutosaveController<TPayload> {
  const debounceMs = options.debounceMs ?? 900
  let activeContextKey: string | number = ''
  let generation = 0
  let timer: ReturnType<typeof setTimeout> | null = null
  let pending: { contextKey: string | number; payload: TPayload } | null = null
  let inFlightCount = 0

  let state: AutosaveState = {
    status: 'saved',
    errorMessage: null,
    hasUnsavedChanges: false,
  }

  const emit = (next: AutosaveState) => {
    state = next
    options.onStateChange?.(next)
  }

  const clearTimer = () => {
    if (timer !== null) {
      clearTimeout(timer)
      timer = null
    }
  }

  const executeSave = async (
    contextKey: string | number,
    payload: TPayload,
    saveGen: number
  ): Promise<boolean> => {
    inFlightCount++
    if (saveGen === generation && contextKey === activeContextKey) {
      emit({
        status: 'saving',
        errorMessage: null,
        hasUnsavedChanges: true,
      })
    }

    try {
      await options.onSave(contextKey, payload)
      if (saveGen === generation && contextKey === activeContextKey) {
        const morePending = pending !== null
        emit({
          status: morePending ? 'unsaved' : 'saved',
          errorMessage: null,
          hasUnsavedChanges: morePending,
        })
      }
      return true
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to save note'
      if (saveGen === generation && contextKey === activeContextKey) {
        // Restore failed payload as pending if newer edits haven't replaced it
        if (!pending) {
          pending = { contextKey, payload }
        }
        emit({
          status: 'error',
          errorMessage: message,
          hasUnsavedChanges: true,
        })
      }
      return false
    } finally {
      inFlightCount = Math.max(0, inFlightCount - 1)
    }
  }

  return {
    scheduleSave(contextKey, payload) {
      if (contextKey !== activeContextKey) {
        activeContextKey = contextKey
        generation++
      }
      pending = { contextKey, payload }
      clearTimer()
      emit({
        status: 'unsaved',
        errorMessage: null,
        hasUnsavedChanges: true,
      })

      const scheduledGen = generation
      timer = setTimeout(() => {
        timer = null
        if (!pending) return
        const toSave = pending
        pending = null
        void executeSave(toSave.contextKey, toSave.payload, scheduledGen)
      }, debounceMs)
    },

    async flush() {
      clearTimer()
      if (!pending) {
        return state.status !== 'error'
      }
      const toSave = pending
      pending = null
      activeContextKey = toSave.contextKey
      return await executeSave(toSave.contextKey, toSave.payload, generation)
    },

    cancelPending() {
      clearTimer()
      pending = null
    },

    resetContext(contextKey) {
      clearTimer()
      pending = null
      activeContextKey = contextKey
      generation++
      emit({
        status: 'saved',
        errorMessage: null,
        hasUnsavedChanges: false,
      })
    },

    getState() {
      return state
    },

    destroy() {
      clearTimer()
      pending = null
      generation++
    },
  }
}

export interface TextEditResult {
  nextText: string
  nextSelectionStart: number
  nextSelectionEnd: number
}

export function applyMarkdownWrap(
  text: string,
  selStart: number,
  selEnd: number,
  before: string,
  after = before,
  placeholder = 'text'
): TextEditResult {
  const selected = text.slice(selStart, selEnd)
  if (selected.length > 0) {
    const nextText = text.slice(0, selStart) + before + selected + after + text.slice(selEnd)
    return {
      nextText,
      nextSelectionStart: selStart + before.length,
      nextSelectionEnd: selEnd + before.length,
    }
  }
  const nextText = text.slice(0, selStart) + before + placeholder + after + text.slice(selEnd)
  return {
    nextText,
    nextSelectionStart: selStart + before.length,
    nextSelectionEnd: selStart + before.length + placeholder.length,
  }
}

export function applyMarkdownLinePrefix(
  text: string,
  selStart: number,
  selEnd: number,
  prefix: string | ((lineIndex: number) => string)
): TextEditResult {
  const lineStart = text.lastIndexOf('\n', Math.max(0, selStart - 1)) + 1
  const rawLineEnd = text.indexOf('\n', selEnd)
  const lineEnd = rawLineEnd === -1 ? text.length : rawLineEnd
  const block = text.slice(lineStart, lineEnd)
  const lines = block.split('\n')

  const prefixedLines = lines.map((line, idx) => {
    const p = typeof prefix === 'function' ? prefix(idx) : prefix
    return `${p}${line}`
  })
  const replacement = prefixedLines.join('\n')
  const nextText = text.slice(0, lineStart) + replacement + text.slice(lineEnd)
  const firstPrefixLen = (typeof prefix === 'function' ? prefix(0) : prefix).length

  if (selStart === selEnd) {
    return {
      nextText,
      nextSelectionStart: selStart + firstPrefixLen,
      nextSelectionEnd: selEnd + firstPrefixLen,
    }
  }
  return {
    nextText,
    nextSelectionStart: lineStart,
    nextSelectionEnd: lineStart + replacement.length,
  }
}

export function insertMarkdownTable(
  text: string,
  selStart: number,
  selEnd: number
): TextEditResult {
  const tableSnippet =
    '| Column 1 | Column 2 |\n| --- | --- |\n| Cell 1 | Cell 2 |'
  const needsLeadingNewline = selStart > 0 && text[selStart - 1] !== '\n'
  const prefix = needsLeadingNewline ? '\n\n' : ''
  const needsTrailingNewline = selEnd < text.length && text[selEnd] !== '\n'
  const suffix = needsTrailingNewline ? '\n\n' : ''
  const inserted = `${prefix}${tableSnippet}${suffix}`
  const nextText = text.slice(0, selStart) + inserted + text.slice(selEnd)
  const cursorStart = selStart + prefix.length + 2 // inside "Column 1"
  return {
    nextText,
    nextSelectionStart: cursorStart,
    nextSelectionEnd: cursorStart + 'Column 1'.length,
  }
}

export function handleEditorTabKey(
  text: string,
  selStart: number,
  selEnd: number,
  shiftKey: boolean
): TextEditResult {
  if (selStart === selEnd && !shiftKey) {
    const nextText = text.slice(0, selStart) + '  ' + text.slice(selEnd)
    return {
      nextText,
      nextSelectionStart: selStart + 2,
      nextSelectionEnd: selStart + 2,
    }
  }

  const lineStart = text.lastIndexOf('\n', Math.max(0, selStart - 1)) + 1
  const rawLineEnd = text.indexOf('\n', selEnd)
  const lineEnd = rawLineEnd === -1 ? text.length : rawLineEnd
  const lines = text.slice(lineStart, lineEnd).split('\n')

  if (!shiftKey) {
    const indented = lines.map((l) => `  ${l}`).join('\n')
    const nextText = text.slice(0, lineStart) + indented + text.slice(lineEnd)
    return {
      nextText,
      nextSelectionStart: lineStart,
      nextSelectionEnd: lineStart + indented.length,
    }
  }

  const outdented = lines.map((l) => l.replace(/^ {1,2}|\t/, '')).join('\n')
  const nextText = text.slice(0, lineStart) + outdented + text.slice(lineEnd)
  return {
    nextText,
    nextSelectionStart: lineStart,
    nextSelectionEnd: lineStart + outdented.length,
  }
}

export function toggleChecklistInMarkdown(markdown: string, targetLineIndex: number): string {
  const normalized = markdown.replace(/\r\n?/g, '\n')
  const lines = normalized.split('\n')
  if (targetLineIndex < 0 || targetLineIndex >= lines.length) return markdown
  const line = lines[targetLineIndex]
  const match = line.match(/^(\s*[-*+]\s+\[)([ xX])(\]\s*.*)$/)
  if (!match) return markdown
  const nextMark = match[2] === ' ' ? 'x' : ' '
  lines[targetLineIndex] = `${match[1]}${nextMark}${match[3]}`
  return lines.join('\n')
}
