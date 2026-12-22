import type { RateLimitService } from '../rate-limits/service/rate-limit-service'
import {
  configureAeroAutonomyRuntime,
  currentAeroAutonomyControl
} from '../aero/autonomy/aero-autonomy-runtime'
import { registerAeroAutonomyHandlers } from './aero-autonomy'
import { registerAeroDecisionHandlers } from './aero-decisions'
import { registerAeroAutopilotDispatchHandlers } from './aero-autopilot-dispatch'
import { registerAeroWindowOpenerHandlers } from './aero-window-opener'
import { app, ipcMain } from 'electron'
import {
  configureAeroStoreWatch,
  disposeAeroStoreWatches
} from '../aero/data-store/aero-data-store-watch'
import { getLocalWatcherRoot } from './filesystem/watchers/filesystem-watcher-paths'
import { watcherLifecycleState } from './filesystem/watchers/filesystem-watcher-lifecycle-state'
import { getAeroEvaluationIntent } from '../aero/autopilot/aero-autopilot-evaluation-record'
import type { Store } from '../persistence/loading-store/store'
import { readAeroKanbanPanel } from '../aero/aero-kanban-panel'
import { mutateAeroKanbanPanel, saveAeroKanbanSpecPanel } from '../aero/aero-kanban-mutation'
import { retriageAnsweredAeroKanbanCard, triageAeroKanbanPanel } from '../aero/aero-kanban-triage'
import { previewAeroKanbanAttachment } from '../aero/aero-kanban-attachment-preview'
import { mainI18n } from '../i18n/main-i18n'
import { aeroKanbanLanguage } from '../../shared/aero/aero-kanban-translation'
import { mutateAeroKanbanAttachment } from '../aero/aero-kanban-attachment'
import { resolveAuthorizedPath } from './filesystem/access/filesystem-auth'
import { startAeroAutopilotRun, stopAeroAutopilotRun } from '../aero/autopilot/aero-autopilot-run'
import { withAeroOwnerCardChange } from '../aero/autopilot/aero-autopilot-card-hold'
import { recoverAeroAutopilotRun } from '../aero/autopilot/aero-autopilot-recovery'
import { thisAppOrcaCliLauncher } from '../cli/launchers/this-app-orca-cli-launcher'
import { resolveAeroKanbanRoot } from '../../cli/aero/aero-kanban-root'
import { assertAeroTrustedSender } from './aero-trusted-sender'
import { z } from 'zod'
import { isAbsolute } from 'node:path'

const triageServices = () => ({
  control: currentAeroAutonomyControl,
  language: aeroKanbanLanguage(mainI18n.language)
})

export function registerAeroKanbanHandlers(store: Store, rateLimits: RateLimitService): void {
  const authorize = (path: string) => resolveAuthorizedPath(path, store)
  const ownerChange = <T>(args: unknown, change: () => Promise<T>) =>
    withAeroOwnerCardChange(args, authorize, change)
  configureAeroAutonomyRuntime({ dataDirectory: app.getPath('userData'), rateLimits })
  registerAeroAutonomyHandlers(store)
  // An external store is outside the project watcher: tell the windows watching the project when it changes.
  const watchedRoot = (root: string) =>
    watcherLifecycleState.watchedRoots.get(getLocalWatcherRoot(root).key)
  configureAeroStoreWatch({
    isOpen: (root) => watchedRoot(root) !== undefined,
    send: (root, payload) => {
      for (const contents of watchedRoot(root)?.listeners.values() ?? []) {
        if (!contents.isDestroyed()) {
          contents.send('fs:changed', payload)
        }
      }
    }
  })
  app.once('will-quit', disposeAeroStoreWatches)
  registerAeroDecisionHandlers(store)
  registerAeroAutopilotDispatchHandlers(store)
  registerAeroWindowOpenerHandlers()
  ipcMain.handle('aeroKanban:getEvaluationIntent', (_event, args: unknown) =>
    getAeroEvaluationIntent(
      args,
      (path) => resolveAuthorizedPath(path, store),
      app.getPath('userData')
    )
  )
  ipcMain.handle('aeroKanban:recoverRun', async (event, args: unknown) => {
    assertAeroTrustedSender(event)
    const source = await recoverAeroAutopilotRun(
      args,
      (path) => resolveAuthorizedPath(path, store),
      app.getPath('userData')
    )
    return readAeroKanbanPanel(source, (path) => resolveAuthorizedPath(path, store))
  })
  ipcMain.handle('aeroKanban:approveAndRun', async (event, args: unknown) => {
    assertAeroTrustedSender(event)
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
  ipcMain.handle('aeroKanban:stopRun', async (event, args: unknown) => {
    assertAeroTrustedSender(event)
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
  ipcMain.handle('aeroKanban:triage', (event, args: unknown) => {
    assertAeroTrustedSender(event)
    return ownerChange(args, () => triageAeroKanbanPanel(args, authorize, triageServices()))
  })
  ipcMain.handle('aeroKanban:retriageAnswered', (event, args: unknown) => {
    assertAeroTrustedSender(event)
    return retriageAnsweredAeroKanbanCard(
      args,
      (path) => resolveAuthorizedPath(path, store),
      triageServices()
    )
  })
  ipcMain.handle('aeroKanban:attachmentPreview', (_event, args: unknown) =>
    previewAeroKanbanAttachment(args, (path) => resolveAuthorizedPath(path, store))
  )
  ipcMain.handle('aeroKanban:saveSpec', (event, args: unknown) => {
    assertAeroTrustedSender(event)
    return ownerChange(args, () => saveAeroKanbanSpecPanel(args, authorize))
  })
  ipcMain.handle('aeroKanban:attachment', (event, args: unknown) => {
    assertAeroTrustedSender(event)
    return mutateAeroKanbanAttachment(args, (path) => resolveAuthorizedPath(path, store))
  })
  ipcMain.handle('aeroKanban:mutate', (event, args: unknown) => {
    assertAeroTrustedSender(event)
    // Answers are decisions: the renderer sends them to `aeroAutonomy:decide`, which logs them.
    if (
      args !== null &&
      typeof args === 'object' &&
      'tool' in args &&
      args.tool === 'kanban_card_answer'
    ) {
      throw new Error('Answer card questions through the decisions inbox')
    }
    return ownerChange(args, () => mutateAeroKanbanPanel(args, authorize))
  })
  ipcMain.handle('aeroKanban:list', (_event, args: unknown) =>
    readAeroKanbanPanel(
      args !== null && typeof args === 'object' && 'path' in args ? args.path : undefined,
      (path) => resolveAuthorizedPath(path, store)
    )
  )
}
