import { expect, it } from 'vitest'
import { DEFAULT_BOT_SIDEBAR_VIEW, normalizeBotSidebarView } from './bot-sidebar-view'
import { BotSidebarViewParam } from '../../rpc-contract/client-ui/client-ui-bot-params'

it('reads a view saved before project grouping as grouped by project', () => {
  const old = { sortBy: 'recent', hidePausedBots: true }
  expect(normalizeBotSidebarView(old).groupBy).toBe('project')
  expect(normalizeBotSidebarView({ ...old, groupBy: 'none' }).groupBy).toBe('none')
  expect(normalizeBotSidebarView({ groupBy: 'future' })).toEqual(DEFAULT_BOT_SIDEBAR_VIEW)
  expect(BotSidebarViewParam.safeParse({ ...old, hideSleepingWorkers: false }).success).toBe(true)
})
