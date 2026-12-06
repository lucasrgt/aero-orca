import { z } from 'zod'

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
