// The questions and assumptions of a triage, as kanban.rs cleans them: a question is put to the user
// only with 2-4 short clickable options; anything else the triage settles itself as an assumption.
import { trimLikeRust } from './aero-kanban-text-hash'

const MAX_ASSUMPTIONS = 6
const MAX_ASSUMPTION_CHARS = 300
const MIN_OPTIONS = 2
const MAX_OPTIONS = 4
const MAX_OPTION_CHARS = 40
export const AERO_KANBAN_MAX_QUESTION_CHARS = 140

/** A question the judge wants to put to the user (kanban.rs `ProposedQuestion`), raw. */
export type AeroKanbanProposedQuestion = {
  question: string
  options: string[]
  recommended?: number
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

export type AeroKanbanCleanQuestion = { question: string; options: string[]; recommended: number }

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
  for (const option of raw.options) {
    const tidy = tidyAeroKanbanText(option, MAX_OPTION_CHARS)
    if (tidy !== '' && !options.some((kept) => kept.toLowerCase() === tidy.toLowerCase())) {
      options.push(tidy)
    }
  }
  options.splice(MAX_OPTIONS)
  if (options.length < MIN_OPTIONS) {
    return undefined
  }
  const found = wanted === undefined ? -1 : options.findIndex((o) => o.toLowerCase() === wanted)
  return { question, options, recommended: Math.max(found, 0) }
}

/** kanban.rs `ProposedQuestion::as_assumption`: the question and the option the triage went with. */
export function aeroKanbanQuestionAsAssumption(question: AeroKanbanCleanQuestion): string {
  const option = question.options[question.recommended]
  return tidyAeroKanbanText(
    option === undefined ? question.question : `${trimLikeRust(question.question)} -> ${option}`,
    MAX_ASSUMPTION_CHARS
  )
}

/** kanban.rs `clean_assumptions_with_tr` (without a translation): tidy, drop empty and duplicate ones, cap. */
export function cleanAeroKanbanAssumptions(items: readonly string[]): string[] {
  const out: string[] = []
  for (const item of items) {
    const tidy = tidyAeroKanbanText(item, MAX_ASSUMPTION_CHARS)
    if (tidy !== '' && !out.some((kept) => kept.toLowerCase() === tidy.toLowerCase())) {
      out.push(tidy)
    }
  }
  return out.slice(0, MAX_ASSUMPTIONS)
}
