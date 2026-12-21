import { useEffect, useState } from 'react'
import type React from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { SettingsGroup } from '../../settings/section-layout/SettingsGroup'
import { SettingsSwitchRow } from '../../settings/form-controls/SettingsFormControls'
import type { AeroQuickCaptureState } from '../../../../../shared/aero/aero-quick-capture'
import { AERO_QUICK_CAPTURE_ANCHOR } from './aero-quick-capture-search'

/** Settings > General: the AF system-wide capture shortcut. */
export function AeroQuickCaptureGroup(): React.JSX.Element {
  const t = useTranslate()
  const [state, setState] = useState<AeroQuickCaptureState>({ enabled: true, registered: true })
  useEffect(() => {
    let live = true
    void window.api.aeroQuickCapture.get().then((saved) => live && setState(saved))
    return () => {
      live = false
    }
  }, [])
  const keys = navigator.userAgent.includes('Mac') ? '⌘⇧K' : 'Ctrl+Shift+K'
  return (
    <SettingsGroup
      id={AERO_QUICK_CAPTURE_ANCHOR}
      title={t('aero.quickCapture.title', 'Quick capture')}
    >
      <SettingsSwitchRow
        label={t('aero.quickCapture.enable', '{{keys}} from anywhere', { keys })}
        description={
          state.enabled && !state.registered
            ? t(
                'aero.quickCapture.taken',
                'Another app holds {{keys}}, so the shortcut is off until it lets go.',
                { keys }
              )
            : t(
                'aero.quickCapture.enableDescription',
                'Opens a capture line in Aero from any app; Enter files it on the Inbox board of the selected project.'
              )
        }
        checked={state.enabled}
        onChange={() => {
          const before = state
          setState({ ...before, enabled: !before.enabled })
          void window.api.aeroQuickCapture
            .setEnabled(!before.enabled)
            .then(setState)
            .catch(() => setState(before))
        }}
      />
    </SettingsGroup>
  )
}
