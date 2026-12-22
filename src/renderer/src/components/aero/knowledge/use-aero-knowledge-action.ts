import { useCallback, useEffect, useRef, useState } from 'react'
import { extractIpcErrorMessage } from '@/runtime/errors/ipc-error'

export function describeAeroKnowledgeError(reason: unknown): string {
  return extractIpcErrorMessage(reason, String(reason))
}

/** One change at a time: `run` answers true when it went through and the component is still shown. */
export function useAeroKnowledgeAction(): {
  busy: boolean
  error: string | null
  clearError: () => void
  run: (change: () => Promise<unknown>) => Promise<boolean>
} {
  const alive = useRef(true)
  const pending = useRef(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])
  const run = useCallback(async (change: () => Promise<unknown>) => {
    if (pending.current) {
      return false
    }
    pending.current = true
    setBusy(true)
    setError(null)
    let failure: string | null = null
    try {
      await change()
    } catch (reason) {
      failure = describeAeroKnowledgeError(reason)
    }
    pending.current = false
    if (!alive.current) {
      return false
    }
    setBusy(false)
    setError(failure)
    return failure === null
  }, [])
  const clearError = useCallback(() => setError(null), [])
  return { busy, error, clearError, run }
}
