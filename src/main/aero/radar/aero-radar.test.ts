import { existsSync } from 'node:fs'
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
import { AeroClaudeAccountMismatch } from '../autonomy/aero-claude-binding'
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
let timers: Set<{ ms: number; task: () => Promise<void> }>
let whileBinding: () => Promise<unknown>
let refresh: () => Promise<AeroUnattendedUsage>
let assertSpend: () => Promise<void>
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
    pilots: join(root, 'radar-pilots'),
    aeroFortress: join(root, 'constellation'),
    now: () => new Date(now),
    control: readControl,
    usage: async () => usage,
    bind: async () => {
      await whileBinding()
      return { env: { FAKE: '1' }, refresh: () => refresh() }
    },
    refreshUsage: () => {},
    assertSpend: () => assertSpend(),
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
/** Switched on by the owner, whatever an earlier session of the test left in the file. */
async function openOn() {
  const radar = open()
  await radar.resume()
  await radar.setActive(true)
  return radar
}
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
    if (signal.aborted) {
      reject(new Error('killed'))
    }
    signal.addEventListener('abort', () => reject(new Error('killed')), { once: true })
  })
const watchTick = () =>
  Promise.all([...timers].flatMap(({ ms, task }) => (ms < 60_000 ? [task()] : [])))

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
  refresh = async () => usage
  assertSpend = async () => {}
  answer = async () => ANSWER
})
afterEach(() => rm(root, { recursive: true, force: true }))

it('uses up none of the day’s rounds while the dollar budgets allow no run', async () => {
  assertSpend = () => Promise.reject(new Error('used up'))
  const radar = await openOn()
  await radar.tick()
  expect(await radar.start(true)).toEqual({ code: 'dollars' })
  const state = await radar.state()
  expect([calls.length, state.today.rounds, state.last]).toEqual([0, 0, null])
})

