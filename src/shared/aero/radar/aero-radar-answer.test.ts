import { describe, expect, it } from 'vitest'
import {
  parseAeroRadarBoard,
  parseAeroRadarFindings,
  readAeroRadarReply
} from './aero-radar-answer'
import { isRadarUrl } from './aero-radar-text'

const identity = { parent: 'p', depth: 2, origin: 'scan', now: 't', id: () => 'id' }
const parse = (findings: unknown[], known: string[] = []) =>
  parseAeroRadarFindings({ findings }, { oneOf: ['content', 'science'] }, known, identity)

// The cases are AeroFortress's own (radar.rs), plus hidden characters.
describe('findings', () => {
  it('drops what is not wanted and cuts the rest', () => {
    const got = parse(
      [
        {
          lens: 'Content',
          title: '  Faceless   shorts  ',
          confidence: 'HIGH',
          sources: [
            { title: 'a', url: 'https://a.test/x' },
            { title: 'b', url: 'javascript:alert(1)' },
            { title: 'c', url: 'ftp://c' },
            { title: 'd', url: 'http://d.test' },
            { title: 'e', url: 'https://has space.test' }
          ]
        },
        { lens: 'geo-arbitrage', title: 'Not enabled' },
        { lens: 'science', title: '' },
        { lens: 'science', title: 'faceless SHORTS' },
        { lens: 'science', title: 'Already known' },
        { lens: 'science', title: 'x'.repeat(500), summary: 'y'.repeat(5000), confidence: 'sure' },
        'not a finding'
      ],
      ['already KNOWN']
    )
    expect(got.map(({ title, lens, confidence }) => [title, lens, confidence])).toEqual([
      ['Faceless shorts', 'content', 'high'],
      ['x'.repeat(140), 'science', 'low']
    ])
    expect(got[0].sources.map(({ url }) => url)).toEqual(['https://a.test/x', 'http://d.test'])
    expect(got[1].summary).toHaveLength(1200)
  })

  it('takes out control, direction and invisible characters', () => {
    const [found] = parse([
      {
        lens: 'content',
        title: 'pay\u202Efdp\u0007 now',
        summary: 'a\u2066b\u{E0041}\u200B\u2060\u00AD\u3164\u034F\u{E0100}\nc'
      }
    ])
    expect([found.title, found.summary]).toEqual(['payfdp now', 'ab\nc'])
  })

  it('clamps the estimates', () => {
    const figures = (item: object) => {
      const [f] = parse([{ lens: 'content', title: 't', ...item }])
      return [
        f.monthly_brl_low,
        f.monthly_brl_high,
        f.months_to_first_income,
        f.hours_per_week,
        f.capital_brl,
        f.complexity,
        f.evidence_strength
      ]
    }
    expect(
      figures({
        monthly_brl_low: 800,
        monthly_brl_high: 1500.4,
        months_to_first_income: 1.26,
        hours_per_week: 5,
        capital_brl: 120,
        complexity: 2,
        evidence_strength: 4
      })
    ).toEqual([800, 1500, 1.3, 5, 120, 2, 4])
    expect(
      figures({
        monthly_brl_low: 9_000_000_000,
        monthly_brl_high: -50,
        months_to_first_income: -3,
        hours_per_week: 9999,
        capital_brl: -1,
        complexity: 9,
        evidence_strength: 0
      })
    ).toEqual([0, 1_000_000, 0, 168, 0, 5, 1])
    expect(
      figures({
        monthly_brl_low: '300',
        monthly_brl_high: 'n/a',
        complexity: 0,
        evidence_strength: 3
      })
    ).toEqual([300, 300, 12, 0, 0, 1, 3])
    expect(figures({}).at(-1)).toBe(0)
  })

  it('gives a dig the lens of its parent and at most five findings', () => {
    const findings = Array.from({ length: 9 }, (_, index) => ({ lens: 'any', title: `t${index}` }))
    const dug = parseAeroRadarFindings({ findings }, { always: 'science' }, [], identity)
    expect(dug.map(({ lens, parent, depth }) => [lens, parent, depth])).toEqual(
      Array.from({ length: 5 }, () => ['science', 'p', 2])
    )
  })
})

