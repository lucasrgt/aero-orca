import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { listAeroInbox } from '../../main/aero/inbox/aero-inbox-store'
import { createAeroInboxTools } from './aero-inbox-tools'

let base: string

beforeEach(async () => {
  base = await mkdtemp(join(tmpdir(), 'aero-inbox-tools-'))
  await mkdir(join(base, 'project'))
  vi.stubEnv('ORCA_USER_DATA_PATH', join(base, 'profile'))
})
afterEach(async () => {
  vi.unstubAllEnvs()
  await rm(base, { recursive: true, force: true })
})

it('answers in bounded parts that lose no note, and marks read only what it returned', async () => {
  const project = join(base, 'project')
  const tools = createAeroInboxTools(project)
  for (let index = 0; index < 12; index += 1) {
    await tools.call('notify', { summary: `note ${index}`, body: '"'.repeat(4000) })
  }
  const seen = (answer: string): string[] => answer.match(/note \d+/g) ?? []
  const first = await tools.call('inbox', { ack: true })
  expect(first.length).toBeLessThan(21_000)
  expect(first).toContain(`${12 - seen(first).length} older notes remain`)
  const { notes } = await listAeroInbox(project)
  expect(notes.filter((note) => note.read).map((note) => note.summary)).toEqual(seen(first))

  const all = seen(first)
  for (let answer = first; answer.includes('remain, '); all.push(...seen(answer))) {
    const skip = Number(/skip: (\d+)/.exec(answer)?.[1])
    answer = await tools.call('inbox', { skip })
  }
  expect(all.toSorted()).toEqual(notes.map((note) => note.summary).toSorted())
})
