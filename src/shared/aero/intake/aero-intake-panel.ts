import type { AeroDailyReport, AeroReportSchedule } from './aero-daily-report'
import type { AeroSuggestReason } from './aero-suggest-gate'

export type AeroSuggestLast = {
  at: string
  /** `claimed`: the look began and nothing came back, so the app was closed or it crashed. */
  outcome: 'claimed' | 'made' | 'nothing' | 'failed'
  count: number
  detail: string
}

/** Suggestions and GitHub issues of one project, as the Autonomy tab shows them. */
export type AeroIntakeStatus = {
  enabled: boolean
  reason: AeroSuggestReason
  last?: AeroSuggestLast
  /** The policy lists `github` as a source; the label then marks the issues to import. */
  github: { listed: boolean; label: string }
}

export type AeroIssueImportResult = {
  repository: string
  created: number
  known: number
  untrusted: { number: number; author: string }[]
  /** GitHub may hold more labelled issues than one import reads. */
  truncated: boolean
}

export type AeroReportStatus = Pick<AeroReportSchedule, 'enabled' | 'time'> & {
  lastAt: number | null
  report: AeroDailyReport
}

export type AeroIntakePanelApi = {
  intake: (args: { path: string }) => Promise<AeroIntakeStatus>
  setSuggestions: (args: { path: string; enabled: boolean }) => Promise<AeroIntakeStatus>
  importIssues: (args: { path: string }) => Promise<AeroIssueImportResult>
  report: (args: { path: string }) => Promise<AeroReportStatus>
  setReport: (args: { path: string; enabled: boolean; time: string }) => Promise<AeroReportStatus>
}
