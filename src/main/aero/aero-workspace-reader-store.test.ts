import type * as fsPromises from 'node:fs/promises'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { installFakeAppEnvironment } from '../../../config/scripts/test-runtime/environment/vitest-host-ports-setup'
import { readAeroWorkspace } from './aero-workspace-reader'
import { setAeroDataStore } from './data-store/aero-data-store-mapping'
import { readAeroRepoDefinitions } from './import-apply/aero-import-definitions'

const denied = vi.hoisted(() => ({ name: '' }))

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual: typeof fsPromises = await importOriginal()
  return {
    ...actual,
    // One unreadable file, failing the way a real denied read does: with its full path in the message.
    open: async (...args: Parameters<typeof actual.open>) => {
      if (denied.name !== '' && String(args[0]).endsWith(denied.name)) {
        throw Object.assign(new Error(`EACCES: permission denied, open '${String(args[0])}'`), {
          code: 'EACCES'
        })
      }
      return actual.open(...args)
    }
  }
})

let base: string
let repo: string
let store: string

beforeEach(async () => {
  base = await realpath(await mkdtemp(join(tmpdir(), 'aero-reader-store-')))
  repo = join(base, 'repo')
  store = join(base, 'vault', 'secret-client')
  await Promise.all([mkdir(repo), mkdir(join(base, 'profile')), mkdir(store, { recursive: true })])
  installFakeAppEnvironment({ getPath: () => join(base, 'profile') })
  await setAeroDataStore(repo, store)
})

afterEach(async () => {
  denied.name = ''
  await rm(base, { recursive: true, force: true })
})

it('reports an unreadable item of a mapped store without the store path', async () => {
  await mkdir(join(store, 'items', 'arch'), { recursive: true })
  await writeFile(join(store, 'items', 'arch', 'locked.md'), 'x')
  denied.name = 'locked.md'

  const snapshot = await readAeroWorkspace(repo)
  const reasons = snapshot.issues.map((issue) => `${issue.path} ${issue.reason}`).join('\n')
  expect(reasons).toContain('could not be read')
  expect(reasons).toContain('.aerofortress')
  expect(reasons).not.toContain('secret-client')
  expect(JSON.stringify(snapshot)).not.toContain('secret-client')
})

it('reports an unreadable definition of a confidential store without the store path', async () => {
  await mkdir(join(store, 'routines'), { recursive: true })
  await writeFile(join(store, 'routines', 'nightly.md'), 'x')
  denied.name = 'nightly.md'

  const source = { sourceId: 'c', name: 'c', folder: repo, base: store, confidential: true }
  const failure = await readAeroRepoDefinitions(source).then(
    (defs) => JSON.stringify(defs.issues),
    (error: unknown) =>
      error instanceof Error ? `${error.message}\n${error.stack}` : String(error)
  )
  expect(failure).not.toContain('secret-client')
})
