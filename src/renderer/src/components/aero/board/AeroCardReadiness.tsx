import { useEffect, useRef } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { AeroRetriageNotice } from './AeroRetriageNotice'
import { triageAeroCard, useAeroCardTriage } from './aero-card-triage-store'
import type { AeroKanbanPanelCard } from '../../../../../shared/aero/aero-kanban-panel'

type Readiness = NonNullable<AeroKanbanPanelCard['readiness']>

function useVerdictLabel(): (verdict: string) => string {
  const t = useTranslate()
  return (verdict) => {
    switch (verdict) {
      case 'ready':
        return t('aero.kanban.verdictReady', 'Ready')
      case 'ready-with-plan-gate':
        return t('aero.kanban.verdictPlanGate', 'Ready with plan approval')
      case 'needs-clarification':
        return t('aero.kanban.verdictClarify', 'Needs clarification')
      case 'human':
        return t('aero.kanban.verdictHuman', 'Needs a human')
      case 'split':
        return t('aero.kanban.verdictSplit', 'Split into smaller cards')
      default:
        return verdict
    }
  }
}

function useRiskLabel(): (risk: string) => string {
  const t = useTranslate()
  return (risk) => {
    switch (risk) {
      case 'low':
        return t('aero.kanban.riskLow', 'low')
      case 'high':
        return t('aero.kanban.riskHigh', 'high')
      default:
        return t('aero.kanban.riskMedium', 'medium')
    }
  }
}

function useCheckLabels(): string[] {
  const t = useTranslate()
  return [
    t(
      'aero.kanban.triageCheck1',
      'The outcome is stated in one or two sentences, with no open question.'
    ),
    t(
      'aero.kanban.triageCheck2',
      'A verifiable acceptance check exists; a bug has repro steps and the expected result.'
    ),
    t('aero.kanban.triageCheck3', 'The scope is bounded and fits in 90 minutes or less.'),
    t(
      'aero.kanban.triageCheck4',
      'No secret, third-party access, design decision or other team is needed.'
    ),
    t('aero.kanban.triageCheck5', 'The build and test commands are known.'),
    t(
      'aero.kanban.triageCheck6',
      'There is one interpretation, and it is not an architecture or product decision.'
    ),
    t('aero.kanban.triageCheck7', 'The blast radius and deploy impact are known.'),
    t('aero.kanban.triageCheck8', 'A bug can get a regression test; other work passes.')
  ]
}

/** The card's readiness and the Triage button, which asks the user's configured judge. */
export function AeroCardReadiness({
  path,
  board,
  card,
  onChanged
}: {
  path: string
  board: string
  card: AeroKanbanPanelCard
  onChanged: () => Promise<void>
}): React.JSX.Element {
  const t = useTranslate()
  const verdictLabel = useVerdictLabel()
  const riskLabel = useRiskLabel()
  const checkLabels = useCheckLabels()
  const alive = useRef(true)
  const target = { path, board, card: card.id }
  const state = useAeroCardTriage(target)
  const { busy } = state

  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  async function triage(split = false) {
    await triageAeroCard(target, split)
    if (alive.current) {
      await onChanged()
    }
  }

  const readiness: Readiness | undefined = card.readiness
  const failed = readiness
    ? checkLabels.filter((_, index) => readiness.checks[index] === false)
    : []
  return (
    <section className="space-y-2 border-t border-border pt-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h4 className="text-sm font-medium">{t('aero.kanban.readiness', 'Readiness')}</h4>
          {readiness && (
            <Badge variant={readiness.stale ? 'outline' : 'secondary'}>
              {t('aero.kanban.readinessScore', '{{verdict}} · {{score}}/8', {
                verdict: verdictLabel(readiness.verdict),
                score: readiness.score
              })}
            </Badge>
          )}
        </div>
        <Button
          size="sm"
          variant="outline"
          disabled={busy || card.suggested === true}
          onClick={() => void triage()}
        >
          {busy
            ? t('aero.kanban.triaging', 'Triaging…')
            : readiness
              ? t('aero.kanban.triageAgain', 'Triage again')
              : t('aero.kanban.triage', 'Triage')}
        </Button>
      </div>
      {card.suggested === true && (
        <p className="text-xs text-muted-foreground">
          {t(
            'aero.kanban.suggestedNotTriaged',
            'A suggestion: accept it from the Autonomy tab to triage and run it.'
          )}
        </p>
      )}
      {!readiness && !busy && card.suggested !== true && (
        <p className="text-xs text-muted-foreground">
          {t(
            'aero.kanban.notTriaged',
            'Not triaged. Triage asks your configured judge to check the card against the Definition of Ready and propose a spec.'
          )}
        </p>
      )}
      {busy && (
        <p className="text-xs text-muted-foreground">
          {t(
            'aero.kanban.triageWait',
            'The judge is reading the card. This can take a few minutes.'
          )}
        </p>
      )}
      {readiness?.stale && (
        <p className="text-xs text-muted-foreground">
          {t(
            'aero.kanban.staleReadiness',
            'The card changed after this triage. Triage it again for a current verdict.'
          )}
        </p>
      )}
      {readiness && (
        <p className="text-xs text-muted-foreground">
          {t('aero.kanban.riskEstimate', 'Risk {{risk}} · about {{minutes}} min', {
            risk: riskLabel(readiness.risk),
            minutes: readiness.estimateMin
          })}
        </p>
      )}
      {failed.length > 0 && (
        <ul className="list-disc space-y-1 pl-4 text-xs">
          {failed.map((label) => (
            <li key={label}>{label}</li>
          ))}
        </ul>
      )}
      {readiness?.splitSuggested && (
        <div className="space-y-2">
          <p className="text-xs text-muted-foreground">
            {t(
              'aero.kanban.splitHelp',
              'The triage found this card too big for one run. Splitting asks the judge again and adds the pieces to the first column; this card stays and keeps its links.'
            )}
          </p>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void triage(true)}>
            {t('aero.kanban.splitCard', 'Split into cards')}
          </Button>
        </div>
      )}
      <AeroRetriageNotice triage={state} />
      {state.error && !state.afterAnswer && (
        <p role="alert" className="break-words text-sm text-destructive">
          {state.error}
        </p>
      )}
    </section>
  )
}
