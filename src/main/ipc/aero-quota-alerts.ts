import { BrowserWindow, ipcMain, Notification } from 'electron'
import { showDesktopNotification } from '../notifications/desktop-notification'
import { retainNotificationUntilRelease } from './notifications/native-notification-lifecycle'
import { getEffectiveNotificationSoundId } from '../../shared/notifications/notification-settings-types'
import type { AeroQuotaAlertNotice } from '../../shared/aero/aero-quota-alerts'
import { safelyRevealWindow } from '../window/activation/focus-existing-window'
import { isBackgroundLaunch } from '../window/activation/foreground-activation-policy'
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
    const settings = store.getSettings().notifications
    // The sender's toast already reached a user looking at it; a test instance never notifies.
    if (
      !title ||
      !settings.enabled ||
      owner?.isFocused() === true ||
      isBackgroundLaunch() ||
      !Notification.isSupported()
    ) {
      return false
    }
    const notification = new Notification({
      title,
      body: text(notice?.body),
      silent: getEffectiveNotificationSoundId(settings) !== 'system'
    })
    const click = (): void => {
      release()
      if (owner) {
        safelyRevealWindow(owner)
      }
    }
    const release = retainNotificationUntilRelease(notification, () => {
      notification.removeListener('click', click)
      notification.removeListener('failed', release)
    })
    notification.once('click', click)
    notification.once('failed', release)
    showDesktopNotification(notification)
    return true
  })
}
