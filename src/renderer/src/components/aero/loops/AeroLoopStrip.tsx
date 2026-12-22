import type React from 'react'
import { FastForward, Pause, Play, Repeat, Square, X, type LucideIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { useNow } from '@/lib/window-activity/use-now'
import { NativeChatComposerTabStrip } from '../../native-chat/composer/controls/NativeChatComposerTabStrip'
import { aeroLoopStatus } from './aero-loop-status'
import { actOnAeroChatLoop, useAeroChatLoop } from './aero-loops-store'

function LoopAction(props: {
  label: string
  icon: LucideIcon
  onClick: () => void
}): React.JSX.Element {
  const Icon = props.icon
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label={props.label}
          onClick={props.onClick}
        >
          <Icon className="size-3.5" />
        </Button>
      </TooltipTrigger>
      <TooltipContent side="top" sideOffset={4}>
        {props.label}
      </TooltipContent>
    </Tooltip>
  )
}

/** Fork: this chat's loop above the composer: where it is, with Pause, Continue now and Stop. */
export function AeroLoopStrip({ sessionId }: { sessionId: string }): React.JSX.Element | null {
  const t = useTranslate()
  const loop = useAeroChatLoop(sessionId)
  const now = useNow(15_000, loop?.phase.kind === 'waiting')
  if (!loop) {
    return null
  }
  const act = (action: Parameters<typeof actOnAeroChatLoop>[1]) => () =>
    actOnAeroChatLoop(loop.id, action)
  const ended = loop.phase.kind === 'ended'
  return (
    <NativeChatComposerTabStrip data-aero-loop={loop.paused ? 'paused' : loop.phase.kind}>
      <Repeat aria-hidden className="mt-1 size-3.5 shrink-0" />
      <p className="min-w-0 flex-1 truncate py-0.5" title={loop.prompt}>
        <span className="font-semibold text-foreground">
          {loop.name
            ? t('aero.loop.named', 'Loop {{name}}', { name: loop.name })
            : t('aero.loop.title', 'Loop')}
        </span>{' '}
        <span className="tabular-nums">
          {t('aero.loop.progress', 'turn {{turn}} of {{max}}', {
            turn: Math.max(1, loop.turn),
            max: loop.max
          })}
        </span>
        <span role="status">{` • ${aeroLoopStatus(loop, now, t)}`}</span>
        <span>{` • ${loop.prompt}`}</span>
      </p>
      <div className="flex shrink-0 items-center">
        {ended ? (
          <LoopAction label={t('aero.loop.dismiss', 'Dismiss')} icon={X} onClick={act('stop')} />
        ) : (
          <>
            {!loop.paused && loop.phase.kind === 'waiting' ? (
              <LoopAction
                label={t('aero.loop.now', 'Continue now')}
                icon={FastForward}
                onClick={act('now')}
              />
            ) : null}
            {loop.paused ? (
              <LoopAction
                label={t('aero.loop.resume', 'Resume loop')}
                icon={Play}
                onClick={act('resume')}
              />
            ) : (
              <LoopAction
                label={t('aero.loop.pause', 'Pause loop')}
                icon={Pause}
                onClick={act('pause')}
              />
            )}
            <LoopAction
              label={t('aero.loop.stop', 'Stop loop')}
              icon={Square}
              onClick={act('stop')}
            />
          </>
        )}
      </div>
    </NativeChatComposerTabStrip>
  )
}
