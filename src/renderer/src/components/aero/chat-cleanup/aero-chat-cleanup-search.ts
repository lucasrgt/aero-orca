import { translate } from '@/i18n/i18n'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { translateSearchKeyword } from '../../settings/search/settings-search-keywords'
import {
  matchesSettingsSearch,
  type SettingsSearchEntry
} from '../../settings/search/settings-search'

/** The row a Settings search result for the group scrolls to. */
export const AERO_CHAT_CLEANUP_ANCHOR = 'aero-chat-cleanup'

export function getAeroChatCleanupTitle(): string {
  return translate('aero.chatCleanup.title', 'Chat cleanup')
}

/** The Settings search title-to-anchor pair for the group. */
export function aeroChatCleanupAnchorEntry(): readonly [string, string] {
  return [getAeroChatCleanupTitle(), AERO_CHAT_CLEANUP_ANCHOR]
}

/** Empty in a web client, which has no group to find. */
export function getAeroChatCleanupSearchEntries(): SettingsSearchEntry[] {
  if (isWebClientLocation()) {
    return []
  }
  return [
    {
      title: getAeroChatCleanupTitle(),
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
  const entries = getAeroChatCleanupSearchEntries()
  return entries.length > 0 && matchesSettingsSearch(query, entries)
}
