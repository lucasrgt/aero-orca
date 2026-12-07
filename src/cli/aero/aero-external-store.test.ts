import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { readAeroWorkspace } from '../../main/aero/aero-workspace-reader'
import { setAeroDataStore } from '../../main/aero/data-store/aero-data-store-mapping'
import { aeroSessionStartContext } from './aero-agent-context'
import { createAeroKanbanTools } from './aero-kanban-tools'
import { createAeroKnowledgeTools } from './aero-knowledge-tools'
import { resolveAeroKnowledgeRoot } from './aero-knowledge-root'

let base: string
let repo: string
let store: string

beforeEach(async () => {
  base = await realpath(await mkdtemp(join(tmpdir(), 'aero-external-store-')))
  repo = join(base, 'repo')
  store = join(base, 'vault', 'confidential')
  await Promise.all([mkdir(repo), mkdir(join(base, 'profile')), mkdir(store, { recursive: true })])
  vi.stubEnv('ORCA_USER_DATA_PATH', join(base, 'profile'))
  await setAeroDataStore(repo, store)
})

afterEach(async () => {
  vi.unstubAllEnvs()
  await rm(base, { recursive: true, force: true })
})

it('keeps every read and write of a confidential project inside its store, leaving the repo untouched', async () => {
  const knowledge = createAeroKnowledgeTools(repo)
  const stored: { id: string } = JSON.parse(
    await knowledge.call('store', {
      slug: 'arch',
      type: 'decision',
      title: 'Keep it private',
      body: 'The store is the truth.',
      provenance: 'dito'
    })
  )
  const kanban = createAeroKanbanTools(repo)
  const added = JSON.parse(await kanban.call('kanban_card_add', { board: 'work', title: 'a card' }))
  await writeFile(join(store, 'autopilot.toml'), 'level = "off"\n')

  expect(await readdir(repo)).toEqual([])
  expect(await readdir(join(store, 'items', 'arch'))).toHaveLength(1)
  expect(await readFile(join(store, 'kanban', 'work.toml'), 'utf8')).toContain('a card')
  expect(added.board_path).toBe('.aerofortress/kanban/work.toml')
  expect(JSON.stringify(added)).not.toContain(JSON.stringify(store).slice(1, -1))

  const snapshot = await readAeroWorkspace(repo)
  expect(snapshot.hasAerofortressDir).toBe(true)
  expect(
    snapshot.itemsByCell.arch.map((item) => [
      item.id,
      item.path.startsWith('.aerofortress/items/arch/')
    ])
  ).toEqual([[stored.id, true]])
  expect(snapshot.boards.map((board) => [board.name, board.path])).toEqual([
    ['work', '.aerofortress/kanban/work.toml']
  ])
  expect(snapshot.autopilot.fileExists).toBe(true)
  expect(snapshot.issues).toEqual([])
  expect(await readdir(repo)).toEqual([])

  expect(await resolveAeroKnowledgeRoot(repo, false)).toBe(repo)
  expect(await aeroSessionStartContext(repo, new Date('2026-06-01T00:00:00Z'))).toContain(
    'Keep it private'
  )
})

it('updates an item in place in the store and refuses, without writing, once the store is gone', async () => {
  const knowledge = createAeroKnowledgeTools(repo)
  const { id }: { id: string } = JSON.parse(
    await knowledge.call('store', {
      slug: 'arch',
      type: 'fact',
      title: 'One',
      body: 'first',
      provenance: 'dito'
    })
  )
  await knowledge.call('store', {
    id,
    slug: 'arch',
    type: 'fact',
    title: 'One',
    body: 'second',
    provenance: 'dito'
  })
  const files = await readdir(join(store, 'items', 'arch'))
  expect(files).toHaveLength(1)
  expect(await readFile(join(store, 'items', 'arch', files[0]), 'utf8')).toContain('second')

  await rm(store, { recursive: true })
  expect(() => createAeroKnowledgeTools(repo)).toThrow(/external AeroFortress store/)
  await expect(
    knowledge.call('store', {
      slug: 'arch',
      type: 'fact',
      title: 'Two',
      body: 'x',
      provenance: 'dito'
    })
  ).rejects.toThrow(/external AeroFortress store/)
  expect(await readdir(repo)).toEqual([])
  const snapshot = await readAeroWorkspace(repo)
  expect(snapshot.hasAerofortressDir).toBe(false)
  expect(snapshot.autopilot.valid).toBe(false)
  expect(snapshot.issues.map((issue) => issue.reason).join()).not.toContain(store)
})
