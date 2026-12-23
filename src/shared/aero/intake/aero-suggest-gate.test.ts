import { expect, test } from 'vitest'
import { decideAeroSuggest, type AeroSuggestInputs } from './aero-suggest-gate'

const now = 1_800_000_000_000
const reading = {
  known: true as const,
  usedPct: 40,
  resetsAt: now + 86_400_000,
  weekStartsAt: now - 6 * 86_400_000,
  accountId: 'account',
  sessionExhausted: false
}
const open: AeroSuggestInputs = {
  enabled: true,
  paused: false,
  stopped: false,
  grant: 'suggest',
  lookedToday: false,
  room: 3,
  budgetSet: true,
  reading,
  sessionPct: 10,
  window: { kind: 'free', ceiling: 80, until: now + 3_600_000 },
  weeklyReservePct: 20,
  busy: false,
  now
}

test('suggestions may look only while every gate is open, and each one refuses on its own', () => {
  expect(decideAeroSuggest(open)).toEqual({ code: 'ready' })
  const closed: [Partial<AeroSuggestInputs>, string][] = [
    [{ enabled: false }, 'off'],
    [{ paused: true }, 'paused'],
    [{ stopped: true }, 'stopped'],
    [{ grant: 'off' }, 'grant'],
    [{ grant: 'Suggest!' }, 'grant'],
    [{ policyProblem: { code: 'policy-changed' } }, 'policy-changed'],
    [{ lookedToday: true }, 'today'],
    [{ room: 0 }, 'room'],
    [{ budgetSet: false }, 'budget'],
    [{ reading: { known: false, reason: 'old' } }, 'usage'],
    [{ reading: { ...reading, resetsAt: now } }, 'usage'],
    [{ window: { kind: 'waiting-for-week', ceiling: null, until: now } }, 'week'],
    [{ window: { kind: 'ask', ceiling: null, until: now } }, 'ask'],
    [{ reading: { ...reading, usedPct: 79 } }, 'ceiling'],
    [{ window: { ...open.window, until: now + 60_000 } }, 'window'],
    [{ reading: { ...reading, sessionExhausted: true } }, 'session'],
    [{ sessionPct: 85 }, 'session'],
    [{ weeklyReservePct: 60 }, 'reserve'],
    [{ dollarProblem: 'spent' }, 'dollars'],
    [{ busy: true }, 'busy']
  ]
  expect(closed.map(([change]) => decideAeroSuggest({ ...open, ...change }).code)).toEqual(
    closed.map(([, code]) => code)
  )
})
