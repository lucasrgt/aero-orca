import { expect, test } from 'vitest'
import {
  aeroClaudeWeeklyReading,
  decideAeroAutonomyStart,
  defaultAeroAutonomyControl,
  type AeroAutonomyControl
} from './aero-autonomy-control'
import type { ProviderRateLimits } from '../agent-usage/rate-limits/rate-limit-types'

const NOW = Date.UTC(2026, 11, 1, 12)

function limits(
  usedPercent: number,
  overrides: Partial<ProviderRateLimits> = {}
): ProviderRateLimits {
  return {
    provider: 'claude',
    session: null,
    weekly: {
      usedPercent,
      windowMinutes: 10080,
      resetsAt: NOW + 86_400_000,
      resetDescription: null
    },
    status: 'ok',
    updatedAt: NOW - 60_000,
    error: null,
    usageMetadata: {
      readingAccount: { accountId: 'bound', runtime: 'host', wslDistro: null },
      authProvenance: 'profile:bound'
    },
    ...overrides
  }
}

function decide(control: AeroAutonomyControl, reading: ProviderRateLimits, policyLevel = 'merge') {
  return decideAeroAutonomyStart({
    control,
    policyLevel,
    repoKey: 'repo',
    cardCap: 'pr',
    reading: aeroClaudeWeeklyReading(reading, NOW, 'bound'),
    now: NOW
  })
}

test('runs spend only below the ceiling of a fresh weekly reading from the bound account', () => {
  const control = defaultAeroAutonomyControl()
  expect(decide(control, limits(0))).toMatchObject({ allowed: false, authorized: false })
  control.grants.repo = 'deploy'
  control.budget.weeklyPct = 100
  control.credit = {
    freePct: 100,
    approvedUntil: NOW + 60_000,
    approvedAccount: 'bound',
    approvedReset: NOW + 86_400_000,
    ownerActivity: { bound: NOW - 60_000 }
  }
  expect(decide(control, limits(99.9))).toMatchObject({ allowed: true, level: 'pr', reserve: 0 })
  expect(decide(control, limits(100))).toMatchObject({ allowed: false, authorized: true })
  expect(decide(control, limits(10), 'suggest')).toMatchObject({
    allowed: false,
    authorized: false
  })
  control.budget.weeklyPct = 50
  expect(decide(control, limits(49.9))).toMatchObject({ allowed: true, reserve: 50 })
  expect(decide(control, limits(50)).allowed).toBe(false)
  control.budget.temporary = { pct: 80, until: NOW + 1 }
  expect(decide(control, limits(70)).allowed).toBe(true)
  control.budget.temporary.until = NOW
  expect(decide(control, limits(70)).allowed).toBe(false)
  for (const unknown of [
    limits(1, { updatedAt: NOW - 16 * 60_000 }),
    limits(1, { status: 'error' }),
    limits(1, { usageMetadata: { authProvenance: 'system' } }),
    limits(1, {
      usageMetadata: {
        readingAccount: { accountId: 'other', runtime: 'host', wslDistro: null },
        authProvenance: 'profile:other'
      }
    }),
    limits(1, {
      weekly: { usedPercent: 1, windowMinutes: 300, resetsAt: NOW + 1, resetDescription: null }
    }),
    limits(1, {
      session: { usedPercent: 100, windowMinutes: 300, resetsAt: NOW + 1, resetDescription: null }
    })
  ]) {
    expect(decide(control, unknown).allowed).toBe(false)
  }
  expect(aeroClaudeWeeklyReading(limits(1), NOW, { key: 'system-key', system: true }).known).toBe(
    false
  )
})

test('a System default reading never accepts a saved account or a WSL login', () => {
  const known = (
    accountId: string | null,
    runtime: 'host' | 'wsl' = 'host',
    authProvenance = 'system'
  ) =>
    aeroClaudeWeeklyReading(
      limits(1, {
        usageMetadata: {
          authProvenance,
          readingAccount: { accountId, runtime, wslDistro: runtime === 'wsl' ? 'Ubuntu' : null }
        }
      }),
      NOW,
      { key: 'system-key', system: true }
    ).known
  expect(known(null)).toBe(true)
  expect(known('other')).toBe(false)
  expect(known(null, 'wsl')).toBe(false)
  expect(known(null, 'host', 'profile:other')).toBe(false)
})

test('the week starts once every weekly window has reset', () => {
  const reading = aeroClaudeWeeklyReading(
    limits(1, {
      fableWeekly: {
        usedPercent: 1,
        windowMinutes: 10080,
        resetsAt: NOW + 3 * 86_400_000,
        resetDescription: null
      }
    }),
    NOW,
    'bound'
  )
  expect(reading).toMatchObject({
    known: true,
    resetsAt: NOW + 86_400_000,
    weekStartsAt: NOW + 3 * 86_400_000 - 7 * 86_400_000
  })
})
