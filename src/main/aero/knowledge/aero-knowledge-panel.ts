import { isAbsolute } from 'node:path'
import { z } from 'zod'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import { aeroKnowledgeRevision, splitAeroNoteFiles } from '../../../cli/aero/aero-knowledge-corpus'
import { readAeroNyaScars } from '../../../cli/aero/aero-nya-scar-store'
import {
  AERO_DECAYS,
  AERO_ITEM_TYPES,
  AERO_PROVENANCES
} from '../../../shared/aero/aero-knowledge-item'
import {
  browseAeroKnowledge,
  readAeroKnowledgeNote,
  reviewAeroKnowledge
} from '../../../shared/aero/aero-knowledge-browse'
import type {
  AeroKnowledgeDraft,
  AeroKnowledgeList,
  AeroKnowledgeNote,
  AeroKnowledgeReview,
  AeroScarList
} from '../../../shared/aero/aero-knowledge-panel'
import {
  changeAeroKnowledge,
  hasAeroScars,
  readAeroKnowledgeCorpus,
  resolveAeroKnowledgePanelRoot,
  storeArgs,
  type AeroAuthorizePath
} from './aero-knowledge-sessions'

const path = lazyZodSchema(() =>
  z.string().max(4096).refine(isAbsolute, 'Knowledge requires an absolute project path.')
)
const id = lazyZodSchema(() => z.string().min(1).max(200))
const word = lazyZodSchema(() => z.string().max(300))
const revision = lazyZodSchema(() => z.string().length(64))
const MAX_UNREADABLE = 20
const MAX_SPLIT = 20

const ListInput = lazyZodSchema(() =>
  z.strictObject({
    path,
    refresh: z.boolean().optional(),
    filter: z.strictObject({
      q: z.string().max(1000),
      type: word,
      tag: word,
      cell: word,
      state: z.enum(['all', 'stale', 'retired']),
      sort: z.enum(['relevance', 'recent'])
    })
  })
)
const DraftInput = lazyZodSchema(() =>
  z.strictObject({
    cell: z.string().trim().min(1).max(120),
    type: z.enum(AERO_ITEM_TYPES),
    title: z.string().trim().min(1).max(300),
    body: z.string().trim().min(1).max(200_000),
    tags: z.array(z.string().trim().min(1).max(80)).max(30),
    // A note may carry a value Aero does not know; editing its text must not be refused for it.
    provenance: z.string().trim().min(1).max(40),
    evidence: z.string().max(4000),
    decay: z.string().trim().min(1).max(40)
  })
)
function assertKnownForNewNote(draft: AeroKnowledgeDraft): void {
  z.enum(AERO_PROVENANCES).parse(draft.provenance)
  z.enum(AERO_DECAYS).parse(draft.decay)
}

export async function listAeroKnowledge(
  given: unknown,
  authorize: AeroAuthorizePath
): Promise<AeroKnowledgeList> {
  const input = ListInput.parse(given)
  const root = await resolveAeroKnowledgePanelRoot(input.path, authorize)
  const { index, issues } = await readAeroKnowledgeCorpus(root, input.refresh)
  return {
    root,
    ...browseAeroKnowledge(index, input.filter, new Date()),
    unreadable: issues.slice(0, MAX_UNREADABLE)
  }
}

export async function readAeroKnowledge(
  given: unknown,
  authorize: AeroAuthorizePath
): Promise<AeroKnowledgeNote | null> {
  const input = z.strictObject({ path, id }).parse(given)
  const root = await resolveAeroKnowledgePanelRoot(input.path, authorize)
  const corpus = await readAeroKnowledgeCorpus(root)
  const note = readAeroKnowledgeNote(corpus.index, input.id, new Date())
  return (
    note && {
      ...note,
      revision: aeroKnowledgeRevision(corpus, input.id) ?? '',
      splitFiles: splitAeroNoteFiles(corpus, input.id)
    }
  )
}

