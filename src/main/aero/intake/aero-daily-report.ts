import { basename } from 'node:path'
import type { AeroPendingDecision } from '../../../shared/aero/aero-decisions'
import {
  aeroReportLines,
  aeroReportNotes,
  aeroReportSince,
  aeroReportStanding,
  isAeroReportNews,
  untilAeroReport,
  type AeroDailyReport,
  type AeroReportItem,
  type AeroReportKind,
  type AeroReportPart
} from '../../../shared/aero/intake/aero-daily-report'
import type { AeroReportStatus } from '../../../shared/aero/intake/aero-intake-panel'
import { allowsAeroSuggestions } from '../../../shared/aero/intake/aero-suggest-plan'
import { translate } from '../../host/aero-translate-port'
import { isAeroAutonomyArmed, readSavedAeroAutonomyControl } from '../autonomy/aero-autonomy-store'
import { aeroAutonomyRepoKey } from '../autonomy/aero-policy-pins'
import { readAeroDispatchLedger } from '../autopilot/aero-autopilot-dispatch-store'
import type { AeroDailyReportMessage } from './aero-daily-report-delivery'
import { readAeroRunNews } from './aero-daily-report-runs'
import { readAeroIntake } from './aero-intake-record'
import { claimAeroReport, rememberAeroReport } from './aero-intake-store'

export type AeroDailyReportServices = {
  dataDirectory: string
  now: () => number
  closing: () => boolean
  roots: () => Promise<string[]>
  /** What waits for the owner's decision in a project. */
  pending: (root: string) => Promise<AeroPendingDecision[]>
  /** The ready cards the owner has not let run yet. */
  held: (root: string) => Promise<{ id: string; title: string }[]>
  deliver: (message: AeroDailyReportMessage) => Promise<void>
}

/** Quitting, or a report is being sent: looked at again a minute later. */
const BUSY_MS = 60_000

const WAITS: Record<AeroPendingDecision['kind'], AeroReportKind> = {
  delivery: 'wait-delivery',
  external_delivery: 'wait-delivery',
  suggestion: 'wait-suggestion',
  question: 'wait-question',
  credit: 'wait-credit'
}

export function createAeroDailyReport(services: AeroDailyReportServices) {
  const { dataDirectory, now } = services
  let ticking = false

  const gather = async (root: string, since: number): Promise<AeroDailyReport> => {
    const unread: AeroReportPart[] = []
    const part = (name: AeroReportPart, read: () => Promise<AeroReportItem[]>) =>
      read().catch((error: unknown) => {
        console.warn(`[aero] The daily report could not read the ${name}`, error)
        unread.push(name)
        return []
      })
    const key = aeroAutonomyRepoKey(root)
    const items = await Promise.all([
      part('runs', () => readAeroRunNews(dataDirectory, root, since)),
      part('merges', async () =>
        (await readAeroDispatchLedger(dataDirectory)).merges.flatMap((merge) =>
          aeroAutonomyRepoKey(merge.source) === key &&
          merge.state !== 'waiting' &&
          Date.parse(merge.at) >= since
            ? [
                merge.state === 'merged'
                  ? { kind: 'merged' as const, title: merge.title }
                  : { kind: 'merge-stopped' as const, title: merge.title, detail: merge.reason }
              ]
            : []
        )
      ),
      part('suggestions', async () =>
        (await readAeroIntake(dataDirectory)).made.flatMap((made) =>
          made.repo === key && Date.parse(made.at) >= since
            ? [{ kind: 'suggested' as const, title: made.title }]
            : []
        )
      ),
      part('decisions', async () =>
        (await services.pending(root)).map((item) => ({
          kind: WAITS[item.kind],
          id: item.key,
          title: item.kind === 'credit' ? item.day : item.card.title,
          ...(item.kind === 'question' ? { detail: item.question.question } : {})
        }))
      ),
      part('cards', async () =>
        (await services.held(root)).map((card) => ({ kind: 'wait-card' as const, ...card }))
      )
    ])
    const paused = !(await isAeroAutonomyArmed(dataDirectory))
    return { since, items: items.flat(), paused, unread }
  }

  const send = async (root: string, report: AeroDailyReport): Promise<void> => {
    const waiting = report.items.filter(({ kind }) => kind.startsWith('wait-')).length
    await services.deliver({
      root,
      summary: translate(
        'aero.report.summary',
        'Autopilot in {{project}}: {{news}} new, {{waiting}} waiting for you',
        { project: basename(root), news: report.items.length - waiting, waiting }
      ),
      body: [
        ...aeroReportLines(translate, report, 'agents').map(({ text }) => text),
        ...aeroReportNotes(translate, report)
      ].join('\n')
    })
  }

  /** Sends what is new in a project. What could not be delivered is still new at the next check. */
  const check = async (root: string, lastAt: number | null): Promise<void> => {
    const at = now()
    const last = (await readAeroIntake(dataDirectory)).reported[aeroAutonomyRepoKey(root)]
    const since = aeroReportSince(last?.at ?? lastAt, at),
      before = last?.waiting ?? []
    const report = await gather(root, since)
    const standing = aeroReportStanding(report)
    if (isAeroReportNews(report, before)) {
      try {
        await send(root, report)
      } catch (error) {
        await rememberAeroReport(dataDirectory, root, { at: since, waiting: before })
        throw error
      }
    }
    await rememberAeroReport(dataDirectory, root, {
      at,
      // A part that could not be read says nothing about what waited there.
      waiting: report.unread.length > 0 ? [...new Set([...standing, ...before])] : standing
    })
  }

  return {
    /** Sends today's report when it is due, then says how long until the next one. */
    tick: async (): Promise<number | null> => {
      if (ticking || services.closing()) {
        return BUSY_MS
      }
      ticking = true
      try {
        const claim = await claimAeroReport(dataDirectory, now())
        if (claim) {
          const { grants } = await readSavedAeroAutonomyControl(dataDirectory)
          for (const root of await services.roots()) {
            if (allowsAeroSuggestions(grants[aeroAutonomyRepoKey(root)] ?? 'off')) {
              await check(root, claim.lastAt).catch((error: unknown) => {
                console.error('[aero] A daily report was not delivered', error)
              })
            }
          }
        }
        return untilAeroReport((await readAeroIntake(dataDirectory)).report, now())
      } finally {
        ticking = false
      }
    },
    status: async (root: string): Promise<AeroReportStatus> => {
      const { report, reported } = await readAeroIntake(dataDirectory)
      const { enabled, time, lastAt } = report
      const last = reported[aeroAutonomyRepoKey(root)]
      return {
        enabled,
        time,
        lastAt,
        report: await gather(root, aeroReportSince(last?.at ?? lastAt, now()))
      }
    }
  }
}
