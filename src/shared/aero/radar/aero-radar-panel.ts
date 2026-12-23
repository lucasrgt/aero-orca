import type { AeroRadarBlock } from './aero-radar-gate'
import type { AeroRadarHeat } from './aero-radar-heat'
import type { AeroRadarWork } from './aero-radar-next-work'
import type { AeroRadarPilotDecision } from './aero-radar-pilot'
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
  running: {
    origin: AeroRadarWork['origin']
    /** The finding it works on; empty for a scan. */
    target: string
    title: string | null
    manual: boolean
  } | null
  next: { origin: AeroRadarWork['origin']; title: string | null }
  /** Why the next round does not start right now. */
  blocked: AeroRadarBlock | null
  /** The same for a round the owner starts by hand. */
  manualBlocked: AeroRadarBlock | null
  /** The same for a pilot, whatever its finding. */
  pilotBlocked: AeroRadarBlock | null
  today: { rounds: number; scans: number; autoDigs: number; boards: number; pilots: number }
  last: Pick<AeroRadarRound, 'at' | 'origin' | 'finding_count' | 'error'> | null
  /** The findings could not be read: nothing runs and the file is left alone. */
  treeError: string | null
  /** Something else went wrong while saving; cleared by the next success. */
  problem: string | null
  findings: AeroRadarCard[]
  reports: string[]
}

/** What an import from AeroFortress would add. Nothing changed yet. */
export type AeroRadarImportPlan = {
  id: string
  add: (Pick<AeroRadarFinding, 'id' | 'title' | 'lens' | 'depth' | 'decision'> & {
    pilot: boolean
  })[]
  /** Already here, so left as they are. */
  known: number
  /** Not findings this app can read. */
  invalid: number
  noRoom: number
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
  /** Starts writing an example project for this finding, or answers why it did not. */
  buildPilot: (id: string) => Promise<AeroRadarBlock | null>
  decidePilot: (args: {
    id: string
    decision: AeroRadarPilotDecision
    note: string
  }) => Promise<void>
  /** Opens the folder of its pilot in the file manager. */
  openPilot: (id: string) => Promise<void>
  /** Reads AeroFortress's findings; null when this computer has none. */
  previewImport: () => Promise<AeroRadarImportPlan | null>
  /** Adds what the plan showed; answers how many. */
  applyImport: (plan: string) => Promise<number>
  report: (day: string) => Promise<string>
  onChanged: (listener: () => void) => () => void
}
