/** Control characters, text-direction controls, separators and invisible tag characters. */
const HIDDEN = /[^\P{Cc}\n\t]|\p{Bidi_Control}|[\u2028\u2029\uFEFF]|[\u{E0000}-\u{E007F}]/gu

/** Text a model or a web page wrote, without what hides or reorders it, cut to `max` characters. */
export function radarText(value: unknown, max: number): string {
  if (typeof value !== 'string') {
    return ''
  }
  // No character takes more than two units, so a huge value is never scanned whole.
  const near = value.trimStart().slice(0, max * 4)
  return [...near.replace(HIDDEN, '').trim()].slice(0, max).join('')
}

export function radarLine(value: unknown, max: number): string {
  return typeof value === 'string'
    ? radarText(
        value
          .slice(0, max * 8)
          .split(/\s+/)
          .join(' '),
        max
      )
    : ''
}

/** Text placed between the tags of a prompt, which it must not be able to close. */
export function radarFenced(value: string): string {
  return value.replaceAll('<', '&lt;').replaceAll('>', '&gt;')
}

/** Only web addresses are kept, and the page opens nothing else. */
export function isRadarUrl(value: string): boolean {
  return value.length <= 500 && /^https?:\/\/[^\s\p{Cc}\p{Bidi_Control}]+$/iu.test(value)
}
