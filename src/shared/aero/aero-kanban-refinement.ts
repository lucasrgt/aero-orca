// A card's refinement, as kanban.rs and autopilot.rs keep it: the spec (a story and Given/When/Then
// criteria, proposed by a triage or written by the user, plus the triage's own assumptions), the
// clarifying questions (each with 2-4 clickable options), and the readiness verdict a triage computes
// from eight yes/no checks. The verdict and the score are computed here, never taken from the judge.
import type { AeroKanbanDocument } from './aero-kanban-document'
import { newAeroKanbanClarificationId } from './aero-kanban-identifiers'
import {
  AERO_KANBAN_MAX_QUESTION_CHARS,
  aeroKanbanQuestionAsAssumption,
  cleanAeroKanbanAssumptions,
  cleanAeroKanbanQuestion,
  normalizedAeroKanbanQuestion,
  tidyAeroKanbanText,
  type AeroKanbanCleanQuestion,
  type AeroKanbanProposedQuestion
} from './aero-kanban-questions'
import { aeroKanbanKeyOrder } from './aero-kanban-schema'
import {
  AeroKanbanError,
  capChars,
  carryUnknownKeys,
  readString,
  readTables,
  setKnownKey
} from './aero-kanban-tables'
import { aeroKanbanCardTextHash, trimLikeRust } from './aero-kanban-text-hash'
import { isAeroTomlTable, type AeroTomlTable } from './aero-toml-document-writer'

/** Most acceptance criteria a spec keeps. */
export const AERO_KANBAN_MAX_CRITERIA = 6
/** Most open questions a triage leaves on a card. */
export const AERO_KANBAN_MAX_QUESTIONS = 2
export const AERO_KANBAN_MAX_STORY_CHARS = 600
export const AERO_KANBAN_MAX_CRITERION_CHARS = 400
/** Most cards a split makes, and the fewest (one is not a split). */
const MAX_SPLIT = 4
const MIN_SPLIT = 2
/** Zero-based indexes of the blocker checks (2, 4 and 6 in the rubric's numbering). */
const BLOCKERS = [1, 3, 5] as const
const CARD_ORDER = aeroKanbanKeyOrder('card')
const SPEC_ORDER = aeroKanbanKeyOrder('spec')
const READINESS_ORDER = aeroKanbanKeyOrder('readiness')

export type AeroKanbanCriterion = { given: string; when: string; then: string }
export type AeroKanbanRisk = 'low' | 'medium' | 'high'
export type AeroKanbanVerdict =
  | 'ready'
  | 'ready-with-plan-gate'
  | 'needs-clarification'
  | 'human'
  | 'split'

/** What a judge may say about a card (autopilot.rs `ModelTriage`), with the eight checks read strictly. */
export type { AeroKanbanProposedQuestion }

export type AeroKanbanTriageAnswer = {
  checks: boolean[]
  assumptions: string[]
  questions: AeroKanbanProposedQuestion[]
  split: { title: string; desc: string }[]
  story: string
  acceptance: AeroKanbanCriterion[]
  risk: AeroKanbanRisk
  estimateMin: number
}

