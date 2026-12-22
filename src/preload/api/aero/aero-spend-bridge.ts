import { ipcRenderer } from 'electron'
import type { AeroSpendApi } from '../../../shared/aero/aero-spend'

export const aeroSpendApi = {
  get: () => ipcRenderer.invoke('aeroSpend:get'),
  setCaps: (caps) => ipcRenderer.invoke('aeroSpend:setCaps', caps),
  reset: () => ipcRenderer.invoke('aeroSpend:reset')
} satisfies AeroSpendApi
