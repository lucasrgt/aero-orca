import { translate } from '@/i18n/i18n'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { translateSearchKeyword } from '../../settings/search/settings-search-keywords'
import {
  matchesSettingsSearch,
  type SettingsSearchEntry
} from '../../settings/search/settings-search'

export const AERO_QUOTA_ALERTS_ANCHOR = 'aero-quota-alerts'

export function getAeroQuotaAlertsTitle(): string {
  return translate('aero.quotaAlerts.title', 'Quota alerts')
}

export function aeroQuotaAlertsAnchorEntry(): readonly [string, string] {
  return [getAeroQuotaAlertsTitle(), AERO_QUOTA_ALERTS_ANCHOR]
}

/** Empty in a web client: the host window gives the warnings. */
export function getAeroQuotaAlertsSearchEntries(): SettingsSearchEntry[] {
  if (isWebClientLocation()) {
    return []
  }
  return [
    {
      title: getAeroQuotaAlertsTitle(),
      description: translate(
        'aero.quotaAlerts.searchDescription',
        'Warn before an agent plan’s session or weekly limit runs out.'
      ),
      keywords: [
        translate('aero.quotaAlerts.session', 'Session (5h) warning at'),
        translate('aero.quotaAlerts.weekly', 'Weekly and monthly warning at'),
        ...translateSearchKeyword('aero.quotaAlerts.keywords.limit', 'limit'),
        ...translateSearchKeyword('aero.quotaAlerts.keywords.usage', 'usage'),
        ...translateSearchKeyword('aero.quotaAlerts.keywords.quota', 'quota')
      ]
    }
  ]
}

export function shouldShowAeroQuotaAlerts(query: string): boolean {
  const entries = getAeroQuotaAlertsSearchEntries()
  return entries.length > 0 && matchesSettingsSearch(query, entries)
}
