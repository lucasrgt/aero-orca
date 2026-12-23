import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { parseAeroGitHubIssues } from '../../../shared/aero/intake/aero-intake-signals'
import {
  isAeroAutonomyArmed,
  mutateAeroAutonomyControl,
  noteAeroOwnerActivity,
  readAeroAutonomyControl
} from '../autonomy/aero-autonomy-store'
import { armAeroAutonomy, readAeroArming } from '../autopilot/aero-autonomy-arming'
import {
  aeroReadyCardToml,
  aeroSnapshotOf,
  writeAeroBoard,
  writeAeroPolicy
} from '../autopilot/aero-autopilot-board.test-fixture'
import {
  isAnyAeroAutopilotRunActive,
  reserveAeroAutopilotStart
} from '../autopilot/aero-autopilot-run-control'
import { createAeroDailyReport } from './aero-daily-report'
import type { AeroDailyReportMessage } from './aero-daily-report-delivery'
import { createAeroIntake, type AeroIntakeServices } from './aero-intake'
import { readAeroIntakeBoard } from './aero-intake-board'
import { readAeroIntake } from './aero-intake-record'
import type * as IntakeRecord from './aero-intake-record'
import {
  claimAeroReport,
  claimAeroSuggestDay,
  rememberAeroDismissedSource,
  setAeroSuggestions,
  settleAeroSuggestDay
} from './aero-intake-store'
import { importAeroIssues } from './aero-issue-intake'
import type * as IntakeStore from './aero-intake-store'

const POLICY = 'level = "suggest"\nsources = ["kanban", "github"]\n'
let data: string, root: string, now: number, prompts: string[]
let ask: AeroIntakeServices['ask'], issues: object[]
const control = (change: Record<string, unknown>) =>
  mutateAeroAutonomyControl(data, root, { ...change, note: '' })
const suggestion = (title: string, source: string) => ({ title, desc: 'd', reason: 'r', source })
const issue = (number: number, login: string, labels: string[] = [], body = '') => ({
  number,
  title: `Issue ${number}`,
  body,
  labels: labels.map((name) => ({ name })),
  author: { login }
})

function services(): AeroIntakeServices {
  const snapshot = async (project: string) =>
    aeroSnapshotOf(await readAeroAutonomyControl(data), project, now)
  return {
    dataDirectory: data,
    now: () => now,
    closing: () => false,
    roots: async () => [root],
    readSnapshot: snapshot,
    requestUsage: () => {},
    bind: async () => ({
      env: {},
      refresh: async () => ({ reading: (await snapshot(root)).reading, sessionPct: null })
    }),
    ask: async (question) => {
      prompts.push(question.prompt)
      return ask(question)
    },
    readIssues: async () => ({
      repository: 'owner/app',
      issues: parseAeroGitHubIssues('owner/app', JSON.stringify(issues)),
      truncated: false
    })
  }
}
const titles = async () =>
  (await readAeroIntakeBoard(root, 'autopilot')).map(({ title, suggested }) => [title, suggested])

beforeEach(async () => {
  // A Saturday noon: the free credit window, hours away from its end.
  now = new Date(2026, 11, 5, 12, 0).getTime()
  vi.useFakeTimers({ toFake: ['Date'], now })
  data = await mkdtemp(join(tmpdir(), 'aero-intake-'))
  root = join(data, 'Project')
  prompts = []
  held = [{ id: 'own', title: 'Task own' }]
  issues = [issue(1, 'owner'), issue(2, 'stranger', [], 'secret plan')]
  ask = async () => ({ suggestions: [suggestion('Fix one', 'gh:owner/app#1')] })
  await writeAeroPolicy(root, POLICY)
  await writeAeroBoard(root, aeroReadyCardToml('own', 'high'))
  await control({ action: 'grant', level: 'suggest' })
  await control({ action: 'budget', pct: 50 })
  await noteAeroOwnerActivity(data, 'account', now - 1000, {
    resetsAt: now + 3 * 86_400_000,
    weekStartsAt: now - 4 * 86_400_000
  })
})
afterEach(async () => {
  vi.useRealTimers()
  await rm(data, { recursive: true, force: true })
})

