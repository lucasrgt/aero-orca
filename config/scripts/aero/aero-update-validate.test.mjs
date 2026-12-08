import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import {
  runBundledCliSmoke,
  validateUnpackedBuild as validateWithCli
} from './aero-update-validate.mjs'

const SHA = 'c'.repeat(40)

// The launcher smoke needs a real build; unit tests stub it and assert it separately.
const validateUnpackedBuild = (args) =>
  validateWithCli({ cliSmoke: () => ({ ok: true, detail: '1.0.0' }), ...args })
const roots = []

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true })
  }
})

function fakeTree({ feed, stamp = SHA } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'aero-validate-'))
  roots.push(dir)
  writeFileSync(join(dir, 'Orca.exe'), Buffer.alloc(2 * 1024 * 1024))
  mkdirSync(join(dir, 'resources'))
  writeFileSync(join(dir, 'resources', 'app.asar'), 'fake')
  mkdirSync(join(dir, 'resources', 'app.asar.unpacked', 'out'), { recursive: true })
  writeFileSync(
    join(dir, 'resources', 'app.asar.unpacked', 'out', 'package.json'),
    JSON.stringify({ commit: stamp })
  )
  if (feed !== undefined) {
    writeFileSync(join(dir, 'resources', 'app-update.yml'), feed)
  }
  return dir
}

const completeListing = [
  '/out/renderer/index.html',
  '/out/renderer/assets/index-abc.js',
  '/out/main/index.js'
]

function fakeAsar({ listing = completeListing, mainSource = `const c="${SHA}"` } = {}) {
  return {
    listPackage: () => listing,
    extractFile: () => Buffer.from(mainSource)
  }
}

it('accepts a complete tree built from the target commit', () => {
  const verdict = validateUnpackedBuild({ dir: fakeTree(), expectedSha: SHA, asar: fakeAsar() })
  expect(verdict).toEqual({ ok: true, problems: [] })
})

it('accepts a commit stamped only in a main chunk, and ignores nested main folders', () => {
  const inChunk = (entry) => ({
    listPackage: () => [
      '/out/renderer/index.html',
      '/out/renderer/assets/index-abc.js',
      '/out/main/index.js',
      entry
    ],
    extractFile: (_asar, file) =>
      Buffer.from(file.split(/[\\/]/).join('/') === entry.slice(1) ? `const c="${SHA}"` : '')
  })
  expect(
    validateUnpackedBuild({
      dir: fakeTree(),
      expectedSha: SHA,
      asar: inChunk('/out/main/chunks/main-startup.js')
    }).ok
  ).toBe(true)
  expect(
    validateUnpackedBuild({
      dir: fakeTree(),
      expectedSha: SHA,
      asar: inChunk('/out/main/aero/other.js')
    }).ok
  ).toBe(false)
})

it('fails closed on an empty renderer, a wrong commit, an upstream feed or an unreadable asar', () => {
  const noAssets = fakeAsar({ listing: ['/out/renderer/index.html', '/out/main/index.js'] })
  expect(validateUnpackedBuild({ dir: fakeTree(), expectedSha: SHA, asar: noAssets }).ok).toBe(
    false
  )
  const otherCommit = fakeAsar({ mainSource: `const c="${'d'.repeat(40)}"` })
  expect(validateUnpackedBuild({ dir: fakeTree(), expectedSha: SHA, asar: otherCommit }).ok).toBe(
    false
  )
  const wrongStamp = fakeTree({ stamp: 'e'.repeat(40) })
  expect(
    validateUnpackedBuild({ dir: wrongStamp, expectedSha: SHA, asar: fakeAsar() }).problems
  ).toContain(`out/package.json does not carry build commit ${SHA}`)
  const feed = fakeTree({ feed: 'provider: github\nowner: stablyai\nrepo: orca\n' })
  expect(
    validateUnpackedBuild({ dir: feed, expectedSha: SHA, asar: fakeAsar() }).problems
  ).toContain('app-update.yml names the upstream release feed')
  const broken = {
    listPackage: () => {
      throw new Error('bad header')
    }
  }
  expect(validateUnpackedBuild({ dir: fakeTree(), expectedSha: SHA, asar: broken }).ok).toBe(false)
  const missingExe = fakeTree()
  rmSync(join(missingExe, 'Orca.exe'))
  expect(validateUnpackedBuild({ dir: missingExe, expectedSha: SHA, asar: fakeAsar() }).ok).toBe(
    false
  )
})

it('rejects a tree whose bundled CLI launcher cannot find the app, and one that prints another version', () => {
  const broken = validateUnpackedBuild({
    dir: fakeTree(),
    expectedSha: SHA,
    asar: fakeAsar(),
    cliSmoke: () => ({
      ok: false,
      detail: 'resources/bin/orca.exe --version failed: Unable to locate Orca.exe'
    })
  })
  expect(broken.ok).toBe(false)
  expect(broken.problems.join(' ')).toContain('Unable to locate Orca.exe')
  expect(runBundledCliSmoke({ cliPath: join(tmpdir(), 'aero-no-such-dir', 'orca.exe') }).ok).toBe(
    false
  )
})
