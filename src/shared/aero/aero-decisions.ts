import { z } from 'zod'
import type { AeroAutonomyReading } from './aero-autonomy-control'
import { AeroAutopilotEvaluationInput } from './aero-autopilot-run'
import type { AeroCreditWindow } from './aero-credit-window'
import type { AeroKanbanPanelCard, AeroKanbanPanelQuestion } from './aero-kanban-panel'

export const AERO_DECISION_NOTE_MAX = 4000
/** Credit is one account-wide window, so its decisions belong to no single project. */
export const AERO_GLOBAL_DECISION_REPO = ''
const note = z.string().max(AERO_DECISION_NOTE_MAX)
const comment = z.string().trim().max(AERO_DECISION_NOTE_MAX)
const name = z.string().min(1).max(512)
const localDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
const reset = z.number().finite().positive()

export const AeroDecisionEntry = z.strictObject({
  id: z.uuid(),
  kind: z.enum(['delivery', 'question', 'credit', 'suggestion']),
  /** The project key, or AERO_GLOBAL_DECISION_REPO for a credit decision. */
  repo: note,
  /** board/card/run (or board/card/external) for a delivery, board/card#question for an answer, board/card for a suggestion, credit/<day> otherwise. */
  ref: z.string().min(1).max(AERO_DECISION_NOTE_MAX),
  /** What the owner decided on, so the log reads without the board. */
  label: note.optional(),
  choice: z.string().min(1).max(AERO_DECISION_NOTE_MAX),
  comment: note,
  at: z.string(),
  /** Absent once the effect was applied: `pending` while (or if interrupted while) applying it. */
  status: z.enum(['pending', 'failed']).optional(),
  error: note.optional(),
  until: z.number().finite().positive().optional(),
  /** The credit request: its quota reset and local day. */
  reset: reset.optional(),
  day: localDay.optional(),
  /** The autonomy history entry of the work block this approval started. */
  block: z.uuid().optional(),
  reopenedAt: z.string().optional()
})
export const AeroDecisionLog = z.strictObject({
  version: z.literal(1),
  entries: z.array(AeroDecisionEntry)
})
export type AeroDecisionEntry = z.infer<typeof AeroDecisionEntry>

/** One credit request per local day of a quota week. */
export type AeroCreditRequest = { reset: number; day: string }

/** What the renderer may ask for; everything else is read again on the main side. */
export const AeroDecisionInput = z.discriminatedUnion('kind', [
  AeroAutopilotEvaluationInput.omit({ path: true }).extend({ kind: z.literal('delivery') }),
  z.strictObject({
    kind: z.literal('question'),
    board: name,
    card: name,
    question: name,
    answer: z.string().trim().min(1).max(AERO_DECISION_NOTE_MAX),
    comment
  }),
  z.strictObject({
    kind: z.literal('external_delivery'),
    board: name,
    card: name,
    /** The PR the owner saw; a card delivered again since is refused. */
    pr: z.string().min(1).max(2048),
    action: z.enum(['request_changes', 'discard', 'merge']),
    comment,
    /** Merge only: accept a PR whose checks are not green (a comment is required). */
    waiveCi: z.boolean().optional()
  }),
  z.strictObject({
    kind: z.literal('suggestion'),
    board: name,
    card: name,
    /** `restore` takes a dismissal back; the card is only a suggestion again. */
    action: z.enum(['accept', 'dismiss', 'restore']),
    /** The text the owner read; a card that says something else by now is not accepted. */
    fingerprint: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .optional(),
    /** The source the owner saw; a restore of another one is refused. */
    source: z.string().max(4096).optional(),
    comment
  }),
  z.strictObject({
    kind: z.literal('credit'),
    reset,
    day: localDay,
    choice: z.enum(['approve', 'deny']),
    /** null: the default block, computed when the decision is applied. */
    until: z.number().finite().positive().nullable(),
    comment
  })
])
export type AeroDecisionInput = z.input<typeof AeroDecisionInput>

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
      /** A PR AeroFortress delivered: there is no Orca run, so Merge takes the commit from AeroFortress's own records. */
      kind: 'external_delivery'
      key: string
      repo: string
      board: string
      boardName: string
      card: AeroKanbanPanelCard
    }
  | {
      kind: 'suggestion'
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
      question: AeroKanbanPanelQuestion
    }
  | ({
      kind: 'credit'
      key: string
      repo: string
      defaultUntil: number
    } & AeroCreditRequest)

export type AeroDecisionReopen =
  | { allowed: true; endsBlock: boolean }
  | {
      allowed: false
      reason:
        | 'reopened'
        | 'not-applied'
        | 'merged'
        | 'delivery-closed'
        | 'answered'
        | 'suggestion-settled'
        | 'suggestion-dismissed'
        | 'request-passed'
    }

export type AeroDecidedItem = { entry: AeroDecisionEntry; reopen: AeroDecisionReopen }

/** A suggestion the owner said no to, whose card is still on its board. */
export type AeroDismissedSuggestion = {
  board: string
  boardName: string
  card: { id: string; title: string }
  reason: string
  source: string
  at: string
}

export type AeroDecisionInbox = {
  repo: string
  /** The Kanban root the inbox was read from. */
  root: string
  reportOnly: boolean
  pending: AeroPendingDecision[]
  decided: AeroDecidedItem[]
  dismissed: AeroDismissedSuggestion[]
  badge: number
  /** Why credit requests could not be read; deliveries and questions are still listed. */
  autonomyError?: string
  /** Why earlier decisions could not be read; deciding stays refused until the file is repaired. */
  logError?: string
}

export type AeroCreditSource = {
  window: AeroCreditWindow
  /** Only credit stands between the project and a run: the grant, budget and stop allow it. */
  authorized: boolean
  reading: AeroAutonomyReading
}
