/** One value of a document, named by its own key, so what nobody foresaw is still shown. */
export type AeroFact = { key: string; value: string }

/** Characters that show as nothing become their code: a person must see all that an agent would read. */
export function visibleAeroText(text: string): string {
  return text.replace(
    /(?![\n\t]|\uFE0F)[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}]/gu,
    (character) => `[U+${character.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}]`
  )
}

/** The text as someone who copies its visible part may read it. */
export const withoutHiddenAeroText = (text: string): string =>
  text.replace(/(?![\n\t])[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}]/gu, '')

const isGroup = (value: unknown): value is object => typeof value === 'object' && value !== null

/** Every value of a document in its own order; the items of a list of groups are numbered from 1. */
export function aeroFactsOf(value: unknown, key = ''): AeroFact[] {
  const under = (name: string) => (key ? `${key}.${visibleAeroText(name)}` : visibleAeroText(name))
  if (Array.isArray(value)) {
    return value.some(isGroup)
      ? value.flatMap((item: unknown, index) => aeroFactsOf(item, under(String(index + 1))))
      : [{ key, value: visibleAeroText(value.map(String).join('\n')) }]
  }
  return isGroup(value)
    ? Object.entries(value).flatMap(([name, item]) => aeroFactsOf(item, under(name)))
    : [{ key, value: value === null || value === undefined ? '' : visibleAeroText(String(value)) }]
}
