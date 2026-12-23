import { BrowserWindow, ipcMain } from 'electron'
import {
  normalizeAeroQuotaAlertSettings,
  type AeroQuotaAlertNotice,
  type AeroQuotaAlertSettings
} from '../../shared/aero/aero-quota-alerts'
import { showAeroDesktopNotice } from '../aero/aero-desktop-notice'
import type { Store } from '../persistence/loading-store/store'
import { assertAeroTrustedSender } from './aero-trusted-sender'
import { isFullTrustUIRenderer } from './ui'

const MAX_TEXT = 400

let thresholds: AeroQuotaAlertSettings | null = null

/** The owner's thresholds; null until the main window has told them. */
export const aeroQuotaThresholds = (): AeroQuotaAlertSettings | null => thresholds

function text(value: unknown): string {
  return typeof value === 'string' ? value.slice(0, MAX_TEXT) : ''
}

/** The app window denies the web Notification permission, so the quota alert's banner comes from
 *  main, which also knows whether any Aero window has the user's attention. */
export function registerAeroQuotaAlertHandlers(store: Store): void {
  ipcMain.removeHandler('aeroQuotaAlerts:notify')
  ipcMain.removeHandler('aeroQuotaAlerts:setThresholds')
  ipcMain.handle('aeroQuotaAlerts:setThresholds', (event, given: unknown) => {
    assertAeroTrustedSender(event)
    thresholds = normalizeAeroQuotaAlertSettings(given)
  })
  ipcMain.handle('aeroQuotaAlerts:notify', (event, notice: Partial<AeroQuotaAlertNotice>) => {
    if (!isFullTrustUIRenderer(event.sender)) {
      throw new Error('Unauthorized Aero quota alert sender')
    }
    const title = text(notice?.title)
    const owner = BrowserWindow.fromWebContents(event.sender)
    // The sender's toast already reached a user looking at it.
    if (!title || owner?.isFocused() === true) {
      return false
    }
    return showAeroDesktopNotice(store, { title, body: text(notice?.body) }, owner)
  })
}
