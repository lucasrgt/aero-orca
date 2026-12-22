import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  defaultAeroAutonomyControl,
  type AeroAutonomyControl
} from '../../../shared/aero/aero-autonomy-control'
import {
  defaultAeroRadarSettings,
  type AeroRadarSettings
} from '../../../shared/aero/radar/aero-radar-settings'
import { armAeroAuthorityMemory } from '../autonomy/aero-authority-memory'
import { readAeroAutonomyControl } from '../autonomy/aero-autonomy-store'
import type { AeroUnattendedUsage } from '../autonomy/aero-unattended-claude'
import { AeroRadar } from './aero-radar'
import type { AeroRadarModelInput } from './aero-radar-model'

/** A Saturday, inside the free credit window. */
const START = new Date(2026, 10, 7, 10, 0).getTime()
const HOUR = 60 * 60_000
const ANSWER = { findings: [{ lens: 'content', title: 'Sell shovels', summary: 'To miners.' }] }

let root: string
let now: number
let control: AeroAutonomyControl
let readControl: () => Promise<AeroAutonomyControl>
let usage: AeroUnattendedUsage
let calls: AeroRadarModelInput[]
let timers: Set<{ ms: number; task: () => void }>
let whileBinding: () => Promise<unknown>
let answer: (input: AeroRadarModelInput) => Promise<Record<string, unknown>>

const fileOf = (name: string) => join(root, 'aero-autonomy', name)
const save = (name: string, value: unknown) =>
  writeFile(fileOf(name), typeof value === 'string' ? value : JSON.stringify(value))
const known = (usedPct: number, sessionPct = 10): AeroUnattendedUsage => ({
  sessionPct,
  reading: {
    known: true,
    usedPct,
    resetsAt: START + 48 * HOUR,
    weekStartsAt: START - 120 * HOUR,
    accountId: 'account',
    sessionExhausted: sessionPct >= 100
  }
})
const open = () =>
  new AeroRadar({
    dataDirectory: root,
    now: () => new Date(now),
    control: readControl,
    usage: async () => usage,
    bind: async () => {
      await whileBinding()
      return { env: { FAKE: '1' }, refresh: async () => usage }
    },
    refreshUsage: () => {},
    model: async (input) => {
      calls.push(input)
      return { answer: await answer(input), costUsd: 0.1 }
    },
    every: (ms, task) => {
      const timer = { ms, task }
      timers.add(timer)
      return () => timers.delete(timer)
    },
    quitting: () => false,
    changed: () => {}
  })
const settings = (more: Partial<AeroRadarSettings> = {}) => ({
  ...defaultAeroRadarSettings(),
  ...more
})
/** The settled state; reading it from disk lets a round go on. */
async function idle(radar: AeroRadar) {
  for (;;) {
    const state = await radar.state()
    if (!state.running) {
      return state
    }
  }
}
/** Answers only when the round is ended. */
const untilAborted = ({ signal }: AeroRadarModelInput) =>
  new Promise<never>((_resolve, reject) => {
    signal.addEventListener('abort', () => reject(new Error('killed')), { once: true })
  })
const watchTick = () =>
  timers.forEach(({ ms, task }) => {
    if (ms < 60_000) {
      task()
    }
  })

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'aero-radar-'))
  await mkdir(join(root, 'aero-autonomy'))
  now = START
  control = {
    ...defaultAeroAutonomyControl(),
    budget: { weeklyPct: 60, temporary: null },
    credit: { freePct: 80, approvedUntil: null, ownerActivity: { account: START - 110 * HOUR } }
  }
  readControl = async () => structuredClone(control)
  usage = known(30)
  calls = []
  timers = new Set()
  whileBinding = async () => {}
  answer = async () => ANSWER
})
afterEach(() => rm(root, { recursive: true, force: true }))

