import { searchKeywords } from '../../settings/search/settings-search-keywords'

export function getAeroUpdateKeywords(): string[] {
  return searchKeywords([
    ['aero.updates.keywords.aero', 'aero'],
    ['settings.general.search.keywords.update', 'update'],
    ['settings.general.search.keywords.version', 'version'],
    ['aero.updates.keywords.build', 'build'],
    ['settings.terminal.windows.keywordRestart', 'restart'],
    ['settings.appearance.statusBar.gitBlameKeywordCommit', 'commit']
  ])
}
