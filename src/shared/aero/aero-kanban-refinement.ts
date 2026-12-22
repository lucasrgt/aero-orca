// A card's refinement, as kanban.rs and autopilot.rs keep it: the spec (a story and Given/When/Then
// criteria, proposed by a triage or written by the user, plus the triage's own assumptions), the
// clarifying questions (each with 2-4 clickable options), and the readiness verdict a triage computes
// from eight yes/no checks (aero-kanban-verdict.ts).
import { requireAeroKanbanCard } from './aero-kanban-card-ops'
import type { AeroKanbanDocument } from './aero-kanban-document'
import { newAeroKanbanClarificationId } from './aero-kanban-identifiers'
import { cleanAeroKanbanAssumptions, normalizedAeroKanbanQuestion } from './aero-kanban-questions'
import { aeroKanbanKeyOrder } from './aero-kanban-schema'
import {
  aeroKanbanSplitChildren,
  cleanAeroKanbanSplit,
  splitAeroKanbanCard
} from './aero-kanban-split'
import {
  AeroKanbanError,
  capChars,
  carryUnknownKeys,
  readString,
  readStrings,
  readTables,
  setKnownKey
} from './aero-kanban-tables'
import { aeroKanbanCardTextHash, trimLikeRust } from './aero-kanban-text-hash'
import { isAeroTomlTable, type AeroTomlTable } from './aero-toml-document-writer'
import {
  AERO_KANBAN_MAX_QUESTIONS,
  resolveAeroKanbanAnswer,
  type AeroKanbanAssumptions,
  type AeroKanbanCriterion,
  type AeroKanbanTriageAnswer,
  type AeroKanbanVerdict
} from './aero-kanban-verdict'

/** Most acceptance criteria a spec keeps. */
export const AERO_KANBAN_MAX_CRITERIA = 6
export const AERO_KANBAN_MAX_STORY_CHARS = 600
export const AERO_KANBAN_MAX_CRITERION_CHARS = 400
const CARD_ORDER = aeroKanbanKeyOrder('card')
const SPEC_ORDER = aeroKanbanKeyOrder('spec')
const READINESS_ORDER = aeroKanbanKeyOrder('readiness')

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

/** What a triage does with a card that is too big: cut it, or only record why it was not cut. */
export type AeroKanbanSplitPlan = 'split' | 'suggest' | { failed: string }

const SPLIT_SUGGESTION = 'Too big for one run; worth splitting into: '

/** Whether a triage (Orca's or AeroFortress's) found this card worth splitting and left it whole. */
export function suggestsAeroKanbanSplit(assumptions: readonly string[]): boolean {
  return assumptions.some((assumption) => assumption.startsWith(SPLIT_SUGGESTION))
}

/**
 * autopilot.rs `triage_once`, the split: cuts the card, or returns the note to record as an assumption
 * (`split_declined_note`, `split_failed_note`).
 */
function splitOrNote(
  document: AeroKanbanDocument,
  card: AeroTomlTable,
  answer: AeroKanbanTriageAnswer,
  judged: string,
  stamp: string,
  plan: AeroKanbanSplitPlan
): string | undefined {
  const pieces = cleanAeroKanbanSplit(answer.split)
  if (pieces.length === 0) {
    return undefined
  }
  if (plan === 'suggest' || readString(card, 'split_from') !== '') {
    return `${SPLIT_SUGGESTION}${pieces.map((piece) => piece.title).join('; ')}.`
  }
  const failed = (reason: string): string => `Too big for one run; not split now (${reason}).`
  if (plan !== 'split') {
    return failed(plan.failed)
  }
  try {
    splitAeroKanbanCard(document, readString(card, 'id'), judged, pieces, stamp)
    return undefined
  } catch (error) {
    if (error instanceof AeroKanbanError) {
      return failed(error.message)
    }
    throw error
  }
}

function setSpecAssumptions(spec: AeroTomlTable, { items, tr }: AeroKanbanAssumptions): void {
  const { assumptions, assumptionsTr } = cleanAeroKanbanAssumptions(items, tr)
  delete spec.assumptions_tr
  if (assumptions.length > 0) {
    setKnownKey(spec, 'assumptions', assumptions, SPEC_ORDER)
  } else {
    delete spec.assumptions
  }
  if (assumptionsTr) {
    setKnownKey(spec, 'assumptions_tr', { ...assumptionsTr }, SPEC_ORDER)
  }
}

