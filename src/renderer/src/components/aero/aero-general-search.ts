import type { SettingsSearchEntry } from '../settings/search/settings-search'
import { getAeroNewChatSearchEntries } from './new-chat/aero-new-chat-search'
import { getAeroChatCleanupSearchEntries } from './chat-cleanup/aero-chat-cleanup-search'
import { getAeroQuotaAlertsSearchEntries } from './quota-alerts/aero-quota-alerts-search'
import { getAeroAgentModesSearchEntries } from './agent-modes/aero-agent-modes-search'
import { getAeroSessionStripSearchEntries } from './session-strip/aero-session-strip-search'
import { getAeroQuickCaptureSearchEntries } from './quick-capture/aero-quick-capture-search'
import { getAeroWindowOpenerSearchEntries } from './window-opener/aero-window-opener-search'
import { getAeroLoopsSearchEntries } from './loops/aero-loops-search'
import { getAeroClaudeDesktopSearchEntries } from './claude-desktop/aero-claude-desktop-search'
import { getAeroCrashReportsSearchEntries } from './crash-report/aero-crash-reports-search'
import { getAeroStateSearchEntries } from './state-transfer/aero-state-search'
import { getAeroInboxSearchEntries } from './inbox/aero-inbox-search'
import { getAeroPhoneSearchEntries } from './phone/aero-phone-search'

/** Every fork group's Settings > General search entries, so upstream's list gains one line. */
export function getAeroGeneralSearchEntries(): SettingsSearchEntry[] {
  return [
    ...getAeroNewChatSearchEntries(),
    ...getAeroChatCleanupSearchEntries(),
    ...getAeroQuotaAlertsSearchEntries(),
    ...getAeroInboxSearchEntries(),
    ...getAeroPhoneSearchEntries(),
    ...getAeroAgentModesSearchEntries(),
    ...getAeroSessionStripSearchEntries(),
    ...getAeroQuickCaptureSearchEntries(),
    ...getAeroWindowOpenerSearchEntries(),
    ...getAeroLoopsSearchEntries(),
    ...getAeroClaudeDesktopSearchEntries(),
    ...getAeroCrashReportsSearchEntries(),
    ...getAeroStateSearchEntries()
  ]
}
