import { expect, test } from 'vitest'
import {
  decideAeroDispatch,
  pickAeroDispatchCard,
  type AeroDispatchCard,
  type AeroDispatchInputs
} from './aero-autopilot-dispatch'
import { decideAeroAutoMerge, type AeroAutoMergeFacts } from './aero-autopilot-auto-merge'

const NOW = 1_800_000_000_000
const card = (id: string, priority = '', skip?: AeroDispatchCard['skip']): AeroDispatchCard => ({
  id,
  title: id,
  priority,
  fingerprint: id,
  ...(skip ? { skip } : {})
})
const known = {
  known: true as const,
  usedPct: 30,
  resetsAt: NOW + 86_400_000,
  weekStartsAt: NOW - 86_400_000,
  accountId: 'account',
  sessionExhausted: false
}
const open: AeroDispatchInputs = {
  enabled: true,
  limits: { maxMinutes: 60, maxBudgetUsd: 2 },
  stopped: false,
  granted: true,
  checksConfigured: true,
  budgetSet: true,
  window: { kind: 'paced', ceiling: 60, until: NOW + 60 * 60_000 },
  reading: known,
  sessionPct: 84,
  admission: { allowed: true, reasons: [] },
  runActive: false,
  slotHeld: false,
  runsToday: 3,
  dailyRuns: 4,
  weeklyReservePct: 20,
  cards: [card('a')],
  now: NOW
}

test('every gate refuses on its own and names itself', () => {
  expect(decideAeroDispatch(open)).toMatchObject({ card: { id: 'a' }, reason: { code: 'ready' } })
  const refusals: [Partial<AeroDispatchInputs>, string][] = [
    [{ enabled: false }, 'off'],
    [{ stopped: true }, 'stopped'],
    [{ granted: false }, 'grant'],
    [{ policyProblem: { code: 'policy-missing' } }, 'policy-missing'],
    [{ checksConfigured: false }, 'checks'],
    [{ budgetSet: false }, 'budget'],
    [{ reading: { known: false, reason: 'Claude usage is stale' } }, 'usage'],
    [{ window: { kind: 'unknown', ceiling: null, until: NOW } }, 'usage'],
    [{ window: { kind: 'waiting-for-week', ceiling: null, until: NOW } }, 'week'],
    [{ window: { kind: 'ask', ceiling: null, until: NOW } }, 'ask'],
    [{ window: { ...open.window, ceiling: 31.9 } }, 'ceiling'],
    [{ window: { ...open.window, until: NOW + 60 * 60_000 - 1 } }, 'window'],
    [{ sessionPct: 85 }, 'session'],
    [{ reading: { ...known, sessionExhausted: true } }, 'session'],
    [{ runActive: true }, 'busy'],
    [{ slotHeld: true }, 'interrupted'],
    [{ runsToday: null }, 'history'],
    [{ runsToday: 4 }, 'daily'],
    [{ weeklyReservePct: 70 }, 'reserve'],
    [{ admission: { allowed: false, reasons: ['No'] } }, 'refused'],
    [{ cards: null }, 'board'],
    [{ cards: [] }, 'empty'],
    [{ cards: [card('a', 'urgent', 'ran')] }, 'cards']
  ]
  for (const [change, code] of refusals) {
    const decision = decideAeroDispatch({ ...open, ...change })
    expect([code, decision.reason.code, decision.card]).toEqual([code, code, undefined])
  }
})

test('the highest priority wins, then the earliest card, and skipped cards never do', () => {
  const cards = [
    card('none'),
    card('blocked', 'urgent', 'blocked'),
    card('first', 'High'),
    card('second', 'high')
  ]
  expect(pickAeroDispatchCard(cards).card?.id).toBe('first')
})

test('an automatic merge needs the verified commit on an unmoved base with every check passed', () => {
  const facts: AeroAutoMergeFacts = {
    state: 'OPEN',
    sameDelivery: true,
    baseMoved: false,
    mergeable: 'MERGEABLE',
    checks: [{ status: 'COMPLETED', conclusion: 'SUCCESS' }, { state: 'SUCCESS' }]
  }
  const rule = { requireCi: true, strategy: 'merge', waitedMs: 0, timeoutMs: 60_000 }
  const kind = (change: Partial<AeroAutoMergeFacts>, rules: Partial<typeof rule> = {}) =>
    decideAeroAutoMerge({ ...facts, ...change }, { ...rule, ...rules }).kind
  expect(kind({})).toBe('merge')
  expect(kind({ checks: [] })).toBe('wait')
  expect(kind({ checks: [] }, { requireCi: false })).toBe('merge')
  expect(kind({ checks: [{ status: 'IN_PROGRESS' }] })).toBe('wait')
  expect(kind({ checks: [{ status: 'IN_PROGRESS' }] }, { waitedMs: 60_000 })).toBe('stop')
  expect(
    kind({ checks: [{ status: 'IN_PROGRESS' }, { status: 'COMPLETED', conclusion: 'FAILURE' }] })
  ).toBe('stop')
  expect(kind({ checks: [{ state: 'ERROR' }] })).toBe('stop')
  expect(kind({ sameDelivery: false })).toBe('stop')
  expect(kind({ state: 'MERGED', sameDelivery: false })).toBe('stop')
  expect(kind({ state: 'CLOSED' })).toBe('stop')
  expect(kind({ baseMoved: true })).toBe('stop')
  expect(kind({ mergeable: 'CONFLICTING' })).toBe('stop')
  expect(kind({}, { strategy: 'squash' })).toBe('stop')
})
