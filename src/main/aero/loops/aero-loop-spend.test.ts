import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import {
  readAeroSpendSnapshot,
  reserveAeroSpend,
  setAeroSpendCaps
} from '../autonomy/aero-spend-ledger'

let root = ''
vi.mock('../../../shared/app-lifecycle/app-environment', async (original) => ({
  ...(await original<object>()),
  getAppEnvironment: () => ({ getPath: () => root })
}))
import { isAeroLoopOverBudget, observeAeroLoopSpend, trackAeroLoopTurns } from './aero-loop-spend'

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'aero-loop-spend-'))
})
afterAll(() => rm(root, { recursive: true, force: true }))

// One million output tokens: $25 on Opus 5, and $75 at the dearest known rate.
const reply = (id: string, model: string, output: number, parent: string | null = null) => ({
  type: 'assistant',
  parent_tool_use_id: parent,
  message: { id, model, usage: { input_tokens: 0, output_tokens: output } }
})

it("holds a loop to its own turns' dollars, restated frames once, unknown models at the dearest rate", async () => {
  let running: string | null = null
  trackAeroLoopTurns((sessionId) => (sessionId === 'chat' ? running : null))
  await setAeroSpendCaps(root, { daily: 200, loop: 100, agent: null })
  const spent = async () => (await readAeroSpendSnapshot(root)).today.recorded

  // The user's own turn, and another chat's.
  observeAeroLoopSpend('chat', reply('user', 'claude-opus-5', 1_000_000))
  running = 'loop-1'
  observeAeroLoopSpend('other', reply('x', 'claude-opus-5', 1_000_000))
  observeAeroLoopSpend('chat', reply('m1', 'claude-opus-5', 400_000))
  observeAeroLoopSpend('chat', reply('m1', 'claude-opus-5', 1_000_000))
  observeAeroLoopSpend('chat', reply('m1', 'claude-opus-5', 1_000_000))
  expect(await isAeroLoopOverBudget('loop-1')).toBe(false)
  expect(await spent()).toBeCloseTo(25)

  // A turn cut before its result still counts before the next message goes.
  observeAeroLoopSpend('chat', reply('s1', 'claude-next-99', 1_000_000, 'tool'))
  expect(await isAeroLoopOverBudget('loop-1')).toBe(true)
  expect(await spent()).toBeCloseTo(100)
  expect(await isAeroLoopOverBudget('loop-2')).toBe(false)
})

it('counts a turn still running, for other loops, for Autopilot and across a restart', async () => {
  trackAeroLoopTurns(() => 'running')
  const before = (await readAeroSpendSnapshot(root)).today.recorded
  await setAeroSpendCaps(root, { daily: before + 10, loop: null, agent: null })
  // No result frame: the turn goes on.
  observeAeroLoopSpend('busy', reply('b1', 'claude-opus-5', 200_000))
  expect(await isAeroLoopOverBudget('waiting')).toBe(false)
  observeAeroLoopSpend('busy', reply('b2', 'claude-opus-5', 2_000_000))
  await expect(
    reserveAeroSpend(root, { surface: 'agent', key: 'card', maxUsd: 1 })
  ).rejects.toThrow('dollar budget')
  expect(await isAeroLoopOverBudget('waiting')).toBe(true)

  // Nothing asks for a decision, and the cost still reaches the disk.
  observeAeroLoopSpend('busy', reply('b3', 'claude-opus-5', 1_000_000))
  await vi.waitFor(
    async () => expect((await readAeroSpendSnapshot(root)).today.recorded).toBeCloseTo(before + 80),
    { timeout: 15_000, interval: 250 }
  )
  // Longer than the wait above, which spans the timer that writes the cost.
}, 20_000)
