import { describe, expect, it } from 'vitest'
import {
  aeroRadarBoardCandidates,
  aeroRadarToday,
  mergeAeroRadarRounds,
  nextAeroRadarWork,
  pickAeroRadarAutoDig
} from './aero-radar-next-work'
import { defaultAeroRadarSettings, type AeroRadarSettings } from './aero-radar-settings'
import {
  aeroRadarChain,
  applyAeroRadarDig,
  isAeroRadarTreeFull,
  newAeroRadarFinding,
  trimAeroRadarTree,
  type AeroRadarFinding,
  type AeroRadarRound
} from './aero-radar-tree'

const NOW = new Date(2026, 10, 5, 12, 0)
const daysAgo = (days: number) => new Date(2026, 10, 5 - days, 11, 0).toISOString()
const settings = defaultAeroRadarSettings()
const finding = (id: string, more: Partial<AeroRadarFinding> = {}) =>
  newAeroRadarFinding({ id, title: id, created_at: daysAgo(0), ...more })
const hot = (id: string, more: Partial<AeroRadarFinding> = {}) =>
  finding(id, {
    confidence: 'medium',
    monthly_brl_low: 2000,
    monthly_brl_high: 3000,
    months_to_first_income: 1,
    hours_per_week: 5,
    capital_brl: 100,
    complexity: 2,
    evidence_strength: 4,
    ...more
  })
const board = (verdict: 'kill' | 'park' | 'dig' | 'pilot', children_seen = 0) => ({
  at: '',
  verdict,
  rationale: '',
  next_question: '',
  scores: {
    autonomy: 4,
    saturation: 2,
    user_effort: 2,
    credential_barrier: 1,
    legal_risk: 1,
    demand: 4
  },
  advisors: [],
  children_seen
})
const round = (
  kind: AeroRadarRound['kind'],
  at = daysAgo(0),
  more: Partial<AeroRadarRound> = {}
): AeroRadarRound => ({
  id: '',
  at,
  kind,
  origin: kind,
  target: '',
  finding_count: 0,
  cost_usd: null,
  error: '',
  manual: false,
  ...more
})
const autoDig = round('dig', daysAgo(0), { origin: 'auto-dig' })
const next = (
  findings: AeroRadarFinding[],
  rounds: AeroRadarRound[] = [],
  more: Partial<AeroRadarSettings> = {}
) => nextAeroRadarWork({ findings, rounds }, { ...settings, ...more }, NOW)

// The cases are AeroFortress's own (radar.rs).
describe('what comes next', () => {
  it('scans first and waits once the scans of the day are done', () => {
    expect(next([])).toEqual({ origin: 'scan' })
    expect(next([finding('tip')])).toEqual({ origin: 'scan' })
    expect(next([], [round('scan'), round('scan')])).toEqual({ origin: 'wait' })
    expect(next([], [round('scan', daysAgo(1)), round('scan')])).toEqual({ origin: 'news' })
  })

  it('digs where the owner asked, oldest first, then reviews and digs what is hot', () => {
    const asked = (id: string, days: number, explored: boolean) =>
      finding(id, { decision: 'deeper', created_at: daysAgo(days), explored })
    const idea = hot('hot')
    expect(next([asked('newer', 0, false), asked('older', 4, false), idea])).toEqual({
      origin: 'dig',
      target: 'older'
    })
    expect(next([asked('newer', 0, false), asked('older', 4, true), idea])).toEqual({
      origin: 'dig',
      target: 'newer'
    })
    expect(next([idea])).toEqual({ origin: 'board', target: 'hot' })
    const reviewed = hot('hot', { board: board('dig') })
    expect(next([reviewed])).toEqual({ origin: 'auto-dig', target: 'hot' })
    expect(next([hot('hot', { board: board('park') })])).toEqual({ origin: 'scan' })
    expect(next([reviewed], [autoDig, autoDig])).toEqual({ origin: 'scan' })
    expect(next([reviewed], [autoDig, autoDig], { auto_digs_per_day: 3 })).toEqual({
      origin: 'auto-dig',
      target: 'hot'
    })
    expect(next([reviewed], [], { auto_digs_per_day: 0 })).toEqual({ origin: 'scan' })
    const project = hot('hot', { decision: 'project' })
    expect(next([project], [], { board_reviews_per_day: 0 })).toEqual({
      origin: 'auto-dig',
      target: 'hot'
    })
  })

  it('never digs or reviews on its own what the owner parked', () => {
    const parked = hot('hot', { decision: 'park', board: board('dig') })
    expect(next([parked])).toEqual({ origin: 'scan' })
    expect(next([hot('hot', { decision: 'park' })])).toEqual({ origin: 'scan' })
  })

  it('alternates the news and the neighbours of what is hot every third scan', () => {
    const quiet = {
      auto_digs_per_day: 0,
      board_reviews_per_day: 0,
      scans_per_day: 24,
      rounds_per_day: 40
    }
    const after = (done: number) =>
      next(
        [hot('h')],
        Array.from({ length: done }, () => round('scan', daysAgo(1))),
        quiet
      ).origin
    const cycle = ['scan', 'scan', 'news', 'scan', 'scan', 'adjacent']
    expect(Array.from({ length: 12 }, (_, done) => after(done))).toEqual([...cycle, ...cycle])
    const failed = round('scan', daysAgo(1), { error: 'boom' })
    const done = round('scan', daysAgo(1))
    expect(next([hot('h')], [done, done, failed], quiet)).toEqual({ origin: 'news' })
  })

  it('gives the board its own cap, and a scan its turn after three reviews', () => {
    const review = (target: string, error = '') => round('board', daysAgo(0), { target, error })
    const ideas = [3000, 2500, 2000, 1500].map((money, index) =>
      hot(`f${index}`, { monthly_brl_low: money, monthly_brl_high: money })
    )
    const candidates = (findings: AeroRadarFinding[]) =>
      aeroRadarBoardCandidates({ findings, rounds: [] }, settings, 0).map(({ id }) => id)
    expect(candidates(ideas)).toEqual(['f0', 'f1', 'f2'])
    const [first, ...others] = ideas
    expect(candidates([{ ...first, board: board('dig') }, ...others])).toEqual(['f1', 'f2'])
    const kid = hot('kid', { parent: 'f0', depth: 1 })
    expect(candidates([{ ...first, board: board('dig') }, ...others, kid])).toContain('f0')
    expect(candidates([{ ...first, board: board('dig', 1) }, ...others, kid])).not.toContain('f0')
    const capped = { board_reviews_per_day: 2, auto_digs_per_day: 0 }
    expect(next(ideas, [review('a'), review('b', 'boom')], capped)).toEqual({ origin: 'scan' })
    expect(next(ideas, [review('f0', 'boom'), review('f0', 'boom')])).toEqual({
      origin: 'board',
      target: 'f1'
    })
    expect(next(ideas, [review('a'), review('b'), review('c')])).toEqual({ origin: 'scan' })
    const spent = [round('scan'), review('a')]
    expect(aeroRadarToday(spent, NOW)).toEqual({
      rounds: 1,
      scans: 1,
      autoDigs: 0,
      boards: 1,
      pilots: 0
    })
    expect(next(ideas, spent, { rounds_per_day: 1 }).origin).toBe('board')
  })

  it('leaves a well-dug branch for a slightly colder thin one, within the depth limit', () => {
    const dig = { board: board('dig') }
    const a = hot('a', { ...dig, explored: true })
    const b = hot('b', { ...dig, monthly_brl_low: 1800, monthly_brl_high: 2600 })
    const kids = ['a1', 'a2', 'a3'].map((id, index) =>
      hot(id, { ...dig, parent: 'a', depth: 1, monthly_brl_low: 2000 + index, explored: index < 2 })
    )
    const pick = (findings: AeroRadarFinding[], more: Partial<AeroRadarSettings> = {}) =>
      pickAeroRadarAutoDig({ findings, rounds: [] }, { ...settings, ...more })
    expect(pick([hot('a', dig), b])).toBe('a')
    expect(pick([a, b, ...kids])).toBe('b')
    const deep = hot('z', { ...dig, depth: 3 })
    expect([pick([deep], { max_depth: 3 }), pick([deep], { max_depth: 4 })]).toEqual([null, 'z'])
    expect(pick([hot('d', { ...dig, decision: 'deeper' })])).toBeNull()
  })
})

