import { translate } from '@/i18n/i18n'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { translateSearchKeyword } from '../../settings/search/settings-search-keywords'
import {
  matchesSettingsSearch,
  type SettingsSearchEntry
} from '../../settings/search/settings-search'

export const AERO_SESSION_STRIP_ANCHOR = 'aero-session-strip'

export function getAeroSessionStripTitle(): string {
  return translate('aero.sessionStrip.title', 'Agent tabs across projects')
}

export function aeroSessionStripAnchorEntry(): readonly [string, string] {
  return [getAeroSessionStripTitle(), AERO_SESSION_STRIP_ANCHOR]
}

export function getAeroSessionStripSearchEntries(): SettingsSearchEntry[] {
  if (isWebClientLocation()) {
    return []
  }
  return [
    {
      title: getAeroSessionStripTitle(),
      description: translate(
        'aero.sessionStrip.searchDescription',
        'A row of tabs above the workspace with the agents running in any project and the chats you keep.'
      ),
      keywords: [
        ...translateSearchKeyword('aero.sessionStrip.keywords.tabs', 'tabs'),
        ...translateSearchKeyword('aero.sessionStrip.keywords.projects', 'projects'),
        ...translateSearchKeyword('aero.sessionStrip.keywords.running', 'running')
      ]
    }
  ]
}

export function shouldShowAeroSessionStrip(query: string): boolean {
  const entries = getAeroSessionStripSearchEntries()
  return entries.length > 0 && matchesSettingsSearch(query, entries)
}