describe('the switch', () => {
  it('is off without a settings file and with a damaged one, which a save moves aside', async () => {
    const fresh = open()
    await fresh.tick()
    expect((await fresh.state()).blocked).toEqual({ code: 'inactive' })
    await save('radar-settings.json', '{"active": true, "windows": ["sat 00:00-')
    const radar = open()
    await radar.tick()
    const state = await radar.state()
    expect([state.settingsDamaged, state.active, state.waitsForResume]).toEqual([
      true,
      false,
      false
    ])
    expect([calls.length, timers.size]).toEqual([0, 0])
    await radar.save(settings())
    const names = await readdir(join(root, 'aero-autonomy'))
    const aside = names.find((name) => name.includes('.damaged-'))
    expect(await readFile(fileOf(aside ?? ''), 'utf8')).toBe(
      '{"active": true, "windows": ["sat 00:00-'
    )
    expect((await radar.state()).settingsDamaged).toBe(false)
  })

  it('waits for the owner after a start of the app, whatever the file says', async () => {
    await save('radar-settings.json', settings({ active: true }))
    const radar = open()
    await radar.tick()
    await radar.save(settings({ active: true, windows: ['sat 00:00-23:00'] }))
    await radar.tick()
    expect((await radar.state()).waitsForResume).toBe(true)
    expect([calls.length, timers.size]).toEqual([0, 0])
    await radar.resume()
    await radar.tick()
    await idle(radar)
    expect(calls).toHaveLength(1)
  })

  it('does not follow what is written to the file while the app runs', async () => {
    const radar = open()
    await radar.save(settings({ rounds_per_day: 1 }))
    await save('radar-settings.json', settings({ active: true, rounds_per_day: 48 }))
    await radar.tick()
    const state = await radar.state()
    expect([state.active, state.settings.rounds_per_day, calls.length]).toEqual([false, 1, 0])
  })

  it('pauses the weekly windows when it is turned off, and a stale form does not turn it on', async () => {
    const radar = open()
    const form = settings({ active: true, windows: ['sat 00:00-23:00'] })
    await radar.save(form)
    expect((await radar.state()).active).toBe(true)
    await radar.setActive(false)
    await radar.save(form)
    await radar.tick()
    const state = await radar.state()
    expect([state.active, state.settings.active, state.waitsForResume]).toEqual([
      false,
      false,
      true
    ])
    expect(calls).toHaveLength(0)
  })
})

describe('the gates', () => {
  const cases: [string, () => void, scheduled: string | undefined, manual: string | undefined][] = [
    ['open', () => {}, undefined, undefined],
    ['the global Stop', () => (control.stop.engaged = true), 'stopped', 'stopped'],
    ['no weekly budget', () => (control.budget.weeklyPct = null), 'no-budget', 'no-budget'],
    [
      'no reading',
      () => (usage = { reading: { known: false, reason: 'stale' }, sessionPct: null }),
      'no-reading',
      'no-reading'
    ],
    [
      'a week the owner did not start',
      () => (control.credit = { freePct: 80, approvedUntil: null, ownerActivity: {} }),
      'waiting-for-week',
      'waiting-for-week'
    ],
    ['a weekday afternoon', () => (now = START - 71 * HOUR), 'ask', undefined],
    ['the ceiling of the window', () => (usage = known(79)), 'ceiling', undefined],
    ['the ceiling passed', () => (usage = known(80)), 'ceiling', 'ceiling'],
    ['the 5-hour window of the owner', () => (usage = known(30, 85)), 'session', 'session']
  ]
  it.each(cases)('%s', async (_name, arrange, scheduled, manual) => {
    arrange()
    for (const [byHand, code] of [
      [false, scheduled],
      [true, manual]
    ] as const) {
      calls = []
      await rm(fileOf('radar-tree.json'), { force: true })
      const radar = open()
      await radar.setActive(true)
      expect((await radar.start(byHand))?.code).toBe(code)
      await idle(radar)
      expect(calls).toHaveLength(code ? 0 : 1)
    }
  })

  it('spends nothing until autonomy is resumed in this app session', async () => {
    await save('control.json', control)
    readControl = () => readAeroAutonomyControl(root)
    const radar = open()
    await radar.setActive(true)
    for (const byHand of [false, true]) {
      expect(await radar.start(byHand)).toEqual({ code: 'no-budget' })
    }
    await armAeroAuthorityMemory(join(await realpath(root), 'aero-autonomy'))
    expect(await radar.start(false)).toBeNull()
    await idle(radar)
    expect(calls).toHaveLength(1)
  })

  it('keeps the weekly reserve', async () => {
    control.budget.weeklyPct = 100
    control.credit = { freePct: 100, approvedUntil: null, ownerActivity: { account: START - HOUR } }
    usage = known(81)
    expect(await open().start(true)).toEqual({ code: 'reserve' })
  })

  it('looks once more right before spending, and a refused round costs no allowance', async () => {
    const changes: [() => unknown, string][] = [
      [() => radar.setActive(false), 'inactive'],
      [() => (control.stop.engaged = true), 'stopped'],
      [() => (usage = known(80)), 'ceiling']
    ]
    let radar = open()
    for (const [change, code] of changes) {
      control.stop.engaged = false
      usage = known(30)
      radar = open()
      await radar.setActive(true)
      whileBinding = async () => change()
      expect(await radar.start(false)).toEqual({ code })
      const { today, running } = await radar.state()
      expect([today.rounds, running]).toEqual([0, null])
    }
    expect(calls).toHaveLength(0)
  })

  it('ends a running round when it is turned off, stopped or out of credit', async () => {
    answer = untilAborted
    const ended = async (change: (radar: AeroRadar) => unknown) => {
      control.stop.engaged = false
      usage = known(30)
      await rm(fileOf('radar-tree.json'), { force: true })
      const radar = open()
      await radar.setActive(true)
      expect(await radar.start(false)).toBeNull()
      await change(radar)
      return (await idle(radar)).last?.error
    }
    const watch = async (looks: number) => {
      for (let look = 0; look < looks; look += 1) {
        watchTick()
        await readdir(root)
      }
    }
    expect(await ended((radar) => radar.setActive(false))).toBe('blocked:inactive')
    expect(await ended((radar) => radar.stop())).toBe('stopped')
    expect(
      await ended(() => {
        control.stop.engaged = true
        return watch(1)
      })
    ).toBe('blocked:stopped')
    expect(
      await ended(() => {
        usage = known(80)
        return watch(6)
      })
    ).toBe('blocked:ceiling')
  })
})

