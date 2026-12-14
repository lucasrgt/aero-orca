import { describe, expect, it } from 'vitest'
import {
  AERO_CHAT_CLEANUP_MAX_DAYS,
  defaultAeroChatCleanupSettings,
  emptyAeroChatCleanupMemory,
  isAeroChatHeld,
  isAeroChatIdle,
  normalizeAeroChatCleanupSettings,
  parseAeroChatCleanupMemory,
  parseAeroChatCleanupSettings,
  planAeroChatCleanupRestore,
  recordAeroChatCleanupSweep,
  selectAeroChatsToClear,
  type AeroChatCleanupCandidate,
  type AeroChatCleanupLastSweep
} from './aero-chat-cleanup'

const DAY = 24 * 60 * 60 * 1000
const NOW = Date.UTC(2026, 11, 14, 12)
const ON = { enabled: true, idleDays: 3 }

function chat(overrides: Partial<AeroChatCleanupCandidate> = {}): AeroChatCleanupCandidate {
  return {
    paneKey: 'tab:leaf',
    status: 'done',
    live: false,
    latestTimestamp: NOW - 5 * DAY,
    unread: false,
    pinned: false,
    focused: false,
    heldByUser: false,
    ...overrides
  }
}

describe('aero chat cleanup settings', () => {
  it('is off for 3 days by default', () => {
    expect(defaultAeroChatCleanupSettings()).toEqual({ enabled: false, idleDays: 3 })
    expect(parseAeroChatCleanupSettings(null)).toEqual({ enabled: false, idleDays: 3 })
  })

  it('falls back to the defaults for corrupt text', () => {
    expect(parseAeroChatCleanupSettings('{nope')).toEqual({ enabled: false, idleDays: 3 })
    expect(parseAeroChatCleanupSettings('[]')).toEqual({ enabled: false, idleDays: 3 })
    expect(parseAeroChatCleanupSettings('7')).toEqual({ enabled: false, idleDays: 3 })
  })

  it('only a literal true turns it on', () => {
    expect(normalizeAeroChatCleanupSettings({ enabled: 'true' }).enabled).toBe(false)
    expect(normalizeAeroChatCleanupSettings({ enabled: 1 }).enabled).toBe(false)
    expect(normalizeAeroChatCleanupSettings({ enabled: true }).enabled).toBe(true)
  })

  it('repairs each field on its own and clamps the days', () => {
    expect(normalizeAeroChatCleanupSettings({ enabled: true, idleDays: 'x' })).toEqual({
      enabled: true,
      idleDays: 3
    })
    expect(normalizeAeroChatCleanupSettings({ idleDays: 0 }).idleDays).toBe(1)
    expect(normalizeAeroChatCleanupSettings({ idleDays: 2.6 }).idleDays).toBe(3)
    expect(normalizeAeroChatCleanupSettings({ idleDays: 100000 }).idleDays).toBe(
      AERO_CHAT_CLEANUP_MAX_DAYS
    )
    expect(normalizeAeroChatCleanupSettings({ idleDays: Number.NaN }).idleDays).toBe(3)
  })

  it('round-trips what the setting writes', () => {
    const saved = JSON.stringify({ enabled: true, idleDays: 10 })
    expect(parseAeroChatCleanupSettings(saved)).toEqual({ enabled: true, idleDays: 10 })
  })
})

describe('isAeroChatIdle', () => {
  it('counts whole elapsed time against the limit', () => {
    expect(isAeroChatIdle(NOW - 3 * DAY, 3, NOW)).toBe(true)
    expect(isAeroChatIdle(NOW - 3 * DAY + 1, 3, NOW)).toBe(false)
  })

  it('never treats an unknown or future time as idle', () => {
    expect(isAeroChatIdle(0, 3, NOW)).toBe(false)
    expect(isAeroChatIdle(Number.NaN, 3, NOW)).toBe(false)
    expect(isAeroChatIdle(NOW + DAY, 3, NOW)).toBe(false)
  })
})

describe('selectAeroChatsToClear', () => {
  it('clears an idle finished chat', () => {
    expect(selectAeroChatsToClear([chat()], ON, NOW)).toEqual(['tab:leaf'])
  })

  it('does nothing while the setting is off', () => {
    expect(selectAeroChatsToClear([chat()], { enabled: false, idleDays: 3 }, NOW)).toEqual([])
  })

  it('keeps a chat that is not idle long enough', () => {
    expect(selectAeroChatsToClear([chat({ latestTimestamp: NOW - 2 * DAY })], ON, NOW)).toEqual([])
  })

  it.each([
    ['running or waiting on the user', { live: true, status: 'working' }],
    ['waiting on the user without a live agent', { status: 'blocked' }],
    ['interrupted (stopped mid-task)', { status: 'interrupted' }],
    ['unconfirmed (outcome unknown)', { status: 'unconfirmed' }],
    ['unread', { unread: true }],
    ['pinned', { pinned: true }],
    ['on screen', { focused: true }],
    ['restored by the user', { heldByUser: true }]
  ] as const)('keeps a chat that is %s', (_label, overrides) => {
    expect(selectAeroChatsToClear([chat(overrides)], ON, NOW)).toEqual([])
  })

  it('clears a failed chat like a done one', () => {
    expect(selectAeroChatsToClear([chat({ status: 'failed' })], ON, NOW)).toEqual(['tab:leaf'])
  })

  it('picks only the eligible ones out of a mix', () => {
    const picked = selectAeroChatsToClear(
      [
        chat({ paneKey: 'old' }),
        chat({ paneKey: 'fresh', latestTimestamp: NOW - DAY }),
        chat({ paneKey: 'waiting', live: true, status: 'blocked' }),
        chat({ paneKey: 'older', latestTimestamp: NOW - 40 * DAY })
      ],
      ON,
      NOW
    )
    expect(picked).toEqual(['old', 'older'])
  })

  it('honors a longer limit', () => {
    expect(selectAeroChatsToClear([chat()], { enabled: true, idleDays: 7 }, NOW)).toEqual([])
  })
})

