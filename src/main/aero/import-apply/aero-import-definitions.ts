import { basename, join } from 'node:path'
import {
  parseAeroAgent,
  parseAeroLoop,
  parseAeroRoutine,
  type AeroAgent,
  type AeroRoutine
} from '../../../shared/aero/aero-prompt-definitions'
import { redactAeroStoreError, redactAeroStorePath } from '../data-store/aero-data-location'
import type { AeroIssue } from '../../../shared/aero/aero-workspace-snapshot'
import {
  listFiles,
  readGuardedFile,
  resolveAeroRepoRoot,
  toRepoRelativePath
} from '../aero-workspace-files'

/** Where one Aero workspace keeps its routines, loops and specialists. */
export type AeroDefinitionSource = {
  sourceId: string
  /** The project's name as Orca shows it; the first half of a specialist's bot name. */
  name: string
  /** The workspace folder; null when it was unavailable. */
  folder: string | null
  /** The directory holding `routines/`, `loops/` and `agents/`: `.aerofortress`, or a confidential store. */
  base: string
  confidential: boolean
}

export type AeroRepoDefinitions = AeroDefinitionSource & {
  routines: AeroRoutine[]
  loops: string[]
  agents: AeroAgent[]
  issues: AeroIssue[]
}

const byName = <T extends { name: string }>(list: T[]): T[] =>
  list.sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0))

/** Read-only: one workspace's definitions, each file read through the guarded reader. */
export async function readAeroRepoDefinitions(
  source: AeroDefinitionSource
): Promise<AeroRepoDefinitions> {
  const issues: AeroIssue[] = []
  // A confidential store's path must not leave in an issue or an error; it is spelled `.aerofortress`.
  let root = source.base
  const redact = (text: string): string =>
    source.confidential ? redactAeroStorePath(root, redactAeroStorePath(source.base, text)) : text
  const parseAll = async <T>(
    directory: string,
    parse: (raw: string, stem: string) => T
  ): Promise<T[]> => {
    const parsed: T[] = []
    for (const file of await listFiles(root, join(root, directory), '.md', false, issues)) {
      const read = await readGuardedFile(root, file)
      if (read.status === 'read') {
        parsed.push(parse(read.text, basename(file, '.md')))
      } else if (read.status === 'skipped') {
        issues.push({ path: toRepoRelativePath(root, file), reason: redact(read.reason) })
      }
    }
    return parsed
  }
  try {
    root = await resolveAeroRepoRoot(source.base)
    return {
      ...source,
      routines: byName(await parseAll('routines', parseAeroRoutine)),
      loops: byName(await parseAll('loops', parseAeroLoop)).map((loop) => loop.name),
      agents: byName(await parseAll('agents', parseAeroAgent)),
      issues
    }
  } catch (error) {
    if (source.confidential) {
      redactAeroStoreError(source.base, error)
      redactAeroStoreError(root, error)
    }
    throw error
  }
}

type StagedProject = {
  id: string
  sourceId: string
  name?: string
  externalStore?: boolean
  folder?: string
}

/**
 * Where a stage keeps each project's definitions: its `.aerofortress` mirror, or its confidential
 * store, read in place (`stores` by project id; a store is never copied into a stage).
 */
export function stagedDefinitionSources(
  stage: string,
  projects: readonly StagedProject[],
  stores: ReadonlyMap<string, string> = new Map()
): AeroDefinitionSource[] {
  return projects.map((project) => ({
    sourceId: project.sourceId,
    name: project.name ?? project.sourceId,
    folder: project.folder ?? null,
    base: project.externalStore
      ? (stores.get(project.id) ?? join(stage, 'private-stores', project.id))
      : join(stage, 'projects', project.id, '.aerofortress'),
    confidential: project.externalStore === true
  }))
}
