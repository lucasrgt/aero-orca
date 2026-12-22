import { useState } from 'react'
import { ChevronRight, Workflow, X } from 'lucide-react'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { formatUiNarrowRelativeTime } from '@/i18n/relative-time-format'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { useNow } from '@/lib/window-activity/use-now'
import {
  AERO_PIPELINE_TOO_LARGE,
  type AeroPipelineReading
} from '../../../../../shared/aero/aero-pipeline-progress'
import type { NativeChatImageRuntimeContext } from '../../native-chat/media/images/native-chat-image-runtime-context'
import { AeroPipelineDetails } from './AeroPipelineDetails'
import {
  aeroPipelineCurrentPhase,
  aeroPipelineStale,
  aeroPipelineStatusLabel,
  aeroPipelineWorthShowing
} from './aero-pipeline-view'
import { useAeroPipeline } from './use-aero-pipeline'

// Keyed by the run's last change, so the next step brings a dismissed strip back.
const dismissed = new Set<string>()

/** The run's row and, unfolded, its phases, steps and proofs; it only shows, never drives the run. */
export function AeroPipelineRow({
  reading,
  now,
  onDismiss,
  defaultOpen
}: {
  reading: AeroPipelineReading
  now: number
  onDismiss: () => void
  defaultOpen?: boolean
}): React.JSX.Element | null {
  const t = useTranslate()
  const { run, updatedAt } = reading
  const stale = aeroPipelineStale(reading, now)
  const dismissLabel = t('aero.pipeline.dismiss', 'Dismiss')
  const dismiss = (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          className="mr-1 shrink-0"
          aria-label={dismissLabel}
          onClick={onDismiss}
        >
          <X className="size-3.5" />
        </Button>
      </TooltipTrigger>
      <TooltipContent side="top" sideOffset={4}>
        {dismissLabel}
      </TooltipContent>
    </Tooltip>
  )
  if (!run) {
    const problem =
      reading.error === AERO_PIPELINE_TOO_LARGE
        ? t('aero.pipeline.tooLarge', 'The pipeline files are too large to show')
        : t('aero.pipeline.unreadable', 'The pipeline file cannot be read: {{reason}}', {
            reason: reading.error ?? ''
          })
    return (
      <div data-composer-tray-row="" data-aero-pipeline="error" className="flex items-center">
        <Workflow aria-hidden className="ml-3 size-4 shrink-0" />
        <p className="min-w-0 flex-1 truncate px-1.5 py-2 text-xs" title={problem}>
          {problem}
        </p>
        {dismiss}
      </div>
    )
  }
  const total = run.phases.length
  const done = run.phases.filter((p) => p.status === 'done' || p.status === 'skipped').length
  const phase = aeroPipelineCurrentPhase(run)
  const settled = run.status === 'done' || run.status === 'aborted'
  const state =
    stale && updatedAt !== null
      ? t('aero.pipeline.stale', 'updated {{when}}', {
          when: aeroPipelineAge(now - updatedAt)
        })
      : aeroPipelineStatusLabel(run.status, t)
  return (
    <div data-composer-tray-row="" data-aero-pipeline={stale ? 'stale' : run.status}>
      <Collapsible defaultOpen={defaultOpen}>
        <div className="flex items-center">
          <CollapsibleTrigger asChild>
            <button
              type="button"
              className="group flex min-w-0 flex-1 items-center gap-1.5 px-3 py-2 text-left text-xs text-muted-foreground hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            >
              <Workflow aria-hidden className="size-4 shrink-0" />
              <span className="shrink-0 font-medium">{t('aero.pipeline.title', 'Pipeline')}</span>
              <span className="min-w-0 truncate" title={run.title}>
                {settled || !phase ? run.title : phase.title}
              </span>
              <span
                role="status"
                className={cn(
                  'ml-auto max-w-3/5 shrink-0 truncate',
                  run.status === 'blocked' && 'text-destructive'
                )}
              >
                {state}
              </span>
              {total > 0 ? (
                <span
                  className="shrink-0 tabular-nums"
                  aria-label={t('aero.pipeline.progress', '{{done}} of {{count}} phases finished', {
                    done,
                    count: total,
                    defaultValue_one: '{{done}} of {{count}} phase finished'
                  })}
                >
                  {done}/{total}
                </span>
              ) : null}
              <ChevronRight
                aria-hidden
                className="size-3.5 shrink-0 transition-transform group-data-[state=open]:rotate-90 motion-reduce:transition-none"
              />
            </button>
          </CollapsibleTrigger>
          {settled || stale ? dismiss : null}
        </div>
        <CollapsibleContent animation="height">
          <AeroPipelineDetails run={run} />
        </CollapsibleContent>
      </Collapsible>
    </div>
  )
}

/** Fork: the active `.aerofortress/pipeline.toml` run of this chat's checkout, above the composer. */
export function AeroPipelineStrip({
  runtimeContext,
  isVisible
}: {
  runtimeContext: NativeChatImageRuntimeContext
  isVisible: boolean
}): React.JSX.Element | null {
  const path =
    isVisible && runtimeContext?.target.kind === 'local' && !isWebClientLocation()
      ? localPath(runtimeContext)
      : null
  const reading = useAeroPipeline(path)
  const now = useNow(60_000, reading?.updatedAt != null)
  const [, bump] = useState(0)
  const key = `${path}:${reading?.updatedAt}`
  if (!reading || !aeroPipelineWorthShowing(reading, now) || dismissed.has(key)) {
    return null
  }
  return (
    <AeroPipelineRow
      reading={reading}
      now={now}
      onDismiss={() => {
        dismissed.add(key)
        bump((n) => n + 1)
      }}
    />
  )
}

function aeroPipelineAge(elapsed: number): string {
  const minutes = Math.round(elapsed / 60_000)
  return minutes < 60
    ? formatUiNarrowRelativeTime(-minutes, 'minute')
    : formatUiNarrowRelativeTime(-Math.round(minutes / 60), 'hour')
}

function localPath(context: NonNullable<NativeChatImageRuntimeContext>): string | null {
  return !context.expectedExecutionHostId || context.expectedExecutionHostId === 'local'
    ? (context.worktreePath ?? null)
    : null
}
