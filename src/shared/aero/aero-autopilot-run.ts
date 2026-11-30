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
