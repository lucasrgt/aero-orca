import { describe, expect, it } from 'vitest'
import {
  AERO_CHAT_CLEANUP_MAX_DAYS,
  defaultAeroChatCleanupSettings,
  isAeroChatIdle,
  normalizeAeroChatCleanupSettings,
  parseAeroChatCleanupSettings,
  selectAeroChatsToClear,
  type AeroChatCleanupCandidate
} from './aero-chat-cleanup'

const DAY = 24 * 60 * 60 * 1000
const NOW = Date.UTC(2026, 11, 14, 12)
const ON = { enabled: true, idleDays: 3 }

function chat(overrides: Partial<AeroChatCleanupCandidate> = {}): AeroChatCleanupCandidate {
  return {
    paneKey: 'tab:leaf',
    clearable: true,
    latestTimestamp: NOW - 5 * DAY,
    unread: false,
    pinned: false,
    focused: false,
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
    ['running or waiting on the user', { clearable: false }],
    ['unread', { unread: true }],
    ['pinned', { pinned: true }],
    ['on screen', { focused: true }]
  ] as const)('keeps a chat that is %s', (_label, overrides) => {
    expect(selectAeroChatsToClear([chat(overrides)], ON, NOW)).toEqual([])
  })

  it('picks only the eligible ones out of a mix', () => {
    const picked = selectAeroChatsToClear(
      [
        chat({ paneKey: 'old' }),
        chat({ paneKey: 'fresh', latestTimestamp: NOW - DAY }),
        chat({ paneKey: 'waiting', clearable: false }),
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
