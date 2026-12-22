import { randomUUID } from 'node:crypto'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  aeroAutonomyCeiling,
  aeroClaudeWeeklyReading,
  type AeroAutonomyControl
} from '../../../shared/aero/aero-autonomy-control'
import { runGenerationRequest } from '../../text-generation/agent-generation-request'
import { spawnSourceControlAgent } from '../../text-generation/execution/source-control-agent-launch'
import { cancelLocalGeneration } from '../../text-generation/execution/source-control-generation-lanes'
import { aeroAutonomyRuntime, currentAeroAutonomyControl } from '../autonomy/aero-autonomy-runtime'
import { bindAeroClaudeAccount } from '../autonomy/aero-claude-binding'
import { readAeroCurator } from './aero-curator-store'

/** A refusal to spend, with the outcome the page shows for it. */
export class AeroCuratorRefusal extends Error {
  constructor(
    readonly outcome: 'stopped' | 'no-grant' | 'usage' | 'off',
    reason: string
  ) {
    super(reason)
  }
}

// It reads chat text and notes, so it runs tool-free (the dictation-cleanup task shape).
const OPERATION = 'dictation-cleanup'
const TIMEOUT_MS = 60_000

let folder: Promise<string> | undefined
function curatorFolder(): Promise<string> {
  folder ??= mkdtemp(join(tmpdir(), 'orca-curator-')).catch((error: unknown) => {
    folder = undefined
    throw error
  })
  return folder
}

/** The global Stop refuses every run; an automatic one also needs the switch, the project's grant
 *  and a weekly budget, as Autopilot does. */
export async function assertAeroCuratorAllowed(
  project: string,
  automatic: boolean
): Promise<AeroAutonomyControl> {
  const control = await currentAeroAutonomyControl()
  if (control.stop.engaged) {
    throw new AeroCuratorRefusal('stopped', 'Aero autonomy is stopped')
  }
  if (automatic) {
    const { enabled } = await readAeroCurator(aeroAutonomyRuntime().dataDirectory)
    if (!enabled[project]) {
      throw new AeroCuratorRefusal('off', 'The curator is off')
    }
    if ((control.grants[project] ?? 'off') === 'off') {
      throw new AeroCuratorRefusal('no-grant', 'This project has no autonomy grant')
    }
    if (aeroAutonomyCeiling(control.budget, Date.now()) === null) {
      throw new AeroCuratorRefusal('usage', 'Set the weekly budget in the Autonomy tab first')
    }
  }
  return control
}

/**
 * One cheap answer on the Claude account whose usage Orca reads. An automatic run needs a current
 * reading under the owner's weekly ceiling; one the owner clicked spends on that click.
 */
export async function runAeroCuratorModel(input: {
  project: string
  automatic: boolean
  prompt: string
  signal: AbortSignal
}): Promise<string> {
  const services = aeroAutonomyRuntime().rateLimits
  const [cwd, account] = await Promise.all([
    curatorFolder(),
    bindAeroClaudeAccount(services, process.env, { recent: true }).catch((error: unknown) => {
      throw new AeroCuratorRefusal('usage', error instanceof Error ? error.message : String(error))
    })
  ])
  // Read again here: the Stop, the switch or the grant can change while the account was being resolved.
  const control = await assertAeroCuratorAllowed(input.project, input.automatic)
  if (input.automatic) {
    const { binding } = account
    const now = Date.now()
    const reading = aeroClaudeWeeklyReading(
      account.limits,
      now,
      binding.route === 'account' && binding.accountId
        ? binding.accountId
        : { key: binding.key, system: true }
    )
    if (!reading.known) {
      // The next turn finds the reading this asks for.
      services.requestUsageReading('claude', { notWithinMs: 60_000 })
      throw new AeroCuratorRefusal('usage', reading.reason)
    }
    if (reading.sessionExhausted) {
      throw new AeroCuratorRefusal('usage', 'The Claude session quota is exhausted')
    }
    if (reading.usedPct >= (aeroAutonomyCeiling(control.budget, now) ?? 0)) {
      throw new AeroCuratorRefusal('usage', 'The weekly autonomy ceiling has been reached')
    }
  }
  input.signal.throwIfAborted()
  const laneId = randomUUID()
  const cancel = () => cancelLocalGeneration(OPERATION, cwd, laneId)
  input.signal.addEventListener('abort', cancel, { once: true })
  try {
    const result = await runGenerationRequest({
      params: { agentId: 'claude', model: 'haiku' },
      prompt: input.prompt,
      target: { kind: 'local', cwd, env: account.env, laneId },
      operation: OPERATION,
      spawnAgent: spawnSourceControlAgent,
      shouldExecute: () => !input.signal.aborted,
      timeoutMs: TIMEOUT_MS
    })
    input.signal.throwIfAborted()
    if (!result.success) {
      throw new Error(result.error)
    }
    return result.rawOutput
  } finally {
    input.signal.removeEventListener('abort', cancel)
  }
}
