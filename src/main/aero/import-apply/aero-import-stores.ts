import { isAbsolute } from 'node:path'
import { z } from 'zod'
import { validateAeroDataStore } from '../data-store/aero-data-store-mapping'
import type { AeroDataStoreEntry } from '../../../cli/aero/aero-data-store-file'

const workspaces = z.array(
  z.object({ id: z.string(), store: z.string().nullable().optional() }).loose()
)

/** What the import reports per confidential workspace: never the store's path. */
export type AeroStorePlanReport = {
  project: string
  status: 'mapped' | 'refused' | 'skipped'
  reason?: string
}

export type AeroStorePlan = {
  report: AeroStorePlanReport[]
  /** `id` is the staged project id, to find the store's definitions without a copy. */
  entries: (AeroDataStoreEntry & { id: string })[]
}

/**
 * The mapping of each confidential workspace to its external store, from the stage's copy of
 * workspaces.json. Stores are mapped where they live; nothing is copied.
 */
export async function planAeroDataStores(
  registryText: string | null,
  projects: readonly { id: string; sourceId: string; externalStore?: boolean; folder?: string }[]
): Promise<AeroStorePlan> {
  const plan: AeroStorePlan = { report: [], entries: [] }
  const confidential = projects.filter((project) => project.externalStore)
  if (confidential.length === 0) {
    return plan
  }
  if (registryText === null) {
    plan.report = confidential.map((project) => ({
      project: project.sourceId,
      status: 'skipped',
      reason: 'The stage holds no workspace registry'
    }))
    return plan
  }
  const stores = new Map<string, string>()
  try {
    for (const workspace of workspaces.parse(JSON.parse(registryText))) {
      if (workspace.store) {
        stores.set(workspace.id, workspace.store)
      }
    }
  } catch {
    // an unreadable registry leaves every store unmapped, reported below
  }
  for (const project of confidential) {
    const store = stores.get(project.sourceId)
    if (!project.folder) {
      plan.report.push({
        project: project.sourceId,
        status: 'skipped',
        reason: 'The workspace folder is unavailable'
      })
    } else if (!store || !isAbsolute(store)) {
      plan.report.push({
        project: project.sourceId,
        status: 'refused',
        reason: 'The staged registry does not name an absolute store'
      })
    } else {
      try {
        plan.entries.push({
          id: project.id,
          ...(await validateAeroDataStore(project.folder, store))
        })
        plan.report.push({ project: project.sourceId, status: 'mapped' })
      } catch (error) {
        const reason = error instanceof Error ? error.message : 'invalid'
        plan.report.push({ project: project.sourceId, status: 'refused', reason })
      }
    }
  }
  return plan
}
