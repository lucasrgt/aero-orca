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
import { createAeroWakeTimer } from '../aero-wake-timer'
import { aeroAutopilotGitEnvironment } from '../autopilot/aero-autopilot-git'
import { AeroRadar } from './aero-radar'
import { runAeroRadarClaude } from './aero-radar-model'

let radar: AeroRadar | undefined
let announce = () => {}

export function onAeroRadarChange(listener: () => void): void {
  announce = listener
}

/** The one Radar of this app, made when a window first asks for it. */
export function aeroRadar(): AeroRadar {
  if (!radar) {
    const created = new AeroRadar({
      dataDirectory: aeroAutonomyRuntime().dataDirectory,
      now: () => new Date(),
      control: currentAeroAutonomyControl,
      usage: readAeroUnattendedUsage,
      bind: () => bindAeroUnattendedClaude(aeroAutopilotGitEnvironment()),
      refreshUsage: () => requestAeroUnattendedUsage(60_000),
      model: runAeroRadarClaude,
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
