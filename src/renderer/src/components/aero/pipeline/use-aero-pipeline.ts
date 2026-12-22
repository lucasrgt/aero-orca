import { useCallback, useEffect, useId, useRef, useState } from 'react'
import type { AeroPipelineReading } from '../../../../../shared/aero/aero-pipeline-progress'
import { normalizeRuntimePathForComparison } from '../../../../../shared/file-access/cross-platform-path'
import { useSourceControlWatchConsumer } from '../../editor/external-changes/watching/source-control-watch-consumers'

/** The pipeline run of the checkout at `path`, live from its file watcher; null path reads nothing. */
export function useAeroPipeline(path: string | null): AeroPipelineReading | null {
  const key = `aero-pipeline:${useId()}`
  const epoch = useRef(0)
  const [load, setLoad] = useState<{ path: string; reading: AeroPipelineReading } | null>(null)
  const reading = load?.path === path ? load.reading : null

  const refresh = useCallback(async () => {
    const request = ++epoch.current
    if (!path) {
      return
    }
    const next = await window.api.aeroPipeline?.read({ path }).catch(() => null)
    if (next && request === epoch.current) {
      setLoad({ path, reading: next })
    }
  }, [path])

  useSourceControlWatchConsumer(
    key,
    // Only a project with AeroFortress data is worth a watcher of its own.
    path && reading?.present
      ? { worktreeId: key, worktreePath: path, connectionId: undefined, runtimeEnvironmentId: null }
      : null,
    refresh
  )

  useEffect(() => {
    void refresh()
    return () => {
      epoch.current += 1
    }
  }, [refresh])

  useEffect(() => {
    if (!path) {
      return
    }
    const root = normalizeRuntimePathForComparison(path)
    let timer: ReturnType<typeof setTimeout> | undefined
    const unsubscribe = window.api.fs.onFsChanged((event) => {
      if (event.connectionId || normalizeRuntimePathForComparison(event.worktreePath) !== root) {
        return
      }
      const touched =
        event.resync ||
        event.events.some(
          (change) =>
            change.kind === 'overflow' ||
            [change.absolutePath, change.oldAbsolutePath].some((value) =>
              /[\\/]\.aerofortress(?:$|[\\/]pipeline)/.test(value ?? '')
            )
        )
      if (touched) {
        clearTimeout(timer)
        timer = setTimeout(() => void refresh(), 100)
      }
    })
    return () => {
      clearTimeout(timer)
      unsubscribe()
    }
  }, [path, refresh])

  return reading
}
