import { join } from 'node:path'
import { probeDirectory } from '../aero-workspace-files'
import { readAeroNyaJudgeSettings } from '../../../cli/aero/aero-nya-judge-config'
import {
  bindAeroClaudeAccount,
  currentAeroClaudeBinding,
  type AeroUsageService
} from './aero-claude-binding'
import { createAeroUsagePublisher } from './aero-published-usage'
import { aeroAutopilotGitEnvironment } from '../autopilot/aero-autopilot-git'
import {
  type AeroAutonomyControl,
  AERO_RESET_TOLERANCE_MS,
  aeroAutonomyCeiling,
  aeroClaudeWeeklyReading,
  decideAeroAutonomyStart
} from '../../../shared/aero/aero-autonomy-control'
import { aeroAutonomyRepoKey, readAeroAutonomyControl } from './aero-autonomy-store'

type Runtime = {
  dataDirectory: string
  rateLimits: AeroUsageService
}
let runtime: Runtime | undefined
let emergencyStop = false
const emergencyStopListeners = new Set<() => void>()

export function configureAeroAutonomyRuntime(value: Runtime): void {
  runtime = value
}
/** Keeps the reading `orca aero mcp` applies the ceilings with; returns the unsubscribe. */
export function publishAeroUsage({ dataDirectory, rateLimits }: Runtime): () => void {
  const publish = createAeroUsagePublisher(dataDirectory, async () => ({
    ...(await currentAeroClaudeBinding(rateLimits)),
    limits: (await rateLimits.getState()).claude
  }))
  void publish()
  return rateLimits.onStateChange(() => void publish())
}
export function aeroAutonomyRuntime(): Runtime {
  if (!runtime) {
    throw new Error('Aero autonomy controls are not ready')
  }
  return runtime
}
export function setAeroAutonomyEmergencyStop(engaged: boolean): void {
  emergencyStop = engaged
  if (engaged) {
    emergencyStopListeners.forEach((listener) => listener())
  }
}
export function onAeroAutonomyEmergencyStop(listener: () => void): void {
  emergencyStopListeners.add(listener)
}
export async function currentAeroAutonomyControl() {
  const state = await readAeroAutonomyControl(aeroAutonomyRuntime().dataDirectory)
  return emergencyStop ? { ...state, stop: { ...state.stop, engaged: true } } : state
}

export class AeroAutonomyPause extends Error {
  constructor(
    readonly state: 'credit-paused' | 'global-stop' | 'stopped',
    reason: string
  ) {
    super(reason)
  }
}

export async function prepareAeroAutonomyAdmission(source: string, policyLevel: string) {
  const services = aeroAutonomyRuntime(),
    repoKey = aeroAutonomyRepoKey(source)
  const initial = await currentAeroAutonomyControl()
  if (initial.stop.engaged) {
    throw new Error('Aero autonomy is stopped')
  }
  if (!['pr', 'merge', 'deploy'].includes(initial.grants[repoKey] ?? 'off')) {
    throw new Error('This project has no personal grant to run Autopilot')
  }
  if (aeroAutonomyCeiling(initial.budget, Date.now()) === null) {
    throw new Error('Set the weekly autonomy budget before running Autopilot')
  }
  const nya = await probeDirectory(source, join(source, '.nya'))
  if (nya.status === 'skipped') {
    throw new Error('The repository NYA controls cannot be verified')
  }
  if (nya.status === 'ok') {
    const settings = await readAeroNyaJudgeSettings(source)
    if (settings.judge.judge !== 'claude' || settings.judge.command.length > 0) {
      throw new Error(
        'Aero autonomy requires the built-in Claude NYA judge so its quota can be measured'
      )
    }
  }
  const account = await bindAeroClaudeAccount(services.rateLimits, aeroAutopilotGitEnvironment())
  const expectedAccount =
    account.binding.route === 'account' && account.binding.accountId
      ? account.binding.accountId
      : { key: account.binding.key, system: true as const }
  const reading = aeroClaudeWeeklyReading(account.limits, Date.now(), expectedAccount)
  const decision = decideAeroAutonomyStart({
    control: initial,
    policyLevel,
    repoKey,
    cardCap: 'pr',
    reading,
    now: Date.now()
  })
  if (!decision.allowed || decision.ceiling === null || !reading.known) {
    throw new Error(decision.reasons.join('; '))
  }
  const ceiling = decision.ceiling
  let lastGood = account.limits
  const assertAllowed = async () => {
    const state = await currentAeroAutonomyControl()
    if (state.stop.engaged) {
      throw new AeroAutonomyPause('global-stop', 'Aero autonomy was stopped')
    }
    const current = await services.rateLimits.getState()
    try {
      account.assertCurrent(current.claude)
    } catch (error) {
      throw new AeroAutonomyPause(
        'credit-paused',
        error instanceof Error ? error.message : String(error)
      )
    }
    const now = Date.now()
    if (now >= decision.window.until) {
      throw new AeroAutonomyPause('credit-paused', 'The admitted credit window has ended')
    }
    if (current.claude?.status === 'ok') {
      lastGood = current.claude
    }
    // A failed refresh is judged by the last good reading of this account until it goes stale.
    const limits = current.claude?.status === 'error' ? lastGood : current.claude
    const quota = aeroClaudeWeeklyReading(limits, now, expectedAccount)
    if (quota.known && Math.abs(quota.resetsAt - reading.resetsAt) > AERO_RESET_TOLERANCE_MS) {
      throw new AeroAutonomyPause(
        'credit-paused',
        'The quota week changed; a new owner approval is required'
      )
    }
    const effective: AeroAutonomyControl = {
      ...state,
      budget: { ...state.budget, weeklyPct: ceiling, temporary: null }
    }
    const configured =
      state.budget.temporary && state.budget.temporary.until > now
        ? state.budget.temporary.pct
        : state.budget.weeklyPct
    effective.budget.weeklyPct = configured === null ? null : Math.min(configured, ceiling)
    const result = decideAeroAutonomyStart({
      control: effective,
      policyLevel,
      repoKey,
      cardCap: 'pr',
      reading: quota,
      now
    })
    const liveCap =
      state.budget.temporary && state.budget.temporary.until > now
        ? Math.min(ceiling, state.budget.temporary.pct)
        : ceiling
    if (result.ceiling !== null && quota.known && quota.usedPct >= liveCap) {
      throw new AeroAutonomyPause('credit-paused', 'The admitted run ceiling has been reached')
    }
    if (!result.allowed) {
      throw new AeroAutonomyPause(
        result.authorized ? 'credit-paused' : 'stopped',
        result.reasons.join('; ')
      )
    }
    return {
      resetsAt: quota.known ? quota.resetsAt : now,
      updatedAt: limits?.updatedAt ?? now,
      windowUntil: Math.min(decision.window.until, result.window.until),
      temporaryUntil: state.budget.temporary?.until
    }
  }
  await assertAllowed()
  return {
    accountKey: account.binding.key,
    binding: account.binding,
    env: account.env,
    ceiling,
    resetsAt: reading.resetsAt,
    assertAllowed
  }
}
export type AeroAutonomyAdmission = Awaited<ReturnType<typeof prepareAeroAutonomyAdmission>>
