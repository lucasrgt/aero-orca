import { join } from 'node:path'
import { AeroAutonomyLevel } from '../../../shared/aero/aero-autonomy-control'
import { readGuardedFile } from '../aero-workspace-files'
import { aeroPrimaryCheckout } from '../data-store/aero-data-location'
import { aeroPathKey } from '../data-store/aero-data-store-file'
import type {
  AeroAutonomyTransfer,
  AeroStateSections,
  AeroStateValue
} from '../../../shared/aero/state-transfer/aero-state-file'

const LEVELS = AeroAutonomyLevel.options
const SHIP = ['off', 'commit', 'push']

export const raisesAeroGrant = (before: AeroAutonomyLevel, after: AeroAutonomyLevel): boolean =>
  LEVELS.indexOf(after) > LEVELS.indexOf(before)

/** Without a dollar cap the spend has no limit; a budget percentage that is not set runs nothing. */
const amount = (key: string, value: AeroStateValue): number =>
  typeof value === 'number' ? value : key.startsWith('spendCaps.') ? Infinity : -1

/** Whether a setting would let Aero do more on its own than it may now. */
export function raisesAeroSetting(
  key: string,
  before: AeroStateValue,
  after: AeroStateValue
): boolean {
  switch (key) {
    case 'autonomy.weeklyPct':
    case 'autonomy.freePct':
    case 'spendCaps.daily':
    case 'spendCaps.loop':
    case 'spendCaps.agent':
      return amount(key, after) > amount(key, before)
    case 'agentModes.ship':
      return SHIP.indexOf(String(after)) > SHIP.indexOf(String(before))
    case 'agentModes.noHesitation':
    case 'agentModes.autoDecide':
    case 'agentModes.autoFollowUp':
    case 'loopRotation':
      return after === true && before !== true
    default:
      return false
  }
}

/** Whether a project has a grant or an Autopilot policy here. Its data folder supplies the policy, so
 *  a new folder would change what Aero may do there. A worktree and its primary checkout count as one. */
export async function hasAeroAuthority(
  current: AeroStateSections,
  project: string
): Promise<boolean> {
  const checkouts = async (path: string) =>
    [path, await aeroPrimaryCheckout(path)].map((checkout) => aeroPathKey(checkout))
  const own = new Set(await checkouts(project))
  for (const [granted, level] of Object.entries(current.autonomy.grants)) {
    if (level !== 'off' && (await checkouts(granted)).some((checkout) => own.has(checkout))) {
      return true
    }
  }
  const folders = current.dataStores
    .filter((mapped) => own.has(aeroPathKey(mapped.project)))
    .map(({ store }) => ({ guard: store, file: join(store, 'autopilot.toml') }))
  for (const checkout of [project, await aeroPrimaryCheckout(project)]) {
    folders.push({ guard: checkout, file: join(checkout, '.aerofortress', 'autopilot.toml') })
  }
  for (const { guard, file } of folders) {
    // A policy that cannot be read may still be one.
    const status = await readGuardedFile(guard, file).then(
      (reading) => reading.status,
      () => 'unreadable'
    )
    if (status !== 'missing') {
      return true
    }
  }
  return false
}

const unlessRaised = <T extends AeroStateValue>(key: string, before: T, after: T): T =>
  raisesAeroSetting(key, before, after) ? before : after

/** `given` with everything that would raise authority left as it is now; grants are decided apart. */
export function withoutRaisedAeroAuthority(
  current: AeroStateSections,
  given: AeroStateSections
): Pick<AeroStateSections, 'agentModes' | 'loopRotation'> & {
  autonomy: Omit<AeroAutonomyTransfer, 'grants' | 'reportOnly'>
} {
  const was = current.autonomy
  const next = given.autonomy
  const modes = current.agentModes
  return {
    loopRotation: unlessRaised('loopRotation', current.loopRotation, given.loopRotation),
    agentModes: {
      ...given.agentModes,
      noHesitation: unlessRaised(
        'agentModes.noHesitation',
        modes.noHesitation,
        given.agentModes.noHesitation
      ),
      autoDecide: unlessRaised(
        'agentModes.autoDecide',
        modes.autoDecide,
        given.agentModes.autoDecide
      ),
      autoFollowUp: unlessRaised(
        'agentModes.autoFollowUp',
        modes.autoFollowUp,
        given.agentModes.autoFollowUp
      ),
      ship: unlessRaised('agentModes.ship', modes.ship, given.agentModes.ship)
    },
    autonomy: {
      weeklyPct: unlessRaised('autonomy.weeklyPct', was.weeklyPct, next.weeklyPct),
      freePct: unlessRaised('autonomy.freePct', was.freePct, next.freePct),
      spendCaps: {
        daily: unlessRaised('spendCaps.daily', was.spendCaps.daily, next.spendCaps.daily),
        loop: unlessRaised('spendCaps.loop', was.spendCaps.loop, next.spendCaps.loop),
        agent: unlessRaised('spendCaps.agent', was.spendCaps.agent, next.spendCaps.agent)
      }
    }
  }
}
