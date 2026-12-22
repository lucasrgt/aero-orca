import type { AeroAutonomyLevel } from './aero-autonomy-control'
import type { AeroDispatchLimits } from './aero-autopilot-dispatch'
import type { AeroFact } from './aero-facts'
import type { AeroSpendCaps } from './aero-spend'
import type { AeroOpenerSchedule } from './aero-window-opener'

export type AeroArmingPolicy =
  | { state: 'missing' | 'invalid' }
  | {
      state: 'valid'
      level: string
      /** Every setting of the policy, also those left at their default. */
      facts: AeroFact[]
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
  /** Autopilot looks for work here once a day and suggests cards. */
  suggests: boolean
  /** Titles of the ready cards. Resuming starts none: each waits for the owner to confirm its text. */
  cards: string[]
  /** What differs from the last review: `level`, `limits`, `curator`, `suggests`, `policy` or a policy setting. */
  changed: string[]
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
  spendCaps: AeroSpendCaps
  /** When today's dollar count was started again; null when it counts from midnight. */
  spendResetAt: number | null
  opener: { schedule: AeroOpenerSchedule; account: string } | null
  projects: AeroArmingProject[]
  /** What differs from the last review outside the projects, by its name here; null when there was none. */
  changed: string[] | null
}
