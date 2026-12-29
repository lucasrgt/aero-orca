import { translate } from '@/i18n/i18n'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { searchKeywords } from '../../settings/search/settings-search-keywords'
import {
  matchesSettingsSearch,
  type SettingsSearchEntry
} from '../../settings/search/settings-search'

export const AERO_QUICK_CAPTURE_ANCHOR = 'aero-quick-capture'

export function getAeroQuickCaptureTitle(): string {
  return translate('aero.quickCapture.title', 'Quick capture')
}

export function aeroQuickCaptureAnchorEntry(): readonly [string, string] {
  return [getAeroQuickCaptureTitle(), AERO_QUICK_CAPTURE_ANCHOR]
}

/** Empty in a web client: the shortcut belongs to the desktop app. */
export function getAeroQuickCaptureSearchEntries(): SettingsSearchEntry[] {
  if (isWebClientLocation()) {
    return []
  }
  return [
    {
      title: getAeroQuickCaptureTitle(),
      description: translate(
        'aero.quickCapture.searchDescription',
        'A system-wide shortcut that files a line on the project’s Inbox board.'
      ),
      keywords: searchKeywords([
        ['aero.quickCapture.keywords.shortcut', 'shortcut'],
        ['aero.quickCapture.keywords.inbox', 'inbox'],
        ['aero.quickCapture.keywords.idea', 'idea']
      ])
    }
  ]
}

export function shouldShowAeroQuickCapture(query: string): boolean {
  const entries = getAeroQuickCaptureSearchEntries()
  return entries.length > 0 && matchesSettingsSearch(query, entries)
}
