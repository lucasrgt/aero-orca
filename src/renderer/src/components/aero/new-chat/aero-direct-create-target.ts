import type { ComposerModalData } from '../../new-workspace/composer/composer-modal-data'

/** Whether the project a dialog-less create resolved to is the one the user is in or clicked on, not a fallback. */
export function aeroDirectTargetIsKnown(
  state: {
    activeRepoId: string | null
    projectHostSetups: readonly { repoId: string; projectId: string }[]
  },
  data: ComposerModalData,
  picked: { repoId: string; projectId: string | null; folderTarget: boolean; projectCount: number }
): boolean {
  if (data.initialProjectGroupId) {
    return picked.folderTarget
  }
  const repoId = data.initialRepoId ?? state.activeRepoId
  const projectId =
    data.initialWorkspaceTarget?.projectId ??
    state.projectHostSetups.find((setup) => setup.repoId === repoId)?.projectId
  if (projectId) {
    return projectId === picked.projectId
  }
  return repoId ? repoId === picked.repoId : picked.projectCount <= 1
}
