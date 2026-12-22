import { ipcMain, type IpcMainInvokeEvent } from 'electron'
import {
  readAeroQuickCaptureState,
  setAeroQuickCaptureEnabled,
  syncAeroQuickCapture,
  takeAeroQuickCapturePending
} from '../aero/aero-quick-capture'
import { isFullTrustUIRenderer } from './ui'

function trusted(event: IpcMainInvokeEvent): void {
  if (!isFullTrustUIRenderer(event.sender)) {
    throw new Error('Unauthorized Aero quick capture sender')
  }
}

export function registerAeroQuickCaptureHandlers(): void {
  syncAeroQuickCapture()
  ipcMain.removeHandler('aeroQuickCapture:get')
  ipcMain.handle('aeroQuickCapture:get', () => readAeroQuickCaptureState())
  ipcMain.removeHandler('aeroQuickCapture:takePending')
  ipcMain.handle('aeroQuickCapture:takePending', (event) => {
    trusted(event)
    return takeAeroQuickCapturePending()
  })
  ipcMain.removeHandler('aeroQuickCapture:setEnabled')
  ipcMain.handle('aeroQuickCapture:setEnabled', (event, next: unknown) => {
    trusted(event)
    return setAeroQuickCaptureEnabled(next === true)
  })
}
