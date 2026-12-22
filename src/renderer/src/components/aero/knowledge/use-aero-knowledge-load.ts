import { useEffect, useState } from 'react'
import { describeAeroKnowledgeError } from './use-aero-knowledge-action'

type Load<T> = { key: string; value?: T; error?: string }

/** Loads on mount and whenever `version` moves, keeping the last answer for `key` on screen. */
export function useAeroKnowledgeLoad<T>(
  key: string,
  version: number,
  load: () => Promise<T>
): { value: T | undefined; error: string | undefined } {
  const [state, setState] = useState<Load<T> | null>(null)
  useEffect(() => {
    let live = true
    load().then(
      (value) => {
        if (live) {
          setState({ key, value })
        }
      },
      (reason: unknown) => {
        if (live) {
          setState({ key, error: describeAeroKnowledgeError(reason) })
        }
      }
    )
    return () => {
      live = false
    }
    // `load` is a fresh closure per render; key and version say when its answer can differ.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, version])
  const current = state?.key === key ? state : null
  return { value: current?.value, error: current?.error }
}
