import { doneAeroKanbanColumn } from './aero-kanban-lanes'
import type { AeroKanbanDocument } from './aero-kanban-document'
import { moveAeroKanbanCard, requireAeroKanbanCard } from './aero-kanban-card-ops'
import { newAeroKanbanClarificationId } from './aero-kanban-identifiers'
import { aeroOutcomeToTable, readStoredAeroOutcome, type AeroOutcome } from './aero-kanban-outcome'
import { aeroKanbanKeyOrder } from './aero-kanban-schema'
import {
  AeroKanbanError,
  capChars,
  readString,
  readTables,
  setKnownKey
} from './aero-kanban-tables'
import type { AeroTomlTable } from './aero-toml-document-writer'

const CARD_ORDER = aeroKanbanKeyOrder('card')
const MAX_ANSWER_CHARS = 4000
/** autopilot_runner.rs `CHANGES_REQUESTED_PREFIX`: AeroFortress counts its re-runs by it. */
export const AERO_KANBAN_CHANGES_PREFIX = 'Changes requested after run '

/** Merge states in which AeroFortress's merge executor still owns the card through its own queue. */
export const AERO_MERGE_QUEUED_STATES: readonly string[] = ['pending', 'merging']
export const AERO_MERGE_QUEUED_REFUSAL =
  "AeroFortress's merge executor is waiting to merge it: decide in AeroFortress, or wait until the merge stops"

export type AeroExternalDeliveryAction = 'request_changes' | 'discard' | 'merge'

/** autopilot_runner.rs `run_number`: 1, then one more for every Request changes already made. */
function runNumber(card: AeroTomlTable): number {
  return (
    1 +
    readTables(card, 'clarifications').filter((clarification) =>
      readString(clarification, 'question').startsWith(AERO_KANBAN_CHANGES_PREFIX)
    ).length
  )
}

/** autopilot_eval.rs `clean_comment`: trimmed, capped, and required for Request changes. */
export function cleanAeroExternalDeliveryComment(
  comment: string,
  action: AeroExternalDeliveryAction
): string | undefined {
  const text = capChars(comment, MAX_ANSWER_CHARS)
  if (text === '') {
    if (action === 'request_changes') {
      throw new AeroKanbanError('a comment saying what should change is required')
    }
    return undefined
  }
  return text
}

/**
 * autopilot_eval.rs `evaluable`: why this delivery cannot be merged, returned or discarded, or undefined
 * when it can. Whether Merge has a verified commit to merge is decided separately, from AeroFortress's
 * own records (`aero-autopilot-external-records.ts`), never from the card.
 */
export function aeroExternalDeliveryRefusal(card: AeroTomlTable): string | undefined {
  if (card.suggested === true) {
    return 'this card is a suggestion: accept or dismiss it instead'
  }
  const outcome = readStoredAeroOutcome(card)
  if (outcome === undefined) {
    return 'this card has no run result to evaluate yet'
  }
  if (outcome.status === 'discarded' || outcome.status === 'dismissed') {
    return 'this card was already discarded'
  }
  if (outcome.evaluation !== undefined) {
    return (
      {
        merge: 'this card was already merged',
        discard: 'this card was already discarded'
      }[outcome.evaluation.action] ??
      'changes were already requested; the card waits for its next run'
    )
  }
  if (outcome.merge?.state === 'merged') {
    return 'its pull request is already merged'
  }
  if (outcome.merge && AERO_MERGE_QUEUED_STATES.includes(outcome.merge.state)) {
    return AERO_MERGE_QUEUED_REFUSAL
  }
  return undefined
}

function stopMerge(outcome: AeroOutcome, why: string, stamp: string): void {
  if (outcome.merge && ['pending', 'merging'].includes(outcome.merge.state)) {
    outcome.merge = { ...outcome.merge, state: 'stopped', reason: why, at: stamp }
  }
}

function storeOutcome(card: AeroTomlTable, outcome: AeroOutcome, stamp: string): void {
  setKnownKey(card, 'outcome', aeroOutcomeToTable(outcome, stamp), CARD_ORDER)
  setKnownKey(card, 'touched', stamp, CARD_ORDER)
}

function columnsOf(document: AeroKanbanDocument): { id: string; title: string }[] {
  return readTables(document.tree, 'column').map((column) => ({
    id: readString(column, 'id'),
    title: readString(column, 'title')
  }))
}

