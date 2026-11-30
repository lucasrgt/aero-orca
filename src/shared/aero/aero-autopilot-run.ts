export type AeroAutopilotRunState = {
  id: string
  state: string
  note: string
  reason: string
  pr: string
  startedAt: string
  maxMinutes: number
  maxBudgetUsd: number
  runningHere: boolean
}

export type AeroAutopilotRunInput = {
  path: string
  board: string
  card: string
  fingerprint: string
  note: string
  maxMinutes: number
  maxBudgetUsd: number
}

export type AeroAutopilotEvaluationInput = {
  path: string
  board: string
  card: string
  id: string
  fingerprint: string
  action: 'merge' | 'request_changes' | 'discard' | 'resume'
  comment: string
  waiveCi: boolean
}
