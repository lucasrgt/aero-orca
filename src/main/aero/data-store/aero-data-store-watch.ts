import { watch, type FSWatcher } from 'node:fs'
import { join } from 'node:path'
import type { FsChangedPayload } from '../../../shared/file-watch/filesystem-change-event'
import { aeroPathKey } from './aero-data-store-file'
import { resolveAeroDataLocation } from './aero-data-location'

const DEBOUNCE_MS = 150
/** A watch whose project is not (yet) open survives this long, so a board that is still mounting keeps it. */
const OPEN_GRACE_MS = 30_000

export type AeroStoreWatchHost = {
  /** Tells the windows watching `root` (the project folder); the payload never holds the store path. */
  send: (root: string, payload: FsChangedPayload) => void
  /** Whether a window still watches `root`. */
  isOpen: (root: string) => boolean
}

type Entry = {
  key: string
  root: string
  dataDir: string
  watcher: FSWatcher
  timer: ReturnType<typeof setTimeout> | undefined
  changed: Set<string>
  createdAt: number
}

const entries = new Map<string, Entry>()
let host: AeroStoreWatchHost | null = null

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

async function flush(entry: Entry): Promise<void> {
  entry.timer = undefined
  // Push-driven sweep: a watch is re-checked only when its store actually changes, never on a timer.
  if (await stale(entry, Date.now())) {
    if (entries.get(entry.key) === entry) {
      dispose(entry.key)
    }
    return
  }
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

async function stale(entry: Entry, now: number): Promise<boolean> {
  let current: string | null = null
  try {
    const location = await resolveAeroDataLocation(entry.root)
    current = location.external ? location.dataDir : null
  } catch {
    current = null
  }
  const closed = !host?.isOpen(entry.root) && now - entry.createdAt > OPEN_GRACE_MS
  return current === null || aeroPathKey(current) !== aeroPathKey(entry.dataDir) || closed
}

/**
 * ponytail: no project-close hook (that would touch five upstream watcher-removal sites), so a closed
 * project's watch lingers until its store changes or a board is read; bounded by the mapped stores.
 * Drops watches whose project closed or whose mapping moved. Runs when a store changes (flush) and when a
 * board asks for a watch (ensure); exported for tests.
 */
export async function sweepAeroStoreWatches(now = Date.now()): Promise<void> {
  for (const [key, entry] of entries) {
    if ((await stale(entry, now)) && entries.get(key) === entry) {
      dispose(key)
    }
  }
}

/**
 * Starts (once) a watch on the external store of a project the user has open, so edits AeroFortress makes
 * outside Orca refresh the board and the decision inbox. A repo's own `.aerofortress` is covered by the
 * project watcher already. Best effort: a store that cannot be watched is simply not live.
 */
export async function ensureAeroStoreWatch(root: string): Promise<void> {
  if (!host) {
    return
  }
  await sweepAeroStoreWatches()
  try {
    const location = await resolveAeroDataLocation(root)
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
      key,
      root,
      dataDir: location.dataDir,
      watcher: watch(location.dataDir, { recursive: true, persistent: false }, (_event, name) => {
        // Orca's own temp files and the derived index are not changes anyone needs to see.
        if (!name || /(^|[\\/])\.|index\.db/.test(name.toString())) {
          return
        }
        entry.changed.add(name.toString())
        entry.timer ??= setTimeout(() => void flush(entry), DEBOUNCE_MS)
      }),
      timer: undefined,
      changed: new Set(),
      createdAt: Date.now()
    }
    entry.watcher.on('error', () => dispose(key))
    entries.set(key, entry)
  } catch {
    // never let a watch failure break reading the board
  }
}
