import { randomUUID } from 'node:crypto'
import { isAbsolute } from 'node:path'
import { z } from 'zod'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import { resolveAeroKanbanRoot } from '../../../cli/aero/aero-kanban-root'
import type {
  AeroCuratorCard,
  AeroCuratorChange,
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
import {
  aeroCuratorPool,
  aeroCuratorPrompt,
  isTrivialAeroExchange
} from '../../../shared/aero/aero-curator-prompt'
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
  AERO_CURATOR_MAX_WAITING,
  addAeroCuratorProposals,
  aeroCuratorRootOf,
  readAeroCurator,
  setAeroCuratorEnabled,
  settleAeroCuratorProposal
} from './aero-curator-store'
import {
  changeAeroKnowledge,
  readAeroKnowledgeCorpus,
  resolveAeroKnowledgePanelRoot,
  type AeroAuthorizePath
} from './aero-knowledge-sessions'

const path = lazyZodSchema(() =>
  z.string().max(4096).refine(isAbsolute, 'The curator requires an absolute path.')
)
const running = new Map<string, AbortController>()
const outcomes = new Map<string, NonNullable<AeroCuratorState['last']>>()
/** Upkeep already offered to the model since the app opened, so one it leaves does not repeat. */
const offered = new Map<string, Set<string>>()
const deciding = new Set<string>()
let changed: () => void = () => {}

export function onAeroCuratorChange(listener: () => void): void {
  changed = listener
}

export function stopAeroCuratorRuns(): void {
  for (const control of running.values()) {
    control.abort()
  }
}

/** The project whose switch and grant apply: every worktree of a repo shares its primary's. */
async function projectOf(given: string, authorize: AeroAuthorizePath): Promise<string> {
  return aeroAutonomyRepoKey(await authorize(await resolveAeroKanbanRoot(await authorize(given))))
}

const dataDirectory = (): string => aeroAutonomyRuntime().dataDirectory

async function look(root: string, sessionId: string, project: string, automatic: boolean) {
  const exchange = await readAeroCuratorExchange(sessionId)
  if (!exchange || (automatic && isTrivialAeroExchange(exchange))) {
    return 'trivial'
  }
  const state = aeroCuratorRootOf(await readAeroCurator(dataDirectory()), root)
  if (state.proposals.length >= AERO_CURATOR_MAX_WAITING) {
    return 'full'
  }
  // Refuse before the notes are read; the model run checks once more right before it spends.
  await assertAeroCuratorAllowed(project, automatic)
  const { index } = await readAeroKnowledgeCorpus(root, true)
  const now = new Date()
  const waiting = state.proposals.map((proposal) => proposal.change)
  const seen = offered.get(root) ?? new Set<string>()
  offered.set(root, seen)
  const debt = nextAeroKnowledgeDebt(
    index,
    new Set([...seen, ...state.dismissed, ...waiting.map(aeroCuratorSubject)]),
    now
  )
  const pool = aeroCuratorPool(index, exchange, debt, now)
  const control = new AbortController()
  running.set(root, control)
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
  const changes = parseAeroCuratorAnswer(answer, pool)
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

const busy = new Set<string>()

/** One look at a time per notes folder; a refusal or failure becomes the outcome the page shows. */
async function lookOnce(
  root: string,
  sessionId: string,
  project: string,
  automatic: boolean
): Promise<void> {
  if (busy.has(root)) {
    return
  }
  busy.add(root)
  let outcome: AeroCuratorOutcome
  let detail = ''
  try {
    outcome = await look(root, sessionId, project, automatic)
  } catch (error) {
    outcome = error instanceof AeroCuratorRefusal ? error.outcome : 'failed'
    detail = error instanceof Error ? error.message : String(error)
  } finally {
    busy.delete(root)
    running.delete(root)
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
  return item ? { title: item.title, body: item.body } : null
}

function cardOf(index: AeroKnowledgeIndex, proposal: AeroCuratorProposal): AeroCuratorCard {
  const { change } = proposal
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
    outdated: index.byId.get(change.id)?.updated !== change.expected
  }
}

async function stateOf(root: string, project: string): Promise<AeroCuratorState> {
  const file = await readAeroCurator(dataDirectory())
  const { proposals } = aeroCuratorRootOf(file, root)
  const { index } = await readAeroKnowledgeCorpus(root)
  return {
    enabled: file.enabled[project] === true,
    running: running.has(root),
    last: outcomes.get(root) ?? null,
    cards: proposals.map((proposal) => cardOf(index, proposal))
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
  const root = await resolveAeroKnowledgePanelRoot(input.path, authorize)
  await setAeroCuratorEnabled(dataDirectory(), project, input.enabled)
  if (!input.enabled) {
    running.get(root)?.abort()
  }
  changed()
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

async function applyChange(root: string, change: AeroCuratorChange): Promise<void> {
  const { index } = await readAeroKnowledgeCorpus(root, true)
  await changeAeroKnowledge(root, async (tools) => {
    switch (change.op) {
      case 'create':
      case 'update': {
        const { cell, evidence, ...rest } = change.draft
        const args = { ...rest, slug: cell, ...(evidence ? { evidence } : {}) }
        await (change.op === 'create'
          ? tools.call('store', args)
          : tools.owner.update(change.id, args, change.expected))
        return
      }
      case 'validate':
        if (index.byId.get(change.id)?.updated !== change.expected) {
          throw new Error('This note changed since it was read; review it again')
        }
        await tools.call('validate', { id: change.id })
        return
      case 'link':
        if (!index.byId.has(change.to)) {
          throw new Error('The linked note no longer exists')
        }
        await tools.call('link', { from: change.from, to: change.to, kind: change.kind })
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
      await applyChange(root, proposal.change)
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
