import { z } from 'zod'
import type { AeroAutonomyReading } from './aero-autonomy-control'
import type { AeroCreditWindow } from './aero-credit-window'
import type { AeroKanbanPanelCard, AeroKanbanPanelSnapshot } from './aero-kanban-panel'

export const AERO_DECISION_NOTE_MAX = 4000
const DEFAULT_WORK_BLOCK_MS = 2 * 60 * 60_000

export const AeroDecisionKind = z.enum(['delivery', 'question', 'credit'])
export const AeroDecisionEntry = z.strictObject({
  id: z.uuid(),
  kind: AeroDecisionKind,
  repo: z.string().max(AERO_DECISION_NOTE_MAX),
  /** board/card for a delivery, board/card#question for an answer, the credit request otherwise. */
  ref: z.string().min(1).max(AERO_DECISION_NOTE_MAX),
  choice: z.string().min(1).max(AERO_DECISION_NOTE_MAX),
  comment: z.string().max(AERO_DECISION_NOTE_MAX),
  at: z.string(),
  until: z.number().finite().positive().optional(),
  reopenedAt: z.string().optional()
})
export const AeroDecisionLog = z.strictObject({
  version: z.literal(1),
  entries: z.array(AeroDecisionEntry)
})
export type AeroDecisionEntry = z.infer<typeof AeroDecisionEntry>
export type AeroDecisionKind = z.infer<typeof AeroDecisionKind>

export type AeroPendingDecision =
  | {
      kind: 'delivery'
      key: string
      repo: string
      board: string
      boardName: string
      card: AeroKanbanPanelCard
    }
  | {
      kind: 'question'
      key: string
      repo: string
      board: string
      boardName: string
      card: { id: string; title: string }
      question: { id: string; question: string; options: string[] }
    }
  | {
      kind: 'credit'
      key: string
      repo: string
      ref: string
      defaultUntil: number
      resetsAt: number
    }

export type AeroDecisionReopen =
  | { allowed: true; endsBlock: boolean }
  | {
      allowed: false
      reason: 'reopened' | 'merged' | 'delivery-closed' | 'answered' | 'request-passed'
    }

export type AeroDecidedItem = { entry: AeroDecisionEntry; reopen: AeroDecisionReopen }

export type AeroDecisionInbox = {
  repo: string
  reportOnly: boolean
  pending: AeroPendingDecision[]
  decided: AeroDecidedItem[]
  badge: number
  /** Why credit requests could not be read; deliveries and questions are still listed. */
  autonomyError?: string
}

export type AeroDecisionInput =
  | {
      kind: 'delivery'
      board: string
      card: string
      id: string
      fingerprint: string
      action: 'merge' | 'request_changes' | 'discard' | 'resume'
      comment: string
      waiveCi: boolean
    }
  | {
      kind: 'question'
      board: string
      card: string
      question: string
      answer: string
      comment: string
    }
  | {
      kind: 'credit'
      ref: string
      choice: 'approve' | 'deny'
      until: number | null
      comment: string
    }

export type AeroCreditSource = {
  window: AeroCreditWindow
  /** Only credit stands between the project and a run: the grant, budget and stop allow it. */
  authorized: boolean
  reading: AeroAutonomyReading
}

/** One request per local day of a quota week: a denial covers the rest of that day. */
export function aeroCreditRef(resetsAt: number, now: number): string {
  const day = new Date(now)
  const pad = (value: number) => String(value).padStart(2, '0')
  return `credit/${resetsAt}/${day.getFullYear()}-${pad(day.getMonth() + 1)}-${pad(day.getDate())}`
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

export function currentAeroCreditRef(credit: AeroCreditSource | null, now: number): string | null {
  return credit?.reading.known ? aeroCreditRef(credit.reading.resetsAt, now) : null
}

function isOpenDecision(entry: AeroDecisionEntry, repo: string, ref: string): boolean {
  return entry.repo === repo && entry.ref === ref && entry.reopenedAt === undefined
}

/** Pending items come from live board and credit state; the log only settles credit requests. */
export function deriveAeroPendingDecisions(input: {
  repo: string
  panel: AeroKanbanPanelSnapshot
  credit: AeroCreditSource | null
  log: readonly AeroDecisionEntry[]
  now: number
}): AeroPendingDecision[] {
  const { repo, panel, credit, log, now } = input
  const pending: AeroPendingDecision[] = []
  for (const board of panel.boards) {
    for (const card of board.cards) {
      if (
        card.autopilotRun?.state === 'review' &&
        card.fingerprint &&
        card.outcome &&
        !card.outcome.evaluation
      ) {
        pending.push({
          kind: 'delivery',
          key: `delivery:${board.stem}/${card.id}/${card.autopilotRun.id}`,
          repo,
          board: board.stem,
          boardName: board.name,
          card
        })
      }
      for (const question of card.clarifications ?? []) {
        if (question.answer.trim() === '') {
          pending.push({
            kind: 'question',
            key: `question:${board.stem}/${card.id}#${question.id}`,
            repo,
            board: board.stem,
            boardName: board.name,
            card: { id: card.id, title: card.title },
            question: { id: question.id, question: question.question, options: question.options }
          })
        }
      }
    }
  }
  const ref = currentAeroCreditRef(credit, now)
  if (
    credit?.reading.known &&
    ref !== null &&
    credit.window.kind === 'ask' &&
    credit.authorized &&
    !log.some((entry) => entry.kind === 'credit' && isOpenDecision(entry, repo, ref))
  ) {
    pending.push({
      kind: 'credit',
      key: `credit:${ref}`,
      repo,
      ref,
      defaultUntil: aeroCreditApprovalUntil(now, credit.reading.resetsAt),
      resetsAt: credit.reading.resetsAt
    })
  }
  return pending
}

/** Report-only projects wait for the morning report, so their items never raise the badge. */
export function countAeroDecisionBadge(
  pending: readonly AeroPendingDecision[],
  reportOnly: Readonly<Record<string, boolean>>
): number {
  return pending.filter((item) => reportOnly[item.repo] !== true).length
}

/** Only credit decisions are reversible: deliveries closed or merged a PR, and answers are on the card. */
export function aeroDecisionReopen(
  entry: AeroDecisionEntry,
  current: { creditRef: string | null; approvedUntil: number | null; now: number }
): AeroDecisionReopen {
  if (entry.reopenedAt !== undefined) {
    return { allowed: false, reason: 'reopened' }
  }
  if (entry.kind === 'delivery') {
    return { allowed: false, reason: entry.choice === 'merge' ? 'merged' : 'delivery-closed' }
  }
  if (entry.kind === 'question') {
    return { allowed: false, reason: 'answered' }
  }
  const blockActive =
    entry.choice === 'approve' &&
    entry.until !== undefined &&
    current.approvedUntil === entry.until &&
    entry.until > current.now
  if (blockActive || entry.ref === current.creditRef) {
    return { allowed: true, endsBlock: blockActive }
  }
  return { allowed: false, reason: 'request-passed' }
}
