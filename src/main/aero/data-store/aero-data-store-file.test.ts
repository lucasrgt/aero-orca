import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { installFakeAppEnvironment } from '../../../../config/scripts/test-runtime/environment/vitest-host-ports-setup'
import { resolveAeroDataLocation } from './aero-data-location'
import {
  AERO_DATA_STORES_FILE,
  aeroUserDataPath,
  renderAeroDataStores
} from './aero-data-store-file'

let base: string

beforeEach(async () => {
  base = await realpath(await mkdtemp(join(tmpdir(), 'aero-user-data-')))
})

afterEach(async () => {
  vi.unstubAllEnvs()
  await rm(base, { recursive: true, force: true })
})

it('reads the profile of the app itself, not an ORCA_USER_DATA_PATH that points elsewhere', async () => {
  const app = join(base, 'app-profile')
  const stray = join(base, 'stray-profile')
  const repo = join(base, 'repo')
  const store = join(base, 'vault', 'confidential')
  await Promise.all([mkdir(app), mkdir(stray), mkdir(repo), mkdir(store, { recursive: true })])
  await writeFile(
    join(app, AERO_DATA_STORES_FILE),
    renderAeroDataStores([{ project: repo, store }])
  )
  installFakeAppEnvironment({ getPath: () => app })
  vi.stubEnv('ORCA_USER_DATA_PATH', stray)

  expect(aeroUserDataPath()).toBe(app)
  // What injection hands to agents is the app's profile too, so both see the same mapping.
  expect((await resolveAeroDataLocation(repo)).external).toBe(true)
})
