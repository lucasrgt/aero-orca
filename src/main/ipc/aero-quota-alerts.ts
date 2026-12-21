import { BrowserWindow, ipcMain, Notification } from 'electron'
import { showDesktopNotification } from '../notifications/desktop-notification'
import { retainNotificationUntilRelease } from './notifications/native-notification-lifecycle'
import type { AeroQuotaAlertNotice } from '../../shared/aero/aero-quota-alerts'
import { isFullTrustUIRenderer } from './ui'

const MAX_TEXT = 400

function text(value: unknown): string {
  return typeof value === 'string' ? value.slice(0, MAX_TEXT) : ''
}

/** The app window denies the web Notification permission, so the quota alert's banner comes from main. */
export function registerAeroQuotaAlertHandlers(): void {
  ipcMain.removeHandler('aeroQuotaAlerts:notify')
  ipcMain.handle('aeroQuotaAlerts:notify', (event, notice: Partial<AeroQuotaAlertNotice>) => {
    if (!isFullTrustUIRenderer(event.sender)) {
      throw new Error('Unauthorized Aero quota alert sender')
    }
    const title = text(notice?.title)
    if (!title || !Notification.isSupported()) {
      return false
    }
    const notification = new Notification({ title, body: text(notice?.body) })
    const owner = BrowserWindow.fromWebContents(event.sender)
    const click = (): void => {
      release()
      // The user clicked the banner, so bringing the window back is theirs to ask.
      if (owner && !owner.isDestroyed()) {
        owner.show()
        owner.focus()
      }
    }
    const release = retainNotificationUntilRelease(notification, () => {
      notification.removeListener('click', click)
    })
    notification.once('click', click)
    showDesktopNotification(notification)
    return true
  })
}
