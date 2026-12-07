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
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { installFakeAppEnvironment } from '../../../../config/scripts/test-runtime/environment/vitest-host-ports-setup'
import {
  currentAeroDataLocation,
  guardAeroStoreIo,
  hasAeroData,
  pinAeroDataLocation,
  redactAeroStoreText,
  resolveAeroDataLocation
} from './aero-data-location'
import {
  configureAeroStoreWatch,
  ensureAeroStoreWatch,
  aeroStoreWatchCount,
  sweepAeroStoreWatches
} from './aero-data-store-watch'
import {
  clearAeroDataStore,
  listAeroDataStores,
  setAeroDataStore,
  validateAeroDataStore
} from './aero-data-store-mapping'
import { AERO_DATA_STORES_FILE } from './aero-data-store-file'

let base: string
let profile: string
let repo: string
let store: string

beforeEach(async () => {
  base = await realpath(await mkdtemp(join(tmpdir(), 'aero-data-store-')))
  profile = join(base, 'profile')
  repo = join(base, 'repo')
  store = join(base, 'vault', 'secret')
  await Promise.all([mkdir(profile), mkdir(repo), mkdir(store, { recursive: true })])
  installFakeAppEnvironment({ getPath: () => profile })
})

afterEach(async () => {
  vi.unstubAllEnvs()
  await rm(base, { recursive: true, force: true })
})

describe('resolving the data folder', () => {
  it('uses <repo>/.aerofortress when nothing is mapped', async () => {
    const location = await resolveAeroDataLocation(repo)
    expect(location).toMatchObject({ external: false, guard: repo, base: ['.aerofortress'] })
    expect(location.dataDir).toBe(join(repo, '.aerofortress'))
    expect(await hasAeroData(repo)).toBe(false)
  })

  it('uses the mapped store in place, with the store as the guard', async () => {
    await setAeroDataStore(repo, store)
    expect(await resolveAeroDataLocation(repo)).toMatchObject({
      external: true,
      guard: store,
      base: [],
      dataDir: store
    })
    expect(await hasAeroData(repo)).toBe(true)
    expect(await readdir(repo)).toEqual([])
  })

  it('maps a linked worktree to the store of its primary checkout', async () => {
    execFileSync('git', ['init', '-q', repo])
    execFileSync('git', [
      '-C',
      repo,
      '-c',
      'user.name=t',
      '-c',
      'user.email=t@t',
      'commit',
      '-q',
      '--allow-empty',
      '-m',
      'x'
    ])
    const worktree = join(base, 'wt')
    execFileSync('git', ['-C', repo, 'worktree', 'add', '-q', worktree])
    await setAeroDataStore(repo, store)
    expect(await resolveAeroDataLocation(await realpath(worktree))).toMatchObject({
      external: true,
      dataDir: store
    })
  })

  it('refuses, and never falls back to the repo, when the mapped store is gone or the mapping is corrupt', async () => {
    await setAeroDataStore(repo, store)
    await rm(store, { recursive: true })
    await expect(resolveAeroDataLocation(repo)).rejects.toThrow(/external AeroFortress store/)
    await expect(resolveAeroDataLocation(repo)).rejects.not.toThrow(store)
    await writeFile(join(profile, AERO_DATA_STORES_FILE), '{not json')
    await expect(resolveAeroDataLocation(repo)).rejects.toThrow(/mapping is invalid/)
  })
})

describe('validating a store', () => {
  it('refuses relative paths, links, files and overlap with the project', async () => {
    await expect(validateAeroDataStore('repo', store)).rejects.toThrow(/absolute/)
    const file = join(base, 'file')
    await writeFile(file, 'x')
    await expect(validateAeroDataStore(repo, file)).rejects.toThrow(/existing folder/)
    const link = join(base, 'link')
    await symlink(store, link, process.platform === 'win32' ? 'junction' : 'dir')
    await expect(validateAeroDataStore(repo, link)).rejects.toThrow(/not a link/)
    const inside = join(repo, 'vault')
    await mkdir(inside)
    await expect(validateAeroDataStore(repo, inside)).rejects.toThrow(/contain each other/)
    await expect(validateAeroDataStore(repo, repo)).rejects.toThrow(/contain each other/)
  })

  it('accepts a store in a git repo only when that repo ignores it', async () => {
    const other = join(base, 'other')
    await mkdir(join(other, 'stores', 'a'), { recursive: true })
    await mkdir(join(other, 'stores', 'b'), { recursive: true })
    execFileSync('git', ['init', '-q', other])
    await writeFile(join(other, '.gitignore'), 'stores/a/\n')
    await expect(validateAeroDataStore(repo, join(other, 'stores', 'b'))).rejects.toThrow(
      /inside another git repository/
    )
    await expect(validateAeroDataStore(repo, join(other, 'stores', 'a'))).resolves.toMatchObject({
      store: join(other, 'stores', 'a')
    })
  })
})

