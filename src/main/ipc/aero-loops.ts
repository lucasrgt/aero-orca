import { ipcMain, type IpcMainInvokeEvent } from 'electron'
import { AERO_LOOP_ACTIONS } from '../../shared/aero/aero-chat-loop'
import {
  actOnAeroChatLoop,
  listAeroLoops,
  onAeroLoopsChanged,
  startAeroChatLoop
} from '../aero/loops/aero-loop-service'
import { readAeroLoopRotation, setAeroLoopRotation } from '../aero/loops/aero-loop-rotation'
import { sendToAllFullWindows } from '../window/app-window-routing'
import { isFullTrustUIRenderer } from './ui'

function trusted(event: IpcMainInvokeEvent): void {
  if (!isFullTrustUIRenderer(event.sender)) {
    throw new Error('Unauthorized Aero loop sender')
  }
}

/** Main owns the loops: it judges each turn from the chat's own records, never from a window. */
export function registerAeroLoopsHandlers(): void {
  onAeroLoopsChanged((list) => sendToAllFullWindows('aeroLoops:changed', list))
  for (const channel of ['list', 'start', 'act', 'rotation', 'setRotation']) {
    ipcMain.removeHandler(`aeroLoops:${channel}`)
  }
  ipcMain.handle('aeroLoops:list', (event) => {
    trusted(event)
    return listAeroLoops()
  })
  ipcMain.handle('aeroLoops:start', (event, sessionId: unknown, command: unknown) => {
    trusted(event)
    return typeof sessionId === 'string' && typeof command === 'string'
      ? startAeroChatLoop(sessionId, command)
      : { ok: false, reason: 'invalid' }
  })
  ipcMain.handle('aeroLoops:rotation', (event) => {
    trusted(event)
    return readAeroLoopRotation()
  })
  ipcMain.handle('aeroLoops:setRotation', (event, enabled: unknown) => {
    trusted(event)
    return setAeroLoopRotation(enabled === true)
  })
  ipcMain.handle('aeroLoops:act', (event, id: unknown, action: unknown) => {
    trusted(event)
    const known = AERO_LOOP_ACTIONS.find((entry) => entry === action)
    return typeof id === 'string' && known ? actOnAeroChatLoop(id, known) : false
  })
}
