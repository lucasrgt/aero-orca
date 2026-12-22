import { app, ipcMain, type IpcMainInvokeEvent } from 'electron'
import {
  readAeroSpendSnapshot,
  resetAeroSpend,
  setAeroSpendCaps
} from '../aero/autonomy/aero-spend-ledger'
import { AeroSpendCaps } from '../../shared/aero/aero-spend'
import { isFullTrustUIRenderer } from './ui'

function trusted(event: IpcMainInvokeEvent): void {
  if (!isFullTrustUIRenderer(event.sender)) {
    throw new Error('Unauthorized Aero spend budget sender')
  }
}

/** The dollar budgets of unattended work, kept beside the other autonomy controls. */
export function registerAeroSpendHandlers(): void {
  const dataDirectory = () => app.getPath('userData')
  for (const channel of ['get', 'setCaps', 'reset']) {
    ipcMain.removeHandler(`aeroSpend:${channel}`)
  }
  ipcMain.handle('aeroSpend:get', (event) => {
    trusted(event)
    return readAeroSpendSnapshot(dataDirectory())
  })
  ipcMain.handle('aeroSpend:setCaps', async (event, caps: unknown) => {
    trusted(event)
    await setAeroSpendCaps(dataDirectory(), AeroSpendCaps.parse(caps))
    return readAeroSpendSnapshot(dataDirectory())
  })
  ipcMain.handle('aeroSpend:reset', async (event) => {
    trusted(event)
    await resetAeroSpend(dataDirectory())
    return readAeroSpendSnapshot(dataDirectory())
  })
}
