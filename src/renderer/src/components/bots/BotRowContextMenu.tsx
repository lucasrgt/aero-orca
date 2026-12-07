import React from 'react'
import {
  Anchor,
  Bell,
  BellMinus,
  BellOff,
  BellRing,
  Check,
  Columns2,
  Compass,
  Copy,
  Folder,
  Pause,
  Pencil,
  Play,
  Settings,
  Trash2,
  UserPlus
} from 'lucide-react'
import { toast } from 'sonner'
import {
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger
} from '@/components/ui/context-menu'
import { RepoIconGlyph } from '@/components/repo/repo-icon'
import { useTranslate } from '@/i18n/use-translate'
import { updateBot } from '@/lib/bot-catalog'
import { useBotHostOffline } from '@/lib/bot-host-views'
import { useAppStore } from '@/store'
import type { Bot } from '../../../../shared/bot-types'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { FolderWorkspace } from '../../../../shared/folder-workspaces/folder-workspace-types'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import { normalizeBotProjectKey } from '../../../../shared/bots/bot-project-groups'
import { useBotProjectSuggestions } from './BotProjectPicker'
import { openBotInActiveWorkspaceSplit } from './bot-split-drag'
import { botErrorMessage } from './bot-presentation'
import { openBotSettings } from './bot-settings-open'
import { useDeleteBot } from './use-delete-bot'

export function BotSidebarRowMenuContent({
  workspaceId,
  hostId,
  isUnread,
  actionsDisabled = false,
  onRename,
  menuItems,
  menuFooter
}: {
  workspaceId: string
  hostId: ExecutionHostId
  isUnread: boolean
  actionsDisabled?: boolean
  onRename: () => void
  menuItems: React.ReactNode
  menuFooter: React.ReactNode
}): React.JSX.Element {
  const t = useTranslate()
  const setWorkspaceUnreadByUser = useAppStore((s) => s.setWorkspaceUnreadByUser)
  const toggleUnread = (): void => setWorkspaceUnreadByUser(workspaceId, !isUnread, hostId)
  return (
    <ContextMenuContent className="w-52">
      <ContextMenuItem disabled={actionsDisabled} onSelect={onRename}>
        <Pencil className="size-3.5" />
        {t('bots.row.rename', 'Rename')}
      </ContextMenuItem>
      {menuItems}
      <ContextMenuItem disabled={actionsDisabled} onSelect={toggleUnread}>
        {isUnread ? <BellOff className="size-3.5" /> : <Bell className="size-3.5" />}
        {isUnread ? t('bots.row.markRead', 'Mark Read') : t('bots.row.markUnread', 'Mark Unread')}
      </ContextMenuItem>
      <BotNotificationMuteMenuItem workspaceId={workspaceId} />
      {menuFooter}
    </ContextMenuContent>
  )
}

