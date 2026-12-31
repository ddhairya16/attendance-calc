import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  clearUndoHistory,
  invalidateUndoForOccurrence,
  invalidateUndoForSlot,
  invalidateUndoForSubject,
  performAction,
  redo,
  undo,
} from '../src/renderer/utils/undoRedo'

describe('undoRedo selective invalidation & archived protection', () => {
  const calls: Array<{ fn: string; args: unknown[] }> = []
  let failOnSlotIds = new Set<number>()

  beforeEach(() => {
    calls.length = 0
    failOnSlotIds = new Set()
    clearUndoHistory()

    const mockApi = {
      attendance: {
        updateStatus: vi.fn(async (slotId: number, date: string, status: string) => {
          if (failOnSlotIds.has(slotId)) {
            throw new Error('Cannot modify attendance for an archived subject')
          }
          calls.push({ fn: 'updateStatus', args: [slotId, date, status] })
          return { ok: true }
        }),
        deleteRecord: vi.fn(async (slotId: number, date: string) => {
          calls.push({ fn: 'deleteRecord', args: [slotId, date] })
          return { ok: true }
        }),
        updateOccurrenceStatus: vi.fn(async (occId: number, date: string, status: string) => {
          calls.push({ fn: 'updateOccurrenceStatus', args: [occId, date, status] })
          return { ok: true }
        }),
        deleteOccurrenceRecord: vi.fn(async (occId: number, date: string) => {
          calls.push({ fn: 'deleteOccurrenceRecord', args: [occId, date] })
          return { ok: true }
        }),
      },
    }

    vi.stubGlobal('window', {
      api: mockApi,
      dispatchEvent: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })
    vi.stubGlobal('CustomEvent', class MockCustomEvent {
      type: string
      constructor(type: string) {
        this.type = type
      }
    })
  })

  it('prunes only actions for an archived/deleted subject while preserving other subjects', async () => {
    await performAction({
      type: 'updateStatus',
      slotId: 10,
      subjectId: 1,
      date: '2026-02-10',
      oldStatus: 'present',
      newStatus: 'absent',
    })
    await performAction({
      type: 'updateStatus',
      slotId: 20,
      subjectId: 2,
      date: '2026-02-10',
      oldStatus: 'present',
      newStatus: 'absent',
    })

    // Archive/delete subject 2 -> only slot 20 / subject 2 should be pruned
    invalidateUndoForSubject(2, [20])
    calls.length = 0

    await undo()
    expect(calls).toEqual([{ fn: 'updateStatus', args: [10, '2026-02-10', 'present'] }])

    calls.length = 0
    await redo()
    expect(calls).toEqual([{ fn: 'updateStatus', args: [10, '2026-02-10', 'absent'] }])
  })

  it('filters archived slots out of batch markDay actions and invalidates occurrences', async () => {
    await performAction({
      type: 'markDay',
      date: '2026-02-11',
      items: [
        { slotId: 10, subjectId: 1, oldStatus: null, newStatus: 'present' },
        { slotId: 99, subjectId: 3, oldStatus: 'absent', newStatus: 'present' },
        { occurrenceId: 55, subjectId: 4, oldStatus: null, newStatus: 'present' },
      ],
    })

    invalidateUndoForSlot(99)
    invalidateUndoForOccurrence(55)
    calls.length = 0

    await undo()
    // Only slot 10 remains to be undone (deleted back to null)
    expect(calls).toEqual([{ fn: 'deleteRecord', args: [10, '2026-02-11'] }])
  })

  it('drops stale entry gracefully if backend rejects with archived error', async () => {
    await performAction({
      type: 'updateStatus',
      slotId: 77,
      subjectId: 7,
      date: '2026-02-12',
      oldStatus: 'present',
      newStatus: 'absent',
    })

    failOnSlotIds.add(77)
    calls.length = 0
    await undo() // Should swallow/pop stale archived failure cleanly without re-pushing to redo
    expect(calls).toEqual([])
  })
})
