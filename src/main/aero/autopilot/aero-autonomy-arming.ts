import { createHash } from 'node:crypto'
import type { AeroArming, AeroArmingPolicy } from '../../../shared/aero/aero-autonomy-arming'
import { AeroAutonomyLevel } from '../../../shared/aero/aero-autonomy-control'
import { parseAeroAutopilotPolicy } from '../../../shared/aero/aero-autopilot-policy'
import { aeroSpendCountedFrom, noAeroSpendCaps } from '../../../shared/aero/aero-spend'
import { aeroFactsOf } from '../../../shared/aero/aero-facts'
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
import { readAeroIntake } from '../intake/aero-intake-record'
import { readAeroCuratorProjects } from '../knowledge/aero-curator-switch'
import { readAeroOpenerState } from '../window-opener/aero-window-opener-store'
import { markAeroArmingChanges, rememberAeroReview } from './aero-autonomy-last-review'
import { readAeroReadyCards, registeredAeroProjects } from './aero-autopilot-card-hold'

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
  return valid ? { state: 'valid', level, facts: aeroFactsOf(policy) } : { state: 'invalid' }
}

type Proposal = {
  arming: AeroArming
  policies: { root: string; text: string | null }[]
}

async function readProposal(dataDirectory: string, now: number): Promise<Proposal> {
  const waiting = !(await isAeroAutonomyArmed(dataDirectory))
  const control = await readSavedAeroAutonomyControl(dataDirectory)
  const opener = await readAeroOpenerState(dataDirectory)
  const curators = await readAeroCuratorProjects(dataDirectory)
  const { suggest } = await readAeroIntake(dataDirectory)
  const registered = await registeredAeroProjects()
  const keys = new Set([
    ...Object.keys(control.grants).filter((key) => control.grants[key] !== 'off'),
    ...Object.keys(control.dispatch ?? {}),
    ...curators,
    ...Object.keys(suggest)
  ])
  const resetAt = control.spend?.resetAt ?? 0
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
    spendCaps: control.spend?.caps ?? noAeroSpendCaps(),
    // One still ahead counts too: it would free the budget once its time comes.
    spendResetAt: resetAt > aeroSpendCountedFrom(now, undefined) ? resetAt : null,
    opener: opener.enabled
      ? { schedule: opener.schedule, account: opener.account?.email ?? '' }
      : null,
    projects: [],
    changed: null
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
    policies.push({ root, text })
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
      curator: curators.has(key),
      suggests: suggest[key] === true,
      cards: [],
      changed: []
    })
  }
  // Taken before the cards: resuming accepts none of them, so they are not part of what is resumed.
  arming.digest = createHash('sha256')
    .update(JSON.stringify([{ ...arming, waiting: false, stopped: false }, policies]))
    .digest('hex')
  return { arming, policies }
}

/** What waits for the owner after an app start. */
export async function readAeroArming(dataDirectory: string, now = Date.now()): Promise<AeroArming> {
  const { arming } = await readProposal(dataDirectory, now)
  for (const project of arming.projects) {
    if (project.limits) {
      project.cards = (await readAeroReadyCards(project.path)).map((card) => card.title)
    }
  }
  const { root } = await openAeroAutonomyDirectory(dataDirectory)
  return markAeroArmingChanges(root, arming)
}

/**
 * Puts the saved proposal in force for this app session, when it is still what `digest` names, and
 * pins each project's policy. It confirms no card.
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
  for (const { root, text } of policies) {
    setAeroPolicyPin(root, text)
  }
  const { root } = await openAeroAutonomyDirectory(dataDirectory)
  await armAeroAuthorityMemory(root)
  await rememberAeroReview(root, arming)
  announceAeroAutonomyControlChange()
}
