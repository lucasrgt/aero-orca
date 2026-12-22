import { ipcRenderer } from 'electron'
import type { AeroChatLoop, AeroLoopsApi } from '../../../shared/aero/aero-chat-loop'
import { subscribeToIpc } from '../subscribe-to-ipc'

export const aeroLoopsApi = {
  list: () => ipcRenderer.invoke('aeroLoops:list'),
  start: (sessionId, command) => ipcRenderer.invoke('aeroLoops:start', sessionId, command),
  act: (id, action) => ipcRenderer.invoke('aeroLoops:act', id, action),
  onChanged: (callback) =>
    subscribeToIpc('aeroLoops:changed', (_event: Electron.IpcRendererEvent, list: AeroChatLoop[]) =>
      callback(list)
    )
} satisfies AeroLoopsApi
