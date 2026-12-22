import { randomUUID } from 'node:crypto'
import { watch } from 'node:fs'
import { lstat, mkdir, readdir, realpath, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { withFileTransactionLock } from '../../filesystem/file-transaction-lock'
import { writePluginFileAtomically } from '../../plugins/installation/plugin-atomic-file-write'
import { AERO_MAX_FILE_BYTES, readGuardedFile } from '../aero-workspace-files'
import {
  AERO_AUTHORITY_FILES,
  aeroAuthorityText,
  honourAeroStopOnDisk,
  loadedAeroAuthority,
  readAeroAuthorityDisk,
  writeAeroAuthorityFile,
  type AeroAuthorityFile
} from './aero-authority-memory'
import { announceAeroAutonomyControlChange } from './aero-autonomy-control-signal'

type Guard = {
  root: string
  /** Receipts of other runs, which a later merge trusts; nothing writes them while a run is active. */
  receipts: Map<string, string | null>
  tampered: Set<string>
}
let guard: Guard | undefined

const pathOf = (root: string, name: AeroAuthorityFile) => join(root, `${name}.json`)

export class AeroAuthorityTamperedError extends Error {
  constructor(files: Iterable<string>) {
    super(
      `The run changed files that decide its own permissions (${[...files].join(', ')}). They were put back and nothing from this run can be merged automatically.`
    )
  }
}

/** Writes an authority file; the caller holds that file's transaction lock. */
export async function writeGuardedAeroAuthorityFile(
  root: string,
  name: AeroAuthorityFile,
  text: string
): Promise<void> {
  // This write replaces whatever is there, so an outside change is noted before it disappears.
  const { replaced } = await writeAeroAuthorityFile(root, name, text)
  if (replaced && guard?.root === root) {
    guard.tampered.add(`${name}.json`)
  }
}

/**
 * Writes `<name>.json` atomically. Past half the guarded-read cap, the oldest items of `list` (part
 * of what `serialize` writes) first move to `<archive>-<time>-<uuid>.json`, never away: all but the
 * newest `keep`, then more until the file is under a quarter of the cap, so it is not archived again
 * on the next write.
 */
export async function writeAeroArchivedJson(
  directory: { root: string; assertRoot: () => Promise<void> },
  name: AeroAuthorityFile,
  archive: string,
  list: unknown[],
  keep: number,
  serialize: () => string
): Promise<void> {
  let text = serialize()
  if (Buffer.byteLength(text) > AERO_MAX_FILE_BYTES / 2) {
    const archived = list.splice(0, Math.max(0, list.length - keep))
    text = serialize()
    let excess = Buffer.byteLength(text) - AERO_MAX_FILE_BYTES / 4
    while (excess > 0 && list.length > 0) {
      let count = 0
      for (let freed = 0; count < list.length && freed < excess; count++) {
        freed += Buffer.byteLength(JSON.stringify(list[count]))
      }
      archived.push(...list.splice(0, Math.max(1, count)))
      text = serialize()
      excess = Buffer.byteLength(text) - AERO_MAX_FILE_BYTES / 4
    }
    if (archived.length > 0) {
      await directory.assertRoot()
      await writePluginFileAtomically(
        join(directory.root, `${archive}-${Date.now()}-${randomUUID()}.json`),
        JSON.stringify(archived, null, 2),
        { mode: 0o600 }
      )
    }
  }
  await directory.assertRoot()
  await writeGuardedAeroAuthorityFile(directory.root, name, text)
}

async function restore(path: string, text: string | null): Promise<void> {
  await (text === null
    ? rm(path, { recursive: true, force: true })
    : writePluginFileAtomically(path, text, { mode: 0o600 }))
}

/** Puts this process's own copy back wherever the disk differs, and names those files. */
async function restoreAeroAuthorityFiles(root: string): Promise<AeroAuthorityFile[]> {
  const changed: AeroAuthorityFile[] = []
  const trusted = await loadedAeroAuthority(root)
  for (const name of AERO_AUTHORITY_FILES) {
    // Under the lock, so a write of this process is never seen half done.
    await withFileTransactionLock(join(root, name), async () => {
      const found = await readAeroAuthorityDisk(root, name)
      if (found !== trusted.get(name)) {
        if (name === 'control' && honourAeroStopOnDisk(root, found)) {
          announceAeroAutonomyControlChange()
        }
        changed.push(name)
        await restore(pathOf(root, name), trusted.get(name) ?? null)
      }
    })
  }
  return changed
}

async function readReceipts(parent: string): Promise<Map<string, string | null>> {
  const directory = join(parent, 'aero-autopilot')
  const receipts = new Map<string, string | null>()
  const names = await readdir(directory).catch((error: unknown) => {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return []
    }
    throw error
  })
  for (const name of names.filter((entry) => z.uuid().safeParse(entry).success)) {
    for (const file of ['run.json', 'evaluation.json']) {
      const path = join(directory, name, file)
      const text = aeroAuthorityText(await readGuardedFile(parent, path))
      if (text !== undefined) {
        receipts.set(path, text)
      }
    }
  }
  return receipts
}

