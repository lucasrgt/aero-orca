import { readAeroKanbanPanel } from '../aero-kanban-panel'
import { aeroAutonomyRepoKey } from './aero-autonomy-store'
import { readAeroDecisionLog } from './aero-decision-log'
import { buildAeroDecisionInbox } from '../../../shared/aero/aero-decision-rules'
import type { AeroExternalDeliveryGitHub } from '../autopilot/aero-autopilot-external-delivery'
import type { AeroAutonomySnapshot } from '../../../shared/aero/aero-autonomy-panel'
import type { AeroAutopilotEvaluationInput } from '../../../shared/aero/aero-autopilot-run'
import type {
  AeroCreditSource,
  AeroDecisionEntry,
  AeroDecisionInbox
} from '../../../shared/aero/aero-decisions'

/** What deciding needs from the app; tests pass a fixed quota reading and the real stores. */
export type AeroDecisionServices = {
  dataDirectory: string
  authorize: (path: string) => Promise<string>
  /** The controls, verified weekly reading and start decision of a project root. */
  readSnapshot: (root: string) => Promise<AeroAutonomySnapshot>
  /** The audited delivery evaluation (`evaluateAeroAutopilotDelivery`). */
  evaluate: (input: AeroAutopilotEvaluationInput) => Promise<unknown>
  /** Opens GitHub for an AeroFortress delivery; tests pass a fake, the app uses `gh`. */
  openExternalGitHub?: (root: string) => Promise<AeroExternalDeliveryGitHub>
  /** AeroFortress's personal `constellation` folder, where the commit it verified is on record. */
  aeroFortressDirectory?: string
  /** Stops every autopilot run (`stopAllAeroAutopilotRuns`), as the controls' stop does. */
  stopRuns: () => void
  now?: () => number
}

export function aeroCreditSource(snapshot: AeroAutonomySnapshot): AeroCreditSource {
  return {
    window: snapshot.decision.window,
    authorized: snapshot.decision.authorized,
    reading: snapshot.reading
  }
}

function aeroErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** Board panels, the credit source and the log of `root` (an authorized Kanban root). */
export async function readAeroDecisionInbox(
  services: AeroDecisionServices,
  root: string
): Promise<AeroDecisionInbox> {
  const panel = await readAeroKanbanPanel(root, services.authorize)
  let snapshot: AeroAutonomySnapshot | null = null,
    autonomyError: string | undefined
  try {
    snapshot = await services.readSnapshot(root)
  } catch (error) {
    autonomyError = aeroErrorMessage(error)
  }
  let log: AeroDecisionEntry[] = [],
    logError: string | undefined
  try {
    log = await readAeroDecisionLog(services.dataDirectory)
  } catch (error) {
    logError = aeroErrorMessage(error)
  }
  return buildAeroDecisionInbox({
    repo: aeroAutonomyRepoKey(root),
    panel,
    credit: snapshot ? aeroCreditSource(snapshot) : null,
    control: snapshot?.control ?? null,
    log,
    now: services.now?.() ?? Date.now(),
    autonomyError,
    logError
  })
}
