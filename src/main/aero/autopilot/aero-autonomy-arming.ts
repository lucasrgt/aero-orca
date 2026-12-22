import { createHash } from 'node:crypto'
import type { AeroArming, AeroArmingPolicy } from '../../../shared/aero/aero-autonomy-arming'
import { AeroAutonomyLevel } from '../../../shared/aero/aero-autonomy-control'
import { parseAeroAutopilotPolicy } from '../../../shared/aero/aero-autopilot-policy'
import { armAeroAuthorityMemory } from '../autonomy/aero-authority-memory'
import { announceAeroAutonomyControlChange } from '../autonomy/aero-autonomy-control-signal'
import {
  isAeroAutonomyArmed,
  openAeroAutonomyDirectory,
  readSavedAeroAutonomyControl
} from '../autonomy/aero-autonomy-store'
import {
  aeroAutonomyRepoKey,
  readAeroPolicyText,
  setAeroPolicyPin
} from '../autonomy/aero-policy-pins'
import { readAeroCurator } from '../knowledge/aero-curator-store'
import { readAeroOpenerState } from '../window-opener/aero-window-opener-store'
import {
  confirmAeroHeldCards,
  readAeroReadyCards,
  registeredAeroProjects,
  type AeroReadyCard
} from './aero-autopilot-card-hold'

const mergeRank = AeroAutonomyLevel.options.indexOf('merge')
const allowsMerge = (level: string) => {
  const parsed = AeroAutonomyLevel.safeParse(level)
  return parsed.success && AeroAutonomyLevel.options.indexOf(parsed.data) >= mergeRank
}

function describePolicy(text: string | null): AeroArmingPolicy {
  if (text === null) {
    return { state: 'missing' }
  }
  const { valid, level, policy } = parseAeroAutopilotPolicy(text)
  return valid
    ? {
        state: 'valid',
        level,
        build: policy.checks.build,
        test: policy.checks.test,
        requireCi: policy.merge.require_ci,
        requiredChecks: policy.merge.required_checks,
        protectedPaths: policy.merge.protected_paths
      }
    : { state: 'invalid' }
}

type Proposal = {
  arming: AeroArming
  policies: { root: string; text: string | null; cards: AeroReadyCard[] }[]
}

async function readProposal(dataDirectory: string, now: number): Promise<Proposal> {
  const waiting = !(await isAeroAutonomyArmed(dataDirectory))
  const control = await readSavedAeroAutonomyControl(dataDirectory)
  const opener = await readAeroOpenerState(dataDirectory)
  const { enabled: curators } = await readAeroCurator(dataDirectory)
  const registered = await registeredAeroProjects()
  const keys = new Set([
    ...Object.keys(control.grants).filter((key) => control.grants[key] !== 'off'),
    ...Object.keys(control.dispatch ?? {})
  ])
  const arming: AeroArming = {
    waiting,
    digest: '',
    stopped: control.stop.engaged,
    weeklyPct: control.budget.weeklyPct,
    temporary:
      control.budget.temporary && control.budget.temporary.until > now
        ? control.budget.temporary
        : null,
    freePct: control.credit?.freePct ?? 100,
    approvedUntil:
      control.credit?.approvedUntil && control.credit.approvedUntil > now
        ? control.credit.approvedUntil
        : null,
    opener: opener.enabled
      ? { schedule: opener.schedule, account: opener.account?.email ?? '' }
      : null,
    projects: []
  }
  const policies: Proposal['policies'] = []
  for (const key of [...keys].toSorted()) {
    // The key is folded on Windows; the registered folder shows the name the owner knows.
    const root = registered.find((path) => aeroAutonomyRepoKey(path) === key) ?? key
    const text = await readAeroPolicyText(root)
    if (text === undefined) {
      throw new Error(`The Autopilot policy of ${root} cannot be read`)
    }
    const level = control.grants[key] ?? 'off',
      limits = control.dispatch?.[key] ?? null,
      policy = describePolicy(text)
    const cards = await readAeroReadyCards(root)
    policies.push({ root, text, cards })
    arming.projects.push({
      path: root,
      level,
      limits,
      merges:
        limits !== null &&
        allowsMerge(level) &&
        policy.state === 'valid' &&
        allowsMerge(policy.level),
      policy,
      curator: curators[key] === true,
      cards: limits ? cards.map((card) => card.title) : []
    })
  }
  arming.digest = createHash('sha256')
    .update(JSON.stringify([{ ...arming, waiting: false, stopped: false }, policies]))
    .digest('hex')
  return { arming, policies }
}

/** What waits for the owner after an app start. */
export async function readAeroArming(dataDirectory: string, now = Date.now()): Promise<AeroArming> {
  return (await readProposal(dataDirectory, now)).arming
}

/**
 * Puts the saved proposal in force for this app session, when it is still what `digest` names. Pins
 * each project's policy and accepts the ready cards that were listed.
 */
export async function armAeroAutonomy(
  dataDirectory: string,
  digest: string,
  now = Date.now()
): Promise<void> {
  const { arming, policies } = await readProposal(dataDirectory, now)
  if (!arming.waiting) {
    return
  }
  if (arming.digest !== digest) {
    throw new Error('What would be resumed changed; review it again')
  }
  for (const { root, text, cards } of policies) {
    setAeroPolicyPin(root, text)
    confirmAeroHeldCards(root, cards)
  }
  const { root } = await openAeroAutonomyDirectory(dataDirectory)
  await armAeroAuthorityMemory(root)
  announceAeroAutonomyControlChange()
}
