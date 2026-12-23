import { z } from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'
import { radarText } from './aero-radar-text'

export const AERO_RADAR_LENSES = [
  'ai-solutions',
  'my-projects',
  'content',
  'science',
  'market-gaps',
  'geo-arbitrage'
] as const
export type AeroRadarLens = (typeof AERO_RADAR_LENSES)[number]
export const AERO_RADAR_MODELS = ['sonnet', 'opus', 'haiku'] as const
export const AERO_RADAR_MAX_PROFILE = 4000
const MAX_WINDOWS = 14
const MAX_MONEY = 10_000_000

/** What each number may be: a save outside it is refused, a hand-edited file is pulled into it. */
export const AERO_RADAR_LIMITS = {
  rounds_per_day: [1, 48],
  gap_minutes: [5, 1440],
  weekly_reserve_pct: [0, 90],
  max_round_minutes: [5, 60],
  target_brl_month: [100, MAX_MONEY],
  stretch_brl_month: [100, MAX_MONEY],
  hours_week: [1, 80],
  capital_brl: [0, MAX_MONEY],
  max_depth: [1, 8],
  auto_digs_per_day: [0, 40],
  auto_dig_min_heat: [0, 100],
  scans_per_day: [0, 24],
  board_reviews_per_day: [0, 100],
  pilots_per_day: [0, 5],
  max_pilot_minutes: [10, 180]
} as const
export type AeroRadarNumber = keyof typeof AERO_RADAR_LIMITS

/** The field names are AeroFortress's, so its own files can be read here. */
export type AeroRadarSettings = Record<AeroRadarNumber, number> & {
  active: boolean
  /** ISO end of the switch; empty = no end */
  active_until: string
  /** Weekly windows such as `fri 17:00-sun 04:00`, in local time. */
  windows: string[]
  profile: string
  exclude: string
  lenses: string[]
  language: 'en' | 'pt-BR'
  model: (typeof AERO_RADAR_MODELS)[number]
  /** A little money soon beats a lot later. */
  prefer_fast: boolean
  /** Whether the owner may have a pilot written. The radar never starts one by itself. */
  pilots_enabled: boolean
}

export const defaultAeroRadarSettings = (): AeroRadarSettings => ({
  active: false,
  active_until: '',
  windows: [],
  profile: '',
  exclude: '',
  lenses: [...AERO_RADAR_LENSES],
  language: 'pt-BR',
  model: 'sonnet',
  prefer_fast: true,
  pilots_enabled: false,
  rounds_per_day: 3,
  gap_minutes: 60,
  weekly_reserve_pct: 20,
  max_round_minutes: 20,
  target_brl_month: 5000,
  stretch_brl_month: 20_000,
  hours_week: 6,
  capital_brl: 500,
  max_depth: 4,
  auto_digs_per_day: 2,
  auto_dig_min_heat: 10,
  scans_per_day: 2,
  board_reviews_per_day: 12,
  pilots_per_day: 1,
  max_pilot_minutes: 40
})

const DAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday']
const DAY = 24 * 60
const WINDOW = /^([a-z]{3,9}) (\d{1,2}):(\d{2})-(?:([a-z]{3,9}) )?(\d{1,2}):(\d{2})$/

const dayIndex = (word: string): number =>
  DAYS.findIndex((day) => word === day || word === day.slice(0, 3))
const minuteOf = (hour: string, minute: string): number | null =>
  Number(hour) < 24 && Number(minute) < 60 ? Number(hour) * 60 + Number(minute) : null

/**
 * `fri 17:00-sun 04:00` as minutes since Monday 00:00, the end itself outside; it may wrap the week.
 * With one day the end is on that day, or on the next one when it is not later than the start.
 */
export function parseAeroRadarWindow(text: string): readonly [number, number] | null {
  const found = WINDOW.exec(text.slice(0, 60).trim().toLowerCase().split(/\s+/).join(' '))
  if (!found) {
    return null
  }
  const startDay = dayIndex(found[1])
  const from = minuteOf(found[2], found[3])
  const to = minuteOf(found[5], found[6])
  if (startDay < 0 || from === null || to === null) {
    return null
  }
  const start = startDay * DAY + from
  const endDay = found[4] === undefined ? (startDay + (to <= from ? 1 : 0)) % 7 : dayIndex(found[4])
  const end = endDay * DAY + to
  return endDay < 0 || end === start ? null : [start, end]
}

export function isInAeroRadarWindow(now: Date, [start, end]: readonly [number, number]): boolean {
  const minute = ((now.getDay() + 6) % 7) * DAY + now.getHours() * 60 + now.getMinutes()
  return start < end ? minute >= start && minute < end : minute >= start || minute < end
}

/** A switch whose end has passed is off, so that a later end does not turn it on again. */
export function settleAeroRadarSwitch(settings: AeroRadarSettings, now: Date): AeroRadarSettings {
  const { active, active_until: until } = settings
  return active && until !== '' && !(now.getTime() < Date.parse(until))
    ? { ...settings, active: false }
    : settings
}

/** On by the switch (until its end, an unreadable one being past) or inside a weekly window. */
export function isAeroRadarActive(settings: AeroRadarSettings, now: Date): boolean {
  return (
    settleAeroRadarSwitch(settings, now).active ||
    settings.windows.some((text) => {
      const window = parseAeroRadarWindow(text)
      return window !== null && isInAeroRadarWindow(now, window)
    })
  )
}

