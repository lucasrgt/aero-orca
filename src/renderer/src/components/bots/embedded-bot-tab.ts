// Fork: the bot embedded in a chat tab's split. Apart from bot-workspace so the chat's visual owner does not import it.
import { useBots, useBotsEnabled } from '@/lib/bot-catalog'
import { ownWorkspaceValues } from '@/lib/workspace/ownership/own-workspace-entries'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import type { Bot } from '../../../../shared/bot-types'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'

/** Finds a bot by id (and optional hostId), used for embedded/split bot tabs opened in another workspace. */
export function useBotById(botId: string | null | undefined, hostId?: ExecutionHostId): Bot | null {
  const botsEnabled = useBotsEnabled()
  const bots = useBots(botsEnabled && Boolean(botId))
  if (!botId) {
    return null
  }
  return (
    bots.find((bot) => bot.id === botId && (hostId === undefined || bot.hostId === hostId)) ?? null
  )
}

/** If `tabId` is an embedded/split bot tab opened inside another workspace, returns that bot. */
export function useEmbeddedBotForTab(tabId: string): Bot | null {
  const ref = useAppStoreKey('unifiedTabsByWorktree', (tabsByWorktree) => {
    for (const tabs of ownWorkspaceValues(tabsByWorktree)) {
      const match = tabs.find((entry) => entry.id === tabId)
      if (match?.embeddedBotId) {
        return `${match.embeddedBotId}\0${match.executionHostId ?? ''}`
      }
    }
    return null
  })
  const [botId, rawHostId] = ref ? ref.split('\0') : [null, '']
  return useBotById(botId, (rawHostId || undefined) as ExecutionHostId | undefined)
}
