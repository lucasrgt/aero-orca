import type { AeroFact } from './aero-facts'
import type { AeroCardEffort, AeroRunEffort } from './aero-autopilot-effort'
import type { AeroAutopilotRunInput, AeroAutopilotRunState } from './aero-autopilot-run'
import type { AeroCardIssueArgs, AeroCreatedIssue, AeroIssueDraft } from './intake/aero-card-issue'

export const AERO_KANBAN_ATTACHMENT_MAX_BYTES = 16 * 1024 * 1024

export type AeroKanbanPanelQuestion = {
  id: string
  question: string
  answer: string
  options: string[]
  /** The triage's translation, in the language `lang` names; the English above is what is stored. */
  tr?: { lang: string; question: string; options: string[] }
}

export type AeroKanbanAttachmentPreview =
  | { kind: 'image'; mime: string; bytes: Uint8Array }
  | { kind: 'text'; text: string; truncated: boolean }
  | { kind: 'missing' | 'unsupported' }

/** Whether answering a card's questions triaged it again, or why it did not. */
export type AeroKanbanRetriage =
  | 'triaged'
  | 'open-questions'
  | 'stopped'
  | 'not-granted'
  | 'no-judge'

export type AeroKanbanPanelCard = {
  id: string
  title: string
  desc: string
  column: string
  priority: string
  fingerprint?: string
  autopilotRun?: AeroAutopilotRunState
  /** AeroFortress's suggested card: it waits for Accept or Dismiss before any triage or run. */
  suggested?: boolean
  /** `facts`: everything an agent would read of the card once it is accepted. */
  suggestion?: { reason: string; source: string; facts: AeroFact[] }
  /** The owner said no to this suggestion and may restore it. */
  dismissed?: { reason: string; source: string; at: string }
  /** Autopilot's effort for this card; absent is Auto. */
  effort?: AeroRunEffort
  outcome?: {
    summary: string
    pr: string
    status?: string
    branch?: string
    fullyProven: boolean
    verifiedSha: string
    evaluation?: { action: string; comment?: string }
    merge?: { state: string; commit: string }
  }
  readiness?: {
    verdict: string
    score: number
    checks: boolean[]
    missingQuestions: string[]
    risk: string
    estimateMin: number
    stale: boolean
    /** The cards a split cut out of this one. */
    splitInto?: string[]
    /** The triage found this card too big for one run and left it whole. */
    splitSuggested?: boolean
  }
  spec?: {
    story: string
    refinedAt: string
    edited: boolean
    /** The technical decisions the triage made itself; a run follows them. */
    assumptions: string[]
    /** AeroFortress's translation of the assumptions, in the language `lang` names. */
    assumptionsTr?: { lang: string; items: string[] }
    acceptance: { given: string; when: string; then: string }[]
  }
  attachments?: { name: string; path: string; kind: string; note: string }[]
  /** The card this one was cut out of. */
  splitFrom?: string
  blockedBy?: string[]
  blocks?: string[]
  clarifications?: AeroKanbanPanelQuestion[]
  subtasks: { title: string; done: boolean }[]
}

export type AeroKanbanPanelBoard = {
  stem: string
  name: string
  columns: { id: string; title: string }[]
  cards: AeroKanbanPanelCard[]
}

export type AeroKanbanPanelSnapshot = {
  root: string
  boards: AeroKanbanPanelBoard[]
  skipped: string[]
}

export type AeroKanbanPanelApi = {
  getEvaluationIntent: (args: {
    path: string
    board: string
    card: string
    id: string
  }) => Promise<{
    action: 'merge' | 'request_changes' | 'discard'
    comment: string
    waiveCi: boolean
    state: string
  } | null>
  approveAndRun: (args: AeroAutopilotRunInput) => Promise<AeroKanbanPanelSnapshot>
  stopRun: (args: { path: string; board: string; card: string }) => Promise<AeroKanbanPanelSnapshot>
  recoverRun: (args: {
    path: string
    board: string
    card: string
    id: string
  }) => Promise<AeroKanbanPanelSnapshot>
  /** Runs the user's judge on the card and stores its readiness, spec proposal and questions. */
  triage: (args: {
    path: string
    board: string
    card: string
    /** Cut the card into smaller ones when the judge finds it too big, whatever the grant. */
    split?: boolean
  }) => Promise<AeroKanbanPanelSnapshot>
  /** After an answer: judges the card again when no question is open and the user's controls allow it. */
  retriageAnswered: (args: {
    path: string
    board: string
    card: string
  }) => Promise<AeroKanbanRetriage>
  /** Stores the spec as the user wrote it; an empty story with no criteria clears it. */
  saveSpec: (args: {
    path: string
    board: string
    card: string
    story: string
    acceptance: { given: string; when: string; then: string }[]
  }) => Promise<AeroKanbanPanelSnapshot>
  setEffort: (args: {
    path: string
    board: string
    card: string
    effort: AeroCardEffort
  }) => Promise<void>
  /** What `createIssue` would publish, for the owner to read first. */
  issueDraft: (args: AeroCardIssueArgs) => Promise<AeroIssueDraft>
  /** Publishes the draft `digest` names as a GitHub issue. */
  createIssue: (args: AeroCardIssueArgs & { digest: string }) => Promise<AeroCreatedIssue>
  attachment: (
    args: { path: string; board: string; card: string } & (
      | { action: 'attach'; name: string; bytes: Uint8Array; note?: string }
      | { action: 'detach'; attachmentPath: string }
    )
  ) => Promise<AeroKanbanPanelSnapshot>
  attachmentPreview: (args: {
    path: string
    board: string
    card: string
    attachmentPath: string
  }) => Promise<AeroKanbanAttachmentPreview>
  list: (args: { path: string }) => Promise<AeroKanbanPanelSnapshot>
  mutate: (args: {
    path: string
    tool:
      | 'kanban_board_create'
      | 'kanban_card_add'
      | 'kanban_card_update'
      | 'kanban_card_move'
      | 'kanban_card_remove'
      | 'kanban_card_link'
      | 'kanban_card_unlink'
    args: Record<string, unknown>
  }) => Promise<AeroKanbanPanelSnapshot>
}
