import { useState } from 'react'
import type React from 'react'
import { ArrowRight } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { DialogCancel, DialogError, DialogWarning } from '@/components/ui/dialog-parts'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { AeroAutonomyLevel } from '../../../../../shared/aero/aero-autonomy-control'
import type {
  AeroStateChange,
  AeroStateImportPlan
} from '../../../../../shared/aero/state-transfer/aero-state-file'
import { aeroStateChangeLine, aeroStateSkipText } from './aero-state-text'
import { readAeroWindowSettings, writeAeroWindowSettings } from './aero-state-window-settings'

const levels = AeroAutonomyLevel.options

/** A grant that newly lets Autopilot work here, or lets it go further than now. */
function widensAutonomy(change: AeroStateChange): boolean {
  return (
    change.area === 'grant' &&
    levels.indexOf(change.after) >= levels.indexOf('pr') &&
    levels.indexOf(change.after) > levels.indexOf(change.before)
  )
}

/** Every change an import would make; only its own button makes them. */
export function AeroStateImportDialog({
  initialPlan,
  onClose,
  onImported
}: {
  initialPlan: AeroStateImportPlan
  onClose: () => void
  onImported: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const locale = useIntlLocale()
  const [plan, setPlan] = useState(initialPlan)
  const [busy, setBusy] = useState(false)
  // An import that failed or stopped is used up; the file has to be chosen again.
  const [spent, setSpent] = useState(false)
  const [notice, setNotice] = useState<{ error: boolean; text: string } | null>(null)
  const widened = plan.changes.filter(widensAutonomy).length

  const apply = async (): Promise<void> => {
    setBusy(true)
    setNotice(null)
    try {
      const result = await window.api.aeroState.applyImport(plan.id, readAeroWindowSettings())
      if (result.status === 'applied') {
        writeAeroWindowSettings(result.window)
        toast.success(t('aero.state.imported', 'Aero state imported'), {
          description: t('aero.state.backupAt', 'What it replaced was saved in {{path}}', {
            path: result.backup
          })
        })
        onImported()
        onClose()
      } else if (result.status === 'changed') {
        setPlan(result.plan)
        setNotice({
          error: false,
          text: t(
            'aero.state.changed',
            'Something changed since you opened this list, so nothing was imported. Review it again.'
          )
        })
      } else {
        setSpent(true)
        setNotice({
          error: true,
          text:
            result.status === 'no-backup'
              ? t(
                  'aero.state.noBackup',
                  'The current state could not be backed up, so nothing was imported.'
                )
              : t(
                  'aero.state.partial',
                  'The import stopped partway. Import {{path}} to go back to the state before it.',
                  { path: result.backup }
                )
        })
        if (result.status === 'partial') {
          onImported()
        }
      }
    } catch (error) {
      console.error('Failed to import the Aero state:', error)
      setSpent(true)
      setNotice({ error: true, text: t('aero.state.importFailed', 'Nothing was imported.') })
    }
    setBusy(false)
  }

  return (
    <Dialog open onOpenChange={(next) => (next ? undefined : onClose())}>
      <DialogContent size="form" busy={busy}>
        <DialogHeader>
          <DialogTitle>{t('aero.state.importTitle', 'Import Aero state')}</DialogTitle>
          <DialogDescription>
            {plan.changes.length > 0
              ? t(
                  'aero.state.importExplain',
                  'Exported on {{when}}. This is everything it changes; the current state is backed up first.',
                  { when: new Date(plan.exportedAt).toLocaleString(locale) }
                )
              : t(
                  'aero.state.importNothing',
                  'Exported on {{when}}. Nothing in it differs from the current state.',
                  { when: new Date(plan.exportedAt).toLocaleString(locale) }
                )}
          </DialogDescription>
        </DialogHeader>
        {plan.changes.length > 0 ? (
          <ul className="scrollbar-sleek max-h-72 divide-y divide-border overflow-y-auto rounded-lg border border-border">
            {plan.changes.map((change, index) => {
              const line = aeroStateChangeLine(change, t, locale)
              return (
                <li key={index} className="space-y-0.5 px-3 py-2 text-[13px]">
                  <div className="flex flex-wrap items-center justify-between gap-x-3">
                    <span>{line.label}</span>
                    <span className="flex items-center gap-1.5 text-muted-foreground">
                      {line.before === undefined ? null : (
                        <>
                          {line.before}
                          <ArrowRight
                            className="size-3.5"
                            aria-label={t('aero.state.becomes', 'becomes')}
                          />
                        </>
                      )}
                      <span className="text-foreground">{line.after}</span>
                    </span>
                  </div>
                  {line.subject ? (
                    <div className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
                      {line.subject}
                    </div>
                  ) : null}
                </li>
              )
            })}
          </ul>
        ) : null}
        {plan.skipped.length > 0 ? (
          <div className="space-y-1 text-xs text-muted-foreground">
            <div>{t('aero.state.skipped', 'Left out:')}</div>
            <ul className="scrollbar-sleek max-h-24 list-disc overflow-y-auto pl-4">
              {plan.skipped.map((skip, index) => (
                <li key={index} className="[overflow-wrap:anywhere]">
                  {skip.subject}: {aeroStateSkipText(skip, t)}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        {widened > 0 ? (
          <DialogWarning>
            {t(
              'aero.state.widens',
              'This lets Autopilot do more on its own in {{count}} projects.',
              {
                count: widened,
                defaultValue_one: 'This lets Autopilot do more on its own in {{count}} project.'
              }
            )}
          </DialogWarning>
        ) : null}
        {notice?.error ? <DialogError>{notice.text}</DialogError> : null}
        {notice && !notice.error ? <DialogWarning>{notice.text}</DialogWarning> : null}
        <DialogFooter>
          <DialogCancel>
            {plan.changes.length > 0 && !spent ? undefined : t('aero.state.close', 'Close')}
          </DialogCancel>
          {plan.changes.length > 0 ? (
            <Button type="button" size="sm" disabled={busy || spent} onClick={() => void apply()}>
              {t('aero.state.confirm', 'Back up and import')}
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
