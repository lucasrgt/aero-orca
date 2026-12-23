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
import { readString } from '../../../shared/aero/aero-kanban-tables'
import { aeroAutopilotCardFingerprint } from '../autopilot/aero-autopilot-approval'

/**
 * Answers a suggested card as the owner (autopilot_eval.rs `answer_suggestion`, `via` app). The card
 * is read again under the board's lock, so a suggestion answered elsewhere is refused, not overwritten,
 * only the text the owner read is accepted, and only the source they saw is restored.
 */
export async function answerAeroSuggestion(
  root: string,
  board: string,
  card: string,
  action: 'accept' | 'dismiss' | 'restore',
  seen: { fingerprint?: string; source?: string },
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
      (current === undefined || aeroAutopilotCardFingerprint(current) !== seen.fingerprint)
    ) {
      throw new Error('That suggestion says something else by now; read it again')
    }
    if (action === 'restore') {
      if (current && readString(current, 'suggestion_source') !== seen.source) {
        throw new Error('That suggestion names another source by now; read it again')
      }
      restoreAeroKanbanSuggestion(document, card, stamp)
    } else {
      const answer = action === 'accept' ? acceptAeroKanbanSuggestion : dismissAeroKanbanSuggestion
      answer(document, card, 'app', stamp)
    }
    return { changed: [stem], result: undefined }
  })
}
