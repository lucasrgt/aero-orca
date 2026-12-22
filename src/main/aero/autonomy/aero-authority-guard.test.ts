import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { guardAeroAuthority, type AeroAuthorityGuard } from './aero-authority-guard'
import { mutateAeroAutonomyControl, readAeroAutonomyControl } from './aero-autonomy-store'

let data: string, autonomy: string, other: string, guard: AeroAuthorityGuard
const project = '/fixture/project'
const grant = (level: 'pr' | 'merge') =>
  mutateAeroAutonomyControl(data, project, { action: 'grant', level, note: '' })
const levels = async () => Object.values((await readAeroAutonomyControl(data)).grants)
/** What a shell inside the run can do: edit the file without going through the app. */
async function forgeMerge(): Promise<void> {
  const path = join(autonomy, 'control.json')
  await writeFile(path, (await readFile(path, 'utf8')).replaceAll('"pr"', '"merge"'))
}

beforeEach(async () => {
  data = await mkdtemp(join(tmpdir(), 'aero-authority-'))
  autonomy = join(data, 'aero-autonomy')
  other = join(data, 'aero-autopilot', randomUUID())
  await mkdir(other, { recursive: true })
  await writeFile(join(other, 'run.json'), '{"state":"review"}')
  await grant('pr')
  guard = await guardAeroAuthority(data)
})
afterEach(async () => {
  await guard.release()
  await rm(data, { recursive: true, force: true })
})

test('a grant raised from inside a run is never honoured, is put back and fails the run', async () => {
  const before = await readFile(join(autonomy, 'control.json'), 'utf8')
  await guard.assertIntact()
  await forgeMerge()
  expect(await levels()).toEqual(['pr'])
  await expect(guard.assertIntact()).rejects.toThrow('control.json')
  expect(await readFile(join(autonomy, 'control.json'), 'utf8')).toBe(before)
  // Putting the file back does not clear the run.
  await expect(guard.assertIntact()).rejects.toThrow('control.json')
  expect(await guard.release()).toBeInstanceOf(Error)
  expect(await levels()).toEqual(['pr'])
})

test('the owner may change the controls during a run, and that write launders nothing', async () => {
  await grant('merge')
  await guard.assertIntact()
  expect(await levels()).toEqual(['merge'])
  await grant('pr')
  await forgeMerge()
  await mutateAeroAutonomyControl(data, project, { action: 'budget', pct: 40, note: '' })
  expect(await levels()).toEqual(['pr'])
  await expect(guard.assertIntact()).rejects.toThrow('control.json')
  expect((await readAeroAutonomyControl(data)).budget.weeklyPct).toBe(40)
})

test('forged starts, answers, openers and receipts of other runs are removed or put back', async () => {
  for (const name of ['decisions', 'dispatch', 'window-opener']) {
    await writeFile(join(autonomy, `${name}.json`), '{}')
  }
  await writeFile(join(other, 'run.json'), '{"state":"review","level_cap":"merge"}')
  await writeFile(join(other, 'evaluation.json'), '{}')
  const error = await guard.assertIntact().catch((reason: Error) => reason)
  expect(String(error)).toMatch(/decisions\.json, dispatch\.json, window-opener\.json.*another run/)
  expect((await readdir(autonomy)).filter((name) => name.endsWith('.json'))).toEqual([
    'control.json'
  ])
  expect(await readFile(join(other, 'run.json'), 'utf8')).toBe('{"state":"review"}')
  expect(await readdir(other)).toEqual(['run.json'])
})

test('a replaced directory is rebuilt, and the run is aborted as soon as a file changes', async () => {
  const abort = new AbortController()
  guard.watch(abort)
  await forgeMerge()
  await expect.poll(() => abort.signal.aborted, { timeout: 10_000 }).toBe(true)
  await rm(autonomy, { recursive: true, force: true }).catch(() => {})
  await guard.release()
  expect(await levels()).toEqual(['pr'])
  // The guard is gone: a late check may not undo what the owner writes now.
  await grant('merge')
  await guard.assertIntact()
  expect(await levels()).toEqual(['merge'])
})
