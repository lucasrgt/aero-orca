import { ipcRenderer } from 'electron'
import type { AeroQuickCaptureApi } from '../../../shared/aero/aero-quick-capture'
import { subscribeToIpc } from '../subscribe-to-ipc'

export const aeroQuickCaptureApi = {
  get: () => ipcRenderer.invoke('aeroQuickCapture:get'),
  setEnabled: (enabled) => ipcRenderer.invoke('aeroQuickCapture:setEnabled', enabled),
  takePending: () => ipcRenderer.invoke('aeroQuickCapture:takePending'),
  onOpen: (callback) => subscribeToIpc('aeroQuickCapture:open', () => callback())
} satisfies AeroQuickCaptureApi
