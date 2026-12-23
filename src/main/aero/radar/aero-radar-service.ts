import { app } from 'electron'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { AERO_RADAR_PILOT_USD } from '../../../shared/aero/radar/aero-radar-pilot'
import { quitTeardownStartGate } from '../../startup/quit/quit-teardown-start-gate'
import {
  aeroAutonomyRuntime,
  currentAeroAutonomyControl,
  onAeroAutonomyEmergencyStop
} from '../autonomy/aero-autonomy-runtime'
import {
  bindAeroUnattendedClaude,
  readAeroUnattendedUsage,
  requestAeroUnattendedUsage
} from '../autonomy/aero-unattended-claude'
import { assertAeroSpendAllowed, withAeroSpend } from '../autonomy/aero-spend-ledger'
import { createAeroWakeTimer } from '../aero-wake-timer'
import { aeroAutopilotGitEnvironment } from '../autopilot/aero-autopilot-git'
import { AeroRadar } from './aero-radar'
import { runAeroRadarClaude } from './aero-radar-model'

/** The most one round may cost, also without a dollar budget. */
const ROUND_USD = 5
const SPEND = { surface: 'radar', key: '' } as const

let radar: AeroRadar | undefined
let announce = () => {}

export function onAeroRadarChange(listener: () => void): void {
  announce = listener
}

/** The one Radar of this app, made when a window first asks for it. */
export function aeroRadar(): AeroRadar {
  if (!radar) {
    const { dataDirectory } = aeroAutonomyRuntime()
    const created = new AeroRadar({
      dataDirectory,
      pilots: join(homedir(), 'radar-pilots'),
      aeroFortress: join(app.getPath('appData'), 'AeroFortress', 'constellation'),
      now: () => new Date(),
      control: currentAeroAutonomyControl,
      usage: readAeroUnattendedUsage,
      bind: () => bindAeroUnattendedClaude(aeroAutopilotGitEnvironment()),
      refreshUsage: () => requestAeroUnattendedUsage(60_000),
      assertSpend: () => assertAeroSpendAllowed(dataDirectory, SPEND),
      model: (input) =>
        withAeroSpend(
          dataDirectory,
          { ...SPEND, maxUsd: input.task === 'pilot' ? AERO_RADAR_PILOT_USD : ROUND_USD },
          (spend) => runAeroRadarClaude(input, spend)
        ),
      every: (ms, task) => {
        const timer = createAeroWakeTimer('Radar', async () => {
          await task()
          return ms
        })
        timer.wake(ms)
        return timer.dispose
      },
      quitting: () => quitTeardownStartGate.hasStarted(),
      changed: () => announce()
    })
    onAeroAutonomyEmergencyStop(() => created.stop('blocked:stopped'))
    radar = created
  }
  return radar
}