function sweep(overrides: Partial<AeroChatCleanupLastSweep> = {}): AeroChatCleanupLastSweep {
  return {
    at: NOW,
    cutoffs: { a: NOW, b: NOW },
    previous: { a: null, b: 5 },
    latest: { a: NOW - 5 * DAY, b: NOW - 6 * DAY },
    ...overrides
  }
}

describe('aero chat cleanup memory', () => {
  it('is empty for missing or corrupt text', () => {
    expect(parseAeroChatCleanupMemory(null)).toEqual(emptyAeroChatCleanupMemory())
    expect(parseAeroChatCleanupMemory('{nope')).toEqual(emptyAeroChatCleanupMemory())
    expect(parseAeroChatCleanupMemory('{"last":{"at":"x"}}').last).toBeNull()
    expect(parseAeroChatCleanupMemory('{"last":{"at":1,"cutoffs":{}}}').last).toBeNull()
  })

  it('round-trips a recorded sweep and drops malformed entries', () => {
    const memory = recordAeroChatCleanupSweep(emptyAeroChatCleanupMemory(), sweep())
    expect(parseAeroChatCleanupMemory(JSON.stringify(memory))).toEqual(memory)
    const dirty = parseAeroChatCleanupMemory(
      JSON.stringify({ last: { ...sweep(), cutoffs: { a: NOW, b: 'x' } }, held: { c: 'y', d: 3 } })
    )
    expect(dirty.last?.cutoffs).toEqual({ a: NOW })
    expect(dirty.held).toEqual({ d: 3 })
  })

  it('accumulates sweeps until restored and keeps what the user held', () => {
    const first = recordAeroChatCleanupSweep(
      { last: null, held: { z: 1 } },
      sweep({
        at: NOW,
        cutoffs: { a: NOW, b: NOW },
        previous: { a: null, b: 5 },
        latest: { a: 10, b: 20 }
      })
    )
    const next = recordAeroChatCleanupSweep(
      first,
      sweep({
        at: NOW + DAY,
        // "a" came back with new activity and was swept again; "c" is new.
        cutoffs: { a: NOW + DAY, c: NOW + DAY },
        previous: { a: NOW, c: null },
        latest: { a: 30, c: 40 }
      })
    )
    expect(next.held).toEqual({ z: 1 })
    expect(next.last?.at).toBe(NOW)
    expect(next.last?.cutoffs).toEqual({ a: NOW + DAY, b: NOW, c: NOW + DAY })
    // The first previous per chat (before any sweep), the newest latest.
    expect(next.last?.previous).toEqual({ a: null, b: 5, c: null })
    expect(next.last?.latest).toEqual({ a: 30, b: 20, c: 40 })
    // One restore brings back all three.
    const plan = planAeroChatCleanupRestore(next, { a: NOW + DAY, b: NOW, c: NOW + DAY })
    expect(plan.restored).toBe(3)
  })

  it('keeps at most the newest 500 cutoffs when sweeps accumulate', () => {
    const many = (from: number, at: number): AeroChatCleanupLastSweep => {
      const cutoffs: Record<string, number> = {}
      for (let i = 0; i < 400; i += 1) {
        cutoffs[`k${from + i}`] = at
      }
      return { at, cutoffs, previous: {}, latest: {} }
    }
    const merged = recordAeroChatCleanupSweep(
      recordAeroChatCleanupSweep(emptyAeroChatCleanupMemory(), many(0, 1)),
      many(400, 2)
    )
    expect(Object.keys(merged.last?.cutoffs ?? {})).toHaveLength(500)
    expect(merged.last?.cutoffs.k799).toBe(2)
    // The newer sweep's 400 all stay; only 100 of the older sweep's fit.
    expect(Object.values(merged.last?.cutoffs ?? {}).filter((cutoff) => cutoff === 2)).toHaveLength(
      400
    )
  })

  it('restores only the chats still carrying the sweep cutoff, and holds them', () => {
    const memory = recordAeroChatCleanupSweep(emptyAeroChatCleanupMemory(), sweep())
    // "b" was cleared again by the user later, so it is not the sweep's to undo.
    const plan = planAeroChatCleanupRestore(memory, { a: NOW, b: NOW + 10 })
    expect(plan.restorePatch).toEqual({ a: null })
    expect(plan.restored).toBe(1)
    expect(plan.memory.last).toBeNull()
    expect(plan.memory.held).toEqual({ a: NOW - 5 * DAY })
  })

  it('restores the previous cutoff when there was one', () => {
    const memory = recordAeroChatCleanupSweep(emptyAeroChatCleanupMemory(), sweep())
    expect(planAeroChatCleanupRestore(memory, { a: NOW, b: NOW }).restorePatch).toEqual({
      a: null,
      b: 5
    })
  })

  it('does nothing without a recorded sweep', () => {
    const plan = planAeroChatCleanupRestore(emptyAeroChatCleanupMemory(), { a: NOW })
    expect(plan.restored).toBe(0)
    expect(plan.restorePatch).toEqual({})
  })

  it('holds a restored chat until it has newer activity', () => {
    const memory = { last: null, held: { a: NOW - 5 * DAY } }
    expect(isAeroChatHeld(memory, 'a', NOW - 5 * DAY)).toBe(true)
    expect(isAeroChatHeld(memory, 'a', NOW - DAY)).toBe(false)
    expect(isAeroChatHeld(memory, 'other', 1)).toBe(false)
  })
})
