import { watch, type FSWatcher } from 'node:fs'
import { join } from 'node:path'
import type { FsChangedPayload } from '../../../shared/file-watch/filesystem-change-event'
import { aeroPathKey } from '../../../cli/aero/aero-data-store-file'
import { resolveAeroDataLocation } from '../../../cli/aero/aero-data-location'

const DEBOUNCE_MS = 150
const SWEEP_MS = 10_000
/** A watch whose project is not (yet) open survives this long, so a board that is still mounting keeps it. */
const OPEN_GRACE_MS = 30_000

export type AeroStoreWatchHost = {
  /** Tells the windows watching `root` (the project folder); the payload never holds the store path. */
  send: (root: string, payload: FsChangedPayload) => void
  /** Whether a window still watches `root`. */
  isOpen: (root: string) => boolean
}

type Entry = {
  root: string
  dataDir: string
  watcher: FSWatcher
  timer: ReturnType<typeof setTimeout> | undefined
  changed: Set<string>
  createdAt: number
}

const entries = new Map<string, Entry>()
let host: AeroStoreWatchHost | null = null
let sweeper: ReturnType<typeof setInterval> | undefined

export function configureAeroStoreWatch(given: AeroStoreWatchHost | null): void {
  disposeAeroStoreWatches()
  host = given
}

function dispose(key: string): void {
  const entry = entries.get(key)
  if (!entry) {
    return
  }
  clearTimeout(entry.timer)
  entry.watcher.close()
  entries.delete(key)
  if (entries.size === 0 && sweeper) {
    clearInterval(sweeper)
    sweeper = undefined
  }
}

/** How many store watches are alive; exported so tests can assert a sweep without waiting on real time. */
export function aeroStoreWatchCount(): number {
  return entries.size
}

export function disposeAeroStoreWatches(): void {
  for (const key of entries.keys()) {
    dispose(key)
  }
}

function flush(entry: Entry): void {
  entry.timer = undefined
  const names = [...entry.changed]
  entry.changed.clear()
  if (names.length === 0) {
    return
  }
  // The renderer reacts to `.aerofortress/...` paths under the project, whatever the store really is.
  host?.send(entry.root, {
    worktreePath: entry.root,
    events: names.map((name) => ({
      kind: 'update' as const,
      absolutePath: join(entry.root, '.aerofortress', ...name.split(/[\\/]/))
    }))
  })
}

/** Drops watches whose project closed or whose mapping moved; exported for the sweep timer and tests. */
export function sweepAeroStoreWatches(now = Date.now()): void {
  for (const [key, entry] of entries) {
    let current: string | null = null
    try {
      const location = resolveAeroDataLocation(entry.root)
      current = location.external ? location.dataDir : null
    } catch {
      current = null
    }
    const closed = !host?.isOpen(entry.root) && now - entry.createdAt > OPEN_GRACE_MS
    if (current === null || aeroPathKey(current) !== aeroPathKey(entry.dataDir) || closed) {
      dispose(key)
    }
  }
}

/**
 * Starts (once) a watch on the external store of a project the user has open, so edits AeroFortress makes
 * outside Orca refresh the board and the decision inbox. A repo's own `.aerofortress` is covered by the
 * project watcher already. Best effort: a store that cannot be watched is simply not live.
 */
export function ensureAeroStoreWatch(root: string): void {
  if (!host) {
    return
  }
  try {
    const location = resolveAeroDataLocation(root)
    const key = aeroPathKey(location.repo)
    const existing = entries.get(key)
    if (
      existing &&
      (!location.external || aeroPathKey(existing.dataDir) !== aeroPathKey(location.dataDir))
    ) {
      dispose(key)
    }
    if (!location.external || entries.has(key)) {
      return
    }
    const entry: Entry = {
      root,
      dataDir: location.dataDir,
      watcher: watch(location.dataDir, { recursive: true, persistent: false }, (_event, name) => {
        // Orca's own temp files and the derived index are not changes anyone needs to see.
        if (!name || /(^|[\\/])\.|index\.db/.test(name.toString())) {
          return
        }
        entry.changed.add(name.toString())
        entry.timer ??= setTimeout(() => flush(entry), DEBOUNCE_MS)
      }),
      timer: undefined,
      changed: new Set(),
      createdAt: Date.now()
    }
    entry.watcher.on('error', () => dispose(key))
    entries.set(key, entry)
    sweeper ??= setInterval(() => sweepAeroStoreWatches(), SWEEP_MS)
    sweeper.unref()
  } catch {
    // never let a watch failure break reading the board
  }
}
