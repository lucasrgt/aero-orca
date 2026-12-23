import { useCallback, useId } from 'react'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { uiDateTimeFormat } from '@/i18n/ui-intl-formatters'
import { useTranslate } from '@/i18n/use-translate'
import {
  aeroReportLines,
  aeroReportNotes
} from '../../../../../shared/aero/intake/aero-daily-report'
import { useAeroPolledStatus } from './use-aero-polled-status'

/** What Autopilot did since the last report and what waits, live, with when the next one is sent. */
export function AeroDailyReport({ path }: { path: string }): React.JSX.Element {
  const t = useTranslate(),
    id = useId()
  const { status, saving, error, save } = useAeroPolledStatus(
    useCallback(() => window.api.aeroAutonomy.report({ path }), [path])
  )
  const change = (next: { enabled?: boolean; time?: string }) => {
    if (status) {
      const { enabled, time } = { ...status, ...next }
      void save(() => window.api.aeroAutonomy.setReport({ path, enabled, time }))
    }
  }
  const lines = status ? aeroReportLines(t, status.report) : []
  const notes = status ? aeroReportNotes(t, status.report) : []
  return (
    <div className="space-y-2 rounded-md border border-border p-2">
      <div className="flex items-center justify-between gap-2">
        <Label htmlFor={`${id}-switch`} variant="dialog-field">
          {t('aero.report.title', 'Daily report')}
        </Label>
        <Switch
          id={`${id}-switch`}
          checked={status?.enabled ?? false}
          disabled={!status || saving}
          onCheckedChange={(enabled) => change({ enabled })}
        />
      </div>
      {status?.enabled && (
        <div className="flex items-center justify-between gap-2">
          <Label htmlFor={`${id}-time`} variant="settings">
            {t('aero.report.time', 'Every day at')}
          </Label>
          <Input
            key={status.time}
            id={`${id}-time`}
            type="time"
            className="w-28"
            defaultValue={status.time}
            disabled={saving}
            onBlur={(event) => {
              const time = event.target.value
              if (time && time !== status.time) {
                change({ time })
              }
            }}
          />
        </div>
      )}
      <p className="text-xs text-muted-foreground">
        {t(
          'aero.report.explain',
          'One time for all your authorized projects. It goes to the agents’ inbox of each project that has news or something waiting for you, and uses no Claude quota.'
        )}
      </p>
      {status && (
        <div className="space-y-1 text-xs">
          <p className="font-medium">
            {t('aero.report.since', 'Since {{when}}', {
              when: uiDateTimeFormat({ dateStyle: 'short', timeStyle: 'short' }).format(
                status.report.since
              )
            })}
          </p>
          {lines.length === 0 ? (
            <p>{t('aero.report.nothing', 'Nothing new, and nothing waits for you.')}</p>
          ) : (
            <ul className="space-y-1">
              {lines.map(({ kind, waiting, text }) => (
                <li
                  key={kind}
                  className={
                    waiting
                      ? '[overflow-wrap:anywhere]'
                      : 'text-muted-foreground [overflow-wrap:anywhere]'
                  }
                >
                  {text}
                </li>
              ))}
            </ul>
          )}
          {notes.map((note) => (
            <p key={note} className="text-muted-foreground">
              {note}
            </p>
          ))}
        </div>
      )}
      {error && (
        <p role="alert" className="break-words text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  )
}
