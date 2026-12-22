import { z } from 'zod'
import { resolveAeroKanbanRoot } from '../../../cli/aero/aero-kanban-root'
import { createAeroKanbanStore } from '../../../cli/aero/aero-kanban-store'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import { slugifyAeroKanban } from '../../../shared/aero/aero-kanban-identifiers'
import { readString, readTables } from '../../../shared/aero/aero-kanban-tables'
import { parseAeroAutopilotPolicy } from '../../../shared/aero/aero-autopilot-policy'
import { aeroAutonomyRepoKey, readAeroPolicyText } from '../autonomy/aero-policy-pins'
import {
  aeroAutopilotCardFingerprint,
  assertAeroAutopilotRunnable
} from './aero-autopilot-approval'

export type AeroReadyCard = { card: string; title: string; fingerprint: string }

const keyOf = (card: Pick<AeroReadyCard, 'card' | 'fingerprint'>) =>
  `${card.card}@${card.fingerprint}`

/** The cards of the policy board's first column that are specified and judged ready. */
export async function readAeroReadyCards(root: string): Promise<AeroReadyCard[]> {
  const text = await readAeroPolicyText(root)
  if (text === undefined) {
    throw new Error('The project policy cannot be read')
  }
  const reading = text === null ? undefined : parseAeroAutopilotPolicy(text)
  if (text === null || !reading?.valid) {
    return []
  }
  const document = await createAeroKanbanStore(root).read(slugifyAeroKanban(reading.policy.board))
  const first = document && readTables(document.tree, 'column')[0]
  if (!first) {
    return []
  }
  return readTables(document.tree, 'card').flatMap((card) => {
    if (readString(card, 'column') !== readString(first, 'id')) {
      return []
    }
    try {
      assertAeroAutopilotRunnable(card, text)
    } catch {
      return []
    }
    return [
      {
        card: readString(card, 'id'),
        title: readString(card, 'title'),
        fingerprint: aeroAutopilotCardFingerprint(card)
      }
    ]
  })
}

let projects: () => Promise<string[]> = async () => []
/** Names the registered local projects. */
export function configureAeroCardHold(roots: () => Promise<string[]>): void {
  projects = roots
}
export const registeredAeroProjects = (): Promise<string[]> => projects()

/** Per project, the ready cards the owner accepted here; any other one waits, whoever wrote it. */
const accepted = new Map<string, Set<string>>()

export function isAeroCardHeld(
  root: string,
  card: Pick<AeroReadyCard, 'card' | 'fingerprint'>
): boolean {
  return accepted.get(aeroAutonomyRepoKey(root))?.has(keyOf(card)) !== true
}

export function confirmAeroHeldCards(
  root: string,
  cards: readonly Pick<AeroReadyCard, 'card' | 'fingerprint'>[]
): void {
  const project = aeroAutonomyRepoKey(root)
  accepted.set(project, new Set([...(accepted.get(project) ?? []), ...cards.map(keyOf)]))
}

const OwnerChange = lazyZodSchema(() =>
  z.object({
    path: z.string(),
    card: z.string().optional(),
    args: z.object({ card: z.string().optional() }).optional()
  })
)

/**
 * Runs a change the owner made to one card in the main window, and accepts that card when the change is
 * what made it ready. A card that was ready and held stays held.
 */
export async function withAeroOwnerCardChange<T>(
  given: unknown,
  authorize: (path: string) => Promise<string>,
  change: () => Promise<T>
): Promise<T> {
  const input = OwnerChange.safeParse(given).data
  const id = input?.card ?? input?.args?.card
  if (!input || !id) {
    return change()
  }
  const root = await authorize(await resolveAeroKanbanRoot(await authorize(input.path)))
  const find = async () => {
    const cards = await readAeroReadyCards(root).catch(() => [])
    return cards.find((card) => card.card === id)
  }
  const before = await find()
  const result = await change()
  const after = await find()
  if (after && (!before || !isAeroCardHeld(root, before))) {
    confirmAeroHeldCards(root, [after])
  }
  return result
}
