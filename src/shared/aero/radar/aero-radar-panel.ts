import type { AeroRadarBlock } from './aero-radar-gate'
import type { AeroRadarHeat } from './aero-radar-heat'
import type { AeroRadarWork } from './aero-radar-next-work'
import type { AeroRadarSettings } from './aero-radar-settings'
import type { AeroRadarDecision, AeroRadarFinding, AeroRadarRound } from './aero-radar-tree'

export type AeroRadarCard = AeroRadarFinding & {
  heat: AeroRadarHeat
  /** 1 = the hottest; null once discarded. */
  rank: number | null
}

export type AeroRadarState = {
  settings: AeroRadarSettings
  /** The saved settings could not be read, so the safe defaults (off) are shown. */
  settingsDamaged: boolean
  /** Switched on or inside a weekly window, and resumed in this app session. */
  active: boolean
  /** Paused until the owner resumes it: every round after a start of the app that found settings, or
   *  only the weekly windows after the switch was turned off. */
  waitsForResume: 'settings' | 'windows' | null
  running: { origin: AeroRadarWork['origin']; title: string | null; manual: boolean } | null
  next: { origin: AeroRadarWork['origin']; title: string | null }
  /** Why the next round does not start right now. */
  blocked: AeroRadarBlock | null
  /** The same for a round the owner starts by hand. */
  manualBlocked: AeroRadarBlock | null
  today: { rounds: number; scans: number; autoDigs: number; boards: number }
  last: Pick<AeroRadarRound, 'at' | 'origin' | 'finding_count' | 'error'> | null
  /** The findings could not be read: nothing runs and the file is left alone. */
  treeError: string | null
  /** Something else went wrong while saving; cleared by the next success. */
  problem: string | null
  findings: AeroRadarCard[]
  reports: string[]
}

export type AeroRadarApi = {
  get: () => Promise<AeroRadarState>
  /** Never resumes what waits for the owner. */
  save: (settings: AeroRadarSettings) => Promise<void>
  /** On also resumes the weekly windows; off stops a running round and pauses them. On is refused
   *  while the settings wait for the owner. */
  setActive: (active: boolean) => Promise<void>
  resume: () => Promise<void>
  /** Answers once the round started, or with why it did not. */
  runNow: () => Promise<AeroRadarBlock | null>
  stop: () => Promise<void>
  decide: (args: { id: string; decision: AeroRadarDecision; note: string }) => Promise<void>
  report: (day: string) => Promise<string>
  onChanged: (listener: () => void) => () => void
}
