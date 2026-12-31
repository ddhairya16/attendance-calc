import React from 'react'
import { GRADING_PRESETS, getPresetConfig } from '../../shared/gradeMath'
import type { GradeBand, GradingScaleConfig, GradingScaleType } from '../../shared/types'
import { IconPlus, IconTrash } from './Icons'

interface GradingProfileEditorProps {
  value: GradingScaleConfig
  onChange: (next: GradingScaleConfig) => void
  compact?: boolean
}

const SCALE_OPTIONS: { type: GradingScaleType; label: string }[] = [
  { type: 'gpa_4', label: '4.0 Scale' },
  { type: 'gpa_5', label: '5.0 Scale' },
  { type: 'gpa_10', label: '10.0 Scale' },
  { type: 'percentage', label: 'Percentage (%)' },
  { type: 'custom', label: 'Custom' },
]

export default function GradingProfileEditor({
  value,
  onChange,
  compact = false,
}: GradingProfileEditorProps) {
  const applyPreset = (scaleType: GradingScaleType) => {
    const preset = getPresetConfig(scaleType)
    onChange({
      ...preset,
      institution_name: value.institution_name,
    })
  }

  const updateBand = (index: number, patch: Partial<GradeBand>) => {
    const nextBands = value.bands.map((b, i) => (i === index ? { ...b, ...patch } : b))
    onChange({ ...value, bands: nextBands })
  }

  const addBand = () => {
    onChange({
      ...value,
      bands: [
        ...value.bands,
        {
          label: `G${value.bands.length + 1}`,
          min_percentage: 0,
          grade_points: value.scale_type === 'percentage' ? null : 0,
          is_passing: false,
        },
      ],
    })
  }

  const removeBand = (index: number) => {
    if (value.bands.length <= 1) return
    onChange({
      ...value,
      bands: value.bands.filter((_, i) => i !== index),
    })
  }

  return (
    <div className="space-y-3.5">
      {/* Scale Type / Preset Selector */}
      <div>
        <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
          Grading scale preset
        </label>
        <div className="flex flex-wrap gap-1.5">
          {SCALE_OPTIONS.map((opt) => {
            const active = value.scale_type === opt.type
            return (
              <button
                key={opt.type}
                type="button"
                onClick={() => applyPreset(opt.type)}
                className={`px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                  active
                    ? 'bg-[#4f46e5] dark:bg-[#6366f1] text-white'
                    : 'bg-slate-100 dark:bg-[#1a1f2e] text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-white/[0.08] hover:bg-slate-200/70 dark:hover:bg-[#22283a]'
                }`}
              >
                {opt.label}
              </button>
            )
          })}
        </div>
        <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
          {GRADING_PRESETS.find((p) => p.config.scale_type === value.scale_type)?.description ??
            'Define any maximum points, percentage thresholds, and grade labels.'}
        </p>
      </div>

      {/* Name & Institution */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        <div>
          <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
            Profile name
          </label>
          <input
            type="text"
            value={value.name}
            onChange={(e) => onChange({ ...value, name: e.target.value })}
            placeholder="e.g. University 4.0 Scale"
            className="w-full border border-slate-200 dark:border-white/[0.1] rounded-lg px-2.5 py-1.5 text-xs bg-white dark:bg-[#0b0d12] text-slate-900 dark:text-slate-100"
          />
        </div>
        <div>
          <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
            Institution / University (optional)
          </label>
          <input
            type="text"
            value={value.institution_name ?? ''}
            onChange={(e) =>
              onChange({ ...value, institution_name: e.target.value || null })
            }
            placeholder="Optional"
            className="w-full border border-slate-200 dark:border-white/[0.1] rounded-lg px-2.5 py-1.5 text-xs bg-white dark:bg-[#0b0d12] text-slate-900 dark:text-slate-100"
          />
        </div>
      </div>

      {/* Max points, passing %, passing label */}
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
        {value.scale_type === 'custom' && (
          <div>
            <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
              Scale max points
            </label>
            <input
              type="number"
              min={0.1}
              step="any"
              value={value.max_points ?? ''}
              onChange={(e) =>
                onChange({
                  ...value,
                  max_points: e.target.value === '' ? null : Number(e.target.value),
                })
              }
              className="w-full border border-slate-200 dark:border-white/[0.1] rounded-lg px-2.5 py-1.5 text-xs bg-white dark:bg-[#0b0d12] text-slate-900 dark:text-slate-100 tabular-nums"
            />
          </div>
        )}
        <div>
          <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
            Min passing (%)
          </label>
          <input
            type="number"
            min={0}
            max={100}
            step="any"
            value={value.passing_percentage}
            onChange={(e) =>
              onChange({
                ...value,
                passing_percentage: e.target.value === '' ? 0 : Number(e.target.value),
              })
            }
            className="w-full border border-slate-200 dark:border-white/[0.1] rounded-lg px-2.5 py-1.5 text-xs bg-white dark:bg-[#0b0d12] text-slate-900 dark:text-slate-100 tabular-nums"
          />
        </div>
        <div>
          <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
            Min passing label
          </label>
          <input
            type="text"
            value={value.passing_grade_label ?? ''}
            onChange={(e) =>
              onChange({ ...value, passing_grade_label: e.target.value || null })
            }
            placeholder="e.g. D or P"
            className="w-full border border-slate-200 dark:border-white/[0.1] rounded-lg px-2.5 py-1.5 text-xs bg-white dark:bg-[#0b0d12] text-slate-900 dark:text-slate-100"
          />
        </div>
      </div>

      {/* Grade Bands Table */}
      <div className="rounded-xl border border-slate-200/80 dark:border-white/[0.08] overflow-hidden">
        <div className="px-3 py-2 bg-slate-50 dark:bg-[#0b0d12]/70 border-b border-slate-200/70 dark:border-white/[0.06] flex items-center justify-between">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Grade Bands ({value.bands.length})
          </span>
          <button
            type="button"
            onClick={addBand}
            className="inline-flex items-center gap-1 text-[11px] font-medium text-[#4f46e5] dark:text-indigo-400 hover:underline"
          >
            <IconPlus size={12} />
            Add band
          </button>
        </div>

        <div className={`divide-y divide-slate-100 dark:divide-white/[0.06] ${compact ? 'max-h-48 overflow-y-auto' : ''}`}>
          {value.bands.map((band, idx) => (
            <div key={idx} className="grid grid-cols-[1fr_84px_84px_64px_28px] gap-2 items-center px-3 py-1.5">
              <input
                type="text"
                aria-label="Grade label"
                value={band.label}
                onChange={(e) => updateBand(idx, { label: e.target.value })}
                placeholder="Label"
                className="border border-slate-200 dark:border-white/[0.1] rounded px-2 py-1 text-xs bg-white dark:bg-[#0b0d12] text-slate-900 dark:text-slate-100"
              />
              <div className="flex items-center gap-1">
                <input
                  type="number"
                  min={0}
                  max={100}
                  step="any"
                  aria-label="Minimum percentage"
                  value={band.min_percentage}
                  onChange={(e) =>
                    updateBand(idx, {
                      min_percentage: e.target.value === '' ? 0 : Number(e.target.value),
                    })
                  }
                  className="w-full border border-slate-200 dark:border-white/[0.1] rounded px-1.5 py-1 text-xs bg-white dark:bg-[#0b0d12] text-slate-900 dark:text-slate-100 tabular-nums text-right"
                />
                <span className="text-[11px] text-slate-400">%</span>
              </div>
              {value.scale_type === 'percentage' ? (
                <span className="text-[11px] text-slate-400 text-center">—</span>
              ) : (
                <input
                  type="number"
                  min={0}
                  step="any"
                  aria-label="Grade points"
                  value={band.grade_points ?? 0}
                  onChange={(e) =>
                    updateBand(idx, {
                      grade_points: e.target.value === '' ? 0 : Number(e.target.value),
                    })
                  }
                  className="w-full border border-slate-200 dark:border-white/[0.1] rounded px-1.5 py-1 text-xs bg-white dark:bg-[#0b0d12] text-slate-900 dark:text-slate-100 tabular-nums text-right"
                />
              )}
              <label className="inline-flex items-center justify-center gap-1 text-[11px] text-slate-600 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={band.is_passing}
                  onChange={(e) => updateBand(idx, { is_passing: e.target.checked })}
                  className="rounded border-slate-300 dark:border-white/20 text-[#4f46e5]"
                />
                Pass
              </label>
              <button
                type="button"
                disabled={value.bands.length <= 1}
                onClick={() => removeBand(idx)}
                aria-label="Remove grade band"
                className="p-1 rounded text-slate-400 hover:text-red-600 dark:hover:text-red-400 disabled:opacity-30"
              >
                <IconTrash size={12} />
              </button>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
