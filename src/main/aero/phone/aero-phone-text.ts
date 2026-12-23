import { homedir } from 'node:os'
import { visibleAeroText } from '../../../shared/aero/aero-facts'
import { redactString } from '../../../shared/observability/redactor'
import { sliceAtGraphemeCodeUnitLimit } from '../../../shared/text/surrogate-safe-text-slice'

/** Telegram refuses more than 4096. */
const MAX_TEXT = 3500

const escaped = (text: string) => text.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')

/** What the owner would have to see for a text to be shown whole. */
export const aeroPhoneWhole = (text: string): string =>
  visibleAeroText(text.replace(/\r\n?/g, '\n'))

const clip = (text: string, max: number): string =>
  text.length <= max ? text : `${sliceAtGraphemeCodeUnitLimit(text, max - 1)}…`

function outgoing(text: string, home: string): string {
  const folder = home.split(/[\\/]/).filter(Boolean).map(escaped)
  // A home that is a drive or `/` would match everywhere.
  const homePath = folder.length > 1 && new RegExp(`/?${folder.join('[\\\\/]+')}`, 'gi')
  const redacted = redactString(text)
  return aeroPhoneWhole(homePath ? redacted.replace(homePath, '~') : redacted)
}

/** Board and agent text leaves the computer here: no secrets, no home path, nothing invisible; a cut is marked. */
export function aeroPhoneText(text: string, max = MAX_TEXT, home = homedir()): string {
  // Cut last: a clipped secret no longer looks like one.
  return clip(outgoing(text, home), max)
}

export const aeroPhoneLine = (text: string, max = 300): string =>
  clip(outgoing(text, homedir()).replace(/\s+/g, ' ').trim(), max)

/** An agent's words with a mark on every line, so none of them can pose as one of Aero's messages. */
export const aeroPhoneQuote = (text: string, max = 2800): string =>
  aeroPhoneText(text.trim(), max)
    .split(/[\n\u2028\u2029]/)
    .map((line) => `> ${line}`)
    .join('\n')

export const aeroPhoneWhen = (at: number, language: string): string =>
  new Intl.DateTimeFormat(language, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit'
  }).format(at)
