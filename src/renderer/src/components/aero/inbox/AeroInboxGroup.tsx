import { useEffect, useState } from 'react'
import type React from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { SettingsGroup } from '../../settings/section-layout/SettingsGroup'
import { SettingsSwitchRow } from '../../settings/form-controls/SettingsFormControls'
import { AERO_INBOX_ANCHOR } from './aero-inbox-search'

/** Settings > General: whether a new note also raises an operating system notification. */
export function AeroInboxGroup(): React.JSX.Element {
  const t = useTranslate()
  const [enabled, setEnabled] = useState(false)
  useEffect(() => {
    let live = true
    void window.api.aeroInbox
      .systemNotices()
      .then((saved) => live && setEnabled(saved))
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [])
  return (
    <SettingsGroup id={AERO_INBOX_ANCHOR} title={t('aero.inbox.title', 'Notes from agents')}>
      <SettingsSwitchRow
        label={t('aero.inbox.system', 'System notification for new notes')}
        description={t(
          'aero.inbox.systemDescription',
          'Notes always wait behind the bell in Aero boards. On, a new one also notifies you while Aero Orca is in the background, if notifications are on. Low priority notes never do.'
        )}
        checked={enabled}
        onChange={() => {
          setEnabled(!enabled)
          void window.api.aeroInbox
            .setSystemNotices(!enabled)
            .then(setEnabled)
            .catch(() => setEnabled(enabled))
        }}
      />
    </SettingsGroup>
  )
}
