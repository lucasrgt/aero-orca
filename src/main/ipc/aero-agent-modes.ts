import { ipcMain } from 'electron'
import { readAeroAgentModes, writeAeroAgentModes } from '../aero/aero-agent-modes-store'
import { isFullTrustUIRenderer } from './ui'

/** The modes change what every new chat is told, so only a full-trust app window may set them. */
export function registerAeroAgentModesHandlers(): void {
  ipcMain.removeHandler('aeroAgentModes:get')
  ipcMain.removeHandler('aeroAgentModes:set')
  ipcMain.handle('aeroAgentModes:get', () => readAeroAgentModes())
  ipcMain.handle('aeroAgentModes:set', (event, modes: unknown) => {
    if (!isFullTrustUIRenderer(event.sender)) {
      throw new Error('Unauthorized Aero agent modes sender')
    }
    return writeAeroAgentModes(modes)
  })
}
