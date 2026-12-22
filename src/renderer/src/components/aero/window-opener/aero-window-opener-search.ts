import { translate } from '@/i18n/i18n'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { translateSearchKeyword } from '../../settings/search/settings-search-keywords'
import {
  matchesSettingsSearch,
  type SettingsSearchEntry
} from '../../settings/search/settings-search'

export const AERO_WINDOW_OPENER_ANCHOR = 'aero-window-opener'

export function getAeroWindowOpenerTitle(): string {
  return translate('aero.windowOpener.title', 'Claude 5-hour window')
}

export function aeroWindowOpenerAnchorEntry(): readonly [string, string] {
  return [getAeroWindowOpenerTitle(), AERO_WINDOW_OPENER_ANCHOR]
}

/** Empty in a web client: the desktop app sends the request. */
export function getAeroWindowOpenerSearchEntries(): SettingsSearchEntry[] {
  if (isWebClientLocation()) {
    return []
  }
  return [
    {
      title: getAeroWindowOpenerTitle(),
      description: translate(
        'aero.windowOpener.searchDescription',
        'Opens the Claude 5-hour window at the times you choose.'
      ),
      keywords: [
        ...translateSearchKeyword('aero.windowOpener.keywords.quota', 'quota'),
        ...translateSearchKeyword('aero.windowOpener.keywords.schedule', 'schedule'),
        ...translateSearchKeyword('aero.windowOpener.keywords.session', 'session')
      ]
    }
  ]
}

export function shouldShowAeroWindowOpener(query: string): boolean {
  const entries = getAeroWindowOpenerSearchEntries()
  return entries.length > 0 && matchesSettingsSearch(query, entries)
}