/** Notes on a cut card that its pieces are missing from their blockers' boards. */
export function noteAeroKanbanUnlinkedPieces(
  document: AeroKanbanDocument,
  cardId: string,
  reason: string
): void {
  const card = requireAeroKanbanCard(document, cardId)
  const judged = isAeroTomlTable(card.readiness) ? card.readiness : {}
  const spec: AeroTomlTable = isAeroTomlTable(card.spec)
    ? card.spec
    : {
        story: '',
        refined_at: readString(judged, 'triaged_at'),
        text_hash: readString(judged, 'text_hash'),
        acceptance: []
      }
  const note = `The new cards are not linked on their blockers' boards; press Triage to link them (${reason}).`
  const tr = isAeroTomlTable(spec.assumptions_tr) ? spec.assumptions_tr : undefined
  setSpecAssumptions(spec, {
    items: [note, ...readStrings(spec, 'assumptions')],
    tr: tr && { lang: readString(tr, 'lang'), items: [note, ...readStrings(tr, 'items')] }
  })
  setKnownKey(card, 'spec', spec, CARD_ORDER)
}

/**
 * autopilot.rs `triage_once` + kanban.rs `merge_triage`: store the readiness (judged against
 * `textHash`, the text the judge saw), the spec proposal unless the user wrote the spec (the triage's
 * assumptions are refreshed either way), and the questions. Answered clarifications are always kept;
 * the open ones are replaced by the new questions, except that a question asked again in the same
 * words keeps its id and date. A card too big for one run is cut into smaller ones when `split` allows
 * it. A card cut into pieces stays a split parent whatever the judge says, so it never runs itself. A
 * new verdict needs a new plan-gate approval, so none is carried over. Returns the card's pieces.
 */
export function applyAeroKanbanTriage(
  document: AeroKanbanDocument,
  cardId: string,
  answer: AeroKanbanTriageAnswer,
  textHash: string,
  stamp: string,
  options: { split?: AeroKanbanSplitPlan; newId?: () => string } = {}
): string[] {
  const newId = options.newId ?? newAeroKanbanClarificationId
  const card = readTables(document.tree, 'card').find(
    (candidate) => readString(candidate, 'id') === cardId
  )
  if (card === undefined) {
    throw new AeroKanbanError('the card disappeared while it was being triaged')
  }
  const judged = textHash === '' ? aeroKanbanCardTextHash(card) : textHash
  const resolved = resolveAeroKanbanAnswer(card, answer)
  const { items, tr } = resolved.assumptions
  if (aeroKanbanSplitChildren(document, cardId).length === 0) {
    const note = splitOrNote(document, card, answer, judged, stamp, options.split ?? 'suggest')
    if (note !== undefined) {
      items.unshift(note)
      tr?.items.unshift(note)
    }
  }
  const children = aeroKanbanSplitChildren(document, cardId)
  let verdict: AeroKanbanVerdict = resolved.verdict
  let questions = resolved.questions
  if (children.length > 0) {
    verdict = 'split'
    questions = []
  }

  const previousSpec = isAeroTomlTable(card.spec) ? card.spec : undefined
  const story = capChars(answer.story, AERO_KANBAN_MAX_STORY_CHARS)
  const acceptance = cleanAeroKanbanCriteria(answer.acceptance)
  if (previousSpec?.edited !== true && (story !== '' || acceptance.length > 0)) {
    const spec: AeroTomlTable = { story, refined_at: stamp, text_hash: judged, acceptance }
    setSpecAssumptions(spec, resolved.assumptions)
    setKnownKey(card, 'spec', carryUnknownKeys(spec, previousSpec, 'spec'), CARD_ORDER)
  } else if (previousSpec !== undefined) {
    setSpecAssumptions(previousSpec, resolved.assumptions)
  } else if (items.length > 0) {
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
    if (question.tr) {
      setKnownKey(entry, 'tr', { ...question.tr }, order)
    }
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
  return children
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
