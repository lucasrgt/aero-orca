import { randomUUID } from 'node:crypto'
import { basename, posix } from 'node:path'
import {
  aeroItemStoragePath,
  createAeroItemRecord,
  linkAeroItemRecord,
  updateAeroItemRecord,
  validateAeroItemRecord,
  type AeroStoreInput
} from '../../shared/aero/aero-knowledge-edits'
import { exploreAeroKnowledge } from '../../shared/aero/aero-knowledge-explore'
import { describeAeroKnowledgeHealth } from '../../shared/aero/aero-knowledge-health'
import type { AeroKnowledgeItem } from '../../shared/aero/aero-knowledge-item'
import { packAeroKnowledge } from '../../shared/aero/aero-knowledge-pack'
import { queryAeroKnowledge } from '../../shared/aero/aero-knowledge-query'
import { compactAeroQueryHit, readAeroKnowledgeItem } from '../../shared/aero/aero-knowledge-views'
import {
  renderAeroKnowledgeItem,
  toAeroItemRecord,
  type AeroItemRecord
} from '../../shared/aero/aero-item-serializer'
import {
  aeroDataFile,
  guardAeroStoreIo,
  redactAeroStoreText,
  currentAeroDataLocation,
  lazyAeroDataLocation,
  type AeroDataLocator,
  type AeroDataRoot
} from '../../main/aero/data-store/aero-data-location'
import {
  removeAeroItemFiles,
  removeOtherAeroItemFiles,
  writeAeroItemFile
} from './aero-item-file-writer'
import { createAeroKnowledgeCorpusReader, type AeroKnowledgeCorpus } from './aero-knowledge-corpus'
import { withAeroKnowledgeLock, type AeroKnowledgeLockOptions } from './aero-knowledge-lock'

type ToolArgs = Record<string, unknown>

const DEFAULT_QUERY_LIMIT = 8
const MAX_QUERY_LIMIT = 40
const DEFAULT_PACK_BUDGET_TOKENS = 2000
const MAX_PACK_BUDGET_TOKENS = 20_000
const ITEMS_PREFIX = '.aerofortress/items/'

export type AeroKnowledgeTools = {
  call: (name: string, args: ToolArgs) => Promise<string>
  /** What the app does and an agent may not: read the parsed store, edit against a known version, delete. */
  owner: {
    corpus: () => Promise<AeroKnowledgeCorpus>
    update: (id: string, args: ToolArgs, expectedUpdated: string) => Promise<void>
    remove: (id: string, expectedUpdated: string) => Promise<void>
  }
}

function stringArg(args: ToolArgs, key: string): string | undefined {
  const value = args[key]
  return typeof value === 'string' ? value : undefined
}

function requiredString(args: ToolArgs, key: string): string {
  const value = stringArg(args, key)
  if (value === undefined) {
    throw new Error(`${key} is required`)
  }
  return value
}

/** serde's `as_u64`: only a non-negative whole number counts, anything else falls back. */
function countArg(args: ToolArgs, key: string, fallback: number): number {
  const value = args[key]
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : fallback
}

function stringList(value: unknown): string[] | undefined {
  return Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === 'string')
    : undefined
}

function storeInput(args: ToolArgs): AeroStoreInput {
  return {
    slug: requiredString(args, 'slug'),
    type: requiredString(args, 'type'),
    title: requiredString(args, 'title'),
    body: requiredString(args, 'body'),
    tags: stringList(args.tags) ?? [],
    provenance: requiredString(args, 'provenance'),
    evidence: stringArg(args, 'evidence'),
    decay: stringArg(args, 'decay')
  }
}

/** `.aerofortress/items/<folders>/<file>` as the folder segments and file name the writer wants. */
function locateStoredItem(item: AeroKnowledgeItem): { folders: string[]; fileName: string } {
  if (!item.path.startsWith(ITEMS_PREFIX)) {
    throw new Error(`${item.path} is outside ${ITEMS_PREFIX}`)
  }
  const folder = posix.dirname(item.path.slice(ITEMS_PREFIX.length))
  return {
    folders: folder === '.' ? [] : folder.split('/'),
    fileName: posix.basename(item.path)
  }
}

function missingItem(id: string): Error {
  return new Error(`item não encontrado: ${id}`)
}

function assertUnchanged(item: AeroKnowledgeItem | undefined, expectedUpdated?: string): void {
  if (item && expectedUpdated !== undefined && item.updated !== expectedUpdated) {
    throw new Error('This note changed since it was read; review it again')
  }
}

