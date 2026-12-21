import { translate } from '@/i18n/i18n'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { translateSearchKeyword } from '../../settings/search/settings-search-keywords'
import {
  matchesSettingsSearch,
  type SettingsSearchEntry
} from '../../settings/search/settings-search'

export const AERO_AGENT_MODES_ANCHOR = 'aero-agent-modes'

export function getAeroAgentModesTitle(): string {
  return translate('aero.modes.title', 'Agent modes')
}

export function aeroAgentModesAnchorEntry(): readonly [string, string] {
  return [getAeroAgentModesTitle(), AERO_AGENT_MODES_ANCHOR]
}

/** Empty in a web client: the modes live with the desktop host that launches the chats. */
export function getAeroAgentModesSearchEntries(): SettingsSearchEntry[] {
  if (isWebClientLocation()) {
    return []
  }
  return [
    {
      title: getAeroAgentModesTitle(),
      description: translate(
        'aero.modes.searchDescription',
        'No Hesitation, Economy, Grill me and Single session for new chats.'
      ),
      keywords: [
        translate('aero.modes.noHesitation', 'No Hesitation'),
        translate('aero.modes.economy', 'Economy'),
        translate('aero.modes.grill', 'Grill me'),
        translate('aero.modes.single', 'Single session'),
        ...translateSearchKeyword('aero.modes.keywords.prompt', 'prompt'),
        ...translateSearchKeyword('aero.modes.keywords.autonomy', 'autonomy')
      ]
    }
  ]
}

export function shouldShowAeroAgentModes(query: string): boolean {
  const entries = getAeroAgentModesSearchEntries()
  return entries.length > 0 && matchesSettingsSearch(query, entries)
}
