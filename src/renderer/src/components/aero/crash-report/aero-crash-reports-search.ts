import { translate } from '@/i18n/i18n'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { translateSearchKeyword } from '../../settings/search/settings-search-keywords'
import {
  matchesSettingsSearch,
  type SettingsSearchEntry
} from '../../settings/search/settings-search'

export const AERO_CRASH_REPORTS_ANCHOR = 'aero-crash-reports'

export function getAeroCrashReportsTitle(): string {
  return translate('aero.crash.title', 'Crash reports')
}

export function aeroCrashReportsAnchorEntry(): readonly [string, string] {
  return [getAeroCrashReportsTitle(), AERO_CRASH_REPORTS_ANCHOR]
}

/** Empty in a web client: the reports are files of the computer that crashed. */
export function getAeroCrashReportsSearchEntries(): SettingsSearchEntry[] {
  if (isWebClientLocation()) {
    return []
  }
  return [
    {
      title: getAeroCrashReportsTitle(),
      description: translate(
        'aero.crash.searchDescription',
        'Shows the last crash and opens a GitHub issue about it.'
      ),
      keywords: [
        ...translateSearchKeyword('aero.crash.keywords.crash', 'crash'),
        ...translateSearchKeyword('aero.crash.keywords.freeze', 'freeze'),
        ...translateSearchKeyword('aero.crash.keywords.issue', 'issue')
      ]
    }
  ]
}

export function shouldShowAeroCrashReports(query: string): boolean {
  const entries = getAeroCrashReportsSearchEntries()
  return entries.length > 0 && matchesSettingsSearch(query, entries)
}
