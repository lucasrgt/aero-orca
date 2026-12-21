import { describe, expect, it } from 'vitest'
import { AERO_LATER_MAX_MS, parseAeroLaterCommand } from './aero-later-command'

const at = (h: number, m: number, dayOffset = 0): number => {
  const d = new Date(2026, 11, 21, h, m, 0, 0)
  d.setDate(d.getDate() + dayOffset)
  return d.getTime()
}
const NOW = at(10, 0)

describe('parseAeroLaterCommand', () => {
  it('reads relative and clock times, rolling a passed clock time to tomorrow', () => {
    expect(parseAeroLaterCommand('/later 90m run the tests', NOW)).toEqual({
      kind: 'scheduled',
      runAt: NOW + 90 * 60_000,
      text: 'run the tests'
    })
    expect(parseAeroLaterCommand('/later 1h30m go', NOW)).toMatchObject({
      runAt: NOW + 90 * 60_000
    })
    expect(parseAeroLaterCommand('/LATER 14:30 deploy\nthen report', NOW)).toEqual({
      kind: 'scheduled',
      runAt: at(14, 30),
      text: 'deploy\nthen report'
    })
    expect(parseAeroLaterCommand('/later 2h go', NOW)).toMatchObject({ runAt: NOW + 2 * 3_600_000 })
    expect(parseAeroLaterCommand('/later 14h30 go', NOW)).toMatchObject({ runAt: at(14, 30) })
    expect(parseAeroLaterCommand('/later 1h30 go', NOW)).toMatchObject({ runAt: NOW + 90 * 60_000 })
    expect(parseAeroLaterCommand('/later 36h30 go', NOW)).toMatchObject({
      runAt: NOW + (36 * 60 + 30) * 60_000
    })
    expect(parseAeroLaterCommand('/later 9:05 go', NOW)).toMatchObject({ runAt: at(9, 5, 1) })
    expect(parseAeroLaterCommand('/later 10:00 go', NOW)).toMatchObject({ runAt: at(10, 0, 1) })
  })

  it('leaves other drafts alone and refuses bad times, empty messages and far dates', () => {
    expect(parseAeroLaterCommand('/laterx 5m go', NOW)).toBeNull()
    expect(parseAeroLaterCommand('please /later 5m go', NOW)).toBeNull()
    expect(parseAeroLaterCommand('/later 25:00 go', NOW)).toEqual({
      kind: 'invalid',
      reason: 'bad-time'
    })
    expect(parseAeroLaterCommand('/later 14: go', NOW)).toMatchObject({ reason: 'bad-time' })
    expect(parseAeroLaterCommand('/later 0m go', NOW)).toMatchObject({ reason: 'bad-time' })
    expect(parseAeroLaterCommand('/later soon go', NOW)).toMatchObject({ reason: 'bad-time' })
    expect(parseAeroLaterCommand('/later 30 go', NOW)).toMatchObject({ reason: 'bad-time' })
    expect(parseAeroLaterCommand('/later 5m', NOW)).toMatchObject({ reason: 'missing-text' })
    expect(parseAeroLaterCommand('/later', NOW)).toMatchObject({ reason: 'bad-time' })
    const over = Math.ceil(AERO_LATER_MAX_MS / 3_600_000) + 1
    expect(parseAeroLaterCommand(`/later ${over}h go`, NOW)).toMatchObject({ reason: 'too-far' })
  })
})
