import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { runAeroAutopilotGit } from './aero-autopilot-git'
import { proveAeroAutopilotRed } from './aero-autopilot-red-proof'
import {
  aeroAutopilotRedVerdict,
  isAeroAutopilotBug,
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

const NAME = 'the value is fixed'
const BOUND = [{ index: 1, test_path: 'tests/fix.test.cjs', test_name: NAME }]
/** A test file for `node --test`; the body runs inside the bound test. */
const testFile = (body: string, before = '') =>
  `const test = require('node:test'); const assert = require('node:assert')
${before}
test('${NAME}', () => { ${body} })
`
const ASSERT_FIXED = "assert.strictEqual(require('../value.cjs'), 'fixed')"

async function prove(
  head: string,
  options: Partial<Parameters<typeof proveAeroAutopilotRed>[0]> = {}
) {
  const candidate = await mkdtemp(join(root, 'candidate-'))
  await runAeroAutopilotGit(root, ['clone', '--quiet', repo, candidate])
  await runAeroAutopilotGit(candidate, ['checkout', '--quiet', '--detach', head])
  return proveAeroAutopilotRed({
    root: repo,
    candidate,
    scratch: await mkdtemp(join(root, 'scratch-')),
    base,
    head,
    bindings: BOUND,
    build: 'node -e "0"',
    test: 'node --test tests/fix.test.cjs',
    intact: async () => {},
    ...options
  })
}

async function fixWith(body: string, before = ''): Promise<string> {
  await writeFile(join(repo, 'value.cjs'), "module.exports = 'fixed'\n")
  await writeFile(join(repo, 'added.cjs'), "module.exports = 'fixed'\n")
  await writeFile(join(repo, 'tests', 'fix.test.cjs'), testFile(body, before))
  return commit('Fix with a regression test')
}

// Real git clones and test processes are slow on a loaded Windows runner.
test('a regression test proves a fix when it fails on an assertion over the base code, twice', async () => {
  await rm(join(repo, 'tests', 'old.test.cjs'))
  const head = await fixWith(ASSERT_FIXED)
  expect(await prove(head)).toEqual({ proof: 'red-green', detail: '' })
  // The same failing test proves nothing while no criterion names it.
  expect((await prove(head, { bindings: [] })).detail).toContain('no criterion is bound')
}, 90_000)

// Real git clones and test processes are slow on a loaded Windows runner.
test('a missing module or script without the fix is not a failing test', async () => {
  const outside = await fixWith(
    "assert.strictEqual(added, 'fixed')",
    "const added = require('../added.cjs')"
  )
  expect(await prove(outside)).toMatchObject({ proof: 'unproven' })
  const inside = await fixWith("assert.strictEqual(require('../added.cjs'), 'fixed')")
  expect((await prove(inside)).detail).toContain('not on a failed assertion')
  // The script exists only with the fix, as when package.json gains it.
  const head = await fixWith(ASSERT_FIXED)
  expect(
    await prove(head, { test: 'node added.cjs && node --test tests/fix.test.cjs' })
  ).toMatchObject({
    proof: 'unproven'
  })
}, 90_000)

// Real git clones and test processes are slow on a loaded Windows runner.
test('a vacuous test, a broken build, an untested fix, a flaky test and a kill stay unproven', async () => {
  await writeFile(join(repo, 'value.cjs'), "module.exports = 'fixed'\n")
  const untested = await commit('Fix without a test')
  expect((await prove(untested)).detail).toContain('no regression test')
  const vacuous = await fixWith('')
  expect((await prove(vacuous)).detail).toContain('also passes without the fix')
  const real = await fixWith(ASSERT_FIXED)
  expect((await prove(real, { build: 'node -e "process.exit(3)"' })).detail).toContain(
    'build fails'
  )
  // Fails on its first run in each checkout only.
  const flaky = await fixWith(
    "const fs = require('node:fs'); const first = !fs.existsSync('ran'); fs.writeFileSync('ran', ''); assert.ok(!first)"
  )
  expect((await prove(flaky)).detail).toContain('did not pass again with the fix')
  const killed = await fixWith("process.kill(process.pid, 'SIGKILL')")
  expect(await prove(killed)).toMatchObject({ proof: 'unproven' })
}, 120_000)

// Real git clones and test processes are slow on a loaded Windows runner.
test('an aborted or tampered run is never read as a failing test', async () => {
  const head = await fixWith(ASSERT_FIXED)
  let calls = 0
  await expect(
    prove(head, {
      intact: async () => {
        if (++calls === 3) {
          throw new Error('Stopped')
        }
      }
    })
  ).rejects.toThrow('Stopped')
}, 60_000)

test('cut output, a kill and a runner that never started are not a RED', () => {
  const failing = `✖ ${NAME} (1ms)\n  AssertionError [ERR_ASSERTION]: no\n      at tests/fix.test.cjs:4:9`
  const red = { status: 'fail' as const, detail: '', output: failing }
  expect(aeroAutopilotRedVerdict(red, [{ path: 'tests/fix.test.cjs', name: NAME }])).toBe('')
  for (const check of [
    { ...red, detail: 'its output was cut' },
    { ...red, status: 'timeout' as const },
    { ...red, status: 'pass' as const },
    { ...red, output: "'jest' não é reconhecido como um comando interno" }
  ]) {
    expect(aeroAutopilotRedVerdict(check, [{ path: 'tests/fix.test.cjs', name: NAME }])).not.toBe(
      ''
    )
  }
  expect(() => splitAeroAutopilotRegressionChanges('R100\0a\0b\0')).toThrow('unexpected change')
})

test('a card is a bug by its category, pipeline, label or title, in English and Portuguese', () => {
  const card = { title: 'Add a dark theme', category: '', pipeline: '', desc: '' }
  expect(isAeroAutopilotBug(card)).toBe(false)
  expect(isAeroAutopilotBug({ ...card, category: 'Bug' })).toBe(true)
  expect(isAeroAutopilotBug({ ...card, category: 'bugfix' })).toBe(true)
  expect(isAeroAutopilotBug({ ...card, category: 'debugger' })).toBe(false)
  expect(isAeroAutopilotBug({ ...card, pipeline: 'bugfix' })).toBe(true)
  expect(isAeroAutopilotBug({ ...card, desc: 'x\nLabels: ui, bug' })).toBe(true)
  for (const title of [
    'Fix the login redirect',
    '[Bug] Login loops',
    'Login has a bug',
    'Corrigir o redirecionamento do login',
    'Correção do login',
    'Login com erro ao salvar'
  ]) {
    expect([title, isAeroAutopilotBug({ ...card, title })]).toEqual([title, true])
  }
  for (const title of ['Prefix every label', 'Adicionar tema escuro', 'Tolerar ferrolhos']) {
    expect([title, isAeroAutopilotBug({ ...card, title })]).toEqual([title, false])
  }
})
