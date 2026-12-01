import type { RateLimitService } from '../rate-limits/service/rate-limit-service'
import { configureAeroAutonomyRuntime } from '../aero/autonomy/aero-autonomy-runtime'
import { registerAeroAutonomyHandlers } from './aero-autonomy'
import { registerAeroDecisionHandlers } from './aero-decisions'
import { app, ipcMain } from 'electron'
import { getAeroEvaluationIntent } from '../aero/autopilot/aero-autopilot-evaluation-record'
import { evaluateAeroAutopilotDelivery } from '../aero/autopilot/aero-autopilot-evaluation'
import type { Store } from '../persistence/loading-store/store'
import { readAeroKanbanPanel } from '../aero/aero-kanban-panel'
import { mutateAeroKanbanPanel, saveAeroKanbanSpecPanel } from '../aero/aero-kanban-mutation'
import { triageAeroKanbanPanel } from '../aero/aero-kanban-triage'
import { mutateAeroKanbanAttachment } from '../aero/aero-kanban-attachment'
import { resolveAuthorizedPath } from './filesystem/access/filesystem-auth'
import { startAeroAutopilotRun, stopAeroAutopilotRun } from '../aero/autopilot/aero-autopilot-run'
import { recoverAeroAutopilotRun } from '../aero/autopilot/aero-autopilot-recovery'
import { thisAppOrcaCliLauncher } from '../cli/launchers/this-app-orca-cli-launcher'
import { resolveAeroKanbanRoot } from '../../cli/aero/aero-kanban-root'
import { z } from 'zod'
import { isAbsolute } from 'node:path'

export function registerAeroKanbanHandlers(store: Store, rateLimits: RateLimitService): void {
  configureAeroAutonomyRuntime({ dataDirectory: app.getPath('userData'), rateLimits })
  registerAeroAutonomyHandlers(store)
  registerAeroDecisionHandlers(store)
  ipcMain.handle('aeroKanban:getEvaluationIntent', (_event, args: unknown) =>
    getAeroEvaluationIntent(
      args,
      (path) => resolveAuthorizedPath(path, store),
      app.getPath('userData')
    )
  )
  ipcMain.handle('aeroKanban:evaluateRun', async (_event, args: unknown) => {
    const source = await evaluateAeroAutopilotDelivery(
      args,
      (path) => resolveAuthorizedPath(path, store),
      app.getPath('userData')
    )
    return readAeroKanbanPanel(source, (path) => resolveAuthorizedPath(path, store))
  })
  ipcMain.handle('aeroKanban:recoverRun', async (_event, args: unknown) => {
    const source = await recoverAeroAutopilotRun(
      args,
      (path) => resolveAuthorizedPath(path, store),
      app.getPath('userData')
    )
    return readAeroKanbanPanel(source, (path) => resolveAuthorizedPath(path, store))
  })
  ipcMain.handle('aeroKanban:approveAndRun', async (_event, args: unknown) => {
    const userData = app.getPath('userData')
    const launcher = thisAppOrcaCliLauncher(userData)
    if (!launcher) {
      throw new Error('The Orca CLI launcher is unavailable')
    }
    await startAeroAutopilotRun(
      args,
      (path) => resolveAuthorizedPath(path, store),
      userData,
      launcher
    )
    return readAeroKanbanPanel(z.object({ path: z.string() }).parse(args).path, (path) =>
      resolveAuthorizedPath(path, store)
    )
  })
  ipcMain.handle('aeroKanban:stopRun', async (_event, args: unknown) => {
    const input = z
      .strictObject({ path: z.string().refine(isAbsolute), board: z.string(), card: z.string() })
      .parse(args)
    const source = await resolveAuthorizedPath(
      await resolveAeroKanbanRoot(await resolveAuthorizedPath(input.path, store)),
      store
    )
    stopAeroAutopilotRun(source, input.board, input.card)
    return readAeroKanbanPanel(source, (path) => resolveAuthorizedPath(path, store))
  })
  ipcMain.handle('aeroKanban:triage', (_event, args: unknown) =>
    triageAeroKanbanPanel(args, (path) => resolveAuthorizedPath(path, store))
  )
  ipcMain.handle('aeroKanban:saveSpec', (_event, args: unknown) =>
    saveAeroKanbanSpecPanel(args, (path) => resolveAuthorizedPath(path, store))
  )
  ipcMain.handle('aeroKanban:attachment', (_event, args: unknown) =>
    mutateAeroKanbanAttachment(args, (path) => resolveAuthorizedPath(path, store))
  )
  ipcMain.handle('aeroKanban:mutate', (_event, args: unknown) =>
    mutateAeroKanbanPanel(args, (path) => resolveAuthorizedPath(path, store))
  )
  ipcMain.handle('aeroKanban:list', (_event, args: unknown) =>
    readAeroKanbanPanel(
      args !== null && typeof args === 'object' && 'path' in args ? args.path : undefined,
      (path) => resolveAuthorizedPath(path, store)
    )
  )
}
