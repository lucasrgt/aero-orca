import { aeroChatCleanupAnchorEntry } from './chat-cleanup/aero-chat-cleanup-search'
import { aeroQuotaAlertsAnchorEntry } from './quota-alerts/aero-quota-alerts-search'
import { aeroAgentModesAnchorEntry } from './agent-modes/aero-agent-modes-search'
import { aeroSessionStripAnchorEntry } from './session-strip/aero-session-strip-search'
import { aeroQuickCaptureAnchorEntry } from './quick-capture/aero-quick-capture-search'
import { aeroLoopsAnchorEntry } from './loops/aero-loops-search'

/** The fork's Settings > General groups, as search title-to-anchor pairs. */
export function aeroGeneralAnchorEntries(): (readonly [string, string])[] {
  return [
    aeroChatCleanupAnchorEntry(),
    aeroQuotaAlertsAnchorEntry(),
    aeroAgentModesAnchorEntry(),
    aeroSessionStripAnchorEntry(),
    aeroQuickCaptureAnchorEntry(),
    aeroLoopsAnchorEntry()
  ]
}
