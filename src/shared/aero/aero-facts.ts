/** One value of a document, named by its own key, so what nobody foresaw is still shown. */
export type AeroFact = { key: string; value: string }

const isGroup = (value: unknown): value is object => typeof value === 'object' && value !== null

/** Every value of a document in its own order; the items of a list of groups are numbered from 1. */
export function aeroFactsOf(value: unknown, key = ''): AeroFact[] {
  const under = (name: string) => (key ? `${key}.${name}` : name)
  if (Array.isArray(value)) {
    return value.some(isGroup)
      ? value.flatMap((item: unknown, index) => aeroFactsOf(item, under(String(index + 1))))
      : [{ key, value: value.map(String).join('\n') }]
  }
  return isGroup(value)
    ? Object.entries(value).flatMap(([name, item]) => aeroFactsOf(item, under(name)))
    : [{ key, value: value === null || value === undefined ? '' : String(value) }]
}
