import { ipcRenderer } from 'electron'
import type { AeroStateApi } from '../../../shared/aero/state-transfer/aero-state-file'

export const aeroStateApi = {
  exportState: (window) => ipcRenderer.invoke('aeroState:export', window),
  chooseImport: (window) => ipcRenderer.invoke('aeroState:chooseImport', window),
  applyImport: (id, window) => ipcRenderer.invoke('aeroState:applyImport', id, window)
} satisfies AeroStateApi
