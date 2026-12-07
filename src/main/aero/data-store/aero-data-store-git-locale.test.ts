import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { installFakeAppEnvironment } from '../../../../config/scripts/test-runtime/environment/vitest-host-ports-setup'
import { validateAeroDataStore } from './aero-data-store-mapping'

const calls: { envs: NodeJS.ProcessEnv[] } = vi.hoisted(() => ({ envs: [] }))

vi.mock('@orca/process-host', () => ({
  runProcess: async (options: { env?: NodeJS.ProcessEnv }) => {
    calls.envs.push(options.env ?? {})
    return {
      code: 128,
      stdout: '',
      stderr: 'fatal: not a git repository (or any of the parent directories): .git',
      timedOut: false
    }
  }
}))

let base: string

beforeEach(async () => {
  base = await realpath(await mkdtemp(join(tmpdir(), 'aero-git-locale-')))
  installFakeAppEnvironment({ getPath: () => join(base, 'profile') })
  vi.stubEnv('LANG', 'pt_BR.UTF-8')
  vi.stubEnv('LC_ALL', 'pt_BR.UTF-8')
  vi.stubEnv('LANGUAGE', 'pt_BR')
})

afterEach(async () => {
  calls.envs = []
  vi.unstubAllEnvs()
  await rm(base, { recursive: true, force: true })
})

it('asks git in the C locale, so "not a git repository" is recognised on a translated git', async () => {
  const repo = join(base, 'repo')
  const store = join(base, 'vault')
  await Promise.all([mkdir(repo), mkdir(store)])

  await expect(validateAeroDataStore(repo, store)).resolves.toMatchObject({ store })
  expect(calls.envs.length).toBeGreaterThan(0)
  for (const env of calls.envs) {
    expect(env).toMatchObject({ LC_ALL: 'C', LANG: 'C', LANGUAGE: '' })
  }
})
