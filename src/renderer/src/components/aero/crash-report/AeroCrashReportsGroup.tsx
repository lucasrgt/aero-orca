import { useEffect, useState } from 'react'
import type React from 'react'
import { Button } from '@/components/ui/button'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { SettingsGroup } from '../../settings/section-layout/SettingsGroup'
import { SettingsRow } from '../../settings/form-controls/SettingsFormControls'
import { formatSummary } from '../../crash-report/crash-report-dialog-copy'
import type { CrashReportRecord } from '../../../../../shared/crash-reporting/crash-reporting'
import { AeroCrashIssueDialog } from './AeroCrashIssueDialog'
import { AERO_CRASH_REPORTS_ANCHOR } from './aero-crash-reports-search'

/** Settings > General: the last crash saved on this computer and, by a click, its GitHub issue. */
export function AeroCrashReportsGroup(): React.JSX.Element {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const [report, setReport] = useState<CrashReportRecord | null>(null)
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading')
  const [open, setOpen] = useState(false)
  useEffect(() => {
    let live = true
    void window.api.aeroCrash
      .latest()
      .then((latest) => {
        if (live) {
          setReport(latest)
          setState('ready')
        }
      })
      .catch(() => live && setState('failed'))
    return () => {
      live = false
    }
  }, [])

  const description = (): string => {
    if (state === 'failed') {
      return t('aero.crash.unreadable', 'The saved crash reports could not be read.')
    }
    if (report) {
      return `${formatSummary(report, t)} · ${new Date(report.createdAt).toLocaleString(intlLocale)}`
    }
    return state === 'loading'
      ? t('aero.crash.checking', 'Checking for crash reports…')
      : t('aero.crash.none', 'No crash has been recorded on this computer.')
  }

  return (
    <SettingsGroup
      id={AERO_CRASH_REPORTS_ANCHOR}
      title={t('aero.crash.title', 'Crash reports')}
      description={t(
        'aero.crash.groupDescription',
        'Saved only on this computer. Nothing is sent until you open an issue from the report.'
      )}
    >
      <SettingsRow
        label={t('aero.crash.latest', 'Latest crash')}
        description={description()}
        control={
          report ? (
            <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
              {t('aero.crash.view', 'View report')}
            </Button>
          ) : null
        }
      />
      {open ? (
        <AeroCrashIssueDialog
          open
          report={report}
          loading={false}
          onOpenChange={setOpen}
          onReportChange={setReport}
        />
      ) : null}
    </SettingsGroup>
  )
}
