import { redactSecretLike } from '../crash-reporting/crash-report-redaction'
import { redactServerPaths } from '../observability/server-path-redaction'

/** What identifies the person on this computer; every one of these leaves the text. */
export type AeroCrashIdentity = {
  homeDirectory: string
  usernames: string[]
  hostname: string
}

const NAME = String.raw`[^\\/:*?"<>|\r\n]+`
// A folder may hold spaces while a separator follows it; the file may while an extension does.
const PATH_REST = String.raw`[\\/]+(?:${NAME}[\\/]+)*(?:[^\\/:*?"<>|\s()]+(?: [^\\/:*?"<>|\s()]+){0,3}?\.[A-Za-z0-9]{1,8}(?![A-Za-z0-9])|[^\\/:*?"<>|\s()]*)`
const ROOTED_PATHS = [
  new RegExp(String.raw`(?<![A-Za-z0-9])[A-Za-z]:${PATH_REST}`, 'gu'),
  new RegExp(String.raw`(?<!\\)\\\\+[^\\/\s"'<>]+${PATH_REST}`, 'gu'),
  new RegExp(String.raw`(?<![A-Za-z0-9.])/(?:Users|home|root|mnt|Volumes)${PATH_REST}`, 'gu'),
  new RegExp(String.raw`(?<![\p{L}\p{N}.~/])/[\p{L}\p{N}._-]+(?=/)${PATH_REST}`, 'gu')
]
/** Where a path with spaces ends is a guess, so the rest of its line goes too, but not its position. */
const PATH_TO_LINE_END = /\[redacted-path\]((?::\d+){0,2}).*/g
const EMAIL =
  /(?<![\p{L}\p{N}._%+-])[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)*\.\p{L}{2,}/gu
const TOKENS = [
  /\beyJ[A-Za-z0-9_-]{8,2048}\.[A-Za-z0-9_-]{8,}(?:\.[A-Za-z0-9_-]*)?/g,
  /\b(?:npm|hf)_[A-Za-z0-9]{20,}/g,
  /\bAIza[A-Za-z0-9_-]{30,}/g,
  /\b(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{10,}/g,
  /\bBasic\s+[A-Za-z0-9+/]{16,}={0,2}/gi,
  /(?<![A-Za-z0-9])(?=[a-f]*\d)[a-f0-9]{40,}(?![A-Za-z0-9])/gi,
  // Any long run mixing cases and digits: a token whose prefix nobody listed.
  /(?<![A-Za-z0-9_-])(?=[A-Za-z0-9_-]*[a-z])(?=[A-Za-z0-9_-]*[A-Z])(?=[A-Za-z0-9_-]*\d)[A-Za-z0-9_-]{32,}/g
]
const QUOTED = String.raw`"[^"\r\n]*"?|'[^'\r\n]*'?`
const PASSWORD = new RegExp(
  String.raw`\b((?:[A-Za-z0-9_]+_)?(?:pwd|passwd|passphrase|pass(?==)))\\?["']?\s*[:=]\s*(?:${QUOTED}|[^\s&,;]+)`,
  'gi'
)
// A header's value, never prose about one: quoted, after a scheme, holding a pair, or the last word.
const HEADER = new RegExp(
  String.raw`\b((?:set-)?cookie|(?:proxy-)?authorization)\\?["']?\s*[:=]\s*(?:\\?(?:${QUOTED})|(?:basic|bearer|digest|negotiate|ntlm|token)\s+[^\r\n]+|(?=[^\r\n]{0,1024}=)[^\r\n]+|\S{1,1024}[ \t]*$)`,
  'gim'
)

/** `user:password@host` up to the last @, one word at a time: a pattern over the text is quadratic. */
function withoutUserInfo(word: string): string {
  let at = word.lastIndexOf('@')
  while (at > 0 && !/[\w-]/.test(word.charAt(at + 1))) {
    at = word.lastIndexOf('@', at - 1)
  }
  const user = at > 0 ? /(?<![\w.\]%+-])[\w.%+-]+:(?!$)/.exec(word.slice(0, at)) : null
  return user ? `${word.slice(0, user.index)}[redacted-credential]${word.slice(at)}` : word
}

