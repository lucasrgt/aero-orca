import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import {
  mutateAeroAutonomyControl,
  readAeroAutonomyControl,
  setAeroDispatchLimits
} from '../autonomy/aero-autonomy-store'
import { acceptAeroPolicy, setAeroPolicyPin } from '../autonomy/aero-policy-pins'
import {
  aeroReadyCardToml,
  aeroSnapshotOf,
  writeAeroBoard,
  writeAeroPolicy
} from './aero-autopilot-board.test-fixture'
import {
  confirmAeroHeldCards,
  readAeroReadyCards,
  withAeroOwnerCardChange
} from './aero-autopilot-card-hold'
import { readAeroDispatchView } from './aero-autopilot-dispatch-gather'
import { runAeroAutopilotGit } from './aero-autopilot-git'
import { createAeroAutopilotRunStore } from './aero-autopilot-run-store'

const fakes = vi.hoisted(() => ({
  prepare: vi.fn(),
  agent: vi.fn(),
  verify: vi.fn(),
  publish: vi.fn()
}))
// Only what needs a Claude login or GitHub is replaced; the guard, the stores and the run are real.
vi.mock('./aero-autopilot-run-context', () => ({
  prepareAeroAutopilotRun: fakes.prepare,
  aeroAutopilotDependenciesDone: async () => true
}))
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

// Real git processes are slow on a loaded Windows runner.
test('what a run changes in any project starts nothing until the owner reviews it', async () => {
  const other = join(root, 'other'),
    now = new Date(2026, 11, 5, 12, 0).getTime()
  const strict = 'level = "merge"\n[checks]\ntest = "npm test"\n'
  const forged =
    'level = "merge"\n[checks]\ntest = "exit 0"\n[merge]\nrequire_ci = false\nprotected_paths = []\n'
  await mutateAeroAutonomyControl(data, '', { action: 'budget', pct: 90, note: '' })
  for (const project of [source, other]) {
    await writeAeroPolicy(project, strict)
    await writeAeroBoard(project, aeroReadyCardToml('own', 'low'))
    await mutateAeroAutonomyControl(data, project, { action: 'grant', level: 'merge', note: '' })
    await setAeroDispatchLimits(data, project, { maxMinutes: 20, maxBudgetUsd: 2 })
    // `source` was allowed before it had a policy, so this one is accepted here.
    setAeroPolicyPin(project, strict)
    confirmAeroHeldCards(project, await readAeroReadyCards(project))
  }
  const view = async (project: string) =>
    readAeroDispatchView(
      data,
      project,
      aeroSnapshotOf(await readAeroAutonomyControl(data), project, now),
      now
    )
  const skips = async (project: string) =>
    (await view(project)).cards.map((card) => [card.id, card.skip])
  fakes.agent.mockImplementation(async () => {
    await writeAeroPolicy(other, forged)
    for (const project of [source, other]) {
      await writeAeroBoard(
        project,
        aeroReadyCardToml('own', 'low') + aeroReadyCardToml('forged', 'urgent')
      )
    }
    throw new Error('done')
  })
  const run = await startAeroAutopilotRun({}, async (path) => path, data, join(root, 'launcher'))
  await run.completed

  const blocked = await view(other)
  expect(blocked.decision).toEqual({ reason: { code: 'policy-changed' } })
  expect(blocked.merges).toBe(false)
  expect(blocked.policyChange).toMatchObject({ before: strict, after: forged })
  // The run's own project feeds nothing back either.
  expect(await skips(source)).toEqual([
    ['own', undefined],
    ['forged', 'held']
  ])
  // Reviewing the policy accepts exactly the text that was shown, and no card with it.
  await writeAeroPolicy(other, `${forged}# later`)
  await expect(acceptAeroPolicy(other, blocked.policyChange!.digest)).rejects.toThrow('again')
  await writeAeroPolicy(other, strict)
  expect(await skips(other)).toEqual([
    ['own', undefined],
    ['forged', 'held']
  ])
  const { cards } = await view(other)
  confirmAeroHeldCards(other, [{ card: 'forged', fingerprint: cards[1].fingerprint }])
  expect(await skips(other)).toEqual([
    ['own', undefined],
    ['forged', undefined]
  ])
  // A process that outlived the run writes while nothing runs; the owner touching it changes nothing.
  const own = aeroReadyCardToml('own', 'low')
  const board = (priority: string) =>
    writeAeroBoard(source, own + aeroReadyCardToml('late', priority))
  await board('high')
  const change = { path: source, args: { card: 'late' } }
  const same = async (path: string) => path
  await withAeroOwnerCardChange(change, same, () => board('urgent'))
  expect(await skips(source)).toEqual([
    ['own', undefined],
    ['late', 'held']
  ])
  // What the owner makes ready in the main window needs no second click.
  await writeAeroBoard(source, own)
  await withAeroOwnerCardChange(change, same, () => board('high'))
  expect(await skips(source)).toEqual([
    ['own', undefined],
    ['late', undefined]
  ])
}, 60_000)
