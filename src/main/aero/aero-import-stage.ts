import { mkdir, mkdtemp, readFile, realpath, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join } from 'node:path'
import { z } from 'zod'
import type { Repo } from '../../shared/repository/repo-types'
import { runProcess } from '@orca/process-host'
import {
  normalizeRuntimePathForComparison,
  normalizeRuntimePathSeparators
} from '../../shared/file-access/cross-platform-path'
import { parseWslUncPath } from '../../shared/file-access/wsl-paths'
import { resolveGitMetadataPath } from '../../shared/git/metadata/git-metadata-path'
import { parseGitdirMarkerPayload } from '../../shared/git/metadata/gitdir-marker-payload'
import { validateAeroDataStore } from './data-store/aero-data-store-mapping'
import { inspectAeroProfile } from './aero-profile-inspection'
import { reportStagedAeroDefinitions } from './import-apply/aero-import-definitions-plan'
import { readGuardedFile } from './aero-workspace-files'
import {
  aeroImportHash,
  aeroImportPathsOverlap,
  collectAeroImportDirectory,
  collectAeroImportFile,
  type AeroImportSnapshot,
  AERO_IMPORT_MAX_BYTES
} from './aero-import-snapshot'

const PERSONAL_FILES = [
  'workspaces.json',
  'SOUL.md',
  'ui-language.json',
  'autopilot.json',
  'mcp-servers.json',
  'quota-alerts.json'
]
const SESSION_DIRECTORIES = ['sessions', 'sessions-archive', 'session-backups']
const workspaceSchema = z.array(
  z.object({
    id: z.string().min(1),
    root: z.string().min(1),
    store: z.string().nullable().optional()
  })
)

const gitSpelling = (path: string) =>
  process.platform === 'win32' ? normalizeRuntimePathSeparators(path) : path

async function gitTopLevel(folder: string): Promise<string | null> {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    GIT_OPTIONAL_LOCKS: '0',
    GIT_TERMINAL_PROMPT: '0'
  }
  // An inherited hook environment would answer for another repository.
  delete env.GIT_DIR
  delete env.GIT_WORK_TREE
  const result = await runProcess({
    program: 'git',
    args: ['-C', folder, 'rev-parse', '--show-toplevel'],
    env,
    timeoutMs: 30_000,
    maxOutputBytes: 64 * 1024
  }).catch(() => null)
  const top =
    result && result.code === 0 && !result.timedOut ? result.stdout.replace(/\r?\n$/, '') : ''
  return top || null
}

/** The project Orca would register for a workspace folder, spelled as Orca's repo detection does:
 *  git's top level with `/` separators on Windows, a WSL checkout by its UNC path, a checkout git
 *  refuses by its `.git` marker, else the folder itself. Chat workspace ids must match it exactly. */
async function orcaProject(folder: string): Promise<{ root: string; kind: 'git' | 'folder' }> {
  const wsl = parseWslUncPath(folder)
  const top = wsl ? null : await gitTopLevel(folder)
  if (top) {
    return { root: gitSpelling(top), kind: 'git' }
  }
  // Orca's marker scan (repo-git-marker-scan): the nearest `.git` upward decides; only a valid one
  // makes a checkout, an invalid one stops the walk and leaves a plain folder.
  for (let dir = folder; ; dir = dirname(dir)) {
    const marker = await gitMarker(join(dir, '.git'))
    if (marker !== 'absent') {
      return marker === 'valid'
        ? { root: wsl ? dir : gitSpelling(dir), kind: 'git' }
        : { root: folder, kind: 'folder' }
    }
    if (dirname(dir) === dir) {
      return { root: folder, kind: 'folder' }
    }
  }
}

const isFile = (path: string) =>
  stat(path).then(
    (entry) => entry.isFile(),
    () => false
  )
const isDirectory = (path: string) =>
  stat(path).then(
    (entry) => entry.isDirectory(),
    () => false
  )

async function isGitDirectory(gitDir: string): Promise<boolean> {
  if (!(await isFile(join(gitDir, 'HEAD')))) {
    return false
  }
  if ((await isDirectory(join(gitDir, 'objects'))) && (await isDirectory(join(gitDir, 'refs')))) {
    return true
  }
  // A linked worktree's gitdir names its common directory.
  const common = await readFile(join(gitDir, 'commondir'), 'utf8').catch(() => null)
  const commonDir = common === null ? null : resolveGitMetadataPath(gitDir, common)
  return (
    commonDir !== null &&
    (await isFile(join(commonDir, 'HEAD'))) &&
    (await isDirectory(join(commonDir, 'objects'))) &&
    (await isDirectory(join(commonDir, 'refs')))
  )
}

async function gitMarker(dotGit: string): Promise<'absent' | 'valid' | 'invalid'> {
  const entry = await stat(dotGit).catch(() => null)
  if (!entry) {
    return 'absent'
  }
  if (entry.isDirectory()) {
    return (await isGitDirectory(dotGit)) ? 'valid' : 'invalid'
  }
  if (!entry.isFile()) {
    return 'invalid'
  }
  const payload = parseGitdirMarkerPayload(await readFile(dotGit, 'utf8').catch(() => ''))
  const gitDir = payload === null ? null : resolveGitMetadataPath(dirname(dotGit), payload)
  return gitDir !== null && (await isGitDirectory(gitDir)) ? 'valid' : 'invalid'
}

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
    /** Whether the mapping `apply` writes for this store would be accepted; never the store's path. */
    storeMapping?: string
    /** The Orca project holding this workspace; several workspaces of one repo share it. */
    repoId?: string
    /** The workspace's own folder, where its conversations ran (may be inside the project). */
    folder?: string
  }[] = []
  // Native chats adopt only in the project of the folder they ran in; one project per path.
  // Where each external store lives, kept in memory: a store is read in place and its path is not reported.
  const storePaths = new Map<string, string>()
  const catalog = new Map<string, { id: string; root: string; kind: 'git' | 'folder' }>()
  for (const workspace of workspaces) {
    if (!isAbsolute(workspace.root)) {
      throw new Error('Source workspace roots must be absolute paths')
    }
    const id = `aero-${aeroImportHash(workspace.id).slice(0, 24)}`
    const entry: (typeof projects)[number] = {
      id,
      sourceId: workspace.id,
      name: basename(workspace.root),
      externalStore: Boolean(workspace.store)
    }
    projects.push(entry)
    if (workspace.store) {
      if (!isAbsolute(workspace.store)) {
        throw new Error('External workspace stores must be absolute paths')
      }
      const store = await realpath(workspace.store)
      if (aeroImportPathsOverlap(store, directory)) {
        throw new Error('The rehearsal parent must be outside every external store')
      }
      storePaths.set(id, store)
      entry.storeMapping = await validateAeroDataStore(workspace.root, store).then(
        () => 'valid',
        (error: unknown) => `refused: ${error instanceof Error ? error.message : 'invalid'}`
      )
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
    const project = await orcaProject(projectRoot)
    const key = normalizeRuntimePathForComparison(project.root)
    const repo = catalog.get(key) ?? { id, ...project }
    catalog.set(key, repo)
    entry.repoId = repo.id
    entry.folder = projectRoot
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
    const repos: Repo[] = [...catalog.values()].map((entry) => ({
      id: entry.id,
      path: entry.root,
      displayName: basename(entry.root) || entry.root,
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
      definitions: await reportStagedAeroDefinitions(destination, projects, storePaths),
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
        'Confidential stores are never copied: apply maps each project to its store in place (aero-data-stores.json in the profile), and the store stays where AeroFortress keeps it',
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
