import { useEffect, useState } from 'react'
import { describeAeroKnowledgeError } from './use-aero-knowledge-action'

type Load<T> = { key: string; value?: T; error?: string }

/** `load` must be stable (`useCallback`). Loads on mount and whenever `version` moves, keeping the last answer for `key` on screen, next to the error when a reload fails. */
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
          setState((last) => ({
            ...(last?.key === key ? last : { key }),
            error: describeAeroKnowledgeError(reason)
          }))
        }
      }
    )
    return () => {
      live = false
    }
  }, [key, version, load])
  const current = state?.key === key ? state : null
  return { value: current?.value, error: current?.error }
}
