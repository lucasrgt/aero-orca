import { app, ipcMain, powerMonitor } from 'electron'
import { basename, isAbsolute } from 'node:path'
import { z } from 'zod'
import type { Store } from '../persistence/loading-store/store'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import { getRepoExecutionHostId } from '../../shared/execution-host/execution-host'
import { AeroDispatchLimits } from '../../shared/aero/aero-autopilot-dispatch'
import type { AeroOrderedProject } from '../../shared/aero/aero-autonomy-panel'
import { AERO_PROJECT_ORDER_MAX, orderAeroProjects } from '../../shared/aero/aero-project-order'
import { resolveAeroKanbanRoot } from '../../cli/aero/aero-kanban-root'
import {
  aeroAutonomyRuntime,
  currentAeroAutonomyControl
} from '../aero/autonomy/aero-autonomy-runtime'
import { readAeroAutonomySnapshot } from '../aero/autonomy/aero-autonomy-snapshot'
import { onAeroAutonomyControlChange } from '../aero/autonomy/aero-autonomy-control-signal'
import {
  readAeroAutonomyControl,
  setAeroDispatchLimits,
  setAeroProjectOrder
} from '../aero/autonomy/aero-autonomy-store'
import { acceptAeroPolicy, aeroAutonomyRepoKey } from '../aero/autonomy/aero-policy-pins'
import { createAeroWakeTimer } from '../aero/aero-wake-timer'
import { armAeroAutonomy, readAeroArming } from '../aero/autopilot/aero-autonomy-arming'
import {
  configureAeroCardHold,
  confirmAeroHeldCards
} from '../aero/autopilot/aero-autopilot-card-hold'
import { createAeroAutopilotDispatcher } from '../aero/autopilot/aero-autopilot-dispatcher'
import { evaluateAeroAutopilotDelivery } from '../aero/autopilot/aero-autopilot-evaluation'
import {
  markAeroPullRequestReady,
  readAeroEvaluationPullRequest
} from '../aero/autopilot/aero-autopilot-evaluation-github'
import { startAeroAutopilotRun } from '../aero/autopilot/aero-autopilot-run'
import { thisAppOrcaCliLauncher } from '../cli/launchers/this-app-orca-cli-launcher'
import { quitTeardownStartGate } from '../startup/quit/quit-teardown-start-gate'
import { isNativeUpdateInstallUnderWay } from '../updater/updater-service-slot'
import { resolveAuthorizedPath } from './filesystem/access/filesystem-auth'
import { registerAeroCardActionHandlers } from './aero-card-actions'
import { registerAeroAutopilotIntakeHandlers } from './aero-autopilot-intake'
import { aeroDecisionServices } from './aero-decisions'
import { assertAeroTrustedSender } from './aero-trusted-sender'

const TICK_MS = 60_000
const IDLE_MAX_MS = 10 * 60_000
const StatusInput = lazyZodSchema(() =>
  z.strictObject({ path: z.string().max(4096).refine(isAbsolute) })
)
const ChangeInput = lazyZodSchema(() =>
  StatusInput.extend({ change: AeroDispatchLimits.extend({ enabled: z.boolean() }) })
)

const Digest = lazyZodSchema(() => z.string().regex(/^[a-f0-9]{64}$/))
const ArmInput = lazyZodSchema(() => z.strictObject({ digest: Digest }))
const PolicyInput = lazyZodSchema(() => StatusInput.extend({ digest: Digest }))
const CardsInput = lazyZodSchema(() =>
  StatusInput.extend({
    cards: z
      .array(
        z.strictObject({
          card: z.string().min(1).max(200),
          fingerprint: Digest,
          attachments: Digest.or(z.literal('')).optional()
        })
      )
      .min(1)
      .max(1000)
  })
)

const OrderInput = lazyZodSchema(() =>
  z.strictObject({
    paths: z.array(z.string().max(4096).refine(isAbsolute)).max(AERO_PROJECT_ORDER_MAX)
  })
)

