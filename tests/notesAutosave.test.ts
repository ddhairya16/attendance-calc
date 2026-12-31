import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  applyMarkdownLinePrefix,
  applyMarkdownWrap,
  AutosaveState,
  createAutosaveController,
  handleEditorTabKey,
  insertMarkdownTable,
  toggleChecklistInMarkdown,
} from '../src/renderer/utils/notesAutosave'

describe('Notes autosave controller & Markdown editing helpers', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('coalesces rapid edits into a single debounced write and updates saved status', async () => {
    const savedPayloads: Array<{ ctx: string | number; title: string }> = []
    let latestState: AutosaveState = { status: 'saved', errorMessage: null, hasUnsavedChanges: false }

    const controller = createAutosaveController<{ title: string }>({
      debounceMs: 800,
      onSave: async (ctx, payload) => {
        savedPayloads.push({ ctx, title: payload.title })
      },
      onStateChange: (s) => {
        latestState = s
      },
    })

    controller.scheduleSave(1, { title: 'D' })
    controller.scheduleSave(1, { title: 'Dr' })
    controller.scheduleSave(1, { title: 'Draft' })

    expect(latestState.status).toBe('unsaved')
    expect(latestState.hasUnsavedChanges).toBe(true)
    expect(savedPayloads).toHaveLength(0)

    await vi.advanceTimersByTimeAsync(799)
    expect(savedPayloads).toHaveLength(0)

    await vi.advanceTimersByTimeAsync(1)
    expect(savedPayloads).toEqual([{ ctx: 1, title: 'Draft' }])
    expect(latestState.status).toBe('saved')
    expect(latestState.hasUnsavedChanges).toBe(false)
    controller.destroy()
  })

  it('preserves dirty state and pending payload when a database write fails, then recovers on retry', async () => {
    let shouldFail = true
    let attempts = 0
    let latestState: AutosaveState = { status: 'saved', errorMessage: null, hasUnsavedChanges: false }

    const controller = createAutosaveController<{ content: string }>({
      debounceMs: 500,
      onSave: async (_ctx, _payload) => {
        attempts++
        if (shouldFail) {
          throw new Error('SQLITE_BUSY: database is locked')
        }
      },
      onStateChange: (s) => {
        latestState = s
      },
    })

    controller.scheduleSave(7, { content: 'Important unsaved lecture notes' })
    await vi.advanceTimersByTimeAsync(500)

    expect(attempts).toBe(1)
    expect(latestState.status).toBe('error')
    expect(latestState.hasUnsavedChanges).toBe(true)
    expect(latestState.errorMessage).toContain('SQLITE_BUSY')

    // Explicit flush retry should recover and clear dirty flag
    shouldFail = false
    const ok = await controller.flush()
    expect(ok).toBe(true)
    expect(attempts).toBe(2)
    expect(latestState.status).toBe('saved')
    expect(latestState.hasUnsavedChanges).toBe(false)
    controller.destroy()
  })

  it('prevents stale in-flight save from overwriting state after switching note context', async () => {
    let resolveSlowSave!: () => void
    let latestState: AutosaveState = { status: 'saved', errorMessage: null, hasUnsavedChanges: false }

    const controller = createAutosaveController<{ title: string }>({
      debounceMs: 200,
      onSave: () =>
        new Promise<void>((resolve) => {
          resolveSlowSave = resolve
        }),
      onStateChange: (s) => {
        latestState = s
      },
    })

    controller.scheduleSave(10, { title: 'Note 10' })
    const flushPromise = controller.flush()
    expect(latestState.status).toBe('saving')

    // User switches to Note 20 while Note 10 save is still in-flight, and edits Note 20
    controller.resetContext(20)
    controller.scheduleSave(20, { title: 'Note 20 dirty' })
    expect(latestState.status).toBe('unsaved')

    resolveSlowSave()
    await flushPromise

    // Note 20 must remain 'unsaved', never overwritten to 'saved' by Note 10's resolution
    expect(latestState.status).toBe('unsaved')
    expect(latestState.hasUnsavedChanges).toBe(true)
    controller.destroy()
  })

  it('applies Markdown toolbar wraps, prefixes, tables, indentation, and checklist toggles accurately', () => {
    const wrapped = applyMarkdownWrap('hello world', 6, 11, '**', '**', 'bold')
    expect(wrapped.nextText).toBe('hello **world**')
    expect(wrapped.nextSelectionStart).toBe(8)
    expect(wrapped.nextSelectionEnd).toBe(13)

    const prefixed = applyMarkdownLinePrefix('alpha\nbeta', 0, 10, (idx) => `${idx + 1}. `)
    expect(prefixed.nextText).toBe('1. alpha\n2. beta')

    const tabled = insertMarkdownTable('Intro', 5, 5)
    expect(tabled.nextText).toContain('| Column 1 | Column 2 |')

    const indented = handleEditorTabKey('item A\nitem B', 0, 13, false)
    expect(indented.nextText).toBe('  item A\n  item B')
    const outdented = handleEditorTabKey(indented.nextText, 0, indented.nextText.length, true)
    expect(outdented.nextText).toBe('item A\nitem B')

    const toggled = toggleChecklistInMarkdown('- [ ] Review FTS5\n- [x] Done', 0)
    expect(toggled).toBe('- [x] Review FTS5\n- [x] Done')
  })
})
