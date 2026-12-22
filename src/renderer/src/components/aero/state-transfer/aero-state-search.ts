import { translate } from '@/i18n/i18n'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { translateSearchKeyword } from '../../settings/search/settings-search-keywords'
import {
  matchesSettingsSearch,
  type SettingsSearchEntry
} from '../../settings/search/settings-search'

export const AERO_STATE_ANCHOR = 'aero-state'

export function getAeroStateTitle(): string {
  return translate('aero.state.title', 'Export and import')
}

export function aeroStateAnchorEntry(): readonly [string, string] {
  return [getAeroStateTitle(), AERO_STATE_ANCHOR]
}

/** Empty in a web client: the state and its file belong to the desktop app's computer. */
export function getAeroStateSearchEntries(): SettingsSearchEntry[] {
  if (isWebClientLocation()) {
    return []
  }
  return [
    {
      title: getAeroStateTitle(),
      description: translate(
        'aero.state.searchDescription',
        'Carries Aero’s settings, authorizations and scheduled messages to a file and back.'
      ),
      keywords: [
        ...translateSearchKeyword('aero.state.keywords.export', 'export'),
        ...translateSearchKeyword('aero.state.keywords.import', 'import'),
        ...translateSearchKeyword('aero.state.keywords.backup', 'backup')
      ]
    }
  ]
}

export function shouldShowAeroState(query: string): boolean {
  const entries = getAeroStateSearchEntries()
  return entries.length > 0 && matchesSettingsSearch(query, entries)
}
