import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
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
  const summaries = Array.from({ length: 12 }, (_, index) => `note ${index}`)
  await Promise.all(summaries.map((summary) => depositAeroInbox(project, { summary }, profile)))
  const notes = await listAeroInbox(project, profile)
  expect(notes.map((note) => note.summary).toSorted()).toEqual(summaries.toSorted())
  expect(await readdir(project)).toEqual([])
  const left = await ackAeroInbox(project, [notes[0].id], profile)
  expect(left.filter((note) => note.read).map((note) => note.id)).toEqual([notes[0].id])
})

it('shares one inbox between a checkout and its linked worktree', async () => {
  const worktree = join(base, 'worktree')
  const admin = join(project, '.git', 'worktrees', 'w')
  await mkdir(admin, { recursive: true })
  await mkdir(worktree)
  await writeFile(join(worktree, '.git'), `gitdir: ${admin}\n`)
  await writeFile(join(admin, 'commondir'), '../..\n')
  await writeFile(join(admin, 'gitdir'), `${join(worktree, '.git')}\n`)
  await depositAeroInbox(worktree, { summary: 'from the worktree' }, profile)
  expect((await listAeroInbox(project, profile)).map((note) => note.summary)).toEqual([
    'from the worktree'
  ])
})

it('keeps a file it cannot read beside the fresh one instead of writing over it', async () => {
  await depositAeroInbox(project, { summary: 'first' }, profile)
  const directory = aeroInboxDirectory(profile)
  const [name] = await readdir(directory)
  await writeFile(join(directory, name), '{"schema":9}')
  await depositAeroInbox(project, { summary: 'second' }, profile)
  const kept = (await readdir(directory)).find((entry) => entry.endsWith('.unreadable'))
  expect(await readFile(join(directory, kept ?? ''), 'utf8')).toBe('{"schema":9}')
  expect((await listAeroInbox(project, profile)).map((note) => note.summary)).toEqual(['second'])
})
