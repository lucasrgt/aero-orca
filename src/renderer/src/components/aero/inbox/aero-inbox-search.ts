import { translate } from '@/i18n/i18n'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { translateSearchKeyword } from '../../settings/search/settings-search-keywords'
import {
  matchesSettingsSearch,
  type SettingsSearchEntry
} from '../../settings/search/settings-search'

export const AERO_INBOX_ANCHOR = 'aero-inbox'

export function getAeroInboxTitle(): string {
  return translate('aero.inbox.title', 'Notes from agents')
}

export function aeroInboxAnchorEntry(): readonly [string, string] {
  return [getAeroInboxTitle(), AERO_INBOX_ANCHOR]
}

/** Empty in a web client: the notes live in the desktop app's profile. */
export function getAeroInboxSearchEntries(): SettingsSearchEntry[] {
  if (isWebClientLocation()) {
    return []
  }
  return [
    {
      title: getAeroInboxTitle(),
      description: translate(
        'aero.inbox.settingsSearch',
        'Whether a note left by an agent or a routine also raises a system notification.'
      ),
      keywords: [
        ...translateSearchKeyword('aero.inbox.keywords.inbox', 'inbox'),
        ...translateSearchKeyword('aero.inbox.keywords.notification', 'notification'),
        ...translateSearchKeyword('aero.inbox.keywords.bell', 'bell')
      ]
    }
  ]
}

export function shouldShowAeroInbox(query: string): boolean {
  const entries = getAeroInboxSearchEntries()
  return entries.length > 0 && matchesSettingsSearch(query, entries)
}
