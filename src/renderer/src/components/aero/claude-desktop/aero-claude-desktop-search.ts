import { translate } from '@/i18n/i18n'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { translateSearchKeyword } from '../../settings/search/settings-search-keywords'
import {
  matchesSettingsSearch,
  type SettingsSearchEntry
} from '../../settings/search/settings-search'

export const AERO_CLAUDE_DESKTOP_ANCHOR = 'aero-claude-desktop'

export function getAeroClaudeDesktopTitle(): string {
  return translate('aero.claudeDesktop.title', 'Claude Desktop')
}

export function aeroClaudeDesktopAnchorEntry(): readonly [string, string] {
  return [getAeroClaudeDesktopTitle(), AERO_CLAUDE_DESKTOP_ANCHOR]
}

/** Empty in a web client: the link belongs to the computer the desktop app runs on. */
export function getAeroClaudeDesktopSearchEntries(): SettingsSearchEntry[] {
  if (isWebClientLocation()) {
    return []
  }
  return [
    {
      title: getAeroClaudeDesktopTitle(),
      description: translate(
        'aero.claudeDesktop.searchDescription',
        'Lets the Claude Desktop app use a project’s knowledge and boards.'
      ),
      keywords: [
        ...translateSearchKeyword('aero.claudeDesktop.keywords.connect', 'connect'),
        ...translateSearchKeyword('aero.claudeDesktop.keywords.mcp', 'mcp'),
        ...translateSearchKeyword('aero.claudeDesktop.keywords.knowledge', 'knowledge')
      ]
    }
  ]
}

export function shouldShowAeroClaudeDesktop(query: string): boolean {
  const entries = getAeroClaudeDesktopSearchEntries()
  return entries.length > 0 && matchesSettingsSearch(query, entries)
}
