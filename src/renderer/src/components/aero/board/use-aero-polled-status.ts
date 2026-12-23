import { useCallback, useEffect, useRef, useState } from 'react'
import { installWindowVisibilityInterval } from '@/lib/window-activity/window-visibility-interval'
import { announceAeroAutonomyChange, useAeroAutonomyChanges } from './aero-decision-inbox-store'

const REFRESH_MS = 60_000
const message = (reason: unknown) => (reason instanceof Error ? reason.message : String(reason))

/** A status of the main process, read again with the autonomy controls; `save` shows its answer. */
export function useAeroPolledStatus<T>(read: () => Promise<T>) {
  const revision = useRef(0)
  const [status, setStatus] = useState<T | null>(null)
  const [saving, setSaving] = useState(false),
    [error, setError] = useState<string | null>(null),
    [readError, setReadError] = useState<string | null>(null)
  const load = useCallback(async () => {
    const request = ++revision.current
    try {
      const next = await read()
      if (request === revision.current) {
        setStatus(next)
        setReadError(null)
      }
    } catch (reason) {
      if (request === revision.current) {
        setReadError(message(reason))
      }
    }
  }, [read])
  useAeroAutonomyChanges(load)
  useEffect(() => {
    void load()
    return installWindowVisibilityInterval({
      run: () => void load(),
      intervalMs: REFRESH_MS,
      slowWhileUnfocused: true
    })
  }, [load])
  const run = async (action: () => Promise<void>): Promise<void> => {
    setSaving(true)
    setError(null)
    await action()
      .catch((reason: unknown) => setError(message(reason)))
      .finally(() => {
        setSaving(false)
        announceAeroAutonomyChange()
      })
  }
  return {
    status,
    saving,
    error: error ?? readError,
    run,
    save: (change: () => Promise<T>) =>
      run(async () => {
        revision.current++
        setStatus(await change())
      })
  }
}