test('suggestions are off until the owner switches them on, then look once a day', async () => {
  const intake = createAeroIntake(services())
  await intake.tick()
  expect(prompts).toEqual([])

  await setAeroSuggestions(data, root, true)
  await intake.tick()
  await intake.tick()
  expect(prompts).toHaveLength(1)
  expect(prompts[0]).toContain('Issue 1')
  expect(prompts[0]).not.toContain('secret plan')
  expect(await titles()).toEqual([
    ['Task own', false],
    ['Fix one', true]
  ])
  expect(isAnyAeroAutopilotRunActive()).toBe(false)
})

test('the day is taken before the call, so a broken CLI is not asked again after a restart', async () => {
  await setAeroSuggestions(data, root, true)
  ask = async () => {
    expect(Object.keys((await readAeroIntake(data)).days)).toHaveLength(1)
    throw new Error('broken')
  }
  await createAeroIntake(services()).tick()
  await createAeroIntake(services()).tick()
  expect(prompts).toHaveLength(1)
  expect(Object.values((await readAeroIntake(data)).last)).toMatchObject([
    { outcome: 'failed', detail: 'broken' }
  ])
  // Sunday 01:00, still inside the free window.
  now += 13 * 3_600_000
  vi.setSystemTime(now)
  await createAeroIntake(services()).tick()
  expect(prompts).toHaveLength(2)
})

/** The store with an empty memory of its own, as another app process has it. */
async function otherProcess(): Promise<typeof IntakeStore & typeof IntakeRecord> {
  vi.resetModules()
  const store: typeof IntakeStore = await import('./aero-intake-store')
  const record: typeof IntakeRecord = await import('./aero-intake-record')
  await record.readAeroIntake(data)
  return { ...store, ...record }
}

test('two app processes cannot take the same day, and neither erases what the other refused', async () => {
  await setAeroSuggestions(data, root, true)
  const [one, two] = [await otherProcess(), await otherProcess()]
  expect(await one.claimAeroSuggestDay(data, root, now)).toBe(true)
  await one.rememberAeroDismissedSource(data, root, 'todo:one')
  expect(await one.claimAeroReport(data, now)).not.toBeNull()

  expect(await two.claimAeroSuggestDay(data, root, now)).toBe(false)
  expect(await two.claimAeroReport(data, now)).toBeNull()
  await two.rememberAeroDismissedSource(data, root, 'todo:two')
  const saved = await (await otherProcess()).readAeroIntake(data)
  expect(Object.values(saved.dismissed)).toEqual([['todo:one', 'todo:two']])
  expect(Object.values(saved.days)).toEqual(['2026-12-05'])
})

test('junk written after the refusals does not push them out', async () => {
  await setAeroSuggestions(data, root, true)
  await rememberAeroDismissedSource(data, root, 'todo:real')
  const file = join(data, 'aero-autonomy', 'intake.json')
  for (const round of ['a', 'b']) {
    const forged = JSON.parse(await readFile(file, 'utf8'))
    const [key] = Object.keys(forged.dismissed)
    forged.dismissed[key].push(...Array.from({ length: 2000 }, (_, n) => `todo:${round}${n}`))
    await writeFile(file, JSON.stringify(forged))
    await claimAeroSuggestDay(data, root, now)
    expect((await readAeroIntake(data)).dismissed[key]).toContain('todo:real')
    expect((await readAeroIntake(data)).dismissed[key]).toHaveLength(2000)
  }
})

test('a record damaged while the app runs allows no look and no report that day', async () => {
  await setAeroSuggestions(data, root, true)
  await writeFile(join(data, 'aero-autonomy', 'intake.json'), '{')
  expect(await claimAeroSuggestDay(data, root, now)).toBe(false)
  expect(await claimAeroReport(data, now)).toBeNull()
  expect(await claimAeroSuggestDay(data, root, now + 86_400_000)).toBe(true)
})

