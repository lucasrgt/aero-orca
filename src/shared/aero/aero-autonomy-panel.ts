import type {
  AeroAutonomyControl,
  AeroAutonomyLevel,
  AeroAutonomyReading
} from './aero-autonomy-control'

export type AeroAutonomyChange =
  | { action: 'grant'; level: AeroAutonomyLevel; note: string }
  | { action: 'stop'; engaged: boolean; note: string }
  | { action: 'budget'; pct: number | null; note: string }
  | { action: 'temporary'; cap: { pct: number; until: number } | null; note: string }
export type AeroAutonomySnapshot = {
  control: AeroAutonomyControl
  grant: AeroAutonomyLevel
  reading: AeroAutonomyReading
  decision: {
    allowed: boolean
    level: AeroAutonomyLevel
    ceiling: number | null
    reserve: number | null
    used: number | null
    reasons: string[]
  }
}
export type AeroAutonomyPanelApi = {
  get: (args: { path?: string; refresh?: boolean }) => Promise<AeroAutonomySnapshot>
  change: (args: { path?: string; change: AeroAutonomyChange }) => Promise<AeroAutonomySnapshot>
}
