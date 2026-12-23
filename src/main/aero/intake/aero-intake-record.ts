import { z } from 'zod'
import {
  AERO_REPORT_DEFAULT_TIME,
  aeroLocalDay,
  isAeroDayTaken
} from '../../../shared/aero/intake/aero-daily-report'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import { AERO_MAX_FILE_BYTES } from '../aero-workspace-files'
import {
  forgetDamagedAeroAuthorityFile,
  readAeroAuthorityDisk,
  readAeroAuthorityFile
} from '../autonomy/aero-authority-memory'
import { openAeroAutonomyDirectory } from '../autonomy/aero-autonomy-store'

const KEEP_MADE = 300
const KEEP_DISMISSED = 2000
/** The host's own source keys are far shorter; a longer one was never offered and never will be. */
const MAX_SOURCE = 300

const byProject = <T extends z.ZodType>(value: T) => z.record(z.string(), value)
const Day = lazyZodSchema(() => z.string().regex(/^\d{4}-\d{2}-\d{2}$/))
const Intake = lazyZodSchema(() =>
  z.strictObject({
    version: z.literal(1),
    /** Projects whose owner lets Autopilot look for work, by the autonomy grant key. */
    suggest: byProject(z.literal(true)),
    report: z.strictObject({
      enabled: z.boolean(),
      time: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/),
      lastDay: Day.nullable(),
      lastAt: z.number().finite().nonnegative().nullable()
    }),
    /** Sources the owner said no to; they never come back. */
    dismissed: byProject(z.array(z.string())),
    /** The last local day each project was looked at, written before the look spends anything. */
    days: byProject(Day),
    /** A record that could not be read was replaced on this day: what it had used up is unknown, so no project looks. */
    lostOn: Day.nullable(),
    /** Until when each project's news was reported, and what was waiting at the last check, as hashes. */
    reported: byProject(
      z.strictObject({ at: z.number().finite().nonnegative(), waiting: z.array(z.string()) })
    ),
    last: byProject(
      z.strictObject({
        at: z.string(),
        outcome: z.enum(['claimed', 'made', 'nothing', 'failed']),
        count: z.number().int().nonnegative(),
        detail: z.string()
      })
    ),
    made: z.array(
      z.strictObject({
        repo: z.string(),
        day: Day,
        source: z.string(),
        title: z.string(),
        at: z.string()
      })
    )
  })
)
export type AeroIntakeState = z.infer<typeof Intake>

export const emptyAeroIntake = (): AeroIntakeState => ({
  version: 1,
  suggest: {},
  report: { enabled: true, time: AERO_REPORT_DEFAULT_TIME, lastDay: null, lastAt: null },
  dismissed: {},
  days: {},
  lostOn: null,
  reported: {},
  last: {},
  made: []
})

/** The record cannot be used until the owner repairs it or switches suggestions off. */
export class AeroIntakeUnusableError extends Error {}

/** A damaged file is an error, never an empty one: it holds what may spend, and what was refused. */
export async function readAeroIntake(dataDirectory: string): Promise<AeroIntakeState> {
  const { root } = await openAeroAutonomyDirectory(dataDirectory)
  const reading = await readAeroAuthorityFile(root, 'intake')
  if (reading.status === 'missing') {
    return emptyAeroIntake()
  }
  if (reading.status !== 'read') {
    throw new AeroIntakeUnusableError(
      'The suggestions record cannot be read; repair intake.json, or switch suggestions off to start it over for all projects'
    )
  }
  try {
    return Intake.parse(JSON.parse(reading.text))
  } catch {
    forgetDamagedAeroAuthorityFile(root, 'intake')
    throw new AeroIntakeUnusableError(
      'The suggestions record is damaged; repair intake.json, or switch suggestions off to start it over for all projects'
    )
  }
}

/** No look and no report today: what the lost record had already used up cannot be told. */
export function markAeroIntakeLost(state: AeroIntakeState, now: number): void {
  state.lostOn = aeroLocalDay(now)
  if (!isAeroDayTaken(state.report.lastDay, now)) {
    state.report.lastDay = state.lostOn
  }
}

export const isAeroLookTaken = (state: AeroIntakeState, key: string, now: number): boolean =>
  isAeroDayTaken(state.lostOn, now) || isAeroDayTaken(state.days[key], now)

const laterTaken = (own: string | null | undefined, found: string | null, now: number) =>
  isAeroDayTaken(found, now) && !(isAeroDayTaken(own, now) && String(own) >= String(found))

/** Another app process, or anything else, wrote it: it may only add refusals, never allow anything. */
export async function tightenAeroIntake(
  root: string,
  state: AeroIntakeState,
  now: number
): Promise<void> {
  const text = await readAeroAuthorityDisk(root, 'intake')
  if (text === null) {
    return
  }
  let found: AeroIntakeState
  try {
    found = Intake.parse(JSON.parse(text ?? ''))
  } catch {
    markAeroIntakeLost(state, now)
    return
  }
  for (const [key, day] of Object.entries(found.days)) {
    if (laterTaken(state.days[key], day, now)) {
      state.days[key] = day
    }
  }
  if (laterTaken(state.lostOn, found.lostOn, now)) {
    state.lostOn = found.lostOn
  }
  if (laterTaken(state.report.lastDay, found.report.lastDay, now)) {
    state.report.lastDay = found.report.lastDay
    state.report.lastAt = found.report.lastAt
  }
  for (const [key, sources] of Object.entries(found.dismissed)) {
    const own = state.dismissed[key] ?? []
    // The oldest go first when there are too many, so what this process holds comes last.
    state.dismissed[key] = [...new Set(sources).difference(new Set(own)), ...own]
  }
}

/** The text to save, with its lists cut to what is kept. */
export function aeroIntakeText(state: AeroIntakeState): string {
  state.made = state.made.slice(-KEEP_MADE)
  for (const [key, sources] of Object.entries(state.dismissed)) {
    state.dismissed[key] = sources
      .filter((source) => source.length <= MAX_SOURCE)
      .slice(-KEEP_DISMISSED)
  }
  const text = JSON.stringify(state, null, 2)
  // Past the read limit it could not be read after a restart, and Resume would fail for everything.
  if (Buffer.byteLength(text) > AERO_MAX_FILE_BYTES) {
    throw new AeroIntakeUnusableError('The suggestions record is too large to be saved')
  }
  return text
}
