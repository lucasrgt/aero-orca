import { redactSecretLike } from '../crash-reporting/crash-report-redaction'
import { redactProviderTokens } from '../observability/redactor'

/** Pasted logs can be megabytes: only the ends are ever used, so only they are scanned. */
const MAX_SCANNED_CHARS = 50_000

/** Tokens, keys, credentialed URLs and `password=` values out; everything else as written. */
export function redactAeroCuratorText(text: string): string {
  return redactSecretLike(redactProviderTokens(text))
}

/** Redacted first, then cut, so no half of a secret is left at the cut. The ends stay. */
export function fitAeroCuratorText(text: string, head: number, tail: number): string {
  const trimmed = text.trim()
  if (trimmed.length <= MAX_SCANNED_CHARS * 2) {
    const chars = [...redactAeroCuratorText(trimmed)]
    return chars.length <= head + tail ? chars.join('') : joinEnds(chars, chars, head, tail)
  }
  return joinEnds(
    [...redactAeroCuratorText(trimmed.slice(0, MAX_SCANNED_CHARS))],
    [...redactAeroCuratorText(trimmed.slice(-MAX_SCANNED_CHARS))],
    head,
    tail
  )
}

function joinEnds(start: string[], end: string[], head: number, tail: number): string {
  return `${start.slice(0, head).join('')}\n[…]\n${end.slice(-tail).join('')}`
}