/** The automatic dispatcher and what the owner decides about it, all from the main window. */
export function registerAeroAutopilotDispatchHandlers(store: Store): void {
  const dataDirectory = app.getPath('userData')
  const authorize = (requested: string) => resolveAuthorizedPath(requested, store)
  const source = async (requested: string) =>
    authorize(await resolveAeroKanbanRoot(await authorize(requested)))
  const projects = async () => {
    const found = new Map<string, string>()
    for (const repo of store.getRepos()) {
      if (getRepoExecutionHostId(repo) === 'local') {
        // A project folder that is gone or offline is simply not served.
        const root = await source(repo.path).catch(() => null)
        if (root && !found.has(root)) {
          found.set(root, repo.displayName || basename(root))
        }
      }
    }
    return found
  }
  const roots = async () => [...(await projects()).keys()]
  const orderedProjects = async (): Promise<AeroOrderedProject[]> => {
    const found = await projects()
    const { grants, priority } = await readAeroAutonomyControl(dataDirectory)
    return orderAeroProjects([...found.keys()], priority, aeroAutonomyRepoKey)
      .filter((path) => (grants[aeroAutonomyRepoKey(path)] ?? 'off') !== 'off')
      .map((path) => ({ path, name: found.get(path) ?? basename(path) }))
  }
  const closing = () => quitTeardownStartGate.hasStarted() || isNativeUpdateInstallUnderWay()
  configureAeroCardHold(roots)
  const dispatcher = createAeroAutopilotDispatcher({
    dataDirectory,
    now: Date.now,
    closing,
    wanted: async () => {
      const control = await currentAeroAutonomyControl()
      return !control.stop.engaged && Object.keys(control.dispatch ?? {}).length > 0
    },
    roots,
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
    readPullRequest: readAeroEvaluationPullRequest,
    markReady: markAeroPullRequestReady
  })
  registerAeroCardActionHandlers(source)
  registerAeroAutopilotIntakeHandlers({
    source,
    roots,
    closing,
    dispatchStatus: dispatcher.status,
    decisions: () => aeroDecisionServices(authorize)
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
    assertAeroTrustedSender(event)
    const status = await dispatcher.status(await source(StatusInput.parse(given).path))
    if (status.reason.code === 'ready') {
      wake()
    }
    return status
  })
  ipcMain.handle('aeroAutonomy:setDispatch', async (event, given: unknown) => {
    assertAeroTrustedSender(event)
    const input = ChangeInput.parse(given)
    const root = await source(input.path)
    const { enabled, ...limits } = input.change
    await setAeroDispatchLimits(dataDirectory, root, enabled ? limits : null)
    return dispatcher.status(root)
  })
  ipcMain.handle('aeroAutonomy:projectOrder', (event) => {
    assertAeroTrustedSender(event)
    return orderedProjects()
  })
  ipcMain.handle('aeroAutonomy:setProjectOrder', async (event, given: unknown) => {
    assertAeroTrustedSender(event)
    const known = await projects()
    const { paths } = OrderInput.parse(given)
    if (paths.some((path) => !known.has(path))) {
      throw new Error('A project is gone; read the list again before changing its order')
    }
    await setAeroProjectOrder(dataDirectory, paths)
    return orderedProjects()
  })
  ipcMain.handle('aeroAutonomy:arming', (event) => {
    assertAeroTrustedSender(event)
    return readAeroArming(dataDirectory)
  })
  ipcMain.handle('aeroAutonomy:arm', async (event, given: unknown) => {
    assertAeroTrustedSender(event)
    await armAeroAutonomy(dataDirectory, ArmInput.parse(given).digest)
    return readAeroArming(dataDirectory)
  })
  ipcMain.handle('aeroAutonomy:acceptPolicy', async (event, given: unknown) => {
    assertAeroTrustedSender(event)
    const input = PolicyInput.parse(given)
    const root = await source(input.path)
    await acceptAeroPolicy(root, input.digest)
    wake()
    return dispatcher.status(root)
  })
  ipcMain.handle('aeroAutonomy:confirmCards', async (event, given: unknown) => {
    assertAeroTrustedSender(event)
    const input = CardsInput.parse(given)
    const root = await source(input.path)
    confirmAeroHeldCards(root, input.cards)
    wake()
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
