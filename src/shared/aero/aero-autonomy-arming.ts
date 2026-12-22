import type { AeroAutonomyLevel } from './aero-autonomy-control'
import type { AeroDispatchLimits } from './aero-autopilot-dispatch'
import type { AeroOpenerSchedule } from './aero-window-opener'

export type AeroArmingPolicy =
  | { state: 'missing' | 'invalid' }
  | {
      state: 'valid'
      level: string
      build: string
      test: string
      requireCi: boolean
      requiredChecks: string[]
      protectedPaths: string[]
    }

export type AeroArmingProject = {
  path: string
  level: AeroAutonomyLevel
  /** The limits of each automatic run, or null when cards run only when approved. */
  limits: AeroDispatchLimits | null
  /** The personal authorization and the policy both allow a merge nobody approves. */
  merges: boolean
  policy: AeroArmingPolicy
  /** The knowledge curator reads finished chats of this project by itself. */
  curator: boolean
  /** Titles of the cards that could start by themselves. */
  cards: string[]
}

/** The saved proposal, exactly as one click would put it in force. */
export type AeroArming = {
  /** False once resumed, or when nothing saved lets the app work by itself. */
  waiting: boolean
  /** Names what is shown; resuming is refused when anything in it changed. */
  digest: string
  stopped: boolean
  weeklyPct: number | null
  temporary: { pct: number; until: number } | null
  freePct: number
  approvedUntil: number | null
  opener: { schedule: AeroOpenerSchedule; account: string } | null
  projects: AeroArmingProject[]
}
