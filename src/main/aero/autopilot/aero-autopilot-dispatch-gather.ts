import { createAeroKanbanStore, type AeroKanbanStore } from '../../../cli/aero/aero-kanban-store'
import { slugifyAeroKanban } from '../../../shared/aero/aero-kanban-identifiers'
import { readString, readTables } from '../../../shared/aero/aero-kanban-tables'
import { isAeroTomlTable, type AeroTomlTable } from '../../../shared/aero/aero-toml-document-writer'
import { AeroAutonomyLevel, aeroAutonomyCeiling } from '../../../shared/aero/aero-autonomy-control'
import type { AeroAutonomySnapshot } from '../../../shared/aero/aero-autonomy-panel'
import {
  parseAeroAutopilotPolicy,
  type AeroAutopilotPolicy
} from '../../../shared/aero/aero-autopilot-policy'
import {
  AERO_DISPATCH_DEFAULT_LIMITS,
  decideAeroDispatch,
  type AeroDispatchCard,
  type AeroDispatchDecision,
  type AeroDispatchLimits,
  type AeroDispatchReason,
  type AeroDispatchSkip
} from '../../../shared/aero/aero-autopilot-dispatch'
import { readAeroAutopilotPolicyFile } from '../data-store/aero-data-location'
import {
  aeroAutonomyRepoKey,
  aeroPolicyChange,
  type AeroPolicyChange
} from '../autonomy/aero-policy-pins'
import { visibleAeroText } from '../../../shared/aero/aero-facts'
import { aeroAttachmentsDigest, hashAeroAutopilotAttachments } from './aero-autopilot-attachments'
import { isAeroCardHeld } from './aero-autopilot-card-hold'
import {
  aeroAutopilotCardFacts,
  aeroAutopilotCardFingerprint,
  assertAeroAutopilotRunnable
} from './aero-autopilot-approval'
import {
  aeroDispatchStartBlock,
  readAeroDispatchLedger,
  type AeroDispatchLedger
} from './aero-autopilot-dispatch-store'
import { assertAeroSpendAllowed } from '../autonomy/aero-spend-ledger'
import { aeroAutopilotSpendTarget } from './aero-autopilot-judge-spend'
import { aeroAutopilotDependenciesDone } from './aero-autopilot-run-context'
import { isAnyAeroAutopilotRunActive } from './aero-autopilot-run-control'
import { countAeroAutopilotRuns } from './aero-autopilot-run-history'
import { isAeroAutopilotSlotHeld } from './aero-autopilot-run-store'

export type AeroDispatchView = {
  root: string
  decision: AeroDispatchDecision
  limits: AeroDispatchLimits
  enabled: boolean
  granted: boolean
  /** The owner allowed anything at all here, also only suggestions. */
  authorized: boolean
  stopped: boolean
  board: string
  /** Both the owner's grant and the repository policy allow merging. */
  merges: boolean
  policy?: AeroAutopilotPolicy
  policyChange?: AeroPolicyChange
  /** The first column of the policy board, with why each card may not start. */
  cards: AeroDispatchCard[]
  /** A card could run once the other gates open. */
  waiting: boolean
}

/** The dispatcher's own start or run: its gates are asked again, without counting itself. */
export type AeroDispatchOwnRun = {
  card: AeroDispatchCard
  limits: AeroDispatchLimits
  /** Its slot and receipt already exist. */
  started: boolean
}

const DELIVERED = ['review', 'merged', 'discarded']
const ACTIVE = ['starting', 'running', 'verifying', 'publishing', 'stopping']

async function readPolicy(root: string): Promise<{
  text: string
  policy?: AeroAutopilotPolicy
  problem?: AeroDispatchReason
  change?: AeroPolicyChange
}> {
  const file = await readAeroAutopilotPolicyFile(root)
  const change =
    file.status === 'skipped'
      ? undefined
      : aeroPolicyChange(root, file.status === 'read' ? file.text : null)
  if (change) {
    return { text: change.after, problem: { code: 'policy-changed' }, change }
  }
  if (file.status === 'missing') {
    return { text: '', problem: { code: 'policy-missing' } }
  }
  if (file.status !== 'read') {
    return { text: '', problem: { code: 'policy-invalid', detail: file.reason } }
  }
  const reading = parseAeroAutopilotPolicy(file.text)
  if (!reading.valid) {
    return {
      text: file.text,
      problem: { code: 'policy-invalid', detail: reading.errors.join('; ') }
    }
  }
  const { policy, level } = reading
  const problem: AeroDispatchReason | undefined = !['pr', 'merge', 'deploy'].includes(level)
    ? { code: 'policy-level', detail: level }
    : policy.sources.includes('kanban')
      ? undefined
      : { code: 'policy-source' }
  return { text: file.text, policy, ...(problem ? { problem } : {}) }
}

async function standingOf(
  store: AeroKanbanStore,
  card: AeroTomlTable,
  key: { source: string; board: string; card: string; fingerprint: string },
  policyText: string,
  ledger: AeroDispatchLedger,
  now: number
): Promise<Pick<AeroDispatchCard, 'skip' | 'attachments' | 'facts'>> {
  const skip = aheadOfOwner(card, key, policyText, ledger, now)
  if (skip) {
    return { skip }
  }
  const hashes = await hashAeroAutopilotAttachments(key.source, card)
  const attachments = aeroAttachmentsDigest(hashes)
  if (isAeroCardHeld(key.source, { ...key, attachments })) {
    const contents = hashes.map((value, index) => ({
      key: `attachments.${index + 1}.sha256`,
      value
    }))
    return { skip: 'held', attachments, facts: [...aeroAutopilotCardFacts(card), ...contents] }
  }
  return (await aeroAutopilotDependenciesDone(store, card))
    ? { attachments }
    : { skip: 'blocked', attachments }
}

