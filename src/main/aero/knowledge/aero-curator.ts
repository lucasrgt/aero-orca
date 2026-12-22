import { randomUUID } from 'node:crypto'
import { isAbsolute } from 'node:path'
import { z } from 'zod'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import { resolveAeroKanbanRoot } from '../../../cli/aero/aero-kanban-root'
import type {
  AeroCuratorCard,
  AeroCuratorNoteView,
  AeroCuratorOutcome,
  AeroCuratorProposal,
  AeroCuratorState
} from '../../../shared/aero/aero-curator'
import {
  aeroCuratorSubject,
  parseAeroCuratorAnswer
} from '../../../shared/aero/aero-curator-answer'
import { nextAeroKnowledgeDebt } from '../../../shared/aero/aero-curator-debt'
import { aeroCuratorPool } from '../../../shared/aero/aero-curator-pool'
import {
  aeroCuratorPrompt,
  isTrivialAeroExchange,
  prepareAeroCuratorExchange
} from '../../../shared/aero/aero-curator-prompt'
import {
  aeroKnowledgeRevision,
  type AeroKnowledgeCorpus
} from '../../../cli/aero/aero-knowledge-corpus'
import type { AeroKnowledgeIndex } from '../../../shared/aero/aero-knowledge-index'
import { aeroAutonomyRuntime } from '../autonomy/aero-autonomy-runtime'
import { aeroAutonomyRepoKey } from '../autonomy/aero-autonomy-store'
import { latestAeroCuratorChat, readAeroCuratorExchange } from './aero-curator-chats'
import {
  AeroCuratorRefusal,
  assertAeroCuratorAllowed,
  runAeroCuratorModel
} from './aero-curator-model'
import {
  addAeroCuratorProposals,
  aeroCuratorRootOf,
  isAeroCuratorFull,
  readAeroCurator,
  setAeroCuratorEnabled,
  settleAeroCuratorProposal
} from './aero-curator-store'
import {
  changeAeroKnowledge,
  readAeroKnowledgeCorpus,
  resolveAeroKnowledgePanelRoot,
  storeArgs,
  type AeroAuthorizePath
} from './aero-knowledge-sessions'

const path = lazyZodSchema(() =>
  z.string().max(4096).refine(isAbsolute, 'The curator requires an absolute path.')
)
type Look = { project: string; automatic: boolean; control: AbortController; spending: boolean }
/** By notes folder: one look at a time in each. */
const looks = new Map<string, Look>()
const outcomes = new Map<string, NonNullable<AeroCuratorState['last']>>()
/** Upkeep already offered to the model since the app opened, so one it leaves does not repeat. */
const offered = new Map<string, Set<string>>()
const deciding = new Set<string>()
let changed: () => void = () => {}

export function onAeroCuratorChange(listener: () => void): void {
  changed = listener
}

function abortLooks(
  outcome: 'stopped' | 'off',
  reason: string,
  matches: (look: Look) => boolean
): void {
  for (const look of looks.values()) {
    if (matches(look)) {
      look.control.abort(new AeroCuratorRefusal(outcome, reason))
    }
  }
}

export function stopAeroCuratorRuns(): void {
  abortLooks('stopped', 'Aero autonomy was stopped', () => true)
}

/** The project whose switch and grant apply: every worktree of a repo shares its primary's. */
async function projectOf(given: string, authorize: AeroAuthorizePath): Promise<string> {
  return aeroAutonomyRepoKey(await authorize(await resolveAeroKanbanRoot(await authorize(given))))
}

const dataDirectory = (): string => aeroAutonomyRuntime().dataDirectory

async function lookAt(root: string, sessionId: string, look: Look) {
  const { project, automatic, control } = look
  const said = await readAeroCuratorExchange(sessionId)
  if (!said || (automatic && isTrivialAeroExchange(said))) {
    return 'trivial'
  }
  const exchange = prepareAeroCuratorExchange(said)
  const file = await readAeroCurator(dataDirectory())
  if (isAeroCuratorFull(file, root)) {
    return 'full'
  }
  const state = aeroCuratorRootOf(file, root)
  // Refuse before the notes are read; the model run checks once more right before it spends.
  await assertAeroCuratorAllowed(project, automatic)
  const corpus = await readAeroKnowledgeCorpus(root, true)
  const { index } = corpus
  const now = new Date()
  const waiting = state.proposals.map((proposal) => proposal.change)
  const seen = offered.get(root) ?? new Set<string>()
  offered.set(root, seen)
  const debt = nextAeroKnowledgeDebt(
    index,
    new Set([...seen, ...state.dismissed, ...waiting.map(aeroCuratorSubject)]),
    now
  )
  const pool = await aeroCuratorPool(index, exchange, debt)
  control.signal.throwIfAborted()
  look.spending = true
  changed()
  const answer = await runAeroCuratorModel({
    project,
    automatic,
    prompt: aeroCuratorPrompt({ exchange, pool, debt, waiting, now }),
    signal: control.signal
  })
  if (debt) {
    seen.add(debt.key)
  }
  const changes = parseAeroCuratorAnswer(
    answer,
    pool,
    (id) => aeroKnowledgeRevision(corpus, id) ?? ''
  )
  if (!changes) {
    throw new Error('The curator answered in a form that cannot be read')
  }
  const added = await addAeroCuratorProposals(
    dataDirectory(),
    root,
    changes.map((change) => ({ id: randomUUID(), at: now.toISOString(), change }))
  )
  return added > 0 ? 'proposed' : 'nothing'
}

