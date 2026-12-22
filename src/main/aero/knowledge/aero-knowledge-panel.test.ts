import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  createAeroKnowledge,
  listAeroKnowledge,
  readAeroKnowledge,
  removeAeroKnowledge,
  updateAeroKnowledge
} from './aero-knowledge-panel'

let root: string
const allow = async (path: string) => path
const draft = {
  cell: 'billing',
  type: 'fact',
  title: 'Gateway timeout',
  body: 'Thirty seconds.',
  tags: ['gateway'],
  provenance: 'dito',
  evidence: 'settings.ts',
  decay: 'stable'
}
const filter = { q: '', type: '', tag: '', cell: '', state: 'all', sort: 'recent' }

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'aero-knowledge-panel-')))
  await mkdir(join(root, '.aerofortress', 'items'), { recursive: true })
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

const folder = () => join(root, '.aerofortress', 'items', 'billing')

describe('changes made on the Knowledge page', () => {
  it('refuses to overwrite or delete a note another process changed since it was read', async () => {
    const { id } = await createAeroKnowledge({ path: root, draft }, allow)
    const opened = await readAeroKnowledge({ path: root, id }, allow)
    const [file] = await readdir(folder())
    const text = await readFile(join(folder(), file), 'utf8')
    // An editor or a git checkout changes the text and leaves the `updated` stamp as it was.
    const changed = text.replace('Thirty seconds.', 'Sixty seconds.')
    await writeFile(join(folder(), file), changed)

    const revision = opened?.revision
    await expect(updateAeroKnowledge({ path: root, id, revision, draft }, allow)).rejects.toThrow(
      'changed since it was read'
    )
    await expect(removeAeroKnowledge({ path: root, id, revision }, allow)).rejects.toThrow(
      'changed since it was read'
    )
    expect(await readFile(join(folder(), file), 'utf8')).toBe(changed)
  })

  it('deletes every copy of the note and nothing else', async () => {
    const { id } = await createAeroKnowledge({ path: root, draft }, allow)
    const kept = await createAeroKnowledge(
      { path: root, draft: { ...draft, title: 'Other note' } },
      allow
    )
    const file = (await readdir(folder())).find((name) => name.startsWith(id.slice(0, 8))) ?? ''
    await writeFile(join(folder(), 'leftover.md'), await readFile(join(folder(), file)))
    await listAeroKnowledge({ path: root, filter, refresh: true }, allow)
    const revision = (await readAeroKnowledge({ path: root, id }, allow))?.revision

    await removeAeroKnowledge({ path: root, id, revision }, allow)

    const left = await listAeroKnowledge({ path: root, filter, refresh: true }, allow)
    expect(left.rows.map((row) => row.id)).toEqual([kept.id])
    expect(await readdir(folder())).toHaveLength(1)
  })

  it('edits and deletes a note that carries no dates', async () => {
    await mkdir(folder(), { recursive: true })
    await writeFile(
      join(folder(), 'plain.md'),
      '---\nid: plain-note\nslug: billing\ntype: fact\ntitle: Plain\n---\nOld text.\n'
    )
    const read = () => readAeroKnowledge({ path: root, id: 'plain-note' }, allow)
    const opened = await read()
    await updateAeroKnowledge(
      { path: root, id: 'plain-note', revision: opened?.revision, draft },
      allow
    )
    const edited = await read()
    expect(edited?.body.trim()).toBe('Thirty seconds.')
    await removeAeroKnowledge({ path: root, id: 'plain-note', revision: edited?.revision }, allow)
    expect(await read()).toBeNull()
  })

  it('starts no store of its own when the parent store is not authorized', async () => {
    const child = join(root, 'packages', 'app')
    await mkdir(child, { recursive: true })
    const childOnly = async (path: string): Promise<string> => {
      if (path !== child) {
        throw new Error('Access denied')
      }
      return path
    }
    await expect(createAeroKnowledge({ path: child, draft }, childOnly)).rejects.toThrow(
      'may not open'
    )
    expect(await readdir(child)).toEqual([])
  })

  it('writes nothing when the path is not authorized', async () => {
    const deny = async (): Promise<string> => {
      throw new Error('Access denied')
    }
    await expect(createAeroKnowledge({ path: root, draft }, deny)).rejects.toThrow('Access denied')
    expect(await readdir(join(root, '.aerofortress', 'items'))).toEqual([])
  })
})
