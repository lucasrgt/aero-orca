import { z } from 'zod'
import { aeroAutonomyRepoKey } from '../autonomy/aero-autonomy-store'
import { AeroAutonomyLevel } from '../../../shared/aero/aero-autonomy-control'

const LEVEL_ORDER = ['off', 'suggest', 'pr', 'merge', 'deploy'] as const
// Chinese needs a script choice the source language file does not carry, so it stays on the default.
const MAPPED_LANGUAGES = new Set(['en', 'es', 'fr', 'pt', 'ru', 'tr', 'de', 'ja', 'ko'])

export type ImportedProject = {
  sourceId: string
  repoId: string
  /** The workspace folder, where grants are keyed. */
  path: string
  /** The Orca project's name and checkout, which routines and specialists attach to. */
  name?: string
  repoPath?: string
}
export type GrantPlan = {
  sourceId: string
  repo?: string
  level?: AeroAutonomyLevel
  status: 'grant' | 'skipped'
  reason?: string
}
const languageFile = z.object({ language: z.string() })
const autopilotFile = z.object({ repos: z.record(z.string(), z.unknown()).optional() })

function parseJson(text: string | null): unknown {
  try {
    return text === null ? null : JSON.parse(text)
  } catch {
    return null
  }
}

/** The Orca `uiLanguage` for an Aero language tag (`pt-BR` becomes `pt`); null leaves the default. */
export function mapAeroUiLanguage(sourceText: string | null): {
  source: string | null
  applied: string | null
} {
  let tag: string | null = null
  try {
    tag = sourceText === null ? null : languageFile.parse(JSON.parse(sourceText)).language
  } catch {
    tag = null
  }
  const primary = tag?.trim().toLowerCase().split(/[-_]/)[0] ?? ''
  return { source: tag, applied: MAPPED_LANGUAGES.has(primary) ? primary : null }
}

const levelRank = (level: AeroAutonomyLevel) => LEVEL_ORDER.indexOf(level)
const SHARED_FOLDER = 'Another workspace on this folder has no grant, and Orca grants per folder'

/**
 * Source `repos` levels are keyed by workspace id; Orca looks a grant up by the workspace folder. Each
 * entry maps to that folder. When several workspaces share a folder, a missing or `off` entry on any of
 * them wins, else the lowest level does, so an import never grants more than every source workspace had.
 */
export function mapAeroAutonomyGrants(
  sourceText: string | null,
  projects: readonly ImportedProject[]
): GrantPlan[] {
  const parsed = autopilotFile.safeParse(parseJson(sourceText))
  if (!parsed.success) {
    return []
  }
  const repos = parsed.data.repos ?? {}
  const plans: GrantPlan[] = []
  const candidates: GrantPlan[] = []
  for (const [sourceId, value] of Object.entries(repos)) {
    const level = AeroAutonomyLevel.safeParse(value)
    const project = projects.find((entry) => entry.sourceId === sourceId)
    if (!level.success) {
      plans.push({ sourceId, status: 'skipped', reason: 'Unknown autonomy level' })
    } else if (!project) {
      plans.push({ sourceId, status: 'skipped', reason: 'Not an imported project' })
    } else if (level.data === 'off') {
      plans.push({ sourceId, repo: project.path, status: 'skipped', reason: 'Off is the default' })
    } else {
      candidates.push({ sourceId, repo: project.path, level: level.data, status: 'grant' })
    }
  }
  const keyOf = (path: string) => aeroAutonomyRepoKey(path)
  const lowest = new Map<string, GrantPlan>()
  for (const plan of candidates) {
    const key = keyOf(plan.repo ?? '')
    const folderMates = projects.filter((project) => keyOf(project.path) === key)
    const grantedMates = candidates.filter((other) => keyOf(other.repo ?? '') === key)
    const earlier = lowest.get(key)
    if (folderMates.length > grantedMates.length) {
      plans.push({ ...plan, status: 'skipped', reason: SHARED_FOLDER })
    } else if (earlier?.level && levelRank(earlier.level) <= levelRank(plan.level ?? 'off')) {
      plans.push({
        ...plan,
        status: 'skipped',
        reason: `Shares a folder with ${earlier.sourceId}, which keeps the lower level`
      })
    } else {
      if (earlier) {
        earlier.status = 'skipped'
        earlier.reason = `Shares a folder with ${plan.sourceId}, which keeps the lower level`
      }
      lowest.set(key, plan)
      plans.push(plan)
    }
  }
  return plans
}