describe('the switch', () => {
  it('is off without a settings file and with a damaged one, which a save moves aside', async () => {
    const fresh = open()
    await fresh.tick()
    expect((await fresh.state()).blocked).toEqual({ code: 'inactive' })
    await save('radar-settings.json', '{"active": true, "windows": ["sat 00:00-')
    const radar = open()
    await radar.tick()
    const state = await radar.state()
    expect([state.settingsDamaged, state.active, state.waitsForResume]).toEqual([true, false, null])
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
    const changes: Partial<AeroRadarSettings>[] = [
      { model: 'opus' },
      { profile: 'Read the disk.' },
      { rounds_per_day: 48 },
      { active: true, active_until: new Date(START - HOUR).toISOString() }
    ]
    for (const change of changes) {
      await save('radar-settings.json', settings(change))
      const radar = open()
      expect(await radar.start(true)).toEqual({ code: 'resume' })
      await expect(radar.setActive(true)).rejects.toThrow('Resume')
      expect((await radar.state()).waitsForResume).toBe('settings')
    }
    await save('radar-settings.json', settings({ active: true }))
    const radar = open()
    await radar.tick()
    await radar.save(settings({ active: true, windows: ['sat 00:00-23:00'] }))
    await radar.tick()
    expect((await radar.state()).waitsForResume).toBe('settings')
    expect([calls.length, timers.size]).toEqual([0, 0])
    await radar.resume()
    await radar.tick()
    await idle(radar)
    expect(calls).toHaveLength(1)
  })

  it('stays off once its end has passed, also when a save takes the end away', async () => {
    const until = new Date(START + HOUR).toISOString()
    await save('radar-settings.json', settings({ active: true, active_until: until }))
    const radar = open()
    await radar.resume()
    expect((await radar.state()).active).toBe(true)
    now += HOUR
    expect((await radar.state()).settings.active).toBe(false)
    await radar.save(settings({ active: true }))
    expect((await radar.state()).active).toBe(false)
    expect(JSON.parse(await readFile(fileOf('radar-settings.json'), 'utf8')).active).toBe(false)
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
      'windows'
    ])
    // The owner has seen these settings, so a round by hand needs no Resume.
    expect(state.manualBlocked).toBeNull()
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
      const radar = await openOn()
      expect((await radar.start(byHand))?.code).toBe(code)
      await idle(radar)
      expect(calls).toHaveLength(code ? 0 : 1)
    }
  })

  it('spends nothing until autonomy is resumed in this app session', async () => {
    await save('control.json', control)
    readControl = () => readAeroAutonomyControl(root)
    const radar = await openOn()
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
    usage = known(80)
    answer = untilAborted
    const radar = open()
    expect(await radar.start(true)).toBeNull()
    usage = known(81)
    await watchTick()
    expect((await idle(radar)).last?.error).toBe('blocked:reserve')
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
      radar = await openOn()
      whileBinding = async () => change()
      expect(await radar.start(false)).toEqual({ code })
      const { today, running } = await radar.state()
      expect([today.rounds, running]).toEqual([0, null])
    }
    expect(calls).toHaveLength(0)
  })

  it('ends a running round when it is turned off, stopped or out of credit', async () => {
    const mismatch = new AeroClaudeAccountMismatch('another account')
    answer = untilAborted
    const ended = async (change: (radar: AeroRadar) => unknown) => {
      refresh = async () => usage
      control.stop.engaged = false
      usage = known(30)
      await rm(fileOf('radar-tree.json'), { force: true })
      const radar = await openOn()
      expect(await radar.start(false)).toBeNull()
      await change(radar)
      return (await idle(radar)).last?.error
    }
    const watch = async (looks: number) => {
      for (let look = 0; look < looks; look += 1) {
        await watchTick()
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
    const lost = async (change: () => void, looks = 1) =>
      ended(() => {
        change()
        return watch(looks)
      })
    expect(await lost(() => (usage = known(80)))).toBe('blocked:ceiling')
    expect(await lost(() => (usage = known(30, 85)))).toBe('blocked:session')
    expect(await lost(() => (refresh = () => Promise.reject(mismatch)))).toBe('blocked:account')
    const unreadable = () => (refresh = () => Promise.reject(new Error('locked')))
    expect(await lost(unreadable, 24)).toBe('blocked:no-reading')
    expect(
      await ended(async (radar) => {
        unreadable()
        await watch(23)
        radar.stop()
      })
    ).toBe('stopped')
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

describe('a pilot', () => {
  const PILOT = { summary: 'A landing page.', how_to_run: 'node app.js', needs: ['a domain'] }
  const scores = {
    autonomy: 5,
    saturation: 1,
    user_effort: 1,
    credential_barrier: 1,
    legal_risk: 1,
    demand: 5
  }
  const ready = {
    id: 'idea',
    title: 'Idea',
    depth: 2,
    explored: true,
    board: { verdict: 'pilot', scores }
  }
  const build = async ({ folder }: AeroRadarModelInput) => {
    await writeFile(join(folder ?? '', 'README.md'), '# Idea')
    await mkdir(join(folder ?? '', 'app', '.git'), { recursive: true })
    await writeFile(join(folder ?? '', 'app', '.git', 'config'), '[core]')
    return PILOT
  }
  const pilotOf = async (radar: AeroRadar) => (await idle(radar)).findings[0].pilot

  beforeEach(async () => {
    await save('radar-tree.json', { findings: [ready] })
    answer = build
  })

  it('needs the switch, the press of the owner and a slot of the day', async () => {
    const radar = await openOn()
    expect(await radar.start(true, 'idea')).toEqual({ code: 'pilots-off' })
    await radar.save(settings({ pilots_enabled: true, scans_per_day: 0 }))
    await radar.tick()
    expect(await radar.start(true)).toEqual({ code: 'waiting' })
    expect(await radar.start(true, 'other')).toEqual({ code: 'pilot-unfit' })
    assertSpend = () => Promise.reject(new Error('used up'))
    expect(await radar.start(true, 'idea')).toEqual({ code: 'dollars' })
    assertSpend = async () => {}
    control.stop.engaged = true
    expect(await radar.start(true, 'idea')).toEqual({ code: 'stopped' })
    control.stop.engaged = false
    expect(calls).toHaveLength(0)
    expect(existsSync(join(root, 'radar-pilots'))).toBe(false)
    answer = async () => PILOT
    expect(await radar.start(true, 'idea')).toBeNull()
    expect(await pilotOf(radar)).toMatchObject({ status: 'failed', error: 'no-readme' })
    expect(await radar.start(true, 'idea')).toEqual({ code: 'pilots' })
    expect(calls).toHaveLength(1)
  })

  it('is written in its own folder, committed by the app and left to the owner', async () => {
    const radar = open()
    await radar.save(settings({ pilots_enabled: true }))
    expect(await radar.start(true, 'idea')).toBeNull()
    expect(await pilotOf(radar)).toMatchObject({
      ...PILOT,
      status: 'ready',
      folder: 'idea-idea',
      error: ''
    })
    const folder = await radar.pilotPath('idea')
    expect(calls[0]).toMatchObject({ task: 'pilot', minutes: 40, folder: await realpath(folder) })
    expect((await readdir(folder)).toSorted()).toEqual(['.git', 'README.md', 'app'])
    expect(await readdir(join(folder, 'app'))).toEqual([])
    expect(await radar.start(true, 'idea')).toEqual({ code: 'pilots' })
    await radar.decidePilot('idea', 'approved', 'go')
    const { findings } = await radar.state()
    expect(findings[0]).toMatchObject({
      decision: 'project',
      note: 'go',
      pilot: { status: 'approved' }
    })
  })

  it('reads as interrupted while it is written, and stays failed when it is stopped', async () => {
    const radar = open()
    await radar.save(settings({ pilots_enabled: true }))
    let saved = ''
    answer = async (input) => {
      saved = await readFile(fileOf('radar-tree.json'), 'utf8')
      radar.stop()
      return untilAborted(input)
    }
    expect(await radar.start(true, 'idea')).toBeNull()
    expect(await pilotOf(radar)).toMatchObject({ status: 'failed', error: 'stopped' })
    expect(JSON.parse(saved)).toMatchObject({
      version: 2,
      findings: [{ pilot: { status: 'failed', folder: 'idea-idea', error: 'interrupted' } }]
    })
  })

  it('leaves an imported finding held until the owner decides on it', async () => {
    await save('radar-tree.json', { version: 2, findings: [{ ...ready, held: true }] })
    const radar = open()
    await radar.save(settings({ pilots_enabled: true, pilots_per_day: 2 }))
    answer = async () => PILOT
    expect(await radar.start(true, 'idea')).toBeNull()
    expect((await idle(radar)).findings[0]).toMatchObject({
      held: true,
      pilot: { status: 'failed' }
    })
    answer = build
    expect(await radar.start(true, 'idea')).toBeNull()
    expect((await idle(radar)).findings[0]).toMatchObject({
      held: true,
      pilot: { status: 'ready' }
    })
    await radar.decidePilot('idea', 'approved', '')
    expect((await radar.state()).findings[0].held).toBe(false)
  })

  it('gives no other pilot to a clock set back or to a second start', async () => {
    const pilotRound = { id: 'p', at: new Date(START + 24 * HOUR).toISOString(), kind: 'pilot' }
    await save('radar-tree.json', { findings: [ready], rounds: [pilotRound] })
    const radar = open()
    await radar.save(settings({ pilots_enabled: true }))
    expect(await radar.start(true, 'idea')).toEqual({ code: 'pilots' })
    await save('radar-tree.json', { findings: [ready] })
    const taken = { ...pilotRound, at: new Date(START).toISOString() }
    whileBinding = () => save('radar-tree.json', { findings: [ready], rounds: [taken] })
    expect(await radar.start(true, 'idea')).toEqual({ code: 'pilots' })
    expect(calls).toHaveLength(0)
    expect(JSON.parse(await readFile(fileOf('radar-tree.json'), 'utf8')).rounds).toHaveLength(1)
  })

  it('stops when the owner turns pilots off', async () => {
    const radar = open()
    await radar.save(settings({ pilots_enabled: true }))
    answer = async (input) => {
      await radar.save(settings())
      void watchTick()
      return untilAborted(input)
    }
    expect(await radar.start(true, 'idea')).toBeNull()
    expect(await pilotOf(radar)).toMatchObject({ status: 'failed', error: 'blocked:pilots-off' })
  })
})

describe('an import from AeroFortress', () => {
  const theirs = JSON.stringify({
    findings: [{ id: 'a1', title: 'Old idea', lens: 'content', decision: 'deeper' }]
  })
  const path = () => join(root, 'constellation', 'radar', 'tree.json')

  it('adds only what was shown, once, and changes neither their file nor what runs', async () => {
    const radar = await openOn()
    expect(await radar.previewImport()).toBeNull()
    await mkdir(join(root, 'constellation', 'radar'), { recursive: true })
    await writeFile(path(), theirs)
    const plan = await radar.previewImport()
    expect(plan?.add.map(({ title }) => title)).toEqual(['Old idea'])
    expect((await radar.state()).findings).toEqual([])
    await writeFile(path(), theirs.replace('Old idea', 'Swapped after the preview'))
    expect(await radar.applyImport(plan?.id ?? '')).toBe(1)
    await expect(radar.applyImport(plan?.id ?? '')).rejects.toThrow('out of date')
    const { findings, next } = await radar.state()
    expect([findings.map(({ title }) => title), next.origin]).toEqual([['Old idea'], 'scan'])
    expect(await radar.previewImport()).toMatchObject({ add: [], known: 1 })
    expect(await readdir(join(root, 'constellation', 'radar'))).toEqual(['tree.json'])
    expect(calls).toHaveLength(0)
  })
})

describe('a damaged tree', () => {
  const DAMAGED = '{ "findings": [ broken'
  const NEWER = '{ "version": 3, "findings": [{ "id": "a", "title": "t", "later": 1 }] }'

  it.each([DAMAGED, NEWER])('is an error: nothing runs and the file is left alone', async (raw) => {
    await save('radar-tree.json', raw)
    const radar = open()
    await radar.setActive(true)
    await radar.tick()
    await expect(radar.start(true)).rejects.toThrow('radar-tree.json')
    await expect(radar.decide('a', 'discard', '')).rejects.toThrow('radar-tree.json')
    const state = await radar.state()
    expect([state.treeError === null, state.findings, calls.length]).toEqual([false, [], 0])
    expect(await readFile(fileOf('radar-tree.json'), 'utf8')).toBe(raw)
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
