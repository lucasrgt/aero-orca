import { app, ipcMain, powerMonitor, type IpcMainInvokeEvent } from 'electron'
import { isAbsolute } from 'node:path'
import { z } from 'zod'
import type { Store } from '../persistence/loading-store/store'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import { getRepoExecutionHostId } from '../../shared/execution-host/execution-host'
import { AeroDispatchLimits } from '../../shared/aero/aero-autopilot-dispatch'
import { resolveAeroKanbanRoot } from '../../cli/aero/aero-kanban-root'
import {
  aeroAutonomyRuntime,
  currentAeroAutonomyControl
} from '../aero/autonomy/aero-autonomy-runtime'
import { readAeroAutonomySnapshot } from '../aero/autonomy/aero-autonomy-snapshot'
import { onAeroAutonomyControlChange } from '../aero/autonomy/aero-autonomy-control-signal'
import { setAeroDispatchLimits } from '../aero/autonomy/aero-autonomy-store'
import { createAeroWakeTimer } from '../aero/aero-wake-timer'
import { createAeroAutopilotDispatcher } from '../aero/autopilot/aero-autopilot-dispatcher'
import { evaluateAeroAutopilotDelivery } from '../aero/autopilot/aero-autopilot-evaluation'
import { readAeroEvaluationPullRequest } from '../aero/autopilot/aero-autopilot-evaluation-github'
import { startAeroAutopilotRun } from '../aero/autopilot/aero-autopilot-run'
import { thisAppOrcaCliLauncher } from '../cli/launchers/this-app-orca-cli-launcher'
import { quitTeardownStartGate } from '../startup/quit/quit-teardown-start-gate'
import { isNativeUpdateInstallUnderWay } from '../updater/updater-service-slot'
import { resolveAuthorizedPath } from './filesystem/access/filesystem-auth'
import { isFullTrustUIRenderer } from './ui'

const TICK_MS = 60_000
const IDLE_MAX_MS = 10 * 60_000
const StatusInput = lazyZodSchema(() =>
  z.strictObject({ path: z.string().max(4096).refine(isAbsolute) })
)
const ChangeInput = lazyZodSchema(() =>
  StatusInput.extend({ change: AeroDispatchLimits.extend({ enabled: z.boolean() }) })
)

function trusted(event: IpcMainInvokeEvent): void {
  if (!isFullTrustUIRenderer(event.sender)) {
    throw new Error('Unauthorized Aero automatic run sender')
  }
}

/** The automatic dispatcher: `aeroAutonomy:dispatch`, `aeroAutonomy:setDispatch` and its timer. */
export function registerAeroAutopilotDispatchHandlers(store: Store): void {
  const dataDirectory = app.getPath('userData')
  const authorize = (requested: string) => resolveAuthorizedPath(requested, store)
  const source = async (requested: string) =>
    authorize(await resolveAeroKanbanRoot(await authorize(requested)))
  const dispatcher = createAeroAutopilotDispatcher({
    dataDirectory,
    now: Date.now,
    closing: () => quitTeardownStartGate.hasStarted() || isNativeUpdateInstallUnderWay(),
    wanted: async () => {
      const control = await currentAeroAutonomyControl()
      return !control.stop.engaged && Object.keys(control.dispatch ?? {}).length > 0
    },
    roots: async () => {
      const roots = new Set<string>()
      for (const repo of store.getRepos()) {
        if (getRepoExecutionHostId(repo) === 'local') {
          // A project folder that is gone or offline is simply not served.
          const root = await source(repo.path).catch(() => null)
          if (root) {
            roots.add(root)
          }
        }
      }
      return [...roots]
    },
    readSnapshot: (root) => readAeroAutonomySnapshot(root),
    requestUsage: () => {
      aeroAutonomyRuntime().rateLimits.requestUsageReading('claude', { notWithinMs: TICK_MS })
    },
    start: async (input, automatic) => {
      const launcher = thisAppOrcaCliLauncher(dataDirectory)
      if (!launcher) {
        throw new Error('The Orca CLI launcher is unavailable')
      }
      return startAeroAutopilotRun(input, authorize, dataDirectory, launcher, automatic)
    },
    evaluate: (input, automatic) =>
      evaluateAeroAutopilotDelivery(input, authorize, dataDirectory, automatic),
    readPullRequest: readAeroEvaluationPullRequest
  })
  let delay = TICK_MS
  const timer = createAeroWakeTimer('The Autopilot dispatcher', async () => {
    const result = await dispatcher.tick()
    delay = result === 'idle' ? Math.min(delay * 2, IDLE_MAX_MS) : TICK_MS
    return result === 'off' ? null : delay
  })
  const wake = () => {
    delay = TICK_MS
    timer.wake()
  }
  ipcMain.handle('aeroAutonomy:dispatch', async (event, given: unknown) => {
    trusted(event)
    const status = await dispatcher.status(await source(StatusInput.parse(given).path))
    if (status.reason.code === 'ready') {
      wake()
    }
    return status
  })
  ipcMain.handle('aeroAutonomy:setDispatch', async (event, given: unknown) => {
    trusted(event)
    const input = ChangeInput.parse(given)
    const root = await source(input.path)
    const { enabled, ...limits } = input.change
    await setAeroDispatchLimits(dataDirectory, root, enabled ? limits : null)
    return dispatcher.status(root)
  })
  const stopListening = onAeroAutonomyControlChange(wake)
  powerMonitor.on('resume', wake)
  app.once('will-quit', () => {
    stopListening()
    timer.dispose()
  })
  timer.wake(TICK_MS)
}
