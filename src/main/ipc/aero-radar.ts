import { ipcMain, type IpcMainInvokeEvent } from 'electron'
import { z } from 'zod'
import { AERO_RADAR_DECISIONS, AERO_RADAR_MAX_NOTE } from '../../shared/aero/radar/aero-radar-tree'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import { aeroRadar, onAeroRadarChange } from '../aero/radar/aero-radar-service'
import { readAeroRadarReport } from '../aero/radar/aero-radar-store'
import { aeroAutonomyRuntime } from '../aero/autonomy/aero-autonomy-runtime'
import { sendToAllFullWindows } from '../window/app-window-routing'
import { isFullTrustUIRendererMainFrame } from './ui'

const Decision = lazyZodSchema(() =>
  z.strictObject({
    id: z.string().min(1).max(200),
    decision: z.enum(AERO_RADAR_DECISIONS),
    note: z.string().max(AERO_RADAR_MAX_NOTE)
  })
)

const HANDLERS: Record<string, (given: unknown) => Promise<unknown>> = {
  get: () => aeroRadar().state(),
  save: (given) => aeroRadar().save(given),
  setActive: (given) => aeroRadar().setActive(z.boolean().parse(given)),
  resume: () => aeroRadar().resume(),
  runNow: () => aeroRadar().start(true),
  stop: async () => aeroRadar().stop(),
  decide: (given) => {
    const { id, decision, note } = Decision.parse(given)
    return aeroRadar().decide(id, decision, note)
  },
  report: (given) =>
    readAeroRadarReport(aeroAutonomyRuntime().dataDirectory, z.string().parse(given))
}

/** The owner's private profile and findings, and a switch that spends: the app's own windows only. */
export function registerAeroRadarHandlers(): void {
  onAeroRadarChange(() => sendToAllFullWindows('aeroRadar:changed'))
  for (const [name, handler] of Object.entries(HANDLERS)) {
    ipcMain.removeHandler(`aeroRadar:${name}`)
    ipcMain.handle(`aeroRadar:${name}`, (event: IpcMainInvokeEvent, given: unknown) => {
      if (!isFullTrustUIRendererMainFrame(event)) {
        throw new Error('Unauthorized Aero radar sender')
      }
      return handler(given)
    })
  }
}