async function inspect(active: Guard, parent: string): Promise<void> {
  const entry = await lstat(active.root).catch(() => null)
  if (!entry?.isDirectory()) {
    active.tampered.add('aero-autonomy')
    await rm(active.root, { recursive: true, force: true })
    await mkdir(active.root, { recursive: true, mode: 0o700 })
  }
  for (const name of await restoreAeroAuthorityFiles(active.root)) {
    active.tampered.add(`${name}.json`)
  }
  for (const [path, trusted] of active.receipts) {
    if (aeroAuthorityText(await readGuardedFile(parent, path)) !== trusted) {
      active.tampered.add('the receipt of another run')
      await restore(path, trusted)
    }
  }
}

/**
 * Takes the authority files over for one run. Anything that changes them without going through this
 * process's stores is put back and fails the run, at every phase and as soon as the disk reports it.
 */
export async function guardAeroAuthority(dataDirectory: string) {
  if (guard) {
    throw new Error('Another Autopilot run already guards the Aero permissions')
  }
  const parent = await realpath(dataDirectory)
  const root = join(parent, 'aero-autonomy')
  await mkdir(root, { recursive: true, mode: 0o700 })
  if ((await realpath(root)) !== root) {
    throw new Error('Aero autonomy refused a changed private data directory')
  }
  const active: Guard = { root, receipts: new Map(), tampered: new Set() }
  guard = active
  const watchers: ReturnType<typeof watch>[] = []
  let queue: Promise<unknown> = Promise.resolve()
  const assertIntact = (): Promise<void> => {
    const result = queue.then(async () => {
      if (guard !== active) {
        // A late event must not undo what this process wrote after the run.
        return
      }
      await inspect(active, parent)
      if (active.tampered.size > 0) {
        throw new AeroAuthorityTamperedError(active.tampered)
      }
    })
    queue = result.catch(() => {})
    return result
  }
  try {
    const known = await loadedAeroAuthority(root)
    const unreadable = AERO_AUTHORITY_FILES.find((name) => !known.has(name))
    if (unreadable) {
      throw new Error(`The Aero permission file ${unreadable}.json cannot be read`)
    }
    // An edit made between runs is no act of this run; it is only undone.
    await restoreAeroAuthorityFiles(root)
    active.receipts = await readReceipts(parent)
  } catch (error) {
    guard = undefined
    throw error
  }
  return {
    assertIntact,
    /** Aborts the run as soon as the disk reports tampering, or when it cannot be watched. */
    watch: (abort: AbortController): void => {
      const fail = (error: unknown) => abort.abort(error)
      try {
        const watcher = watch(root, (_event, name) => {
          if (!name || AERO_AUTHORITY_FILES.some((file) => `${file}.json` === name.toString())) {
            void assertIntact().catch(fail)
          }
        })
        watcher.on('error', fail)
        watchers.push(watcher)
      } catch (error) {
        fail(error)
      }
    },
    /** One last look. Resolves with what was wrong, if anything. */
    release: async (): Promise<Error | null> => {
      for (const watcher of watchers) {
        watcher.close()
      }
      try {
        await assertIntact()
        return null
      } catch (error) {
        return error instanceof Error ? error : new Error(String(error))
      } finally {
        guard = undefined
      }
    }
  }
}
export type AeroAuthorityGuard = Awaited<ReturnType<typeof guardAeroAuthority>>