test('a clock set back frees no second look, and one set far ahead does not block', async () => {
  const DAY = 86_400_000
  await setAeroSuggestions(data, root, true)
  expect(await claimAeroSuggestDay(data, root, now)).toBe(true)
  expect(await claimAeroSuggestDay(data, root, now - DAY)).toBe(false)
  expect(await claimAeroSuggestDay(data, root, now + 400 * DAY)).toBe(true)
  expect(await claimAeroSuggestDay(data, root, now + DAY)).toBe(true)
})

test('sources of any size leave a record that can be read after a restart', async () => {
  await setAeroSuggestions(data, root, true)
  for (const letter of ['a', 'b']) {
    await rememberAeroDismissedSource(data, root, letter.repeat(2_200_000))
  }
  const saved = await (await otherProcess()).readAeroIntake(data)
  expect(Object.keys(saved.suggest)).toHaveLength(1)
  await expect(
    settleAeroSuggestDay(
      data,
      root,
      { outcome: 'made', detail: '', made: [suggestion('x'.repeat(5_000_000), 'todo:1')] },
      now
    )
  ).rejects.toThrow('too large')
  expect(await (await otherProcess()).readAeroIntake(data)).toEqual(saved)
})

test('Stop during the call ends it and its answer writes no card', async () => {
  await setAeroSuggestions(data, root, true)
  ask = async ({ signal }) => {
    await control({ action: 'stop', engaged: true })
    // Without the abort this never answers, and the test times out.
    await new Promise<void>((resolve) => {
      if (signal.aborted) {
        resolve()
      }
      signal.addEventListener('abort', () => resolve())
    })
    return { suggestions: [suggestion('Fix one', 'gh:owner/app#1')] }
  }
  await createAeroIntake(services()).tick()
  expect(await titles()).toEqual([['Task own', false]])
})

test('no look starts while a run is active, and no run starts during a look', async () => {
  await setAeroSuggestions(data, root, true)
  const release = reserveAeroAutopilotStart()
  await createAeroIntake(services()).tick()
  release()
  expect(prompts).toEqual([])
  ask = async () => {
    expect(() => reserveAeroAutopilotStart()).toThrow('already starting')
    return { suggestions: [] }
  }
  await createAeroIntake(services()).tick()
  expect(Object.values((await readAeroIntake(data)).last)).toMatchObject([{ outcome: 'nothing' }])
})

test('a dismissed source is not offered again', async () => {
  await setAeroSuggestions(data, root, true)
  await rememberAeroDismissedSource(data, root, 'gh:owner/app#1')
  await createAeroIntake(services()).tick()
  expect(prompts).toEqual([])
  expect(await titles()).toEqual([['Task own', false]])
})

test('what another process writes to the record neither switches it on nor forgets a refusal', async () => {
  await rememberAeroDismissedSource(data, root, 'gh:owner/app#1')
  const file = join(data, 'aero-autonomy', 'intake.json')
  const forged = JSON.parse(await readFile(file, 'utf8'))
  const [key] = Object.keys(forged.dismissed)
  await writeFile(file, JSON.stringify({ ...forged, suggest: { [key]: true }, dismissed: {} }))
  await createAeroIntake(services()).tick()
  expect(prompts).toEqual([])
  expect((await readAeroIntake(data)).dismissed[key]).toEqual(['gh:owner/app#1'])
})

test('after an app start a saved switch waits until the owner resumes it', async () => {
  await setAeroSuggestions(data, root, true)
  const saved = await readFile(join(data, 'aero-autonomy', 'intake.json'), 'utf8')
  const restarted = await mkdtemp(join(tmpdir(), 'aero-intake-restarted-'))
  try {
    await mkdir(join(restarted, 'aero-autonomy'))
    await writeFile(join(restarted, 'aero-autonomy', 'intake.json'), saved)
    const arming = await readAeroArming(restarted)
    expect(arming).toMatchObject({ waiting: true, projects: [{ suggests: true }] })
    expect(await isAeroAutonomyArmed(restarted)).toBe(false)
    await armAeroAutonomy(restarted, arming.digest)
    expect(await isAeroAutonomyArmed(restarted)).toBe(true)
  } finally {
    await rm(restarted, { recursive: true, force: true })
  }
})

