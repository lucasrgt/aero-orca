import {
  newAeroKanbanDocument,
  type AeroKanbanDocument
} from '../../shared/aero/aero-kanban-document'
import { AeroKanbanError } from '../../shared/aero/aero-kanban-tables'
import { viewAeroKanbanBoard } from '../../shared/aero/aero-kanban-view'
import type { PinnedAeroDataLocation } from '../../main/aero/data-store/aero-data-location'
import type { AeroAppCredit } from './aero-kanban-triage-credit'
import type { AeroJudge } from './aero-judge-process'
import type { AeroKanbanStore } from './aero-kanban-store'
import type { AeroKanbanToolArgs } from './aero-kanban-tool-arguments'

export type AeroKanbanToolContext = {
  store: AeroKanbanStore
  location: PinnedAeroDataLocation
  now: () => string
  clock: () => Date
  answerVia: 'app' | 'agent'
  /** Orca's profile folder, where the files made for an agent are. */
  autonomyDirectory?: () => string
  /** Asks the running app for the user's Stop, grants and usage; absent where no agent may spend. */
  askApp?: AeroAppCredit
  /** Replaces the user's own judge. */
  judge?: () => Promise<AeroJudge>
}
export type AeroKanbanToolHandler = (
  context: AeroKanbanToolContext,
  args: AeroKanbanToolArgs
) => Promise<string>

export const AERO_KANBAN_CARD_NOT_FOUND = 'board or card not found'

/** The board as Aero prints it, plus the file it lives in (the primary checkout's, from a worktree). */
export async function renderAeroKanbanBoard(
  context: AeroKanbanToolContext,
  document: AeroKanbanDocument,
  extra: Record<string, unknown> = {}
): Promise<string> {
  return JSON.stringify({
    ...viewAeroKanbanBoard(document.tree, context.location.dataDir),
    board_path: await context.store.boardReportPath(document.stem),
    ...extra
  })
}

/** One locked change to one board; `create` makes a missing board, otherwise it is `missing`. */
export async function changeAeroKanbanBoard<T>(
  context: AeroKanbanToolContext,
  stem: string,
  missing: string | null,
  change: (document: AeroKanbanDocument) => T
): Promise<{ document: AeroKanbanDocument; value: T }> {
  const { result } = await context.store.transact({ required: [stem] }, (boards) => {
    let document = boards.get(stem)
    if (document === undefined) {
      if (missing !== null) {
        throw new AeroKanbanError(missing)
      }
      document = newAeroKanbanDocument(stem)
      boards.set(stem, document)
    }
    const value = change(document)
    return { changed: [stem], result: { document, value } }
  })
  return result
}
