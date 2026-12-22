import type { AeroCreditWindow } from './aero-credit-window'
import type { AeroKnowledgeReturns } from './aero-knowledge-returns'
import type { AeroDecisionInbox, AeroDecisionInput } from './aero-decisions'
import type {
  AeroAutonomyControl,
  AeroAutonomyLevel,
  AeroAutonomyReading
} from './aero-autonomy-control'

export type AeroAutonomyChange =
  | { action: 'free-budget'; pct: number; note: string }
  | { action: 'work-block'; until: number | null; note: string }
  | { action: 'grant'; level: AeroAutonomyLevel; note: string }
  | { action: 'stop'; engaged: boolean; note: string }
  | { action: 'budget'; pct: number | null; note: string }
  | { action: 'temporary'; cap: { pct: number; until: number } | null; note: string }
  | { action: 'report-only'; enabled: boolean; note: string }
export type AeroAutonomySnapshot = {
  pace?: { at: number; ceiling: number | null }[]
  freeCeiling?: number
  control: AeroAutonomyControl
  grant: AeroAutonomyLevel
  reading: AeroAutonomyReading
  decision: {
    window: AeroCreditWindow
    allowed: boolean
    authorized: boolean
    level: AeroAutonomyLevel
    ceiling: number | null
    reserve: number | null
    used: number | null
    reasons: string[]
  }
}
export type AeroAutonomyPanelApi = {
  get: (args: { path?: string; refresh?: boolean }) => Promise<AeroAutonomySnapshot>
  /** Whether the notes put into each chat of the project get used. */
  knowledgeReturns: (args: { path: string }) => Promise<AeroKnowledgeReturns>
  change: (args: { path?: string; change: AeroAutonomyChange }) => Promise<AeroAutonomySnapshot>
  decisions: (args: { path: string }) => Promise<AeroDecisionInbox>
  decide: (args: { path: string; decision: AeroDecisionInput }) => Promise<AeroDecisionInbox>
  reopenDecision: (args: { path: string; id: string }) => Promise<AeroDecisionInbox>
}
