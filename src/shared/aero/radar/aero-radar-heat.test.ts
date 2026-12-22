import { describe, expect, it } from 'vitest'
import { aeroRadarHeat, aeroRadarRanking } from './aero-radar-heat'
import { defaultAeroRadarSettings } from './aero-radar-settings'
import { newAeroRadarFinding, type AeroRadarBoard, type AeroRadarFinding } from './aero-radar-tree'

const goal = defaultAeroRadarSettings()
type Estimate = [
  low: number,
  high: number,
  months: number,
  hours: number,
  capital: number,
  complexity: number,
  evidence: number
]
const est = (estimate: Estimate, more: Partial<AeroRadarFinding> = {}) =>
  newAeroRadarFinding({
    id: 'x',
    title: 'x',
    confidence: 'medium',
    monthly_brl_low: estimate[0],
    monthly_brl_high: estimate[1],
    months_to_first_income: estimate[2],
    hours_per_week: estimate[3],
    capital_brl: estimate[4],
    complexity: estimate[5],
    evidence_strength: estimate[6],
    ...more
  })
const hot = (more: Partial<AeroRadarFinding> = {}) => est([2000, 3000, 1, 5, 100, 2, 4], more)
const heat = (finding: AeroRadarFinding) => aeroRadarHeat(finding, goal).heat
const board = (
  verdict: AeroRadarBoard['verdict'],
  [autonomy, saturation, user_effort, credential_barrier, legal_risk, demand]: number[]
): AeroRadarBoard => ({
  at: '',
  verdict,
  rationale: '',
  next_question: '',
  scores: { autonomy, saturation, user_effort, credential_barrier, legal_risk, demand },
  advisors: [],
  children_seen: 0
})
const reviewed = (verdict: AeroRadarBoard['verdict'], scores: number[]) =>
  heat(hot({ board: board(verdict, scores) }))

// The numbers are AeroFortress's own expectations (radar.rs).
describe('heat', () => {
  it('prefers a little money soon and keeps to the goal', () => {
    expect(heat(hot())).toBeCloseTo(36, 0)
    expect(heat(est([800, 1200, 1, 5, 100, 2, 3]))).toBeGreaterThan(
      heat(est([15_000, 25_000, 12, 5, 100, 2, 3]))
    )
    expect(heat(est([5000, 5000, 0, 0, 0, 1, 5]))).toBeCloseTo(95, 6)
    const value = (monthly: number) =>
      aeroRadarHeat(est([monthly, monthly, 0, 0, 0, 1, 5]), goal).value
    expect(value(0)).toBe(0)
    expect(value(5000)).toBeCloseTo(1, 9)
    expect(value(20_000)).toBeCloseTo(1.5, 9)
    expect(value(900_000)).toBeCloseTo(1.5, 9)
    expect(value(5000) / value(500)).toBeGreaterThan(3)
    expect(aeroRadarHeat(est([2000, 3000, 2, 20, 100, 2, 4]), goal).hours).toBeLessThan(0.2)
    expect(aeroRadarHeat(est([2000, 3000, 2, 5, 400, 2, 4]), goal).capital).toBe(1)
  })

  it('follows the decision of the owner over the board', () => {
    const decided = (decision: AeroRadarFinding['decision']) => heat(hot({ decision }))
    expect(decided('deeper') / decided('pending')).toBeCloseTo(1.25, 9)
    expect(decided('project') / decided('pending')).toBeCloseTo(1.5, 9)
    expect(decided('park') / decided('pending')).toBeCloseTo(0.4, 9)
    expect(decided('discard')).toBe(0)
    const killed = board('kill', [1, 5, 5, 5, 5, 1])
    expect(heat(hot({ board: killed }))).toBe(0)
    expect(heat(hot({ board: killed, decision: 'deeper' }))).toBe(decided('deeper'))
  })

  it('weighs the scores of the board, and a high legal risk is zero', () => {
    const open = reviewed('dig', [4, 2, 2, 1, 1, 4])
    expect(reviewed('dig', [5, 2, 1, 1, 1, 3])).toBeGreaterThan(
      reviewed('dig', [4, 5, 2, 1, 1, 4]) * 2
    )
    expect(reviewed('dig', [4, 2, 2, 5, 1, 4])).toBeLessThan(open * 0.4)
    expect(reviewed('dig', [4, 2, 5, 1, 1, 4])).toBeLessThan(open * 0.6)
    expect(reviewed('dig', [5, 2, 2, 1, 1, 4]) / reviewed('dig', [1, 2, 2, 1, 1, 4])).toBeCloseTo(
      1.4 / 0.6,
      9
    )
    expect(reviewed('dig', [4, 2, 2, 1, 2, 4]) / open).toBeCloseTo(0.9, 9)
    expect(reviewed('dig', [4, 2, 2, 1, 3, 4]) / open).toBeCloseTo(0.6, 9)
    expect([4, 5].map((legal) => reviewed('pilot', [5, 1, 1, 1, legal, 5]))).toEqual([0, 0])
    expect(reviewed('park', [4, 2, 2, 1, 1, 4]) / open).toBeCloseTo(0.4 / 1.2, 9)
    expect(reviewed('pilot', [4, 2, 2, 1, 1, 4]) / open).toBeCloseTo(1.5 / 1.2, 9)
  })

  it('gives a finding without figures a prior under the dig threshold', () => {
    const bare = newAeroRadarFinding({ id: 'x', title: 'x' })
    expect(aeroRadarHeat(bare, goal).estimated).toBe(false)
    expect(heat(bare)).toBeGreaterThan(0)
    expect(heat(bare)).toBeLessThan(10)
  })
})

it('ranks by heat, gives a tie to the older finding and drops the discarded', () => {
  const at = (day: number) => `2026-11-0${day}T10:00:00.000Z`
  const findings = [
    est([100, 200, 10, 5, 100, 4, 2], { id: 'cold', created_at: at(5) }),
    hot({ id: 'gone', decision: 'discard' }),
    hot({ id: 'tie-new', created_at: at(5) }),
    hot({ id: 'tie-old', created_at: at(3) }),
    hot({ id: 'hotter', decision: 'project', created_at: at(5) })
  ]
  expect(aeroRadarRanking({ findings, rounds: [] }, goal).map(([{ id }]) => id)).toEqual([
    'hotter',
    'tie-old',
    'tie-new',
    'cold'
  ])
})
