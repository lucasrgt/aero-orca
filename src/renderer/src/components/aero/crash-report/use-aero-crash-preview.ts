import { useEffect, useState } from 'react'
import type { AeroCrashPreview } from '../../../../../shared/aero/aero-crash-issue'

type Loaded = { key: string; preview: AeroCrashPreview | null }

/** The redacted report for these notes; null until it matches what is typed, so a click never sends unseen text. */
export function useAeroCrashPreview(
  open: boolean,
  reportId: string | undefined,
  notes: string
): { shown: AeroCrashPreview | null; current: AeroCrashPreview | null; failed: boolean } {
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const key = `${reportId ?? ''}\n${notes}`
  useEffect(() => {
    if (!open) {
      return
    }
    let live = true
    const timer = setTimeout(() => {
      void window.api.aeroCrash
        .preview({ ...(reportId ? { reportId } : {}), notes })
        .then((preview) => live && setLoaded({ key, preview }))
        .catch((error: unknown) => {
          console.error('Failed to prepare the crash report:', error)
          if (live) {
            setLoaded({ key, preview: null })
          }
        })
    }, 200)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [key, notes, open, reportId])
  const matches = loaded?.key === key
  return {
    shown: loaded?.preview ?? null,
    current: matches ? loaded.preview : null,
    failed: matches && loaded.preview === null
  }
}
