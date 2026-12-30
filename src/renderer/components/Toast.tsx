import React, { useState, useEffect, useRef } from 'react'
import { IconCheck, IconAlertTriangle } from './Icons'

export type ToastVariant = 'info' | 'success' | 'error'

interface ToastItem {
  id: number
  msg: string
  variant: ToastVariant
  visible: boolean
}

let addToastHandler: (msg: string, variant?: ToastVariant) => void = () => {}

export function toast(msg: string, variant: ToastVariant = 'info') {
  addToastHandler(msg, variant)
}

export function ToastContainer() {
  const [toasts, setToasts] = useState<ToastItem[]>([])
  const timeoutsRef = useRef<Set<ReturnType<typeof setTimeout>>>(new Set())
  const rafsRef = useRef<Set<number>>(new Set())
  const idCounterRef = useRef(0)

  useEffect(() => {
    const timeouts = timeoutsRef.current
    const rafs = rafsRef.current

    addToastHandler = (msg: string, variant: ToastVariant = 'info') => {
      const id = ++idCounterRef.current
      setToasts((prev) => [...prev, { id, msg, variant, visible: false }])

      const rafId = requestAnimationFrame(() => {
        rafs.delete(rafId)
        setToasts((prev) => prev.map((t) => (t.id === id ? { ...t, visible: true } : t)))
      })
      rafs.add(rafId)

      const hideTimer = setTimeout(() => {
        timeouts.delete(hideTimer)
        setToasts((prev) => prev.map((t) => (t.id === id ? { ...t, visible: false } : t)))

        const removeTimer = setTimeout(() => {
          timeouts.delete(removeTimer)
          setToasts((prev) => prev.filter((t) => t.id !== id))
        }, 300)
        timeouts.add(removeTimer)
      }, 2400)
      timeouts.add(hideTimer)
    }

    return () => {
      addToastHandler = () => {}
      for (const id of rafs) cancelAnimationFrame(id)
      rafs.clear()
      for (const t of timeouts) clearTimeout(t)
      timeouts.clear()
    }
  }, [])

  const variantClasses: Record<ToastVariant, string> = {
    info: 'bg-slate-900/95 text-white border border-slate-800/80 dark:bg-[#13161f]/95 dark:text-slate-100 dark:border-white/[0.12]',
    success:
      'bg-emerald-600/95 text-white border border-emerald-500/40 dark:bg-emerald-500/90 dark:text-white dark:border-emerald-400/30',
    error:
      'bg-red-600/95 text-white border border-red-500/40 dark:bg-red-500/90 dark:text-white dark:border-red-400/30',
  }

  return (
    <div className="fixed bottom-6 right-6 z-50 flex flex-col gap-2 pointer-events-none">
      {toasts.map((t) => (
        <div
          key={t.id}
          className={`flex items-center gap-2.5 px-4 py-2.5 rounded-xl backdrop-blur-md shadow-lg shadow-slate-900/10 dark:shadow-black/40 text-sm font-medium transition-all duration-300 ${
            variantClasses[t.variant]
          } ${t.visible ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-1'}`}
        >
          {t.variant === 'success' && <IconCheck size={15} className="flex-shrink-0" />}
          {t.variant === 'error' && <IconAlertTriangle size={15} className="flex-shrink-0" />}
          <span>{t.msg}</span>
        </div>
      ))}
    </div>
  )
}
