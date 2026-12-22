import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { AeroJudgeExitError } from '../../../cli/aero/aero-judge-process'
import {
  readAeroJudgeEnvelope,
  readAeroJudgeFailure
} from '../../../cli/aero/aero-nya-judge-process'
import {
  readAeroSpendSnapshot,
  reserveAeroSpend,
  setAeroSpendCaps,
  withAeroSpend
} from '../autonomy/aero-spend-ledger'
import { aeroAutopilotJudgeMoney } from './aero-autopilot-judge-spend'

let profile = ''
beforeEach(async () => {
  profile = await realpath(await mkdtemp(join(tmpdir(), 'aero-judge-spend-')))
})
afterEach(() => rm(profile, { recursive: true, force: true }))

const card = { surface: 'agent' as const, key: 'card' }
const today = async () => (await readAeroSpendSnapshot(profile)).today

it('still asks after the agent spent all of its own, and pauses once nothing is left', async () => {
  await setAeroSpendCaps(profile, { daily: null, loop: null, agent: 5 })
  const money = aeroAutopilotJudgeMoney(profile, card)
  await money.setAside()
  await withAeroSpend(profile, { ...card, maxUsd: 25 }, async (spend) => {
    expect(spend.maxUsd).toBe(4)
    spend.started()
    spend.report({ usd: 4 })
  })

  const ask = (cost?: number) =>
    money.spend(async (maxUsd, report) => {
      report(cost)
      return maxUsd.toFixed(2)
    })
  expect(await ask(0.25)).toBe('1.00')
  // A cost nobody reported counts at the question's limit.
  expect(await ask()).toBe('0.75')
  await expect(ask()).rejects.toMatchObject({ state: 'credit-paused' })

  await money.close()
  expect(await today()).toEqual({ recorded: 5, held: 0, heldRuns: 0 })
})

it('gives the money back when nothing was asked', async () => {
  const money = aeroAutopilotJudgeMoney(profile, card)
  await money.setAside()
  expect((await today()).held).toBe(2)
  await money.close()
  expect(await today()).toEqual({ recorded: 0, held: 0, heldRuns: 0 })
})

it.each(['exits cleanly', 'exits with an error'])(
  'pauses when Claude stops at its dollar limit and %s',
  async (exit) => {
    const stdout = JSON.stringify({
      type: 'result',
      subtype: 'error_max_budget_usd',
      is_error: true,
      total_cost_usd: 0.6
    })
    const money = aeroAutopilotJudgeMoney(profile, card)
    await money.setAside()
    const asked = money.spend(async (_maxUsd, report) => {
      if (exit === 'exits cleanly') {
        return readAeroJudgeEnvelope(stdout, report)
      }
      throw readAeroJudgeFailure(new AeroJudgeExitError('judge exited with code 1', stdout), report)
    })
    await expect(asked).rejects.toMatchObject({ state: 'credit-paused' })
    await money.close()
    expect((await today()).recorded).toBe(0.6)
    expect((await reserveAeroSpend(profile, { ...card, maxUsd: 1 })).maxUsd).toBe(1)
  }
)
