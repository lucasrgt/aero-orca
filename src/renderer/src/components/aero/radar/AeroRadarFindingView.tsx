import { useId, useState } from 'react'
import { ArrowLeft } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { uiNumberFormat } from '@/i18n/ui-intl-formatters'
import { useTranslate } from '@/i18n/use-translate'
import { openOwnedHttpLink } from '@/lib/browser/navigation/http-link-routing'
import type {
  AeroRadarCard,
  AeroRadarState
} from '../../../../../shared/aero/radar/aero-radar-panel'
import type { AeroRadarPilotDecision } from '../../../../../shared/aero/radar/aero-radar-pilot'
import { isRadarUrl } from '../../../../../shared/aero/radar/aero-radar-text'
import {
  AERO_RADAR_MAX_NOTE,
  type AeroRadarDecision
} from '../../../../../shared/aero/radar/aero-radar-tree'
import { AeroNoteButton } from '../knowledge/AeroNoteButton'
import { AeroRadarBoardReview } from './AeroRadarBoardReview'
import { AeroRadarPilot } from './AeroRadarPilot'
import {
  aeroRadarConfidenceLabel,
  aeroRadarDecisionLabel,
  aeroRadarLensLabel,
  formatRadarReais
} from './aero-radar-labels'
import type { AeroRadarControls } from './use-aero-radar'

const FACTOR = { maximumFractionDigits: 2 } as const

function Facts({ card }: { card: AeroRadarCard }): React.JSX.Element {
  const t = useTranslate()
  const { heat } = card
  const factor = (value: number) => uiNumberFormat(FACTOR).format(value)
  const facts = [
    ...(heat.estimated
      ? [
          [
            t('aero.radar.income', 'Income'),
            t('aero.radar.incomeRange', '{{value0}} to {{value1}} a month', {
              value0: formatRadarReais(card.monthly_brl_low),
              value1: formatRadarReais(card.monthly_brl_high)
            })
          ],
          [
            t('aero.radar.firstIncome', 'Months to first income'),
            String(card.months_to_first_income)
          ],
          [
            t('aero.radar.needs', 'Needs'),
            t('aero.radar.needsRange', '{{value0}} h a week and {{value1}} up front', {
              value0: card.hours_per_week,
              value1: formatRadarReais(card.capital_brl)
            })
          ],
          [
            t('aero.radar.proof', 'Evidence'),
            t('aero.radar.proofScore', '{{value0}} of 5 · complexity {{value1}} of 5', {
              value0: card.evidence_strength,
              value1: card.complexity
            })
          ]
        ]
      : [
          [
            t('aero.radar.income', 'Income'),
            t('aero.radar.unestimated', 'No figures yet. Dig deeper to get them.')
          ]
        ]),
    [t('aero.radar.confidenceName', 'Confidence'), aeroRadarConfidenceLabel(t, card.confidence)],
    ...(card.potential ? [[t('aero.radar.potential', 'Potential'), card.potential]] : []),
    ...(card.effort ? [[t('aero.radar.effort', 'Effort'), card.effort]] : []),
    ...(card.next_step ? [[t('aero.radar.nextStep', 'Next step'), card.next_step]] : []),
    [
      t('aero.radar.heatWhy', 'Heat'),
      heat.estimated
        ? t(
            'aero.radar.heatFactors',
            '{{value0}} = value {{value1}} × speed {{value2}} × hours {{value3}} × capital {{value4}} × simplicity {{value5}} × evidence {{value6}} × decision {{value7}} × board {{value8}}',
            {
              value0: heat.heat.toFixed(0),
              value1: factor(heat.value),
              value2: factor(heat.speed),
              value3: factor(heat.hours),
              value4: factor(heat.capital),
              value5: factor(heat.complexity),
              value6: factor(heat.proof),
              value7: factor(heat.decision),
              value8: factor(heat.board)
            }
          )
        : heat.heat.toFixed(0)
    ]
  ]
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
      {facts.map(([name, value]) => (
        <div key={name} className="contents">
          <dt className="text-muted-foreground">{name}</dt>
          <dd className="min-w-0 break-words">{value}</dd>
        </div>
      ))}
    </dl>
  )
}

