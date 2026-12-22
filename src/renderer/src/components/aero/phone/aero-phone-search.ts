import { translate } from '@/i18n/i18n'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { translateSearchKeyword } from '../../settings/search/settings-search-keywords'
import {
  matchesSettingsSearch,
  type SettingsSearchEntry
} from '../../settings/search/settings-search'

export const AERO_PHONE_ANCHOR = 'aero-phone'

export function getAeroPhoneTitle(): string {
  return translate('aero.phone.title', 'Aero on Telegram')
}

export function aeroPhoneAnchorEntry(): readonly [string, string] {
  return [getAeroPhoneTitle(), AERO_PHONE_ANCHOR]
}

/** Empty in a web client: only the desktop app holds the bots and the decisions. */
export function getAeroPhoneSearchEntries(): SettingsSearchEntry[] {
  if (isWebClientLocation()) {
    return []
  }
  return [
    {
      title: getAeroPhoneTitle(),
      description: translate(
        'aero.phone.settingsSearch',
        'Decide, start automations and stop Aero from your private chat with a Telegram bot.'
      ),
      keywords: [
        ...translateSearchKeyword('aero.phone.keywords.telegram', 'telegram'),
        ...translateSearchKeyword('aero.phone.keywords.phone', 'phone'),
        ...translateSearchKeyword('aero.phone.keywords.approve', 'approve')
      ]
    }
  ]
}

export function shouldShowAeroPhone(query: string): boolean {
  const entries = getAeroPhoneSearchEntries()
  return entries.length > 0 && matchesSettingsSearch(query, entries)
}
