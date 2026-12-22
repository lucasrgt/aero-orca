import { createHash } from 'node:crypto'
import { lstat } from 'node:fs/promises'
import { join, posix } from 'node:path'
import {
  aeroKnowledgeIndexSteps,
  groupAeroKnowledgeNotes,
  type AeroKnowledgeIndex,
  type AeroKnowledgeNotes
} from '../../shared/aero/aero-knowledge-index'
import {
  parseAeroKnowledgeItem,
  type AeroKnowledgeItem
} from '../../shared/aero/aero-knowledge-item'
import type { AeroIssue } from '../../shared/aero/aero-workspace-snapshot'
import {
  listFiles,
  parseFiles,
  probeDirectory,
  toRepoRelativePath
} from '../../main/aero/aero-workspace-files'
import {
  currentAeroDataLocation,
  guardAeroStoreIo,
  lazyAeroDataLocation,
  type AeroDataLocator,
  type AeroDataRoot
} from '../../main/aero/data-store/aero-data-location'

/** The parsed files; `index` holds the notes by id, without what only searching needs. */
export type AeroStoredNotes = {
  index: AeroKnowledgeNotes
  issues: AeroIssue[]
  readAt: Date
  /** Hash of each item file's text, by repo-relative path. */
  hashes: ReadonlyMap<string, string>
}

export type AeroKnowledgeCorpus = AeroStoredNotes & { index: AeroKnowledgeIndex }

export function hashAeroItemText(raw: string): string {
  return createHash('sha256').update(raw).digest('hex')
}

/**
 * What a note's files hold, whatever their dates say: an editor that keeps `updated` still moves it,
 * and a note without dates keeps one from read to read. Undefined for an unknown id.
 */
export function aeroKnowledgeRevision(corpus: AeroStoredNotes, id: string): string | undefined {
  const paths = corpus.index.pathsById.get(id)
  return (
    paths && hashAeroItemText(paths.map((path) => `${path}:${corpus.hashes.get(path)}`).join('\n'))
  )
}

/** The files of a note that hold different text, the one shown first; none when it has one text. */
export function splitAeroNoteFiles(read: AeroStoredNotes, id: string): string[] {
  const paths = read.index.pathsById.get(id) ?? []
  if (new Set(paths.map((path) => read.hashes.get(path))).size <= 1) {
    return []
  }
  const shown = read.index.byId.get(id)?.path
  return [...paths.filter((path) => path === shown), ...paths.filter((path) => path !== shown)]
}

export type AeroKnowledgeCorpusReader = {
  read: () => Promise<AeroKnowledgeCorpus>
  /** The files as they are now, parsed again and never cached: what a locked change starts from. */
  readNotes: () => Promise<AeroStoredNotes>
  /** Drops the cache so the next read re-parses; the mtime check alone can miss a same-tick write. */
  invalidate: () => void
}

const ITEMS_PREFIX = '.aerofortress/items/'

/** `.aerofortress/items/<folders>/<file>` as the folder segments and file name the writer wants. */
export function locateAeroStoredItem(item: AeroKnowledgeItem): {
  folders: string[]
  fileName: string
} {
  if (!item.path.startsWith(ITEMS_PREFIX)) {
    throw new Error(`${item.path} is outside ${ITEMS_PREFIX}`)
  }
  const folder = posix.dirname(item.path.slice(ITEMS_PREFIX.length))
  return {
    folders: folder === '.' ? [] : folder.split('/'),
    fileName: posix.basename(item.path)
  }
}

async function itemsFingerprint(
  root: string,
  files: readonly string[],
  prefix: string
): Promise<string> {
  const stats = await Promise.all(
    files.map(async (file) => {
      const entry = await lstat(file).catch(() => null)
      return `${toRepoRelativePath(root, file, prefix)}:${entry?.size ?? -1}:${entry?.mtimeMs ?? -1}`
    })
  )
  return stats.join('\n')
}

const MAX_SLICE_MS = 12

/** The app builds this on its main thread: give it back every few milliseconds. */
async function buildIndexInSlices(
  items: readonly AeroKnowledgeItem[]
): Promise<AeroKnowledgeIndex> {
  const steps = aeroKnowledgeIndexSteps(items)
  let sliceEnd = performance.now() + MAX_SLICE_MS
  for (;;) {
    const step = steps.next()
    if (step.done) {
      return step.value
    }
    if (performance.now() >= sliceEnd) {
      await new Promise<void>((resolve) => setImmediate(resolve))
      sliceEnd = performance.now() + MAX_SLICE_MS
    }
  }
}

type ItemFiles = { guard: string; prefix: string; files: string[]; issues: AeroIssue[] }

async function listItemFiles(location: Awaited<ReturnType<AeroDataLocator>>): Promise<ItemFiles> {
  const { guard, dataDir } = await currentAeroDataLocation(location)
  const prefix = location.external ? '.aerofortress/' : ''
  const issues: AeroIssue[] = []
  const files =
    (await probeDirectory(guard, dataDir)).status === 'ok'
      ? await listFiles(guard, join(dataDir, 'items'), '.md', true, issues, prefix)
      : []
  return { guard, prefix, files, issues }
}

async function parseItemFiles({ guard, prefix, files, issues }: ItemFiles) {
  const readAt = new Date()
  const hashes = new Map<string, string>()
  const items = await parseFiles(
    guard,
    files,
    (raw, path) => {
      hashes.set(path, hashAeroItemText(raw))
      return parseAeroKnowledgeItem(raw, path, readAt)
    },
    issues,
    prefix
  )
  return { items, issues, readAt, hashes }
}

/** Parses `.aerofortress/items` into an index, re-reading only when a file's size or mtime changed. */
export function createAeroKnowledgeCorpusReader(
  root: AeroDataRoot | AeroDataLocator
): AeroKnowledgeCorpusReader {
  const locate = lazyAeroDataLocation(root)
  // The promise is what is kept, so readers arriving during a build share it.
  let cached: { fingerprint: string; corpus: Promise<AeroKnowledgeCorpus> } | null = null
  const build = async (found: ItemFiles): Promise<AeroKnowledgeCorpus> => {
    const { items, ...rest } = await parseItemFiles(found)
    return { ...rest, index: await buildIndexInSlices(items) }
  }
  return {
    invalidate: () => {
      cached = null
    },
    read: async () => {
      const location = await locate()
      return guardAeroStoreIo(location, async () => {
        const found = await listItemFiles(location)
        const fingerprint = await itemsFingerprint(found.guard, found.files, found.prefix)
        if (cached?.fingerprint === fingerprint) {
          return cached.corpus
        }
        const building = { fingerprint, corpus: build(found) }
        cached = building
        building.corpus.catch(() => {
          if (cached === building) {
            cached = null
          }
        })
        return building.corpus
      })
    },
    readNotes: async () => {
      const location = await locate()
      return guardAeroStoreIo(location, async () => {
        const { items, ...rest } = await parseItemFiles(await listItemFiles(location))
        return { ...rest, index: groupAeroKnowledgeNotes(items) }
      })
    }
  }
}
