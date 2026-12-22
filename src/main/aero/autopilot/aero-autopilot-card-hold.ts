import { createAeroKanbanStore } from '../../../cli/aero/aero-kanban-store'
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
/** Names the registered local projects, whose boards a run could reach. */
export function configureAeroCardHold(roots: () => Promise<string[]>): void {
  projects = roots
}
export const registeredAeroProjects = (): Promise<string[]> => projects()

/** Per project, the cards that became ready while a run was active; only the owner releases them. */
const held = new Map<string, Set<string>>()
/** Projects whose board could not be read after a run: only these cards are known from before it. */
const known = new Map<string, Set<string>>()

export function isAeroCardHeld(
  root: string,
  card: Pick<AeroReadyCard, 'card' | 'fingerprint'>
): boolean {
  const project = aeroAutonomyRepoKey(root)
  const before = known.get(project)
  return (
    held.get(project)?.has(keyOf(card)) === true ||
    (before !== undefined && !before.has(keyOf(card)))
  )
}

export function confirmAeroHeldCards(
  root: string,
  cards: readonly Pick<AeroReadyCard, 'card' | 'fingerprint'>[]
): void {
  const project = aeroAutonomyRepoKey(root)
  for (const card of cards) {
    held.get(project)?.delete(keyOf(card))
    known.get(project)?.add(keyOf(card))
  }
}

/** Notes every ready card before a run. The result compares after it, and holds what is new. */
export async function watchAeroReadyCards(): Promise<() => Promise<void>> {
  const before = new Map<string, Set<string>>()
  for (const root of await projects()) {
    // A board that cannot be read now has no known card, so all of them are held afterwards.
    const cards = await readAeroReadyCards(root).catch(() => [])
    before.set(aeroAutonomyRepoKey(root), new Set(cards.map(keyOf)))
  }
  return async () => {
    const roots = await projects().catch(() => [])
    const checked = new Set<string>()
    for (const root of roots) {
      const project = aeroAutonomyRepoKey(root),
        earlier = before.get(project) ?? new Set<string>()
      const cards = await readAeroReadyCards(root).catch(() => undefined)
      if (!cards) {
        continue
      }
      checked.add(project)
      const added = cards.map(keyOf).filter((card) => !earlier.has(card))
      held.set(project, new Set([...(held.get(project) ?? []), ...added]))
    }
    for (const [project, cards] of before) {
      if (!checked.has(project)) {
        known.set(project, cards)
      }
    }
  }
}
