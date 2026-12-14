import type React from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { uiDateTimeFormat } from '@/i18n/ui-intl-formatters'
import { Button } from '../../ui/button'
import { SettingsGroup } from '../../settings/section-layout/SettingsGroup'
import {
  NumberField,
  SettingsRow,
  SettingsSwitchRow
} from '../../settings/form-controls/SettingsFormControls'
import {
  AERO_CHAT_CLEANUP_MAX_DAYS,
  AERO_CHAT_CLEANUP_MIN_DAYS,
  AERO_CHAT_CLEANUP_DEFAULT_DAYS
} from '../../../../../shared/aero/aero-chat-cleanup'
import {
  useAeroChatCleanupMemory,
  useAeroChatCleanupSettings,
  writeAeroChatCleanupSettings
} from './aero-chat-cleanup-settings-store'
import { AERO_CHAT_CLEANUP_ANCHOR } from './aero-chat-cleanup-search'
import { restoreLastAeroChatCleanup } from './aero-chat-cleanup-sweep'

/** Settings > General: turns the automatic chat cleanup on or off, sets the idle days and restores the last cleanup. */
export function AeroChatCleanupGroup(): React.JSX.Element {
  const t = useTranslate()
  const settings = useAeroChatCleanupSettings()
  const memory = useAeroChatCleanupMemory()
  const lastCount = memory.last ? Object.keys(memory.last.cutoffs).length : 0
  return (
    <SettingsGroup
      id={AERO_CHAT_CLEANUP_ANCHOR}
      title={t('aero.chatCleanup.title', 'Chat cleanup')}
    >
      <SettingsSwitchRow
        label={t('aero.chatCleanup.enabled', 'Clear idle chats automatically')}
        description={t(
          'aero.chatCleanup.description',
          'Clears finished agent chats (done or failed) from the Activity list once they have been idle for the days below. Running chats, chats waiting on you, stopped or unconfirmed chats, unread chats, pinned workspaces and tabs, and the chat on screen are kept. Nothing is deleted: a cleared chat comes back on its next activity.'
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
      <SettingsRow
        label={t('aero.chatCleanup.restore', 'Restore last cleanup')}
        description={
          memory.last
            ? t(
                'aero.chatCleanup.restoreDescription',
                'Brings back the {{count}} chats the last automatic cleanup cleared on {{when}}. A chat you cleared again since stays cleared, and restored chats are not cleared again until they have new activity.',
                {
                  count: lastCount,
                  when: uiDateTimeFormat({ dateStyle: 'medium', timeStyle: 'short' }).format(
                    memory.last.at
                  ),
                  defaultValue_one:
                    'Brings back the chat the last automatic cleanup cleared on {{when}}. A chat you cleared again since stays cleared, and a restored chat is not cleared again until it has new activity.'
                }
              )
            : t(
                'aero.chatCleanup.restoreNone',
                'Nothing to restore: the automatic cleanup has not cleared any chat yet, or its last cleanup was already restored.'
              )
        }
        control={
          <Button
            variant="outline"
            size="sm"
            disabled={!memory.last}
            onClick={() => restoreLastAeroChatCleanup()}
          >
            {t('aero.chatCleanup.restore', 'Restore last cleanup')}
          </Button>
        }
      />
    </SettingsGroup>
  )
}
