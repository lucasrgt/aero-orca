import { readdir, realpath } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { z } from 'zod'
import { inspectAeroSession } from '../../shared/aero/aero-session-continuity'
import { reconstructAeroTranscript } from '../../shared/aero/aero-session-transcript'
import { probeDirectory, readGuardedFile } from './aero-workspace-files'
import { readAeroRepoDefinitions } from './import-apply/aero-import-definitions'
import { reportAeroRepoDefinitions } from './import-apply/aero-import-definitions-plan'

const workspaceSchema = z.array(
  z.object({ id: z.string().min(1), root: z.string().min(1), store: z.string().nullish() })
)

type InspectedWorkspace = z.infer<typeof workspaceSchema>[number]

/** One workspace that cannot be read is an issue on its own entry, never the end of the inspection. */
async function inspectWorkspaceDefinitions(workspace: InspectedWorkspace) {
  try {
    return reportAeroRepoDefinitions(
      await readAeroRepoDefinitions({
        sourceId: workspace.id,
        name: basename(workspace.root),
        folder: workspace.root,
        base: workspace.store ?? join(workspace.root, '.aerofortress'),
        confidential: Boolean(workspace.store)
      })
    )
  } catch {
    // The error text can carry the workspace root, which an inspection never prints.
    return reportAeroRepoDefinitions({
      sourceId: workspace.id,
      name: basename(workspace.root),
      folder: workspace.root,
      base: workspace.store ?? join(workspace.root, '.aerofortress'),
      confidential: Boolean(workspace.store),
      routines: [],
      loops: [],
      agents: [],
      issues: [{ path: 'definitions', reason: 'The definitions could not be read' }]
    })
  }
}

type SessionInspection =
  | { file: string; error: string }
  | {
      file: string
      session: ReturnType<typeof inspectAeroSession>
      sidecarStatus: 'missing' | 'skipped' | 'read'
      sidecarEventCount: number
      sidecarIssue: boolean
      reconstructedEventCount: number
      orphanedPatches: number
    }

async function readJson(root: string, file: string): Promise<unknown> {
  const read = await readGuardedFile(root, file)
  if (read.status !== 'read') {
    throw new Error(read.status === 'missing' ? 'Missing file' : read.reason)
  }
  try {
    return JSON.parse(read.text)
  } catch {
    throw new Error('Invalid JSON')
  }
}

async function inspectSessions(root: string, workspaces: ReadonlySet<string>) {
  const directory = join(root, 'sessions')
  const probe = await probeDirectory(root, directory)
  if (probe.status !== 'ok') {
    return { status: probe.status, entries: [] }
  }
  const entries: SessionInspection[] = []
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (!entry.name.endsWith('.json') || entry.name.endsWith('.events.json')) {
      continue
    }
    const path = join(directory, entry.name)
    try {
      const raw = await readJson(root, path)
      const session = inspectAeroSession(raw, workspaces)
      const sidecar = await readGuardedFile(root, path.replace(/\.json$/, '.events.jsonl'))
      const legacy = z.object({ events: z.array(z.unknown()).optional() }).safeParse(raw)
      const transcript = reconstructAeroTranscript(
        legacy.success ? (legacy.data.events ?? []) : [],
        sidecar.status === 'read' ? sidecar.text : ''
      )
      entries.push({
        file: entry.name,
        session,
        sidecarStatus: sidecar.status,
        sidecarEventCount: transcript.sidecarRecords,
        reconstructedEventCount: transcript.events.length,
        orphanedPatches: transcript.orphanedPatches,
        sidecarIssue:
          transcript.invalidRecords > 0 ||
          transcript.orphanedPatches > 0 ||
          sidecar.status === 'skipped'
      })
    } catch {
      entries.push({ file: entry.name, error: 'Session could not be safely read or parsed' })
    }
  }
  return { status: 'inspected', entries }
}

export async function inspectAeroProfile(source: string) {
  const root = await realpath(source)
  const workspaces = workspaceSchema.parse(await readJson(root, join(root, 'workspaces.json')))
  if (new Set(workspaces.map((workspace) => workspace.id)).size !== workspaces.length) {
    throw new Error('Duplicate workspace identities')
  }
  const artifacts = (await readdir(root, { withFileTypes: true }))
    .sort((left, right) => left.name.localeCompare(right.name))
    .map((entry) => ({
      name: entry.name,
      kind: entry.isSymbolicLink() ? 'link' : entry.isDirectory() ? 'directory' : 'file',
      disposition:
        entry.name === 'workspaces.json' || entry.name === 'sessions'
          ? 'inspected-only'
          : 'unmapped',
      imported: false
    }))
  return {
    schema: 1,
    mode: 'dry-run',
    writes: 0,
    readyForCutover: false,
    workspaceCount: workspaces.length,
    artifacts,
    sessions: await inspectSessions(root, new Set(workspaces.map((workspace) => workspace.id))),
    definitions: await Promise.all(workspaces.map(inspectWorkspaceDefinitions)),
    limitations: [
      'Inspection only: no native Orca records have been imported',
      'Provider IDs are candidates, not proof of successful provider continuation',
      'Reconstructed transcript counts are not proof of native Orca rendering or provider resume',
      'Project data and unknown personal artifacts still require coverage mapping',
      'Live source files may change during inspection; use a closed-app copy for rehearsal'
    ]
  }
}
