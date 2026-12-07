import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { inspectAeroProfile } from './aero-profile-inspection'
import type * as Definitions from './import-apply/aero-import-definitions'

vi.mock('./import-apply/aero-import-definitions', async (importOriginal) => {
  const actual = await importOriginal<typeof Definitions>()
  return {
    ...actual,
    readAeroRepoDefinitions: (source: Parameters<typeof actual.readAeroRepoDefinitions>[0]) => {
      if (source.sourceId === 'broken') {
        return Promise.reject(new Error(`EIO: i/o error, scandir '${source.folder}'`))
      }
      return actual.readAeroRepoDefinitions(source)
    }
  }
})

const roots: string[] = []
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

it('reports a workspace whose definitions cannot be read without failing the whole inspection', async () => {
  const root = await mkdtemp(join(tmpdir(), 'aero-import-'))
  roots.push(root)
  await mkdir(join(root, 'sessions'))
  await writeFile(
    join(root, 'workspaces.json'),
    JSON.stringify([
      { id: 'broken', root: '/secret-root/broken' },
      { id: 'fine', root: '/secret-root/fine' }
    ])
  )
  const report = await inspectAeroProfile(root)
  expect(report.definitions.map((entry) => entry.sourceId)).toEqual(['broken', 'fine'])
  expect(report.definitions[0].issues).toEqual(['definitions: The definitions could not be read'])
  expect(report.definitions[1].issues).toEqual([])
  // The failure text carried the workspace root, which an inspection never prints.
  expect(JSON.stringify(report)).not.toContain('secret-root')
})