/** One look at a time per notes folder; a refusal or failure becomes the outcome the page shows. */
async function lookOnce(
  root: string,
  sessionId: string,
  project: string,
  automatic: boolean
): Promise<void> {
  if (looks.has(root)) {
    return
  }
  const look = { project, automatic, control: new AbortController(), spending: false }
  looks.set(root, look)
  let outcome: AeroCuratorOutcome
  let detail = ''
  try {
    outcome = await lookAt(root, sessionId, look)
  } catch (error) {
    outcome = error instanceof AeroCuratorRefusal ? error.outcome : 'failed'
    detail = error instanceof Error ? error.message : String(error)
  } finally {
    looks.delete(root)
  }
  outcomes.set(root, { at: new Date().toISOString(), outcome, detail })
  changed()
}

/** A finished turn in a watched project; everything else costs one small file read. */
export async function curateAeroChatTurn(
  given: string,
  sessionId: string,
  authorize: AeroAuthorizePath
): Promise<void> {
  const { enabled } = await readAeroCurator(dataDirectory())
  if (Object.keys(enabled).length === 0) {
    return
  }
  const project = await projectOf(given, authorize)
  if (enabled[project]) {
    const root = await resolveAeroKnowledgePanelRoot(given, authorize)
    await lookOnce(root, sessionId, project, true)
  }
}

function viewOf(index: AeroKnowledgeIndex, id: string): AeroCuratorNoteView | null {
  const item = index.byId.get(id)
  return item
    ? {
        title: item.title,
        body: item.body,
        type: item.type,
        provenance: item.provenance,
        tags: item.tags,
        evidence: item.evidence ?? ''
      }
    : null
}

function cardOf(corpus: AeroKnowledgeCorpus, proposal: AeroCuratorProposal): AeroCuratorCard {
  const { change } = proposal
  const { index } = corpus
  if (change.op === 'create') {
    return { ...proposal, note: null, other: null, outdated: false }
  }
  if (change.op === 'link') {
    const note = viewOf(index, change.from)
    const other = viewOf(index, change.to)
    return { ...proposal, note, other, outdated: !note || !other }
  }
  return {
    ...proposal,
    note: viewOf(index, change.id),
    other: null,
    outdated: aeroKnowledgeRevision(corpus, change.id) !== change.revision
  }
}

async function stateOf(root: string, project: string): Promise<AeroCuratorState> {
  const file = await readAeroCurator(dataDirectory())
  const { proposals } = aeroCuratorRootOf(file, root)
  const corpus = await readAeroKnowledgeCorpus(root)
  return {
    enabled: file.enabled[project] === true,
    running: looks.get(root)?.spending === true,
    last: outcomes.get(root) ?? null,
    cards: proposals.map((proposal) => cardOf(corpus, proposal))
  }
}

export async function readAeroCuratorState(
  given: unknown,
  authorize: AeroAuthorizePath
): Promise<AeroCuratorState> {
  const input = z.strictObject({ path }).parse(given)
  const project = await projectOf(input.path, authorize)
  return stateOf(await resolveAeroKnowledgePanelRoot(input.path, authorize), project)
}

export async function switchAeroCurator(
  given: unknown,
  authorize: AeroAuthorizePath
): Promise<AeroCuratorState> {
  const input = z.strictObject({ path, enabled: z.boolean() }).parse(given)
  const project = await projectOf(input.path, authorize)
  await setAeroCuratorEnabled(dataDirectory(), project, input.enabled)
  if (!input.enabled) {
    abortLooks(
      'off',
      'The curator was turned off',
      (look) => look.automatic && look.project === project
    )
  }
  changed()
  const root = await resolveAeroKnowledgePanelRoot(input.path, authorize)
  return stateOf(root, project)
}

export async function runAeroCuratorNow(
  given: unknown,
  authorize: AeroAuthorizePath
): Promise<AeroCuratorState> {
  const input = z.strictObject({ path }).parse(given)
  const project = await projectOf(input.path, authorize)
  const root = await resolveAeroKnowledgePanelRoot(input.path, authorize)
  const chat = latestAeroCuratorChat(input.path)
  if (!chat) {
    throw new Error('No chat finished a turn in this workspace since the app opened')
  }
  await lookOnce(root, chat, project, false)
  return stateOf(root, project)
}

/** Every check runs under the store's lock, and accepting again what already went through adds nothing. */
function applyProposal(root: string, { id, change }: AeroCuratorProposal): Promise<void> {
  return changeAeroKnowledge(root, async ({ owner }) => {
    switch (change.op) {
      case 'create':
        return owner.create(id, storeArgs(change.draft))
      case 'update':
        return owner.update(change.id, storeArgs(change.draft), change.revision)
      case 'validate':
        return owner.validate(change.id, change.revision)
      case 'link':
        return owner.link(change.from, change.to, change.kind)
    }
  })
}

/** The only way a proposal reaches the notes. A refused change stays waiting. */
export async function decideAeroCuratorProposal(
  given: unknown,
  authorize: AeroAuthorizePath
): Promise<AeroCuratorState> {
  const input = z.strictObject({ path, id: z.uuid(), accept: z.boolean() }).parse(given)
  const project = await projectOf(input.path, authorize)
  const root = await resolveAeroKnowledgePanelRoot(input.path, authorize)
  if (deciding.has(input.id)) {
    throw new Error('This proposal is already being decided')
  }
  deciding.add(input.id)
  try {
    const { proposals } = aeroCuratorRootOf(await readAeroCurator(dataDirectory()), root)
    const proposal = proposals.find((candidate) => candidate.id === input.id)
    if (!proposal) {
      throw new Error('This proposal was already decided')
    }
    if (input.accept) {
      await applyProposal(root, proposal)
    }
    await settleAeroCuratorProposal(
      dataDirectory(),
      root,
      input.id,
      input.accept ? undefined : proposal.change
    )
  } finally {
    deciding.delete(input.id)
  }
  changed()
  return stateOf(root, project)
}
