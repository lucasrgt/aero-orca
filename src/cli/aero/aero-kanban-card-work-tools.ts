// The card tools that do more than edit a board: storing a file on a card, and a readiness triage.
import {
  aeroAutonomyRepoKey,
  readAeroAutonomyControl
} from '../../main/aero/autonomy/aero-autonomy-store'
import type { AeroAutonomyLevel } from '../../shared/aero/aero-autonomy-control'
import { findAeroKanbanCard, requireAeroKanbanCard } from '../../shared/aero/aero-kanban-card-ops'
import { slugifyAeroKanban } from '../../shared/aero/aero-kanban-identifiers'
import { storedAeroKanbanLanguage } from '../../shared/aero/aero-kanban-translation'
import { AeroKanbanError } from '../../shared/aero/aero-kanban-tables'
import { viewAeroKanbanReadiness } from '../../shared/aero/aero-kanban-view'
import {
  assertAeroKanbanAttachable,
  attachAeroKanbanFile,
  readAeroKanbanAttachmentSource
} from './aero-kanban-attach'
import { optionalString, requiredBoardName, requiredString } from './aero-kanban-tool-arguments'
import {
  AERO_KANBAN_CARD_NOT_FOUND,
  renderAeroKanbanBoard,
  type AeroKanbanToolHandler
} from './aero-kanban-tool-context'
import { runAeroKanbanTriage } from './aero-kanban-triage-run'

/** A triage an agent asks for spends the user's AI credit, so the user's Stop and grant decide it. */
async function requireTriageGrant(
  repo: string,
  directory: string | undefined
): Promise<AeroAutonomyLevel> {
  if (directory === undefined) {
    throw new AeroKanbanError(
      'this caller cannot read the autonomy controls, so no card is triaged'
    )
  }
  const control = await readAeroAutonomyControl(directory).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') {
      return undefined
    }
    throw error
  })
  if (control?.stop.engaged) {
    throw new AeroKanbanError('the user stopped all Aero autonomy, so no card is triaged')
  }
  const grant = control?.grants[aeroAutonomyRepoKey(repo)] ?? 'off'
  if (grant === 'off') {
    throw new AeroKanbanError(
      "a triage spends the user's AI credit and this project has no grant for it: ask the user to press Triage on the card, or to set this project to Suggest or higher in Aero's Autonomy settings"
    )
  }
  return grant
}

export const aeroKanbanCardWorkHandlers: Record<string, AeroKanbanToolHandler> = {
  kanban_card_attach: async (context, args) => {
    const stem = slugifyAeroKanban(requiredBoardName(args))
    const card = requiredString(args, 'card')
    const source = requiredString(args, 'src')
    await assertAeroKanbanAttachable(context.store, context.location, stem, card)
    const file = await readAeroKanbanAttachmentSource(source)
    const document = await attachAeroKanbanFile(
      context.store,
      context.location,
      stem,
      card,
      { ...file, note: optionalString(args, 'note') ?? '' },
      context.now()
    )
    return renderAeroKanbanBoard(context, document)
  },
  kanban_card_triage: async (context, args) => {
    const stem = slugifyAeroKanban(requiredBoardName(args))
    const cardId = requiredString(args, 'card')
    const { store, location } = context
    const board = await store.read(stem)
    if (board === undefined || findAeroKanbanCard(board, cardId) === undefined) {
      throw new AeroKanbanError(AERO_KANBAN_CARD_NOT_FOUND)
    }
    const grant = await requireTriageGrant(location.repo, context.autonomyDirectory?.())
    const language = storedAeroKanbanLanguage(board.tree)
    await runAeroKanbanTriage({ store, location, stem, cardId, language, grant })
    const triaged = await store.read(stem)
    if (triaged === undefined) {
      throw new AeroKanbanError(AERO_KANBAN_CARD_NOT_FOUND)
    }
    return JSON.stringify({
      ...viewAeroKanbanReadiness(requireAeroKanbanCard(triaged, cardId)),
      board_path: await store.boardReportPath(stem)
    })
  }
}
