import { useSyncExternalStore } from 'react'
import type React from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { SettingsGroup } from '../../settings/section-layout/SettingsGroup'
import { SettingsSwitchRow } from '../../settings/form-controls/SettingsFormControls'
import { AERO_SESSION_STRIP_ANCHOR } from './aero-session-strip-search'
import { aeroSessionStripEnabled, aeroSessionStripShowsIdle } from './aero-session-strip-setting'

/** Settings > General: the AF strip of agent tabs across projects. */
export function AeroSessionStripGroup(): React.JSX.Element {
  const t = useTranslate()
  const enabled = useSyncExternalStore(
    aeroSessionStripEnabled.subscribe,
    aeroSessionStripEnabled.read
  )
  const idle = useSyncExternalStore(
    aeroSessionStripShowsIdle.subscribe,
    aeroSessionStripShowsIdle.read
  )
  return (
    <SettingsGroup
      id={AERO_SESSION_STRIP_ANCHOR}
      title={t('aero.sessionStrip.title', 'Agent tabs across projects')}
    >
      <SettingsSwitchRow
        label={t('aero.sessionStrip.enable', 'Show the agent tab strip')}
        description={t(
          'aero.sessionStrip.enableDescription',
          'Agents running or waiting for you in any project, as tabs above the workspace; click one to jump to it. Right-click a tab to keep it there while it is idle.'
        )}
        checked={enabled}
        onChange={() => aeroSessionStripEnabled.write(!enabled)}
      />
      {enabled ? (
        <SettingsSwitchRow
          label={t('aero.sessionStrip.showIdle', 'Show idle agents too')}
          description={t(
            'aero.sessionStrip.showIdleDescription',
            'Lists every open agent, not only the ones running, waiting or kept.'
          )}
          checked={idle}
          onChange={() => aeroSessionStripShowsIdle.write(!idle)}
        />
      ) : null}
    </SettingsGroup>
  )
}
