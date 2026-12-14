import { translate } from '@/i18n/i18n'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { translateSearchKeyword } from '../../settings/search/settings-search-keywords'
import {
  matchesSettingsSearch,
  type SettingsSearchEntry
} from '../../settings/search/settings-search'

export function getAeroChatCleanupSearchEntries(): SettingsSearchEntry[] {
  return [
    {
      title: translate('aero.chatCleanup.title', 'Chat cleanup'),
      description: translate(
        'aero.chatCleanup.searchDescription',
        'Clear idle finished chats from the Activity list automatically.'
      ),
      keywords: [
        translate('aero.chatCleanup.enabled', 'Clear idle chats automatically'),
        translate('aero.chatCleanup.idleDays', 'Idle days before clearing'),
        translate('aero.chatCleanup.restore', 'Restore last cleanup'),
        ...translateSearchKeyword('aero.chatCleanup.keywords.archive', 'archive'),
        ...translateSearchKeyword('aero.chatCleanup.keywords.activity', 'activity'),
        ...translateSearchKeyword('aero.chatCleanup.keywords.idle', 'idle'),
        ...translateSearchKeyword('aero.chatCleanup.keywords.sweep', 'sweep')
      ]
    }
  ]
}

/** The group is a desktop feature: a web client has no window of its own to sweep, and its clears sync to the host. */
export function shouldShowAeroChatCleanup(query: string): boolean {
  return !isWebClientLocation() && matchesSettingsSearch(query, getAeroChatCleanupSearchEntries())
}
