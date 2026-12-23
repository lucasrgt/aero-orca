import { Button } from '@/components/ui/button'
import { uiDateTimeFormat } from '@/i18n/ui-intl-formatters'
import { useTranslate } from '@/i18n/use-translate'
import type {
  AeroDecisionInput,
  AeroDismissedSuggestion
} from '../../../../../shared/aero/aero-decisions'
import { visibleAeroText } from '../../../../../shared/aero/aero-facts'

/** Suggestions the owner said no to. Restore only puts one back among the pending decisions. */
export function AeroDismissedSuggestions({
  dismissed,
  busy,
  onDecide
}: {
  dismissed: readonly AeroDismissedSuggestion[]
  busy: boolean
  onDecide: (decision: AeroDecisionInput) => Promise<void>
}): React.JSX.Element {
  const t = useTranslate()
  const day = uiDateTimeFormat({ dateStyle: 'medium' })
  if (dismissed.length === 0) {
    return (
      <p className="text-xs text-muted-foreground">
        {t('aero.decisions.noneDismissed', 'No dismissed suggestions on the boards.')}
      </p>
    )
  }
  return (
    <>
      <p className="text-xs text-muted-foreground">
        {t(
          'aero.decisions.dismissedHelp',
          'Restore puts a suggestion back under Pending and lets its source be suggested again. It is not triaged or run until you read and accept it there.'
        )}
      </p>
      <ul>
        {dismissed.map(({ board, boardName, card, reason, source, at }) => {
          const title = visibleAeroText(card.title)
          const when = Date.parse(at)
          return (
            <li
              key={`${board}/${card.id}`}
              className="space-y-1 border-b border-border py-3 text-xs"
            >
              <p className="break-words text-sm font-medium">{`${boardName} · ${title}`}</p>
              {reason && (
                <p className="whitespace-pre-wrap break-words">{visibleAeroText(reason)}</p>
              )}
              <p className="break-all text-muted-foreground">
                {source
                  ? t('aero.decisions.dismissedSource', 'Source: {{source}}', {
                      source: visibleAeroText(source)
                    })
                  : t('aero.decisions.dismissedNoSource', 'Names no source')}
              </p>
              {!Number.isNaN(when) && (
                <p className="text-muted-foreground">
                  {t('aero.decisions.dismissedAt', 'Dismissed {{time}}', {
                    time: day.format(when)
                  })}
                </p>
              )}
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                aria-label={t('aero.decisions.restoreNamed', 'Restore “{{title}}”', { title })}
                onClick={() => {
                  void onDecide({
                    kind: 'suggestion',
                    board,
                    card: card.id,
                    action: 'restore',
                    source,
                    comment: ''
                  })
                }}
              >
                {t('aero.decisions.restore', 'Restore suggestion')}
              </Button>
            </li>
          )
        })}
      </ul>
    </>
  )
}
