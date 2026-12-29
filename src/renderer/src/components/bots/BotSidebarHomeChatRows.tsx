import React from 'react'
import { AttachedWorktreeCards } from '@/components/sidebar/AttachedWorktreeCards'
import type { Bot } from '../../../../shared/bot-types'
import type { BotSidebarChatView } from '../../../../shared/bots/sidebar/bot-sidebar-tree'
import type { Worktree } from '../../../../shared/worktree/types'
import { BotWorkerPaging } from './work/BotWorkerPaging'
import type { BotWorkerLines } from './work/use-bot-worker-lines'

type BotSidebarLineCardsProps = {
  bot: Bot
  workerLines: BotWorkerLines
  lineageChildrenByParentIdentity: ReadonlyMap<string, Worktree[]>
  onOpen: () => void
}

export function soleHomeChat(
  chats: readonly BotSidebarChatView<Worktree>[]
): BotSidebarChatView<Worktree> | null {
  return chats.length === 1 && chats[0]!.chat.origin === 'home' ? chats[0]! : null
}

/** A lone Home always draws its lines, so one also kept as stray for a folded Home would show twice. */
export function strayBesideHome(
  stray: readonly Worktree[],
  home: BotSidebarChatView<Worktree> | null
): readonly Worktree[] {
  return home ? stray.filter((line) => !home.lines.includes(line)) : stray
}

/** Workspace lines no listed chat holds, shown right under the bot. */
export function BotSidebarStrayLines({
  bot,
  stray,
  workerLines,
  lineageChildrenByParentIdentity,
  onOpen
}: BotSidebarLineCardsProps & { stray: readonly Worktree[] }): React.JSX.Element | null {
  return stray.length > 0 ? (
    <div className="-ml-1 flex flex-col gap-1">
      <AttachedWorktreeCards
        roots={stray}
        lineageChildrenByParentIdentity={lineageChildrenByParentIdentity}
        compactLine
        lineOwnerHostId={bot.hostId}
        {...workerLines}
        onOpen={onOpen}
      />
    </div>
  ) : null
}

/** The workers of a bot's Home Chat shown directly under the bot, when that chat is its only listed one. */
export function BotSidebarHomeChatRows({
  home,
  onStep,
  bot,
  workerLines,
  lineageChildrenByParentIdentity,
  onOpen
}: BotSidebarLineCardsProps & {
  home: BotSidebarChatView<Worktree>
  onStep: (chatId: string, steps: number) => void
}): React.JSX.Element | null {
  if (home.lines.length === 0) {
    return null
  }
  return (
    <div className="-ml-1 flex flex-col gap-1">
      <AttachedWorktreeCards
        roots={home.lines}
        lineageChildrenByParentIdentity={lineageChildrenByParentIdentity}
        compactLine
        lineOwnerHostId={bot.hostId}
        {...workerLines}
        onOpen={onOpen}
      />
      {home.paging || home.steps > 0 ? (
        <BotWorkerPaging
          lines={home.lines}
          paging={home.paging}
          steps={home.steps}
          onStep={(steps) => onStep(home.chat.chatId, steps)}
        />
      ) : null}
    </div>
  )
}
