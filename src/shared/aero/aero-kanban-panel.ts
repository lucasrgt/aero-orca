import type { AeroAutopilotRunInput, AeroAutopilotRunState } from './aero-autopilot-run'

export const AERO_KANBAN_ATTACHMENT_MAX_BYTES = 16 * 1024 * 1024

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
  suggestion?: { reason: string; source: string }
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
  blockedBy?: string[]
  blocks?: string[]
  clarifications?: { id: string; question: string; answer: string; options: string[] }[]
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
  triage: (args: { path: string; board: string; card: string }) => Promise<AeroKanbanPanelSnapshot>
  /** Stores the spec as the user wrote it; an empty story with no criteria clears it. */
  saveSpec: (args: {
    path: string
    board: string
    card: string
    story: string
    acceptance: { given: string; when: string; then: string }[]
  }) => Promise<AeroKanbanPanelSnapshot>
  attachment: (
    args: { path: string; board: string; card: string } & (
      | { action: 'attach'; name: string; bytes: Uint8Array; note?: string }
      | { action: 'detach'; attachmentPath: string }
    )
  ) => Promise<AeroKanbanPanelSnapshot>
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