function Decision({
  card,
  controls
}: {
  card: AeroRadarCard
  controls: AeroRadarControls
}): React.JSX.Element {
  const t = useTranslate()
  const id = useId()
  const [note, setNote] = useState(card.note)
  const { busy, act } = controls
  const decide = (decision: AeroRadarDecision) =>
    void act(() => window.api.aeroRadar.decide({ id: card.id, decision, note }))
  const { pilot } = card
  const pilotWaits = pilot?.status === 'ready' && card.decision !== 'discard'
  const decidePilot = (decision: AeroRadarPilotDecision) =>
    void act(() => window.api.aeroRadar.decidePilot({ id: card.id, decision, note }))
  // A finding that was dug is not dug again only because it is released.
  const release = () =>
    decide(card.decision === 'deeper' && card.explored ? 'pending' : card.decision)
  const digWaits = card.decision === 'deeper' && !card.explored
  return (
    <section className="space-y-2 border-t border-border pt-3">
      <div className="space-y-1">
        <Label htmlFor={`${id}-note`}>{t('aero.radar.note', 'Your note (optional)')}</Label>
        <Textarea
          id={`${id}-note`}
          className="max-h-40 min-h-16"
          value={note}
          maxLength={AERO_RADAR_MAX_NOTE}
          disabled={busy}
          placeholder={t('aero.radar.notePlaceholder', 'What to look at, or why you drop it')}
          onChange={(event) => setNote(event.target.value)}
        />
      </div>
      {card.held && card.decision !== 'discard' && (
        <div className="flex flex-col items-start gap-2 text-xs">
          <p>
            {t(
              'aero.radar.import.held',
              'Imported from AeroFortress. Radar does not dig into it or review it until you decide.'
            )}
          </p>
          <Button size="xs" variant="outline" disabled={busy} onClick={release}>
            {t('aero.radar.import.release', 'Let Radar work on it')}
          </Button>
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        {pilotWaits && (
          <Button size="sm" disabled={busy} onClick={() => decidePilot('approved')}>
            {t('aero.radar.pilot.approve', 'Approve the pilot')}
          </Button>
        )}
        <Button
          size="sm"
          variant={pilotWaits ? 'outline' : 'default'}
          disabled={busy || digWaits}
          onClick={() => decide('deeper')}
        >
          {t('aero.radar.digDeeper', 'Dig deeper')}
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={busy || card.decision === 'project'}
          onClick={() => decide('project')}
        >
          {t('aero.radar.makeProject', 'Make it a project')}
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={busy || card.decision === 'park'}
          onClick={() => decide('park')}
        >
          {t('aero.radar.parkIt', 'Park')}
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={busy || card.decision === 'discard'}
          onClick={() => decide('discard')}
        >
          {t('aero.radar.discardIt', 'Discard')}
        </Button>
        {card.decision !== 'pending' && (
          <Button
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={() =>
              pilot?.status === 'approved' || pilot?.status === 'discarded'
                ? decidePilot('ready')
                : decide('pending')
            }
          >
            {t('aero.radar.reopen', 'Back to undecided')}
          </Button>
        )}
      </div>
    </section>
  )
}

/** One finding. Everything here came from the web through a model, so it is shown as plain text. */
export function AeroRadarFindingView({
  card,
  parent,
  deeper,
  state,
  controls,
  onBack,
  onOpen
}: {
  card: AeroRadarCard
  parent: AeroRadarCard | undefined
  deeper: readonly AeroRadarCard[]
  state: AeroRadarState
  controls: AeroRadarControls
  onBack: () => void
  onOpen: (id: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  const sources = card.sources.filter(({ url }) => isRadarUrl(url))
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <div className="border-b border-border p-2">
        <Button size="xs" variant="ghost" onClick={onBack}>
          <ArrowLeft className="size-4" />
          {t('aero.radar.back', 'Back')}
        </Button>
      </div>
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3 scrollbar-sleek">
        {controls.error && (
          <p role="alert" className="text-sm break-words text-destructive">
            {controls.error}
          </p>
        )}
        <h2 className="text-sm font-medium break-words">{card.title}</h2>
        <div className="flex flex-wrap gap-1">
          <Badge variant="compactOutline">{aeroRadarLensLabel(t, card.lens)}</Badge>
          <Badge variant="compactOutline">{aeroRadarDecisionLabel(t, card.decision)}</Badge>
          {card.explored && (
            <Badge variant="compactMuted">{t('aero.radar.explored', 'Already dug')}</Badge>
          )}
        </div>
        <p className="text-sm break-words whitespace-pre-wrap">{card.summary}</p>
        <Facts card={card} />
        {(card.pilot || card.board?.verdict === 'pilot') && (
          <AeroRadarPilot card={card} state={state} controls={controls} />
        )}
        <Decision key={`${card.id}:${card.decided_at}`} card={card} controls={controls} />
        {card.board && <AeroRadarBoardReview board={card.board} />}
        {sources.length > 0 && (
          <section className="space-y-1 border-t border-border pt-3">
            <h3 className="text-xs font-medium text-muted-foreground">
              {t('aero.radar.sources', 'Sources')}
            </h3>
            <ul>
              {[...new Map(sources.map((source) => [source.url, source])).values()].map(
                ({ title, url }) => (
                  <li key={url}>
                    <AeroNoteButton
                      onClick={() => openOwnedHttpLink(url, { sourceOwner: { kind: 'local' } })}
                    >
                      <span className="text-xs break-words">{title || url}</span>
                      <span className="text-2xs break-all text-muted-foreground">{url}</span>
                    </AeroNoteButton>
                  </li>
                )
              )}
            </ul>
          </section>
        )}
        {(parent || deeper.length > 0) && (
          <section className="space-y-1 border-t border-border pt-3">
            <h3 className="text-xs font-medium text-muted-foreground">
              {t('aero.radar.related', 'Found from here, and where this came from')}
            </h3>
            <ul>
              {[...(parent ? [parent] : []), ...deeper].map((related) => (
                <li key={related.id}>
                  <AeroNoteButton onClick={() => onOpen(related.id)}>
                    <span className="text-2xs text-muted-foreground">
                      {related === parent
                        ? t('aero.radar.parentOf', 'One level up')
                        : t('aero.radar.childOf', 'One level deeper')}
                    </span>
                    <span className="text-xs break-words">{related.title}</span>
                  </AeroNoteButton>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </div>
  )
}
