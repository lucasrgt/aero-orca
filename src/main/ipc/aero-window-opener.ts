import { app, ipcMain, powerMonitor } from 'electron'
import { z } from 'zod'
import { AeroOpenerSchedule } from '../../shared/aero/aero-window-opener'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import { createAeroWakeTimer } from '../aero/aero-wake-timer'
import { onAeroAutonomyControlChange } from '../aero/autonomy/aero-autonomy-control-signal'
import {
  aeroAutonomyRuntime,
  currentAeroAutonomyControl
} from '../aero/autonomy/aero-autonomy-runtime'
import { recordAeroSpend } from '../aero/autonomy/aero-spend-ledger'
import { isAeroAutonomyArmed } from '../aero/autonomy/aero-autonomy-store'
import {
  bindAeroClaudeAccount,
  currentAeroClaudeBinding,
  type AeroClaudeBinding
} from '../aero/autonomy/aero-claude-binding'
import { aeroAutopilotGitEnvironment } from '../aero/autopilot/aero-autopilot-git'
import { createAeroWindowOpener } from '../aero/window-opener/aero-window-opener'
import { sendAeroOpenerRequest } from '../aero/window-opener/aero-window-opener-request'
import { quitTeardownStartGate } from '../startup/quit/quit-teardown-start-gate'
import { isNativeUpdateInstallUnderWay } from '../updater/updater-service-slot'
import { assertAeroTrustedSender } from './aero-trusted-sender'

const Change = lazyZodSchema(() =>
  z.strictObject({ enabled: z.boolean(), schedule: AeroOpenerSchedule })
)
const accountOf = ({ key, login }: AeroClaudeBinding) => ({ key, email: login.email })

/** The 5-hour window opener: `aeroAutonomy:opener`, `aeroAutonomy:setOpener` and its timer. */
export function registerAeroWindowOpenerHandlers(): void {
  const usage = () => aeroAutonomyRuntime().rateLimits
  const opener = createAeroWindowOpener({
    dataDirectory: app.getPath('userData'),
    now: Date.now,
    closing: () => quitTeardownStartGate.hasStarted() || isNativeUpdateInstallUnderWay(),
    armed: () => isAeroAutonomyArmed(app.getPath('userData')),
    stopped: async () => (await currentAeroAutonomyControl()).stop.engaged,
    currentAccount: async () => accountOf((await currentAeroClaudeBinding(usage())).binding),
    bind: async () => {
      const { binding, env, limits, assertCurrent } = await bindAeroClaudeAccount(
        usage(),
        aeroAutopilotGitEnvironment()
      )
      return {
        account: accountOf(binding),
        env,
        limits,
        assertCurrent: async () => assertCurrent((await usage().getState()).claude)
      }
    },
    send: async (env) => {
      await sendAeroOpenerRequest(env, (usd) =>
        recordAeroSpend(app.getPath('userData'), { surface: 'opener', key: '', usd }).catch(
          (error: unknown) =>
            console.error('[aero] Recording the window opener spend failed', error)
        )
      )
      usage().requestUsageReading('claude', { notWithinMs: 0 })
    }
  })
  ipcMain.handle('aeroAutonomy:opener', (event) => {
    assertAeroTrustedSender(event)
    return opener.status()
  })
  const timer = createAeroWakeTimer('The window opener', opener.tick)
  const wake = () => timer.wake()
  ipcMain.handle('aeroAutonomy:setOpener', async (event, given: unknown) => {
    assertAeroTrustedSender(event)
    const status = await opener.configure(Change.parse(given))
    wake()
    return status
  })
  const stopListening = onAeroAutonomyControlChange(wake)
  powerMonitor.on('resume', wake)
  app.once('will-quit', () => {
    stopListening()
    timer.dispose()
  })
  timer.wake(60_000)
}
