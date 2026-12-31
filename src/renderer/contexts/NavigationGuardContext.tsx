import React, { createContext, useCallback, useContext, useRef, useState } from 'react'
import { IconAlertTriangle } from '../components/Icons'

export interface NavigationGuard {
  isDirty: () => boolean
  onSaveAndProceed: () => Promise<boolean>
  onDiscard?: () => void
}

interface NavigationGuardContextValue {
  registerGuard: (guard: NavigationGuard) => () => void
  confirmNavigation: (proceed: () => void) => void
}

const NavigationGuardContext = createContext<NavigationGuardContextValue>({
  registerGuard: () => () => {},
  confirmNavigation: (proceed) => proceed(),
})

export function useNavigationGuard() {
  return useContext(NavigationGuardContext)
}

export function NavigationGuardProvider({ children }: { children: React.ReactNode }) {
  const guardRef = useRef<NavigationGuard | null>(null)
  const [pendingAction, setPendingAction] = useState<(() => void) | null>(null)
  const [saving, setSaving] = useState(false)

  const registerGuard = useCallback((guard: NavigationGuard) => {
    guardRef.current = guard
    return () => {
      if (guardRef.current === guard) {
        guardRef.current = null
      }
    }
  }, [])

  const confirmNavigation = useCallback((proceed: () => void) => {
    const guard = guardRef.current
    if (!guard || !guard.isDirty()) {
      proceed()
      return
    }
    setPendingAction(() => proceed)
  }, [])

  const handleSaveAndLeave = async () => {
    if (!pendingAction || saving) return
    const guard = guardRef.current
    if (!guard) {
      const act = pendingAction
      setPendingAction(null)
      act()
      return
    }
    setSaving(true)
    try {
      const ok = await guard.onSaveAndProceed()
      if (ok) {
        const act = pendingAction
        setPendingAction(null)
        act()
      }
    } finally {
      setSaving(false)
    }
  }

  const handleDiscard = () => {
    if (!pendingAction || saving) return
    guardRef.current?.onDiscard?.()
    const act = pendingAction
    setPendingAction(null)
    act()
  }

  return (
    <NavigationGuardContext.Provider value={{ registerGuard, confirmNavigation }}>
      {children}
      {pendingAction && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/50 dark:bg-[#0b0d12]/75 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-labelledby="nav-guard-title"
          onClick={() => {
            if (!saving) setPendingAction(null)
          }}
        >
          <div
            className="w-full max-w-md rounded-xl bg-white dark:bg-[#13161f] border border-slate-200/80 dark:border-white/[0.08] shadow-2xl shadow-slate-900/10 dark:shadow-black/50 p-5"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3.5">
              <div className="mt-0.5 flex-shrink-0 w-9 h-9 rounded-xl flex items-center justify-center ring-1 ring-inset bg-amber-50 text-amber-600 ring-amber-200/70 dark:bg-amber-500/15 dark:text-amber-400 dark:ring-amber-500/20">
                <IconAlertTriangle size={18} />
              </div>
              <div className="flex-1 min-w-0">
                <h3
                  id="nav-guard-title"
                  className="text-sm font-semibold text-slate-900 dark:text-slate-100 tracking-tight"
                >
                  Unsaved changes in note
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-400 mt-1.5 leading-relaxed">
                  Your latest edits haven&rsquo;t been saved yet. Save before leaving, or discard
                  unsaved changes.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap justify-end gap-2 mt-5 pt-3 border-t border-slate-100 dark:border-white/[0.06]">
              <button
                type="button"
                disabled={saving}
                onClick={() => setPendingAction(null)}
                className="btn-secondary text-xs"
              >
                Keep Editing
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={handleDiscard}
                className="btn-danger text-xs"
              >
                Discard Changes
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSaveAndLeave()}
                className="btn-primary text-xs"
              >
                {saving ? 'Saving…' : 'Save & Leave'}
              </button>
            </div>
          </div>
        </div>
      )}
    </NavigationGuardContext.Provider>
  )
}
