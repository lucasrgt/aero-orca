// What a judge's answer amounts to: the verdict and the score, computed here and never taken from the
// judge, which of its questions are really asked, and what the triage assumes instead of asking.
import {
  AERO_KANBAN_MAX_QUESTION_CHARS,
  aeroKanbanQuestionAsAssumption,
  aeroKanbanQuestionAsAssumptionTr,
  cleanAeroKanbanQuestion,
  normalizedAeroKanbanQuestion,
  tidyAeroKanbanText,
  type AeroKanbanAssumptionsTr,
  type AeroKanbanCleanQuestion,
  type AeroKanbanProposedQuestion
} from './aero-kanban-questions'
import type { AeroKanbanPiece } from './aero-kanban-split'
import { AeroKanbanError, readString, readTables } from './aero-kanban-tables'
import { trimLikeRust } from './aero-kanban-text-hash'
import type { AeroTomlTable } from './aero-toml-document-writer'

/** Most open questions a triage leaves on a card. */
export const AERO_KANBAN_MAX_QUESTIONS = 2
/** Zero-based indexes of the blocker checks (2, 4 and 6 in the rubric's numbering). */
const BLOCKERS = [1, 3, 5] as const

export type AeroKanbanCriterion = { given: string; when: string; then: string }
export type AeroKanbanRisk = 'low' | 'medium' | 'high'
export type AeroKanbanVerdict =
  | 'ready'
  | 'ready-with-plan-gate'
  | 'needs-clarification'
  | 'human'
  | 'split'

/** What a judge may say about a card (autopilot.rs `ModelTriage`), with the eight checks read strictly. */
export type AeroKanbanTriageAnswer = {
  checks: boolean[]
  assumptions: string[]
  /** The assumptions in the interface language, one for one. */
  assumptionsTr?: AeroKanbanAssumptionsTr
  questions: AeroKanbanProposedQuestion[]
  split: AeroKanbanPiece[]
  story: string
  acceptance: AeroKanbanCriterion[]
  risk: AeroKanbanRisk
  estimateMin: number
}

/**
 * autopilot.rs `verdict_for`: any failed blocker wins (`needs-clarification`), then the pass count
 * decides: 7-8 `ready`, 5-6 `ready-with-plan-gate`, fewer `human`.
 */
export function aeroKanbanVerdict(checks: readonly boolean[]): {
  verdict: AeroKanbanVerdict
  score: number
} {
  if (checks.length !== 8 || checks.some((check) => typeof check !== 'boolean')) {
    throw new AeroKanbanError('a readiness verdict needs exactly eight yes/no checks')
  }
  const score = checks.filter(Boolean).length
  const verdict = BLOCKERS.some((index) => !checks[index])
    ? 'needs-clarification'
    : score >= 7
      ? 'ready'
      : score >= 5
        ? 'ready-with-plan-gate'
        : 'human'
  return { verdict, score }
}

export type AeroKanbanAssumptions = { items: string[]; tr?: AeroKanbanAssumptionsTr }

/**
 * autopilot.rs `drop_answered` + `resolve`: a question the card already answers is never put again; a
 * question is asked only when a blocker failed and it offers 2-4 options (at most two are asked); any
 * other question becomes an assumption on its recommended option, translated along with the others; a
 * failed blocker with nothing left to ask is `human`.
 */
export function resolveAeroKanbanAnswer(card: AeroTomlTable, answer: AeroKanbanTriageAnswer) {
  const answered = readTables(card, 'clarifications')
    .filter((clarification) => trimLikeRust(readString(clarification, 'answer')) !== '')
    .map((clarification) => normalizedAeroKanbanQuestion(readString(clarification, 'question')))
  const proposed = answer.questions.filter(
    (question) =>
      !answered.includes(
        normalizedAeroKanbanQuestion(
          tidyAeroKanbanText(question.question, AERO_KANBAN_MAX_QUESTION_CHARS)
        )
      )
  )
  const computed = aeroKanbanVerdict(answer.checks)
  let verdict = computed.verdict
  const blocking = verdict === 'needs-clarification'
  const items = [...answer.assumptions]
  // without a mirror of the judge's own list, one made from the questions alone would not line up
  const mirrored = answer.assumptionsTr !== undefined || items.length === 0
  const translated = [...(answer.assumptionsTr?.items ?? [])]
  let lang = answer.assumptionsTr?.lang
  const questions: AeroKanbanCleanQuestion[] = []
  for (const raw of proposed) {
    const clean = cleanAeroKanbanQuestion(raw)
    if (clean !== undefined && blocking && questions.length < AERO_KANBAN_MAX_QUESTIONS) {
      questions.push(clean)
      continue
    }
    const text = clean === undefined ? raw.question : aeroKanbanQuestionAsAssumption(clean)
    const tr = clean === undefined ? raw.tr?.question : aeroKanbanQuestionAsAssumptionTr(clean)
    items.push(text)
    translated.push(tr || text)
    lang ??= tr ? raw.tr?.lang : undefined
  }
  if (blocking && questions.length === 0) {
    verdict = 'human'
  }
  const assumptions: AeroKanbanAssumptions = {
    items,
    ...(mirrored && lang !== undefined ? { tr: { lang, items: translated } } : {})
  }
  return { verdict, score: computed.score, questions, assumptions }
}
