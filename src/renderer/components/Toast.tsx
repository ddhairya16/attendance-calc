import React, { useState, useEffect } from 'react'

let addToast: (msg: string) => void = () => {}

export function toast(msg: string) {
  addToast(msg)
}

export function ToastContainer() {
  const [toasts, setToasts] = useState<{ id: number; msg: string; visible: boolean }[]>([])

  useEffect(() => {
    let idCounter = 0
    addToast = (msg: string) => {
      const id = ++idCounter
      setToasts(prev => [...prev, { id, msg, visible: false }])
      
      // trigger fade in
      requestAnimationFrame(() => {
        setToasts(prev => prev.map(t => t.id === id ? { ...t, visible: true } : t))
      })

      // auto remove
      setTimeout(() => {
        setToasts(prev => prev.map(t => t.id === id ? { ...t, visible: false } : t))
        setTimeout(() => {
          setToasts(prev => prev.filter(t => t.id !== id))
        }, 300) // wait for fade out transition
      }, 2000)
    }
  }, [])

  return (
    <div className="fixed bottom-6 right-6 z-50 flex flex-col gap-2 pointer-events-none">
      {toasts.map(t => (
        <div
          key={t.id}
          className={`bg-[#1a1a1a] text-white dark:bg-white dark:text-[#1a1a1a] px-4 py-2.5 rounded-lg shadow-lg text-sm font-medium transition-opacity duration-300 ${t.visible ? 'opacity-100' : 'opacity-0'}`}
        >
          {t.msg}
        </div>
      ))}
    </div>
  )
}
