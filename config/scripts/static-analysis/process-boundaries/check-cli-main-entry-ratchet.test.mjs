import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import {
  findUnlistedCliMainImports,
  runtimeRelativeSpecifiers
} from './check-cli-main-entry-ratchet.mjs'

const roots = []

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true })
  }
})

function fixture(files, entries) {
  const root = mkdtempSync(join(tmpdir(), 'cli-main-entries-'))
  roots.push(root)
  const all = {
    'config/build-plugins/cli-main-entry-names.ts': `export const CLI_MAIN_ENTRY_NAMES = [${entries
      .map((entry) => `'${entry}'`)
      .join(', ')}] as const\n`,
    'src/shared/keep.ts': 'export {}\n',
    ...files
  }
  for (const [file, text] of Object.entries(all)) {
    mkdirSync(join(root, dirname(file)), { recursive: true })
    writeFileSync(join(root, file), text)
  }
  return root
}

it('keeps only imports TypeScript emits as runtime requires', () => {
  const source = `
import type { A } from './a'
import { type B } from './b'
import { C, type D } from './c'
import { E } from './e'
import { F } from './f'
import './g'
export type { H } from './h'
export { I } from './i'
export * from './j'
const k = await import('./k')
const l = require('./l')
export const e: E = F
type Alias = typeof C
const d: D | undefined = undefined
`
  // C and E are read only as types, so tsc elides './c' and './e'; F is a value read.
  expect(runtimeRelativeSpecifiers(source)).toEqual(['./f', './g', './i', './j', './k', './l'])
})

it('treats a class extends clause as a value read', () => {
  expect(
    runtimeRelativeSpecifiers(`import { Base } from './base'\nexport class X extends Base {}\n`)
  ).toEqual(['./base'])
})

it('reads types only under implements or an interface extends', () => {
  const source = `
import { A } from './a'
import { B } from './b'
import { C } from './c'
import { D } from './d'
export class X extends A implements B {}
export interface Y extends C {}
export const z = D<string>
`
  expect(runtimeRelativeSpecifiers(source)).toEqual(['./a', './d'])
})

it('scans shipped helpers with test-like names but not .test/.spec files or bot evals', () => {
  const root = fixture(
    {
      'src/main/aero/m1.ts': 'export const m1 = 1\n',
      'src/main/aero/m2.ts': 'export const m2 = 1\n',
      'src/main/aero/m3.mts': 'export const m3 = 1\n',
      'src/main/aero/m4/index.tsx': 'export const m4 = 1\n',
      'src/cli/plugins/authoring/plugin-test-runner.ts': `import { m1 } from '../../../main/aero/m1'\nexport const a = m1\n`,
      'src/cli/testing/helper.ts': `import { m2 } from '../../main/aero/m2'\nexport const b = m2\n`,
      'src/cli/aero/x.ts': `import { m3 } from '../../main/aero/m3.mjs'\nimport { m4 } from '../../main/aero/m4'\nexport const c = [m3, m4]\n`,
      'src/cli/aero/x.spec.tsx': `import { m1 } from '../../main/aero/m1'\nexport const d = m1\n`,
      'src/cli/bot-automation-eval/eval.ts': `import { m1 } from '../../main/aero/m1'\nexport const e = m1\n`
    },
    []
  )
  expect(findUnlistedCliMainImports(root).map(({ name }) => name)).toEqual([
    'aero/m1',
    'aero/m2',
    'aero/m3',
    'aero/m4/index'
  ])
})

it('reports a CLI runtime import of a src/main module missing from the entry names', () => {
  const root = fixture(
    {
      'src/main/aero/import-apply/aero-import-apply.ts': 'export const apply = 1\n',
      'src/main/aero/listed.ts': 'export const listed = 1\n',
      'src/cli/aero/aero-import.ts': `import { apply } from '../../main/aero/import-apply/aero-import-apply'\nimport { listed } from '../../main/aero/listed'\nexport const x = [apply, listed]\n`
    },
    ['aero/listed']
  )
  expect(findUnlistedCliMainImports(root)).toEqual([
    {
      name: 'aero/import-apply/aero-import-apply',
      importers: ['src/cli/aero/aero-import.ts']
    }
  ])
})

it('passes when every runtime import is listed and ignores types, tests and bot evals', () => {
  const root = fixture(
    {
      'src/main/aero/listed.ts': 'export const listed = 1\nexport type T = 1\n',
      'src/main/bots/not-shipped.ts': 'export const bot = 1\n',
      'src/cli/aero/uses.ts': `import { listed } from '../../main/aero/listed'\nimport type { T } from '../../main/aero/listed'\nexport const x: T = listed as never\n`,
      'src/cli/aero/uses.test.ts': `import { bot } from '../../main/bots/not-shipped'\nexport const y = bot\n`,
      'src/cli/bot-automation-eval/eval.ts': `import { bot } from '../../main/bots/not-shipped'\nexport const z = bot\n`
    },
    ['aero/listed']
  )
  expect(findUnlistedCliMainImports(root)).toEqual([])
})
