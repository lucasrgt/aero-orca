import { ipcRenderer } from 'electron'
import type { AeroAgentModesApi } from '../../../shared/aero/aero-agent-modes'

export const aeroAgentModesApi = {
  get: () => ipcRenderer.invoke('aeroAgentModes:get'),
  set: (modes) => ipcRenderer.invoke('aeroAgentModes:set', modes)
} satisfies AeroAgentModesApi
