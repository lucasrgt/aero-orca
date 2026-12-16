import { translateSearchKeyword } from '../../settings/search/settings-search-keywords'

export function getAeroUpdateKeywords(): string[] {
  return [
    ...translateSearchKeyword('aero.updates.keywords.aero', 'aero'),
    ...translateSearchKeyword('settings.general.search.keywords.update', 'update'),
    ...translateSearchKeyword('settings.general.search.keywords.version', 'version'),
    ...translateSearchKeyword('aero.updates.keywords.build', 'build'),
    ...translateSearchKeyword('settings.terminal.windows.keywordRestart', 'restart'),
    ...translateSearchKeyword('settings.appearance.statusBar.gitBlameKeywordCommit', 'commit')
  ]
}
