import { Notification, type BrowserWindow } from 'electron'
import { getEffectiveNotificationSoundId } from '../../shared/notifications/notification-settings-types'
import { retainNotificationUntilRelease } from '../ipc/notifications/native-notification-lifecycle'
import { showDesktopNotification } from '../notifications/desktop-notification'
import type { Store } from '../persistence/loading-store/store'
import { safelyRevealWindow } from '../window/activation/focus-existing-window'
import { isBackgroundLaunch } from '../window/activation/foreground-activation-policy'

/** One OS notice under the app's own notification settings; a click reveals `owner`. A test instance never notifies. */
export function showAeroDesktopNotice(
  store: Store,
  notice: { title: string; body: string },
  owner: BrowserWindow | null
): boolean {
  const settings = store.getSettings().notifications
  if (!settings.enabled || isBackgroundLaunch() || !Notification.isSupported()) {
    return false
  }
  const notification = new Notification({
    ...notice,
    silent: getEffectiveNotificationSoundId(settings) !== 'system'
  })
  const click = (): void => {
    release()
    if (owner && !owner.isDestroyed()) {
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
}