it('counts a round of this session even when the file forgets or backdates it', () => {
  const ran = round('scan', daysAgo(0), { id: 'r1' })
  const remembered = new Map([['r1', ran]])
  expect(mergeAeroRadarRounds([], remembered)).toEqual([ran])
  expect(mergeAeroRadarRounds([{ ...ran, at: daysAgo(3) }], remembered)).toEqual([ran])
})

describe('the tree', () => {
  it('keeps a dig only while it is wanted, and settles only the request it answered', () => {
    const child = finding('kid', { parent: 'a', depth: 1 })
    const dig = (parent: AeroRadarFinding, auto: boolean) => {
      const { tree, kept } = applyAeroRadarDig(
        { findings: [parent], rounds: [] },
        'a',
        't1',
        [child],
        auto
      )
      return [kept.length, tree.findings[0].explored]
    }
    expect(dig(finding('a', { decision: 'deeper', decided_at: 't1' }), false)).toEqual([1, true])
    expect(dig(finding('a', { decision: 'deeper', decided_at: 't2' }), false)).toEqual([1, false])
    expect(dig(finding('a', { decision: 'discard' }), false)).toEqual([0, false])
    expect(dig(finding('a'), true)).toEqual([1, true])
    expect(dig(finding('a', { decision: 'park' }), true)).toEqual([0, false])
    expect(dig(finding('a', { decision: 'deeper', decided_at: 't1' }), true)).toEqual([1, false])
  })

  it('walks a chain root first and ends on a cycle', () => {
    const chain = (parent: string) =>
      aeroRadarChain(
        {
          findings: [
            finding('a', { parent }),
            finding('b', { parent: 'a' }),
            finding('c', { parent: 'b' })
          ],
          rounds: []
        },
        'c'
      ).map(({ id }) => id)
    expect(chain('')).toEqual(['a', 'b', 'c'])
    expect(chain('c')).toEqual(['a', 'b', 'c'])
  })

  it('drops only old discarded findings past the cap, and is full without any', () => {
    const many = (count: number, decision: 'pending' | 'discard') =>
      Array.from({ length: count }, (_, index) => finding(`${decision}${index}`, { decision }))
    const tree = { findings: [...many(100, 'discard'), ...many(210, 'pending')], rounds: [] }
    const trimmed = trimAeroRadarTree(tree).findings.map(({ id }) => id)
    expect(trimmed).toHaveLength(300)
    expect([trimmed.includes('discard9'), trimmed.includes('discard10')]).toEqual([false, true])
    expect(isAeroRadarTreeFull(tree)).toBe(false)
    expect(isAeroRadarTreeFull({ findings: many(300, 'pending'), rounds: [] })).toBe(true)
  })
})
