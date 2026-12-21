import { useSyncExternalStore } from 'react'
import type React from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { SettingsGroup } from '../../settings/section-layout/SettingsGroup'
import { SettingsSwitchRow } from '../../settings/form-controls/SettingsFormControls'
import { AERO_SESSION_STRIP_ANCHOR } from './aero-session-strip-search'
import {
  readAeroSessionStripEnabled,
  setAeroSessionStripEnabled,
  subscribeAeroSessionStrip
} from './aero-session-strip-setting'

/** Settings > General: the AF strip of agent tabs across projects. */
export function AeroSessionStripGroup(): React.JSX.Element {
  const t = useTranslate()
  const enabled = useSyncExternalStore(subscribeAeroSessionStrip, readAeroSessionStripEnabled)
  return (
    <SettingsGroup
      id={AERO_SESSION_STRIP_ANCHOR}
      title={t('aero.sessionStrip.title', 'Agent tabs across projects')}
    >
      <SettingsSwitchRow
        label={t('aero.sessionStrip.enable', 'Show the agent tab strip')}
        description={t(
          'aero.sessionStrip.enableDescription',
          'Every agent of every project as a tab above the workspace, with its state; click one to jump to it.'
        )}
        checked={enabled}
        onChange={() => setAeroSessionStripEnabled(!enabled)}
      />
    </SettingsGroup>
  )
}
