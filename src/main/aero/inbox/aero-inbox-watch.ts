import { watch, type FSWatcher } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { aeroInboxDirectory } from './aero-inbox-store'

const DEBOUNCE_MS = 150
const INBOX_FILE = /^[0-9a-f]{32}\.json$/

let watcher: FSWatcher | null = null
let starting = false

/** Tells `onChange` which inbox files changed, whichever process wrote them; a dead watch restarts on the next call. */
export async function ensureAeroInboxWatch(onChange: (files: string[]) => void): Promise<void> {
  if (watcher || starting) {
    return
  }
  starting = true
  const directory = aeroInboxDirectory()
  const changed = new Set<string>()
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    await mkdir(directory, { recursive: true })
    const started = watch(directory, { persistent: false }, (_event, name) => {
      if (!name || !INBOX_FILE.test(name.toString())) {
        return
      }
      changed.add(join(directory, name.toString()))
      timer ??= setTimeout(() => {
        timer = undefined
        const files = [...changed]
        changed.clear()
        onChange(files)
      }, DEBOUNCE_MS)
    })
    started.on('error', () => {
      started.close()
      watcher = null
    })
    watcher = started
  } catch {
    // The list still reads on demand; it is only not live.
  } finally {
    starting = false
  }
}

export function stopAeroInboxWatch(): void {
  watcher?.close()
  watcher = null
}
