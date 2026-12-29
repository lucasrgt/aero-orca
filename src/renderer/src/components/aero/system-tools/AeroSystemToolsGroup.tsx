import { useEffect, useState } from 'react'
import type React from 'react'
import { toast } from 'sonner'
import { useTranslate } from '@/i18n/use-translate'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { botToolErrorMessage } from '@/components/bots/tools/bot-tools-client'
import type { RuntimeClientTarget } from '../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { SettingsGroup } from '../../settings/section-layout/SettingsGroup'
import { SettingsSwitchRow } from '../../settings/form-controls/SettingsFormControls'
import { useMcpServers } from '../../settings/mcp-servers/use-mcp-servers'
import { showMcpServerChangeToast } from '../../settings/mcp-servers/mcp-server-change-toast'
import {
  CODEGRAPH_INIT_COMMAND,
  aeroSystemServer,
  isAeroSystemServerOn,
  setAeroSystemServer,
  type AeroSystemServerId
} from './aero-system-tools'

/** AeroFortress's System tools on the picked host: two are servers in its MCP list, OpenSrc is told to new chats. */
export function AeroSystemToolsGroup({
  target
}: {
  target: RuntimeClientTarget
}): React.JSX.Element {
  const t = useTranslate()
  const { list } = useMcpServers(target)
  const servers = list?.servers ?? []
  const [saving, setSaving] = useState<ReadonlySet<AeroSystemServerId>>(new Set())
  const toggle = async (id: AeroSystemServerId, name: string): Promise<void> => {
    const server = aeroSystemServer(id, servers)
    const enabled = !isAeroSystemServerOn(server)
    setSaving((current) => new Set([...current, id]))
    try {
      await setAeroSystemServer(target, id, server, enabled)
      void showMcpServerChangeToast(
        target,
        enabled
          ? t('aero.systemTools.turnedOn', '{{name}} is on', { name })
          : t('aero.systemTools.turnedOff', '{{name}} is off', { name })
      )
    } catch (error) {
      toast.error(botToolErrorMessage(error))
    }
    setSaving((current) => new Set([...current].filter((other) => other !== id)))
  }
  const serverRow = (id: AeroSystemServerId, name: string, description: string) => (
    <SettingsSwitchRow
      label={name}
      description={description}
      checked={isAeroSystemServerOn(aeroSystemServer(id, servers))}
      disabled={list === null || saving.has(id)}
      onChange={() => void toggle(id, name)}
    />
  )
  return (
    <SettingsGroup
      title={t('aero.systemTools.title', 'System tools')}
      description={t('aero.systemTools.description', 'Applies to new chats in every project.')}
    >
      {serverRow(
        'codegraph',
        'Codegraph',
        t(
          'aero.systemTools.codegraph',
          'Finds symbols, callers and impact without scanning files. Index a project once with “{{command}}”.',
          { command: CODEGRAPH_INIT_COMMAND }
        )
      )}
      {target.kind === 'local' && !isWebClientLocation() ? <AeroOpenSrcRow /> : null}
      {serverRow(
        'chrome-devtools',
        'Chrome DevTools',
        t(
          'aero.systemTools.chromeDevtools',
          'Inspects and drives a real Chrome window: console, network, page and performance.'
        )
      )}
    </SettingsGroup>
  )
}

const OPEN_SRC_NAME = 'OpenSrc'

function AeroOpenSrcRow(): React.JSX.Element {
  const t = useTranslate()
  const [enabled, setEnabled] = useState<boolean | null>(null)
  useEffect(() => {
    let live = true
    void window.api.aeroAgentModes
      ?.get()
      .then((modes) => live && setEnabled(modes.openSrc))
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [])
  return (
    <SettingsSwitchRow
      label={OPEN_SRC_NAME}
      description={t(
        'aero.systemTools.openSrc',
        'Tells Claude and Codex chats to read the real source of a dependency, fetched with npx, instead of guessing its API.'
      )}
      checked={enabled === true}
      disabled={enabled === null}
      onChange={(next) => {
        setEnabled(next)
        void window.api.aeroAgentModes
          .set({ openSrc: next })
          .then((modes) => setEnabled(modes.openSrc))
          .catch(() => setEnabled(!next))
      }}
    />
  )
}
