import type { AeroRadarSettings } from './aero-radar-settings'
import type { AeroRadarBoard, AeroRadarFinding, AeroRadarTree } from './aero-radar-tree'

export type AeroRadarGoal = Pick<
  AeroRadarSettings,
  'target_brl_month' | 'stretch_brl_month' | 'hours_week' | 'capital_brl' | 'prefer_fast'
>

/** Each factor of a finding's heat, so the page can say why it is hot. */
export type AeroRadarHeat = {
  /** False when the finding has no figures, and `heat` is a small neutral prior. */
  estimated: boolean
  value: number
  speed: number
  hours: number
  capital: number
  complexity: number
  proof: number
  decision: number
  board: number
  heat: number
}

const UNESTIMATED_HEAT = 8
const VERDICT = { kill: 0, park: 0.4, dig: 1.2, pilot: 1.5 }
const DECISION = { discard: 0, park: 0.4, pending: 1, deeper: 1.25, project: 1.5 }
const CONFIDENCE = { low: 0.9, medium: 0.95, high: 1 }
const LEGAL = [1, 0.9, 0.6, 0, 0]

/** An edited file can hold any number: it is pulled into a sane range before it is used. */
const within = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

/** The expected income: logarithmic up to 1 at the target, then up to 1.5 at the stretch goal. */
function valueScore(monthly: number, goal: AeroRadarGoal): number {
  const target = Math.max(1, goal.target_brl_month)
  const span = Math.max(target, goal.stretch_brl_month) - target
  if (monthly <= target) {
    return Math.log(1 + monthly / (target / 10)) / Math.log(11)
  }
  return span <= 0
    ? 1
    : 1 + (0.5 * Math.log(1 + Math.min(span, monthly - target) / (span / 10))) / Math.log(11)
}

const overFactor = (need: number, have: number, exponent: number): number =>
  need <= have ? 1 : within((Math.max(1, have) / need) ** exponent, 0.02, 1)

/** What the board's scores and verdict do to a heat; a legal risk of 4 or 5 is a hard zero. */
export function aeroRadarBoardFactor({ scores, verdict }: AeroRadarBoard): number {
  const over = (score: number) => within(Math.round(score), 1, 5) - 1
  return (
    (0.6 + 0.2 * over(scores.autonomy)) *
    (1 - 0.18 * over(scores.saturation)) *
    (1 - 0.12 * over(scores.user_effort)) *
    (1 - 0.18 * over(scores.credential_barrier)) *
    (0.8 + 0.1 * over(scores.demand)) *
    LEGAL[over(scores.legal_risk)] *
    VERDICT[verdict]
  )
}

/** How hot a finding is for the goal, 0 to about 150: 100 pays the target at once, without friction. */
export function aeroRadarHeat(finding: AeroRadarFinding, goal: AeroRadarGoal): AeroRadarHeat {
  const decision = DECISION[finding.decision]
  const confidence = CONFIDENCE[finding.confidence]
  // The board only advises: what the owner decided overrides it.
  const board =
    finding.board && finding.decision === 'pending' ? aeroRadarBoardFactor(finding.board) : 1
  if (finding.evidence_strength <= 0) {
    return {
      estimated: false,
      value: 0,
      speed: 1,
      hours: 1,
      capital: 1,
      complexity: 1,
      proof: confidence,
      decision,
      board,
      heat: UNESTIMATED_HEAT * confidence * decision * board
    }
  }
  const money = (value: number) => within(value, 0, 1e9)
  const value = valueScore(
    (money(finding.monthly_brl_low) + money(finding.monthly_brl_high)) / 2,
    goal
  )
  const speed =
    1 / (1 + within(finding.months_to_first_income, 0, 1200) / (goal.prefer_fast ? 2 : 6))
  const hours = overFactor(within(finding.hours_per_week, 0, 168), goal.hours_week, 1.5)
  const capital = overFactor(money(finding.capital_brl), goal.capital_brl, 0.8)
  const complexity = 1 - 0.12 * (within(finding.complexity || 3, 1, 5) - 1)
  const proof = (0.5 + (0.5 * (within(finding.evidence_strength, 1, 5) - 1)) / 4) * confidence
  return {
    estimated: true,
    value,
    speed,
    hours,
    capital,
    complexity,
    proof,
    decision,
    board,
    heat: 100 * value * speed * hours * capital * complexity * proof * decision * board
  }
}

export const aeroRadarTime = (iso: string): number => Date.parse(iso) || 0

/** The sort of every pick: the higher score, then the older finding. */
export function hottestFirst(
  a: readonly [AeroRadarFinding, number],
  b: readonly [AeroRadarFinding, number]
): number {
  return (
    b[1] - a[1] ||
    aeroRadarTime(a[0].created_at) - aeroRadarTime(b[0].created_at) ||
    (a[0].id < b[0].id ? -1 : 1)
  )
}

/** Every finding that was not discarded, hottest first. */
export function aeroRadarRanking(
  tree: AeroRadarTree,
  goal: AeroRadarGoal
): (readonly [AeroRadarFinding, number])[] {
  return tree.findings
    .filter((finding) => finding.decision !== 'discard')
    .map((finding) => [finding, aeroRadarHeat(finding, goal).heat] as const)
    .toSorted(hottestFirst)
}
