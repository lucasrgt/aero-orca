import { createCmdJOpenSession } from '@/lib/workspace/search/palette/cmd-j-open-session'
import {
  aeroCreatesWithoutDialog,
  withAeroDialogRequest
} from '@/components/aero/new-chat/aero-new-chat-dialog-setting'
import { requestAeroDirectCreate } from '@/components/aero/new-chat/aero-direct-create-queue'
import type { UISlice, UISliceGet, UISliceSet } from './ui-slice-contract'
import { settleEvictedModalData } from './modal-slot-dismissal'

export function createUiModalActions(set: UISliceSet, get: UISliceGet): Partial<UISlice> {
  return {
    activeModal: 'none',
    modalData: {},
    openModal: (modal, data = {}) => {
      if (modal === 'add-repo' || modal === 'create-worktree') {
        get().recordFeatureInteraction?.('workspace-creation')
      }
      if (modal === 'new-workspace-composer') {
        data = withAeroDialogRequest(data)
        if (aeroCreatesWithoutDialog(data)) {
          if (get().activeModal !== 'none') {
            get().closeModal()
          }
          requestAeroDirectCreate(data, get().activeRepoId)
          return
        }
      }
      const evicted = get().modalData
      set({
        activeModal: modal,
        // Each palette opening owns its selection and buffered shortcuts, even with a reused seed.
        modalData: modal === 'worktree-palette' ? createCmdJOpenSession(data) : data
      })
      settleEvictedModalData(evicted)
    },
    closeModal: () => {
      const evicted = get().modalData
      set({ activeModal: 'none', modalData: {} })
      settleEvictedModalData(evicted)
    }
  }
}
