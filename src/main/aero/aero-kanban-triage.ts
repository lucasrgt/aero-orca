import { isAbsolute } from 'node:path'
import type { AeroJudge } from '../../cli/aero/aero-judge-process'
import { resolveAeroKanbanRoot } from '../../cli/aero/aero-kanban-root'
import { createAeroKanbanStore } from '../../cli/aero/aero-kanban-store'
import {
  hasAeroKanbanJudge,
  runAeroKanbanTriage,
  type AeroKanbanTriageGrant
} from '../../cli/aero/aero-kanban-triage-run'
import type { AeroAutonomyControl } from '../../shared/aero/aero-autonomy-control'
import { findAeroKanbanCard } from '../../shared/aero/aero-kanban-card-ops'
import { slugifyAeroKanban } from '../../shared/aero/aero-kanban-identifiers'
import type {
  AeroKanbanPanelSnapshot,
  AeroKanbanRetriage
} from '../../shared/aero/aero-kanban-panel'
import { AeroKanbanError, readString, readTables } from '../../shared/aero/aero-kanban-tables'
import { aeroAutonomyRepoKey } from './autonomy/aero-autonomy-store'
import { readAeroKanbanPanel } from './aero-kanban-panel'
import { resolveAeroDataLocation } from './data-store/aero-data-location'

type Authorize = (path: string) => Promise<string>
export type AeroKanbanTriageServices = {
  /** The user's Stop and grants; without them the card is judged but never cut on its own. */
  control?: () => Promise<AeroAutonomyControl>
  /** The language of the translations (`aeroKanbanLanguage`); absent for English. */
  language?: string
  judge?: () => Promise<AeroJudge>
  now?: () => Date
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

async function locateCard(given: unknown, authorize: Authorize) {
  if (!isRecord(given) || typeof given.path !== 'string' || !isAbsolute(given.path)) {
    throw new AeroKanbanError('Kanban requires an absolute project path.')
  }
  if (typeof given.board !== 'string' || given.board.trim() === '') {
    throw new AeroKanbanError('board is required')
  }
  if (typeof given.card !== 'string' || given.card.trim() === '') {
    throw new AeroKanbanError('card is required')
  }
  const requested = await authorize(given.path)
  const root = await authorize(await resolveAeroKanbanRoot(requested))
  return {
    root,
    splitRequested: given.split === true,
    target: {
      store: createAeroKanbanStore(root),
      location: await resolveAeroDataLocation(root),
      stem: slugifyAeroKanban(given.board),
      cardId: given.card
    }
  }
}

/** Damaged controls grant nothing and count as Stop, but never keep the user from a triage. */
async function currentGrant(
  root: string,
  services: AeroKanbanTriageServices
): Promise<AeroKanbanTriageGrant> {
  const control = await services.control?.().catch(() => undefined)
  return {
    level: control?.grants[aeroAutonomyRepoKey(root)] ?? 'off',
    stopped: control?.stop.engaged ?? true
  }
}

/** The Triage button: the user asked for it, so only cutting the card depends on the grant. */
export async function triageAeroKanbanPanel(
  given: unknown,
  authorize: Authorize,
  services: AeroKanbanTriageServices = {}
): Promise<AeroKanbanPanelSnapshot> {
  const { root, target, splitRequested } = await locateCard(given, authorize)
  const { judge, language, now } = services
  await runAeroKanbanTriage({
    ...target,
    splitRequested,
    judge,
    language,
    now,
    grant: () => currentGrant(root, services)
  })
  return readAeroKanbanPanel(root, authorize)
}

/**
 * autopilot.rs `answer_and_triage`, after the answer is stored: the card is judged again once its last
 * question is answered, after any triage already running, which judged the text without the answer. The
 * user did not press Triage, so it needs the project's grant and no Stop.
 */
export async function retriageAnsweredAeroKanbanCard(
  given: unknown,
  authorize: Authorize,
  services: AeroKanbanTriageServices & { control: () => Promise<AeroAutonomyControl> }
): Promise<AeroKanbanRetriage> {
  const { root, target } = await locateCard(given, authorize)
  const document = await target.store.read(target.stem)
  const card = document && findAeroKanbanCard(document, target.cardId)
  if (!card) {
    throw new AeroKanbanError('board or card not found')
  }
  const isOpen = readTables(card, 'clarifications').some(
    (question) => readString(question, 'answer').trim() === ''
  )
  if (isOpen) {
    return 'open-questions'
  }
  const refusal = async (): Promise<'stopped' | 'not-granted' | undefined> => {
    const control = await services.control()
    if (control.stop.engaged) {
      return 'stopped'
    }
    return (control.grants[aeroAutonomyRepoKey(root)] ?? 'off') === 'off'
      ? 'not-granted'
      : undefined
  }
  const refused = await refusal()
  if (refused) {
    return refused
  }
  if (!services.judge && !(await hasAeroKanbanJudge())) {
    return 'no-judge'
  }
  const { judge, language, now } = services
  // the wait for a running triage can take minutes, so the controls are asked again after it
  let refusedLater: 'stopped' | 'not-granted' | undefined
  await runAeroKanbanTriage({
    ...target,
    judge,
    language,
    now,
    wait: true,
    skipCurrent: true,
    admit: async () => {
      refusedLater = await refusal()
      return refusedLater ? undefined : {}
    },
    grant: () => currentGrant(root, services)
  })
  return refusedLater ?? 'triaged'
}
