import { z } from 'zod'
import { readString } from './aero-kanban-tables'
import { isAeroTomlTable, type AeroTomlTable } from './aero-toml-document-writer'

const ACTIVE_RUN_STATES = ['starting', 'running', 'verifying', 'publishing', 'stopping']

/** Whether an Autopilot run of this card has not ended: any change to what it approved stops it. */
export function hasActiveAeroAutopilotRun(card: AeroTomlTable): boolean {
  return (
    isAeroTomlTable(card.autopilot_run) &&
    ACTIVE_RUN_STATES.includes(readString(card.autopilot_run, 'state'))
  )
}

const isUnsettled = (state: string) => state === 'review' || ACTIVE_RUN_STATES.includes(state)

/** The run goes on, or its delivery waits: a merge is refused when the card changed since the run. */
export const hasUnsettledAeroAutopilotRun = (card: AeroTomlTable): boolean =>
  isAeroTomlTable(card.autopilot_run) && isUnsettled(readString(card.autopilot_run, 'state'))

export const isAeroAutopilotRunUnsettled = (run: AeroAutopilotRunState | undefined): boolean =>
  run !== undefined && isUnsettled(run.state)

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

/** A human evaluation of a delivery; the main side also requires `path` to be absolute. */
export const AeroAutopilotEvaluationInput = z.strictObject({
  path: z.string().min(1).max(4096),
  board: z.string().min(1).max(512),
  card: z.string().min(1).max(512),
  id: z.uuid(),
  fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
  action: z.enum(['merge', 'request_changes', 'discard', 'resume']),
  comment: z.string().trim().max(4000),
  waiveCi: z.boolean()
})
export type AeroAutopilotEvaluationInput = z.input<typeof AeroAutopilotEvaluationInput>
