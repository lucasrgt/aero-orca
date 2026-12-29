import { randomUUID } from 'node:crypto'
import type { CrashReportStore } from '../../crash-reporting/reports/crash-report-store'
import { buildUncapturedCrashReportText } from '../../ipc/crash-reporting/crash-reporting-submission'
import {
  aeroCrashIssueLink,
  MAX_AERO_CRASH_TITLE,
  type AeroCrashPreview
} from '../../../shared/aero/aero-crash-issue'
import {
  redactAeroCrashText,
  type AeroCrashIdentity
} from '../../../shared/aero/aero-crash-redaction'
import {
  formatCrashReportText,
  type CrashReportRecord
} from '../../../shared/crash-reporting/crash-reporting'
import { sliceAtCodeUnitLimit } from '../../../shared/text/surrogate-safe-text-slice'
import { aeroCrashIdentity } from './aero-crash-identity'

// Windows opens no link longer than 2081 characters, and GitHub refuses very long ones.
const LINK_LIMIT = process.platform === 'win32' ? 2_000 : 7_500
/** Typing notes makes a preview per pause; only the newest can still be on screen. */
const MAX_SHOWN = 20
const shown = new Map<string, AeroCrashPreview>()

function issueTitle(report: CrashReportRecord | null): string {
  if (!report) {
    return `Crash on ${process.platform}`
  }
  const surface = typeof report.details.surface === 'string' ? ` in ${report.details.surface}` : ''
  const exit = report.exitCode === null ? '' : ` (exit ${report.exitCode})`
  return `Crash: ${report.processType} ${report.reason}${surface}${exit} on ${report.platform}`
}

export async function previewAeroCrash(
  store: Pick<CrashReportStore, 'getById'>,
  { reportId, notes: typed }: { reportId?: string; notes?: string },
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
  // Before upstream formats them: its own redaction cuts a path at its first space.
  const notes = typed && redactAeroCrashText(typed, identity)
  const text = redactAeroCrashText(
    report ? formatCrashReportText(report, notes) : buildUncapturedCrashReportText({ notes }),
    identity
  )
  const preview = {
    id: randomUUID(),
    reportId: report?.id ?? null,
    title,
    text,
    shortened: aeroCrashIssueLink(title, text, LINK_LIMIT).shortened
  }
  shown.set(preview.id, preview)
  if (shown.size > MAX_SHOWN) {
    shown.delete(shown.keys().next().value!)
  }
  return preview
}

/** The link for a preview, from the very text the user was shown. */
export function shownAeroCrashIssue(id: string): { url: string; reportId: string | null } {
  const preview = shown.get(id)
  if (!preview) {
    throw new Error('This crash preview is no longer open')
  }
  const { title, text, reportId } = preview
  return { url: aeroCrashIssueLink(title, text, LINK_LIMIT).url, reportId }
}
