import type { ComponentProps } from 'react'
import {
  AddRemoteHostDialog,
  type AddRemoteHostMode
} from '@/components/sidebar/host-admission/ssh/AddRemoteHostDialog'
import {
  toRuntimeExecutionHostId,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import { BotHostedAddProjectDialog } from './workspaces/BotProjectPicker'

/** The dialogs New bot opens; fork: a sandbox made here becomes the bot's computer. */
export function NewBotHostDialogs({
  mode,
  onMode,
  setHostId,
  projectField
}: {
  mode: AddRemoteHostMode | null
  onMode: (mode: AddRemoteHostMode | null) => void
  setHostId: (hostId: ExecutionHostId) => void
  projectField: ComponentProps<typeof BotHostedAddProjectDialog>['field']
}): React.JSX.Element {
  return (
    <>
      {mode ? (
        <AddRemoteHostDialog
          mode={mode}
          onOpenChange={onMode}
          onSandboxCreated={(environmentId) => setHostId(toRuntimeExecutionHostId(environmentId))}
        />
      ) : null}
      <BotHostedAddProjectDialog field={projectField} />
    </>
  )
}
