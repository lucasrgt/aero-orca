import { createAeroKanbanStore } from '../../../cli/aero/aero-kanban-store'
import { addAeroKanbanCard, requireAeroKanbanCard } from '../../../shared/aero/aero-kanban-card-ops'
import {
  newAeroKanbanDocument,
  type AeroKanbanDocument
} from '../../../shared/aero/aero-kanban-document'
import { aeroKanbanTimestamp } from '../../../shared/aero/aero-kanban-identifiers'
import { doneAeroKanbanColumn } from '../../../shared/aero/aero-kanban-lanes'
import { readStoredAeroOutcome } from '../../../shared/aero/aero-kanban-outcome'
import { aeroKanbanKeyOrder } from '../../../shared/aero/aero-kanban-schema'
import { readString, readTables, setKnownKey } from '../../../shared/aero/aero-kanban-tables'
import type { AeroIntakeCard, AeroSuggestion } from '../../../shared/aero/intake/aero-suggest-plan'

export type AeroIntakeBoardCard = AeroIntakeCard & { followups: readonly string[] }

function cardsOf(document: AeroKanbanDocument | undefined): AeroIntakeBoardCard[] {
  if (!document) {
    return []
  }
  const columns = readTables(document.tree, 'column').map((column) => ({
    id: readString(column, 'id'),
    title: readString(column, 'title')
  }))
  const done = columns.length > 1 ? doneAeroKanbanColumn(columns) : undefined
  return readTables(document.tree, 'card').map((card) => ({
    title: readString(card, 'title'),
    desc: readString(card, 'desc'),
    source: readString(card, 'suggestion_source'),
    suggested: card.suggested === true,
    done: done !== undefined && readString(card, 'column') === done,
    followups: readStoredAeroOutcome(card)?.followups ?? []
  }))
}

export async function readAeroIntakeBoard(
  root: string,
  board: string
): Promise<AeroIntakeBoardCard[]> {
  return cardsOf(await createAeroKanbanStore(root).read(board))
}

/**
 * Adds what `plan` chooses from the cards as they are under the board's lock. Every new card is a
 * suggestion: nothing triages or runs it before its owner accepts it. No existing card is touched.
 */
export async function addAeroIntakeCards<T extends { cards: AeroSuggestion[] }>(
  root: string,
  board: string,
  category: 'suggestion' | 'github',
  now: number,
  plan: (cards: readonly AeroIntakeCard[]) => T
): Promise<T> {
  const stamp = aeroKanbanTimestamp(new Date(now)),
    order = aeroKanbanKeyOrder('card')
  const { result } = await createAeroKanbanStore(root).transact({ required: [board] }, (boards) => {
    const document = boards.get(board) ?? newAeroKanbanDocument(board)
    const planned = plan(cardsOf(document))
    for (const { title, desc, reason, source, effort } of planned.cards) {
      const id = addAeroKanbanCard(document, { title, desc, pipeline: '' }, stamp)
      const card = requireAeroKanbanCard(document, id)
      setKnownKey(card, 'category', category, order)
      if (effort) {
        setKnownKey(card, 'effort', effort, order)
      }
      setKnownKey(card, 'suggested', true, order)
      setKnownKey(card, 'suggestion_reason', reason, order)
      setKnownKey(card, 'suggestion_source', source, order)
    }
    boards.set(board, document)
    return { changed: planned.cards.length > 0 ? [board] : [], result: planned }
  })
  return result
}
