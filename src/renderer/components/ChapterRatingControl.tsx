import React from 'react'
import { IconEraser } from './Icons'

export interface RatingMeta {
  value: number
  label: string
  shortLabel: string
  pillClass: string
  activeSegmentClass: string
}

export const CHAPTER_RATING_LEVELS: RatingMeta[] = [
  {
    value: 1,
    label: 'Struggling',
    shortLabel: '1/5 Struggling',
    pillClass:
      'bg-red-50 text-red-700 border-red-200/80 dark:bg-red-500/15 dark:text-red-300 dark:border-red-500/25',
    activeSegmentClass:
      'bg-red-600 text-white border-red-600 dark:bg-red-500 dark:text-white dark:border-red-500 shadow-sm',
  },
  {
    value: 2,
    label: 'Shaky',
    shortLabel: '2/5 Shaky',
    pillClass:
      'bg-orange-50 text-orange-700 border-orange-200/80 dark:bg-orange-500/15 dark:text-orange-300 dark:border-orange-500/25',
    activeSegmentClass:
      'bg-orange-600 text-white border-orange-600 dark:bg-orange-500 dark:text-slate-950 dark:border-orange-500 shadow-sm',
  },
  {
    value: 3,
    label: 'Okay',
    shortLabel: '3/5 Okay',
    pillClass:
      'bg-amber-50 text-amber-700 border-amber-200/80 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/25',
    activeSegmentClass:
      'bg-amber-600 text-white border-amber-600 dark:bg-amber-500 dark:text-slate-950 dark:border-amber-500 shadow-sm',
  },
  {
    value: 4,
    label: 'Good',
    shortLabel: '4/5 Good',
    pillClass:
      'bg-indigo-50 text-indigo-700 border-indigo-200/80 dark:bg-indigo-500/15 dark:text-indigo-300 dark:border-indigo-500/25',
    activeSegmentClass:
      'bg-[#4f46e5] text-white border-[#4f46e5] dark:bg-[#6366f1] dark:text-white dark:border-[#6366f1] shadow-sm',
  },
  {
    value: 5,
    label: 'Mastered',
    shortLabel: '5/5 Mastered',
    pillClass:
      'bg-emerald-50 text-emerald-700 border-emerald-200/80 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/25',
    activeSegmentClass:
      'bg-emerald-600 text-white border-emerald-600 dark:bg-emerald-500 dark:text-slate-950 dark:border-emerald-500 shadow-sm',
  },
]

export function getChapterRatingMeta(rating: number | null): RatingMeta | null {
  if (rating === null) return null
  return CHAPTER_RATING_LEVELS.find((lvl) => lvl.value === rating) ?? null
}

interface ChapterRatingControlProps {
  value: number | null
  onChange: (nextRating: number | null) => void
  compact?: boolean
  disabled?: boolean
}

export default function ChapterRatingControl({
  value,
  onChange,
  compact = false,
  disabled = false,
}: ChapterRatingControlProps) {
  return (
    <div
      className="inline-flex items-center gap-1.5 flex-wrap"
      role="group"
      aria-label="Chapter comfort rating"
    >
      <div className="inline-flex items-center rounded-lg bg-slate-100/90 dark:bg-[#0b0d12] p-0.5 border border-slate-200/80 dark:border-white/[0.08]">
        {CHAPTER_RATING_LEVELS.map((level) => {
          const isActive = value === level.value
          return (
            <button
              key={level.value}
              type="button"
              disabled={disabled}
              title={
                isActive
                  ? `${level.value}: ${level.label} (click to clear)`
                  : `${level.value}: ${level.label}`
              }
              aria-pressed={isActive}
              onClick={() => onChange(isActive ? null : level.value)}
              className={`rounded-md font-medium transition-all duration-150 tabular-nums disabled:opacity-50 disabled:cursor-not-allowed ${
                compact ? 'px-2 py-1 text-[11px]' : 'px-2.5 py-1 text-xs'
              } ${
                isActive
                  ? level.activeSegmentClass
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-white/80 dark:hover:bg-[#1a1f2e]'
              }`}
            >
              {compact ? level.value : `${level.value} · ${level.label}`}
            </button>
          )
        })}
      </div>

      {value !== null && (
        <button
          type="button"
          disabled={disabled}
          onClick={() => onChange(null)}
          title="Clear rating (reset to Not started)"
          aria-label="Clear chapter rating"
          className={`inline-flex items-center gap-1 rounded-lg border border-slate-200/80 dark:border-white/[0.08] bg-white dark:bg-[#1a1f2e] text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-50 dark:hover:bg-[#22283a] transition-colors disabled:opacity-50 ${
            compact ? 'px-2 py-1 text-[11px]' : 'px-2.5 py-1 text-xs'
          }`}
        >
          <IconEraser size={12} />
          <span>Clear</span>
        </button>
      )}
    </div>
  )
}
