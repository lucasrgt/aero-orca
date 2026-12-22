import { redactSecretLike } from '../crash-reporting/crash-report-redaction'
import type { CrashReportRecord } from '../crash-reporting/crash-reporting'
import { redactServerPaths } from '../observability/server-path-redaction'
import { sliceAtCodeUnitLimit } from '../text/surrogate-safe-text-slice'

export const AERO_CRASH_ISSUES_URL = 'https://github.com/lucasrgt/aero-orca/issues/new'
export const MAX_AERO_CRASH_TITLE = 160
export const MAX_AERO_CRASH_TEXT = 80_000

/** What identifies the person on this computer; every one of these leaves the text. */
export type AeroCrashIdentity = {
  homeDirectory: string
  usernames: string[]
  hostname: string
}

export type AeroCrashPreview = {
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
  openIssue: (args: { reportId?: string; title: string; text: string }) => Promise<void>
}

const NAME = String.raw`[^\\/:*?"<>|\r\n]+`
// A folder may hold spaces while a separator follows it; the last part ends at a space or an extension.
const PATH_REST = String.raw`[\\/]+(?:${NAME}[\\/]+)*(?:[^\\/:*?"<>|\s()]+(?: [^\\/:*?"<>|\s()]+){0,3}?\.[A-Za-z0-9]{1,8}(?![A-Za-z0-9])|[^\\/:*?"<>|\s()]*)`
const ROOTED_PATHS = [
  new RegExp(String.raw`(?<![A-Za-z0-9])[A-Za-z]:${PATH_REST}`, 'g'),
  new RegExp(String.raw`\\\\+[^\\/\s"'<>]+${PATH_REST}`, 'g'),
  new RegExp(String.raw`(?<![A-Za-z0-9.])/(?:Users|home|root|mnt|Volumes)${PATH_REST}`, 'g')
]
const EMAIL = /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)*\.\p{L}{2,}/gu
const TOKENS = [
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}(?:\.[A-Za-z0-9_-]*)?/g,
  /\b(?:npm|hf)_[A-Za-z0-9]{20,}/g,
  /\bAIza[A-Za-z0-9_-]{30,}/g,
  /\b(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{10,}/g,
  /\bBasic\s+[A-Za-z0-9+/]{16,}={0,2}/gi,
  // Any long run mixing cases and digits: a token whose prefix nobody listed.
  /(?<![A-Za-z0-9_-])(?=[A-Za-z0-9_-]*[a-z])(?=[A-Za-z0-9_-]*[A-Z])(?=[A-Za-z0-9_-]*\d)[A-Za-z0-9_-]{32,}/g
]

function escaped(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function withoutIdentity(text: string, { homeDirectory, usernames, hostname }: AeroCrashIdentity) {
  let out = text
  // The home folder may live outside Users, so its own spelling goes first, whatever its separators.
  const home = homeDirectory.split(/[\\/]+/).filter(Boolean)
  if (home.length > 1) {
    const start = /^[\\/]/.test(homeDirectory) ? String.raw`[\\/]+` : ''
    const pattern = start + home.map(escaped).join(String.raw`[\\/]+`)
    out = out.replace(
      new RegExp(`${pattern}(?:${PATH_REST}|(?![\\p{L}\\p{N}]))`, 'giu'),
      '[redacted-path]'
    )
  }
  return {
    text: out,
    names: [
      ...[...usernames, home.at(-1) ?? ''].map((name) => [name, '[redacted-user]'] as const),
      [hostname, '[redacted-host]'] as const,
      [hostname.split('.')[0] ?? '', '[redacted-host]'] as const
    ].filter(([name]) => name.length > 1)
  }
}

/** `text` without paths, account names, the computer's name, emails or tokens. Safe to run twice. */
export function redactAeroCrashText(text: string, identity: AeroCrashIdentity): string {
  const { text: homeless, names } = withoutIdentity(redactSecretLike(text), identity)
  let out = homeless
  for (const pattern of ROOTED_PATHS) {
    out = out.replace(pattern, '[redacted-path]')
  }
  out = redactServerPaths(out).replaceAll('[redacted:path]', '[redacted-path]')
  for (const pattern of TOKENS) {
    out = out.replace(pattern, '[redacted-secret]')
  }
  out = out.replace(EMAIL, '[redacted-email]')
  for (const [name, label] of names) {
    for (const spelling of new Set([name, name.replaceAll(' ', '%20')])) {
      // A marker already in the text is matched first and kept, or a user named "path" would break it.
      const pattern = new RegExp(
        String.raw`\[redacted[^\]\n]*\]|(?<![\p{L}\p{N}])${escaped(spelling)}(?![\p{L}\p{N}])`,
        'giu'
      )
      out = out.replace(pattern, (found) => (found.startsWith('[redacted') ? found : label))
    }
  }
  return out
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
