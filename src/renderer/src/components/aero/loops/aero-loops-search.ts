import { translate } from '@/i18n/i18n'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { searchKeywords } from '../../settings/search/settings-search-keywords'
import {
  matchesSettingsSearch,
  type SettingsSearchEntry
} from '../../settings/search/settings-search'

export const AERO_LOOPS_ANCHOR = 'aero-loops'

export function getAeroLoopsTitle(): string {
  return translate('aero.loop.settingsTitle', 'Chat loops')
}

export function aeroLoopsAnchorEntry(): readonly [string, string] {
  return [getAeroLoopsTitle(), AERO_LOOPS_ANCHOR]
}

/** Empty in a web client: the desktop app runs the loops. */
export function getAeroLoopsSearchEntries(): SettingsSearchEntry[] {
  if (isWebClientLocation()) {
    return []
  }
  return [
    {
      title: getAeroLoopsTitle(),
      description: translate(
        'aero.loop.settingsSearch',
        'Whether a /repeat loop clears a nearly full chat and goes on from a handoff.'
      ),
      keywords: searchKeywords([
        ['aero.loop.keywords.repeat', 'repeat'],
        ['aero.loop.keywords.context', 'context'],
        ['aero.loop.keywords.rotation', 'rotation']
      ])
    }
  ]
}

export function shouldShowAeroLoops(query: string): boolean {
  const entries = getAeroLoopsSearchEntries()
  return entries.length > 0 && matchesSettingsSearch(query, entries)
}
