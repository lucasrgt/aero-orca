import type React from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { SettingsGroup } from '../../settings/section-layout/SettingsGroup'
import { NumberField, SettingsSwitchRow } from '../../settings/form-controls/SettingsFormControls'
import {
  AERO_CHAT_CLEANUP_MAX_DAYS,
  AERO_CHAT_CLEANUP_MIN_DAYS,
  AERO_CHAT_CLEANUP_DEFAULT_DAYS
} from '../../../../../shared/aero/aero-chat-cleanup'
import {
  useAeroChatCleanupSettings,
  writeAeroChatCleanupSettings
} from './aero-chat-cleanup-settings-store'

/** Settings > General: turns the automatic chat cleanup on or off and sets how long a chat idles first. */
export function AeroChatCleanupGroup(): React.JSX.Element {
  const t = useTranslate()
  const settings = useAeroChatCleanupSettings()
  return (
    <SettingsGroup title={t('aero.chatCleanup.title', 'Chat cleanup')}>
      <SettingsSwitchRow
        label={t('aero.chatCleanup.enabled', 'Clear idle chats automatically')}
        description={t(
          'aero.chatCleanup.description',
          'Clears finished agent chats from the Activity list once they have been idle for the days below. Running chats, chats waiting on you, unread chats, pinned workspaces and the chat on screen are kept. Nothing is deleted: a cleared chat comes back on its next activity, and each clear can be undone.'
        )}
        checked={settings.enabled}
        onChange={() => writeAeroChatCleanupSettings({ enabled: !settings.enabled })}
      />
      <NumberField
        label={t('aero.chatCleanup.idleDays', 'Idle days before clearing')}
        value={settings.idleDays}
        defaultValue={AERO_CHAT_CLEANUP_DEFAULT_DAYS}
        min={AERO_CHAT_CLEANUP_MIN_DAYS}
        max={AERO_CHAT_CLEANUP_MAX_DAYS}
        integer
        disabled={!settings.enabled}
        suffix={t('aero.chatCleanup.days', 'days')}
        onChange={(idleDays) => writeAeroChatCleanupSettings({ idleDays })}
      />
    </SettingsGroup>
  )
}
