import { rename } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import {
  AERO_REPORT_DEFAULT_TIME,
  aeroLocalDay,
  isAeroDayTaken,
  isAeroReportDue
} from '../../../shared/aero/intake/aero-daily-report'
import type { AeroSuggestLast } from '../../../shared/aero/intake/aero-intake-panel'
import type { AeroSuggestion } from '../../../shared/aero/intake/aero-suggest-plan'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import { withFileTransactionLock } from '../../filesystem/file-transaction-lock'
import { AERO_MAX_FILE_BYTES } from '../aero-workspace-files'
import { writeGuardedAeroAuthorityFile } from '../autonomy/aero-authority-guard'
import {
  forgetDamagedAeroAuthorityFile,
  readAeroAuthorityDisk,
  readAeroAuthorityFile
} from '../autonomy/aero-authority-memory'
import { announceAeroAutonomyControlChange } from '../autonomy/aero-autonomy-control-signal'
import { openAeroAutonomyDirectory } from '../autonomy/aero-autonomy-store'
import { aeroAutonomyRepoKey } from '../autonomy/aero-policy-pins'

const KEEP_MADE = 300
const KEEP_DISMISSED = 2000
/** The host's own source keys are far shorter; a longer one was never offered and never will be. */
const MAX_SOURCE = 300
const KEEP_SEEN = 1000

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
    /** What the last report of each project already named as waiting, as hashes. */
    seen: byProject(z.array(z.string())),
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
  seen: {},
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
    return emptyIntake()
  }
  if (reading.status !== 'read') {
    throw new AeroIntakeUnusableError(
      'The suggestions record cannot be read; repair intake.json or switch suggestions off'
    )
  }
  try {
    return Intake.parse(JSON.parse(reading.text))
  } catch {
    forgetDamagedAeroAuthorityFile(root, 'intake')
    throw new AeroIntakeUnusableError(
      'The suggestions record is damaged; repair intake.json or switch suggestions off'
    )
  }
}

/** Another app process, or anything else, wrote it: it may only add refusals, never allow anything. */
async function tightenFromDisk(root: string, state: AeroIntakeState, now: number): Promise<void> {
  let found: AeroIntakeState
  try {
    found = Intake.parse(JSON.parse((await readAeroAuthorityDisk(root, 'intake')) ?? ''))
  } catch {
    return
  }
  for (const [key, day] of Object.entries(found.days)) {
    if (
      isAeroDayTaken(day, now) &&
      !(state.days[key] >= day && isAeroDayTaken(state.days[key], now))
    ) {
      state.days[key] = day
    }
  }
  if (isAeroDayTaken(found.report.lastDay, now) && !isAeroDayTaken(state.report.lastDay, now)) {
    state.report.lastDay = found.report.lastDay
    state.report.lastAt = found.report.lastAt
  }
  for (const [key, sources] of Object.entries(found.dismissed)) {
    state.dismissed[key] = [...new Set([...sources, ...(state.dismissed[key] ?? [])])]
  }
}

async function change<T>(
  dataDirectory: string,
  apply: (state: AeroIntakeState) => T,
  now = Date.now()
): Promise<T> {
  const { root, assertRoot } = await openAeroAutonomyDirectory(dataDirectory)
  return withFileTransactionLock(join(root, 'intake'), async () => {
    const state = await readAeroIntake(dataDirectory)
    await tightenFromDisk(root, state, now)
    const result = apply(state)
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
    await assertRoot()
    await writeGuardedAeroAuthorityFile(root, 'intake', text)
    return result
  })
}

/** Off always works: an unusable file is kept aside, and what this process does not hold is off too. */
async function switchOffUnusable(dataDirectory: string, key: string): Promise<void> {
  const { root, assertRoot } = await openAeroAutonomyDirectory(dataDirectory)
  await withFileTransactionLock(join(root, 'intake'), async () => {
    const state = await readAeroIntake(dataDirectory).catch(emptyIntake)
    delete state.suggest[key]
    await assertRoot()
    await rename(join(root, 'intake.json'), join(root, `intake-damaged-${Date.now()}.json`)).catch(
      (error: unknown) => console.warn('[aero] The damaged suggestions record was not kept', error)
    )
    await writeGuardedAeroAuthorityFile(root, 'intake', JSON.stringify(state, null, 2))
  })
}

/** Only the owner's switch in the main window reaches this. */
export async function setAeroSuggestions(
  dataDirectory: string,
  project: string,
  enabled: boolean
): Promise<void> {
  const key = aeroAutonomyRepoKey(project)
  try {
    await change(dataDirectory, (state) => {
      if (enabled) {
        state.suggest[key] = true
      } else {
        delete state.suggest[key]
      }
    })
  } catch (error) {
    if (enabled || !(error instanceof AeroIntakeUnusableError)) {
      throw error
    }
    await switchOffUnusable(dataDirectory, key)
  }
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
    ]
  })
}

/** Takes today's one look of a project before it spends anything; false when it is already taken. */
export function claimAeroSuggestDay(
  dataDirectory: string,
  project: string,
  now: number
): Promise<boolean> {
  return change(
    dataDirectory,
    (state) => {
      const key = aeroAutonomyRepoKey(project),
        day = aeroLocalDay(now)
      if (state.suggest[key] !== true || isAeroDayTaken(state.days[key], now)) {
        return false
      }
      state.days[key] = day
      state.last[key] = {
        at: new Date(now).toISOString(),
        outcome: 'claimed',
        count: 0,
        detail: ''
      }
      return true
    },
    now
  )
}

export function settleAeroSuggestDay(
  dataDirectory: string,
  project: string,
  result: Omit<AeroSuggestLast, 'at' | 'count'> & { made: readonly AeroSuggestion[] },
  now: number
): Promise<void> {
  return change(
    dataDirectory,
    (state) => {
      const repo = aeroAutonomyRepoKey(project),
        at = new Date(now).toISOString(),
        { made, outcome, detail } = result
      state.last[repo] = { at, outcome, count: made.length, detail: detail.slice(0, 500) }
      state.made.push(
        ...made.map(({ source, title }) => ({ repo, day: aeroLocalDay(now), source, title, at }))
      )
    },
    now
  )
}

/** Marks today's report before anything is sent: a crash loses one, it never sends two. */
export function claimAeroReport(
  dataDirectory: string,
  now: number
): Promise<{ day: string; lastAt: number | null } | null> {
  return change(
    dataDirectory,
    (state) => {
      if (!isAeroReportDue(state.report, now)) {
        return null
      }
      const { lastAt } = state.report,
        day = aeroLocalDay(now)
      state.report = { ...state.report, lastDay: day, lastAt: now }
      return { day, lastAt }
    },
    now
  )
}

/** Remembers what a delivered report named as waiting, so the same things alone send no other one. */
export function rememberAeroReportSeen(
  dataDirectory: string,
  project: string,
  seen: readonly string[]
): Promise<void> {
  return change(dataDirectory, (state) => {
    state.seen[aeroAutonomyRepoKey(project)] = seen.slice(0, KEEP_SEEN)
  })
}
