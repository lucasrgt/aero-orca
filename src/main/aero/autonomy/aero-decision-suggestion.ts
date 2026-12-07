import { createAeroKanbanStore } from '../../../cli/aero/aero-kanban-store'
import {
  aeroKanbanTimestamp,
  slugifyAeroKanban
} from '../../../shared/aero/aero-kanban-identifiers'
import {
  acceptAeroKanbanSuggestion,
  dismissAeroKanbanSuggestion
} from '../../../shared/aero/aero-kanban-suggestion'

/**
 * Answers a suggested card as the owner (autopilot_eval.rs `answer_suggestion`, `via` app). The card
 * is read again under the board's lock, so a suggestion answered elsewhere is refused, not overwritten.
 */
export async function answerAeroSuggestion(
  root: string,
  board: string,
  card: string,
  action: 'accept' | 'dismiss',
  now = new Date()
): Promise<void> {
  const stem = slugifyAeroKanban(board)
  const stamp = aeroKanbanTimestamp(now)
  await createAeroKanbanStore(root).transact({ required: [stem] }, (boards) => {
    const document = boards.get(stem)
    if (document === undefined) {
      throw new Error('That board is gone; refresh the inbox')
    }
    const answer = action === 'accept' ? acceptAeroKanbanSuggestion : dismissAeroKanbanSuggestion
    answer(document, card, 'app', stamp)
    return { changed: [stem], result: undefined }
  })
}