/** kanban.rs `clean_criteria`: trim, cap, drop incomplete criteria (all three parts are needed), cap the count. */
export function cleanAeroKanbanCriteria(
  items: readonly AeroKanbanCriterion[]
): AeroKanbanCriterion[] {
  return items
    .map((criterion) => ({
      given: capChars(criterion.given, AERO_KANBAN_MAX_CRITERION_CHARS),
      when: capChars(criterion.when, AERO_KANBAN_MAX_CRITERION_CHARS),
      // oxlint-disable-next-line unicorn/no-thenable -- SAFETY: Given/When/Then is the card spec schema.
      then: capChars(criterion['then'], AERO_KANBAN_MAX_CRITERION_CHARS)
    }))
    .filter((criterion) => criterion.given !== '' && criterion.when !== '' && criterion['then'])
    .slice(0, AERO_KANBAN_MAX_CRITERIA)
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

/**
 * autopilot.rs `drop_answered` + `resolve`: a question the card already answers is never put again; a
 * question is asked only when a blocker failed and it offers 2-4 options (at most two are asked); any
 * other question becomes an assumption on its recommended option; a failed blocker with nothing left
 * to ask is `human`. A card too big for one run that cannot be cut here records where to cut it.
 */
function resolveAnswer(card: AeroTomlTable, answer: AeroKanbanTriageAnswer, splitParent: boolean) {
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
  const assumptions = [...answer.assumptions]
  const questions: AeroKanbanCleanQuestion[] = []
  for (const raw of proposed) {
    const clean = cleanAeroKanbanQuestion(raw)
    if (clean !== undefined && blocking && questions.length < AERO_KANBAN_MAX_QUESTIONS) {
      questions.push(clean)
    } else {
      assumptions.push(clean === undefined ? raw.question : aeroKanbanQuestionAsAssumption(clean))
    }
  }
  if (blocking && questions.length === 0) {
    verdict = 'human'
  }
  const pieces = answer.split
    .map((piece) => tidyAeroKanbanText(piece.title, 120))
    .filter(Boolean)
    .slice(0, MAX_SPLIT)
  if (!splitParent && pieces.length >= MIN_SPLIT) {
    // autopilot.rs `split_declined_note`: this app does not cut cards yet, so the cut is recorded
    assumptions.unshift(`Too big for one run; worth splitting into: ${pieces.join('; ')}.`)
  }
  return {
    verdict,
    score: computed.score,
    questions,
    assumptions: cleanAeroKanbanAssumptions(assumptions)
  }
}

function setSpecAssumptions(spec: AeroTomlTable, assumptions: string[]): void {
  delete spec.assumptions_tr
  if (assumptions.length > 0) {
    setKnownKey(spec, 'assumptions', assumptions, SPEC_ORDER)
  } else {
    delete spec.assumptions
  }
}

/**
 * autopilot.rs `triage_once` + kanban.rs `merge_triage`: store the readiness (judged against
 * `textHash`, the text the judge saw), the spec proposal unless the user wrote the spec (the triage's
 * assumptions are refreshed either way), and the questions. Answered clarifications are always kept;
 * the open ones are replaced by the new questions, except that a question asked again in the same
 * words keeps its id and date. A card already cut into pieces stays a split parent whatever the judge
 * says, so it never runs itself. A new verdict needs a new plan-gate approval, so none is carried over.
 */
export function applyAeroKanbanTriage(
  document: AeroKanbanDocument,
  cardId: string,
  answer: AeroKanbanTriageAnswer,
  textHash: string,
  stamp: string,
  newId: () => string = newAeroKanbanClarificationId
): void {
  const card = readTables(document.tree, 'card').find(
    (candidate) => readString(candidate, 'id') === cardId
  )
  if (card === undefined) {
    throw new AeroKanbanError('the card disappeared while it was being triaged')
  }
  const children = readTables(document.tree, 'card')
    .filter((candidate) => readString(candidate, 'split_from') === cardId)
    .map((candidate) => readString(candidate, 'id'))
  const resolved = resolveAnswer(card, answer, children.length > 0)
  let verdict: AeroKanbanVerdict = resolved.verdict
  let questions = resolved.questions
  if (children.length > 0) {
    verdict = 'split'
    questions = []
  }
  const judged = textHash === '' ? aeroKanbanCardTextHash(card) : textHash

  const previousSpec = isAeroTomlTable(card.spec) ? card.spec : undefined
  const story = capChars(answer.story, AERO_KANBAN_MAX_STORY_CHARS)
  const acceptance = cleanAeroKanbanCriteria(answer.acceptance)
  if (previousSpec?.edited !== true && (story !== '' || acceptance.length > 0)) {
    const spec: AeroTomlTable = { story, refined_at: stamp, text_hash: judged, acceptance }
    setSpecAssumptions(spec, resolved.assumptions)
    setKnownKey(card, 'spec', carryUnknownKeys(spec, previousSpec, 'spec'), CARD_ORDER)
  } else if (previousSpec !== undefined) {
    setSpecAssumptions(previousSpec, resolved.assumptions)
  } else if (resolved.assumptions.length > 0) {
    const spec: AeroTomlTable = { story: '', refined_at: stamp, text_hash: judged, acceptance: [] }
    setSpecAssumptions(spec, resolved.assumptions)
    setKnownKey(card, 'spec', spec, CARD_ORDER)
  }

  const all = readTables(card, 'clarifications')
  const isAnswered = (clarification: AeroTomlTable) =>
    trimLikeRust(readString(clarification, 'answer')) !== ''
  const next = all.filter(isAnswered)
  const open = all.filter((clarification) => !isAnswered(clarification))
  const answeredCount = next.length
  const order = aeroKanbanKeyOrder('clarification')
  for (const question of questions) {
    const key = normalizedAeroKanbanQuestion(question.question)
    if (
      key === '' ||
      next.some(
        (clarification) =>
          normalizedAeroKanbanQuestion(readString(clarification, 'question')) === key
      )
    ) {
      continue
    }
    if (next.length - answeredCount >= AERO_KANBAN_MAX_QUESTIONS) {
      break
    }
    const same = open.find(
      (clarification) => normalizedAeroKanbanQuestion(readString(clarification, 'question')) === key
    )
    const entry: AeroTomlTable = same ?? {
      id: newId(),
      question: question.question,
      answer: '',
      asked_at: stamp,
      answered_at: '',
      via: ''
    }
    // the same question again keeps its id and date; its options may have been rewritten
    setKnownKey(entry, 'options', question.options, order)
    setKnownKey(entry, 'recommended', BigInt(question.recommended), order)
    delete entry.tr
    next.push(entry)
  }
  if (next.length > 0) {
    setKnownKey(card, 'clarifications', next, CARD_ORDER)
  } else {
    delete card.clarifications
  }

  const missing = next
    .filter((clarification) => !isAnswered(clarification))
    .map((clarification) => readString(clarification, 'question'))
  if (verdict === 'needs-clarification' && missing.length === 0) {
    verdict = 'human'
  }
  const readiness: AeroTomlTable = {
    verdict,
    score: BigInt(resolved.score),
    checks: [...answer.checks],
    missing_questions: missing,
    risk: answer.risk,
    estimate_min: BigInt(answer.estimateMin),
    triaged_at: stamp,
    text_hash: judged
  }
  if (children.length > 0) {
    setKnownKey(readiness, 'split_into', children, READINESS_ORDER)
  }
  const previous = isAeroTomlTable(card.readiness) ? card.readiness : undefined
  setKnownKey(card, 'readiness', carryUnknownKeys(readiness, previous, 'readiness'), CARD_ORDER)
  delete card.readiness_error
}

/**
 * kanban.rs `set_spec`: the spec as the USER wrote it. From now on a triage keeps it, and it counts
 * as card text (so the readiness goes stale). The triage's assumptions stay. An empty story with no
 * complete criterion drops the spec, so the next triage proposes a fresh one. A setting, not a
 * supervisor's pass: `touched` stays.
 */
export function saveAeroKanbanSpec(
  document: AeroKanbanDocument,
  cardId: string,
  input: { story: string; acceptance: readonly AeroKanbanCriterion[] },
  stamp: string
): void {
  const card = readTables(document.tree, 'card').find(
    (candidate) => readString(candidate, 'id') === cardId
  )
  if (card === undefined) {
    throw new AeroKanbanError(`card '${cardId}' not found`)
  }
  const acceptance = cleanAeroKanbanCriteria(input.acceptance)
  const story = capChars(input.story, AERO_KANBAN_MAX_STORY_CHARS)
  if (story === '' && acceptance.length === 0) {
    delete card.spec
    return
  }
  const previous = isAeroTomlTable(card.spec) ? card.spec : undefined
  const spec: AeroTomlTable = {}
  setKnownKey(spec, 'story', story, SPEC_ORDER)
  setKnownKey(spec, 'refined_at', stamp, SPEC_ORDER)
  setKnownKey(spec, 'text_hash', readString(previous ?? {}, 'text_hash'), SPEC_ORDER)
  setKnownKey(spec, 'edited', true, SPEC_ORDER)
  for (const key of ['assumptions', 'assumptions_tr'] as const) {
    const kept = previous?.[key]
    if (kept !== undefined) {
      setKnownKey(spec, key, kept, SPEC_ORDER)
    }
  }
  setKnownKey(spec, 'acceptance', acceptance, SPEC_ORDER)
  setKnownKey(card, 'spec', carryUnknownKeys(spec, previous, 'spec'), CARD_ORDER)
}
