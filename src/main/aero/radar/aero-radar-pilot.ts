import { lstat, mkdir, readdir, realpath, rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import {
  aeroRadarPilotPrompt,
  recordAeroRadarPilot
} from '../../../shared/aero/radar/aero-radar-pilot'
import { parseAeroRadarPilot } from '../../../shared/aero/radar/aero-radar-answer'
import { AERO_RADAR_PILOT_FOLDER } from '../../../shared/aero/radar/aero-radar-import'
import type { AeroRadarSettings } from '../../../shared/aero/radar/aero-radar-settings'
import { radarLine } from '../../../shared/aero/radar/aero-radar-text'
import type { AeroRadarFinding, AeroRadarPilot } from '../../../shared/aero/radar/aero-radar-tree'
import { runAeroAutopilotGit } from '../autopilot/aero-autopilot-git'
import type { AeroRadarTask } from './aero-radar-round'

const MAX_SLUG = 40
/** A pilot that failed keeps its folder, and the next try gets a new one. */
const MAX_FOLDERS = 50

const isMissing = (error: unknown): boolean =>
  error instanceof Error && 'code' in error && error.code === 'ENOENT'
const isTaken = (error: unknown): boolean =>
  error instanceof Error && 'code' in error && error.code === 'EEXIST'

/** Lowercase words of the title and the start of the id: no separator or dot of the title survives. */
export function aeroRadarPilotSlug(title: string, id: string): string {
  const plain = (text: string) =>
    text
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .slice(0, MAX_SLUG)
      .replace(/^-+|-+$/g, '')
  const tag = id
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .slice(0, 6)
  return [plain(title) || 'pilot', tag].filter(Boolean).join('-')
}

/** Refuses a place inside a Git repository: a pilot must not land in a project. */
async function assertOutsideRepository(folder: string): Promise<void> {
  for (let at = folder; ; at = dirname(at)) {
    const found = await lstat(join(at, '.git')).catch((error: unknown) => {
      if (isMissing(error)) {
        return null
      }
      throw error
    })
    if (found) {
      throw new Error(`Pilots are not written inside a Git repository (${at})`)
    }
    if (dirname(at) === at) {
      return
    }
  }
}

/** A new, empty folder for one pilot; one that exists is never written into. */
export async function createAeroRadarPilotFolder(
  pilots: string,
  title: string,
  id: string
): Promise<{ name: string; path: string }> {
  await mkdir(pilots, { recursive: true })
  const root = await realpath(pilots)
  await assertOutsideRepository(root)
  const slug = aeroRadarPilotSlug(title, id)
  for (let number = 1; number <= MAX_FOLDERS; number += 1) {
    const name = number === 1 ? slug : `${slug}-${number}`
    const path = join(root, name)
    try {
      await mkdir(path)
      return { name, path }
    } catch (error) {
      if (!isTaken(error)) {
        throw error
      }
    }
  }
  throw new Error(`Too many pilots of this finding in ${root}`)
}

/** The folder of a pilot, for the owner to open. The name may come from an edited or imported file. */
export async function aeroRadarPilotPath(pilots: string, name: string): Promise<string> {
  const path = join(pilots, name)
  if (
    !AERO_RADAR_PILOT_FOLDER.test(name) ||
    !(await lstat(path).then(
      (found) => found.isDirectory(),
      () => false
    ))
  ) {
    throw new Error('The folder of this pilot no longer exists')
  }
  return path
}

/** One commit made by the app. A `.git` the agent wrote could carry settings that run code. */
async function commitPilot(folder: string, title: string): Promise<void> {
  const entries = await readdir(folder, { recursive: true, withFileTypes: true })
  for (const entry of entries.filter(({ name }) => name.toLowerCase() === '.git')) {
    await rm(join(entry.parentPath, entry.name), { recursive: true, force: true })
  }
  const git = (...args: string[]) => runAeroAutopilotGit(folder, args)
  await git('init', '-q')
  await git('add', '-A')
  await git(
    '-c',
    'user.name=Radar',
    '-c',
    'user.email=radar@localhost',
    '-c',
    'commit.gpgsign=false',
    'commit',
    '-q',
    '--no-verify',
    '-m',
    `Radar pilot: ${title}`
  )
}

/** Writes an example project for a finding, in a folder of its own, and leaves it to the owner. */
export function aeroRadarPilotTask(
  settings: AeroRadarSettings,
  chain: readonly AeroRadarFinding[],
  target: AeroRadarFinding,
  pilots: string,
  now: Date
): AeroRadarTask {
  // Until it ends well it reads as interrupted, which is what a crash of the app leaves.
  let pilot: AeroRadarPilot = {
    status: 'failed',
    folder: '',
    started_at: now.toISOString(),
    finished_at: '',
    decided_at: '',
    summary: '',
    how_to_run: '',
    needs: [],
    error: 'interrupted'
  }
  let path = ''
  return {
    prompt: aeroRadarPilotPrompt(settings, chain, target),
    task: 'pilot',
    open: async (change) => {
      const folder = await createAeroRadarPilotFolder(pilots, target.title, target.id)
      path = folder.path
      pilot = { ...pilot, folder: folder.name }
      await change((tree) => recordAeroRadarPilot(tree, target.id, pilot))
      return path
    },
    read: async (answer, at) => {
      const said = parseAeroRadarPilot(answer)
      if (!said) {
        throw new Error('no-answer')
      }
      const readme = await lstat(join(path, 'README.md')).catch(() => null)
      if (!readme?.isFile()) {
        throw new Error('no-readme')
      }
      // The files are there and usable without the commit, so its failure is only told.
      const error = await commitPilot(path, target.title).then(
        () => '',
        (reason: unknown) => radarLine(String(reason), 300)
      )
      const done = {
        ...pilot,
        ...said,
        status: 'ready',
        finished_at: at.toISOString(),
        error
      } as const
      return {
        found: [],
        board: null,
        pilot: done,
        apply: (tree) => ({ tree: recordAeroRadarPilot(tree, target.id, done), kept: [] })
      }
    },
    fail: (tree, error, at) =>
      recordAeroRadarPilot(tree, target.id, { ...pilot, error, finished_at: at.toISOString() })
  }
}
