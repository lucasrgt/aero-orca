import { translate } from '@/i18n/i18n'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { translateSearchKeyword } from '../../settings/search/settings-search-keywords'
import {
  matchesSettingsSearch,
  type SettingsSearchEntry
} from '../../settings/search/settings-search'

export const AERO_NEW_CHAT_ANCHOR = 'aero-new-chat'

export function getAeroNewChatTitle(): string {
  return translate('aero.newChat.title', 'New chats')
}

export function aeroNewChatAnchorEntry(): readonly [string, string] {
  return [getAeroNewChatTitle(), AERO_NEW_CHAT_ANCHOR]
}

export function getAeroNewChatSearchEntries(): SettingsSearchEntry[] {
  if (isWebClientLocation()) {
    return []
  }
  return [
    {
      title: getAeroNewChatTitle(),
      description: translate(
        'aero.newChat.searchDescription',
        'Create without the dialog, and the model and effort new chats start with.'
      ),
      keywords: [
        ...translateSearchKeyword('aero.newChat.keywords.dialog', 'dialog'),
        ...translateSearchKeyword('aero.newChat.keywords.model', 'default model'),
        ...translateSearchKeyword('aero.newChat.keywords.effort', 'effort'),
        ...translateSearchKeyword('aero.newChat.keywords.workspace', 'create workspace')
      ]
    }
  ]
}

export function shouldShowAeroNewChat(query: string): boolean {
  const entries = getAeroNewChatSearchEntries()
  return entries.length > 0 && matchesSettingsSearch(query, entries)
}
