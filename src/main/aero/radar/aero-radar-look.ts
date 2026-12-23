import { aeroRadarPaceBlock, type AeroRadarBlock } from '../../../shared/aero/radar/aero-radar-gate'
import {
  aeroRadarToday,
  mergeAeroRadarRounds,
  nextAeroRadarWork,
  type AeroRadarWork
} from '../../../shared/aero/radar/aero-radar-next-work'
import {
  isAeroRadarTreeFull,
  type AeroRadarRound,
  type AeroRadarTree
} from '../../../shared/aero/radar/aero-radar-tree'
import type { AeroRadarPermission } from './aero-radar-permission'

/** What comes next, and what the switch, the tree and the pace say about it. */
export function lookAtAeroRadar(
  saved: AeroRadarTree,
  sessionRounds: ReadonlyMap<string, AeroRadarRound>,
  permission: AeroRadarPermission,
  now: Date,
  pilotOf?: string
) {
  const { settings } = permission
  const tree = { ...saved, rounds: mergeAeroRadarRounds(saved.rounds, sessionRounds) }
  const work: AeroRadarWork =
    pilotOf === undefined
      ? nextAeroRadarWork(tree, settings, now)
      : { origin: 'pilot', target: pilotOf }
  const target =
    'target' in work ? tree.findings.find((finding) => finding.id === work.target) : undefined
  const paceBlock = (manual: boolean): AeroRadarBlock | null => {
    if (permission.waitsForResume === 'settings') {
      return { code: 'resume' }
    }
    if (!manual && !permission.isOn()) {
      return { code: 'inactive' }
    }
    if (work.origin === 'pilot') {
      const left = aeroRadarToday(tree.rounds, now).pilots < settings.pilots_per_day
      return !settings.pilots_enabled ? { code: 'pilots-off' } : left ? null : { code: 'pilots' }
    }
    if (isAeroRadarTreeFull(tree)) {
      return { code: 'full' }
    }
    const pace = aeroRadarPaceBlock(settings, tree.rounds, work.origin !== 'board', manual, now)
    return pace ?? (work.origin === 'wait' ? { code: 'waiting' } : null)
  }
  return { tree, work, target, paceBlock }
}
