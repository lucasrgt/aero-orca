import { useState } from 'react'
import type React from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { SettingsGroup } from '../../settings/section-layout/SettingsGroup'
import { SettingsRow } from '../../settings/form-controls/SettingsFormControls'
import type { AeroStateImportPlan } from '../../../../../shared/aero/state-transfer/aero-state-file'
import { AeroStateImportDialog } from './AeroStateImportDialog'
import { AERO_STATE_ANCHOR } from './aero-state-search'
import { aeroStateFailureText } from './aero-state-text'
import { readAeroWindowSettings } from './aero-state-window-settings'

/** Settings > General: carries the fork's own state to a file and back. */
export function AeroStateGroup({ onImported }: { onImported: () => void }): React.JSX.Element {
  const t = useTranslate()
  const [busy, setBusy] = useState(false)
  const [plan, setPlan] = useState<AeroStateImportPlan | null>(null)

  const exportState = async (): Promise<void> => {
    setBusy(true)
    try {
      const saved = await window.api.aeroState.exportState(readAeroWindowSettings())
      if (saved) {
        toast.success(t('aero.state.exported', 'Saved to {{path}}', { path: saved.path }), {
          description:
            saved.leftOut > 0
              ? t(
                  'aero.state.leftOut',
                  '{{count}} scheduled messages look like they hold a password or token, so they were left out.',
                  {
                    count: saved.leftOut,
                    defaultValue_one:
                      '{{count}} scheduled message looks like it holds a password or token, so it was left out.'
                  }
                )
              : undefined
        })
      }
    } catch (error) {
      console.error('Failed to export the Aero state:', error)
      toast.error(t('aero.state.exportFailed', 'The Aero state could not be exported.'))
    }
    setBusy(false)
  }

  const chooseImport = async (): Promise<void> => {
    setBusy(true)
    try {
      const chosen = await window.api.aeroState.chooseImport(readAeroWindowSettings())
      if (chosen && 'failure' in chosen) {
        toast.error(aeroStateFailureText(chosen.failure, t))
      } else {
        setPlan(chosen)
      }
    } catch (error) {
      console.error('Failed to read the Aero state file:', error)
      toast.error(aeroStateFailureText('unreadable', t))
    }
    setBusy(false)
  }

  return (
    <SettingsGroup id={AERO_STATE_ANCHOR} title={t('aero.state.title', 'Export and import')}>
      <SettingsRow
        label={t('aero.state.exportLabel', 'Export Aero state')}
        description={t(
          'aero.state.exportDescription',
          'Aero’s own settings, Autopilot authorizations and budgets, external board folders and scheduled messages, in one file. It lists your project paths and where the external folders are. Accounts and Orca’s own settings are not in it, and messages that look like they hold a password or token are left out.'
        )}
        control={
          <Button variant="outline" size="sm" disabled={busy} onClick={() => void exportState()}>
            {t('aero.state.export', 'Export…')}
          </Button>
        }
      />
      <SettingsRow
        label={t('aero.state.importLabel', 'Import Aero state')}
        description={t(
          'aero.state.importDescription',
          'Shows every change before making it and backs up what it replaces. It never lets Aero do more on its own than now.'
        )}
        control={
          <Button variant="outline" size="sm" disabled={busy} onClick={() => void chooseImport()}>
            {t('aero.state.import', 'Import…')}
          </Button>
        }
      />
      {plan ? (
        <AeroStateImportDialog
          key={plan.id}
          initialPlan={plan}
          onClose={() => setPlan(null)}
          onImported={onImported}
        />
      ) : null}
    </SettingsGroup>
  )
}
