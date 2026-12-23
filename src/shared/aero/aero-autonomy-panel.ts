import type {
  AeroCardApproval,
  AeroDispatchChange,
  AeroDispatchStatus
} from './aero-autopilot-dispatch'
import type { AeroOpenerChange, AeroOpenerStatus } from './aero-window-opener'
import type { AeroArming } from './aero-autonomy-arming'
import type { AeroCreditWindow } from './aero-credit-window'
import type { AeroIntakePanelApi } from './intake/aero-intake-panel'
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
  /** The app started and the owner has not resumed unattended work yet; `control` allows nothing. */
  paused?: boolean
  grant: AeroAutonomyLevel
  reading: AeroAutonomyReading
  /** Usage of the 5-hour window in the same reading, when it has one. */
  sessionPct?: number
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
export type AeroOrderedProject = { path: string; name: string }
export type AeroAutonomyPanelApi = AeroIntakePanelApi & {
  get: (args: { path?: string; refresh?: boolean }) => Promise<AeroAutonomySnapshot>
  /** Whether the notes put into each chat of the project get used. */
  knowledgeReturns: (args: { path: string }) => Promise<AeroKnowledgeReturns>
  change: (args: { path?: string; change: AeroAutonomyChange }) => Promise<AeroAutonomySnapshot>
  decisions: (args: { path: string }) => Promise<AeroDecisionInbox>
  decide: (args: { path: string; decision: AeroDecisionInput }) => Promise<AeroDecisionInbox>
  dispatch: (args: { path: string }) => Promise<AeroDispatchStatus>
  setDispatch: (args: { path: string; change: AeroDispatchChange }) => Promise<AeroDispatchStatus>
  opener: () => Promise<AeroOpenerStatus>
  setOpener: (change: AeroOpenerChange) => Promise<AeroOpenerStatus>
  arming: () => Promise<AeroArming>
  arm: (args: { digest: string }) => Promise<AeroArming>
  acceptPolicy: (args: { path: string; digest: string }) => Promise<AeroDispatchStatus>
  confirmCards: (args: { path: string; cards: AeroCardApproval[] }) => Promise<AeroDispatchStatus>
  /** The local projects Autopilot may work on, the one that goes first at the top. */
  projectOrder: () => Promise<AeroOrderedProject[]>
  setProjectOrder: (args: { paths: string[] }) => Promise<AeroOrderedProject[]>
  reopenDecision: (args: { path: string; id: string }) => Promise<AeroDecisionInbox>
}
