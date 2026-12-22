import { useEffect, useState } from 'react'
import type React from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { SettingsGroup } from '../../settings/section-layout/SettingsGroup'
import { SettingsSwitchRow } from '../../settings/form-controls/SettingsFormControls'
import { AERO_LOOPS_ANCHOR } from './aero-loops-search'

/** Settings > General: context rotation for `/repeat` loops. */
export function AeroLoopsGroup(): React.JSX.Element {
  const t = useTranslate()
  const [rotation, setRotation] = useState(false)
  useEffect(() => {
    let live = true
    void window.api.aeroLoops
      .rotation()
      .then((saved) => live && setRotation(saved))
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [])
  return (
    <SettingsGroup id={AERO_LOOPS_ANCHOR} title={t('aero.loop.settingsTitle', 'Chat loops')}>
      <SettingsSwitchRow
        label={t('aero.loop.rotation', 'Continue long loops in a cleared chat')}
        description={t(
          'aero.loop.rotationDescription',
          'When a /repeat loop fills about 75% of its context, clears the chat between turns and goes on with a handoff that keeps your messages. Off, the agent compacts the chat on its own.'
        )}
        checked={rotation}
        onChange={() => {
          setRotation(!rotation)
          void window.api.aeroLoops
            .setRotation(!rotation)
            .then(setRotation)
            .catch(() => setRotation(rotation))
        }}
      />
    </SettingsGroup>
  )
}
