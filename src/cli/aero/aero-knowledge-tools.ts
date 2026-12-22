import { randomUUID } from 'node:crypto'
import { basename } from 'node:path'
import {
  aeroItemStoragePath,
  createAeroItemRecord,
  linkAeroItemRecord,
  updateAeroItemRecord,
  validateAeroItemRecord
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
import { readGuardedFile } from '../../main/aero/aero-workspace-files'
import {
  AeroWriteConflictError,
  removeAeroItemFiles,
  removeOtherAeroItemFiles,
  writeAeroItemFile
} from './aero-item-file-writer'
import {
  aeroKnowledgeRevision,
  createAeroKnowledgeCorpusReader,
  hashAeroItemText,
  locateAeroStoredItem,
  type AeroKnowledgeCorpus
} from './aero-knowledge-corpus'
import {
  countArg,
  requiredString,
  storeInput,
  stringArg,
  stringList,
  type ToolArgs
} from './aero-knowledge-tool-arguments'
import { withAeroKnowledgeLock, type AeroKnowledgeLockOptions } from './aero-knowledge-lock'

const DEFAULT_QUERY_LIMIT = 8
const MAX_QUERY_LIMIT = 40
const DEFAULT_PACK_BUDGET_TOKENS = 2000
const MAX_PACK_BUDGET_TOKENS = 20_000

export type AeroKnowledgeTools = {
  call: (name: string, args: ToolArgs) => Promise<string>
  /**
   * What the app does and an agent may not: read the parsed store, and change a note only while its
   * files still hold what the owner was shown (`revision`, from `aeroKnowledgeRevision`).
   */
  owner: {
    corpus: () => Promise<AeroKnowledgeCorpus>
    /** Creates the note under a known id; one that already exists was created by an earlier try. */
    create: (id: string, args: ToolArgs) => Promise<void>
    update: (id: string, args: ToolArgs, revision: string) => Promise<void>
    validate: (id: string, revision: string) => Promise<void>
    /** Both notes must still exist. */
    link: (from: string, to: string, kind: string) => Promise<void>
    remove: (id: string, revision: string) => Promise<void>
  }
}

function missingItem(id: string): Error {
  return new Error(`item não encontrado: ${id}`)
}

function changedNote(): Error {
  return new Error('This note changed since it was read; review it again')
}

function assertRevision(corpus: AeroKnowledgeCorpus, id: string, revision?: string): void {
  if (revision !== undefined && aeroKnowledgeRevision(corpus, id) !== revision) {
    throw changedNote()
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
  const freshCorpus = async () => {
    corpus.invalidate()
    return corpus.read()
  }
  /** An editor takes no lock: its save between the parse and the write must not be replaced. */
  const stillAsRead = async (read: AeroKnowledgeCorpus, id: string): Promise<boolean> => {
    const location = await currentAeroDataLocation(await locate())
    for (const path of read.index.pathsById.get(id) ?? []) {
      const file = await readGuardedFile(location.guard, aeroDataFile(location, path))
      if (file.status !== 'read' || hashAeroItemText(file.text) !== read.hashes.get(path)) {
        return false
      }
    }
    return true
  }
  const rewrite = async (
    read: AeroKnowledgeCorpus,
    item: AeroKnowledgeItem,
    record: AeroItemRecord
  ): Promise<void> => {
    const { folders, fileName } = locateAeroStoredItem(item)
    await writeAeroItemFile(
      await locate(),
      folders,
      fileName,
      renderAeroKnowledgeItem(record),
      'replace',
      () => stillAsRead(read, item.id)
    )
    corpus.invalidate()
  }

  const store = async (
    args: ToolArgs,
    expected: { revision?: string; newId?: string } = {}
  ): Promise<string> => {
    const input = storeInput(args)
    const id = stringArg(args, 'id')
    const read = await freshCorpus()
    const { index } = read
    const now = new Date()
    const existing = id === undefined ? undefined : index.byId.get(id)
    if (id !== undefined && !existing) {
      throw missingItem(id)
    }
    if (existing) {
      assertRevision(read, existing.id, expected.revision)
    }
    if (expected.newId !== undefined && index.byId.has(expected.newId)) {
      return JSON.stringify({ ok: true, id: expected.newId })
    }
    const record = existing
      ? updateAeroItemRecord(toAeroItemRecord(existing), input, now)
      : createAeroItemRecord(input, expected.newId ?? randomUUID(), now)
    const { folders, fileName } = aeroItemStoragePath(record)
    const root = await locate()
    const location = await currentAeroDataLocation(root)
    const written = await writeAeroItemFile(
      root,
      folders,
      fileName,
      renderAeroKnowledgeItem(record),
      existing ? 'replace' : 'create',
      existing && (() => stillAsRead(read, existing.id))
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

  const link = async (args: ToolArgs, bothExist = false): Promise<string> => {
    const from = requiredString(args, 'from')
    const to = requiredString(args, 'to')
    const kind = requiredString(args, 'kind')
    const read = await freshCorpus()
    const item = read.index.byId.get(from)
    if (!item) {
      throw missingItem(from)
    }
    if (bothExist && !read.index.byId.has(to)) {
      throw missingItem(to)
    }
    const linked = linkAeroItemRecord(toAeroItemRecord(item), kind, to, new Date())
    if (linked.links.length !== item.links.length) {
      await rewrite(read, item, linked)
    }
    return JSON.stringify({ ok: true })
  }

  const validate = async (args: ToolArgs, revision?: string): Promise<string> => {
    const id = requiredString(args, 'id')
    const read = await freshCorpus()
    const item = read.index.byId.get(id)
    if (!item) {
      throw missingItem(id)
    }
    assertRevision(read, id, revision)
    await rewrite(read, item, validateAeroItemRecord(toAeroItemRecord(item), new Date()))
    return JSON.stringify({ ok: true })
  }

  const remove = async (id: string, revision: string): Promise<void> => {
    const read = await freshCorpus()
    const { index } = read
    const item = index.byId.get(id)
    if (!item) {
      throw missingItem(id)
    }
    assertRevision(read, id, revision)
    if (!(await stillAsRead(read, id))) {
      throw changedNote()
    }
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
  const ownerChange = async (task: () => Promise<unknown>): Promise<void> => {
    try {
      await guarded(() => exclusive(task))
    } catch (error) {
      throw error instanceof AeroWriteConflictError ? changedNote() : error
    }
  }
  return {
    owner: {
      corpus: corpus.read,
      create: (id, args) => ownerChange(() => store(args, { newId: id })),
      update: (id, args, revision) => ownerChange(() => store({ ...args, id }, { revision })),
      validate: (id, revision) => ownerChange(() => validate({ id }, revision)),
      link: (from, to, kind) => ownerChange(() => link({ from, to, kind }, true)),
      remove: (id, revision) => ownerChange(() => remove(id, revision))
    },
    call: (name, args) => {
      const handler = Object.hasOwn(handlers, name) ? handlers[name] : undefined
      return handler
        ? guarded(() => handler(args))
        : Promise.reject(new Error(`unknown tool: ${name}`))
    }
  }
}
