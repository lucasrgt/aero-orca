import { ipcRenderer } from 'electron'
import type { AeroRadarApi } from '../../../shared/aero/radar/aero-radar-panel'
import { subscribeToIpc } from '../subscribe-to-ipc'

export const aeroRadarApi = {
  get: () => ipcRenderer.invoke('aeroRadar:get'),
  save: (settings) => ipcRenderer.invoke('aeroRadar:save', settings),
  setActive: (active) => ipcRenderer.invoke('aeroRadar:setActive', active),
  resume: () => ipcRenderer.invoke('aeroRadar:resume'),
  runNow: () => ipcRenderer.invoke('aeroRadar:runNow'),
  stop: () => ipcRenderer.invoke('aeroRadar:stop'),
  decide: (args) => ipcRenderer.invoke('aeroRadar:decide', args),
  buildPilot: (id) => ipcRenderer.invoke('aeroRadar:buildPilot', id),
  decidePilot: (args) => ipcRenderer.invoke('aeroRadar:decidePilot', args),
  openPilot: (id) => ipcRenderer.invoke('aeroRadar:openPilot', id),
  previewImport: () => ipcRenderer.invoke('aeroRadar:previewImport'),
  applyImport: (plan) => ipcRenderer.invoke('aeroRadar:applyImport', plan),
  report: (day) => ipcRenderer.invoke('aeroRadar:report', day),
  onChanged: (listener) => subscribeToIpc('aeroRadar:changed', () => listener())
} satisfies AeroRadarApi
