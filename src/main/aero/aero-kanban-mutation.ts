import { isAbsolute } from 'node:path'
import { createAeroKanbanTools } from '../../cli/aero/aero-kanban-tools'
import { resolveAeroKanbanRoot } from '../../cli/aero/aero-kanban-root'
import { createAeroKanbanStore } from '../../cli/aero/aero-kanban-store'
import { aeroKanbanTimestamp, slugifyAeroKanban } from '../../shared/aero/aero-kanban-identifiers'
import { readString, readTables } from '../../shared/aero/aero-kanban-tables'
import { saveAeroKanbanSpec } from '../../shared/aero/aero-kanban-refinement'
import { readAeroKanbanPanel } from './aero-kanban-panel'
import type { AeroKanbanPanelSnapshot } from '../../shared/aero/aero-kanban-panel'

const MUTATIONS = new Set([
  'kanban_board_create',
  'kanban_card_add',
  'kanban_card_update',
  'kanban_card_move',
  'kanban_card_remove',
  'kanban_card_link',
  'kanban_card_unlink',
  'kanban_card_answer'
])

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** Where an open suggestion comes from, or undefined. */
async function suggestionSource(root: string, args: Record<string, unknown>) {
  if (typeof args.board !== 'string' || typeof args.card !== 'string') {
    return undefined
  }
  const document = await createAeroKanbanStore(root).read(slugifyAeroKanban(args.board))
  const card = readTables(document?.tree ?? {}, 'card').find(
    (entry) => readString(entry, 'id') === args.card
  )
  return card?.suggested === true ? readString(card, 'suggestion_source') : undefined
}

export async function mutateAeroKanbanPanel(
  given: unknown,
  authorize: (path: string) => Promise<string>,
  /** The user removed a suggestion instead of dismissing it. */
  onSuggestionRemoved?: (root: string, source: string) => Promise<void>
): Promise<AeroKanbanPanelSnapshot> {
  if (!isRecord(given)) {
    throw new Error('Invalid Kanban mutation.')
  }
  const input = given
  if (typeof input.path !== 'string' || !isAbsolute(input.path)) {
    throw new Error('Kanban requires an absolute project path.')
  }
  if (typeof input.tool !== 'string' || !MUTATIONS.has(input.tool)) {
    throw new Error('Unsupported Kanban mutation.')
  }
  if (!isRecord(input.args)) {
    throw new Error('Invalid Kanban mutation arguments.')
  }
  const requested = await authorize(input.path)
  const root = await authorize(await resolveAeroKanbanRoot(requested))
  const source =
    onSuggestionRemoved && input.tool === 'kanban_card_remove'
      ? await suggestionSource(root, input.args)
      : undefined
  await createAeroKanbanTools(root, { authorizeRoot: authorize, answerVia: 'app' }).call(
    input.tool,
    input.args
  )
  if (source) {
    await onSuggestionRemoved?.(root, source).catch((error: unknown) =>
      console.warn('[aero] The source of a removed suggestion was not remembered', error)
    )
  }
  return readAeroKanbanPanel(root, authorize)
}

/** Most criteria a spec save may send; the stored spec keeps at most six complete ones. */
const MAX_SENT_CRITERIA = 50

function criterionPart(criterion: Record<string, unknown>, key: string): string {
  const value = criterion[key]
  if (typeof value !== 'string') {
    throw new Error('Each acceptance criterion needs a given, a when and a then.')
  }
  return value
}

/**
 * The spec as the user wrote it in the app (autopilot.rs `autopilot_save_spec`). It is not a tool an
 * agent can call: an edited spec reads as the user's own text in every later triage and briefing.
 */
export async function saveAeroKanbanSpecPanel(
  given: unknown,
  authorize: (path: string) => Promise<string>,
  now: () => Date = () => new Date()
): Promise<AeroKanbanPanelSnapshot> {
  if (!isRecord(given) || typeof given.path !== 'string' || !isAbsolute(given.path)) {
    throw new Error('Kanban requires an absolute project path.')
  }
  const { board, card, story, acceptance } = given
  if (typeof board !== 'string' || board.trim() === '' || typeof card !== 'string') {
    throw new Error('A spec needs its board and card.')
  }
  if (
    typeof story !== 'string' ||
    !Array.isArray(acceptance) ||
    acceptance.length > MAX_SENT_CRITERIA
  ) {
    throw new Error('A spec needs a story and a list of acceptance criteria.')
  }
  const criteria = acceptance.map((criterion: unknown) => {
    if (!isRecord(criterion)) {
      throw new Error('Each acceptance criterion needs a given, a when and a then.')
    }
    return {
      given: criterionPart(criterion, 'given'),
      when: criterionPart(criterion, 'when'),
      // oxlint-disable-next-line unicorn/no-thenable -- SAFETY: Given/When/Then is the card spec schema.
      then: criterionPart(criterion, 'then')
    }
  })
  const requested = await authorize(given.path)
  const root = await authorize(await resolveAeroKanbanRoot(requested))
  const stem = slugifyAeroKanban(board)
  const stamp = aeroKanbanTimestamp(now())
  await createAeroKanbanStore(root).transact({ required: [stem] }, (boards) => {
    const document = boards.get(stem)
    if (document === undefined) {
      throw new Error(`board '${board}' not found`)
    }
    saveAeroKanbanSpec(document, card, { story, acceptance: criteria }, stamp)
    return { changed: [stem], result: undefined }
  })
  return readAeroKanbanPanel(root, authorize)
}
