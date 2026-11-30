import { mkdir, mkdtemp, realpath, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join } from 'node:path'
import { z } from 'zod'
import type { Repo } from '../../shared/repository/repo-types'
import { inspectAeroProfile } from './aero-profile-inspection'
import { readGuardedFile } from './aero-workspace-files'
import {
  aeroImportHash,
  aeroImportPathsOverlap,
  collectAeroImportDirectory,
  collectAeroImportFile,
  type AeroImportSnapshot,
  AERO_IMPORT_MAX_BYTES
} from './aero-import-snapshot'

const PERSONAL_FILES = ['workspaces.json', 'SOUL.md', 'ui-language.json']
const SESSION_DIRECTORIES = ['sessions', 'sessions-archive', 'session-backups']
const workspaceSchema = z.array(
  z.object({
    id: z.string().min(1),
    root: z.string().min(1),
    store: z.string().nullable().optional()
  })
)

export async function stageAeroImport(source: string, parent: string) {
  const root = await realpath(source)
  const directory = await realpath(parent)
  if (aeroImportPathsOverlap(root, directory)) {
    throw new Error('The rehearsal parent must be outside the source profile')
  }
  const inspection = await inspectAeroProfile(root)
  const read = await readGuardedFile(root, join(root, 'workspaces.json'))
  if (read.status !== 'read') {
    throw new Error('Workspace registry is unavailable')
  }
  const workspaces = workspaceSchema.parse(JSON.parse(read.text))
  const snapshot: AeroImportSnapshot = { files: [], skipped: [], bytes: 0 }
  for (const name of PERSONAL_FILES) {
    await collectAeroImportFile(snapshot, root, join(root, name), join('source-profile', name))
  }
  for (const name of SESSION_DIRECTORIES) {
    await collectAeroImportDirectory(snapshot, root, join(root, name), join('source-profile', name))
  }
  const projects: {
    id: string
    sourceId: string
    name: string
    externalStore: boolean
  }[] = []
  // Native chats adopt only in a project whose path is the conversation's own folder.
  const catalog: { id: string; root: string; kind: 'git' | 'folder' }[] = []
  for (const workspace of workspaces) {
    if (!isAbsolute(workspace.root)) {
      throw new Error('Source workspace roots must be absolute paths')
    }
    const id = `aero-${aeroImportHash(workspace.id).slice(0, 24)}`
    projects.push({
      id,
      sourceId: workspace.id,
      name: basename(workspace.root),
      externalStore: Boolean(workspace.store)
    })
    if (workspace.store) {
      if (!isAbsolute(workspace.store)) {
        throw new Error('External workspace stores must be absolute paths')
      }
      const store = await realpath(workspace.store)
      if (aeroImportPathsOverlap(store, directory)) {
        throw new Error('The rehearsal parent must be outside every external store')
      }
      await collectAeroImportDirectory(snapshot, store, store, join('private-stores', id))
    }
    let projectRoot: string
    try {
      projectRoot = await realpath(workspace.root)
    } catch {
      snapshot.skipped.push({ path: join('projects', id), reason: 'Workspace is unavailable' })
      continue
    }
    if (aeroImportPathsOverlap(projectRoot, directory)) {
      throw new Error('The rehearsal parent must be outside every source project')
    }
    const git = await stat(join(projectRoot, '.git')).then(
      () => true,
      () => false
    )
    catalog.push({ id, root: projectRoot, kind: git ? 'git' : 'folder' })
    for (const name of workspace.store ? ['.nya'] : ['.aerofortress', '.nya']) {
      await collectAeroImportDirectory(
        snapshot,
        projectRoot,
        join(projectRoot, name),
        join('projects', id, name)
      )
    }
  }
  const destination = await mkdtemp(join(directory, 'aero-rehearsal-'))
  const receiptPath = join(destination, 'aero-migration-receipt.json')
  try {
    let capturedBytes = 0
    for (const file of snapshot.files) {
      const captured = await readGuardedFile(file.root, file.source)
      if (captured.status !== 'read') {
        throw new Error('Source file became unavailable during staging')
      }
      const hash = aeroImportHash(captured.text)
      if (file.destination === join('source-profile', 'workspaces.json') && hash !== file.sha256) {
        throw new Error('Workspace registry changed during staging')
      }
      capturedBytes += Buffer.byteLength(captured.text)
      if (capturedBytes > AERO_IMPORT_MAX_BYTES) {
        throw new Error('Snapshot grew past the copy limit')
      }
      file.sha256 = hash
      const target = join(destination, file.destination)
      await mkdir(dirname(target), { recursive: true, mode: 0o700 })
      await writeFile(target, captured.text, { flag: 'wx', mode: 0o600 })
    }
    const now = Date.now()
    const repos: Repo[] = catalog.map((entry) => ({
      id: entry.id,
      path: entry.root,
      displayName: projects.find((project) => project.id === entry.id)?.name ?? entry.id,
      kind: entry.kind,
      badgeColor: '',
      addedAt: now
    }))
    await writeFile(
      join(destination, 'orca-data.json'),
      JSON.stringify(
        {
          schemaVersion: 1,
          repos,
          settings: { telemetry: { optedIn: false } }
        },
        null,
        2
      ),
      { flag: 'wx', mode: 0o600 }
    )
    const receipt = {
      schema: 1,
      status: 'staged',
      createdAt: new Date().toISOString(),
      readyForCutover: false,
      atomicSourceSnapshot: false,
      projects,
      preservedFiles: snapshot.files.map(({ destination: path, sha256 }) => ({ path, sha256 })),
      skipped: snapshot.skipped,
      coverage: inspection.artifacts.map((artifact) => ({
        ...artifact,
        disposition:
          PERSONAL_FILES.includes(artifact.name) || SESSION_DIRECTORIES.includes(artifact.name)
            ? 'snapshot-only'
            : 'unmapped'
      })),
      limitations: [
        'Projects point at the original folders so chats resume where they were written; project mirrors hold a preserved copy of migration metadata only',
        'Chat snapshots preserve Aero history; native adoption runs when Orca opens this profile; provider continuation is verified separately',
        'Credentials, integrations, automations and unknown state are not activated',
        'Confidential stores remain outside project mirrors; native external-store routing is pending',
        'Source files were read individually and may represent different points in time'
      ]
    }
    await writeFile(receiptPath, JSON.stringify(receipt, null, 2), { flag: 'wx', mode: 0o600 })
    return {
      destination,
      receipt: receiptPath,
      preservedFiles: snapshot.files.length,
      skipped: snapshot.skipped.length,
      readyForCutover: false
    }
  } catch {
    await writeFile(
      join(destination, 'MIGRATION_FAILED.txt'),
      'Staging failed. This folder is incomplete; do not launch it. Source data was not changed.\n',
      { mode: 0o600 }
    )
    throw new Error(`Staging failed; incomplete files remain at ${destination}`)
  }
}
