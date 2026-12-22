import { redactSecretLike } from '../crash-reporting/crash-report-redaction'
import { redactProviderTokens } from '../observability/redactor'

const REDACTED = '[redacted]'
const NAME = String.raw`(?:senhas?|passwords?|passwd|passphrase|passcode|pwd|segredos?|secret|token|credenciais|credencial|credentials?|(?:api|access|private|secret)[ _-]?key|chave (?:de api|secreta|privada|de acesso))`
const QUOTED = String.raw`"[^"\r\n]*"?|'[^'\r\n]*'?|\x60[^\x60\r\n]*\x60?`
const SUBJECT = String.raw`${NAME}(?:\s+(?:for|of|to|from|on|in|do|da|de|dos|das|no|na|para)(?:\s+[^\s.,;:!?]{1,40}){1,4}?)?`
// "The token is cached" is prose: a value has a digit or a symbol, and is no small count.
const SECRET_SHAPED = String.raw`(?!\d{1,3}%?(?![^\s.,;:!?)]))(?=[^\s"'\x60]{0,200}[\d!@#$%^&*=+~|\\_]|[^\s"'\x60-]{1,100}-[^\s"'\x60-]{1,100}-)`
// What follows "the password was changed to" when no password does.
const PLAIN_WORD = String.raw`(?!(?:a|an|the|not|now|never|always|only|also|still|required|optional|needed|missing|wrong|invalid|expired|empty|set|unset|sent|stored|saved|kept|read|hashed|encrypted|checked|validated|handled|generated|rotated|managed|used|valid|in|on|at|by|from|for|of|um|uma|o|não|nunca|sempre|agora|obrigatóri[ao]|opcional|necessári[ao]|inválid[ao]|expirad[ao]|vazi[ao]|guardad[ao]|salv[ao]|lid[ao]|enviad[ao]|gerad[ao]|criptografad[ao]|validad[ao]|usad[ao]|em|no|na|do|da|de|por|para|pelo|pela)(?![\p{L}\p{N}]))`

/** Only what the shared redactors miss: Portuguese and prose labels, camelCase, any URL scheme. */
const CURATOR_PATTERNS: [RegExp, string][] = [
  // An encoded blob teaches nothing, and the shared patterns take seconds on one.
  [/(?<!\S)\S{4000,}/g, '[…]'],
  [/\b(?:APP_USR|TEST)-(?=[\w-]{0,100}\d)[\w-]{16,}/g, REDACTED],
  // A password may hold any character, `@` and `/` included: up to the last `@` of the address.
  [/\b([a-z][a-z0-9+.-]{0,30}:\/\/)[^\s/:@"'`<>]{0,200}:[^\s"'`<>]{0,500}@/gi, `$1${REDACTED}@`],
  [/\b([a-z][a-z0-9+.-]{0,30}:\/\/)[^\s/@"'`<>]{1,500}@/gi, `$1${REDACTED}@`],
  // The same address cut before its `@`; a port is digits only.
  [
    /\b([a-z][a-z0-9+.-]{0,30}:\/\/)[^\s/:@"'`<>[\]]+:(?!\d+(?:[/\s?#,.;)]|$))[^\s"'`<>]+/gi,
    `$1${REDACTED}`
  ],
  [/(?<![\w.%+-])[\w.%+-]{1,64}:[^\s:@/"'`<>]{3,}@(?=[\w-])/g, `${REDACTED}@`],
  [
    new RegExp(
      String.raw`(${NAME}["'\x60]?\s{0,3}(?::=|=>|[:=]))\s*(?:${QUOTED}|(?:Bearer\s+)?[^\s"'\x60]+)`,
      'giu'
    ),
    `$1 ${REDACTED}`
  ],
  [
    new RegExp(
      String.raw`(${SUBJECT}\s+(?:is|was|are|é|eh|era|será|são)(?:\s+(?:now|still|just|agora|ainda))?\s*:?\s+)(?:${QUOTED}|${SECRET_SHAPED}[^\s"'\x60]+)`,
      'giu'
    ),
    `$1${REDACTED}`
  ],
  [
    new RegExp(
      String.raw`(${SUBJECT}\s+(?:(?:is|was|foi|has been)\s+)?(?:changed|set|updated|rotated|reset|mudou|mudada|alterada|trocada|atualizada)\s+(?:to|para|pra)\s*:?\s+)(?:${QUOTED}|${PLAIN_WORD}[^\s"'\x60]+)`,
      'giu'
    ),
    `$1${REDACTED}`
  ],
  [
    new RegExp(
      String.raw`((?:senha|password|passphrase)\s+)(?:${QUOTED}|(?=[^\s"'\x60]*\d)[^\s"'\x60]{6,})`,
      'giu'
    ),
    `$1${REDACTED}`
  ]
]

/** Tokens, keys, credentialed URLs and named passwords out; everything else as written. */
export function redactAeroCuratorText(text: string): string {
  let redacted = text
  for (const [pattern, marker] of CURATOR_PATTERNS) {
    redacted = redacted.replace(pattern, marker)
  }
  return redactSecretLike(redactProviderTokens(redacted))
}

const SCAN_CHARS = 32_000
/** Longer than any one secret: the text this close to where a scan was cut may be half of one. */
const CUT_MARGIN = 10_000

/** `length` characters from one end of the redacted text, scanning only as much of it as needed. */
function redactedEnd(text: string, length: number, end: 'head' | 'tail'): string[] {
  for (let scanned = SCAN_CHARS + length * 2; ; scanned *= 4) {
    const whole = scanned >= text.length
    const part = whole ? text : end === 'head' ? text.slice(0, scanned) : text.slice(-scanned)
    const chars = [...redactAeroCuratorText(part)]
    if (whole || chars.length >= length + CUT_MARGIN) {
      return end === 'head'
        ? chars.slice(0, length)
        : chars.slice(Math.max(0, chars.length - length))
    }
  }
}

/** The first `length` characters of the text as redacted, on one line. */
export function excerptAeroCuratorText(text: string, length: number): string {
  // More than asked for, since folding line breaks and indentation shortens it.
  const line = redactedEnd(text, length * 20, 'head')
    .join('')
    .trim()
    .replaceAll(/\s+/g, ' ')
  return [...line].slice(0, length).join('')
}

/** Redacted first, then cut, so no half of a secret is left at the cut. The ends stay. */
export function fitAeroCuratorText(text: string, head: number, tail: number): string {
  const trimmed = text.trim()
  if (trimmed.length <= SCAN_CHARS) {
    const chars = [...redactAeroCuratorText(trimmed)]
    if (chars.length <= head + tail) {
      return chars.join('')
    }
  }
  return `${redactedEnd(trimmed, head, 'head').join('')}\n[…]\n${redactedEnd(trimmed, tail, 'tail').join('')}`
}
