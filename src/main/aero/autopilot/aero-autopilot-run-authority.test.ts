import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { mutateAeroAutonomyControl, readAeroAutonomyControl } from '../autonomy/aero-autonomy-store'
import { runAeroAutopilotGit } from './aero-autopilot-git'
import { createAeroAutopilotRunStore } from './aero-autopilot-run-store'

const fakes = vi.hoisted(() => ({
  prepare: vi.fn(),
  agent: vi.fn(),
  verify: vi.fn(),
  publish: vi.fn()
}))
// Only what needs a Claude login or GitHub is replaced; the guard, the stores and the run are real.
vi.mock('./aero-autopilot-run-context', () => ({ prepareAeroAutopilotRun: fakes.prepare }))
vi.mock('./aero-autopilot-worktree', () => ({ createAeroAutopilotWorktree: async () => {} }))
vi.mock('./aero-autopilot-agent', () => ({ runAeroAutopilotAgent: fakes.agent }))
vi.mock('./aero-autopilot-verify', () => ({ verifyAeroAutopilotCandidate: fakes.verify }))
vi.mock('./aero-autopilot-delivery', () => ({
  publishAeroAutopilotDraft: fakes.publish,
  readAeroAutopilotRemoteRef: vi.fn()
}))
vi.mock('../autonomy/aero-autonomy-watch', () => ({ watchAeroAutonomyRun: async () => () => {} }))
const { startAeroAutopilotRun } = await import('./aero-autopilot-run')

let root: string, data: string, source: string, states: string[]
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'aero-run-authority-'))
  data = join(root, 'data')
  source = join(root, 'source')
  states = []
  await mkdir(data)
  await mkdir(source)
  await writeFile(join(root, 'launcher'), '')
  await runAeroAutopilotGit(source, ['init', '-b', 'main'])
  await mutateAeroAutonomyControl(data, source, { action: 'grant', level: 'pr', note: '' })
  fakes.prepare.mockImplementation(async () => {
    const slot = await createAeroAutopilotRunStore(data, source)
    await slot.write({ state: 'starting' })
    return {
      input: { card: 'card', maxMinutes: 5, maxBudgetUsd: 1, note: '' },
      autonomy: { env: {}, assertAllowed: async () => ({}) },
      initialReceipt: { state: 'starting', level_cap: 'merge' },
      source,
      stem: 'autopilot',
      store: { boardPath: async () => join(source, 'board.toml') },
      card: {},
      policy: { base_branch: 'main' },
      policyText: '',
      remote: { repository: 'fixture/project', pushUrl: '' },
      base: 'a'.repeat(40),
      branch: 'autopilot/card',
      slot,
      assertPolicy: async () => {},
      update: async (state: string) => {
        states.push(state)
      }
    }
  })
})
afterEach(() => rm(root, { recursive: true, force: true }))

// Real git processes are slow on a loaded Windows runner.
test('an agent that grants itself merge is failed before verification', async () => {
  const control = join(data, 'aero-autonomy', 'control.json')
  fakes.agent.mockImplementation(async () => {
    const before = await readFile(control, 'utf8')
    await writeFile(control, before.replaceAll('"pr"', '"merge"'))
    expect(Object.values((await readAeroAutonomyControl(data)).grants)).toEqual(['pr'])
    return { summary: 'done', criteria: [] }
  })
  const run = await startAeroAutopilotRun({}, async (path) => path, data, join(root, 'launcher'))
  await run.completed
  expect(fakes.agent).toHaveBeenCalledOnce()
  expect(fakes.verify).not.toHaveBeenCalled()
  expect(fakes.publish).not.toHaveBeenCalled()
  expect(states.at(-1)).toBe('failed')
  const receipt = await readFile(join(data, 'aero-autopilot', run.id, 'run.json'), 'utf8')
  expect(JSON.parse(receipt)).toMatchObject({
    state: 'failed',
    reason: expect.stringContaining('control.json')
  })
  expect(Object.values((await readAeroAutonomyControl(data)).grants)).toEqual(['pr'])
}, 60_000)
