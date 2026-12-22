import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { AERO_INBOX_SET_ASIDE_KIND } from '../../../shared/aero/aero-inbox'
import {
  ackAeroInbox,
  aeroInboxDirectory,
  depositAeroInbox,
  listAeroInbox
} from './aero-inbox-store'

let base: string
let profile: string
let project: string

beforeEach(async () => {
  base = await mkdtemp(join(tmpdir(), 'aero-inbox-'))
  profile = join(base, 'profile')
  project = join(base, 'project')
  await mkdir(project)
})
afterEach(() => rm(base, { recursive: true, force: true }))

it('loses no note when several writers deposit at once, and writes nothing into the project', async () => {
  const written = Array.from({ length: 12 }, (_, index) => `note ${index}`)
  await Promise.all(written.map((summary) => depositAeroInbox(project, { summary }, profile)))
  const { notes } = await listAeroInbox(project, profile)
  expect(notes.map((note) => note.summary).toSorted()).toEqual(written.toSorted())
  expect(await readdir(project)).toEqual([])
  const left = await ackAeroInbox(project, [notes[0].id], profile)
  expect(left.notes.filter((note) => note.read).map((note) => note.id)).toEqual([notes[0].id])
})

async function linkWorktree(common: string, name: string): Promise<string> {
  const worktree = join(base, name)
  const admin = join(common, 'worktrees', name)
  await mkdir(admin, { recursive: true })
  await mkdir(worktree)
  await writeFile(join(worktree, '.git'), `gitdir: ${admin}\n`)
  await writeFile(join(admin, 'commondir'), '../..\n')
  await writeFile(join(admin, 'gitdir'), `${join(worktree, '.git')}\n`)
  return worktree
}

const summaries = async (root: string): Promise<string[]> =>
  (await listAeroInbox(root, profile)).notes.map((note) => note.summary)

it('shares one inbox between a checkout and its linked worktree', async () => {
  const worktree = await linkWorktree(join(project, '.git'), 'worktree')
  await depositAeroInbox(worktree, { summary: 'from the worktree' }, profile)
  expect(await summaries(project)).toEqual(['from the worktree'])
})

it('shares one inbox between worktrees of a bare clone, never with the clone beside it', async () => {
  const [one, two] = [
    await linkWorktree(join(base, 'repos', 'foo.git'), 'foo-1'),
    await linkWorktree(join(base, 'repos', 'foo.git'), 'foo-2')
  ]
  const other = await linkWorktree(join(base, 'repos', 'bar.git'), 'bar-1')
  await depositAeroInbox(one, { summary: 'foo' }, profile)
  expect(await summaries(two)).toEqual(['foo'])
  expect(await summaries(other)).toEqual([])
})

it('says a file is unreadable, and copies it aside before a fresh one replaces it', async () => {
  await depositAeroInbox(project, { summary: 'first' }, profile)
  const directory = aeroInboxDirectory(profile)
  const [name] = await readdir(directory)
  await writeFile(join(directory, name), '\0\0\0')
  const unreadable = { notes: [], unreadable: true }
  expect(await listAeroInbox(project, profile)).toEqual(unreadable)
  expect(await ackAeroInbox(project, 'all', profile)).toEqual(unreadable)
  await depositAeroInbox(project, { summary: 'second' }, profile)
  const { notes } = await listAeroInbox(project, profile)
  expect(notes.map((note) => note.kind).toSorted()).toEqual([AERO_INBOX_SET_ASIDE_KIND, 'note'])
  const aside = notes.find((note) => note.kind === AERO_INBOX_SET_ASIDE_KIND)?.body ?? ''
  expect(await readFile(aside, 'utf8')).toBe('\0\0\0')
})
