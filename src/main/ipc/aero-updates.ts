import { ipcMain, type IpcMainInvokeEvent } from 'electron'
import { aeroUpdater } from '../aero/updates/aero-updater'
import { isFullTrustUIRenderer } from './ui'

/** Building and restarting change the machine, so only a full-trust app window may ask. */
function trusted(event: IpcMainInvokeEvent): void {
  if (!isFullTrustUIRenderer(event.sender)) {
    throw new Error('Unauthorized Aero update sender')
  }
}

export function registerAeroUpdateHandlers(): void {
  ipcMain.removeHandler('aeroUpdates:get')
  ipcMain.removeHandler('aeroUpdates:check')
  ipcMain.removeHandler('aeroUpdates:build')
  ipcMain.removeHandler('aeroUpdates:apply')
  ipcMain.handle('aeroUpdates:get', () => aeroUpdater.status())
  ipcMain.handle('aeroUpdates:check', (event) => {
    trusted(event)
    return aeroUpdater.check()
  })
  ipcMain.handle('aeroUpdates:build', (event) => {
    trusted(event)
    return aeroUpdater.build()
  })
  ipcMain.handle('aeroUpdates:apply', (event) => {
    trusted(event)
    return aeroUpdater.apply()
  })
}
