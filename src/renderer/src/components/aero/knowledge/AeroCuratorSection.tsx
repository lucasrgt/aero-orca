import { useId } from 'react'
import { Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { formatUiRelativeTimeFromDate } from '@/i18n/relative-time-format'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import type { AeroCuratorState } from '../../../../../shared/aero/aero-curator'
import { AeroCuratorProposalCard } from './AeroCuratorProposalCard'
import type { AeroCuratorControls } from './use-aero-curator'

function outcomeText(t: Translate, last: NonNullable<AeroCuratorState['last']>): string {
  switch (last.outcome) {
    case 'proposed':
      return t('aero.knowledge.curator.proposed', 'Found something to propose.')
    case 'nothing':
      return t('aero.knowledge.curator.nothing', 'Found nothing worth keeping.')
    case 'trivial':
      return t('aero.knowledge.curator.trivial', 'Skipped a short or unfinished turn.')
    case 'full':
      return t('aero.knowledge.curator.full', 'Paused: decide some of the waiting proposals first.')
    case 'stopped':
      return t('aero.knowledge.curator.stopped', 'Did not run: autonomy is stopped.')
    case 'no-grant':
      return t(
        'aero.knowledge.curator.noGrant',
        'Did not run: in the Autonomy tab, set “Personal authorization for this project” to “suggest” or higher.'
      )
    case 'usage':
      return t('aero.knowledge.curator.usage', 'Did not run to protect your credit: {{value0}}', {
        value0: last.detail
      })
    case 'off':
      return t('aero.knowledge.curator.off', 'Did not run: the curator was turned off.')
    case 'failed':
      return t('aero.knowledge.curator.failed', 'The last look failed: {{value0}}', {
        value0: last.detail
      })
  }
}

/** What the curator proposes from finished chat turns. Nothing here writes a note without a click. */
export function AeroCuratorSection({
  path,
  curator,
  onChanged
}: {
  path: string
  curator: AeroCuratorControls
  onChanged: () => Promise<void>
}): React.JSX.Element {
  const t = useTranslate()
  const id = useId()
  const { state, error, busy, act } = curator
  const looking = state?.running ?? false
  const decide = async (proposal: string, accept: boolean) => {
    const done = await act(() =>
      window.api.aeroKnowledge.decideProposal({ path, id: proposal, accept })
    )
    if (done && accept) {
      await onChanged()
    }
  }
  return (
    <section className="space-y-3" aria-label={t('aero.knowledge.curator.title', 'Curator')}>
      <div className="flex items-start gap-2">
        <Switch
          id={`${id}-on`}
          checked={state?.enabled ?? false}
          disabled={!state || busy}
          onCheckedChange={(enabled) =>
            void act(() => window.api.aeroKnowledge.setCurator({ path, enabled }))
          }
        />
        <div className="space-y-1">
          <Label variant="settings" htmlFor={`${id}-on`}>
            {t('aero.knowledge.curator.enable', 'Propose notes after each chat turn')}
          </Label>
          <p className="text-xs text-muted-foreground">
            {t(
              'aero.knowledge.curator.help',
              'Claude Haiku reads your last message and the answer, then proposes changes to the notes. Each look spends a little of your Claude credit. You accept or dismiss every proposal.'
            )}
          </p>
        </div>
      </div>
      <Button
        size="sm"
        variant="outline"
        disabled={!state || busy || looking}
        onClick={() => void act(() => window.api.aeroKnowledge.runCurator({ path }))}
      >
        {looking && <Loader2 className="size-4 animate-spin" />}
        {looking
          ? t('aero.knowledge.curator.looking', 'Reading the last turn…')
          : t('aero.knowledge.curator.runOnce', 'Review the last chat turn once')}
      </Button>
      {error && (
        <p role="alert" className="text-sm break-words text-destructive">
          {error}
        </p>
      )}
      {state?.last && !looking && (
        <p role="status" className="text-xs break-words text-muted-foreground">
          {formatUiRelativeTimeFromDate(state.last.at)} · {outcomeText(t, state.last)}
        </p>
      )}
      {state && state.cards.length > 0 && (
        <ul className="space-y-2">
          {state.cards.map((card) => (
            <AeroCuratorProposalCard
              key={card.id}
              card={card}
              busy={busy}
              onDecide={(accept) => void decide(card.id, accept)}
            />
          ))}
        </ul>
      )}
    </section>
  )
}
