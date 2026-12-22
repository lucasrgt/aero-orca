import type { CrashReportRecord } from '../crash-reporting/crash-reporting'
import { sliceAtCodeUnitLimit } from '../text/surrogate-safe-text-slice'

export const AERO_CRASH_ISSUES_URL = 'https://github.com/lucasrgt/aero-orca/issues/new'
export const MAX_AERO_CRASH_TITLE = 160

export type AeroCrashPreview = {
  /** Names this exact text in main, which opens the issue from its own copy. */
  id: string
  /** Null when no crash was captured and the user is writing one up. */
  reportId: string | null
  title: string
  /** Exactly what a click takes to GitHub, already redacted. */
  text: string
  /** The link holds only the start of `text`, so the click also needs the whole of it copied. */
  shortened: boolean
}

export type AeroCrashApi = {
  latest: () => Promise<CrashReportRecord | null>
  preview: (args: { reportId?: string; notes?: string }) => Promise<AeroCrashPreview>
  /** Opens a prefilled issue in the browser; nothing is posted until the user submits it there. */
  openIssue: (previewId: string) => Promise<void>
}

function issueUrl(title: string, body: string): string {
  // A lone surrogate would make encodeURIComponent throw.
  const encoded = (value: string) =>
    encodeURIComponent(value.replace(/\p{Surrogate}/gu, '\uFFFD')).replaceAll('%20', '+')
  return `${AERO_CRASH_ISSUES_URL}?title=${encoded(title)}&body=${encoded(body)}`
}

// In a fence nothing in the report can mention people or link issues.
const fenced = (text: string) => `\`\`\`text\n${text.replaceAll('```', "'''")}\n\`\`\``
const PASTE_NOTE = 'Shortened to fit the link. Paste the copied report here.'

/** The prefilled issue, holding as much of the start of `text` as `limit` allows. */
export function aeroCrashIssueLink(
  title: string,
  text: string,
  limit: number
): { url: string; shortened: boolean } {
  const whole = issueUrl(title, fenced(text))
  if (whole.length <= limit) {
    return { url: whole, shortened: false }
  }
  const cutAt = (length: number) =>
    issueUrl(title, `${fenced(sliceAtCodeUnitLimit(text, length).trimEnd())}\n\n${PASTE_NOTE}`)
  let fits = 0
  let tooLong = text.length
  while (tooLong - fits > 1) {
    const middle = Math.floor((fits + tooLong) / 2)
    if (cutAt(middle).length <= limit) {
      fits = middle
    } else {
      tooLong = middle
    }
  }
  return { url: cutAt(fits), shortened: true }
}
