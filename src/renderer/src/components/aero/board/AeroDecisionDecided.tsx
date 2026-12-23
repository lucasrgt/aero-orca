import { Button } from '@/components/ui/button'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { uiDateTimeFormat } from '@/i18n/ui-intl-formatters'
import type { AeroDecidedItem } from '../../../../../shared/aero/aero-decisions'

function choiceText(t: Translate, item: AeroDecidedItem, format: (at: number) => string): string {
  const { kind, choice, until, status } = item.entry
  if (status !== undefined) {
    return t('aero.decisions.attempted', 'Chose: {{choice}}', { choice })
  }
  if (kind === 'credit') {
    return choice === 'approve' && until !== undefined
      ? t('aero.decisions.approvedUntil', 'Work block approved until {{time}}', {
          time: format(until)
        })
      : t('aero.decisions.denied', 'Work block denied for the day')
  }
  if (kind === 'question') {
    return t('aero.decisions.answered', 'Answered: {{answer}}', { answer: choice })
  }
  if (kind === 'suggestion') {
    const answers: Record<string, string> = {
      accept: t('aero.decisions.suggestionAccepted', 'Accepted the suggestion'),
      dismiss: t('aero.decisions.suggestionDismissed', 'Dismissed the suggestion'),
      restore: t('aero.decisions.suggestionRestored', 'Restored the suggestion')
    }
    return answers[choice] ?? choice
  }
  const deliveries: Record<string, string> = {
    merge: t('aero.decisions.merged', 'Merged the verified commit'),
    request_changes: t('aero.decisions.changesRequested', 'Requested changes'),
    discard: t('aero.decisions.discarded', 'Discarded the delivery')
  }
  return deliveries[choice] ?? choice
}

function refusalText(
  t: Translate,
  reason: Extract<AeroDecidedItem['reopen'], { allowed: false }>['reason']
) {
  switch (reason) {
    case 'reopened':
      return t('aero.decisions.alreadyReopened', 'Already reopened.')
    case 'not-applied':
      return t(
        'aero.decisions.cannotReopenUnapplied',
        'Not applied, so there is nothing to reopen.'
      )
    case 'merged':
      return t('aero.decisions.cannotReopenMerge', 'A merged delivery cannot be reopened.')
    case 'delivery-closed':
      return t(
        'aero.decisions.cannotReopenDelivery',
        'The PR was closed. Triage the card again to deliver it anew.'
      )
    case 'answered':
      return t(
        'aero.decisions.cannotReopenAnswer',
        'The answer is stored on the card and cannot be withdrawn here.'
      )
    case 'suggestion-dismissed':
      return t(
        'aero.decisions.restoreUnderDismissed',
        'You can restore it under Dismissed while its card is on the board.'
      )
    case 'suggestion-settled':
      return t(
        'aero.decisions.cannotReopenSuggestion',
        'The suggestion was settled on the card; edit the card to change it.'
      )
    case 'request-passed':
      return t(
        'aero.decisions.cannotReopenCredit',
        'This credit request has passed. A new one appears when credit is needed.'
      )
  }
}

/** A logged decision: what was chosen, when, the comment, and whether it can be reopened. */
export function AeroDecisionDecided({
  item,
  busy,
  onReopen
}: {
  item: AeroDecidedItem
  busy: boolean
  onReopen: (id: string) => Promise<void>
}): React.JSX.Element {
  const t = useTranslate(),
    dateTime = uiDateTimeFormat({ dateStyle: 'medium', timeStyle: 'short' })
  const { entry, reopen } = item
  return (
    <li className="space-y-1 border-b border-border py-3 text-xs" data-aero-decided={entry.id}>
      <p className="break-words text-sm font-medium">
        {entry.label ??
          (entry.kind === 'credit'
            ? t('aero.decisions.creditTitle', 'Credit for all authorized projects')
            : entry.ref)}
      </p>
      <p className="break-words">{choiceText(t, item, (at) => dateTime.format(at))}</p>
      {entry.status === 'pending' && (
        <p role="status" className="text-muted-foreground">
          {t(
            'aero.decisions.interrupted',
            'Started but not confirmed. Check the card: the app may have stopped while applying it.'
          )}
        </p>
      )}
      {entry.status === 'failed' && (
        <p role="status" className="break-words text-destructive">
          {t('aero.decisions.failed', 'Not applied: {{error}}', { error: entry.error ?? '' })}
        </p>
      )}
      <p className="text-muted-foreground">
        {t('aero.decisions.decidedAt', 'Decided {{time}}', {
          time: dateTime.format(Date.parse(entry.at))
        })}
        {entry.reopenedAt
          ? ` · ${t('aero.decisions.reopenedAt', 'Reopened {{time}}', {
              time: dateTime.format(Date.parse(entry.reopenedAt))
            })}`
          : ''}
      </p>
      {entry.comment && <p className="whitespace-pre-wrap break-words">{entry.comment}</p>}
      {reopen.allowed ? (
        <Button
          size="sm"
          variant="outline"
          disabled={busy}
          onClick={() => {
            void onReopen(entry.id)
          }}
        >
          {reopen.endsBlock
            ? t('aero.decisions.reopenEndsBlock', 'Reopen decision and end the work block')
            : t('aero.decisions.reopen', 'Reopen decision')}
        </Button>
      ) : (
        <p className="text-muted-foreground">{refusalText(t, reopen.reason)}</p>
      )}
    </li>
  )
}
