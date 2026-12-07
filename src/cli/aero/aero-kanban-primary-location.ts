import { AeroDataStoreError, aeroPathKey } from '../../main/aero/data-store/aero-data-store-file'
import {
  lazyAeroDataLocation,
  pinAeroDataLocation,
  type AeroDataLocator,
  type AeroDataRoot,
  type PinnedAeroDataLocation
} from '../../main/aero/data-store/aero-data-location'
import { resolveAeroKanbanRoot } from './aero-kanban-root'

/**
 * The location the kanban tools use: the pinned one when the checkout is the one the server named. A linked
 * worktree's boards live in its primary checkout, so that one is pinned too (at the server's start); the two
 * must keep their data in the same place whenever either is a confidential store, or the boards and the
 * knowledge network would split between two folders. A mismatch refuses, and names no path.
 */
export async function locateAeroKanbanData(
  root: AeroDataRoot | AeroDataLocator,
  authorizeRoot?: (path: string) => Promise<string>
): Promise<PinnedAeroDataLocation> {
  const pinned = await lazyAeroDataLocation(root)()
  const resolved = await resolveAeroKanbanRoot(pinned.repo)
  const primary = authorizeRoot ? await authorizeRoot(resolved) : resolved
  if (aeroPathKey(primary) === aeroPathKey(pinned.repo)) {
    return pinned
  }
  const location = await pinAeroDataLocation(primary)
  if (
    (pinned.external || location.external) &&
    aeroPathKey(location.dataDir) !== aeroPathKey(pinned.dataDir)
  ) {
    throw new AeroDataStoreError(
      'the primary checkout of this worktree keeps its AeroFortress data in a different place than this server pinned; nothing was read or written. Check it with `orca aero store list`'
    )
  }
  return location
}
