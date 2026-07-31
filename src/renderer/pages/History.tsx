import React, { useEffect, useState, useCallback } from 'react'
import type { AttendanceRecord, AttendanceStatus } from '../../shared/types'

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

  const toggleStatus = async (rec: AttendanceRecord) => {
    const next: AttendanceStatus = rec.status === 'present' ? 'absent' : 'present'
    await window.api.attendance.updateStatus(rec.slot_id, rec.date, next)
    load(0)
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
            <div className="grid grid-cols-[1fr_1.5fr_1fr_1fr_auto] gap-3 px-4 py-2.5
                            bg-[#f7f7f5] dark:bg-[#252525] border-b border-[#e9e9e7] dark:border-[#2a2a2a]">
              {['Date', 'Subject', 'Type', 'Status', ''].map((h) => (
                <div key={h} className="text-xs font-medium text-[#9b9b9b] uppercase tracking-wide">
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
                  className="grid grid-cols-[1fr_1.5fr_1fr_1fr_auto] gap-3 px-4 py-3
                             border-b border-[#f0f0ee] dark:border-[#2a2a2a] last:border-0
                             hover:bg-[#f9f9f9] dark:hover:bg-[#252525] transition-colors"
                >
                  <div className="text-xs text-[#6b6b6b] tabular-nums self-center">
                    {formatDate(rec.date)}
                  </div>
                  <div className="text-sm text-[#1a1a1a] dark:text-[#e5e5e5] truncate self-center">
                    {rec.subject_name}
                  </div>
                  <div className="text-xs text-[#9b9b9b] self-center">{rec.slot_type}</div>
                  <div className="self-center">
                    <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${STATUS_COLORS[rec.status]}`}>
                      {rec.status.charAt(0).toUpperCase() + rec.status.slice(1)}
                    </span>
                  </div>
                  <div className="self-center flex items-center gap-2">
                    {rec.auto_marked ? (
                      <span className="badge-auto">AUTO</span>
                    ) : (
                      <span className="badge-manual">MAN</span>
                    )}
                    {canToggle && (
                      <button
                        onClick={() => toggleStatus(rec)}
                        className="text-xs text-[#2563eb] hover:underline"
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