const inRange = (name: AeroRadarNumber) => {
  const [min, max] = AERO_RADAR_LIMITS[name]
  return z.number().int().min(min).max(max)
}
const words = (check: (text: string) => boolean, message: string) =>
  z.string().max(100).trim().refine(check, message)

/** What a save must look like. */
export const AeroRadarSettingsInput = lazyZodSchema(() =>
  z
    .strictObject({
      active: z.boolean(),
      active_until: words((text) => text === '' || !Number.isNaN(Date.parse(text)), 'Not a date'),
      windows: z
        .array(words((text) => parseAeroRadarWindow(text) !== null, 'Not a weekly window'))
        .max(MAX_WINDOWS),
      profile: z.string().max(AERO_RADAR_MAX_PROFILE).trim(),
      exclude: z.string().max(AERO_RADAR_MAX_PROFILE).trim(),
      lenses: z.array(z.enum(AERO_RADAR_LENSES)).min(1).max(AERO_RADAR_LENSES.length),
      language: z.enum(['en', 'pt-BR']),
      model: z.enum(AERO_RADAR_MODELS),
      prefer_fast: z.boolean(),
      pilots_enabled: z.boolean(),
      rounds_per_day: inRange('rounds_per_day'),
      gap_minutes: inRange('gap_minutes'),
      weekly_reserve_pct: inRange('weekly_reserve_pct'),
      max_round_minutes: inRange('max_round_minutes'),
      target_brl_month: inRange('target_brl_month'),
      stretch_brl_month: inRange('stretch_brl_month'),
      hours_week: inRange('hours_week'),
      capital_brl: inRange('capital_brl'),
      max_depth: inRange('max_depth'),
      auto_digs_per_day: inRange('auto_digs_per_day'),
      auto_dig_min_heat: inRange('auto_dig_min_heat'),
      scans_per_day: inRange('scans_per_day'),
      board_reviews_per_day: inRange('board_reviews_per_day'),
      pilots_per_day: inRange('pilots_per_day'),
      max_pilot_minutes: inRange('max_pilot_minutes')
    })
    .refine((settings) => settings.stretch_brl_month >= settings.target_brl_month, {
      message: 'The stretch goal must not be under the target',
      path: ['stretch_brl_month']
    })
)

const SavedSettings = lazyZodSchema(() =>
  z
    .object({
      active: z.boolean(),
      active_until: z.string(),
      windows: z.array(z.string()),
      profile: z.string(),
      exclude: z.string(),
      lenses: z.array(z.string()),
      language: z.string(),
      model: z.string(),
      prefer_fast: z.boolean(),
      pilots_enabled: z.boolean(),
      ...Object.fromEntries(Object.keys(AERO_RADAR_LIMITS).map((name) => [name, z.number()]))
    })
    .partial()
)

/**
 * A saved file, repaired: numbers pulled into range, unknown lenses and windows dropped. An unreadable
 * end turns the switch off, since "on until then" must never become "on forever". Throws when damaged.
 */
export function readAeroRadarSettings(text: string): AeroRadarSettings {
  const base = defaultAeroRadarSettings()
  const saved = SavedSettings.parse(JSON.parse(text))
  const number = (name: AeroRadarNumber): number => {
    const value = z.number().catch(base[name]).parse(Reflect.get(saved, name))
    const [min, max] = AERO_RADAR_LIMITS[name]
    return Math.min(max, Math.max(min, Math.round(value)))
  }
  const target = number('target_brl_month')
  const until = saved.active_until ?? ''
  const untilReadable = until === '' || !Number.isNaN(Date.parse(until))
  const lenses = AERO_RADAR_LENSES.filter((lens) => saved.lenses?.includes(lens))
  return {
    active: saved.active === true && untilReadable,
    active_until: untilReadable ? until : '',
    windows: (saved.windows ?? [])
      .filter((window) => parseAeroRadarWindow(window) !== null)
      .slice(0, MAX_WINDOWS),
    profile: radarText(saved.profile, AERO_RADAR_MAX_PROFILE),
    exclude: radarText(saved.exclude, AERO_RADAR_MAX_PROFILE),
    lenses: lenses.length > 0 ? lenses : base.lenses,
    language: saved.language === 'en' ? 'en' : base.language,
    model: AERO_RADAR_MODELS.find((model) => model === saved.model) ?? base.model,
    prefer_fast: saved.prefer_fast ?? base.prefer_fast,
    pilots_enabled: saved.pilots_enabled === true,
    rounds_per_day: number('rounds_per_day'),
    gap_minutes: number('gap_minutes'),
    weekly_reserve_pct: number('weekly_reserve_pct'),
    max_round_minutes: number('max_round_minutes'),
    target_brl_month: target,
    stretch_brl_month: Math.max(target, number('stretch_brl_month')),
    hours_week: number('hours_week'),
    capital_brl: number('capital_brl'),
    max_depth: number('max_depth'),
    auto_digs_per_day: number('auto_digs_per_day'),
    auto_dig_min_heat: number('auto_dig_min_heat'),
    scans_per_day: number('scans_per_day'),
    board_reviews_per_day: number('board_reviews_per_day'),
    pilots_per_day: number('pilots_per_day'),
    max_pilot_minutes: number('max_pilot_minutes')
  }
}
