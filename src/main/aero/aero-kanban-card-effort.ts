import { createAeroKanbanStore } from '../../cli/aero/aero-kanban-store'
import { AERO_AUTO_EFFORT } from '../../shared/aero/aero-auto-effort'
import type { AeroCardEffort } from '../../shared/aero/aero-autopilot-effort'
import { hasUnsettledAeroAutopilotRun } from '../../shared/aero/aero-autopilot-run'
import { findAeroKanbanCard } from '../../shared/aero/aero-kanban-card-ops'
import { slugifyAeroKanban } from '../../shared/aero/aero-kanban-identifiers'
import { aeroKanbanKeyOrder } from '../../shared/aero/aero-kanban-schema'
import { setKnownKey } from '../../shared/aero/aero-kanban-tables'

/** effort.rs `set_effort`: Auto leaves the key out, as AeroFortress does. */
export async function setAeroKanbanCardEffort(
  root: string,
  board: string,
  card: string,
  effort: AeroCardEffort
): Promise<void> {
  const stem = slugifyAeroKanban(board)
  await createAeroKanbanStore(root).transact({ required: [stem] }, (boards) => {
    const document = boards.get(stem)
    const current = document && findAeroKanbanCard(document, card)
    if (!current) {
      throw new Error('That card is gone; refresh the board')
    }
    // The run and its delivery are bound to the card as it was approved.
    if (hasUnsettledAeroAutopilotRun(current)) {
      throw new Error('Settle the run of this card before changing its effort')
    }
    if (effort === AERO_AUTO_EFFORT) {
      delete current.effort
    } else {
      setKnownKey(current, 'effort', effort, aeroKanbanKeyOrder('card'))
    }
    return { changed: [stem], result: undefined }
  })
}
