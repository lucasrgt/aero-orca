import { useCallback, useId, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { uiDateTimeFormat } from '@/i18n/ui-intl-formatters'
import { useTranslate } from '@/i18n/use-translate'
import type { AeroIssueImportResult } from '../../../../../shared/aero/intake/aero-intake-panel'
import { aeroSuggestLastLine, aeroSuggestStateLine } from './aero-suggest-state-line'
import { useAeroPolledStatus } from './use-aero-polled-status'

/** Where new cards come from: Autopilot's daily look, and the labelled GitHub issues on a click. */
export function AeroIntakeControl({ path }: { path: string }): React.JSX.Element {
  const t = useTranslate(),
    id = useId()
  const { status, saving, error, run, save } = useAeroPolledStatus(
    useCallback(() => window.api.aeroAutonomy.intake({ path }), [path])
  )
  const [imported, setImported] = useState<AeroIssueImportResult | null>(null)
  const importIssues = () =>
    void run(async () => {
      setImported(null)
      setImported(await window.api.aeroAutonomy.importIssues({ path }))
    })
  return (
    <div className="space-y-2 rounded-md border border-border p-2">
      <div className="flex items-center justify-between gap-2">
        <Label htmlFor={`${id}-switch`} variant="dialog-field">
          {t('aero.intake.title', 'Suggest cards once a day')}
        </Label>
        <Switch
          id={`${id}-switch`}
          aria-describedby={`${id}-state`}
          checked={status?.enabled ?? false}
          disabled={!status || saving}
          onCheckedChange={(enabled) =>
            void save(() => window.api.aeroAutonomy.setSuggestions({ path, enabled }))
          }
        />
      </div>
      <p id={`${id}-state`} role="status" className="break-words text-xs">
        {status
          ? aeroSuggestStateLine(t, status.reason)
          : t('aero.intake.reading', 'Reading the suggestions…')}
      </p>
      <p className="text-xs text-muted-foreground">
        {t(
          'aero.intake.explain',
          'Uses a little of your Claude quota. It reads trusted GitHub issues, what past runs left for later, TODO comments and the README, and writes nothing but suggested cards. None is triaged or run before you accept it.'
        )}
      </p>
      {status?.last && (
        <p className="break-words text-xs text-muted-foreground">
          {aeroSuggestLastLine(
            t,
            status.last,
            uiDateTimeFormat({ dateStyle: 'short', timeStyle: 'short' }).format(
              new Date(status.last.at)
            )
          )}
        </p>
      )}
      {status?.github.listed && (
        <Button
          size="sm"
          variant="outline"
          className="h-auto max-w-full text-left whitespace-normal [overflow-wrap:anywhere]"
          disabled={saving}
          onClick={importIssues}
        >
          {t('aero.intake.import', 'Import issues labelled “{{label}}”', {
            label: status.github.label
          })}
        </Button>
      )}
      {imported && <AeroImportResult result={imported} />}
      {error && (
        <p role="alert" className="break-words text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  )
}

function AeroImportResult({ result }: { result: AeroIssueImportResult }): React.JSX.Element {
  const t = useTranslate()
  const { repository, created, known, untrusted, truncated } = result
  return (
    <div role="status" className="space-y-1 break-words text-xs">
      <p>
        {t(
          'aero.intake.imported',
          '{{repository}}: {{created}} new to accept or dismiss, {{known}} already known.',
          { repository, created, known }
        )}
      </p>
      {untrusted.length > 0 && (
        <p>
          {t(
            'aero.intake.untrusted',
            'Left out, because the policy does not trust who opened them: {{issues}}',
            {
              issues: untrusted
                .map(({ number, author }) => `#${number} (${author || '?'})`)
                .join(', ')
            }
          )}
        </p>
      )}
      {truncated && (
        <p>
          {t(
            'aero.intake.truncated',
            'GitHub may have more. Remove the label from the issues you already have and import again.'
          )}
        </p>
      )}
    </div>
  )
}