describe('managing the mapping', () => {
  it('sets, lists without paths of the store leaking into errors, replaces and clears', async () => {
    await setAeroDataStore(repo, store)
    const second = join(base, 'vault', 'second')
    await mkdir(second)
    await setAeroDataStore(repo, second)
    expect(await listAeroDataStores()).toEqual([{ project: repo, store: second, status: 'ok' }])
    expect(JSON.parse(await readFile(join(profile, AERO_DATA_STORES_FILE), 'utf8'))).toEqual({
      schema: 1,
      stores: [{ project: repo, store: second }]
    })
    expect(await clearAeroDataStore(repo)).toBe(true)
    expect(await clearAeroDataStore(repo)).toBe(false)
    expect((await resolveAeroDataLocation(repo)).external).toBe(false)
  })
})

describe('the worktree pointer', () => {
  it('is believed only when the worktree admin folder points back at the folder', async () => {
    execFileSync('git', ['init', '-q', repo])
    execFileSync('git', [
      '-C',
      repo,
      '-c',
      'user.name=t',
      '-c',
      'user.email=t@t',
      'commit',
      '-q',
      '--allow-empty',
      '-m',
      'x'
    ])
    const worktree = join(base, 'wt')
    execFileSync('git', ['-C', repo, 'worktree', 'add', '-q', worktree])
    await setAeroDataStore(repo, store)
    const forged = join(base, 'forged')
    await mkdir(forged)
    await writeFile(join(forged, '.git'), await readFile(join(worktree, '.git'), 'utf8'))
    expect((await resolveAeroDataLocation(await realpath(worktree))).external).toBe(true)
    expect((await resolveAeroDataLocation(await realpath(forged))).external).toBe(false)
  })
})

describe('keys', () => {
  it.runIf(process.platform === 'win32')(
    'finds a mapping through another spelling of the path',
    async () => {
      await setAeroDataStore(repo, store)
      expect((await resolveAeroDataLocation(repo.toUpperCase())).external).toBe(true)
      expect((await resolveAeroDataLocation(repo.toLowerCase())).dataDir).toBe(store)
    }
  )
})

describe('git and the store', () => {
  it('allows a store that is its own repository', async () => {
    execFileSync('git', ['init', '-q', store])
    await expect(validateAeroDataStore(repo, store)).resolves.toMatchObject({ store })
  })

  it('refuses when git cannot run, instead of assuming the store is safe', async () => {
    vi.stubEnv('PATH', join(base, 'no-git'))
    await expect(validateAeroDataStore(repo, store)).rejects.toThrow(/git could not check/)
  })
})

describe('one location per server', () => {
  it('refuses to read or write once the mapping moved under a pinned location', async () => {
    await setAeroDataStore(repo, store)
    const pinned = await pinAeroDataLocation(repo)
    expect((await currentAeroDataLocation(pinned)).dataDir).toBe(store)
    await clearAeroDataStore(repo)
    await expect(currentAeroDataLocation(pinned)).rejects.toThrow(
      /changed while this process was running/
    )
    const other = join(base, 'vault', 'other')
    await mkdir(other)
    await setAeroDataStore(repo, other)
    await expect(currentAeroDataLocation(pinned)).rejects.toThrow(
      /changed while this process was running/
    )
  })
})

describe('no store path leaves', () => {
  it('rewrites the store prefix of an IO error to .aerofortress, keeping its class', async () => {
    await setAeroDataStore(repo, store)
    const location = await resolveAeroDataLocation(repo)
    class Marker extends Error {}
    const failing = guardAeroStoreIo(location, async () => {
      throw Object.assign(new Marker(`EACCES: denied, open '${join(store, 'kanban', 'a.toml')}'`), {
        path: join(store, 'kanban', 'a.toml')
      })
    })
    await expect(failing).rejects.toBeInstanceOf(Marker)
    await expect(failing).rejects.not.toThrow(store)
    expect(redactAeroStoreText(location, `bad ${store.replaceAll('\\', '/')}/x`)).toBe(
      'bad .aerofortress/x'
    )
  })
})

describe('live refresh of a mapped store', () => {
  it('announces store edits as project paths, never the store path, and stops when closed', async () => {
    await setAeroDataStore(repo, store)
    await mkdir(join(store, 'kanban'))
    const sent: { worktreePath: string; events: { absolutePath: string }[] }[] = []
    let open = true
    configureAeroStoreWatch({
      send: (_root, payload) => void sent.push(payload),
      isOpen: () => open
    })
    try {
      await ensureAeroStoreWatch(repo)
      await writeFile(join(store, 'kanban', 'work.toml'), 'name = "work"')
      await vi.waitFor(() => expect(sent.length).toBeGreaterThan(0), { timeout: 5000 })
      expect(sent[0].worktreePath).toBe(repo)
      expect(sent[0].events[0].absolutePath).toBe(
        join(repo, '.aerofortress', 'kanban', 'work.toml')
      )
      expect(JSON.stringify(sent)).not.toContain(JSON.stringify(store).slice(1, -1))
      open = false
      await sweepAeroStoreWatches(Number.MAX_SAFE_INTEGER)
      expect(aeroStoreWatchCount()).toBe(0)
    } finally {
      configureAeroStoreWatch(null)
    }
  })
})