export function createAeroKnowledgeTools(
  given: AeroDataRoot | AeroDataLocator,
  lockOptions: AeroKnowledgeLockOptions = {}
): AeroKnowledgeTools {
  // One location for this server's life: pinned on first use, shared by the reader, the lock and the writes.
  const locate = lazyAeroDataLocation(given)
  const corpus = createAeroKnowledgeCorpusReader(locate)
  let writes: Promise<unknown> = Promise.resolve()
  // One write at a time in this process, and one process at a time on the repo (the lock file).
  const exclusive = <T>(task: () => Promise<T>): Promise<T> => {
    const locked = async () => withAeroKnowledgeLock(await locate(), task, lockOptions)
    const run = writes.then(locked, locked)
    writes = run.catch(() => {})
    return run
  }
  /** Inside the lock another process may have written since the cache was filled: parse again. */
  const freshIndex = async () => {
    corpus.invalidate()
    return (await corpus.read()).index
  }
  const rewrite = async (item: AeroKnowledgeItem, record: AeroItemRecord): Promise<void> => {
    const { folders, fileName } = locateStoredItem(item)
    await writeAeroItemFile(
      await locate(),
      folders,
      fileName,
      renderAeroKnowledgeItem(record),
      'replace'
    )
    corpus.invalidate()
  }

  const store = async (args: ToolArgs, expectedUpdated?: string): Promise<string> => {
    const input = storeInput(args)
    const id = stringArg(args, 'id')
    const index = await freshIndex()
    const now = new Date()
    const existing = id === undefined ? undefined : index.byId.get(id)
    if (id !== undefined && !existing) {
      throw missingItem(id)
    }
    assertUnchanged(existing, expectedUpdated)
    const record = existing
      ? updateAeroItemRecord(toAeroItemRecord(existing), input, now)
      : createAeroItemRecord(input, randomUUID(), now)
    const { folders, fileName } = aeroItemStoragePath(record)
    const root = await locate()
    const location = await currentAeroDataLocation(root)
    const written = await writeAeroItemFile(
      root,
      folders,
      fileName,
      renderAeroKnowledgeItem(record),
      existing ? 'replace' : 'create'
    )
    // Every other file carrying the id goes: the old location, and any duplicate a crash left.
    const warnings = existing
      ? await removeOtherAeroItemFiles(
          root,
          (index.pathsById.get(existing.id) ?? [existing.path]).map((path) =>
            aeroDataFile(location, path)
          ),
          written
        )
      : []
    corpus.invalidate()
    return JSON.stringify({
      ok: true,
      id: record.id,
      workspace: basename(root.repo),
      ...(warnings.length > 0
        ? { warnings: warnings.map((warning) => redactAeroStoreText(location, warning)) }
        : {})
    })
  }

  const link = async (args: ToolArgs): Promise<string> => {
    const from = requiredString(args, 'from')
    const to = requiredString(args, 'to')
    const kind = requiredString(args, 'kind')
    const item = (await freshIndex()).byId.get(from)
    if (!item) {
      throw missingItem(from)
    }
    const linked = linkAeroItemRecord(toAeroItemRecord(item), kind, to, new Date())
    if (linked.links.length !== item.links.length) {
      await rewrite(item, linked)
    }
    return JSON.stringify({ ok: true })
  }

  const validate = async (args: ToolArgs): Promise<string> => {
    const id = requiredString(args, 'id')
    const item = (await freshIndex()).byId.get(id)
    if (!item) {
      throw missingItem(id)
    }
    await rewrite(item, validateAeroItemRecord(toAeroItemRecord(item), new Date()))
    return JSON.stringify({ ok: true })
  }

  const remove = async (id: string, expectedUpdated: string): Promise<void> => {
    const index = await freshIndex()
    const item = index.byId.get(id)
    if (!item) {
      throw missingItem(id)
    }
    assertUnchanged(item, expectedUpdated)
    const root = await locate()
    const location = await currentAeroDataLocation(root)
    // Every copy goes, or a duplicate left by a crash would bring the note back.
    await removeAeroItemFiles(
      root,
      (index.pathsById.get(id) ?? [item.path]).map((path) => aeroDataFile(location, path))
    )
    corpus.invalidate()
  }

  const query = async (args: ToolArgs): Promise<string> => {
    const { index } = await corpus.read()
    const now = new Date()
    const hits = queryAeroKnowledge(
      index,
      {
        q: stringArg(args, 'q'),
        slug: stringArg(args, 'slug'),
        tag: stringArg(args, 'tag'),
        limit: Math.min(countArg(args, 'limit', DEFAULT_QUERY_LIMIT), MAX_QUERY_LIMIT)
      },
      now
    )
    return JSON.stringify(
      hits.map((hit) => compactAeroQueryHit(hit, now)),
      null,
      2
    )
  }

  const explore = async (args: ToolArgs): Promise<string> => {
    const { index } = await corpus.read()
    const q = stringArg(args, 'q')?.trim()
    const now = new Date()
    return q
      ? exploreAeroKnowledge(index, q, countArg(args, 'budget_tokens', 0), now)
      : describeAeroKnowledgeHealth(index, now)
  }

  const read = async (args: ToolArgs): Promise<string> => {
    const id = requiredString(args, 'id')
    const item = readAeroKnowledgeItem((await corpus.read()).index, id, new Date())
    if (!item) {
      throw new Error(`item not found: ${id}`)
    }
    return JSON.stringify(item, null, 2)
  }

  const pack = async (args: ToolArgs): Promise<string> => {
    const { index } = await corpus.read()
    const budget = Math.min(
      countArg(args, 'budget_tokens', DEFAULT_PACK_BUDGET_TOKENS),
      MAX_PACK_BUDGET_TOKENS
    )
    const packed = packAeroKnowledge(index, stringList(args.slugs), budget, new Date())
    return packed.length > 0 ? packed : '(network empty for this filter)'
  }

  const handlers: Record<string, (args: ToolArgs) => Promise<string>> = {
    store: (args) => exclusive(() => store(args)),
    link: (args) => exclusive(() => link(args)),
    validate: (args) => exclusive(() => validate(args)),
    query,
    explore,
    read,
    pack
  }
  const guarded = <T>(task: () => Promise<T>): Promise<T> =>
    locate().then((location) => guardAeroStoreIo(location, task))
  return {
    owner: {
      corpus: corpus.read,
      update: async (id, args, expectedUpdated) => {
        await guarded(() => exclusive(() => store({ ...args, id }, expectedUpdated)))
      },
      remove: (id, expectedUpdated) => guarded(() => exclusive(() => remove(id, expectedUpdated)))
    },
    call: (name, args) => {
      const handler = Object.hasOwn(handlers, name) ? handlers[name] : undefined
      return handler
        ? guarded(() => handler(args))
        : Promise.reject(new Error(`unknown tool: ${name}`))
    }
  }
}
