// One read of a project's decisions inbox, shared by the Autonomy tab and the sidebar tab's badge.
// Each watched project subscribes once to usage updates and to autonomy changes, however many
// surfaces show it.
import { useCallback, useEffect, useSyncExternalStore } from 'react'
import type { AeroDecisionInbox } from '../../../../../shared/aero/aero-decisions'

export type AeroDecisionInboxLoad = {
  inbox?: AeroDecisionInbox
  error?: string
  loading: boolean
  reload: () => Promise<void>
}
type InboxLoad = Omit<AeroDecisionInboxLoad, 'reload'>

const loads = new Map<string, InboxLoad>()
/** Bumped by every read start and every set, so an older read never replaces newer state. */
const generations = new Map<string, number>()
const running = new Map<string, Promise<void>>()
const queued = new Map<string, Promise<void>>()
const watchers = new Map<string, { count: number; dispose: () => void }>()
const listeners = new Set<() => void>()
const changeListeners = new Set<() => void>()

function update(path: string, load: InboxLoad): void {
  loads.set(path, load)
  listeners.forEach((listener) => listener())
}

function nextGeneration(path: string): number {
  const generation = (generations.get(path) ?? 0) + 1
  generations.set(path, generation)
  return generation
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Reads the inbox of `path`; a request during a read runs once after it, so no change is missed. */
function loadAeroDecisionInbox(path: string): Promise<void> {
  const current = running.get(path)
  if (current) {
    const next =
      queued.get(path) ??
      current.then(() => {
        queued.delete(path)
        return loadAeroDecisionInbox(path)
      })
    queued.set(path, next)
    return next
  }
  const generation = nextGeneration(path)
  update(path, { ...loads.get(path), loading: true })
  const read = window.api.aeroAutonomy
    .decisions({ path })
    .then(
      (inbox) => {
        if (generations.get(path) === generation) {
          update(path, { inbox, loading: false })
        }
      },
      (reason: unknown) => {
        if (generations.get(path) === generation) {
          update(path, {
            ...loads.get(path),
            error: reason instanceof Error ? reason.message : String(reason),
            loading: false
          })
        }
      }
    )
    .finally(() => running.delete(path))
  running.set(path, read)
  return read
}

/** A decision's result is the fresh inbox; it replaces the shared read and any read in flight. */
export function setAeroDecisionInbox(path: string, inbox: AeroDecisionInbox): void {
  nextGeneration(path)
  update(path, { inbox, loading: false })
}

/** Tells every watched inbox and the Autonomy controls that a decision or control changed. */
export function announceAeroAutonomyChange(): void {
  changeListeners.forEach((listener) => listener())
}

/** Runs `onChange` after every announced autonomy change while mounted. */
export function useAeroAutonomyChanges(onChange: () => void): void {
  useEffect(() => {
    changeListeners.add(onChange)
    return () => {
      changeListeners.delete(onChange)
    }
  }, [onChange])
}

function watch(path: string): () => void {
  const watcher = watchers.get(path)
  if (watcher) {
    watcher.count++
  } else {
    const reload = () => {
      void loadAeroDecisionInbox(path)
    }
    changeListeners.add(reload)
    const stopUsage = window.api.rateLimits.onUpdate(reload)
    watchers.set(path, {
      count: 1,
      dispose: () => {
        changeListeners.delete(reload)
        stopUsage()
      }
    })
  }
  return () => {
    const current = watchers.get(path)
    if (current && --current.count === 0) {
      current.dispose()
      watchers.delete(path)
    }
  }
}

/** The inbox of `path` (a local project): read when first shown, then after usage updates and changes. */
export function useAeroDecisionInbox(path: string | null): AeroDecisionInboxLoad {
  const load = useSyncExternalStore(
    subscribe,
    useCallback(() => (path ? loads.get(path) : undefined), [path])
  )
  useEffect(() => {
    if (!path) {
      return undefined
    }
    if (!loads.has(path)) {
      void loadAeroDecisionInbox(path)
    }
    return watch(path)
  }, [path])
  const reload = useCallback(() => (path ? loadAeroDecisionInbox(path) : Promise.resolve()), [path])
  return { ...(load ?? { loading: path !== null }), reload }
}
