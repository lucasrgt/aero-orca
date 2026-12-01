import { ipcRenderer } from 'electron'
import type { AeroAutonomyPanelApi } from '../../../shared/aero/aero-autonomy-panel'

export const aeroAutonomyApi = {
  get: (args) => ipcRenderer.invoke('aeroAutonomy:get', args),
  change: (args) => ipcRenderer.invoke('aeroAutonomy:change', args)
} satisfies AeroAutonomyPanelApi
