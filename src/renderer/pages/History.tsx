import React, { useEffect, useState, useCallback } from 'react'
import type { AttendanceRecord, AttendanceStatus } from '../../shared/types'
import { performAction } from '../utils/undoRedo'

const STATUS_COLORS: Record<AttendanceStatus, string> = {
  present: 'bg-[#dcfce7] text-[#16a34a]',
  absent: 'bg-[#fee2e2] text-[#dc2626]',
  cancelled: 'bg-[#f7f7f5] text-[#9b9b9b]',
  holiday: 'bg-[#f7f7f5] text-[#9b9b9b]',
}

function fmt12(hhmm: string) {
  if (!hhmm) return ''
  const [h, m] = hhmm.split(':').map(Number)
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`
}

function formatDate(dateStr: string) {
  return new Date(dateStr + 'T00:00:00').toLocaleDateString('en-IN', {
    weekday: 'short', month: 'short', day: 'numeric',
  })
}

const PAGE_SIZE = 100

export default function HistoryPage() {
  const [records, setRecords] = useState<AttendanceRecord[]>([])
  const [loading, setLoading] = useState(true)
  const [offset, setOffset] = useState(0)
  const [hasMore, setHasMore] = useState(true)

  const load = useCallback(async (off = 0) => {
    setLoading(true)
    const recs = await window.api.attendance.getHistory(PAGE_SIZE, off)
    if (off === 0) {
      setRecords(recs)
    } else {
      setRecords((prev) => [...prev, ...recs])
    }
    setHasMore(recs.length === PAGE_SIZE)
    setLoading(false)
  }, [])

  useEffect(() => { load(0) }, [load])

  useEffect(() => {
    const onRefresh = () => load(0)
    window.addEventListener('attendance-changed', onRefresh)
    return () => window.removeEventListener('attendance-changed', onRefresh)
  }, [load])

  const toggleStatus = async (rec: AttendanceRecord) => {
    const next: AttendanceStatus = rec.status === 'present' ? 'absent' : 'present'
    await performAction({
      type: 'updateStatus',
      slotId: rec.slot_id,
      date: rec.date,
      oldStatus: rec.status,
      newStatus: next
    })
  }

  const loadMore = () => {
    const newOffset = offset + PAGE_SIZE
    setOffset(newOffset)
    load(newOffset)
  }

  if (loading && records.length === 0) {
    return <div className="flex items-center justify-center h-full text-sm text-[#9b9b9b]">Loading…</div>
  }

  return (
    <div className="p-6 max-w-3xl mx-auto">
      <h1 className="text-xl font-semibold text-[#1a1a1a] dark:text-[#e5e5e5] mb-6">History</h1>

      {records.length === 0 ? (
        <div className="border border-dashed border-[#e9e9e7] dark:border-[#2a2a2a] rounded-lg p-8 text-center">
          <p className="text-sm text-[#9b9b9b]">No attendance records yet.</p>
        </div>
      ) : (
        <>
          {/* Table */}
          <div className="border border-[#e9e9e7] dark:border-[#2a2a2a] rounded-lg overflow-hidden">
            {/* Header */}
            <div className="grid grid-cols-[100px_minmax(0,1fr)_100px_100px_80px_60px] gap-4 px-5 py-3 items-center
                            bg-[#f7f7f5] dark:bg-[#252525] border-b border-[#e9e9e7] dark:border-[#2a2a2a]">
              {['Date', 'Subject', 'Type', 'Status', 'Source', ''].map((h, i) => (
                <div key={h} className={`text-[11px] font-medium text-[#9b9b9b] uppercase tracking-wider ${i === 5 ? 'text-right' : ''}`}>
                  {h}
                </div>
              ))}
            </div>

            {/* Rows */}
            {records.map((rec) => {
              const canToggle = rec.status === 'present' || rec.status === 'absent'
              return (
                <div
                  key={rec.id}
                  className="grid grid-cols-[100px_minmax(0,1fr)_100px_100px_80px_60px] gap-4 px-5 py-3.5 items-center
                             border-b border-[#f0f0ee] dark:border-[#2a2a2a] last:border-0
                             hover:bg-[#f9f9f9] dark:hover:bg-[#252525] transition-colors"
                >
                  <div className="text-xs text-[#6b6b6b] tabular-nums">
                    {formatDate(rec.date)}
                  </div>
                  <div className="text-sm font-medium text-[#1a1a1a] dark:text-[#e5e5e5] truncate">
                    {rec.subject_name}
                  </div>
                  <div className="text-xs text-[#9b9b9b]">{rec.slot_type}</div>
                  <div>
                    <span className={`text-[11px] px-2 py-0.5 rounded-full font-medium ${STATUS_COLORS[rec.status]}`}>
                      {rec.status.charAt(0).toUpperCase() + rec.status.slice(1)}
                    </span>
                  </div>
                  <div>
                    {rec.auto_marked === 1 ? (
                      <span className="text-[10px] px-1.5 py-0.5 rounded-sm font-semibold uppercase tracking-wider bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400">
                        AUTO
                      </span>
                    ) : (
                      <span className="text-[10px] px-1.5 py-0.5 rounded-sm font-semibold uppercase tracking-wider bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-400">
                        MANUAL
                      </span>
                    )}
                  </div>
                  <div className="text-right">
                    {canToggle && (
                      <button
                        onClick={() => toggleStatus(rec)}
                        className="text-xs font-medium text-[#2563eb] hover:text-[#1d4ed8] hover:underline transition-colors"
                      >
                        Flip
                      </button>
                    )}
                  </div>
                </div>
              )
            })}
          </div>

          {hasMore && (
            <button
              onClick={loadMore}
              disabled={loading}
              className="mt-4 w-full py-2 text-sm text-[#6b6b6b] border border-[#e9e9e7] dark:border-[#2a2a2a]
                         rounded-lg hover:bg-[#f7f7f5] dark:hover:bg-[#252525] transition-colors"
            >
              {loading ? 'Loading…' : 'Load more'}
            </button>
          )}
        </>
      )}
    </div>
  )
}
