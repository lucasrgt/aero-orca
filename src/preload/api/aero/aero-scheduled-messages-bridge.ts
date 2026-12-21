import { ipcRenderer } from 'electron'
import type {
  AeroScheduledMessage,
  AeroScheduledMessagesApi
} from '../../../shared/aero/aero-later-command'
import { subscribeToIpc } from '../subscribe-to-ipc'

export const aeroScheduledMessagesApi = {
  list: () => ipcRenderer.invoke('aeroScheduledMessages:list'),
  add: (message) => ipcRenderer.invoke('aeroScheduledMessages:add', message),
  remove: (id) => ipcRenderer.invoke('aeroScheduledMessages:remove', id),
  sendNow: (id) => ipcRenderer.invoke('aeroScheduledMessages:sendNow', id),
  claim: (id) => ipcRenderer.invoke('aeroScheduledMessages:claim', id),
  finish: (id, outcome) => ipcRenderer.invoke('aeroScheduledMessages:finish', id, outcome),
  onChanged: (callback) =>
    subscribeToIpc(
      'aeroScheduledMessages:changed',
      (_event: Electron.IpcRendererEvent, list: AeroScheduledMessage[]) => callback(list)
    )
} satisfies AeroScheduledMessagesApi
