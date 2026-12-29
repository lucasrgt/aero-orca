import { app, ipcMain } from 'electron'
import { isAbsolute, join } from 'node:path'
import { z } from 'zod'
import type { Store } from '../persistence/loading-store/store'
import { resolveAuthorizedPath } from '../filesystem/access/filesystem-auth'
import { resolveAeroKanbanRoot } from '../../cli/aero/aero-kanban-root'
import { readAeroAutonomySnapshot } from '../aero/autonomy/aero-autonomy-snapshot'
import { evaluateAeroAutopilotDelivery } from '../aero/autopilot/aero-autopilot-evaluation'
import { stopAllAeroAutopilotRuns } from '../aero/autopilot/aero-autopilot-run'
import { stopAeroCuratorRuns } from '../aero/knowledge/aero-curator'
import {
  readAeroDecisionInbox,
  type AeroDecisionServices
} from '../aero/autonomy/aero-decision-inbox'
import { decideAeroInboxItem } from '../aero/autonomy/aero-decision-actions'
import { reopenAeroInboxDecision } from '../aero/autonomy/aero-decision-credit'
import { assertAeroTrustedSender } from './aero-trusted-sender'
import { AeroDecisionInput } from '../../shared/aero/aero-decisions'

const path = z.string().max(4096).refine(isAbsolute)

/** What deciding needs from this app, for the windows and the owner's phone alike. */
export function aeroDecisionServices(authorize: (path: string) => Promise<string>) {
  const dataDirectory = app.getPath('userData')
  return {
    dataDirectory,
    authorize,
    aeroFortressDirectory: join(app.getPath('appData'), 'AeroFortress', 'constellation'),
    readSnapshot: (root) => readAeroAutonomySnapshot(root),
    evaluate: (input) => evaluateAeroAutopilotDelivery(input, authorize, dataDirectory),
    stopRuns: () => {
      stopAllAeroAutopilotRuns()
      stopAeroCuratorRuns()
    }
  } satisfies AeroDecisionServices
}

/** The decisions inbox: `aeroAutonomy:decisions`, `aeroAutonomy:decide`, `aeroAutonomy:reopenDecision`. */
export function registerAeroDecisionHandlers(store: Store): void {
  const authorize = (requested: string) => resolveAuthorizedPath(requested, store)
  const source = async (requested: string) =>
    authorize(await resolveAeroKanbanRoot(await authorize(requested)))
  const services = () => aeroDecisionServices(authorize)
  ipcMain.handle('aeroAutonomy:decisions', async (_event, given: unknown) => {
    const input = z.strictObject({ path }).parse(given)
    return readAeroDecisionInbox(services(), await source(input.path))
  })
  ipcMain.handle('aeroAutonomy:decide', async (event, given: unknown) => {
    assertAeroTrustedSender(event)
    const input = z.strictObject({ path, decision: AeroDecisionInput }).parse(given)
    const root = await source(input.path)
    await decideAeroInboxItem(services(), root, input.decision)
    return readAeroDecisionInbox(services(), root)
  })
  ipcMain.handle('aeroAutonomy:reopenDecision', async (event, given: unknown) => {
    assertAeroTrustedSender(event)
    const input = z.strictObject({ path, id: z.uuid() }).parse(given)
    const root = await source(input.path)
    await reopenAeroInboxDecision(services(), root, input.id)
    return readAeroDecisionInbox(services(), root)
  })
}
