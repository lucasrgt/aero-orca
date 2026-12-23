import { doneAeroKanbanColumn } from './aero-kanban-lanes'
import type { AeroKanbanDocument } from './aero-kanban-document'
import { moveAeroKanbanCard, requireAeroKanbanCard } from './aero-kanban-card-ops'
import { aeroOutcomeToTable, parseAeroAgentOutcome } from './aero-kanban-outcome'
import { aeroKanbanKeyOrder } from './aero-kanban-schema'
import { AeroKanbanError, readString, readTables, setKnownKey } from './aero-kanban-tables'
import { isAeroTomlTable, type AeroTomlTable } from './aero-toml-document-writer'

const CARD_ORDER = aeroKanbanKeyOrder('card')
const DISMISSED_SUMMARY = 'Dismissed by you; it will not be suggested again.'

function requireSuggestion(document: AeroKanbanDocument, cardId: string): AeroTomlTable {
  const card = requireAeroKanbanCard(document, cardId)
  if (card.suggested !== true) {
    throw new AeroKanbanError('this card is not a suggestion (any more)')
  }
  return card
}

/** autopilot_eval.rs `apply_accept`: the suggestion becomes a normal card that triage may take. */
export function acceptAeroKanbanSuggestion(
  document: AeroKanbanDocument,
  cardId: string,
  via: string,
  stamp: string
): void {
  const card = requireSuggestion(document, cardId)
  delete card.suggested
  setKnownKey(card, 'suggestion_accepted_at', stamp, CARD_ORDER)
  setKnownKey(card, 'suggestion_via', via, CARD_ORDER)
  setKnownKey(card, 'touched', stamp, CARD_ORDER)
}

/**
 * autopilot_eval.rs `apply_dismiss` and the move to Done that `answer_suggestion` makes after it. The
 * personal list of dismissed sources stays AeroFortress's own; the dismissed card itself keeps its
 * source, so a repeated suggestion of it is still recognised on the board.
 */
export function dismissAeroKanbanSuggestion(
  document: AeroKanbanDocument,
  cardId: string,
  via: string,
  stamp: string
): void {
  const card = requireSuggestion(document, cardId)
  delete card.suggested
  setKnownKey(card, 'suggestion_via', via, CARD_ORDER)
  const outcome = parseAeroAgentOutcome({
    status: 'dismissed',
    summary: DISMISSED_SUMMARY,
    at: stamp
  })
  setKnownKey(card, 'outcome', aeroOutcomeToTable(outcome, stamp), CARD_ORDER)
  setKnownKey(card, 'touched', stamp, CARD_ORDER)
  const done = doneAeroKanbanColumn(
    readTables(document.tree, 'column').map((column) => ({
      id: readString(column, 'id'),
      title: readString(column, 'title')
    }))
  )
  if (done !== undefined) {
    moveAeroKanbanCard(
      document,
      cardId,
      { column: done, phase: 'autopilot: suggestion dismissed' },
      stamp
    )
  }
}

/** Dismissed here or in AeroFortress, and neither accepted nor suggested again since. */
export const isAeroDismissedSuggestion = (card: AeroTomlTable): boolean =>
  card.suggested !== true &&
  isAeroTomlTable(card.outcome) &&
  readString(card.outcome, 'status') === 'dismissed'

/** autopilot_eval.rs `apply_restore` and the move back: only a suggestion again, nothing is accepted. */
export function restoreAeroKanbanSuggestion(
  document: AeroKanbanDocument,
  cardId: string,
  stamp: string
): void {
  const card = requireAeroKanbanCard(document, cardId)
  if (!isAeroDismissedSuggestion(card)) {
    throw new AeroKanbanError('this card was not dismissed (any more)')
  }
  delete card.outcome
  delete card.suggestion_via
  delete card.suggestion_accepted_at
  setKnownKey(card, 'suggested', true, CARD_ORDER)
  setKnownKey(card, 'touched', stamp, CARD_ORDER)
  const [first] = readTables(document.tree, 'column')
  if (first) {
    const move = { column: readString(first, 'id'), phase: 'autopilot: suggestion restored' }
    moveAeroKanbanCard(document, cardId, move, stamp)
  }
}
