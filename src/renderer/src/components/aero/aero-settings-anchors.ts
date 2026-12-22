import { aeroNewChatAnchorEntry } from './new-chat/aero-new-chat-search'
import { aeroChatCleanupAnchorEntry } from './chat-cleanup/aero-chat-cleanup-search'
import { aeroQuotaAlertsAnchorEntry } from './quota-alerts/aero-quota-alerts-search'
import { aeroAgentModesAnchorEntry } from './agent-modes/aero-agent-modes-search'
import { aeroSessionStripAnchorEntry } from './session-strip/aero-session-strip-search'
import { aeroQuickCaptureAnchorEntry } from './quick-capture/aero-quick-capture-search'
import { aeroWindowOpenerAnchorEntry } from './window-opener/aero-window-opener-search'
import { aeroLoopsAnchorEntry } from './loops/aero-loops-search'
import { aeroClaudeDesktopAnchorEntry } from './claude-desktop/aero-claude-desktop-search'
import { aeroCrashReportsAnchorEntry } from './crash-report/aero-crash-reports-search'
import { aeroStateAnchorEntry } from './state-transfer/aero-state-search'
import { aeroInboxAnchorEntry } from './inbox/aero-inbox-search'
import { aeroPhoneAnchorEntry } from './phone/aero-phone-search'

/** The fork's Settings > General groups, as search title-to-anchor pairs. */
export function aeroGeneralAnchorEntries(): (readonly [string, string])[] {
  return [
    aeroNewChatAnchorEntry(),
    aeroChatCleanupAnchorEntry(),
    aeroQuotaAlertsAnchorEntry(),
    aeroInboxAnchorEntry(),
    aeroPhoneAnchorEntry(),
    aeroAgentModesAnchorEntry(),
    aeroSessionStripAnchorEntry(),
    aeroQuickCaptureAnchorEntry(),
    aeroWindowOpenerAnchorEntry(),
    aeroLoopsAnchorEntry(),
    aeroClaudeDesktopAnchorEntry(),
    aeroCrashReportsAnchorEntry(),
    aeroStateAnchorEntry()
  ]
}
