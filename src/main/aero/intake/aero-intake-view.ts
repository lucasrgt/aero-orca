import { aeroAutonomyCeiling, aeroAutonomyWindow } from '../../../shared/aero/aero-autonomy-control'
import type { AeroAutonomySnapshot } from '../../../shared/aero/aero-autonomy-panel'
import { slugifyAeroKanban } from '../../../shared/aero/aero-kanban-identifiers'
import { aeroLocalDay, isAeroDayTaken } from '../../../shared/aero/intake/aero-daily-report'
import {
  decideAeroSuggest,
  type AeroSuggestReason
} from '../../../shared/aero/intake/aero-suggest-gate'
import { aeroSuggestionRoom } from '../../../shared/aero/intake/aero-suggest-plan'
import { aeroAutonomyRepoKey } from '../autonomy/aero-policy-pins'
import { assertAeroSpendAllowed } from '../autonomy/aero-spend-ledger'
import type { AeroUnattendedUsage } from '../autonomy/aero-unattended-claude'
import { isAnyAeroAutopilotRunActive } from '../autopilot/aero-autopilot-run-control'
import { isAeroAutopilotSlotHeld } from '../autopilot/aero-autopilot-run-store'
import { readAeroIntakeBoard, type AeroIntakeBoardCard } from './aero-intake-board'
import { readAeroIntakePolicy, type AeroIntakePolicy } from './aero-intake-policy'
import { readAeroIntake } from './aero-intake-store'

export type AeroIntakeSources = {
  dataDirectory: string
  now: () => number
  readSnapshot: (root: string) => Promise<AeroAutonomySnapshot>
}
/** The look under way asks its gates again: it holds the run slot, and maybe today's claim. */
export type AeroOwnLook = { usage?: AeroUnattendedUsage; claimed: boolean }

export type AeroIntakeView = {
  reason: AeroSuggestReason
  snapshot: AeroAutonomySnapshot
  intake: AeroIntakePolicy
  board: string
  cards: AeroIntakeBoardCard[]
  dismissed: string[]
  room: number
}

/** A run is active, or left its slot behind; an unreadable slot counts as held. */
export const isAeroRunInTheWay = async (dataDirectory: string): Promise<boolean> =>
  isAnyAeroAutopilotRunActive() || (await isAeroAutopilotSlotHeld(dataDirectory).catch(() => true))

/** Reads everything one decision about a project needs and decides; spends nothing. */
export async function readAeroIntakeView(
  { dataDirectory, now, readSnapshot }: AeroIntakeSources,
  root: string,
  own?: AeroOwnLook
): Promise<AeroIntakeView> {
  const key = aeroAutonomyRepoKey(root),
    at = now()
  const [state, snapshot, intake] = await Promise.all([
    readAeroIntake(dataDirectory),
    readSnapshot(root),
    readAeroIntakePolicy(root)
  ])
  const { control } = snapshot,
    { policy } = intake,
    board = slugifyAeroKanban(policy.board),
    day = aeroLocalDay(at),
    cards = await readAeroIntakeBoard(root, board),
    usage = own?.usage ?? { reading: snapshot.reading, sessionPct: snapshot.sessionPct ?? null }
  const dollarProblem = await assertAeroSpendAllowed(dataDirectory, {
    surface: 'suggest',
    key
  }).then(
    () => undefined,
    (error: unknown) => (error instanceof Error ? error.message : String(error))
  )
  const madeToday = state.made.filter((made) => made.repo === key && made.day === day).length
  const room = aeroSuggestionRoom(policy.suggest.max_per_day, madeToday, cards)
  const reason = decideAeroSuggest({
    enabled: state.suggest[key] === true,
    paused: snapshot.paused === true,
    stopped: control.stop.engaged,
    grant: snapshot.grant,
    ...(intake.problem ? { policyProblem: intake.problem } : {}),
    lookedToday: !own?.claimed && isAeroDayTaken(state.days[key], at),
    room,
    budgetSet: aeroAutonomyCeiling(control.budget, at) !== null,
    ...usage,
    window: aeroAutonomyWindow(control, usage.reading, at),
    weeklyReservePct: policy.weekly_reserve_pct,
    ...(dollarProblem === undefined ? {} : { dollarProblem }),
    busy: !own && (await isAeroRunInTheWay(dataDirectory)),
    now: at
  })
  return { reason, snapshot, intake, board, cards, dismissed: state.dismissed[key] ?? [], room }
}
