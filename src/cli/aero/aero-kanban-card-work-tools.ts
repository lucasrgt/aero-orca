// The card tools that do more than edit a board: storing a file on a card, and a readiness triage.
import { aeroAgentFileFolders } from '../../main/aero/aero-agent-file-folders'
import { findAeroKanbanCard, requireAeroKanbanCard } from '../../shared/aero/aero-kanban-card-ops'
import { slugifyAeroKanban } from '../../shared/aero/aero-kanban-identifiers'
import { storedAeroKanbanLanguage } from '../../shared/aero/aero-kanban-translation'
import { AeroKanbanError } from '../../shared/aero/aero-kanban-tables'
import { viewAeroKanbanReadiness } from '../../shared/aero/aero-kanban-view'
import { assertAeroKanbanAttachable, attachAeroKanbanFile } from './aero-kanban-attach'
import {
  aeroKanbanWorkspaceFolders,
  readAeroKanbanAttachmentSource
} from './aero-kanban-attach-source'
import { optionalString, requiredBoardName, requiredString } from './aero-kanban-tool-arguments'
import {
  AERO_KANBAN_CARD_NOT_FOUND,
  renderAeroKanbanBoard,
  type AeroKanbanToolHandler
} from './aero-kanban-tool-context'
import {
  admitAeroAgentTriage,
  currentAeroTriageGrant,
  withAeroAgentTriageTurn
} from './aero-kanban-triage-credit'
import { runAeroKanbanTriage } from './aero-kanban-triage-run'

export const aeroKanbanCardWorkHandlers: Record<string, AeroKanbanToolHandler> = {
  kanban_card_attach: async (context, args) => {
    const stem = slugifyAeroKanban(requiredBoardName(args))
    const card = requiredString(args, 'card')
    const source = requiredString(args, 'src')
    await assertAeroKanbanAttachable(context.store, context.location, stem, card)
    const profile = context.autonomyDirectory?.()
    const file = await readAeroKanbanAttachmentSource(source, [
      ...(await aeroKanbanWorkspaceFolders(context.location.repo)),
      ...(profile === undefined ? [] : aeroAgentFileFolders(profile))
    ])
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
    const { askApp } = context
    const profile = context.autonomyDirectory?.()
    const now = () => context.clock().getTime()
    await runAeroKanbanTriage({
      store,
      location,
      stem,
      cardId,
      language: storedAeroKanbanLanguage(board.tree),
      judge: context.judge,
      now: context.clock,
      skipCurrent: true,
      turn: (task) => withAeroAgentTriageTurn(askApp, profile, location.repo, now(), task),
      admit: () => admitAeroAgentTriage(askApp, location.repo, now()),
      grant: () => currentAeroTriageGrant(askApp, location.repo)
    })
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
