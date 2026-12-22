import { join } from 'node:path'
import { z } from 'zod'
import {
  AERO_REPORT_DEFAULT_TIME,
  aeroLocalDay,
  isAeroReportDue
} from '../../../shared/aero/intake/aero-daily-report'
import type { AeroSuggestLast } from '../../../shared/aero/intake/aero-intake-panel'
import type { AeroSuggestion } from '../../../shared/aero/intake/aero-suggest-plan'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import { withFileTransactionLock } from '../../filesystem/file-transaction-lock'
import { writeGuardedAeroAuthorityFile } from '../autonomy/aero-authority-guard'
import { readAeroAuthorityFile } from '../autonomy/aero-authority-memory'
import { announceAeroAutonomyControlChange } from '../autonomy/aero-autonomy-control-signal'
import { openAeroAutonomyDirectory } from '../autonomy/aero-autonomy-store'
import { aeroAutonomyRepoKey } from '../autonomy/aero-policy-pins'

const KEEP_MADE = 300
const KEEP_DISMISSED = 2000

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

const emptyIntake = (): AeroIntakeState => ({
  version: 1,
  suggest: {},
  report: { enabled: true, time: AERO_REPORT_DEFAULT_TIME, lastDay: null, lastAt: null },
  dismissed: {},
  days: {},
  last: {},
  made: []
})

/** A damaged file is an error, never an empty one: it holds what may spend, and what was refused. */
export async function readAeroIntake(dataDirectory: string): Promise<AeroIntakeState> {
  const { root } = await openAeroAutonomyDirectory(dataDirectory)
  const reading = await readAeroAuthorityFile(root, 'intake')
  if (reading.status === 'missing') {
    return emptyIntake()
  }
  if (reading.status !== 'read') {
    throw new Error('The suggestions record cannot be read')
  }
  return Intake.parse(JSON.parse(reading.text))
}

async function change<T>(dataDirectory: string, apply: (state: AeroIntakeState) => T): Promise<T> {
  const { root, assertRoot } = await openAeroAutonomyDirectory(dataDirectory)
  return withFileTransactionLock(join(root, 'intake'), async () => {
    const state = await readAeroIntake(dataDirectory)
    const result = apply(state)
    state.made = state.made.slice(-KEEP_MADE)
    await assertRoot()
    await writeGuardedAeroAuthorityFile(root, 'intake', JSON.stringify(state, null, 2))
    return result
  })
}

/** Only the owner's switch in the main window reaches this. */
export async function setAeroSuggestions(
  dataDirectory: string,
  project: string,
  enabled: boolean
): Promise<void> {
  await change(dataDirectory, (state) => {
    if (enabled) {
      state.suggest[aeroAutonomyRepoKey(project)] = true
    } else {
      delete state.suggest[aeroAutonomyRepoKey(project)]
    }
  })
  announceAeroAutonomyControlChange()
}

export async function setAeroReport(
  dataDirectory: string,
  report: { enabled: boolean; time: string }
): Promise<void> {
  await change(dataDirectory, (state) => {
    state.report = { ...state.report, ...report }
  })
  announceAeroAutonomyControlChange()
}

export function rememberAeroDismissedSource(
  dataDirectory: string,
  project: string,
  source: string
): Promise<void> {
  return change(dataDirectory, (state) => {
    const key = aeroAutonomyRepoKey(project)
    state.dismissed[key] = [
      ...(state.dismissed[key] ?? []).filter((entry) => entry !== source),
      source
    ].slice(-KEEP_DISMISSED)
  })
}

/** Takes today's one look of a project before it spends anything; false when it is already taken. */
export function claimAeroSuggestDay(
  dataDirectory: string,
  project: string,
  now: number
): Promise<boolean> {
  return change(dataDirectory, (state) => {
    const key = aeroAutonomyRepoKey(project),
      day = aeroLocalDay(now)
    if (state.suggest[key] !== true || state.days[key] === day) {
      return false
    }
    state.days[key] = day
    state.last[key] = { at: new Date(now).toISOString(), outcome: 'claimed', count: 0, detail: '' }
    return true
  })
}

export function settleAeroSuggestDay(
  dataDirectory: string,
  project: string,
  result: Omit<AeroSuggestLast, 'at' | 'count'> & { made: readonly AeroSuggestion[] },
  now: number
): Promise<void> {
  return change(dataDirectory, (state) => {
    const repo = aeroAutonomyRepoKey(project),
      at = new Date(now).toISOString(),
      { made, outcome, detail } = result
    state.last[repo] = { at, outcome, count: made.length, detail: detail.slice(0, 500) }
    state.made.push(
      ...made.map(({ source, title }) => ({ repo, day: aeroLocalDay(now), source, title, at }))
    )
  })
}

/** Marks today's report before anything is sent: a crash loses one, it never sends two. */
export function claimAeroReport(
  dataDirectory: string,
  now: number
): Promise<{ day: string; lastAt: number | null } | null> {
  return change(dataDirectory, (state) => {
    if (!isAeroReportDue(state.report, now)) {
      return null
    }
    const { lastAt } = state.report,
      day = aeroLocalDay(now)
    state.report = { ...state.report, lastDay: day, lastAt: now }
    return { day, lastAt }
  })
}
