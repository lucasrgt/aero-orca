import { execFileSync } from 'node:child_process'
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
import { dirname, join, sep } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { stageAeroImport } from './aero-import-stage'
import { aeroImportPathsOverlap } from './aero-import-snapshot'

const roots: string[] = []
afterEach(async () => {
  vi.unstubAllEnvs()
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
  await writeFile(join(source, 'autopilot.json'), '{"repos":{"../../unsafe":"pr"}}')
  await writeFile(join(source, 'mcp-servers.json'), '{"servers":[],"overrides":{}}')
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
  // `import apply` reads the grant levels from this snapshot.
  expect(await readFile(join(result.destination, 'source-profile', 'autopilot.json'), 'utf8')).toBe(
    '{"repos":{"../../unsafe":"pr"}}'
  )
  // The personal MCP servers ride in the snapshot for `import apply`.
  expect(await readdir(join(result.destination, 'source-profile'))).toContain('mcp-servers.json')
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
    expect.objectContaining({
      path: join('source-profile', 'sessions'),
      reason: 'is a symbolic link; skipped'
    })
  )
  expect(
    receipt.preservedFiles.some((file: { path: string }) => file.path.includes('secret'))
  ).toBe(false)
  expect(aeroImportPathsOverlap(source, parent)).toBe(false)
  expect(aeroImportPathsOverlap(source, join(source, 'nested'))).toBe(true)
})

it('reports confidential stores without copying them', async () => {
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
  expect(receipt.projects[0].storeMapping).toBe('valid')
  expect(JSON.stringify(receipt)).not.toContain(JSON.stringify(store).slice(1, -1))
  await expect(readdir(join(result.destination, 'private-stores'))).rejects.toMatchObject({
    code: 'ENOENT'
  })
  // A stored workspace keeps its knowledge in the private store, never in its project mirror.
  await expect(
    readdir(join(result.destination, 'projects', id, '.aerofortress'))
  ).rejects.toMatchObject({ code: 'ENOENT' })
})

it('registers workspaces inside one repo as one project and keeps each workspace folder', async () => {
  const { source, parent, project } = await fixture()
  execFileSync('git', ['init', '-q', project])
  const [api, web] = [join(project, 'api'), join(project, 'web')]
  await Promise.all([mkdir(api), mkdir(web)])
  await writeFile(
    join(source, 'workspaces.json'),
    JSON.stringify([
      { id: 'api', root: api },
      { id: 'web', root: web }
    ])
  )
  const result = await stageAeroImport(source, parent)
  const receipt = JSON.parse(await readFile(result.receipt, 'utf8'))
  const catalog = JSON.parse(await readFile(join(result.destination, 'orca-data.json'), 'utf8'))
  const top = execFileSync('git', ['-C', api, 'rev-parse', '--show-toplevel'], {
    encoding: 'utf8'
  }).trim()
  expect(catalog.repos).toEqual([expect.objectContaining({ kind: 'git', path: top })])
  expect(receipt.projects).toEqual([
    expect.objectContaining({ repoId: catalog.repos[0].id, folder: await realpath(api) }),
    expect.objectContaining({ repoId: catalog.repos[0].id, folder: await realpath(web) })
  ])
})

it('reads the checkout marker upward when git cannot answer, as Orca does', async () => {
  const { source, parent, project } = await fixture()
  // Keep git from answering for a repository that might enclose the temp folder.
  vi.stubEnv('GIT_CEILING_DIRECTORIES', dirname(project))
  // A marker Orca's scan accepts (HEAD file, objects/, refs/) but git refuses (HEAD is garbage).
  await Promise.all(
    ['objects', 'refs'].map((name) => mkdir(join(project, '.git', name), { recursive: true }))
  )
  await writeFile(join(project, '.git', 'HEAD'), 'not a ref')
  const sub = join(project, 'sub')
  const loose = join(parent, '..', 'loose')
  await Promise.all([mkdir(sub), mkdir(join(loose, '.git'), { recursive: true })])
  await writeFile(
    join(source, 'workspaces.json'),
    JSON.stringify([
      { id: 'sub', root: sub },
      { id: 'loose', root: loose }
    ])
  )
  const result = await stageAeroImport(source, parent)
  const catalog = JSON.parse(await readFile(join(result.destination, 'orca-data.json'), 'utf8'))
  const root = await realpath(project)
  expect(catalog.repos).toEqual([
    expect.objectContaining({
      kind: 'git',
      path: process.platform === 'win32' ? root.replaceAll(sep, '/') : root,
      displayName: 'project'
    }),
    // An empty `.git` is invalid to Orca: the workspace stays a plain folder.
    expect.objectContaining({ kind: 'folder', path: await realpath(loose) })
  ])
})

it('stages the personal autonomy settings but never the Telegram or API credentials', async () => {
  const { source, parent } = await fixture()
  await writeFile(join(source, 'quota-alerts.json'), '{"sessionPct":95}')
  await writeFile(join(source, 'api.json'), '{"token":"API_SECRET"}')
  await writeFile(join(source, 'telegram.json'), '{"token":"BOT_SECRET_TOKEN","enabled":true}')
  const result = await stageAeroImport(source, parent)
  const staged = join(result.destination, 'source-profile')
  expect(await readFile(join(staged, 'quota-alerts.json'), 'utf8')).toBe('{"sessionPct":95}')
  expect(await readdir(staged)).not.toContain('telegram.json')
  expect(await readdir(staged)).not.toContain('api.json')
  expect(await readFile(result.receipt, 'utf8')).not.toMatch(/SECRET/)
})
