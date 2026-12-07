import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { assertForkRemote, parseUpdateOptions } from './aero-update-options.mjs'
import {
  acquireBuildLock,
  promoteToStaged,
  readStaged,
  swapIntoPlace
} from './aero-update-staging.mjs'

const roots = []

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true })
  }
})

function tempRoot() {
  const root = mkdtempSync(join(tmpdir(), 'aero-staging-'))
  roots.push(root)
  return root
}

function tree(dir, marker) {
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'Orca.exe'), marker)
  return dir
}

it('never exposes a half-built tree and keeps one staged build', () => {
  const work = tempRoot()
  const shaA = 'a'.repeat(40)
  const shaB = 'b'.repeat(40)
  promoteToStaged({
    builtDir: tree(join(work, 'built-a'), 'A'),
    workDir: work,
    sha: shaA,
    version: '1'
  })
  expect(readStaged(work)?.sha).toBe(shaA)
  promoteToStaged({
    builtDir: tree(join(work, 'built-b'), 'B'),
    workDir: work,
    sha: shaB,
    version: '2'
  })
  expect(readStaged(work)?.sha).toBe(shaB)
  expect(existsSync(join(work, `staged-${shaA}`))).toBe(false)
  expect(existsSync(join(work, `staged-${shaB}.partial`))).toBe(false)
})

it('swaps the staged tree in, keeps the old one as .prev, and drops an older .prev', () => {
  const root = tempRoot()
  const install = tree(join(root, 'install'), 'old')
  tree(`${install}.prev`, 'ancient')
  const staged = tree(join(root, 'staged'), 'new')
  swapIntoPlace({ stagedDir: staged, installDir: install, lockTimeoutMs: 0 })
  expect(readFileSync(join(install, 'Orca.exe'), 'utf8')).toBe('new')
  expect(readFileSync(join(`${install}.prev`, 'Orca.exe'), 'utf8')).toBe('old')
})

it('puts the old install back when the new tree cannot be moved in', () => {
  const root = tempRoot()
  const install = tree(join(root, 'install'), 'old')
  expect(() =>
    swapIntoPlace({ stagedDir: join(root, 'missing'), installDir: install, lockTimeoutMs: 0 })
  ).toThrow()
  expect(readFileSync(join(install, 'Orca.exe'), 'utf8')).toBe('old')
})

it('allows one build at a time and takes over a stale lock', () => {
  const work = tempRoot()
  const release = acquireBuildLock(work)
  expect(() => acquireBuildLock(work)).toThrow(/Another build is running/)
  release()
  writeFileSync(join(work, 'build.lock'), JSON.stringify({ pid: 2 ** 22, startedAt: 1 }))
  acquireBuildLock(work)()
})

it('builds only from the fork remote', () => {
  expect(() => assertForkRemote('https://github.com/stablyai/orca.git')).toThrow()
  const options = parseUpdateOptions(['--install', '--no-shortcut'], { LOCALAPPDATA: 'C:\\L' })
  expect(options.repoUrl).toBe('https://github.com/lucasrgt/aero-orca.git')
  expect(options.shortcutPath).toBeNull()
  expect(() =>
    parseUpdateOptions(['--repo-url', 'https://github.com/stablyai/orca.git'], {
      LOCALAPPDATA: 'C-L'
    })
  ).toThrow()
})
