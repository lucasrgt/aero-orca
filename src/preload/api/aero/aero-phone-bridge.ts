import { ipcRenderer } from 'electron'
import type { AeroPhoneApi } from '../../../shared/aero/aero-phone'

export const aeroPhoneApi = {
  get: () => ipcRenderer.invoke('aeroPhone:get'),
  choose: (telegramBotId) => ipcRenderer.invoke('aeroPhone:choose', telegramBotId)
} satisfies AeroPhoneApi
