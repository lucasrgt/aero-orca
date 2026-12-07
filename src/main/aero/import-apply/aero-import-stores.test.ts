import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { installFakeAppEnvironment } from '../../../../config/scripts/test-runtime/environment/vitest-host-ports-setup'
import { AERO_DATA_STORES_FILE } from '../data-store/aero-data-store-file'
import { resolveAeroDataLocation } from '../data-store/aero-data-location'
import { applyAeroImport } from './aero-import-apply'

let base: string
let folder: string
let store: string

beforeEach(async () => {
  base = await realpath(await mkdtemp(join(tmpdir(), 'aero-import-stores-')))
  folder = join(base, 'clickfy')
  store = join(base, 'vault', 'clickfy')
  await Promise.all([mkdir(folder), mkdir(store, { recursive: true })])
  await writeFile(join(store, 'secret.md'), 'confidential')
})

afterEach(async () => {
  vi.unstubAllEnvs()
  await rm(base, { recursive: true, force: true })
})

async function stageWith(registry: unknown) {
  const stage = join(base, 'aero-rehearsal-x')
  await mkdir(join(stage, 'source-profile'), { recursive: true })
  await writeFile(join(stage, 'source-profile', 'workspaces.json'), JSON.stringify(registry))
  await writeFile(
    join(stage, 'aero-migration-receipt.json'),
    JSON.stringify({
      schema: 1,
      status: 'staged',
      createdAt: '2026-01-01T00:00:00.000Z',
      projects: [
        {
          id: 'aero-c',
          sourceId: 'clickfy',
          name: 'clickfy',
          externalStore: true,
          repoId: 'aero-c',
          folder
        }
      ]
    })
  )
  await writeFile(
    join(stage, 'orca-data.json'),
    JSON.stringify({
      schemaVersion: 1,
      repos: [
        {
          id: 'aero-c',
          path: folder,
          displayName: 'clickfy',
          kind: 'folder',
          badgeColor: '',
          addedAt: 1
        }
      ],
      settings: {}
    })
  )
  return {
    stage,
    profile: join(base, 'data', 'aero-orca'),
    dryRun: false,
    refusedProfiles: [join(base, 'data', 'orca')],
    isProfileRunning: async () => false
  }
}

it('writes the store mapping into the new profile, in place, reporting no path', async () => {
  const options = await stageWith([{ id: 'clickfy', root: folder, store }])
  const report = await applyAeroImport(options)
  expect(report.stores).toEqual([{ project: 'clickfy', status: 'mapped' }])
  expect(JSON.stringify(report)).not.toContain(JSON.stringify(store).slice(1, -1))
  const mapping = JSON.parse(await readFile(join(options.profile, AERO_DATA_STORES_FILE), 'utf8'))
  expect(mapping.stores).toEqual([{ project: folder, store }])
  expect(await readdir(store)).toEqual(['secret.md'])
  expect(await readdir(options.profile)).not.toContain('private-stores')
  installFakeAppEnvironment({ getPath: () => options.profile })
  expect((await resolveAeroDataLocation(folder)).dataDir).toBe(store)
})

it('refuses the whole apply, writing no profile, when a store cannot be mapped', async () => {
  await rm(store, { recursive: true })
  const options = await stageWith([{ id: 'clickfy', root: folder, store }])
  await expect(applyAeroImport(options)).rejects.toThrow(/workspace "clickfy" cannot be mapped/)
  await expect(readdir(options.profile)).rejects.toMatchObject({ code: 'ENOENT' })
  const dry = await applyAeroImport({ ...options, dryRun: true })
  expect(dry.stores[0]).toMatchObject({ project: 'clickfy', status: 'refused' })
})
