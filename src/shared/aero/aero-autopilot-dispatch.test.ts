import { expect, test } from 'vitest'
import {
  decideAeroDispatch,
  pickAeroDispatchCard,
  type AeroDispatchCard,
  type AeroDispatchInputs
} from './aero-autopilot-dispatch'
import {
  aeroCheckList,
  decideAeroAutoMerge,
  type AeroAutoMergeFacts
} from './aero-autopilot-auto-merge'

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
  merging: false,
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
    [{ merging: true }, 'merging'],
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

const facts: AeroAutoMergeFacts = {
  state: 'OPEN',
  isDraft: false,
  sameDelivery: true,
  baseMoved: false,
  changesRequested: false,
  mergeable: 'MERGEABLE',
  mergeStateStatus: 'CLEAN',
  checks: [{ status: 'COMPLETED', conclusion: 'SUCCESS' }, { state: 'SUCCESS' }]
}
const rule: Parameters<typeof decideAeroAutoMerge>[1] = {
  requireCi: true,
  strategy: 'merge',
  waitedMs: 0,
  requiredChecks: [],
  timeoutMs: 60_000,
  wasReady: true,
  readyForMs: 60_000,
  previousChecks: null
}
const kind = (change: Partial<AeroAutoMergeFacts>, rules: Partial<typeof rule> = {}) =>
  decideAeroAutoMerge(
    { ...facts, ...change },
    // By default the previous look listed the same checks.
    { ...rule, previousChecks: aeroCheckList(change.checks ?? facts.checks), ...rules }
  ).kind
const done = (conclusion: string) => ({ status: 'COMPLETED', conclusion })

test('an automatic merge needs a check that ran and passed, never only skipped ones', () => {
  expect(kind({})).toBe('merge')
  expect(kind({ checks: [done('SUCCESS'), done('SKIPPED')] })).toBe('merge')
  for (const checks of [
    [],
    [done('SKIPPED')],
    [done('SKIPPED'), done('NEUTRAL')],
    [done('SUCCESS'), { status: 'IN_PROGRESS', conclusion: '' }],
    [{ state: 'PENDING' }]
  ]) {
    expect([checks, kind({ checks })]).toEqual([checks, 'wait'])
    expect(kind({ checks }, { waitedMs: 60_000 })).toBe('stop')
  }
  expect(kind({ checks: [] }, { requireCi: false })).toBe('merge')
  expect(kind({ checks: [{ status: 'IN_PROGRESS' }, done('FAILURE')] })).toBe('stop')
  expect(kind({ checks: [{ state: 'ERROR' }] })).toBe('stop')
})

test('a draft is made ready before its checks are waited for, unless something already says no', () => {
  const draft = { isDraft: true, mergeStateStatus: 'DRAFT' }
  const fresh = { wasReady: false }
  expect(kind({ ...draft, checks: [done('SKIPPED')] }, fresh)).toBe('ready')
  expect(kind({ ...draft, checks: [] }, fresh)).toBe('ready')
  expect(kind({ ...draft, checks: [done('FAILURE')] }, fresh)).toBe('stop')
  expect(kind({ ...draft, changesRequested: true }, fresh)).toBe('stop')
  // The checks of the draft are still the only ones listed right after it became ready.
  expect(kind({}, { readyForMs: 5_000 })).toBe('wait')
  expect(kind({}, { readyForMs: 60_000 })).toBe('merge')
  // A check that was not listed at the last look means that more may still come.
  const lint = { name: 'lint', ...done('SUCCESS') },
    e2e = { name: 'e2e', ...done('SUCCESS') }
  expect(kind({ checks: [lint, e2e] }, { previousChecks: aeroCheckList([lint]) })).toBe('wait')
  expect(kind({ checks: [lint] }, { requiredChecks: ['lint', 'e2e'] })).toBe('wait')
  expect(kind({ checks: [lint, e2e] }, { requiredChecks: ['lint', 'e2e'] })).toBe('merge')
  expect(kind({ checks: [lint] }, { requireCi: false, requiredChecks: ['e2e'] })).toBe('wait')
})

test('an automatic merge needs the verified commit, an unmoved base and no objection', () => {
  expect(kind({ sameDelivery: false })).toBe('stop')
  expect(kind({ state: 'MERGED', sameDelivery: false })).toBe('stop')
  expect(kind({ state: 'CLOSED' })).toBe('stop')
  expect(kind({ baseMoved: true })).toBe('stop')
  expect(kind({ changesRequested: true })).toBe('stop')
  expect(kind({ mergeable: 'CONFLICTING' })).toBe('stop')
  expect(kind({}, { strategy: 'squash' })).toBe('stop')
  expect(kind({ mergeable: 'UNKNOWN', mergeStateStatus: 'UNKNOWN' })).toBe('wait')
  expect(kind({ mergeStateStatus: 'BLOCKED' })).toBe('wait')
})
