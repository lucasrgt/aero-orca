import { ipcRenderer } from 'electron'
import type { AeroInboxApi } from '../../../shared/aero/aero-inbox'
import { subscribeToIpc } from '../subscribe-to-ipc'

export const aeroInboxApi = {
  list: (input) => ipcRenderer.invoke('aeroInbox:list', input),
  ack: (input) => ipcRenderer.invoke('aeroInbox:ack', input),
  systemNotices: () => ipcRenderer.invoke('aeroInbox:systemNotices'),
  setSystemNotices: (enabled) => ipcRenderer.invoke('aeroInbox:setSystemNotices', enabled),
  onChanged: (callback) => subscribeToIpc('aeroInbox:changed', () => callback())
} satisfies AeroInboxApi
