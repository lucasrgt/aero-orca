import type { BotRole } from '../../../src/shared/bots/bot-fleet-role'
import type { BotSidebarEntryActivity } from '../../../src/shared/bots/bot-sidebar-view'
import type { Section, WorkspaceListItem } from '../worktree/workspace-list/workspace-list-types'

/** One bot or group of one host, drawn, before the one list arranges them. */
export type DrawnBotEntry = {
  entry:
    | {
        kind: 'bot'
        bot: { name: string; paused: boolean; project?: string | null; role?: BotRole | null }
      }
    | { kind: 'group'; group: { name: string } }
  items: WorkspaceListItem[]
  preview?: NonNullable<Section['botPreview']>[number]
  activity: BotSidebarEntryActivity
  /** Its agents or any workspace it lists are working or asking now, so a capped list keeps it. */
  live: boolean
}