export function BotRowMenuItems({
  bot,
  home,
  offline,
  onShare
}: {
  bot: Bot
  home: FolderWorkspace
  offline: boolean
  onShare?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const run = (work: Promise<unknown>): void => {
    work.catch((error: unknown) => toast.error(botErrorMessage(error)))
  }
  const projectSuggestions = useBotProjectSuggestions()
  const currentProjectKey = normalizeBotProjectKey(bot.project)
  return (
    <>
      <ContextMenuItem
        disabled={offline}
        onSelect={() => void openBotInActiveWorkspaceSplit(bot, 'right')}
      >
        <Columns2 className="size-3.5" />
        {t('bots.row.openInSplit', 'Open in split')}
      </ContextMenuItem>
      <ContextMenuItem onSelect={() => openBotSettings(bot.id)}>
        <Settings className="size-3.5" />
        {t('bots.row.settings', 'Bot settings…')}
      </ContextMenuItem>
      {onShare ? (
        <ContextMenuItem disabled={offline} onSelect={onShare}>
          <UserPlus className="size-3.5" />
          {t('bots.row.share', 'Share…')}
        </ContextMenuItem>
      ) : null}
      {projectSuggestions.length > 0 || bot.project ? (
        <ContextMenuSub>
          <ContextMenuSubTrigger disabled={offline}>
            <Folder className="size-3.5" />
            {t('bots.project.label', 'Fleet group')}
          </ContextMenuSubTrigger>
          <ContextMenuSubContent className="w-48">
            {projectSuggestions.map((item) => {
              const selected = currentProjectKey === item.key
              return (
                <ContextMenuItem
                  key={item.key}
                  onSelect={() => run(updateBot(bot, { project: selected ? null : item.label }))}
                >
                  {item.repo ? (
                    <RepoIconGlyph
                      repoIcon={item.repo.repoIcon}
                      color={item.repo.badgeColor}
                      className="size-3.5 shrink-0"
                      iconClassName="size-3.5"
                    />
                  ) : (
                    <Folder className="size-3.5 shrink-0 text-muted-foreground" />
                  )}
                  <span className="min-w-0 flex-1 truncate">{item.label}</span>
                  {selected ? <Check className="size-3.5 shrink-0" /> : null}
                </ContextMenuItem>
              )
            })}
            {bot.project ? (
              <>
                <ContextMenuSeparator />
                <ContextMenuItem onSelect={() => run(updateBot(bot, { project: null }))}>
                  <span className="text-muted-foreground">
                    {t('bots.project.remove', 'Remove from fleet group')}
                  </span>
                </ContextMenuItem>
              </>
            ) : null}
          </ContextMenuSubContent>
        </ContextMenuSub>
      ) : null}
      <ContextMenuSub>
        <ContextMenuSubTrigger disabled={offline}>
          {bot.role === 'admiral' ? (
            <Anchor className="size-3.5" />
          ) : (
            <Compass className="size-3.5" />
          )}
          {t('bots.fleet.label', 'Fleet role')}
        </ContextMenuSubTrigger>
        <ContextMenuSubContent className="w-44">
          <ContextMenuItem onSelect={() => run(updateBot(bot, { role: 'admiral' }))}>
            <Anchor className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="flex-1">{t('bots.fleet.admiral', 'Admiral')}</span>
            {bot.role === 'admiral' ? <Check className="size-3.5 shrink-0" /> : null}
          </ContextMenuItem>
          <ContextMenuItem onSelect={() => run(updateBot(bot, { role: 'captain' }))}>
            <Compass className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="flex-1">{t('bots.fleet.captain', 'Captain')}</span>
            {bot.role === 'captain' ? <Check className="size-3.5 shrink-0" /> : null}
          </ContextMenuItem>
          <ContextMenuSeparator />
          <ContextMenuItem onSelect={() => run(updateBot(bot, { role: null, territory: null }))}>
            <span className="flex-1 text-muted-foreground">
              {t('bots.fleet.standard', 'Standard')}
            </span>
            {!bot.role ? <Check className="size-3.5 shrink-0" /> : null}
          </ContextMenuItem>
        </ContextMenuSubContent>
      </ContextMenuSub>
      <ContextMenuItem
        disabled={offline}
        onSelect={() => run(updateBot(bot, { paused: !bot.paused }))}
      >
        {bot.paused ? <Play className="size-3.5" /> : <Pause className="size-3.5" />}
        {bot.paused ? t('bots.row.resume', 'Resume bot') : t('bots.row.pause', 'Pause bot')}
      </ContextMenuItem>
      <ContextMenuSeparator />
      <ContextMenuItem onSelect={() => window.api.ui.writeClipboardText(home.folderPath)}>
        <Copy className="size-3.5" />
        {t('bots.row.copyPath', 'Copy Path')}
      </ContextMenuItem>
    </>
  )
}

export function BotRowMenuFooter({
  bot,
  offline
}: {
  bot: Bot
  offline: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const handleDelete = useDeleteBot(bot)
  return (
    <>
      <ContextMenuSeparator />
      <ContextMenuItem
        variant="destructive"
        disabled={offline}
        onSelect={() => void handleDelete()}
      >
        <Trash2 className="size-3.5" />
        {t('bots.row.delete', 'Delete bot')}
      </ContextMenuItem>
    </>
  )
}

/** The bot row's full context menu, shared by the expanded list and the folded avatar strip. */
export function BotRowContextMenuContent({
  bot,
  home,
  onRename
}: {
  bot: Bot
  home: FolderWorkspace
  onRename: () => void
}): React.JSX.Element {
  const offline = useBotHostOffline(bot.hostId)
  const workspaceId = folderWorkspaceKey(home.id)
  const isUnread = home.isUnread && !offline
  return (
    <BotSidebarRowMenuContent
      workspaceId={workspaceId}
      hostId={bot.hostId}
      isUnread={isUnread}
      actionsDisabled={offline}
      onRename={onRename}
      menuItems={<BotRowMenuItems bot={bot} home={home} offline={offline} />}
      menuFooter={<BotRowMenuFooter bot={bot} offline={offline} />}
    />
  )
}

/** Mounted only while the context menu is open, so closed rows never subscribe to the mute map. */
function BotNotificationMuteMenuItem({ workspaceId }: { workspaceId: string }): React.JSX.Element {
  const t = useTranslate()
  const notificationsMuted = useAppStore(
    (s) => s.notificationsMutedByWorktree?.[workspaceId] === true
  )
  const toggleWorktreeNotificationsMuted = useAppStore((s) => s.toggleWorktreeNotificationsMuted)
  return (
    <ContextMenuItem onSelect={() => toggleWorktreeNotificationsMuted(workspaceId)}>
      {notificationsMuted ? <BellRing className="size-3.5" /> : <BellMinus className="size-3.5" />}
      {notificationsMuted
        ? t(
            'auto.components.sidebar.WorktreeContextMenu.unmuteNotifications',
            'Unmute Notifications'
          )
        : t('auto.components.sidebar.WorktreeContextMenu.muteNotifications', 'Mute Notifications')}
    </ContextMenuItem>
  )
}
