import { Suspense, useEffect, useState, useSyncExternalStore } from 'react'
import type React from 'react'
import { lazyWithRetry } from '@/app-shell/startup/lazy-with-retry'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { ModalBoundary } from '@/app-shell/root-surfaces/app-root-surface-boundaries'
import { useHostStructuredAgentAvailability } from '@/runtime/native-chat/agent-catalogs/use-host-structured-agent-availability'
import { useAppStore } from '@/store/index'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../../shared/execution-host/execution-host'
import {
  readAeroDirectCreates,
  settleAeroDirectCreate,
  subscribeAeroDirectCreates
} from './aero-direct-create-queue'
import {
  readAeroNewChatDialogShown,
  subscribeAeroNewChatDialog
} from './aero-new-chat-dialog-setting'

const WARM_DELAY_MS = 3_000
const LOCAL_AGENTS = {
  executionHostId: LOCAL_EXECUTION_HOST_ID,
  runtimeId: null,
  pairingRevision: undefined,
  contact: '',
  hold: true
}

const DirectComposer = lazyWithRetry(() =>
  import('../../new-workspace/composer/NewWorkspaceComposerModal').then((module) => ({
    default: module.QuickTabBody
  }))
)

/** The first agent check takes seconds; asking early lets the first create start on the click. */
function useWarmLocalAgents(): void {
  const dialogShown = useSyncExternalStore(subscribeAeroNewChatDialog, readAeroNewChatDialogShown)
  const ready = useAppStoreKey('workspaceSessionReady')
  const [warm, setWarm] = useState(false)
  useEffect(() => {
    // After startup, so the check does not compete with restoring the session.
    const timer = ready ? setTimeout(() => setWarm(true), WARM_DELAY_MS) : undefined
    return () => clearTimeout(timer)
  }, [ready])
  useHostStructuredAgentAvailability(
    warm && !dialogShown && !isWebClientLocation() ? LOCAL_AGENTS : null
  )
}

const neverCancelled = (): boolean => false

/** Runs dialog-less creates outside the modal slot, so opening another dialog neither drops nor closes them. */
export function AeroDirectCreateHost(): React.JSX.Element {
  useWarmLocalAgents()
  const requests = useSyncExternalStore(subscribeAeroDirectCreates, readAeroDirectCreates)
  return (
    <Suspense fallback={null}>
      {requests.map(({ id, data }) => (
        <ModalBoundary key={id} boundaryId="modal.aero-direct-create" resetKey={id}>
          <DirectComposer
            modalData={data}
            onClose={() => settleAeroDirectCreate(id)}
            isSubmissionCancelled={neverCancelled}
            onDirectNeedsDialog={() => {
              // Already settled means the create went through.
              if (readAeroDirectCreates().some((request) => request.id === id)) {
                settleAeroDirectCreate(id)
                useAppStore
                  .getState()
                  .openModal('new-workspace-composer', { ...data, aeroShowDialog: true })
              }
            }}
          />
        </ModalBoundary>
      ))}
    </Suspense>
  )
}
