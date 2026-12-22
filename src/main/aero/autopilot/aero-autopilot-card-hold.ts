import { createAeroKanbanStore } from '../../../cli/aero/aero-kanban-store'
import { slugifyAeroKanban } from '../../../shared/aero/aero-kanban-identifiers'
import { readString, readTables } from '../../../shared/aero/aero-kanban-tables'
import { parseAeroAutopilotPolicy } from '../../../shared/aero/aero-autopilot-policy'
import type { AeroCardApproval } from '../../../shared/aero/aero-autopilot-dispatch'
import { aeroAutonomyRepoKey, readAeroPolicyText } from '../autonomy/aero-policy-pins'
import {
  aeroAutopilotCardFingerprint,
  assertAeroAutopilotRunnable
} from './aero-autopilot-approval'

export type AeroReadyCard = AeroCardApproval & { title: string }

const keyOf = (card: AeroCardApproval) =>
  `${card.card}@${card.fingerprint}@${card.attachments ?? ''}`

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

/** Per project, the exact ready cards the owner confirmed since the app started. */
const accepted = new Map<string, Set<string>>()

export function isAeroCardHeld(root: string, card: AeroCardApproval): boolean {
  return accepted.get(aeroAutonomyRepoKey(root))?.has(keyOf(card)) !== true
}

/** Only the owner's click on the full text of these cards reaches this. */
export function confirmAeroHeldCards(root: string, cards: readonly AeroCardApproval[]): void {
  const project = aeroAutonomyRepoKey(root)
  accepted.set(project, new Set([...(accepted.get(project) ?? []), ...cards.map(keyOf)]))
}
