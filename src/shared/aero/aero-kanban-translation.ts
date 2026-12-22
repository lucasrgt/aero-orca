// The language of a triage's mirrored translations (ui_language.rs), and reading them back. English is
// the source of every question and assumption and what an answer is stored as; a translation is shown
// only when it is in the reader's language and lines up with the English one for one.
import { normalizeUiLocaleTag } from '../i18n/ui-locale'
import { readString, readTables } from './aero-kanban-tables'
import { isAeroTomlTable, type AeroTomlTable } from './aero-toml-document-writer'

/**
 * The language tag a triage writes for an Orca locale, or undefined for English. AeroFortress compares
 * tags exactly and knows Portuguese as `pt-BR`, so Orca's `pt` is stored that way.
 */
export function aeroKanbanLanguage(locale: string): string | undefined {
  // a language pack's locale is `plugin:<publisher>.<name>/<tag>`
  const tag = normalizeUiLocaleTag(locale.slice(locale.lastIndexOf('/') + 1))
  if (tag === null || new Intl.Locale(tag).language === 'en') {
    return undefined
  }
  return tag === 'pt' ? 'pt-BR' : tag
}

/** The language name a model prompt uses, such as `Brazilian Portuguese (pt-BR)`. */
export function aeroKanbanLanguageName(language: string): string {
  return `${new Intl.DisplayNames(['en'], { type: 'language' }).of(language)} (${language})`
}

/** The language a board's translations are already in, for a writer that has no interface language. */
export function storedAeroKanbanLanguage(tree: AeroTomlTable): string | undefined {
  const translated = readTables(tree, 'card').flatMap((card) => [
    isAeroTomlTable(card.spec) ? card.spec.assumptions_tr : undefined,
    ...readTables(card, 'clarifications').map((question) => question.tr)
  ])
  for (const entry of translated) {
    const language = isAeroTomlTable(entry)
      ? aeroKanbanLanguage(readString(entry, 'lang'))
      : undefined
    if (language !== undefined) {
      return language
    }
  }
  return undefined
}

function isSameLanguage(a: string, b: string): boolean {
  const [first, second] = [a, b].map((locale) => {
    const tag = normalizeUiLocaleTag(locale.slice(locale.lastIndexOf('/') + 1))
    return tag === null ? null : new Intl.Locale(tag).maximize()
  })
  return Boolean(
    first && second && first.language === second.language && first.script === second.script
  )
}

/** The assumptions as the user reads them: the translation, else the English list. */
export function aeroAssumptionsFor(
  spec: { assumptions: string[]; assumptionsTr?: { lang: string; items: string[] } },
  locale: string
): string[] {
  const { assumptionsTr } = spec
  return assumptionsTr !== undefined &&
    assumptionsTr.items.length === spec.assumptions.length &&
    isSameLanguage(assumptionsTr.lang, locale)
    ? assumptionsTr.items
    : spec.assumptions
}

type AskedQuestion = {
  question: string
  answer: string
  options: string[]
  tr?: { lang: string; question: string; options: string[] }
}

const same = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase()

/**
 * A question as the user reads it: each option keeps its English `value`, which is what an answer
 * stores, next to the `label` shown; an answer that picked an option shows that option's label.
 */
export function aeroQuestionFor(
  asked: AskedQuestion,
  locale: string
): { question: string; answer: string; options: { value: string; label: string }[] } {
  const { tr } = asked
  const shown =
    tr !== undefined &&
    isSameLanguage(tr.lang, locale) &&
    tr.options.length === asked.options.length &&
    [tr.question, ...tr.options].every((text) => text.trim() !== '')
      ? tr
      : undefined
  const options = asked.options.map((value, index) => ({
    value,
    label: shown?.options[index] ?? value
  }))
  return {
    question: shown?.question ?? asked.question,
    answer: options.find((option) => same(option.value, asked.answer))?.label ?? asked.answer,
    options
  }
}