/** `text` without URL credentials, passwords, session headers, keys and tokens. */
export function redactAeroSecrets(text: string): string {
  let out = text
    // First, and up to the last @: a password may hold characters any later pattern stops at.
    .replace(/([a-z][a-z0-9+.-]{0,30}:\/\/)[^\s/]*@/gi, '$1[redacted-credential]@')
    .replace(/[^\s/]+/g, withoutUserInfo)
    .replace(HEADER, '$1=[redacted]')
    .replace(PASSWORD, '$1=[redacted]')
  for (const pattern of TOKENS) {
    out = out.replace(pattern, '[redacted-secret]')
  }
  return redactSecretLike(out)
}

const WINDOW = 4_000
const WINDOW_STEP = 3_000

/** Whether `text` holds a credential. Overlapping windows keep a long crafted text from freezing the app. */
export function holdsAeroSecret(text: string): boolean {
  for (
    let start = 0;
    start === 0 || start + WINDOW - WINDOW_STEP < text.length;
    start += WINDOW_STEP
  ) {
    const window = text.slice(start, start + WINDOW)
    if (redactAeroSecrets(window) !== window) {
      return true
    }
  }
  return false
}

function escaped(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** The home folder may live outside Users, so its own spelling goes first, whatever its separators. */
function withoutHome(text: string, home: string[], rooted: boolean): string {
  if (home.length < 2) {
    return text
  }
  const start = rooted ? String.raw`(?<![\\/])[\\/]+` : ''
  const pattern = start + home.map(escaped).join(String.raw`[\\/]+`)
  return text.replace(
    new RegExp(String.raw`${pattern}(?![\p{L}\p{N}])(?:${PATH_REST})?`, 'giu'),
    '[redacted-path]'
  )
}

/** Longest first, so a whole name never leaves its last part behind. */
function identityNames(home: string[], { usernames, hostname }: AeroCrashIdentity) {
  const people = [...usernames, home.at(-1) ?? '']
  const parts = people.flatMap((name) => {
    const words = name.split(/\s+/).filter(Boolean)
    return words.length > 1 ? words : []
  })
  return [
    ...people.map((name) => [name, '[redacted-user]'] as const),
    [hostname, '[redacted-host]'] as const,
    [hostname.split('.')[0] ?? '', '[redacted-host]'] as const,
    ...parts.map((part) => [part, '[redacted-user]'] as const)
  ].filter(([name]) => name.length > 1)
}

/** `text` without paths, account names, the computer's name, emails or tokens. */
export function redactAeroCrashText(text: string, identity: AeroCrashIdentity): string {
  const home = identity.homeDirectory.split(/[\\/]+/).filter(Boolean)
  let out = withoutHome(redactAeroSecrets(text), home, /^[\\/]/.test(identity.homeDirectory))
  for (const pattern of ROOTED_PATHS) {
    out = out.replace(pattern, '[redacted-path]')
  }
  out = redactServerPaths(out)
    .replaceAll('[redacted:path]', '[redacted-path]')
    .replace(PATH_TO_LINE_END, '[redacted-path]$1')
    .replace(EMAIL, '[redacted-email]')
  for (const [name, label] of identityNames(home, identity)) {
    for (const spelling of new Set([name, name.replaceAll(' ', '%20')])) {
      // A marker already in the text is matched first and kept, or a user named "path" would break it.
      const pattern = new RegExp(
        String.raw`\[redacted[^\]\n]{0,20}\]|(?<![\p{L}\p{N}])${escaped(spelling)}(?![\p{L}\p{N}])`,
        'giu'
      )
      out = out.replace(pattern, (found) => (found.startsWith('[redacted') ? found : label))
    }
  }
  return out
}
