import { useTranslate } from '@/i18n/use-translate'
import type { AeroCardTriage } from './aero-card-triage-store'

/** Why an answered card has no new verdict yet; nothing when it was triaged again. */
export function AeroRetriageNotice({
  triage
}: {
  triage: AeroCardTriage
}): React.JSX.Element | null {
  const t = useTranslate()
  switch (triage.afterAnswer) {
    case undefined:
      return null
    case 'failed':
      return (
        <p role="alert" className="break-words text-sm text-destructive">
          {t(
            'aero.kanban.retriageFailed',
            'Your answer was saved, but the card could not be triaged again: {{error}}',
            { error: triage.error }
          )}
        </p>
      )
    case 'stopped':
      return (
        <p role="status" className="text-xs text-muted-foreground">
          {t(
            'aero.kanban.retriageStopped',
            'Your answer was saved. Autonomy is stopped, so the card was not triaged again.'
          )}
        </p>
      )
    case 'no-judge':
      return (
        <p role="status" className="text-xs text-muted-foreground">
          {t(
            'aero.kanban.retriageNoJudge',
            'Your answer was saved. No judge is configured, so the card was not triaged again.'
          )}
        </p>
      )
    case 'not-granted':
      return (
        <p role="status" className="text-xs text-muted-foreground">
          {t(
            'aero.kanban.retriageNotGranted',
            'Your answer was saved. Use Triage again on the card for a new verdict, or set this project to Suggest or higher in the Autonomy tab to have it done after your last answer.'
          )}
        </p>
      )
  }
}
