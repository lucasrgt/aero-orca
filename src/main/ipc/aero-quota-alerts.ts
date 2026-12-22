import { BrowserWindow, ipcMain } from 'electron'
import type { AeroQuotaAlertNotice } from '../../shared/aero/aero-quota-alerts'
import { showAeroDesktopNotice } from '../aero/aero-desktop-notice'
import type { Store } from '../persistence/loading-store/store'
import { isFullTrustUIRenderer } from './ui'

const MAX_TEXT = 400

function text(value: unknown): string {
  return typeof value === 'string' ? value.slice(0, MAX_TEXT) : ''
}

/** The app window denies the web Notification permission, so the quota alert's banner comes from
 *  main, which also knows whether any Aero window has the user's attention. */
export function registerAeroQuotaAlertHandlers(store: Store): void {
  ipcMain.removeHandler('aeroQuotaAlerts:notify')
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
