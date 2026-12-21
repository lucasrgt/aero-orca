import { ipcMain } from 'electron'
import { setAeroQuickCaptureEnabled, syncAeroQuickCapture } from '../aero/aero-quick-capture'
import { isFullTrustUIRenderer } from './ui'

export function registerAeroQuickCaptureHandlers(): void {
  syncAeroQuickCapture()
  ipcMain.removeHandler('aeroQuickCapture:get')
  ipcMain.handle('aeroQuickCapture:get', () => syncAeroQuickCapture())
  ipcMain.removeHandler('aeroQuickCapture:setEnabled')
  ipcMain.handle('aeroQuickCapture:setEnabled', (event, next: unknown) => {
    if (!isFullTrustUIRenderer(event.sender)) {
      throw new Error('Unauthorized Aero quick capture sender')
    }
    return setAeroQuickCaptureEnabled(next === true)
  })
}
