import { useState, useSyncExternalStore } from 'react'
import type React from 'react'
import { toast } from 'sonner'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { getAgentLabel } from '@/lib/agent-catalog/agent-catalog'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { SettingsGroup } from '../../settings/section-layout/SettingsGroup'
import { SettingsSwitchRow } from '../../settings/form-controls/SettingsFormControls'
import { AgentChoiceFields } from '../../agent/launch-settings/AgentChoiceControls'
import { useAgentSettingsModelCatalog } from '../../agent/launch-settings/use-agent-settings-model-catalog'
import { isTuiAgent } from '../../../../../shared/agent-launch/catalog/tui-agent-config'
import type { TuiAgent } from '../../../../../shared/agent-launch/catalog/tui-agent'
import type { AgentChoicePatch } from '../../../../../shared/agent-launch/choices/agent-launch-choices'
import { AERO_NEW_CHAT_ANCHOR } from './aero-new-chat-search'
import {
  readAeroNewChatDialogShown,
  setAeroNewChatDialogShown,
  subscribeAeroNewChatDialog
} from './aero-new-chat-dialog-setting'

const LOCAL = { kind: 'local' } as const

async function saveDefaultModel(agent: TuiAgent, patch: AgentChoicePatch): Promise<boolean> {
  try {
    await callRuntimeRpc(LOCAL, 'settings.mutateAgentLaunch', {
      type: 'launch-choices',
      agent,
      patch
    })
    await useAppStore.getState().fetchSettings({ deferOwnerWorktreeVisibilityDefaults: true })
    return true
  } catch {
    return false
  }
}

function AeroDefaultModelRow({ agent }: { agent: TuiAgent }): React.JSX.Element {
  const t = useTranslate()
  const choices = useAppStoreKey('settings', (settings) => settings?.agentLaunchChoices?.[agent])
  const { catalog, usesSeedModels } = useAgentSettingsModelCatalog(agent, LOCAL, choices?.model)
  const [saving, setSaving] = useState(false)
  // Only these agents' chats remember the last pick; the others start on the agent's own default.
  const lastUsed =
    agent === 'claude' || agent === 'codex'
      ? t('aero.newChat.lastUsed', 'Last one you picked')
      : undefined
  const save = async (patch: AgentChoicePatch): Promise<void> => {
    setSaving(true)
    const saved = await saveDefaultModel(agent, patch)
    setSaving(false)
    if (!saved) {
      toast.error(t('aero.newChat.saveFailed', 'The default model could not be saved. Try again.'))
    }
  }
  return (
    <div className="space-y-2 py-2">
      <div className="space-y-0.5">
        <p className="text-sm font-medium">
          {t('aero.newChat.model', 'Default model for {{agent}}', { agent: getAgentLabel(agent) })}
        </p>
        <p className="text-xs text-muted-foreground">
          {t(
            'aero.newChat.modelDescription',
            'Every new chat starts with it, and so do {{agent}} terminals and bots without their own model. You can still switch inside a chat.',
            { agent: getAgentLabel(agent) }
          )}
        </p>
      </div>
      <AgentChoiceFields
        agent={agent}
        value={choices}
        disabled={saving}
        layout="rows"
        liveCatalog={catalog}
        usesSeedModels={usesSeedModels}
        optionIds={['effort']}
        defaultLabels={
          lastUsed
            ? { model: lastUsed, options: choices?.model ? {} : { effort: lastUsed } }
            : undefined
        }
        onSelect={(patch) => void save(patch)}
      />
    </div>
  )
}

/** Settings > General: create chats without the dialog, on a default model. */
export function AeroNewChatGroup(): React.JSX.Element {
  const t = useTranslate()
  const shown = useSyncExternalStore(subscribeAeroNewChatDialog, readAeroNewChatDialogShown)
  const chosen = useAppStoreKey('settings', (settings) => settings?.defaultTuiAgent)
  const agent = isTuiAgent(chosen) ? chosen : 'claude'
  return (
    <SettingsGroup id={AERO_NEW_CHAT_ANCHOR} title={t('aero.newChat.title', 'New chats')}>
      <SettingsSwitchRow
        label={t('aero.newChat.skipDialog', 'Create without the dialog')}
        description={t(
          'aero.newChat.skipDialogDescription',
          'New chat opens at once with your default agent and model, and is named from its first message. Hold Shift while clicking to choose the options.'
        )}
        checked={!shown}
        onChange={() => setAeroNewChatDialogShown(!shown)}
      />
      <AeroDefaultModelRow key={agent} agent={agent} />
    </SettingsGroup>
  )
}
