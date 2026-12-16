import { Anchor, Check, Compass, Folder } from 'lucide-react'
import { RepoIconGlyph } from '@/components/repo/repo-icon'
import {
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger
} from '@/components/ui/context-menu'
import { useTranslate } from '@/i18n/use-translate'
import { updateBot } from '@/lib/bot-catalog'
import type { Bot } from '../../../../shared/bot-types'
import { normalizeBotProjectKey } from '../../../../shared/bots/bot-project-groups'
import { useBotProjectSuggestions } from './BotFleetGroupPicker'

/** Fork: a bot row's fleet group and fleet role submenus. */
export function BotFleetMenuItems({
  bot,
  offline,
  run
}: {
  bot: Bot
  offline: boolean
  run: (work: Promise<unknown>) => void
}): React.JSX.Element {
  const t = useTranslate()
  const projectSuggestions = useBotProjectSuggestions()
  const currentProjectKey = normalizeBotProjectKey(bot.project)
  return (
    <>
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
    </>
  )
}