describe('a round', () => {
  it('stores its findings and report, and counts even when the file is deleted', async () => {
    const radar = open()
    await radar.save(settings({ rounds_per_day: 1, gap_minutes: 5 }))
    await radar.setActive(true)
    expect(await radar.start(false)).toBeNull()
    const state = await idle(radar)
    expect(state.findings.map(({ title, origin }) => [title, origin])).toEqual([
      ['Sell shovels', 'scan']
    ])
    expect(state.last).toMatchObject({ error: '', finding_count: 1, cost_usd: 0.1 })
    expect(state.reports).toEqual(['2026-11-07'])
    expect(await readFile(fileOf('radar-report-2026-11-07.md'), 'utf8')).toContain('Sell shovels')
    expect(calls[0]).toMatchObject({ task: 'research', model: 'sonnet', env: { FAKE: '1' } })
    await rm(fileOf('radar-tree.json'))
    now += HOUR
    expect(await radar.start(false)).toEqual({ code: 'rounds' })
  })

  it('waits between scheduled rounds, and one at a time runs', async () => {
    const radar = open()
    await radar.setActive(true)
    const [first, second] = await Promise.all([radar.start(false), radar.start(true)])
    expect([first, second]).toEqual([null, { code: 'running' }])
    await idle(radar)
    now += 59 * 60_000
    expect(await radar.start(false)).toEqual({ code: 'gap', minutes: 1 })
    now += 60_000
    expect(await radar.start(false)).toBeNull()
    await idle(radar)
    expect(calls).toHaveLength(2)
  })

  it('keeps an answer that is not what was asked for out of the tree', async () => {
    answer = async () => ({ text: 'hello' })
    const radar = open()
    await radar.start(true)
    const { findings, last } = await idle(radar)
    expect([findings, last?.error]).toEqual([[], 'no-answer'])
  })
})

describe('a damaged tree', () => {
  const DAMAGED = '{ "findings": [ broken'

  it('is an error: nothing runs and the file is left alone', async () => {
    await save('radar-tree.json', DAMAGED)
    const radar = open()
    await radar.setActive(true)
    await radar.tick()
    await expect(radar.start(true)).rejects.toThrow('radar-tree.json')
    await expect(radar.decide('a', 'discard', '')).rejects.toThrow('radar-tree.json')
    const state = await radar.state()
    expect([state.treeError === null, state.findings, calls.length]).toEqual([false, [], 0])
    expect(await readFile(fileOf('radar-tree.json'), 'utf8')).toBe(DAMAGED)
  })

  it('found when a round ends keeps the paid answer in the report', async () => {
    answer = async () => {
      await save('radar-tree.json', DAMAGED)
      return ANSWER
    }
    const radar = open()
    expect(await radar.start(true)).toBeNull()
    expect((await idle(radar)).problem).toContain('radar-tree.json')
    expect(await readFile(fileOf('radar-tree.json'), 'utf8')).toBe(DAMAGED)
    expect(await readFile(fileOf('radar-report-2026-11-07.md'), 'utf8')).toContain('Sell shovels')
  })
})