export async function reviewAeroKnowledgeStore(
  given: unknown,
  authorize: AeroAuthorizePath
): Promise<AeroKnowledgeReview> {
  const input = z.strictObject({ path }).parse(given)
  const root = await resolveAeroKnowledgePanelRoot(input.path, authorize)
  const corpus = await readAeroKnowledgeCorpus(root)
  const split = corpus.index.items.flatMap(({ id, title }) => {
    const files = splitAeroNoteFiles(corpus, id)
    return files.length > 0 ? [{ id, title, files }] : []
  })
  return {
    ...reviewAeroKnowledge(
      corpus.index,
      new Date(),
      (note) => aeroKnowledgeRevision(corpus, note) ?? ''
    ),
    split: split.slice(0, MAX_SPLIT)
  }
}

/** Scars live in the checkout's own `.nya`, whichever store its knowledge comes from. */
export async function listAeroScars(
  given: unknown,
  authorize: AeroAuthorizePath
): Promise<AeroScarList> {
  const input = z.strictObject({ path }).parse(given)
  const root = await authorize(input.path)
  if (!(await hasAeroScars(root))) {
    return { initialized: false, scars: [] }
  }
  const stored = await readAeroNyaScars(root)
  return {
    initialized: true,
    scars: stored
      .map(({ scar }) => ({
        id: scar.id,
        title: scar.title,
        lesson: scar.lesson,
        scope: scar.scope,
        tags: scar.tags,
        createdAt: scar.created_at,
        // Who reported or fixed it can be an email address; the page has no use for it.
        occurrences: scar.occurrences.map(({ occurred_at, source, commit }) => ({
          at: occurred_at,
          source,
          commit
        }))
      }))
      .sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0))
  }
}

export async function createAeroKnowledge(
  given: unknown,
  authorize: AeroAuthorizePath
): Promise<{ id: string }> {
  const input = z.strictObject({ path, draft: DraftInput }).parse(given)
  assertKnownForNewNote(input.draft)
  const root = await resolveAeroKnowledgePanelRoot(input.path, authorize)
  const reply = await changeAeroKnowledge(root, (tools) =>
    tools.call('store', storeArgs(input.draft))
  )
  return z.object({ id }).parse(JSON.parse(reply))
}

export async function updateAeroKnowledge(
  given: unknown,
  authorize: AeroAuthorizePath
): Promise<void> {
  const input = z.strictObject({ path, id, revision, draft: DraftInput }).parse(given)
  const root = await resolveAeroKnowledgePanelRoot(input.path, authorize)
  await changeAeroKnowledge(root, (tools) =>
    tools.owner.update(input.id, storeArgs(input.draft), input.revision)
  )
}

export async function removeAeroKnowledge(
  given: unknown,
  authorize: AeroAuthorizePath
): Promise<void> {
  const input = z.strictObject({ path, id, revision }).parse(given)
  const root = await resolveAeroKnowledgePanelRoot(input.path, authorize)
  await changeAeroKnowledge(root, (tools) => tools.owner.remove(input.id, input.revision))
}

export async function validateAeroKnowledge(
  given: unknown,
  authorize: AeroAuthorizePath
): Promise<void> {
  const input = z.strictObject({ path, id, revision }).parse(given)
  const root = await resolveAeroKnowledgePanelRoot(input.path, authorize)
  await changeAeroKnowledge(root, (tools) => tools.owner.validate(input.id, input.revision))
}

export async function retireAeroKnowledge(
  given: unknown,
  authorize: AeroAuthorizePath
): Promise<void> {
  const input = z.strictObject({ path, keep: id, others: z.array(id).min(1).max(20) }).parse(given)
  if (input.others.includes(input.keep)) {
    throw new Error('A note cannot replace itself')
  }
  const root = await resolveAeroKnowledgePanelRoot(input.path, authorize)
  await changeAeroKnowledge(root, async (tools) => {
    for (const to of input.others) {
      await tools.owner.link(input.keep, to, 'replaces')
    }
  })
}
