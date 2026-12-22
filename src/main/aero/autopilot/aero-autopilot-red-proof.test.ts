import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { runAeroAutopilotGit } from './aero-autopilot-git'
import { proveAeroAutopilotRed } from './aero-autopilot-red-proof'
import {
  aeroAutopilotRedVerdict,
  splitAeroAutopilotRegressionChanges
} from '../../../shared/aero/aero-autopilot-regression'

let root: string, repo: string, base: string
const git = (args: string[]) => runAeroAutopilotGit(repo, args).then((text) => text.trim())

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'aero-red-proof-'))
  repo = join(root, 'repo')
  await mkdir(join(repo, 'tests'), { recursive: true })
  await git(['init', '-b', 'main'])
  await git(['config', 'user.name', 'Fixture'])
  await git(['config', 'user.email', 'fixture@example.invalid'])
  await writeFile(join(repo, 'value.cjs'), "module.exports = 'broken'\n")
  await writeFile(join(repo, 'tests', 'old.test.cjs'), '')
  base = await commit('Base')
})
afterEach(() => rm(root, { recursive: true, force: true }))

async function commit(message: string): Promise<string> {
  await git(['add', '-A'])
  await git(['commit', '-m', message])
  return git(['rev-parse', 'HEAD'])
}

async function prove(head: string, build = 'node -e "0"', intact = async () => {}) {
  return proveAeroAutopilotRed({
    root: repo,
    scratch: await mkdtemp(join(root, 'scratch-')),
    base,
    head,
    build,
    test: 'node tests/fix.test.cjs',
    intact
  })
}

// Real git clones and test processes are slow on a loaded Windows runner.
test('a regression test proves a fix only when it fails over the base code', async () => {
  await writeFile(join(repo, 'value.cjs'), "module.exports = 'fixed'\n")
  await writeFile(join(repo, 'added.cjs'), '')
  await rm(join(repo, 'tests', 'old.test.cjs'))
  await writeFile(
    join(repo, 'tests', 'fix.test.cjs'),
    "if (require('../value.cjs') !== 'fixed') process.exit(1)\n"
  )
  const head = await commit('Fix with a regression test')
  expect(await prove(head)).toEqual({ proof: 'red-green', detail: '' })
}, 60_000)

// Real git clones and test processes are slow on a loaded Windows runner.
test('a test that passes without the fix, a broken build and an untested fix stay unproven', async () => {
  await writeFile(join(repo, 'value.cjs'), "module.exports = 'fixed'\n")
  const untested = await commit('Fix without a test')
  expect((await prove(untested)).detail).toContain('no regression test')
  await writeFile(join(repo, 'tests', 'fix.test.cjs'), 'process.exit(0)\n')
  const vacuous = await commit('Vacuous test')
  expect((await prove(vacuous)).detail).toContain('also passes without the fix')
  await writeFile(join(repo, 'tests', 'fix.test.cjs'), 'process.exit(1)\n')
  const broken = await commit('Failing test')
  expect((await prove(broken, 'node -e "process.exit(3)"')).detail).toContain('build fails')
}, 60_000)

// Real git clones and test processes are slow on a loaded Windows runner.
test('an aborted or tampered run is never read as a failing test', async () => {
  await writeFile(join(repo, 'tests', 'fix.test.cjs'), 'process.exit(1)\n')
  const head = await commit('Failing test')
  let calls = 0
  await expect(
    prove(head, 'node -e "0"', async () => {
      if (++calls === 3) {
        throw new Error('Stopped')
      }
    })
  ).rejects.toThrow('Stopped')
}, 60_000)

test('a runner that never started is not a RED', () => {
  expect(aeroAutopilotRedVerdict({ status: 'fail', code: 1, tail: '1 failed' })).toBe('')
  for (const check of [
    { status: 'fail' as const, code: null, tail: '' },
    { status: 'fail' as const, code: 127, tail: '' },
    { status: 'fail' as const, code: 1, tail: "'jest' não é reconhecido como um comando interno" },
    { status: 'timeout' as const, code: null, tail: '' }
  ]) {
    expect(aeroAutopilotRedVerdict(check)).not.toBe('')
  }
  expect(() => splitAeroAutopilotRegressionChanges('R100\0a\0b\0')).toThrow('unexpected change')
})
