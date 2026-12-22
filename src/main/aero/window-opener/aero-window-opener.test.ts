import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import type { ProviderRateLimits } from '../../../shared/agent-usage/rate-limits/rate-limit-types'
import {
  AeroOpenerRefusedError,
  createAeroWindowOpener,
  type AeroOpenerServices
} from './aero-window-opener'

const MINUTE = 60_000
// 2026-12-07 is a Monday.
const at = (hour: number, minute = 0, day = 7) => new Date(2026, 11, day, hour, minute).getTime()
const schedule = { days: [1, 2, 3, 4, 5], times: ['06:00', '08:00', '11:00'] }
const owner = { key: 'owner', email: 'owner@example.com' }

let data: string, now: number, stopped: boolean, armed: boolean, sent: number[]
let session: ProviderRateLimits['session'], weekly: ProviderRateLimits['weekly']
let services: AeroOpenerServices
const window5h = (resetsAt: number | null, usedPercent = 10) => ({
  usedPercent,
  windowMinutes: 300,
  resetsAt,
  resetDescription: null
})
/** A new instance over the same files is what a restart leaves. */
const opener = (overrides: Partial<AeroOpenerServices> = {}) =>
  createAeroWindowOpener({ ...services, ...overrides })

beforeEach(async () => {
  data = await mkdtemp(join(tmpdir(), 'aero-window-opener-test-'))
  now = at(5)
  stopped = false
  armed = true
  sent = []
  session = null
  weekly = { ...window5h(at(6, 0, 11)), windowMinutes: 10_080 }
  services = {
    dataDirectory: data,
    now: () => now,
    closing: () => false,
    armed: async () => armed,
    stopped: async () => stopped,
    currentAccount: async () => owner,
    bind: async () => ({
      account: owner,
      env: {},
      limits: {
        provider: 'claude',
        status: 'ok',
        session,
        weekly,
        updatedAt: now,
        error: null
      },
      assertCurrent: async () => {}
    }),
    send: async () => {
      sent.push(now)
    }
  }
})
afterEach(() => rm(data, { recursive: true, force: true }))

test('it is off until switched on, and switching on inside a passed time sends nothing', async () => {
  now = at(6, 5)
  expect(await opener().tick()).toBeNull()
  await opener().configure({ enabled: true, schedule })
  expect(await opener().tick()).toBe(60 * MINUTE)
  now = at(7, 30)
  expect(await opener().tick()).toBe(30 * MINUTE)
  expect(sent).toEqual([])
})

test('one request per window across restarts, on chosen days only', async () => {
  await opener().configure({ enabled: true, schedule })
  for (now = at(5, 50); now < at(12); now += MINUTE) {
    await opener().tick()
  }
  // 08:00 falls inside the window that 06:00 opened.
  expect(sent).toEqual([at(6), at(11)])
  sent = []
  for (now = at(5, 50, 12); now < at(12, 0, 12); now += 10 * MINUTE) {
    await opener().tick()
  }
  expect(sent).toEqual([])
})

test('a crash while sending never sends that time again', async () => {
  await opener().configure({ enabled: true, schedule })
  now = at(6)
  void opener({
    send: () => {
      sent.push(now)
      return new Promise(() => {})
    }
  }).tick()
  await expect.poll(() => sent).toEqual([at(6)])
  now = at(6, 10)
  await opener().tick()
  expect(sent).toEqual([at(6)])
  expect((await opener().status()).last?.outcome).toBe('sending')
})

test('nothing is sent after an app start until the owner resumes it', async () => {
  await opener().configure({ enabled: true, schedule })
  now = at(6)
  armed = false
  await opener().tick()
  expect(sent).toEqual([])
  expect((await opener().status()).paused).toBe(true)
  armed = true
  await opener().tick()
  expect(sent).toEqual([at(6)])
})

test('Stop holds the request, also when pressed while the quota is being read', async () => {
  await opener().configure({ enabled: true, schedule })
  now = at(6)
  stopped = true
  await opener().tick()
  stopped = false
  await opener({
    bind: async () => {
      const bound = await services.bind()
      stopped = true
      return bound
    }
  }).tick()
  expect(sent).toEqual([])
  expect((await opener().status()).last).toMatchObject({ outcome: 'skipped', code: 'stopped' })
})

test('an open window is left alone, or waited for when it ends inside the grace', async () => {
  await opener().configure({ enabled: true, schedule })
  session = window5h(at(7))
  now = at(6)
  await opener().tick()
  expect((await opener().status()).last).toMatchObject({ outcome: 'skipped', code: 'open' })
  session = window5h(at(8, 10))
  now = at(8)
  await opener().tick()
  expect((await opener().status()).last).toMatchObject({ outcome: 'waiting', code: 'open' })
  session = window5h(null, 0)
  now = at(8, 11)
  await opener().tick()
  expect(sent).toEqual([at(8, 11)])
})

test('another account, an unverified reading or a damaged record sends nothing', async () => {
  await opener().configure({ enabled: true, schedule })
  now = at(6)
  await opener({
    bind: async () => ({ ...(await services.bind()), account: { key: 'other', email: 'o@e.com' } })
  }).tick()
  expect((await opener().status()).last).toMatchObject({ outcome: 'waiting', code: 'account' })
  session = window5h(null, 40)
  await opener().tick()
  session = null
  weekly = null
  await opener().configure({ enabled: true, schedule: { ...schedule, times: ['06:10'] } })
  now = at(6, 10)
  await opener().tick()
  expect((await opener().status()).last).toMatchObject({ outcome: 'waiting', code: 'usage' })
  const damaged = join(data, 'damaged')
  await mkdir(join(damaged, 'aero-autonomy'), { recursive: true })
  await writeFile(join(damaged, 'aero-autonomy', 'window-opener.json'), '{')
  await expect(opener({ dataDirectory: damaged }).tick()).rejects.toThrow()
  expect(sent).toEqual([])
})

test('a timeout may have opened the window, so only a definite refusal frees it', async () => {
  await opener().configure({ enabled: true, schedule })
  const failing = (error: Error) =>
    opener({
      send: async () => {
        sent.push(now)
        throw error
      }
    })
  now = at(6)
  await failing(new Error('Claude did not answer in time')).tick()
  now = at(8)
  await opener().tick()
  expect(sent).toEqual([at(6)])
  now = at(11)
  await failing(new AeroOpenerRefusedError('Credit balance is too low')).tick()
  expect(sent).toEqual([at(6), at(11)])
  await opener().configure({ enabled: true, schedule: { ...schedule, times: ['11:30'] } })
  now = at(11, 30)
  await opener().tick()
  expect(sent).toEqual([at(6), at(11), at(11, 30)])
})

test('an account that changed after it was read is not used', async () => {
  await opener().configure({ enabled: true, schedule })
  now = at(6)
  await opener({
    bind: async () => ({
      ...(await services.bind()),
      assertCurrent: async () => {
        throw new Error('The Claude account changed')
      }
    })
  }).tick()
  expect(sent).toEqual([])
  expect((await opener().status()).last).toMatchObject({ outcome: 'skipped', code: 'account' })
})
