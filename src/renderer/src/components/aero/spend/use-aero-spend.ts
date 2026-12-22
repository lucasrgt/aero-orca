import { useCallback, useEffect, useRef, useState } from 'react'
import type { AeroSpendCaps, AeroSpendSnapshot } from '../../../../../shared/aero/aero-spend'
import {
  announceAeroAutonomyChange,
  useAeroAutonomyChanges
} from '../board/aero-decision-inbox-store'

const messageOf = (reason: unknown): string =>
  reason instanceof Error ? reason.message : String(reason)

/** The dollar budgets and what counted today, read again after usage and autonomy changes. */
export function useAeroSpend(): {
  snapshot: AeroSpendSnapshot | null
  error: string | null
  busy: boolean
  setCaps: (caps: AeroSpendCaps) => void
  reset: () => void
} {
  const [snapshot, setSnapshot] = useState<AeroSpendSnapshot | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  // Only the newest answer counts: a slow read must not replace a saved change.
  const newest = useRef(0)
  const run = useCallback((request: () => Promise<AeroSpendSnapshot>): Promise<void> => {
    const turn = ++newest.current
    return request().then(
      (value) => {
        if (turn === newest.current) {
          setSnapshot(value)
          setError(null)
        }
      },
      (reason: unknown) => {
        if (turn === newest.current) {
          setError(messageOf(reason))
        }
      }
    )
  }, [])
  const load = useCallback(() => {
    void run(() => window.api.aeroSpend.get())
  }, [run])
  useAeroAutonomyChanges(load)
  useEffect(() => {
    load()
    const dispose = window.api.rateLimits.onUpdate(load)
    return () => {
      newest.current += 1
      dispose()
    }
  }, [load])
  const change = (request: () => Promise<AeroSpendSnapshot>): void => {
    setBusy(true)
    void run(async () => {
      const value = await request()
      announceAeroAutonomyChange()
      return value
    }).then(() => setBusy(false))
  }
  return {
    snapshot,
    error,
    busy,
    setCaps: (caps) => change(() => window.api.aeroSpend.setCaps(caps)),
    reset: () => change(() => window.api.aeroSpend.reset())
  }
}
