import { homedir } from 'node:os'
import { visibleAeroText } from '../../../shared/aero/aero-facts'
import { redactString } from '../../../shared/observability/redactor'
import { sliceAtGraphemeCodeUnitLimit } from '../../../shared/text/surrogate-safe-text-slice'
import { redactTelegramMarkdown } from './aero-telegram-redaction'

/** Telegram refuses more than 4096. */
const MAX_TEXT = 3500

const escaped = (text: string) => text.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')

/** What the owner would have to see for a text to be shown whole. */
export const aeroPhoneWhole = (text: string): string =>
  visibleAeroText(text.replace(/\r\n?/g, '\n'))

const clip = (text: string, max: number): string =>
  text.length <= max ? text : `${sliceAtGraphemeCodeUnitLimit(text, max - 1)}…`

/** Every credential either redactor knows, taken out; do it before a cut, or part of one stays. */
export const withoutAeroSecrets = (text: string): string =>
  redactTelegramMarkdown(redactString(text))

function homePattern(home: string): RegExp | null {
  const [first, ...rest] = home.split(/[\\/]/).filter(Boolean)
  // A home that is a drive or `/` would match everywhere.
  if (rest.length === 0) {
    return null
  }
  const drive = /^([a-z]):$/i.exec(first)?.[1]
  // Git Bash and WSL write the same drive as a folder.
  const start = drive ? `(?:/?${drive}:|(?:/mnt)?/${drive})` : `/?${escaped(first)}`
  return new RegExp([start, ...rest.map(escaped)].join('[\\\\/]+'), 'gi')
}

function outgoing(text: string, home: string): string {
  const homePath = homePattern(home)
  const redacted = withoutAeroSecrets(text)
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