function requireOutcome(card: AeroTomlTable): AeroOutcome {
  const refusal = aeroExternalDeliveryRefusal(card)
  const outcome = readStoredAeroOutcome(card)
  if (refusal !== undefined || outcome === undefined) {
    throw new AeroKanbanError(refusal ?? 'this card has no run result to evaluate yet')
  }
  return outcome
}

/**
 * autopilot_eval.rs `apply_request_changes` and its move to the first column: the comment becomes an
 * ANSWERED clarification (card text, so the readiness goes stale), the merge wait stops and the
 * evaluation is recorded.
 */
export function requestChangesAeroKanbanDelivery(
  document: AeroKanbanDocument,
  cardId: string,
  comment: string,
  via: string,
  stamp: string,
  newId: () => string = () => `chg${newAeroKanbanClarificationId().slice(1)}`
): void {
  const card = requireAeroKanbanCard(document, cardId)
  const outcome = requireOutcome(card)
  const text = cleanAeroExternalDeliveryComment(comment, 'request_changes')
  setKnownKey(
    card,
    'clarifications',
    [
      ...readTables(card, 'clarifications'),
      {
        id: newId(),
        question: `${AERO_KANBAN_CHANGES_PREFIX}${runNumber(card)}`,
        answer: text ?? '',
        asked_at: stamp,
        answered_at: stamp,
        via
      }
    ],
    CARD_ORDER
  )
  stopMerge(outcome, 'changes requested', stamp)
  outcome.evaluation = { action: 'request_changes', at: stamp, via, comment: text }
  storeOutcome(card, outcome, stamp)
  const first = columnsOf(document)[0]?.id
  if (first !== undefined) {
    moveAeroKanbanCard(
      document,
      cardId,
      { column: first, phase: 'autopilot: changes requested' },
      stamp
    )
  }
}

/** autopilot_eval.rs `apply_discard` and its move to Done: the outcome is `discarded`. */
export function discardAeroKanbanDelivery(
  document: AeroKanbanDocument,
  cardId: string,
  comment: string,
  via: string,
  stamp: string
): void {
  const card = requireAeroKanbanCard(document, cardId)
  const outcome = requireOutcome(card)
  const text = cleanAeroExternalDeliveryComment(comment, 'discard')
  stopMerge(outcome, 'discarded', stamp)
  outcome.status = 'discarded'
  outcome.at = stamp
  outcome.evaluation = { action: 'discard', at: stamp, via, comment: text }
  storeOutcome(card, outcome, stamp)
  const done = doneAeroKanbanColumn(columnsOf(document))
  if (done !== undefined) {
    moveAeroKanbanCard(document, cardId, { column: done, phase: 'autopilot: discarded' }, stamp)
  }
}

/** What a human's Merge of a delivered PR did on GitHub, for the card's record. */
export type AeroExternalMergeResult = {
  prNumber: number
  strategy: string
  /** Empty when GitHub did not report the merge commit. */
  mergeCommit: string
  waiveCi: boolean
}

/**
 * autopilot_merge.rs `finish_merged` and autopilot_eval.rs `evaluate` for Merge: the merge is recorded
 * as `merged`, the evaluation as `merge` (a CI waiver always leaves its comment) and the card goes to Done.
 */
export function mergeAeroKanbanDelivery(
  document: AeroKanbanDocument,
  cardId: string,
  comment: string,
  via: string,
  stamp: string,
  merged: AeroExternalMergeResult
): void {
  const card = requireAeroKanbanCard(document, cardId)
  const outcome = requireOutcome(card)
  const text = cleanAeroExternalDeliveryComment(comment, 'merge')
  if (merged.waiveCi && text === undefined) {
    throw new AeroKanbanError('a comment is required to merge with CI waived')
  }
  outcome.merge = {
    state: 'merged',
    reason: merged.waiveCi ? 'Human approved merge with CI waived' : 'Human approved merge',
    pr_number: merged.prNumber,
    strategy: merged.strategy,
    merge_commit: merged.mergeCommit,
    at: stamp
  }
  outcome.evaluation = { action: 'merge', at: stamp, via, comment: text }
  storeOutcome(card, outcome, stamp)
  const done = doneAeroKanbanColumn(columnsOf(document))
  if (done !== undefined) {
    moveAeroKanbanCard(document, cardId, { column: done, phase: 'autopilot: merged' }, stamp)
  }
}
