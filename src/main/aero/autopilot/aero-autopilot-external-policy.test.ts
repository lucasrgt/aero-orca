import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { readAeroExternalMergePolicy } from './aero-autopilot-external-policy'

let root: string
const git = (...args: string[]) =>
  execFileSync(
    'git',
    [
      '-C',
      root,
      '-c',
      'user.name=t',
      '-c',
      'user.email=t@t',
      '-c',
      'commit.gpgsign=false',
      ...args
    ],
    { encoding: 'utf8' }
  ).trim()
const policy = (strategy: string, ci: boolean) =>
  `level = "pr"\nbase_branch = "main"\n[merge]\nstrategy = "${strategy}"\nrequire_ci = ${ci}\n`
const write = (text: string) => writeFile(join(root, '.aerofortress', 'autopilot.toml'), text)

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'aero-af-policy-'))
  await mkdir(join(root, '.aerofortress'))
  git('init', '-q')
})
afterEach(() => rm(root, { recursive: true, force: true }))

test('with no base commit the working tree policy is used, and absent means the defaults', async () => {
  await expect(readAeroExternalMergePolicy(root, undefined)).resolves.toMatchObject({
    merge: { strategy: 'merge', require_ci: true }
  })
  await write(policy('squash', false))
  await expect(readAeroExternalMergePolicy(root, undefined)).resolves.toMatchObject({
    merge: { strategy: 'squash', require_ci: false }
  })
})

test('a tracked policy at the base commit decides [merge], not the loosened working tree', async () => {
  await write(policy('squash', true))
  git('add', '.')
  git('commit', '-q', '-m', 'base')
  const base = git('rev-parse', 'HEAD')
  await write(policy('rebase', false))
  const read = await readAeroExternalMergePolicy(root, base)
  expect(read.merge).toMatchObject({ strategy: 'squash', require_ci: true })
  expect(read.base_branch).toBe('main')
})

test('a base commit that does not track the policy falls back to the working tree', async () => {
  await writeFile(join(root, 'other.txt'), 'x')
  git('add', 'other.txt')
  git('commit', '-q', '-m', 'base')
  await write(policy('rebase', false))
  await expect(readAeroExternalMergePolicy(root, git('rev-parse', 'HEAD'))).resolves.toMatchObject({
    merge: { strategy: 'rebase', require_ci: false }
  })
})

test('a base commit that is not available refuses', async () => {
  await write(policy('squash', true))
  git('add', '.')
  git('commit', '-q', '-m', 'base')
  await expect(readAeroExternalMergePolicy(root, 'c'.repeat(40))).rejects.toThrow(
    'base commit of the run is not available'
  )
})

test('an invalid policy at the base commit refuses', async () => {
  await write('level = "pr"\n[merge]\nstrategy = "yolo"\n')
  git('add', '.')
  git('commit', '-q', '-m', 'base')
  const base = git('rev-parse', 'HEAD')
  await write(policy('squash', true))
  await expect(readAeroExternalMergePolicy(root, base)).rejects.toThrow('not valid')
})

test('a short base commit is not trusted as a commit name, and the file is used', async () => {
  await write(policy('squash', false))
  await expect(readAeroExternalMergePolicy(root, 'abc')).resolves.toMatchObject({
    merge: { strategy: 'squash' }
  })
})