it('accepts web addresses only', () => {
  const urls = [
    'https://a.test',
    'HTTP://A.TEST/x?y=1',
    '',
    'javascript:alert(1)',
    'file:///c:/x',
    'data:text/html,x',
    'https://',
    '//a.test',
    'https://a b',
    'https://a.test/\u202Egpj.exe',
    'https://a\u200B.test'
  ]
  expect(urls.filter(isRadarUrl)).toEqual(['https://a.test', 'HTTP://A.TEST/x?y=1'])
})

describe('the board', () => {
  const ethics = [{ role: 'Ethics & Legal', take: 'reviewed' }]
  const review = (answer: object) => parseAeroRadarBoard(answer, 't', 3)

  it('reads roles, clamps scores and keeps one take each', () => {
    const board = review({
      advisors: [
        ...ethics,
        { role: 'investor', take: 'pays fast' },
        { role: 'ai/automation lead', take: 'an agent can run it' },
        { role: 'investor', take: 'dropped' },
        { role: 'market skeptic', take: 'x'.repeat(2000) },
        { role: 'plumber', take: 'unknown' },
        { role: 'operator', take: '' }
      ],
      scores: {
        autonomy: 9,
        saturation: 0,
        user_effort: '4',
        credential_barrier: 2.6,
        legal_risk: 1,
        demand: 5
      },
      verdict: ' Pilot ',
      rationale: '  a   paragraph\nof words '
    })
    expect(board?.verdict).toBe('pilot')
    expect(board?.rationale).toBe('a paragraph of words')
    expect(board?.scores).toEqual({
      autonomy: 5,
      saturation: 1,
      user_effort: 4,
      credential_barrier: 3,
      legal_risk: 1,
      demand: 5
    })
    expect(board?.advisors.map(({ role, take }) => [role, take.length])).toEqual([
      ['investor', 9],
      ['market_skeptic', 600],
      ['ai_lead', 19],
      ['ethics_legal', 8]
    ])
  })

  it('kills what the ethics advisor did not clear, also when the answer leaves it out', () => {
    const verdict = (said: string, scores: object, advisors: object[] = ethics) =>
      review({ verdict: said, scores, advisors })?.verdict
    expect(verdict('pilot', { legal_risk: 4 })).toBe('kill')
    expect(verdict('dig', { legal_risk: 5 })).toBe('kill')
    expect(verdict('park', { legal_risk: 5 })).toBe('park')
    expect(verdict('dig', { legal_risk: 3 })).toBe('dig')
    expect(verdict('pilot', {})).toBe('kill')
    expect(verdict('dig', { legal_risk: 'low' })).toBe('kill')
    expect(verdict('pilot', { legal_risk: 1 }, [{ role: 'investor', take: 'pays' }])).toBe('kill')
  })

  it('is no review without a verdict and scores', () => {
    const answers = [{ scores: {}, verdict: 'maybe' }, { verdict: 'dig' }, { scores: {} }]
    expect(answers.map(review)).toEqual([null, null, null])
  })
})

it('reads the answer and the cost from what the CLI printed', () => {
  const read = (envelope: object) => readAeroRadarReply(JSON.stringify(envelope))
  expect(read({ result: '{"findings": []}', total_cost_usd: 0.42 })).toEqual({
    ok: true,
    answer: { findings: [] },
    costUsd: 0.42
  })
  expect(read({ result: 'Here:\n{"findings": [1]}\nDone.' })).toMatchObject({
    answer: { findings: [1] }
  })
  expect(read({ result: '', structured_output: { findings: [2] } })).toMatchObject({
    answer: { findings: [2] }
  })
  expect(read({ result: 'no json here' })).toMatchObject({ ok: false })
  expect(read({ result: '[1,2]' })).toMatchObject({ ok: false })
  expect(read({ is_error: true, result: 'limit\u0000 reached' })).toEqual({
    ok: false,
    error: 'limit reached',
    costUsd: null
  })
  expect(readAeroRadarReply('not json')).toBeNull()
})
