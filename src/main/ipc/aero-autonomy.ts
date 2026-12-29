import { ipcMain } from 'electron'
import { isAbsolute } from 'node:path'
import { z } from 'zod'
import type { Store } from '../persistence/loading-store/store'
import { resolveAuthorizedPath } from '../filesystem/access/filesystem-auth'
import { resolveAeroKanbanRoot } from '../../cli/aero/aero-kanban-root'
import {
  AeroAutonomyMutation,
  mutateAeroAutonomyControl
} from '../aero/autonomy/aero-autonomy-store'
import {
  aeroAutonomyRuntime,
  setAeroAutonomyEmergencyStop
} from '../aero/autonomy/aero-autonomy-runtime'
import { stopAllAeroAutopilotRuns } from '../aero/autopilot/aero-autopilot-run'
import { readAeroReturns } from '../aero/aero-knowledge-returns-log'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import { assertAeroTrustedSender } from './aero-trusted-sender'
import { stopAeroCuratorRuns } from '../aero/knowledge/aero-curator'
import { readAeroAutonomySnapshot } from '../aero/autonomy/aero-autonomy-snapshot'

/** Every window may engage Stop, also one that may change nothing else. */
const EngageStop = lazyZodSchema(() =>
  z.strictObject({
    path,
    change: z.strictObject({
      action: z.literal('stop'),
      engaged: z.literal(true),
      note: z.string().max(4000)
    })
  })
)
const path = z.string().refine(isAbsolute).optional()
export function registerAeroAutonomyHandlers(store: Store): void {
  const source = async (requested?: string) =>
    requested === undefined
      ? ''
      : resolveAuthorizedPath(
          await resolveAeroKanbanRoot(await resolveAuthorizedPath(requested, store)),
          store
        )
  ipcMain.handle('aeroAutonomy:get', async (_event, given: unknown) => {
    const input = z.strictObject({ path, refresh: z.boolean().optional() }).parse(given)
    return readAeroAutonomySnapshot(await source(input.path), input.refresh)
  })
  ipcMain.handle('aeroAutonomy:knowledgeReturns', async (_event, given: unknown) => {
    const input = z.strictObject({ path: z.string().refine(isAbsolute) }).parse(given)
    return readAeroReturns(await source(input.path))
  })
  ipcMain.handle('aeroAutonomy:change', async (event, given: unknown) => {
    if (!EngageStop.safeParse(given).success) {
      assertAeroTrustedSender(event)
    }
    const input = z.strictObject({ path, change: AeroAutonomyMutation }).parse(given)
    const root = await source(input.path)
    if ((input.change.action === 'grant' || input.change.action === 'report-only') && !root) {
      throw new Error('Choose a project before changing its personal settings')
    }
    if (input.change.action === 'stop' && input.change.engaged) {
      setAeroAutonomyEmergencyStop(true)
      stopAllAeroAutopilotRuns()
      stopAeroCuratorRuns()
    }
    const quota =
      input.change.action === 'work-block' && input.change.until !== null
        ? (await readAeroAutonomySnapshot(root)).reading
        : undefined
    if (quota && !quota.known) {
      throw new Error(quota.reason)
    }
    await mutateAeroAutonomyControl(
      aeroAutonomyRuntime().dataDirectory,
      root,
      input.change,
      quota?.known ? { accountId: quota.accountId, resetsAt: quota.resetsAt } : undefined
    )
    if (input.change.action === 'stop' && !input.change.engaged) {
      setAeroAutonomyEmergencyStop(false)
    }
    return readAeroAutonomySnapshot(root)
  })
}
