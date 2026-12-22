import { randomUUID } from 'node:crypto'
import { watch } from 'node:fs'
import { lstat, mkdir, readdir, realpath, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { withFileTransactionLock } from '../../filesystem/file-transaction-lock'
import { writePluginFileAtomically } from '../../plugins/installation/plugin-atomic-file-write'
import { AERO_MAX_FILE_BYTES, readGuardedFile, type AeroGuardedRead } from '../aero-workspace-files'

/** The private files that decide what an unattended run may do: grants, Stop, starts, merges, answers. */
const AUTHORITY_FILES = ['control', 'decisions', 'dispatch', 'window-opener'] as const
export type AeroAuthorityFile = (typeof AUTHORITY_FILES)[number]

type Guard = {
  root: string
  /** What this process last wrote or found before the run; null is a file that did not exist. */
  trusted: Map<AeroAuthorityFile, string | null>
  /** Receipts of other runs, which a later merge trusts; nothing writes them while a run is active. */
  receipts: Map<string, string | null>
  tampered: Set<string>
}
let guard: Guard | undefined

const pathOf = (root: string, name: AeroAuthorityFile) => join(root, `${name}.json`)
const textOf = (reading: AeroGuardedRead): string | null | undefined =>
  reading.status === 'read' ? reading.text : reading.status === 'missing' ? null : undefined

export class AeroAuthorityTamperedError extends Error {
  constructor(files: Iterable<string>) {
    super(
      `The run changed files that decide its own permissions (${[...files].join(', ')}). They were put back and nothing from this run can be merged automatically.`
    )
  }
}

/** Reads an authority file. While a run is active the answer is this process's own copy, never the disk. */
export async function readAeroAuthorityFile(
  root: string,
  name: AeroAuthorityFile
): Promise<AeroGuardedRead> {
  const trusted = guard?.root === root ? guard.trusted.get(name) : undefined
  if (trusted !== undefined) {
    return trusted === null ? { status: 'missing' } : { status: 'read', text: trusted }
  }
  return readGuardedFile(root, pathOf(root, name))
}

/** Writes an authority file; the caller holds that file's transaction lock. */
export async function writeAeroAuthorityFile(
  root: string,
  name: AeroAuthorityFile,
  text: string
): Promise<void> {
  const active = guard?.root === root ? guard : undefined
  if (active?.trusted.has(name)) {
    // This write replaces whatever is there, so an outside change is noted before it disappears.
    const found = textOf(await readGuardedFile(root, pathOf(root, name)))
    if (found !== active.trusted.get(name)) {
      active.tampered.add(`${name}.json`)
    }
  }
  await writePluginFileAtomically(pathOf(root, name), text, { mode: 0o600 })
  active?.trusted.set(name, text)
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
  await writeAeroAuthorityFile(directory.root, name, text)
}

async function restore(path: string, text: string | null): Promise<void> {
  await (text === null
    ? rm(path, { recursive: true, force: true })
    : writePluginFileAtomically(path, text, { mode: 0o600 }))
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
      const text = textOf(await readGuardedFile(parent, path))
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
  for (const name of AUTHORITY_FILES) {
    // Under the lock, so a write of this process is never seen half done.
    await withFileTransactionLock(join(active.root, name), async () => {
      const trusted = active.trusted.get(name) ?? null
      if (textOf(await readGuardedFile(active.root, pathOf(active.root, name))) !== trusted) {
        active.tampered.add(`${name}.json`)
        await restore(pathOf(active.root, name), trusted)
      }
    })
  }
  for (const [path, trusted] of active.receipts) {
    if (textOf(await readGuardedFile(parent, path)) !== trusted) {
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
  const active: Guard = { root, trusted: new Map(), receipts: new Map(), tampered: new Set() }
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
    for (const name of AUTHORITY_FILES) {
      await withFileTransactionLock(join(root, name), async () => {
        const text = textOf(await readGuardedFile(root, pathOf(root, name)))
        if (text === undefined) {
          throw new Error(`The Aero permission file ${name}.json cannot be read`)
        }
        active.trusted.set(name, text)
      })
    }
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
          if (!name || AUTHORITY_FILES.some((file) => `${file}.json` === name.toString())) {
            void assertIntact().catch(fail)
          }
        })
        watcher.on('error', fail)
        watchers.push(watcher)
      } catch (error) {
        fail(error)
      }
    },
    /** One last look, then the disk is trusted again. Resolves with what was wrong, if anything. */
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
