import { rename } from 'node:fs/promises'
import { join } from 'node:path'
import { aeroLocalDay, isAeroReportDue } from '../../../shared/aero/intake/aero-daily-report'
import type { AeroSuggestLast } from '../../../shared/aero/intake/aero-intake-panel'
import type { AeroSuggestion } from '../../../shared/aero/intake/aero-suggest-plan'
import { withFileTransactionLock } from '../../filesystem/file-transaction-lock'
import { writeGuardedAeroAuthorityFile } from '../autonomy/aero-authority-guard'
import { announceAeroAutonomyControlChange } from '../autonomy/aero-autonomy-control-signal'
import { openAeroAutonomyDirectory } from '../autonomy/aero-autonomy-store'
import { aeroAutonomyRepoKey } from '../autonomy/aero-policy-pins'
import {
  AeroIntakeUnusableError,
  aeroIntakeText,
  emptyAeroIntake,
  isAeroLookTaken,
  markAeroIntakeLost,
  readAeroIntake,
  tightenAeroIntake,
  type AeroIntakeState
} from './aero-intake-record'

const KEEP_WAITING = 1000

async function change<T>(
  dataDirectory: string,
  apply: (state: AeroIntakeState) => T,
  now = Date.now()
): Promise<T> {
  const { root, assertRoot } = await openAeroAutonomyDirectory(dataDirectory)
  return withFileTransactionLock(join(root, 'intake'), async () => {
    const state = await readAeroIntake(dataDirectory)
    await tightenAeroIntake(root, state, now)
    const result = apply(state)
    const text = aeroIntakeText(state)
    await assertRoot()
    await writeGuardedAeroAuthorityFile(root, 'intake', text)
    return result
  })
}

/**
 * Off always works. An unusable file is kept aside and the record starts over from what this process
 * holds. When it holds nothing, the daily report is off as well: whether it was on cannot be told.
 */
async function switchOffUnusable(dataDirectory: string, key: string): Promise<void> {
  const { root, assertRoot } = await openAeroAutonomyDirectory(dataDirectory)
  await withFileTransactionLock(join(root, 'intake'), async () => {
    const state = await readAeroIntake(dataDirectory).catch(() => {
      const empty = emptyAeroIntake()
      return { ...empty, report: { ...empty.report, enabled: false } }
    })
    delete state.suggest[key]
    markAeroIntakeLost(state, Date.now())
    await assertRoot()
    await rename(join(root, 'intake.json'), join(root, `intake-damaged-${Date.now()}.json`)).catch(
      (error: unknown) => console.warn('[aero] The damaged suggestions record was not kept', error)
    )
    await writeGuardedAeroAuthorityFile(root, 'intake', aeroIntakeText(state))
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

/** Whether it was there. Only the owner's restore reaches this. What is on disk is merged first, so no other entry is lost. */
export function forgetAeroDismissedSource(
  dataDirectory: string,
  project: string,
  source: string
): Promise<boolean> {
  return change(dataDirectory, (state) => {
    const key = aeroAutonomyRepoKey(project)
    const before = state.dismissed[key] ?? []
    const left = before.filter((entry) => entry !== source)
    if (left.length > 0) {
      state.dismissed[key] = left
    } else {
      delete state.dismissed[key]
    }
    return left.length < before.length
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
      if (state.suggest[key] !== true || isAeroLookTaken(state, key, now)) {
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

/** Remembers what was waiting at a check, and until when the news of a project has been reported. */
export function rememberAeroReport(
  dataDirectory: string,
  project: string,
  { at, waiting }: AeroIntakeState['reported'][string]
): Promise<void> {
  return change(dataDirectory, (state) => {
    state.reported[aeroAutonomyRepoKey(project)] = { at, waiting: waiting.slice(0, KEEP_WAITING) }
  })
}
