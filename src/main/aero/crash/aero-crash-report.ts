import os from 'node:os'
import type { CrashReportStore } from '../../crash-reporting/reports/crash-report-store'
import { buildUncapturedCrashReportText } from '../../ipc/crash-reporting/crash-reporting-submission'
import {
  aeroCrashIssueLink,
  MAX_AERO_CRASH_TITLE,
  redactAeroCrashText,
  type AeroCrashIdentity,
  type AeroCrashPreview
} from '../../../shared/aero/aero-crash-issue'
import {
  formatCrashReportText,
  type CrashReportRecord
} from '../../../shared/crash-reporting/crash-reporting'
import { sliceAtCodeUnitLimit } from '../../../shared/text/surrogate-safe-text-slice'

// Windows opens no link longer than 2081 characters, and GitHub refuses very long ones.
const LINK_LIMIT = process.platform === 'win32' ? 2_000 : 7_500

export function aeroCrashIdentity(): AeroCrashIdentity {
  const usernames = [process.env.USERNAME, process.env.USER, process.env.LOGNAME]
  try {
    usernames.push(os.userInfo().username)
  } catch {
    // An account with no passwd entry has only its environment names.
  }
  return {
    homeDirectory: os.homedir(),
    usernames: [...new Set(usernames.filter((name): name is string => Boolean(name)))],
    hostname: os.hostname()
  }
}

function issueTitle(report: CrashReportRecord | null): string {
  if (!report) {
    return `Crash on ${process.platform}`
  }
  const surface = typeof report.details.surface === 'string' ? ` in ${report.details.surface}` : ''
  const exit = report.exitCode === null ? '' : ` (exit ${report.exitCode})`
  return `Crash: ${report.processType} ${report.reason}${surface}${exit} on ${report.platform}`
}

export async function previewAeroCrash(
  store: CrashReportStore,
  { reportId, notes }: { reportId?: string; notes?: string },
  identity: AeroCrashIdentity = aeroCrashIdentity()
): Promise<AeroCrashPreview> {
  const report = reportId ? await store.getById(reportId) : null
  if (reportId && !report) {
    throw new Error('This crash report is no longer saved')
  }
  const title = sliceAtCodeUnitLimit(
    redactAeroCrashText(issueTitle(report), identity).replace(/\s+/g, ' '),
    MAX_AERO_CRASH_TITLE
  )
  const text = redactAeroCrashText(
    report ? formatCrashReportText(report, notes) : buildUncapturedCrashReportText(notes),
    identity
  )
  return {
    reportId: report?.id ?? null,
    title,
    text,
    shortened: aeroCrashIssueLink(title, text, LINK_LIMIT).shortened
  }
}

/** The link for the text the user was shown, refused if that text still names something private. */
export function aeroCrashIssueUrl(
  shown: { title: string; text: string },
  identity: AeroCrashIdentity = aeroCrashIdentity()
): string {
  if (
    redactAeroCrashText(shown.title, identity) !== shown.title ||
    redactAeroCrashText(shown.text, identity) !== shown.text
  ) {
    throw new Error('The crash report changed after it was shown')
  }
  return aeroCrashIssueLink(shown.title, shown.text, LINK_LIMIT).url
}
