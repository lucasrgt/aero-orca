import { describe, expect, it } from 'vitest'
import {
  AeroRadarSettingsInput,
  defaultAeroRadarSettings,
  isAeroRadarActive,
  parseAeroRadarWindow,
  readAeroRadarSettings
} from './aero-radar-settings'

const FRIDAY_EVENING = new Date(2026, 10, 6, 18, 0)
const settings = defaultAeroRadarSettings()

describe('weekly windows', () => {
  it('reads days, wraps the week and refuses anything else', () => {
    expect(parseAeroRadarWindow('fri 17:00-mon 08:00')).toEqual([6780, 480])
    expect(parseAeroRadarWindow('Saturday 09:00-18:00')).toEqual([7740, 8280])
    expect(parseAeroRadarWindow('sun 22:00-06:00')).toEqual([9960, 360])
    const refused = [
      '',
      'banana',
      'fri 17:00',
      'fri 17:00-',
      'xyz 17:00-mon 08:00',
      'fri 25:00-mon 08:00',
      'fri 17:61-mon 08:00',
      'fri 17:00-fri 17:00',
      '17:00-18:00'
    ]
    expect(refused.filter((text) => parseAeroRadarWindow(text) !== null)).toEqual([])
  })

  it('runs the weekend from Friday 17:00 to Sunday 03:59 only', () => {
    const weekend = { ...settings, windows: ['nonsense', 'fri 17:00-sun 04:00'] }
    const active = (day: number, hour: number, minute: number) =>
      isAeroRadarActive(weekend, new Date(2026, 10, day, hour, minute))
    expect([active(6, 17, 0), active(7, 2, 0), active(8, 3, 59)]).toEqual([true, true, true])
    expect([active(6, 16, 59), active(8, 4, 0), active(9, 7, 0)]).toEqual([false, false, false])
  })
})

it('is off by default, and an ended or unreadable end is off', () => {
  const on = (active_until: string) =>
    isAeroRadarActive({ ...settings, active: true, active_until }, FRIDAY_EVENING)
  expect(isAeroRadarActive(settings, FRIDAY_EVENING)).toBe(false)
  expect(on('')).toBe(true)
  expect(on(new Date(2026, 10, 6, 20, 0).toISOString())).toBe(true)
  expect(on(new Date(2026, 10, 6, 17, 59).toISOString())).toBe(false)
  expect(on('garbage')).toBe(false)
})

describe('a settings file edited by hand', () => {
  const read = (saved: object) => readAeroRadarSettings(JSON.stringify(saved))

  it('is pulled into range and never becomes on forever', () => {
    const saved = read({
      active: true,
      active_until: 'soon',
      rounds_per_day: 99,
      gap_minutes: 0,
      lenses: ['x'],
      windows: ['bad', 'mon 09:00-17:00'],
      language: 'xx',
      model: '--dangerous flag',
      target_brl_month: 0,
      stretch_brl_month: 10,
      hours_week: 500,
      capital_brl: -5,
      max_depth: 99,
      auto_digs_per_day: -1,
      auto_dig_min_heat: 500
    })
    expect(saved).toEqual({
      ...settings,
      rounds_per_day: 48,
      gap_minutes: 5,
      windows: ['mon 09:00-17:00'],
      target_brl_month: 100,
      stretch_brl_month: 100,
      hours_week: 80,
      capital_brl: 0,
      max_depth: 8,
      auto_digs_per_day: 0,
      auto_dig_min_heat: 100
    })
    expect(AeroRadarSettingsInput.parse(saved)).toEqual(saved)
  })

  it('throws when it is damaged instead of guessing', () => {
    expect(() => readAeroRadarSettings('{ not json')).toThrow()
    expect(() => read({ active: 'yes' })).toThrow()
    expect(() => read([])).toThrow()
  })
})

it('refuses a save outside the limits', () => {
  const refused = [
    { rounds_per_day: 0 },
    { rounds_per_day: 49 },
    { gap_minutes: 4 },
    { weekly_reserve_pct: 91 },
    { max_round_minutes: 61 },
    { lenses: [] },
    { lenses: ['nope'] },
    { language: 'fr' },
    { windows: ['x'] },
    { active_until: 'tomorrow' },
    { model: '--dangerous flag' },
    { target_brl_month: 50 },
    { stretch_brl_month: 4999 },
    { unknown: 1 }
  ].filter((change) => AeroRadarSettingsInput.safeParse({ ...settings, ...change }).success)
  expect(refused).toEqual([])
  expect(AeroRadarSettingsInput.parse(settings)).toEqual(settings)
})
