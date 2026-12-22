import type { CopyTranslate } from '../../i18n/english-translate'
import { visibleAeroText } from '../aero-facts'
import { clipAeroText } from './aero-intake-signals'

export const AERO_REPORT_DEFAULT_TIME = '08:00'
const DAY_MS = 24 * 60 * 60_000
const SHOWN = 5

export type AeroReportKind =
  | 'delivered'
  | 'unfinished'
  | 'merged'
  | 'merge-stopped'
  | 'suggested'
  | 'wait-suggestion'
  | 'wait-question'
  | 'wait-delivery'
  | 'wait-card'
  | 'wait-credit'
export type AeroReportItem = { kind: AeroReportKind; title: string; detail?: string }

/** What Autopilot did in one project since `since`, and what waits for its owner. */
export type AeroDailyReport = {
  since: number
  items: AeroReportItem[]
  /** The owner has not resumed unattended work since the app started. */
  paused: boolean
  /** Parts that could not be read, so a missing line is never taken for “nothing”. */
  unread: AeroReportPart[]
}
export type AeroReportPart = 'runs' | 'merges' | 'suggestions' | 'decisions' | 'cards'

export function aeroLocalDay(at: number): string {
  const day = new Date(at),
    pad = (value: number) => String(value).padStart(2, '0')
  return `${day.getFullYear()}-${pad(day.getMonth() + 1)}-${pad(day.getDate())}`
}

function timeOn(at: number, time: string): number {
  const [hours, minutes] = time.split(':').map(Number)
  return new Date(at).setHours(hours, minutes, 0, 0)
}

export type AeroReportSchedule = {
  enabled: boolean
  /** Local time, `HH:MM`. */
  time: string
  lastDay: string | null
  lastAt: number | null
}

/** autopilot_digest.rs: once per local day, at its time or as soon as the app is open after it. */
export function isAeroReportDue(schedule: AeroReportSchedule, now: number): boolean {
  return (
    schedule.enabled && schedule.lastDay !== aeroLocalDay(now) && now >= timeOn(now, schedule.time)
  )
}

/** How long until the next report could be due, or null when it is switched off. */
export function untilAeroReport(schedule: AeroReportSchedule, now: number): number | null {
  if (!schedule.enabled) {
    return null
  }
  if (isAeroReportDue(schedule, now)) {
    return 0
  }
  const today = timeOn(now, schedule.time)
  return (today > now ? today : timeOn(new Date(now).setHours(36, 0, 0, 0), schedule.time)) - now
}

/** Since the last report; the first one looks back a day. */
export function aeroReportSince(lastAt: number | null, now: number): number {
  return lastAt !== null && lastAt <= now ? lastAt : now - DAY_MS
}

const ORDER: AeroReportKind[] = [
  'delivered',
  'merged',
  'merge-stopped',
  'unfinished',
  'suggested',
  'wait-delivery',
  'wait-question',
  'wait-suggestion',
  'wait-card',
  'wait-credit'
]

function kindName(t: CopyTranslate, kind: AeroReportKind): string {
  switch (kind) {
    case 'delivered':
      return t('aero.report.delivered', 'Delivered as a draft PR')
    case 'merged':
      return t('aero.report.merged', 'Merged by itself')
    case 'merge-stopped':
      return t('aero.report.mergeStopped', 'Not merged, yours to evaluate')
    case 'unfinished':
      return t('aero.report.unfinished', 'Runs that ended without a delivery')
    case 'suggested':
      return t('aero.report.suggested', 'Suggested')
    case 'wait-delivery':
      return t('aero.report.waitDelivery', 'Deliveries waiting for your evaluation')
    case 'wait-question':
      return t('aero.report.waitQuestion', 'Questions waiting for your answer')
    case 'wait-suggestion':
      return t('aero.report.waitSuggestion', 'Suggestions to accept or dismiss')
    case 'wait-card':
      return t('aero.report.waitCard', 'Ready cards waiting for you to let them run')
    case 'wait-credit':
      return t('aero.report.waitCredit', 'Credit request')
  }
}

export type AeroReportLine = { kind: AeroReportKind; waiting: boolean; text: string }

/** Nobody has read these yet, so agents are told how many there are and not what they say. */
const UNREAD_BY_OWNER: AeroReportKind[] = ['suggested', 'wait-suggestion', 'wait-card']

/** One line per kind. Titles come from cards, so they are shown with their invisible characters. */
export function aeroReportLines(
  t: CopyTranslate,
  report: Pick<AeroDailyReport, 'items'>,
  reader: 'owner' | 'agents' = 'owner'
): AeroReportLine[] {
  return ORDER.flatMap((kind) => {
    const items = report.items.filter((item) => item.kind === kind)
    if (items.length === 0) {
      return []
    }
    const titles = items
      .slice(0, SHOWN)
      .map(({ title, detail }) =>
        clipAeroText(
          visibleAeroText(detail ? `${title} (${detail})` : title).replace(/\s+/g, ' '),
          200
        )
      )
    const more = items.length > SHOWN ? ` · +${items.length - SHOWN}` : ''
    const said =
      reader === 'agents' && UNREAD_BY_OWNER.includes(kind) ? '' : `: ${titles.join(' · ')}${more}`
    return [
      {
        kind,
        waiting: kind.startsWith('wait-'),
        text: `${kindName(t, kind)} (${items.length})${said}`
      }
    ]
  })
}

function partName(t: CopyTranslate, part: AeroReportPart): string {
  switch (part) {
    case 'runs':
      return t('aero.report.partRuns', 'runs')
    case 'merges':
      return t('aero.report.partMerges', 'merges')
    case 'suggestions':
      return t('aero.report.partSuggestions', 'suggestions')
    case 'decisions':
      return t('aero.report.partDecisions', 'decisions')
    case 'cards':
      return t('aero.report.partCards', 'ready cards')
  }
}

/** What the lines alone would not say: parts that are missing, and that nothing runs until Resume. */
export function aeroReportNotes(
  t: CopyTranslate,
  { unread, paused }: Pick<AeroDailyReport, 'unread' | 'paused'>
): string[] {
  return [
    ...(unread.length > 0
      ? [
          t('aero.report.unread', 'Could not be read: {{parts}}.', {
            parts: unread.map((part) => partName(t, part)).join(', ')
          })
        ]
      : []),
    ...(paused
      ? [t('aero.report.paused', 'Unattended work is paused until you resume it in Orca.')]
      : [])
  ]
}
