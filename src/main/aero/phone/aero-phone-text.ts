import { homedir } from 'node:os'
import { redactString } from '../../../shared/observability/redactor'

/** Telegram refuses more than 4096. */
const MAX_TEXT = 3500

const escaped = (text: string) => text.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')

/** Board and agent text leaves the computer here: no secrets, no home path, no characters that reorder it. */
export function aeroPhoneText(text: string, max = MAX_TEXT, home = homedir()): string {
  const folder = home.split(/[\\/]/).filter(Boolean).map(escaped)
  // A home that is a drive or `/` would match everywhere.
  const homePath = folder.length > 1 && new RegExp(`/?${folder.join('[\\\\/]+')}`, 'gi')
  const redacted = redactString(text)
  const safe = (homePath ? redacted.replace(homePath, '~') : redacted).replace(
    /(?![\n])[\p{Cc}\p{Bidi_Control}]/gu,
    ' '
  )
  // Cut last: a clipped secret no longer looks like one.
  return safe.length <= max ? safe : `${safe.slice(0, max - 1).replace(/[\uD800-\uDBFF]$/, '')}…`
}

export const aeroPhoneLine = (text: string, max = 300): string =>
  aeroPhoneText(text, Number.MAX_SAFE_INTEGER).replace(/\s+/g, ' ').trim().slice(0, max)
