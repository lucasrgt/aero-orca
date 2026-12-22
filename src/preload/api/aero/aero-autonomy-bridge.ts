import { ipcRenderer } from 'electron'
import type { AeroAutonomyPanelApi } from '../../../shared/aero/aero-autonomy-panel'

export const aeroAutonomyApi = {
  get: (args) => ipcRenderer.invoke('aeroAutonomy:get', args),
  knowledgeReturns: (args) => ipcRenderer.invoke('aeroAutonomy:knowledgeReturns', args),
  change: (args) => ipcRenderer.invoke('aeroAutonomy:change', args),
  decisions: (args) => ipcRenderer.invoke('aeroAutonomy:decisions', args),
  decide: (args) => ipcRenderer.invoke('aeroAutonomy:decide', args),
  reopenDecision: (args) => ipcRenderer.invoke('aeroAutonomy:reopenDecision', args)
} satisfies AeroAutonomyPanelApi
