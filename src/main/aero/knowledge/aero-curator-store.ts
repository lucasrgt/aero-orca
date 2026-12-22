import { dirname, join } from 'node:path'
import { lstat, readFile, realpath } from 'node:fs/promises'
import { z } from 'zod'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import { AeroCuratorProposal, type AeroCuratorChange } from '../../../shared/aero/aero-curator'
import { aeroCuratorSubject } from '../../../shared/aero/aero-curator-answer'
import { withFileTransactionLock } from '../../filesystem/file-transaction-lock'
import { writePluginFileAtomically } from '../../plugins/installation/plugin-atomic-file-write'
import { readGuardedFile } from '../aero-workspace-files'
import { openAeroAutonomyDirectory } from '../autonomy/aero-autonomy-store'

/** Past this many unanswered proposals the curator stops looking: more would only cost credit. */
const MAX_WAITING = 20
/** Folders kept only for what was turned down there; one with waiting proposals always stays. */
const MAX_SETTLED_ROOTS = 10
/** Well under what a guarded read accepts, with room for one more answer. */
const MAX_FILE_CHARS = 1_000_000
const MAX_DISMISSED = 200

const Root = lazyZodSchema(() =>
  z.strictObject({
    proposals: z.array(AeroCuratorProposal),
    /** Subjects the owner turned down, oldest first. */
    dismissed: z.array(z.string()),
    /** The checkout the folder is in: a branch can lack the folder while the checkout is still there. */
    worktree: z.string().optional(),
    /** The volume that checkout was on, to tell a deleted one from an unmounted drive. */
    device: z.string().optional()
  })
)
const CuratorFile = lazyZodSchema(() =>
  z.strictObject({
    version: z.literal(1),
    /** Projects whose chats the curator watches, by the autonomy grant key. */
    enabled: z.record(z.string(), z.literal(true)),
    /** By notes folder, least recently written first. */
    roots: z.array(z.tuple([z.string(), Root]))
  })
)
type CuratorFile = z.infer<typeof CuratorFile>
export type AeroCuratorRoot = z.infer<typeof Root>

export async function readAeroCurator(dataDirectory: string): Promise<CuratorFile> {
  const parent = await realpath(dataDirectory)
  const reading = await readGuardedFile(parent, join(parent, 'aero-autonomy', 'curator.json'))
  if (reading.status === 'missing') {
    return { version: 1, enabled: {}, roots: [] }
  }
  if (reading.status !== 'read') {
    throw new Error('The curator file cannot be read')
  }
  try {
    return CuratorFile.parse(JSON.parse(reading.text))
  } catch {
    throw new Error('The curator file is invalid; the existing file has been preserved')
  }
}

export function aeroCuratorRootOf(file: CuratorFile, root: string): AeroCuratorRoot {
  return file.roots.find(([key]) => key === root)?.[1] ?? { proposals: [], dismissed: [] }
}

const deviceOf = async (folder: string): Promise<string> =>
  String((await lstat(folder, { bigint: true })).dev)

const isMissing = (error: unknown): boolean =>
  error instanceof Error && 'code' in error && error.code === 'ENOENT'

/** The checkout holding `folder`; undefined outside git. A submodule comes and goes with the branch. */
async function worktreeOf(folder: string): Promise<string | undefined> {
  const marker = join(folder, '.git')
  const found = await lstat(marker).catch(() => null)
  if (
    found?.isDirectory() ||
    (found?.isFile() && !/\/modules\/(?!.*\/worktrees\/)/.test(await readFile(marker, 'utf8')))
  ) {
    return folder
  }
  return dirname(folder) === folder ? undefined : worktreeOf(dirname(folder))
}

/** Deleted for certain: missing, while the nearest folder left above it is on the same volume. */
async function isGone(worktree: string, device: string): Promise<boolean> {
  for (let folder = worktree; ; folder = dirname(folder)) {
    try {
      const found = await deviceOf(folder)
      return folder !== worktree && found === device
    } catch (error) {
      if (!isMissing(error) || folder === dirname(folder)) {
        return false
      }
    }
  }
}

