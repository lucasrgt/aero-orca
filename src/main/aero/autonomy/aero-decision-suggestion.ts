import { createAeroKanbanStore } from '../../../cli/aero/aero-kanban-store'
import {
  aeroKanbanTimestamp,
  slugifyAeroKanban
} from '../../../shared/aero/aero-kanban-identifiers'
import { findAeroKanbanCard } from '../../../shared/aero/aero-kanban-card-ops'
import {
  acceptAeroKanbanSuggestion,
  dismissAeroKanbanSuggestion,
  restoreAeroKanbanSuggestion
} from '../../../shared/aero/aero-kanban-suggestion'
import { aeroAutopilotCardFingerprint } from '../autopilot/aero-autopilot-approval'

/**
 * Answers a suggested card as the owner (autopilot_eval.rs `answer_suggestion`, `via` app). The card
 * is read again under the board's lock, so a suggestion answered elsewhere is refused, not overwritten,
 * and only the text the owner read is accepted.
 */
export async function answerAeroSuggestion(
  root: string,
  board: string,
  card: string,
  action: 'accept' | 'dismiss' | 'restore',
  fingerprint: string | undefined,
  now = new Date()
): Promise<void> {
  const stem = slugifyAeroKanban(board)
  const stamp = aeroKanbanTimestamp(now)
  await createAeroKanbanStore(root).transact({ required: [stem] }, (boards) => {
    const document = boards.get(stem)
    if (document === undefined) {
      throw new Error('That board is gone; refresh the inbox')
    }
    const current = findAeroKanbanCard(document, card)
    if (
      action === 'accept' &&
      (current === undefined || aeroAutopilotCardFingerprint(current) !== fingerprint)
    ) {
      throw new Error('That suggestion says something else by now; read it again')
    }
    if (action === 'restore') {
      restoreAeroKanbanSuggestion(document, card, stamp)
    } else {
      const answer = action === 'accept' ? acceptAeroKanbanSuggestion : dismissAeroKanbanSuggestion
      answer(document, card, 'app', stamp)
    }
    return { changed: [stem], result: undefined }
  })
}
