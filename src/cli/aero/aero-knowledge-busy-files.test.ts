import type * as FsPromises from 'node:fs/promises'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { aeroKnowledgeRevision, splitAeroNoteFiles } from './aero-knowledge-corpus'
import { createAeroKnowledgeTools, type AeroKnowledgeTools } from './aero-knowledge-tools'

const disk = vi.hoisted(() => ({
  /** Runs before a note file is deleted; what it throws is what the filesystem answers. */
  beforeDelete: async (_path: string): Promise<void> => {}
}))
vi.mock('node:fs/promises', async (original) => {
  const real = await original<typeof FsPromises>()
  return {
    ...real,
    unlink: async (path: string) => {
      if (path.endsWith('.md')) {
        await disk.beforeDelete(path)
      }
      await real.unlink(path)
    }
  }
})

const note = {
  slug: 'arch',
  type: 'fact',
  title: 'First title',
  body: 'As written.',
  tags: [],
  provenance: 'dito'
}
const busy = () => Object.assign(new Error('busy'), { code: 'EBUSY' })
const id = 'aaaaaaaa-note'
let root: string
let folder: string
let tools: AeroKnowledgeTools
const revision = async () => aeroKnowledgeRevision(await tools.owner.corpus(), id) ?? ''
const old = () => join(folder, 'aaaaaaaa-first-title.md')

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'aero-busy-'))
  folder = join(root, '.aerofortress', 'items', 'arch')
  await mkdir(folder, { recursive: true })
  tools = createAeroKnowledgeTools(root)
  await tools.owner.create(id, note)
})

afterEach(async () => {
  disk.beforeDelete = async () => {}
  await rm(root, { recursive: true, force: true })
})

/** The first try finds the file busy because an editor is saving it; the next one would succeed. */
function saveDuringFirstDelete(): void {
  let tries = 0
  disk.beforeDelete = async (path) => {
    tries += 1
    if (tries === 1) {
      await writeFile(path, (await readFile(path, 'utf8')).replace('As written.', 'Just saved.'))
      throw busy()
    }
  }
}

it('keeps what an editor saved in the old file while a retitle was removing it', async () => {
  const read = await revision()
  saveDuringFirstDelete()
  await tools.owner.update(id, { ...note, title: 'Second title' }, read)
  expect(await readFile(old(), 'utf8')).toContain('Just saved.')
  expect(await readdir(folder)).toHaveLength(2)
})

it('keeps what an editor saved while the note was being deleted', async () => {
  const read = await revision()
  saveDuringFirstDelete()
  await expect(tools.owner.remove(id, read)).rejects.toThrow('changed since it was read')
  expect(await readFile(old(), 'utf8')).toContain('Just saved.')
})

it('names the old file that a retitle could not remove', async () => {
  const read = await revision()
  disk.beforeDelete = async () => {
    throw busy()
  }
  await tools.owner.update(id, { ...note, title: 'Second title' }, read)
  expect(splitAeroNoteFiles(await tools.owner.corpus(), id)).toEqual([
    '.aerofortress/items/arch/aaaaaaaa-second-title.md',
    '.aerofortress/items/arch/aaaaaaaa-first-title.md'
  ])
})