export function isAeroCuratorFull(file: CuratorFile, root: string): boolean {
  return (
    aeroCuratorRootOf(file, root).proposals.length >= MAX_WAITING ||
    JSON.stringify(file).length > MAX_FILE_CHARS
  )
}

async function change(dataDirectory: string, apply: (file: CuratorFile) => void): Promise<void> {
  const directory = await openAeroAutonomyDirectory(dataDirectory)
  await withFileTransactionLock(join(directory.root, 'curator'), async () => {
    await directory.assertRoot()
    const file = await readAeroCurator(directory.parent)
    apply(file)
    await directory.assertRoot()
    await writePluginFileAtomically(
      join(directory.root, 'curator.json'),
      JSON.stringify(file, null, 2),
      { mode: 0o600 }
    )
  })
}

function changeRoot(
  dataDirectory: string,
  root: string,
  apply: (state: AeroCuratorRoot, file: CuratorFile) => void
): Promise<void> {
  return change(dataDirectory, (file) => {
    const state = aeroCuratorRootOf(file, root)
    apply(state, file)
    file.roots = [
      ...file.roots.filter(([key]) => key !== root),
      [root, state] satisfies [string, AeroCuratorRoot]
    ]
    const settled = file.roots.filter(([, { proposals }]) => proposals.length === 0)
    const dropped = new Set(settled.slice(0, -MAX_SETTLED_ROOTS).map(([key]) => key))
    file.roots = file.roots.filter(([key]) => !dropped.has(key))
  })
}

/** Forgets the folders whose whole checkout was deleted: nobody can decide what waits there. */
export async function forgetGoneAeroCuratorRoots(dataDirectory: string): Promise<void> {
  const { roots } = await readAeroCurator(dataDirectory)
  const gone = new Set<string>()
  for (const [root, { worktree, device }] of roots) {
    if (worktree && device && (await isGone(worktree, device))) {
      gone.add(root)
    }
  }
  if (gone.size > 0) {
    await change(dataDirectory, (file) => {
      file.roots = file.roots.filter(([root]) => !gone.has(root))
    })
  }
}

export function setAeroCuratorEnabled(
  dataDirectory: string,
  project: string,
  enabled: boolean
): Promise<void> {
  return change(dataDirectory, (file) => {
    if (enabled) {
      file.enabled[project] = true
    } else {
      delete file.enabled[project]
    }
  })
}

/** Adds the changes whose subject is neither waiting nor turned down; answers how many were new. */
export async function addAeroCuratorProposals(
  dataDirectory: string,
  root: string,
  proposals: readonly AeroCuratorProposal[]
): Promise<number> {
  let added = 0
  const worktree = await worktreeOf(root).catch(() => undefined)
  const device = worktree && (await deviceOf(worktree).catch(() => undefined))
  await changeRoot(dataDirectory, root, (state, file) => {
    if (isAeroCuratorFull(file, root)) {
      return
    }
    if (worktree && device) {
      Object.assign(state, { worktree, device })
    }
    const taken = new Set([
      // A note may be proposed again after a later chat; a turned-down new note may not.
      ...state.dismissed.filter((subject) => !subject.startsWith('item:')),
      ...state.proposals.map((proposal) => aeroCuratorSubject(proposal.change))
    ])
    for (const proposal of proposals) {
      const subject = aeroCuratorSubject(proposal.change)
      if (!taken.has(subject) && state.proposals.length < MAX_WAITING) {
        taken.add(subject)
        state.proposals.push(proposal)
        added += 1
      }
    }
  })
  return added
}

export function settleAeroCuratorProposal(
  dataDirectory: string,
  root: string,
  id: string,
  dismissed?: AeroCuratorChange
): Promise<void> {
  return changeRoot(dataDirectory, root, (state) => {
    state.proposals = state.proposals.filter((proposal) => proposal.id !== id)
    if (dismissed) {
      state.dismissed = [...state.dismissed, aeroCuratorSubject(dismissed)].slice(-MAX_DISMISSED)
    }
  })
}
