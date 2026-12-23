import {
  AERO_RESET_TOLERANCE_MS,
  aeroAutonomyCeiling,
  type AeroAutonomyControl
} from './aero-autonomy-control'
import { AERO_MERGE_QUEUED_STATES } from './aero-kanban-external-delivery'
import { resolveAeroKanbanLanes } from './aero-kanban-lanes'
import type { AeroKanbanPanelSnapshot } from './aero-kanban-panel'
import type {
  AeroCreditRequest,
  AeroCreditSource,
  AeroDecisionEntry,
  AeroDecisionInbox,
  AeroDecisionReopen,
  AeroPendingDecision
} from './aero-decisions'

const DEFAULT_WORK_BLOCK_MS = 2 * 60 * 60_000

/** The credit request of `now`: one per local day of a quota week, so a denial covers that day. */
export function aeroCreditRequest(resetsAt: number, now: number): AeroCreditRequest {
  const day = new Date(now)
  const pad = (value: number) => String(value).padStart(2, '0')
  return {
    reset: resetsAt,
    day: `${day.getFullYear()}-${pad(day.getMonth() + 1)}-${pad(day.getDate())}`
  }
}

/** Readings of one quota window report its reset up to the tolerance apart. */
export function isSameAeroCreditRequest(
  a: Partial<AeroCreditRequest>,
  b: AeroCreditRequest
): boolean {
  return (
    a.reset !== undefined &&
    a.day === b.day &&
    Math.abs(a.reset - b.reset) <= AERO_RESET_TOLERANCE_MS
  )
}

/** An approved block ends when asked, two hours from now by default, and never after the reset. */
export function aeroCreditApprovalUntil(
  now: number,
  resetsAt: number,
  requested: number | null = null
): number {
  const wanted = requested ?? Math.floor((now + DEFAULT_WORK_BLOCK_MS) / 60_000) * 60_000
  const until = Math.min(wanted, resetsAt)
  if (!Number.isFinite(until) || until <= now) {
    throw new Error('An approved work block must end in the future and before the quota reset')
  }
  return until
}

export function currentAeroCreditRequest(
  credit: AeroCreditSource | null,
  now: number
): AeroCreditRequest | null {
  return credit?.reading.known ? aeroCreditRequest(credit.reading.resetsAt, now) : null
}

/** An approval settles its request only while the block it started is still the running one. */
function isRunningAeroApproval(
  entry: AeroDecisionEntry,
  control: AeroAutonomyControl | null,
  now: number
): boolean {
  const credit = control?.credit
  return (
    entry.choice === 'approve' &&
    entry.block !== undefined &&
    credit?.approvedEntry === entry.block &&
    credit.approvedUntil !== null &&
    credit.approvedUntil > now
  )
}

/**
 * Pending items come from live board and credit state; the log only settles credit requests: a
 * denial for its day, an approval while its block runs.
 */
export function deriveAeroPendingDecisions(input: {
  repo: string
  panel: AeroKanbanPanelSnapshot
  credit: AeroCreditSource | null
  control: AeroAutonomyControl | null
  log: readonly AeroDecisionEntry[]
  now: number
}): AeroPendingDecision[] {
  const { repo, panel, credit, control, log, now } = input
  const pending: AeroPendingDecision[] = []
  for (const board of panel.boards) {
    const review = resolveAeroKanbanLanes(board.columns)?.review
    for (const card of board.cards) {
      const run = card.autopilotRun
      const target = { repo, board: board.stem, boardName: board.name }
      // autonomy.rs `card_entries`: a card that is done waits for nothing
      const open = card.column !== 'done'
      if (open && card.suggested === true) {
        pending.push({
          kind: 'suggestion',
          key: `suggestion:${board.stem}/${card.id}`,
          ...target,
          card
        })
      }
      if (run?.state === 'review' && card.fingerprint && card.outcome && !card.outcome.evaluation) {
        pending.push({
          kind: 'delivery',
          key: `delivery:${board.stem}/${card.id}/${run.id}`,
          ...target,
          card
        })
      } else if (
        run === undefined &&
        open &&
        card.outcome !== undefined &&
        card.outcome.evaluation === undefined &&
        card.outcome.pr !== '' &&
        !AERO_MERGE_QUEUED_STATES.includes(card.outcome.merge?.state ?? '') &&
        card.column === review
      ) {
        pending.push({
          kind: 'external_delivery',
          key: `delivery:${board.stem}/${card.id}/external`,
          ...target,
          card
        })
      }
      // autonomy.rs `card_entries`: a suggestion's questions wait until it is accepted
      for (const question of open && card.suggested !== true ? (card.clarifications ?? []) : []) {
        if (question.answer.trim() === '') {
          pending.push({
            kind: 'question',
            key: `question:${board.stem}/${card.id}#${question.id}`,
            ...target,
            card: { id: card.id, title: card.title },
            question
          })
        }
      }
    }
  }
  const request = currentAeroCreditRequest(credit, now)
  // In `ask` the start decision has no ceiling to check usage against; approving only helps below it.
  const ceiling = control ? aeroAutonomyCeiling(control.budget, now) : null
  if (
    credit?.reading.known &&
    request !== null &&
    credit.window.kind === 'ask' &&
    credit.authorized &&
    ceiling !== null &&
    credit.reading.usedPct < ceiling &&
    !log.some(
      (entry) =>
        entry.kind === 'credit' &&
        entry.reopenedAt === undefined &&
        isSameAeroCreditRequest(entry, request) &&
        (entry.choice === 'deny' || isRunningAeroApproval(entry, control, now))
    )
  ) {
    pending.push({
      kind: 'credit',
      key: `credit:${request.day}`,
      repo,
      ...request,
      defaultUntil: aeroCreditApprovalUntil(now, credit.reading.resetsAt)
    })
  }
  return pending
}

