import {
  Ban,
  Circle,
  CircleDot,
  CircleMinus,
  CircleUser,
  CircleX,
  Shield,
  ShieldAlert,
  ShieldCheck,
  type LucideIcon
} from 'lucide-react'
import type { ComponentType } from 'react'
import { AgentDoneIcon } from '@/components/agent/status/AgentDoneIcon'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type {
  AeroPipelineProgress,
  AeroPipelineStatus,
  AeroPipelineVerdict
} from '../../../../../shared/aero/aero-pipeline-progress'
import { aeroPipelineStatusLabel } from './aero-pipeline-view'

const STATUS_ICONS: Record<AeroPipelineStatus, ComponentType<{ className?: string }>> = {
  pending: Circle,
  running: CircleDot,
  done: AgentDoneIcon,
  blocked: Ban,
  skipped: CircleMinus,
  aborted: CircleX
}

const VERDICT_ICONS: Record<AeroPipelineVerdict, LucideIcon> = {
  pass: ShieldCheck,
  fail: ShieldAlert,
  pending: Shield
}

function verdictLabel(verdict: AeroPipelineVerdict, t: Translate): string {
  return verdict === 'pass'
    ? t('aero.pipeline.proven', 'proven')
    : verdict === 'fail'
      ? t('aero.pipeline.failed', 'failed')
      : t('aero.pipeline.unproven', 'no proof yet')
}

function StatusRow(props: {
  title: string
  status: AeroPipelineStatus
  children?: React.ReactNode
}): React.JSX.Element {
  const t = useTranslate()
  const Icon = STATUS_ICONS[props.status]
  const failed = props.status === 'blocked' || props.status === 'aborted'
  return (
    <div
      className={cn(
        'flex items-start gap-1.5',
        props.status === 'running' && 'font-medium text-foreground'
      )}
    >
      <Icon aria-hidden className={cn('mt-0.5 size-3.5 shrink-0', failed && 'text-destructive')} />
      <span className="sr-only">{aeroPipelineStatusLabel(props.status, t)}: </span>
      <span className="min-w-0 flex-1 break-words">{props.title}</span>
      {props.children}
    </div>
  )
}

function ProofRow(props: { label: string; verdict: AeroPipelineVerdict }): React.JSX.Element {
  const t = useTranslate()
  const Icon = VERDICT_ICONS[props.verdict]
  return (
    <li className="flex items-start gap-1.5">
      <Icon
        aria-hidden
        className={cn('mt-0.5 size-3.5 shrink-0', props.verdict === 'fail' && 'text-destructive')}
      />
      <span className="min-w-0 flex-1 break-words">{props.label}</span>
      <span className="shrink-0">{verdictLabel(props.verdict, t)}</span>
    </li>
  )
}

/** Every phase of a run with its steps and proofs, then the run's done criteria. */
export function AeroPipelineDetails({ run }: { run: AeroPipelineProgress }): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="max-h-60 space-y-2 overflow-y-auto px-3 pb-2 text-xs text-muted-foreground scrollbar-sleek">
      <p className="break-words font-medium text-foreground">{run.title}</p>
      {run.reason ? <p className="break-words">{run.reason}</p> : null}
      <ol className="space-y-1.5" aria-label={t('aero.pipeline.phases', 'Phases')}>
        {run.phases.map((phase, index) => {
          const steps = phase.steps.filter((step) => step.status === 'done').length
          return (
            // oxlint-disable-next-line react-doctor/no-array-index-as-key -- hand-written files may repeat an id; rows hold no state.
            <li key={index} className="space-y-1">
              <StatusRow title={phase.title} status={phase.status}>
                {phase.human ? (
                  <span className="flex shrink-0 items-center gap-1 font-normal text-muted-foreground">
                    <CircleUser aria-hidden className="size-3.5" />
                    {t('aero.pipeline.human', 'you approve')}
                  </span>
                ) : null}
                {phase.steps.length > 0 ? (
                  <span className="shrink-0 font-normal tabular-nums text-muted-foreground">
                    {steps}/{phase.steps.length}
                  </span>
                ) : null}
              </StatusRow>
              {phase.steps.length > 0 || phase.sensors.length > 0 ? (
                <ul className="space-y-1 pl-5">
                  {phase.steps.map((step, position) => (
                    <li key={position}>
                      <StatusRow title={step.title} status={step.status} />
                    </li>
                  ))}
                  {phase.sensors.map((sensor, position) => (
                    <ProofRow key={`proof:${position}`} {...sensor} />
                  ))}
                </ul>
              ) : null}
            </li>
          )
        })}
      </ol>
      {run.criteria.length > 0 ? (
        <div className="space-y-1">
          <p className="font-medium text-foreground">{t('aero.pipeline.criteria', 'Done when')}</p>
          <ul className="space-y-1">
            {run.criteria.map((criterion, index) => (
              // oxlint-disable-next-line react-doctor/no-array-index-as-key -- hand-written files may repeat an id; rows hold no state.
              <ProofRow key={index} label={criterion.statement} verdict={criterion.verdict} />
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  )
}
