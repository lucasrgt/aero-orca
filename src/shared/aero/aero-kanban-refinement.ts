// A card's refinement, as kanban.rs and autopilot.rs keep it: the spec (a story and Given/When/Then
// criteria, proposed by a triage or written by the user), the clarifying questions, and the readiness
// verdict a triage computes from eight yes/no checks. The verdict and the score are computed here,
// never taken from the judge.
import type { AeroKanbanDocument } from './aero-kanban-document'
import { newAeroKanbanClarificationId } from './aero-kanban-identifiers'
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
export const AERO_KANBAN_MAX_QUESTIONS = 3
export const AERO_KANBAN_MAX_STORY_CHARS = 600
export const AERO_KANBAN_MAX_CRITERION_CHARS = 400
const MAX_QUESTION_CHARS = 300
/** Zero-based indexes of the blocker checks (2, 4 and 6 in the rubric's numbering). */
const BLOCKERS = [1, 3, 5] as const
const CARD_ORDER = aeroKanbanKeyOrder('card')
const SPEC_ORDER = aeroKanbanKeyOrder('spec')

export type AeroKanbanCriterion = { given: string; when: string; then: string }
export type AeroKanbanRisk = 'low' | 'medium' | 'high'
export type AeroKanbanVerdict = 'ready' | 'ready-with-plan-gate' | 'needs-clarification' | 'human'

/** What a judge may say about a card (autopilot.rs `ModelTriage`), already read strictly. */
export type AeroKanbanTriageAnswer = {
  checks: boolean[]
  questions: string[]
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

function blockerQuestion(index: number): string {
  switch (index) {
    case 1:
      return 'What is the verifiable acceptance check: a test, a command, or an observable behaviour (for a bug: repro steps and the expected result)?'
    case 3:
      return 'Does this depend on a secret, third-party access, a design decision or another team? Who provides it?'
    default:
      return 'Which interpretation is intended? The text allows more than one, or it is a product or architecture decision.'
  }
}

/** autopilot.rs `assemble`: the questions kept, or one per failed blocker when a blocker failed with none. */
function triageQuestions(answer: AeroKanbanTriageAnswer, verdict: AeroKanbanVerdict): string[] {
  const questions = answer.questions
    .map((question) => [...trimLikeRust(question)].slice(0, MAX_QUESTION_CHARS).join(''))
    .filter((question) => question !== '')
    .slice(0, AERO_KANBAN_MAX_QUESTIONS)
  if (verdict === 'needs-clarification' && questions.length === 0) {
    return BLOCKERS.filter((index) => !answer.checks[index]).map(blockerQuestion)
  }
  return questions
}

function normalizedQuestion(question: string): string {
  return question.split(/\s+/u).filter(Boolean).join(' ').toLowerCase()
}

function isAnswered(clarification: AeroTomlTable): boolean {
  return trimLikeRust(readString(clarification, 'answer')) !== ''
}

/**
 * kanban.rs `merge_triage`: store the readiness (judged against `textHash`, the text the judge saw),
 * the spec proposal unless the user wrote the spec, and the questions. Answered clarifications are
 * always kept; the open ones are replaced by the new questions, except that a question asked again in
 * the same words keeps its id and date. A question the user already answered is not asked again.
 * A new verdict needs a new plan-gate approval, so none is carried over.
 */
export function applyAeroKanbanTriage(
  card: AeroTomlTable,
  answer: AeroKanbanTriageAnswer,
  textHash: string,
  stamp: string,
  newId: () => string = newAeroKanbanClarificationId
): void {
  const { verdict, score } = aeroKanbanVerdict(answer.checks)
  const judged = textHash === '' ? aeroKanbanCardTextHash(card) : textHash
  const previousSpec = isAeroTomlTable(card.spec) ? card.spec : undefined
  const story = capChars(answer.story, AERO_KANBAN_MAX_STORY_CHARS)
  const acceptance = cleanAeroKanbanCriteria(answer.acceptance)
  if (previousSpec?.edited !== true && (story !== '' || acceptance.length > 0)) {
    const spec: AeroTomlTable = { story, refined_at: stamp, text_hash: judged, acceptance }
    setKnownKey(card, 'spec', carryUnknownKeys(spec, previousSpec, 'spec'), CARD_ORDER)
  }

  const all = readTables(card, 'clarifications')
  const next = all.filter(isAnswered)
  const open = all.filter((clarification) => !isAnswered(clarification))
  const answeredCount = next.length
  for (const question of triageQuestions(answer, verdict)) {
    const text = capChars(question, MAX_QUESTION_CHARS)
    const key = normalizedQuestion(text)
    if (
      key === '' ||
      next.some(
        (clarification) => normalizedQuestion(readString(clarification, 'question')) === key
      )
    ) {
      continue
    }
    if (next.length - answeredCount >= AERO_KANBAN_MAX_QUESTIONS) {
      break
    }
    const same = open.find(
      (clarification) => normalizedQuestion(readString(clarification, 'question')) === key
    )
    next.push(
      same ?? {
        id: newId(),
        question: text,
        answer: '',
        asked_at: stamp,
        answered_at: '',
        via: ''
      }
    )
  }
  if (next.length > 0) {
    setKnownKey(card, 'clarifications', next, CARD_ORDER)
  } else {
    delete card.clarifications
  }

  const readiness: AeroTomlTable = {
    verdict,
    score: BigInt(score),
    checks: [...answer.checks],
    missing_questions: next
      .filter((clarification) => !isAnswered(clarification))
      .map((clarification) => readString(clarification, 'question')),
    risk: answer.risk,
    estimate_min: BigInt(answer.estimateMin),
    triaged_at: stamp,
    text_hash: judged
  }
  const previous = isAeroTomlTable(card.readiness) ? card.readiness : undefined
  setKnownKey(card, 'readiness', carryUnknownKeys(readiness, previous, 'readiness'), CARD_ORDER)
  delete card.readiness_error
}

/**
 * kanban.rs `set_spec`: the spec as the USER wrote it. From now on a triage keeps it, and it counts
 * as card text (so the readiness goes stale). An empty story with no complete criterion drops the
 * spec, so the next triage proposes a fresh one. A setting, not a supervisor's pass: `touched` stays.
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
  setKnownKey(spec, 'acceptance', acceptance, SPEC_ORDER)
  setKnownKey(card, 'spec', carryUnknownKeys(spec, previous, 'spec'), CARD_ORDER)
}
