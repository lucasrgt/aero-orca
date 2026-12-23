import { replaceJwts } from '../../../shared/observability/jwt-redaction'

// Plain characters: it lands inside links, code and tables, where brackets would mean something.
const marker = (kind: string) => `REDACTED-${kind}`

const mixed = (value: string): boolean =>
  /[a-z]/.test(value) && /[A-Z]/.test(value) && /\d/.test(value)

/** Words joined by dashes are prose; a credential mixes cases and digits, or runs on without a break. */
function looksRandom(value: string): boolean {
  return (
    value.length >= 20 &&
    (mixed(value) ||
      (value.match(/[A-Za-z0-9]{16,}/g) ?? []).some(
        (run) => /[A-Za-z]/.test(run) && /\d/.test(run)
      ))
  )
}

const PREFIXED = [
  { kind: 'anthropic-key', re: /(?<![A-Za-z0-9])sk-ant-[A-Za-z0-9_-]{40,}/g },
  { kind: 'openai-key', re: /(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{32,}/g },
  { kind: 'github-token', re: /(?<![A-Za-z0-9])gh[pousr]_[A-Za-z0-9]{36,}/g },
  { kind: 'github-token', re: /(?<![A-Za-z0-9])github_pat_[A-Za-z0-9_]{22,}/g },
  { kind: 'aws-access-key-id', re: /(?<![A-Za-z0-9])AKIA[0-9A-Z]{16}(?![A-Za-z0-9])/g },
  { kind: 'slack-token', re: /(?<![A-Za-z0-9])xox[baprsoe]-[A-Za-z0-9-]{10,}/g },
  { kind: 'stripe-key', re: /(?<![A-Za-z0-9])[rs]k_(?:live|test)_[A-Za-z0-9]{16,}/g },
  { kind: 'google-key', re: /(?<![A-Za-z0-9])AIza[A-Za-z0-9_-]{35}/g },
  { kind: 'gitlab-token', re: /(?<![A-Za-z0-9])glpat-[A-Za-z0-9_-]{20,}/g },
  { kind: 'npm-token', re: /(?<![A-Za-z0-9])npm_[A-Za-z0-9]{36,}/g },
  { kind: 'telegram-token', re: /(?<!\d)\d{8,10}:AA[A-Za-z0-9_-]{33}/g }
]
const AWS_SECRET = /(aws_secret_access_key["'`]?\s*[:=]\s*["'`]?)[A-Za-z0-9/+=]{40}/gi
const BEARER = /\b(Bearer\s+["'`]?)([A-Za-z0-9._~+/=-]{20,})/gi
/** `user:password@` or `token@` in a web address; an email beside a link is neither. */
const USERINFO = /((?<![a-z])[a-z][a-z0-9+.]{1,20}:\/\/)([^\s/?#@()<>[\]"'`]+)@(?!sha256:)/gi

const KEY_BEGIN = /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----/g
const KEY_END = /-----END (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----/g
/** Line breaks, also escaped ones, with the quote, diff, bold, file name and line number marks agents put
 *  around a file. Each alternative starts and ends in only one way, so a mismatch stays linear. */
const KEY_GAP = String.raw`(?:\\+[rn]|[\s>|"'${'`'},+*-]|\d{1,6} {0,8}[:|→\t]|[A-Za-z_./][\w./-]{0,79}:\d{1,6}:)*`
const KEY_HEADERS = new RegExp(
  `${KEY_GAP}(?:Proc-Type|DEK-Info|Version|Comment|Hash):[^\\n\\\\]*`,
  'y'
)
const KEY_RUN = new RegExp(`(${KEY_GAP})([A-Za-z0-9+/=]+)`, 'y')

/** Where the key's own characters end, or null when none follow the marker. */
function keyMaterialEnd(text: string, from: number): number | null {
  let at = from
  KEY_HEADERS.lastIndex = at
  for (let headers = 0; headers < 20 && KEY_HEADERS.test(text); headers += 1) {
    at = KEY_HEADERS.lastIndex
  }
  let end: number | null = null
  for (;;) {
    KEY_RUN.lastIndex = at
    const found = KEY_RUN.exec(text)
    if (!found) {
      return end
    }
    const [, gap, run] = found
    if (run.length < 16 || !(mixed(run) || run.length >= 40)) {
      // The short last line of a key stands alone right under it.
      const alone = /^(?:["'`\\]|[ \t\r]*(?:\n|$))/.test(
        text.slice(KEY_RUN.lastIndex, KEY_RUN.lastIndex + 40)
      )
      const oneBreak = (gap.match(/\\n|\n/g) ?? []).length === 1
      return end !== null && alone && oneBreak ? KEY_RUN.lastIndex : end
    }
    end = at = KEY_RUN.lastIndex
  }
}

const holdsKeyRun = (text: string): boolean =>
  (text.match(/[A-Za-z0-9+/=]{40,}/g) ?? []).some(mixed)

/** Private keys, closed or not; a marker with no key after it is only words about one. */
function redactPrivateKeys(text: string): string {
  let out = ''
  let copied = 0
  let closing: { index: number; end: number } | null = { index: -1, end: 0 }
  KEY_BEGIN.lastIndex = 0
  for (let begin = KEY_BEGIN.exec(text); begin; begin = KEY_BEGIN.exec(text)) {
    const start = KEY_BEGIN.lastIndex
    const material = keyMaterialEnd(text, start)
    const from = material ?? start
    // Looked for again only once passed, or a text of opening markers alone takes quadratic time.
    if (closing && closing.index < from) {
      KEY_END.lastIndex = from
      const found = KEY_END.exec(text)
      closing = found && { index: found.index, end: KEY_END.lastIndex }
    }
    const next = text.slice(from).search(new RegExp(KEY_BEGIN.source))
    const closed = closing && (next === -1 || closing.index < from + next) ? closing : null
    // Marks nobody foresaw may hide the key's start, but not what lies between its two markers.
    if (material === null && !(closed && holdsKeyRun(text.slice(start, closed.index)))) {
      KEY_BEGIN.lastIndex = start
      continue
    }
    const end = closed?.end ?? from
    out += `${text.slice(copied, begin.index)}${marker('private-key')}`
    copied = KEY_BEGIN.lastIndex = end
  }
  return out + text.slice(copied)
}

/**
 * Credentials in a bot's words, taken out of the markdown before it is formatted and split. Stricter
 * than the diagnostics redactor: people read this, so ordinary prose, links and emails must survive.
 */
export function redactTelegramMarkdown(markdown: string): string {
  let out = redactPrivateKeys(markdown)
  for (const { kind, re } of PREFIXED) {
    out = out.replace(re, (found) =>
      kind === 'openai-key' && !looksRandom(found) ? found : marker(kind)
    )
  }
  return replaceJwts(out, marker('jwt'))
    .replace(AWS_SECRET, `$1${marker('aws-secret-access-key')}`)
    .replace(BEARER, (found, lead: string, value: string) =>
      looksRandom(value) ? `${lead}${marker('bearer-token')}` : found
    )
    .replace(USERINFO, (found, scheme: string, user: string) =>
      /^[^:]*:.+/.test(user) || looksRandom(user) ? `${scheme}${marker('login')}@` : found
    )
}
