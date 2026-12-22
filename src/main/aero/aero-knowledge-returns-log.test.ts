import { build } from 'esbuild'
import { execFile } from 'node:child_process'
import { appendFile, mkdir, mkdtemp, readdir, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { readAeroReturns, recordAeroReturn } from './aero-knowledge-returns-log'

let profile: string
let project: string
beforeEach(async () => {
  profile = await realpath(await mkdtemp(join(tmpdir(), 'aero-returns-')))
  project = join(profile, 'project')
  await mkdir(project)
})
afterEach(() => rm(profile, { recursive: true, force: true }))

it('keeps every line when several agent processes write at once', async () => {
  const script = join(profile, 'writer.cjs')
  await build({
    stdin: {
      contents: `
        import { recordAeroReturn } from './aero-knowledge-returns-log'
        async function main() {
          const [project, profile] = process.argv.slice(2)
          const ids = Array.from({ length: 80 }, (_, index) => 'note-' + index + '-'.repeat(30))
          for (let index = 0; index < 50; index += 1) {
            await recordAeroReturn(project, { kind: 'pull', op: 'read', ids }, profile)
          }
        }
        main()
      `,
      resolveDir: resolve('src/main/aero'),
      loader: 'ts'
    },
    outfile: script,
    bundle: true,
    platform: 'node',
    format: 'cjs',
    external: ['electron'],
    logLevel: 'silent'
  })
  await Promise.all(
    Array.from({ length: 4 }, () =>
      promisify(execFile)(process.execPath, [script, project, profile])
    )
  )
  expect((await readAeroReturns(project, profile)).pulls).toBe(200)
  // Bundles a script and starts four processes that wait on one lock.
}, 60_000)

it('skips a line a crash cut short, counts used notes and drops old files', async () => {
  const day = 24 * 60 * 60_000
  const now = Date.parse('2026-03-20T12:00:00Z')
  const pull = (ids: string[], at: number) =>
    recordAeroReturn(project, { kind: 'pull', op: 'explore', ids }, profile, at)
  await recordAeroReturn(
    project,
    { kind: 'pack', tokens: 900, ids: ['a', 'b'] },
    profile,
    now - day
  )
  await pull(['a', 'z'], now - 2 * day)
  await pull(['b'], now - 9 * day)
  const [folder] = await readdir(join(profile, 'aero-knowledge-returns'))
  const file = (name: string) => join(profile, 'aero-knowledge-returns', folder, name)
  await appendFile(file('2026-03-19.jsonl'), '{"kind":"pull","at":17')
  await writeFile(file('2026-01-01.jsonl'), '')
  expect(await readAeroReturns(project, profile, now)).toEqual({
    pack: { tokens: 900, notes: 2, used: 1 },
    chats: 1,
    packTokens: 900,
    pulls: 1,
    previousPulls: 1,
    byPull: { explore: 1 }
  })
  expect(await readdir(join(profile, 'aero-knowledge-returns', folder))).not.toContain(
    '2026-01-01.jsonl'
  )
})
