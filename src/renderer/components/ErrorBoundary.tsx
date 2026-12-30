import React from 'react'
import { IconAlertTriangle, IconRefresh, IconArrowLeft } from './Icons'

interface ErrorBoundaryState {
  hasError: boolean
  errorMessage: string
}

export default class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props)
    this.state = { hasError: false, errorMessage: '' }
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error?.message || 'An unexpected error occurred.',
    }
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error('[ErrorBoundary]', error, info.componentStack)
  }

  handleBackToDashboard = () => {
    window.location.hash = '#/'
    this.setState({ hasError: false, errorMessage: '' })
  }

  handleReload = () => {
    window.location.reload()
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex items-center justify-center p-6 bg-[#f8fafc] dark:bg-[#0b0d12] text-slate-900 dark:text-slate-100">
          <div className="max-w-md w-full card p-6 text-center">
            <div className="w-11 h-11 rounded-xl bg-red-50 text-red-600 ring-1 ring-inset ring-red-200/70 dark:bg-red-500/15 dark:text-red-400 dark:ring-red-500/20 flex items-center justify-center mx-auto mb-4">
              <IconAlertTriangle size={22} />
            </div>
            <h1 className="text-base font-semibold mb-1.5">Something went wrong</h1>
            <p className="text-xs text-slate-500 dark:text-slate-400 mb-5 break-words">
              {this.state.errorMessage}
            </p>
            <div className="flex justify-center gap-2">
              <button onClick={this.handleBackToDashboard} className="btn-secondary text-xs">
                <IconArrowLeft size={14} />
                Back to Dashboard
              </button>
              <button onClick={this.handleReload} className="btn-primary text-xs">
                <IconRefresh size={14} />
                Reload App
              </button>
            </div>
          </div>
        </div>
      )
    }

    return this.props.children
  }
}
