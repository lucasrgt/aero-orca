// The questions and assumptions of a triage, as kanban.rs cleans them: a question is put to the user
// only with 2-4 short clickable options; anything else the triage settles itself as an assumption.
import { trimLikeRust } from './aero-kanban-text-hash'

const MAX_ASSUMPTIONS = 6
const MAX_ASSUMPTION_CHARS = 300
const MIN_OPTIONS = 2
const MAX_OPTIONS = 4
const MAX_OPTION_CHARS = 40
export const AERO_KANBAN_MAX_QUESTION_CHARS = 140

/** The mirrored translation of a question (kanban.rs `ClarificationTr`). */
export type AeroKanbanQuestionTr = { lang: string; question: string; options: string[] }
/** The mirrored translation of the assumptions (kanban.rs `AssumptionsTr`). */
export type AeroKanbanAssumptionsTr = { lang: string; items: string[] }

/** A question the judge wants to put to the user (kanban.rs `ProposedQuestion`), raw. */
export type AeroKanbanProposedQuestion = {
  question: string
  options: string[]
  recommended?: number
  tr?: AeroKanbanQuestionTr
}

/** kanban.rs `tidy`: one line, whitespace collapsed, cut to `max` characters with an ellipsis. */
export function tidyAeroKanbanText(text: string, max: number): string {
  const oneLine = text.split(/\s+/u).filter(Boolean).join(' ')
  const chars = [...oneLine]
  if (chars.length <= max) {
    return oneLine
  }
  return `${chars
    .slice(0, Math.max(max - 1, 0))
    .join('')
    .trimEnd()}…`
}

export function normalizedAeroKanbanQuestion(question: string): string {
  return question.split(/\s+/u).filter(Boolean).join(' ').toLowerCase()
}

export type AeroKanbanCleanQuestion = {
  question: string
  options: string[]
  recommended: number
  tr?: AeroKanbanQuestionTr
}

/** The translation of the options that were kept; one that does not mirror them all is dropped. */
function cleanQuestionTr(
  raw: AeroKanbanProposedQuestion,
  kept: readonly number[]
): AeroKanbanQuestionTr | undefined {
  const { tr } = raw
  if (tr === undefined || tr.lang.trim() === '' || tr.options.length !== raw.options.length) {
    return undefined
  }
  const question = tidyAeroKanbanText(tr.question, AERO_KANBAN_MAX_QUESTION_CHARS)
  const options = kept.map((index) => tidyAeroKanbanText(tr.options[index], MAX_OPTION_CHARS))
  return question === '' || options.includes('')
    ? undefined
    : { lang: tr.lang.trim(), question, options }
}

/**
 * kanban.rs `ProposedQuestion::clean`: the question as the user may see it, or undefined when it is
 * not askable (no text, or fewer than two distinct options: an open-ended question is never surfaced).
 */
export function cleanAeroKanbanQuestion(
  raw: AeroKanbanProposedQuestion
): AeroKanbanCleanQuestion | undefined {
  const question = tidyAeroKanbanText(raw.question, AERO_KANBAN_MAX_QUESTION_CHARS)
  if (question === '') {
    return undefined
  }
  const wantedRaw = raw.recommended === undefined ? undefined : raw.options[raw.recommended]
  const wanted =
    wantedRaw === undefined
      ? undefined
      : tidyAeroKanbanText(wantedRaw, MAX_OPTION_CHARS).toLowerCase()
  const options: string[] = []
  const kept: number[] = []
  for (const [index, option] of raw.options.entries()) {
    const tidy = tidyAeroKanbanText(option, MAX_OPTION_CHARS)
    if (tidy !== '' && !options.some((other) => other.toLowerCase() === tidy.toLowerCase())) {
      options.push(tidy)
      kept.push(index)
    }
  }
  options.splice(MAX_OPTIONS)
  kept.splice(MAX_OPTIONS)
  if (options.length < MIN_OPTIONS) {
    return undefined
  }
  const found = wanted === undefined ? -1 : options.findIndex((o) => o.toLowerCase() === wanted)
  const tr = cleanQuestionTr(raw, kept)
  return { question, options, recommended: Math.max(found, 0), ...(tr ? { tr } : {}) }
}

function asAssumption(text: string, option: string | undefined): string {
  return tidyAeroKanbanText(
    option === undefined ? text : `${trimLikeRust(text)} -> ${option}`,
    MAX_ASSUMPTION_CHARS
  )
}

/** kanban.rs `ProposedQuestion::as_assumption`: the question and the option the triage went with. */
export function aeroKanbanQuestionAsAssumption(question: AeroKanbanCleanQuestion): string {
  return asAssumption(question.question, question.options[question.recommended])
}

/** kanban.rs `as_assumption_tr`: the same in the question's translation, when it has one. */
export function aeroKanbanQuestionAsAssumptionTr(
  question: AeroKanbanCleanQuestion
): string | undefined {
  return (
    question.tr && asAssumption(question.tr.question, question.tr.options[question.recommended])
  )
}

/**
 * kanban.rs `clean_assumptions_with_tr`: tidy, drop empty and duplicate ones, cap. Each item goes with
 * its mirror, so both lists keep one length and order; a translation that does not line up is dropped.
 */
export function cleanAeroKanbanAssumptions(
  items: readonly string[],
  translation?: AeroKanbanAssumptionsTr
): { assumptions: string[]; assumptionsTr?: AeroKanbanAssumptionsTr } {
  const mirror =
    translation && translation.lang.trim() !== '' && translation.items.length === items.length
      ? translation
      : undefined
  const kept: { text: string; tr: string }[] = []
  for (const [index, item] of items.entries()) {
    const text = tidyAeroKanbanText(item, MAX_ASSUMPTION_CHARS)
    if (text !== '' && !kept.some((other) => other.text.toLowerCase() === text.toLowerCase())) {
      const tr = tidyAeroKanbanText(mirror?.items[index] ?? '', MAX_ASSUMPTION_CHARS)
      kept.push({ text, tr: tr || text })
    }
  }
  kept.splice(MAX_ASSUMPTIONS)
  return {
    assumptions: kept.map((entry) => entry.text),
    ...(mirror && kept.length > 0
      ? { assumptionsTr: { lang: mirror.lang.trim(), items: kept.map((entry) => entry.tr) } }
      : {})
  }
}
