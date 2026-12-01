import { expect, test } from 'vitest'
import { aeroCreditWindow } from './aero-credit-window'
import type { AeroAutonomyReading } from './aero-autonomy-control'

const instant = (day: number, hour: number, minute = 0) =>
  new Date(2026, 10, day, hour, minute).getTime()
const reset = instant(8, 4)
const reading: AeroAutonomyReading = {
  known: true,
  accountId: 'owner',
  usedPct: 0,
  resetsAt: reset,
  sessionExhausted: false
}
function windowAt(now: number, overrides: Partial<Parameters<typeof aeroCreditWindow>[0]> = {}) {
  return aeroCreditWindow({
    now,
    reading,
    weeklyPct: 60,
    freePct: 100,
    ownerActivityAt: instant(2, 12),
    approvedUntil: null,
    ...overrides
  })
}

test('credit authorization respects local boundaries and never crosses the quota reset', () => {
  expect(windowAt(instant(2, 21, 59)).kind).toBe('ask')
  expect(windowAt(instant(2, 22))).toEqual({ kind: 'paced', ceiling: 20, until: instant(3, 8) })
  expect(windowAt(instant(3, 7, 59)).ceiling).toBe(20)
  expect(windowAt(instant(3, 8)).kind).toBe('ask')
  expect(windowAt(instant(3, 22)).ceiling).toBe(40)
  expect(windowAt(instant(5, 22)).ceiling).toBe(60)
  expect(windowAt(instant(6, 16, 59)).kind).toBe('ask')
  expect(windowAt(instant(6, 17))).toEqual({ kind: 'free', ceiling: 100, until: reset })
  expect(windowAt(instant(8, 3, 59)).ceiling).toBe(100)
  expect(windowAt(reset).kind).toBe('unknown')
  expect(
    windowAt(instant(6, 17), { reading: { ...reading, resetsAt: instant(6, 18) } }).until
  ).toBe(instant(6, 18))
  expect(windowAt(instant(3, 12), { approvedUntil: instant(3, 13) })).toEqual({
    kind: 'approved',
    ceiling: 60,
    until: instant(3, 13)
  })
  expect(windowAt(instant(3, 13), { approvedUntil: instant(3, 13) }).kind).toBe('ask')
  expect(windowAt(instant(6, 17), { ownerActivityAt: null }).kind).toBe('waiting-for-week')
  expect(windowAt(instant(6, 17), { ownerActivityAt: reset - 7 * 86400000 - 1 }).kind).toBe(
    'waiting-for-week'
  )
  expect(windowAt(instant(6, 17), { ownerActivityAt: instant(7, 12) }).kind).toBe(
    'waiting-for-week'
  )
})
