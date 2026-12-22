import type { AeroRadarBlock } from './aero-radar-gate'
import type { AeroRadarHeat } from './aero-radar-heat'
import type { AeroRadarWork } from './aero-radar-next-work'
import type { AeroRadarSettings } from './aero-radar-settings'
import type { AeroRadarDecision, AeroRadarFinding, AeroRadarRound } from './aero-radar-tree'

export type AeroRadarCard = Omit<AeroRadarFinding, 'parent' | 'decided_at' | 'created_at'> & {
  parent: string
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
  /** Saved as on, but nobody resumed it since the app started. */
  waitsForResume: boolean
  running: { origin: AeroRadarWork['origin']; title: string | null; manual: boolean } | null
  next: { origin: AeroRadarWork['origin']; title: string | null }
  /** Why the next round does not start right now. */
  blocked: AeroRadarBlock | null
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
  save: (settings: AeroRadarSettings) => Promise<AeroRadarState>
  /** Only the switch, so turning it off never depends on the rest of the form. */
  setActive: (active: boolean) => Promise<AeroRadarState>
  resume: () => Promise<AeroRadarState>
  runNow: () => Promise<AeroRadarState>
  stop: () => Promise<AeroRadarState>
  decide: (args: {
    id: string
    decision: AeroRadarDecision
    note: string
  }) => Promise<AeroRadarState>
  report: (day: string) => Promise<string>
  onChanged: (listener: () => void) => () => void
}