/** What keeps a card back before the owner is asked about it. */
function aheadOfOwner(
  card: AeroTomlTable,
  key: { source: string; board: string; card: string; fingerprint: string },
  policyText: string,
  ledger: AeroDispatchLedger,
  now: number
): AeroDispatchSkip | undefined {
  if (card.suggested === true) {
    return 'suggested'
  }
  if (isAeroTomlTable(card.autopilot_run)) {
    const state = readString(card.autopilot_run, 'state')
    if (DELIVERED.includes(state)) {
      return 'delivered'
    }
    // A run that ended without a delivery is the owner's to repeat, unless the card was judged again.
    if (
      ACTIVE.includes(state) ||
      readString(card.autopilot_run, 'fingerprint') === key.fingerprint
    ) {
      return 'ran'
    }
  }
  const block = aeroDispatchStartBlock(ledger, key, now)
  if (block) {
    return block
  }
  try {
    assertAeroAutopilotRunnable(card, policyText)
  } catch {
    return 'triage'
  }
  return undefined
}

async function readCards(
  root: string,
  board: string,
  policyText: string,
  ledger: AeroDispatchLedger,
  now: number
): Promise<AeroDispatchCard[] | null> {
  const store = createAeroKanbanStore(root)
  const document = await store.read(board)
  const first = document && readTables(document.tree, 'column')[0]
  if (!first) {
    return null
  }
  const cards: AeroDispatchCard[] = []
  for (const card of readTables(document.tree, 'card')) {
    if (readString(card, 'column') !== readString(first, 'id')) {
      continue
    }
    const id = readString(card, 'id'),
      fingerprint = aeroAutopilotCardFingerprint(card)
    const standing = await standingOf(
      store,
      card,
      { source: root, board, card: id, fingerprint },
      policyText,
      ledger,
      now
    )
    cards.push({
      id,
      title: visibleAeroText(readString(card, 'title')),
      priority: readString(card, 'priority'),
      fingerprint,
      ...standing
    })
  }
  return cards
}

/** Reads everything one decision needs and decides; starts nothing and spends nothing. */
export async function readAeroDispatchView(
  dataDirectory: string,
  root: string,
  snapshot: AeroAutonomySnapshot,
  now: number,
  own?: AeroDispatchOwnRun
): Promise<AeroDispatchView> {
  const limits = snapshot.control.dispatch?.[aeroAutonomyRepoKey(root)]
  const { text, policy, problem, change } = await readPolicy(root)
  const levels = AeroAutonomyLevel.options,
    mergeRank = levels.indexOf('merge'),
    policyLevel = AeroAutonomyLevel.safeParse(policy?.level)
  const merges =
    problem === undefined &&
    levels.indexOf(snapshot.grant) >= mergeRank &&
    policyLevel.success &&
    levels.indexOf(policyLevel.data) >= mergeRank
  const board = policy ? slugifyAeroKanban(policy.board) : ''
  const midnight = new Date(now)
  midnight.setHours(0, 0, 0, 0)
  const enabled = limits !== undefined
  const runnable = enabled && problem === undefined
  const ledger = runnable ? await readAeroDispatchLedger(dataDirectory) : null
  const cards = own ? [own.card] : ledger ? await readCards(root, board, text, ledger, now) : []
  const runsToday = runnable
    ? await countAeroAutopilotRuns(dataDirectory, root, midnight.getTime()).catch(() => null)
    : 0
  const granted = levels.indexOf(snapshot.grant) >= levels.indexOf('pr')
  let decision = decideAeroDispatch({
    enabled,
    limits: own?.limits ?? limits ?? AERO_DISPATCH_DEFAULT_LIMITS,
    stopped: snapshot.control.stop.engaged,
    granted,
    ...(problem ? { policyProblem: problem } : {}),
    checksConfigured: Boolean(policy?.checks.build.trim() || policy?.checks.test.trim()),
    budgetSet: aeroAutonomyCeiling(snapshot.control.budget, now) !== null,
    window: snapshot.decision.window,
    reading: snapshot.reading,
    sessionPct: snapshot.sessionPct ?? null,
    admission: snapshot.decision,
    runActive: !own && isAnyAeroAutopilotRunActive(),
    // An unreadable slot or history is a refusal, never a free slot or an empty day.
    slotHeld: !own?.started && (await isAeroAutopilotSlotHeld(dataDirectory).catch(() => true)),
    merging:
      ledger?.merges.some((merge) => merge.source === root && merge.state === 'waiting') ?? false,
    runsToday: runsToday === null ? null : Math.max(0, runsToday - (own?.started ? 1 : 0)),
    dailyRuns: policy?.daily_runs ?? 0,
    weeklyReservePct: policy?.weekly_reserve_pct ?? 100,
    cards,
    now
  })
  // A run already started holds its own reservation. Asked here, a spent budget costs no card its try.
  if (decision.card && !own?.started) {
    try {
      await assertAeroSpendAllowed(
        dataDirectory,
        aeroAutopilotSpendTarget(root, board, decision.card.id)
      )
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error)
      decision = { reason: { code: 'refused', detail } }
    }
  }
  return {
    root,
    decision,
    limits: limits ?? AERO_DISPATCH_DEFAULT_LIMITS,
    enabled,
    granted,
    authorized: snapshot.grant !== 'off',
    stopped: snapshot.control.stop.engaged,
    board,
    merges,
    cards: cards ?? [],
    ...(change ? { policyChange: change } : {}),
    waiting: cards?.some((card) => !card.skip) ?? false,
    ...(policy ? { policy } : {})
  }
}
