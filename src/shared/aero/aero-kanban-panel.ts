export type AeroKanbanPanelCard = {
  id: string
  title: string
  desc: string
  column: string
  priority: string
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
    acceptance: { given: string; when: string; then: string }[]
  }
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
      | 'kanban_card_answer'
    args: Record<string, unknown>
  }) => Promise<AeroKanbanPanelSnapshot>
}
