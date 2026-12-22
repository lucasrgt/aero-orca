import type { AeroWindowSettings } from '../../../../../shared/aero/state-transfer/aero-state-file'
import {
  readAeroChatCleanupSettings,
  writeAeroChatCleanupSettings
} from '../chat-cleanup/aero-chat-cleanup-settings-store'
import {
  readAeroNewChatDialogShown,
  setAeroNewChatDialogShown
} from '../new-chat/aero-new-chat-dialog-setting'
import {
  readAeroQuotaAlertSettings,
  writeAeroQuotaAlertSettings
} from '../quota-alerts/aero-quota-alerts-store'
import { aeroSessionStripEnabled } from '../session-strip/aero-session-strip-setting'

/** The fork's settings this window keeps in its own storage, which main cannot read. */
export function readAeroWindowSettings(): AeroWindowSettings {
  return {
    chatCleanup: readAeroChatCleanupSettings(),
    quotaAlerts: readAeroQuotaAlertSettings(),
    sessionStrip: aeroSessionStripEnabled.read(),
    newChatDialog: readAeroNewChatDialogShown()
  }
}

export function writeAeroWindowSettings(next: AeroWindowSettings): void {
  writeAeroChatCleanupSettings(next.chatCleanup)
  writeAeroQuotaAlertSettings(next.quotaAlerts)
  aeroSessionStripEnabled.write(next.sessionStrip)
  setAeroNewChatDialogShown(next.newChatDialog)
}
