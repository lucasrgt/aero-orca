import { expect, it } from 'vitest'
import { translate } from '@/i18n/i18n'
import { arrangeActivityItems } from './activity-bar-arrangement'
import { getDefaultRightSidebarActivityItems } from './right-sidebar-default-activity-items'
import { getVisibleRightSidebarActivityItems } from './right-sidebar-activity-visibility'

it('puts the Aero board after a saved vault tab in a folder workspace', () => {
  const defaults = getDefaultRightSidebarActivityItems({
    t: translate,
    explorerShortcut: '',
    sourceControlShortcut: '',
    checksShortcut: '',
    portsShortcut: ''
  })
  const visible = getVisibleRightSidebarActivityItems(defaults, {
    isFolder: true,
    isFolderWorkspace: true,
    hasRemoteHost: false,
    isBot: false
  })
  const ids = arrangeActivityItems(visible, ['explorer', 'vault']).map((item) => item.id)
  expect(ids[ids.indexOf('vault') + 1]).toBe('aero-board')
})
