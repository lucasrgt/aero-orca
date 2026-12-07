import { parseExtraAgentArgs } from '../../../shared/agent-launch/startup/automation-extra-agent-args'
import type { AeroAgent, AeroRoutine } from '../../../shared/aero/aero-prompt-definitions'
import { mapAeroScheduleToOrca } from '../../../shared/aero/aero-routine-orca-schedule'
import { BotLaunchSchema, type BotLaunch } from '../../../shared/bots/bot-launch'
import { BotCreate } from '../../../shared/rpc-contract/bots-params'

export const CONFIDENTIAL_REASON = 'Confidential store: reported only, never written into Orca'
export const LOOPS_REASON = 'loops not ported yet (2.10)'
export const PROVIDER_REASON = 'provider not supported in Orca yet'
const MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]*$/
const CLAUDE_MODEL = /^(claude|opus|sonnet|haiku|fable)/i
const CODEX_MODEL = /^gpt-|codex/i

/** The Orca agent an Aero model belongs to; no model means Claude, Aero's own default. */
export type ImportAgent = 'claude' | 'codex'

export type RoutineVerdict =
  | { skip: string }
  | { agent: ImportAgent; schedule: string; extraAgentArgs?: string; notes: string[] }
export type AgentVerdict =
  | { skip: string }
  | { agent: ImportAgent; launch?: BotLaunch; notes: string[] }

const listed = (label: string, values: string[]) =>
  values.length > 0 ? [`${label} not mapped: ${values.join(', ')}`] : []

/** `null`: a provider Orca has no agent for here (Gemini, Kimi, Copilot...), so nothing is imported. */
function providerOf(model: string | null): ImportAgent | null {
  if (!model || CLAUDE_MODEL.test(model)) {
    return 'claude'
  }
  return CODEX_MODEL.test(model) ? 'codex' : null
}

const providerSkip = (model: string | null) => ({ skip: `${PROVIDER_REASON}: model "${model}"` })

/** Whether Orca's own extra-argument grammar takes this model for that agent's automation. */
function modelArgs(agent: ImportAgent, model: string | null): { args?: string; note?: string } {
  if (!model) {
    return {}
  }
  const args = `--model ${model}`
  const parsed = MODEL_ID.test(model) ? parseExtraAgentArgs({ agent, extraAgentArgs: args }) : null
  return parsed?.ok
    ? { args }
    : { note: `model "${model}" is not accepted by Orca; the default model is used` }
}

export function classifyAeroRoutine(routine: AeroRoutine, confidential: boolean): RoutineVerdict {
  if (confidential) {
    return { skip: CONFIDENTIAL_REASON }
  }
  if (routine.loops.length > 0) {
    return { skip: LOOPS_REASON }
  }
  if (routine.schedule === '') {
    return { skip: 'No schedule: a manual-only routine has no Orca automation equivalent' }
  }
  if (!routine.parsedSchedule) {
    return { skip: `Unsupported schedule: ${routine.scheduleIssue ?? routine.schedule}` }
  }
  if (routine.mission === '') {
    return { skip: 'The routine has no prompt' }
  }
  const agent = providerOf(routine.model)
  if (!agent) {
    return providerSkip(routine.model)
  }
  const mapped = mapAeroScheduleToOrca(routine.parsedSchedule)
  if (!mapped.ok) {
    return { skip: `Unsupported schedule: ${mapped.reason}` }
  }
  const model = modelArgs(agent, routine.model)
  return {
    agent,
    schedule: mapped.schedule,
    ...(model.args ? { extraAgentArgs: model.args } : {}),
    notes: [
      ...(mapped.note ? [mapped.note] : []),
      ...(model.note ? [model.note] : []),
      ...listed('skills', routine.skills),
      ...listed('agents', routine.agents),
      ...(routine.full ? ['full mode not mapped'] : [])
    ]
  }
}

export function classifyAeroAgent(agent: AeroAgent, confidential: boolean): AgentVerdict {
  if (confidential) {
    return { skip: CONFIDENTIAL_REASON }
  }
  if (agent.persona === '') {
    return { skip: 'The specialist has no persona text' }
  }
  if (!BotCreate.shape.soul.safeParse(agent.persona).success) {
    return { skip: 'The persona is longer than a bot soul can be' }
  }
  const provider = providerOf(agent.model)
  if (!provider) {
    return providerSkip(agent.model)
  }
  const launch = agent.model ? BotLaunchSchema.safeParse({ model: agent.model }) : null
  return {
    agent: provider,
    ...(launch?.success ? { launch: launch.data } : {}),
    notes: [
      ...(agent.model && !launch?.success
        ? [`model "${agent.model}" is not accepted by Orca; the default model is used`]
        : []),
      ...listed('slugs', agent.slugs)
    ]
  }
}
