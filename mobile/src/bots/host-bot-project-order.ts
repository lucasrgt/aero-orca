// Fork: grouping by fleet group orders the bots by their group, as the desktop sidebar does.
import { buildBotSidebarRows } from '../../../src/shared/bots/bot-project-groups'
import type { BotSidebarGroupBy } from '../../../src/shared/bots/sidebar/bot-sidebar-view'
import type { DrawnBotEntry } from './host-bot-entries-shared'

export function orderByBotProject(
  arranged: DrawnBotEntry[],
  groupBy: BotSidebarGroupBy | undefined
): DrawnBotEntry[] {
  if (groupBy === 'none') {
    return arranged
  }
  return buildBotSidebarRows(
    arranged.map((entry, index) =>
      entry.entry.kind === 'bot'
        ? { id: `b:${index}`, kind: 'bot' as const, bot: entry.entry.bot, drawn: entry }
        : { id: `g:${index}`, kind: 'group' as const, drawn: entry }
    ),
    'project',
    new Set()
  )
    .rows.filter((row) => row.kind === 'entry')
    .map((row) => row.entry.drawn)
}
