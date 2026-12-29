import type { SettingsSearchEntry } from '../search/settings-search'
import { translate } from '@/i18n/i18n'
import type { Translate } from '@/i18n/use-translate'
import { searchKeywords } from '../search/settings-search-keywords'

export function getMcpServersPaneSearchEntries(t: Translate = translate): SettingsSearchEntry[] {
  return [
    {
      title: t('settings.mcpServers.title', 'MCP servers'),
      description: t(
        'settings.mcpServers.description',
        'Servers your agents can use. Changes apply to new sessions.'
      ),
      keywords: searchKeywords(
        [
          ['settings.mcpServers.search.mcp', 'mcp'],
          ['settings.mcpServers.search.protocol', 'model context protocol'],
          ['settings.mcpServers.search.tools', 'tools'],
          ['settings.mcpServers.search.servers', 'servers'],
          // Fork: the System tools group's names.
          ['aero.systemTools.keywords.codegraph', 'codegraph'],
          ['aero.systemTools.keywords.openSrc', 'opensrc'],
          ['aero.systemTools.keywords.chromeDevtools', 'chrome devtools']
        ],
        t
      )
    }
  ]
}
