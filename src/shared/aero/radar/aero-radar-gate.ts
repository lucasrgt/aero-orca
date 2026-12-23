import {
  AERO_RESET_TOLERANCE_MS,
  aeroAutonomyCeiling,
  aeroAutonomyWindow,
  type AeroAutonomyControl,
  type AeroAutonomyReading
} from '../aero-autonomy-control'
import type { AeroRadarSettings } from './aero-radar-settings'
import type { AeroRadarRound } from './aero-radar-tree'
import { aeroRadarToday } from './aero-radar-next-work'
import { aeroRadarTime } from './aero-radar-heat'

/** Why a round does not run. The page has a sentence for each. */
export type AeroRadarBlock =
  | { code: 'gap'; minutes: number }
  | { code: 'account'; detail: string }
  | {
      code:
        | 'running'
        | 'inactive'
        | 'resume'
        | 'waiting'
        | 'full'
        | 'rounds'
        | 'stopped'
        | 'no-budget'
        | 'no-reading'
        | 'waiting-for-week'
        | 'ask'
        | 'session'
        | 'ceiling'
        | 'reserve'
        | 'dollars'
        | 'pilots-off'
        | 'pilots'
        | 'pilot-unfit'
    }

/** A scheduled round needs this many points of the weekly credit left, or it is cut off at once. */
const MIN_ROOM_PCT = 2
/** The 5-hour window belongs to the owner past this. */
const SESSION_MAX_PCT = 85

export type AeroRadarUsage = {
  reading: AeroAutonomyReading
  /** The 5-hour window; null when the account has none. */
  sessionPct: number | null
}

/** What stays the owner's in the 5-hour window and in the week, before and during a round. */
function ownersShare(
  usedPct: number,
  sessionPct: number | null,
  settings: AeroRadarSettings
): AeroRadarBlock | null {
  if ((sessionPct ?? 0) >= SESSION_MAX_PCT) {
    return { code: 'session' }
  }
  return 100 - usedPct < Math.max(settings.weekly_reserve_pct, 0.01) ? { code: 'reserve' } : null
}

/** The daily pace and the time since the last round; one the owner starts skips the wait. */
export function aeroRadarPaceBlock(
  settings: AeroRadarSettings,
  rounds: readonly AeroRadarRound[],
  countsAsRound: boolean,
  manual: boolean,
  now: Date
): AeroRadarBlock | null {
  if (countsAsRound && aeroRadarToday(rounds, now).rounds >= settings.rounds_per_day) {
    return { code: 'rounds' }
  }
  const last = Math.max(0, ...rounds.map((round) => aeroRadarTime(round.at)))
  const wait = last + settings.gap_minutes * 60_000 - now.getTime()
  return !manual && wait > 0 ? { code: 'gap', minutes: Math.ceil(wait / 60_000) } : null
}

/**
 * Whether the credit may be spent now. A scheduled round needs an open credit window with room in it;
 * one the owner starts may also run between windows, under the weekly budget. Both keep the reserve.
 */
export function aeroRadarSpendBlock(
  control: AeroAutonomyControl,
  { reading, sessionPct }: AeroRadarUsage,
  settings: AeroRadarSettings,
  manual: boolean,
  now: number
): AeroRadarBlock | null {
  if (control.stop.engaged) {
    return { code: 'stopped' }
  }
  const weekly = aeroAutonomyCeiling(control.budget, now)
  if (weekly === null) {
    return { code: 'no-budget' }
  }
  if (!reading.known) {
    return { code: 'no-reading' }
  }
  const share = reading.sessionExhausted
    ? ({ code: 'session' } as const)
    : ownersShare(reading.usedPct, sessionPct, settings)
  if (share?.code === 'session') {
    return share
  }
  const { kind, ceiling } = aeroAutonomyWindow(control, reading, now)
  if (kind === 'unknown') {
    return { code: 'no-reading' }
  }
  if (kind === 'waiting-for-week' || (kind === 'ask' && !manual)) {
    return { code: kind }
  }
  const room = (ceiling ?? weekly) - reading.usedPct
  if (manual ? room <= 0 : room < MIN_ROOM_PCT) {
    return { code: 'ceiling' }
  }
  return share
}

/** The same question while a round runs: the room it started with may be used up to the ceiling. */
export function aeroRadarStopBlock(
  control: AeroAutonomyControl,
  { reading, sessionPct }: AeroRadarUsage,
  settings: AeroRadarSettings,
  startedReset: number,
  manual: boolean,
  now: number
): AeroRadarBlock | null {
  if (control.stop.engaged) {
    return { code: 'stopped' }
  }
  const weekly = aeroAutonomyCeiling(control.budget, now)
  if (weekly === null) {
    return { code: 'no-budget' }
  }
  if (
    now >= startedReset ||
    (reading.known && Math.abs(reading.resetsAt - startedReset) > AERO_RESET_TOLERANCE_MS)
  ) {
    return { code: 'waiting-for-week' }
  }
  if (!reading.known) {
    return { code: 'no-reading' }
  }
  const { kind, ceiling } = aeroAutonomyWindow(control, reading, now)
  if (kind === 'waiting-for-week' || kind === 'unknown' || (kind === 'ask' && !manual)) {
    return { code: kind === 'unknown' ? 'no-reading' : kind }
  }
  if (reading.sessionExhausted) {
    return { code: 'session' }
  }
  return reading.usedPct >= (ceiling ?? weekly)
    ? { code: 'ceiling' }
    : ownersShare(reading.usedPct, sessionPct, settings)
}
