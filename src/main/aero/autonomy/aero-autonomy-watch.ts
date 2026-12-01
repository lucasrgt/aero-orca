import { watch } from 'node:fs'
import { join } from 'node:path'
import { AERO_USAGE_STALE_MS } from '../../../shared/aero/aero-autonomy-control'
import { aeroAutonomyRuntime, type AeroAutonomyAdmission } from './aero-autonomy-runtime'

// The native poller reads only while a window is focused, so an unattended run asks for its own.
const USAGE_REFRESH_LEAD_MS = 5 * 60_000
const USAGE_REFRESH_RETRY_MS = 30_000

export async function watchAeroAutonomyRun(
  admission: AeroAutonomyAdmission,
  control: { abort: AbortController; publishing: boolean }
): Promise<() => void> {
  const runtime = aeroAutonomyRuntime()
  let closed = false,
    checking = false,
    again = false
  let timer: ReturnType<typeof setTimeout> | undefined
  let refreshTimer: ReturnType<typeof setTimeout> | undefined
  // A deferred read (in flight or backing off) is retried; one that never lands goes stale and pauses.
  const refresh = () => {
    if (closed || control.publishing || control.abort.signal.aborted) {
      return
    }
    if (!runtime.rateLimits.requestUsageReading('claude', { notWithinMs: 60_000 })) {
      refreshTimer = setTimeout(refresh, USAGE_REFRESH_RETRY_MS)
    }
  }
  const check = async () => {
    if (closed || control.publishing || control.abort.signal.aborted) {
      return
    }
    if (checking) {
      again = true
      return
    }
    checking = true
    try {
      const reading = await admission.assertAllowed()
      if (!closed && !control.publishing) {
        if (timer) {
          clearTimeout(timer)
        }
        clearTimeout(refreshTimer)
        refreshTimer = setTimeout(
          refresh,
          Math.max(1, reading.updatedAt + AERO_USAGE_STALE_MS - USAGE_REFRESH_LEAD_MS - Date.now())
        )
        const deadline = Math.min(
          reading.resetsAt,
          reading.windowUntil,
          reading.updatedAt + AERO_USAGE_STALE_MS,
          reading.temporaryUntil && reading.temporaryUntil > Date.now()
            ? reading.temporaryUntil
            : Number.POSITIVE_INFINITY
        )
        timer = setTimeout(
          () => {
            void check()
          },
          Math.max(1, deadline - Date.now())
        )
      }
    } catch (error) {
      if (!closed && !control.publishing) {
        control.abort.abort(error)
      }
    } finally {
      checking = false
      if (again) {
        again = false
        void check()
      }
    }
  }
  const watcher = (() => {
    try {
      return watch(join(runtime.dataDirectory, 'aero-autonomy'), (_event, name) => {
        if (!name || name.toString() === 'control.json') {
          void check()
        }
      })
    } catch (error) {
      control.abort.abort(error)
      return null
    }
  })()
  if (!watcher) {
    return () => {
      closed = true
    }
  }
  watcher.on('error', (error) => {
    if (!closed && !control.publishing) {
      control.abort.abort(error)
    }
  })
  const unsubscribe = runtime.rateLimits.onStateChange(() => {
    void check()
  })
  await check()
  return () => {
    closed = true
    clearTimeout(timer)
    clearTimeout(refreshTimer)
    watcher.close()
    unsubscribe()
  }
}