/** Only credit decisions are reversible: deliveries closed or merged a PR, and answers and suggestions are on the card. */
export function aeroDecisionReopen(
  entry: AeroDecisionEntry,
  current: {
    request: AeroCreditRequest | null
    approvedEntry: string | null
    approvedUntil: number | null
    now: number
  }
): AeroDecisionReopen {
  if (entry.reopenedAt !== undefined) {
    return { allowed: false, reason: 'reopened' }
  }
  if (entry.status !== undefined) {
    return { allowed: false, reason: 'not-applied' }
  }
  if (entry.kind === 'delivery') {
    return { allowed: false, reason: entry.choice === 'merge' ? 'merged' : 'delivery-closed' }
  }
  if (entry.kind === 'question') {
    return { allowed: false, reason: 'answered' }
  }
  if (entry.kind === 'suggestion') {
    const reason = entry.choice === 'dismiss' ? 'suggestion-dismissed' : 'suggestion-settled'
    return { allowed: false, reason }
  }
  const blockActive =
    entry.choice === 'approve' &&
    entry.block !== undefined &&
    current.approvedEntry === entry.block &&
    current.approvedUntil !== null &&
    current.approvedUntil > current.now
  if (
    blockActive ||
    (current.request !== null && isSameAeroCreditRequest(entry, current.request))
  ) {
    return { allowed: true, endsBlock: blockActive }
  }
  return { allowed: false, reason: 'request-passed' }
}

/** The inbox of one project: live pending items, then its logged decisions and every credit one. */
export function buildAeroDecisionInbox(input: {
  repo: string
  panel: AeroKanbanPanelSnapshot
  credit: AeroCreditSource | null
  control: AeroAutonomyControl | null
  log: readonly AeroDecisionEntry[]
  now: number
  autonomyError?: string
  logError?: string
}): AeroDecisionInbox {
  const { repo, credit, control, log, now } = input
  const pending = deriveAeroPendingDecisions(input)
  const reportOnly = control?.reportOnly?.[repo] === true
  const current = {
    request: currentAeroCreditRequest(credit, now),
    approvedEntry: control?.credit?.approvedEntry ?? null,
    approvedUntil: control?.credit?.approvedUntil ?? null,
    now
  }
  return {
    repo,
    root: input.panel.root,
    reportOnly,
    pending,
    dismissed: input.panel.boards.flatMap((board) =>
      board.cards.flatMap(({ id, title, dismissed }) =>
        dismissed
          ? [{ board: board.stem, boardName: board.name, card: { id, title }, ...dismissed }]
          : []
      )
    ),
    // Report-only projects wait for the morning report, so their items never raise the badge.
    badge: reportOnly ? 0 : pending.length,
    decided: log
      .filter((entry) => entry.repo === repo || entry.kind === 'credit')
      .toReversed()
      .map((entry) => ({ entry, reopen: aeroDecisionReopen(entry, current) })),
    ...(input.autonomyError === undefined ? {} : { autonomyError: input.autonomyError }),
    ...(input.logError === undefined ? {} : { logError: input.logError })
  }
}
