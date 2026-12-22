import type { ComposerModalData } from '../../new-workspace/composer/composer-modal-data'

/** Whether the project a dialog-less create resolved to is the one the user is in or clicked on, not a fallback. */
export function aeroDirectTargetIsKnown(
  projectHostSetups: readonly { repoId: string; projectId: string }[],
  data: ComposerModalData,
  picked: { repoId: string; projectId: string | null; folderTarget: boolean; projectCount: number }
): boolean {
  if (data.initialProjectGroupId) {
    return picked.folderTarget
  }
  const repoId = data.initialRepoId
  const projectId =
    data.initialWorkspaceTarget?.projectId ??
    projectHostSetups.find((setup) => setup.repoId === repoId)?.projectId
  if (projectId) {
    return projectId === picked.projectId
  }
  return repoId ? repoId === picked.repoId : picked.projectCount <= 1
}
