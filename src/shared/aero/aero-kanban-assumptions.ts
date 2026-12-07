/**
 * The assumptions to show: AeroFortress's translation when it was written in the reader's language
 * and still lines up with the English list, else the English list itself.
 */
export function aeroAssumptionsFor(
  spec: { assumptions: string[]; assumptionsTr?: { lang: string; items: string[] } },
  locale: string
): string[] {
  const { assumptionsTr } = spec
  const language = (code: string) => code.toLowerCase().split(/[-_]/)[0]
  return assumptionsTr !== undefined &&
    assumptionsTr.items.length === spec.assumptions.length &&
    language(assumptionsTr.lang) === language(locale)
    ? assumptionsTr.items
    : spec.assumptions
}
