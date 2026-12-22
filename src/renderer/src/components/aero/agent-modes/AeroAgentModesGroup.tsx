import { useCallback, useEffect, useRef, useState } from 'react'
import type React from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { SettingsGroup } from '../../settings/section-layout/SettingsGroup'
import { SettingsRow, SettingsSwitchRow } from '../../settings/form-controls/SettingsFormControls'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../ui/select'
import {
  defaultAeroAgentModes,
  type AeroAgentModes,
  type AeroNoHesitationShip
} from '../../../../../shared/aero/aero-agent-modes'
import { AERO_AGENT_MODES_ANCHOR } from './aero-agent-modes-search'

function useAeroAgentModes(): [AeroAgentModes, (patch: Partial<AeroAgentModes>) => void] {
  const [modes, setModes] = useState(defaultAeroAgentModes)
  const current = useRef(modes)
  useEffect(() => {
    current.current = modes
  }, [modes])
  // Only the latest toggle's answer may set the switches; an older one arriving last is stale.
  const request = useRef(0)
  useEffect(() => {
    let live = true
    void window.api.aeroAgentModes
      ?.get()
      .then((saved) => live && request.current === 0 && setModes(saved))
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [])
  const update = useCallback((patch: Partial<AeroAgentModes>) => {
    const before = current.current
    const next = { ...before, ...patch }
    const mine = ++request.current
    setModes(next)
    // Main saves the file every new chat reads; a refused save shows the switch as it was.
    void window.api.aeroAgentModes
      ?.set(patch)
      .then((saved) => mine === request.current && setModes(saved))
      .catch(() => mine === request.current && setModes(before))
  }, [])
  return [modes, update]
}

/** Settings > General: AeroFortress session modes, told to every chat started after a change. */
export function AeroAgentModesGroup(): React.JSX.Element {
  const t = useTranslate()
  const [modes, update] = useAeroAgentModes()
  const nhOff = !modes.noHesitation
  return (
    <SettingsGroup id={AERO_AGENT_MODES_ANCHOR} title={t('aero.modes.title', 'Agent modes')}>
      <SettingsSwitchRow
        label={t('aero.modes.noHesitation', 'No Hesitation')}
        description={t(
          'aero.modes.noHesitationDescription',
          'Agents decide and do instead of asking "option 1, 2 or 3?", and take the task to a green build. Applies to new chats on this computer, in Claude and Codex, automations included; bots keep their own instructions.'
        )}
        checked={modes.noHesitation}
        onChange={() => update({ noHesitation: nhOff })}
      />
      <SettingsSwitchRow
        label={t('aero.modes.autoDecide', 'Decide even hard-to-reverse calls')}
        description={t(
          'aero.modes.autoDecideDescription',
          'Picks the option it would defend and states the assumption, instead of stopping to ask.'
        )}
        checked={modes.autoDecide}
        disabled={nhOff}
        onChange={() => update({ autoDecide: !modes.autoDecide })}
      />
      <SettingsSwitchRow
        label={t('aero.modes.autoFollowUp', 'Finish the whole feature in one go')}
        description={t(
          'aero.modes.autoFollowUpDescription',
          'Goes straight to the next step until the feature is done, without waiting for "continue".'
        )}
        checked={modes.autoFollowUp}
        disabled={nhOff}
        onChange={() => update({ autoFollowUp: !modes.autoFollowUp })}
      />
      <SettingsRow
        label={t('aero.modes.ship', 'When the work is green')}
        control={
          <Select
            value={modes.ship}
            disabled={nhOff}
            onValueChange={(ship) => update({ ship: ship as AeroNoHesitationShip })}
          >
            <SelectTrigger size="sm" className="w-48">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="off">
                {t('aero.modes.shipOff', 'Stop before committing')}
              </SelectItem>
              <SelectItem value="commit">
                {t('aero.modes.shipCommit', 'Commit, don’t push')}
              </SelectItem>
              <SelectItem value="push">{t('aero.modes.shipPush', 'Commit and push')}</SelectItem>
            </SelectContent>
          </Select>
        }
      />
      <SettingsSwitchRow
        label={t('aero.modes.economy', 'Economy')}
        description={t(
          'aero.modes.economyDescription',
          'Spends the fewest tokens that still do the job right: terse replies, surgical reads, quiet commands.'
        )}
        checked={modes.economy}
        onChange={() => update({ economy: !modes.economy })}
      />
      <SettingsSwitchRow
        label={t('aero.modes.grill', 'Grill me')}
        description={t(
          'aero.modes.grillDescription',
          'Interviews you about the plan one question at a time, each with its recommended answer, and keeps CONTEXT.md as the glossary.'
        )}
        checked={modes.grill}
        onChange={() => update({ grill: !modes.grill })}
      />
      <SettingsSwitchRow
        label={t('aero.modes.single', 'Single session')}
        description={t(
          'aero.modes.singleDescription',
          'The agent works alone: no sub-agents or delegation. Skills and every other tool stay allowed.'
        )}
        checked={modes.single}
        onChange={() => update({ single: !modes.single })}
      />
    </SettingsGroup>
  )
}
