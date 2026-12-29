import { toast } from 'sonner'
import { useComposerState } from '@/hooks/useComposerState'
import { translate } from '@/i18n/i18n'
import {
  formatWorkspaceCreateError,
  getWorkspaceCreateErrorToastMessage
} from '@/lib/workspace/creation/workspace-create-error-format'
import { useAppStore } from '@/store/index'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import type { ComposerModalData } from '../../new-workspace/composer/composer-modal-data'
import { composerSnapshot } from '../../new-workspace/composer/composer-snapshot'
import { useComposerQuickAgent } from '../../new-workspace/composer/use-composer-quick-agent'
import { aeroDirectTargetIsKnown } from './aero-direct-create-target'
import { useAeroDirectCreate } from './use-aero-direct-create'

/** The create form's own state and submit, run at once with nothing drawn. */
export function AeroDirectComposer({
  modalData,
  onClose,
  isSubmissionCancelled,
  onNeedsDialog
}: {
  modalData: ComposerModalData
  onClose: () => void
  isSubmissionCancelled: () => boolean
  /** Called when the create still needs the user. */
  onNeedsDialog: () => void
}): null {
  const {
    cardProps,
    submitQuick,
    createDisabled: formDisabled,
    parentBranchPrefill,
    readFilled
  } = useComposerState({
    initialName: modalData.prefilledName ?? '',
    initialTaskSourceContext: modalData.taskSourceContext ?? null,
    initialWorkspaceTarget: modalData.initialWorkspaceTarget ?? null,
    initialRepoId: modalData.initialRepoId,
    initialProjectGroupId: modalData.initialProjectGroupId,
    initialWorkspaceStatus: modalData.initialWorkspaceStatus,
    initialParentWorktreeId: modalData.initialParentWorktreeId,
    onCreated: onClose,
    isSubmissionCancelled,
    ...(modalData.telemetrySource ? { telemetrySource: modalData.telemetrySource } : {}),
    enableIssueAutomation: modalData.enableIssueAutomation === true
  })
  const {
    observation,
    agentPreferences,
    quickAgent,
    quickAgentPick,
    readPickerInputs,
    launchSelection
  } = useComposerQuickAgent(cardProps, modalData, null)
  const projectHostSetups = useAppStoreKey('projectHostSetups')
  const createDisabled = formDisabled || !launchSelection.ready

  const create = async (): Promise<void> => {
    if (createDisabled) {
      return
    }
    const { autoFills, pullRequest } = readFilled()
    await submitQuick(quickAgent, {
      // Blank Terminal is the setup-only create: no agent, and no extra shell beside setup.
      setupOnly: quickAgent === null,
      launchChoice: launchSelection.choice,
      onLegacyPreparationFailure: (error) => {
        if (isSubmissionCancelled()) {
          return
        }
        const reopened = {
          ...composerSnapshot(modalData, cardProps, parentBranchPrefill, {
            ...quickAgentPick,
            agent: quickAgent
          }),
          initialGitHubWorkItem: pullRequest,
          initialNoteIsAuto: autoFills.autoNote
        }
        toast.error(getWorkspaceCreateErrorToastMessage(formatWorkspaceCreateError(error)), {
          action: {
            label: translate('auto.lib.composerCreateHandoff.reopen', 'Reopen'),
            onClick: () => {
              if (!isSubmissionCancelled() && useAppStore.getState().activeModal === 'none') {
                useAppStore.getState().openModal('new-workspace-composer', reopened)
              }
            }
          }
        })
      },
      ...readPickerInputs()
    })
  }

  const isFolderWorkspaceTarget =
    cardProps.projectOptions.find((option) => option.id === cardProps.selectedProjectId)?.kind ===
    'project-group'
  const picksBlankTerminal = agentPreferences.defaultTuiAgent === 'blank'
  const noAgentFound =
    observation.model.state === 'settled' &&
    cardProps.detectedAgentIds !== null &&
    quickAgent === null &&
    !picksBlankTerminal
  useAeroDirectCreate({
    ready: !createDisabled && (quickAgent !== null || picksBlankTerminal),
    needsInput:
      noAgentFound ||
      Boolean(cardProps.requiresExplicitSetupChoice && !cardProps.setupDecision) ||
      (!cardProps.selectedRepoConnectInProgress &&
        (cardProps.selectedRepoRequiresConnection ||
          (!isFolderWorkspaceTarget && formDisabled && !cardProps.creating))) ||
      !aeroDirectTargetIsKnown(projectHostSetups, modalData, {
        repoId: cardProps.repoId,
        projectId: cardProps.selectedProjectId ?? null,
        folderTarget: isFolderWorkspaceTarget,
        projectCount: cardProps.projectOptions.length
      }),
    create,
    openDialog: onNeedsDialog
  })
  return null
}