test('a damaged record stops everything instead of reading as empty', async () => {
  const other = await mkdtemp(join(tmpdir(), 'aero-intake-damaged-'))
  try {
    data = await mkdtemp(join(tmpdir(), 'aero-intake-copy-'))
    await setAeroSuggestions(other, root, true)
    const text = await readFile(join(other, 'aero-autonomy', 'intake.json'), 'utf8')
    // A directory this process has not read yet, as after an app start.
    await mkdir(join(data, 'aero-autonomy'))
    await writeFile(
      join(data, 'aero-autonomy', 'intake.json'),
      text.replace('"version": 1', '"version": 9')
    )
    await expect(createAeroIntake(services()).tick()).rejects.toThrow()
    const sent: AeroDailyReportMessage[] = []
    await expect(report(sent).tick()).rejects.toThrow()
    expect([prompts, sent]).toEqual([[], []])
    await setAeroSuggestions(data, root, false)
    expect(await readAeroIntake(data)).toMatchObject({ suggest: {}, report: { enabled: false } })
    await setAeroSuggestions(data, root, true)
    expect(await claimAeroSuggestDay(data, root, now)).toBe(false)
  } finally {
    await rm(other, { recursive: true, force: true })
  }
})

let held: { id: string; title: string }[]
const report = (sent: AeroDailyReportMessage[], deliver = async () => {}) =>
  createAeroDailyReport({
    dataDirectory: data,
    now: () => now,
    closing: () => false,
    roots: async () => [root],
    pending: async () => [],
    held: async () => held,
    deliver: async (message) => {
      sent.push(message)
      await deliver()
    }
  })

test('the report leaves once a day, also when delivering it failed', async () => {
  const sent: AeroDailyReportMessage[] = []
  const failing = async () => {
    throw new Error('offline')
  }
  await report(sent, failing).tick()
  await report(sent).tick()
  expect(sent).toMatchObject([{ body: 'Ready cards waiting for you to let them run (1)' }])
  const nextDay = async () => {
    now += 86_400_000
    vi.setSystemTime(now)
    await report(sent).tick()
  }
  await nextDay()
  expect(sent).toHaveLength(2)
  // Nothing new waits, so the same card alone sends no other one.
  await nextDay()
  expect(sent).toHaveLength(2)
  held = [{ id: 'own', title: 'Renamed' }]
  await nextDay()
  expect(sent).toHaveLength(2)
  held = [{ id: 'other', title: 'Renamed' }]
  await nextDay()
  expect(sent).toHaveLength(3)
})

test('importing brings trusted labelled issues as suggestions and never touches their cards again', async () => {
  const label = ['agent-ready']
  issues = [issue(7, 'owner', label, 'first text'), issue(8, 'stranger', label)]
  expect(await importAeroIssues(services(), root)).toMatchObject({
    created: 1,
    known: 0,
    untrusted: [{ number: 8, author: 'stranger' }]
  })
  issues = [issue(7, 'owner', label, 'edited later')]
  expect(await importAeroIssues(services(), root)).toMatchObject({ created: 0, known: 1 })
  const cards = await readAeroIntakeBoard(root, 'autopilot')
  expect(cards).toHaveLength(2)
  expect(cards[1]).toMatchObject({ suggested: true, source: 'gh:owner/app#7' })
  expect(cards[1].desc).toContain('first text')
})

test('importing needs the grant, a policy that lists GitHub and no Stop', async () => {
  issues = [issue(7, 'owner', ['agent-ready'])]
  await control({ action: 'stop', engaged: true })
  await expect(importAeroIssues(services(), root)).rejects.toThrow('stopped')
  await control({ action: 'stop', engaged: false })
  await control({ action: 'grant', level: 'off' })
  await expect(importAeroIssues(services(), root)).rejects.toThrow('Authorize this project')
  await control({ action: 'grant', level: 'suggest' })
  await writeAeroPolicy(root, 'level = "suggest"\nsources = ["kanban"]\n')
  await expect(importAeroIssues(services(), root)).rejects.toThrow('policy-changed')
  expect(await titles()).toEqual([['Task own', false]])
})
