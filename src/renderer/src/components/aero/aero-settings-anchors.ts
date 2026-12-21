import { aeroChatCleanupAnchorEntry } from './chat-cleanup/aero-chat-cleanup-search'
import { aeroQuotaAlertsAnchorEntry } from './quota-alerts/aero-quota-alerts-search'

/** The fork's Settings > General groups, as search title-to-anchor pairs. */
export function aeroGeneralAnchorEntries(): (readonly [string, string])[] {
  return [aeroChatCleanupAnchorEntry(), aeroQuotaAlertsAnchorEntry()]
}
