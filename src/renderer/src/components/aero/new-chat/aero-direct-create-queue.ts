import type { ComposerModalData } from '../../new-workspace/composer/composer-modal-data'

export type AeroDirectCreate = { id: number; data: ComposerModalData }

// Long enough for the second press of a double-click.
const REPEAT_MS = 600
const listeners = new Set<() => void>()
let requests: readonly AeroDirectCreate[] = []
let nextId = 1
let last: { target: string; at: number } | null = null

function targetOf(data: ComposerModalData): string {
  return JSON.stringify([
    data.initialRepoId,
    data.initialProjectGroupId,
    data.initialWorkspaceTarget,
    data.initialParentWorktreeId,
    data.initialWorkspaceStatus
  ])
}

function publish(next: readonly AeroDirectCreate[]): void {
  requests = next
  for (const listener of listeners) {
    listener()
  }
}

export function readAeroDirectCreates(): readonly AeroDirectCreate[] {
  return requests
}

export function subscribeAeroDirectCreates(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** One press makes one workspace: a repeat for the same place joins the create it doubles. */
export function requestAeroDirectCreate(
  requested: ComposerModalData,
  activeRepoId: string | null,
  now = Date.now()
): void {
  const placed =
    requested.initialRepoId || requested.initialWorkspaceTarget || requested.initialProjectGroupId
  // The project open at the press, even if the user moves on before the create starts.
  const data = placed || !activeRepoId ? requested : { ...requested, initialRepoId: activeRepoId }
  const target = targetOf(data)
  const repeated = last !== null && last.target === target && now - last.at < REPEAT_MS
  if (repeated || requests.some((request) => targetOf(request.data) === target)) {
    return
  }
  last = { target, at: now }
  publish([...requests, { id: nextId++, data }])
}

export function settleAeroDirectCreate(id: number): void {
  publish(requests.filter((request) => request.id !== id))
}
