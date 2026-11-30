import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  symlink,
  writeFile
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { stageAeroImport } from './aero-import-stage'
import { aeroImportPathsOverlap } from './aero-import-snapshot'

const roots: string[] = []
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'aero-stage-'))
  roots.push(root)
  const source = join(root, 'source')
  const parent = join(root, 'rehearsals')
  const project = join(root, 'project')
  await Promise.all(
    [source, parent, join(project, '.aerofortress')].map((path) => mkdir(path, { recursive: true }))
  )
  await writeFile(
    join(source, 'workspaces.json'),
    JSON.stringify([{ id: '../../unsafe', root: project }])
  )
  return { source, parent, project }
}

it('stages a private separate profile and preserves data without enabling credentials or automation', async () => {
  const { source, parent, project } = await fixture()
  const registry = await readFile(join(source, 'workspaces.json'), 'utf8')
  await mkdir(join(source, 'sessions'))
  await writeFile(join(source, 'sessions', 'one.json'), '{"id":"one","workspace":"../../unsafe"}')
  await writeFile(join(source, 'github_token.json'), 'DO_NOT_COPY')
  await writeFile(join(project, '.aerofortress', 'README.md'), 'Project knowledge')
  const result = await stageAeroImport(source, parent)
  const receipt = JSON.parse(await readFile(result.receipt, 'utf8'))
  const catalog = JSON.parse(await readFile(join(result.destination, 'orca-data.json'), 'utf8'))
  expect(catalog.repos).toHaveLength(1)
  // Chats adopt only where they were written, so the project is the original folder.
  expect(catalog.repos[0]).toMatchObject({ path: await realpath(project), kind: 'folder' })
  expect(catalog.repos[0].id).toMatch(/^aero-[a-f0-9]{24}$/)
  const mirror = join(result.destination, 'projects', catalog.repos[0].id)
  expect(await readFile(join(mirror, '.aerofortress', 'README.md'), 'utf8')).toBe(
    'Project knowledge'
  )
  expect(await readdir(join(result.destination, 'source-profile'))).not.toContain(
    'github_token.json'
  )
  expect(receipt.coverage).toContainEqual(
    expect.objectContaining({ name: 'github_token.json', disposition: 'unmapped', imported: false })
  )
  expect(await readFile(join(source, 'workspaces.json'), 'utf8')).toBe(registry)
  expect(receipt).toMatchObject({ readyForCutover: false, atomicSourceSnapshot: false })
  const second = await stageAeroImport(source, parent)
  expect(second.destination).not.toBe(result.destination)
})

it('refuses overlapping source/destination trees and never traverses source links', async () => {
  const { source, parent } = await fixture()
  await expect(stageAeroImport(source, source)).rejects.toThrow('outside the source profile')
  const outside = join(parent, 'outside')
  await mkdir(outside)
  await writeFile(join(outside, 'secret.json'), 'PRIVATE')
  await symlink(
    outside,
    join(source, 'sessions'),
    process.platform === 'win32' ? 'junction' : 'dir'
  )
  const result = await stageAeroImport(source, parent)
  const receipt = JSON.parse(await readFile(result.receipt, 'utf8'))
  expect(receipt.skipped).toContainEqual(
    expect.objectContaining({ path: join('source-profile', 'sessions'), reason: 'skipped' })
  )
  expect(
    receipt.preservedFiles.some((file: { path: string }) => file.path.includes('secret'))
  ).toBe(false)
  expect(aeroImportPathsOverlap(source, parent)).toBe(false)
  expect(aeroImportPathsOverlap(source, join(source, 'nested'))).toBe(true)
})

it('keeps confidential stores outside project mirrors', async () => {
  const { source, parent, project } = await fixture()
  const store = join(source, 'vault')
  await mkdir(store)
  await writeFile(join(store, 'README.md'), 'Confidential knowledge')
  await writeFile(
    join(source, 'workspaces.json'),
    JSON.stringify([{ id: 'private', root: project, store }])
  )
  const result = await stageAeroImport(source, parent)
  const receipt = JSON.parse(await readFile(result.receipt, 'utf8'))
  const id = receipt.projects[0].id
  expect(receipt.projects[0].externalStore).toBe(true)
  expect(await readFile(join(result.destination, 'private-stores', id, 'README.md'), 'utf8')).toBe(
    'Confidential knowledge'
  )
  // A stored workspace keeps its knowledge in the private store, never in its project mirror.
  await expect(
    readdir(join(result.destination, 'projects', id, '.aerofortress'))
  ).rejects.toMatchObject({ code: 'ENOENT' })
})
