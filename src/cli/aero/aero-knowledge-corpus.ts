import { lstat } from 'node:fs/promises'
import { join } from 'node:path'
import {
  buildAeroKnowledgeIndex,
  type AeroKnowledgeIndex
} from '../../shared/aero/aero-knowledge-index'
import { parseAeroKnowledgeItem } from '../../shared/aero/aero-knowledge-item'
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

export type AeroKnowledgeCorpus = { index: AeroKnowledgeIndex; issues: AeroIssue[]; readAt: Date }

export type AeroKnowledgeCorpusReader = {
  read: () => Promise<AeroKnowledgeCorpus>
  /** Drops the cache so the next read re-parses; the mtime check alone can miss a same-tick write. */
  invalidate: () => void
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

/** Parses `.aerofortress/items` into an index, re-reading only when a file's size or mtime changed. */
export function createAeroKnowledgeCorpusReader(
  root: AeroDataRoot | AeroDataLocator
): AeroKnowledgeCorpusReader {
  const locate = lazyAeroDataLocation(root)
  let cached: { fingerprint: string; corpus: AeroKnowledgeCorpus } | null = null
  return {
    invalidate: () => {
      cached = null
    },
    read: async () => {
      const location = await locate()
      const guard = location.guard
      const prefix = location.external ? '.aerofortress/' : ''
      const itemsDirectory = join(location.dataDir, 'items')
      return guardAeroStoreIo(location, async () => {
        await currentAeroDataLocation(location)
        const issues: AeroIssue[] = []
        const files =
          (await probeDirectory(guard, location.dataDir)).status === 'ok'
            ? await listFiles(guard, itemsDirectory, '.md', true, issues, prefix)
            : []
        const fingerprint = await itemsFingerprint(guard, files, prefix)
        if (cached?.fingerprint === fingerprint) {
          return cached.corpus
        }
        const readAt = new Date()
        const items = await parseFiles(
          guard,
          files,
          (raw, path) => parseAeroKnowledgeItem(raw, path, readAt),
          issues,
          prefix
        )
        const corpus = { index: buildAeroKnowledgeIndex(items), issues, readAt }
        cached = { fingerprint, corpus }
        return corpus
      })
    }
  }
}
