import { Suspense, useEffect, useState, useSyncExternalStore } from 'react'
import type React from 'react'
import { lazyWithRetry } from '@/app-shell/startup/lazy-with-retry'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { RecoverableRenderErrorBoundary } from '@/components/error-boundaries/RecoverableRenderErrorBoundary'
import { useHostStructuredAgentAvailability } from '@/runtime/native-chat/agent-catalogs/use-host-structured-agent-availability'
import { useAppStore } from '@/store/index'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../../shared/execution-host/execution-host'
import type { ComposerModalData } from '../../new-workspace/composer/composer-modal-data'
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
    if (!ready) {
      return
    }
    // After startup, so the check does not compete with restoring the session.
    const timer = setTimeout(() => setWarm(true), WARM_DELAY_MS)
    return () => clearTimeout(timer)
  }, [ready])
  useHostStructuredAgentAvailability(
    warm && !dialogShown && !isWebClientLocation() ? LOCAL_AGENTS : null
  )
}

const neverCancelled = (): boolean => false

/** Waits for any open dialog to close, so a late fallback never replaces one in use. */
function openDialogWhenFree(data: ComposerModalData): void {
  const open = (): boolean => {
    const { activeModal, openModal } = useAppStore.getState()
    if (activeModal !== 'none') {
      return false
    }
    openModal('new-workspace-composer', { ...data, aeroShowDialog: true })
    return true
  }
  if (open()) {
    return
  }
  const stop = useAppStore.subscribeKeys(['activeModal'], () => {
    if (useAppStore.getState().activeModal === 'none') {
      stop()
      // Deferred past the close, which may still be handing over to its own next dialog.
      queueMicrotask(() => openDialogWhenFree(data))
    }
  })
}

function fallBackToDialog(id: number, data: ComposerModalData): void {
  // Already settled means the create went through.
  if (readAeroDirectCreates().some((request) => request.id === id)) {
    settleAeroDirectCreate(id)
    openDialogWhenFree(data)
  }
}

function FallBackOnMount({ id, data }: { id: number; data: ComposerModalData }): null {
  useEffect(() => fallBackToDialog(id, data), [id, data])
  return null
}

/** Runs dialog-less creates outside the modal slot, so opening another dialog neither drops nor closes them. */
export function AeroDirectCreateHost(): React.JSX.Element {
  useWarmLocalAgents()
  const requests = useSyncExternalStore(subscribeAeroDirectCreates, readAeroDirectCreates)
  return (
    <Suspense fallback={null}>
      {requests.map(({ id, data }) => (
        <RecoverableRenderErrorBoundary
          key={id}
          boundaryId="modal.aero-direct-create"
          surface="modal"
          fallback={() => <FallBackOnMount id={id} data={data} />}
        >
          <DirectComposer
            modalData={data}
            onClose={() => settleAeroDirectCreate(id)}
            isSubmissionCancelled={neverCancelled}
            onDirectNeedsDialog={() => fallBackToDialog(id, data)}
          />
        </RecoverableRenderErrorBoundary>
      ))}
    </Suspense>
  )
}
