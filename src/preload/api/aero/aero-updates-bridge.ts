import { ipcRenderer } from 'electron'
import type { AeroUpdatesApi } from '../../../shared/aero/updates/aero-update-status'

export const aeroUpdatesApi = {
  get: () => ipcRenderer.invoke('aeroUpdates:get'),
  check: () => ipcRenderer.invoke('aeroUpdates:check'),
  build: () => ipcRenderer.invoke('aeroUpdates:build'),
  apply: () => ipcRenderer.invoke('aeroUpdates:apply')
} satisfies AeroUpdatesApi
