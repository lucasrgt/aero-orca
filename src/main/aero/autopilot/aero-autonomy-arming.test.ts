import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import {
  aeroReadyCardToml,
  aeroSnapshotOf,
  writeAeroBoard,
  writeAeroPolicy
} from './aero-autopilot-board.test-fixture'

const LIMITS = { maxMinutes: 20, maxBudgetUsd: 2 }
// A Saturday noon: the free credit window, hours away from its end.
const now = new Date(2026, 11, 5, 12, 0).getTime()
let data: string, root: string, file: string

/** A started app: the same files as before and an empty memory. */
async function startApp() {
  vi.resetModules()
  const store = await import('../autonomy/aero-autonomy-store')
  const spend = await import('../autonomy/aero-spend-ledger')
  const { guardAeroAuthority } = await import('../autonomy/aero-authority-guard')
  const { armAeroAutonomy, readAeroArming } = await import('./aero-autonomy-arming')
  const { configureAeroCardHold, confirmAeroHeldCards } = await import('./aero-autopilot-card-hold')
  const { createAeroAutopilotDispatcher } = await import('./aero-autopilot-dispatcher')
  configureAeroCardHold(async () => [root])
  const started: string[] = [],
    caps: string[] = []
  const dispatcher = createAeroAutopilotDispatcher({
    dataDirectory: data,
    now: () => now,
    closing: () => false,
    wanted: async () => true,
    roots: async () => [root],
    requestUsage: () => {},
    readSnapshot: async (project) =>
      aeroSnapshotOf(await store.readAeroAutonomyControl(data), project, now),
    start: async (input, automatic) => {
      started.push(input.card)
      caps.push(automatic.levelCap)
      return { id: randomUUID() }
    },
    evaluate: async () => {},
    readPullRequest: async () => {
      throw new Error('offline')
    },
    markReady: async () => {}
  })
  return {
    ...store,
    ...spend,
    guardAeroAuthority,
    dispatcher,
    started,
    caps,
    confirm: async () => confirmAeroHeldCards(root, (await dispatcher.status(root)).held ?? []),
    grants: async () => Object.values((await store.readAeroAutonomyControl(data)).grants),
    arming: () => readAeroArming(data, now),
    arm: (digest: string) => armAeroAutonomy(data, digest, now)
  }
}
/** What any process of the user can do: edit the file without going through the app. */
async function forgeMerge(): Promise<void> {
  await writeFile(file, (await readFile(file, 'utf8')).replaceAll('"pr"', '"merge"'))
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'], now })
  data = await mkdtemp(join(tmpdir(), 'aero-arming-'))
  root = join(data, 'Project')
  file = join(data, 'aero-autonomy', 'control.json')
  await writeAeroPolicy(root, 'level = "merge"\n[checks]\ntest = "npm test"\n')
  await writeAeroBoard(root, aeroReadyCardToml('one', 'high'))
})
afterEach(async () => {
  vi.useRealTimers()
  await rm(data, { recursive: true, force: true })
})

async function ownerSetsUp() {
  const app = await startApp()
  const control = (change: Record<string, unknown>) =>
    app.mutateAeroAutonomyControl(data, root, { ...change, note: '' })
  await control({ action: 'grant', level: 'pr' })
  await control({ action: 'budget', pct: 50 })
  await app.noteAeroOwnerActivity(data, 'account', now - 1000, {
    resetsAt: now + 3 * 86_400_000,
    weekStartsAt: now - 4 * 86_400_000
  })
  await app.setAeroDispatchLimits(data, root, LIMITS)
  return app
}

test('a forged grant is never in force: not in this session, and after a restart only once resumed', async () => {
  const app = await ownerSetsUp()
  // A process that outlived the run edits the file right after the run lets go of it.
  const guard = await app.guardAeroAuthority(data)
  await guard.release()
  await forgeMerge()
  expect(await app.grants()).toEqual(['pr'])
  // The same script then kills the app, so the forged file is what the next start finds.
  const next = await startApp()
  expect(await next.grants()).toEqual([])
  expect((await next.readAeroAutonomyControl(data)).budget.weeklyPct).toBeNull()
  await next.dispatcher.tick()
  expect(next.started).toEqual([])

  // The owner is shown the forged level before anything can use it.
  const shown = await next.arming()
  expect(shown).toMatchObject({
    waiting: true,
    weeklyPct: 50,
    projects: [{ level: 'merge', merges: true, limits: LIMITS, cards: ['Task one'] }]
  })
  await expect(next.arm('0'.repeat(64))).rejects.toThrow('changed')
  // What is resumed is what was shown, also when the policy moves in between.
  await writeAeroPolicy(root, 'level = "merge"\n[checks]\ntest = "exit 0"\n')
  await expect(next.arm(shown.digest)).rejects.toThrow('changed')
  expect(await next.grants()).toEqual([])
  await next.mutateAeroAutonomyControl(data, root, { action: 'grant', level: 'pr', note: '' })
  expect(await next.grants()).toEqual([])
  await next.arm((await next.arming()).digest)
  expect(await next.grants()).toEqual(['pr'])
  await next.dispatcher.tick()
  expect(next.started).toEqual([])
  await next.confirm()
  await next.dispatcher.tick()
  expect([next.started, next.caps]).toEqual([['one'], ['pr']])
})

test('resuming shows the whole policy and starts no card, whatever changed between sessions', async () => {
  await ownerSetsUp()
  await forgeMerge()
  const reviewed = await startApp()
  expect((await reviewed.arming()).changed).toBeNull()
  await reviewed.arm((await reviewed.arming()).digest)

  // Same title and same number of cards: only what the card asks for differs.
  await writeAeroBoard(root, aeroReadyCardToml('one', 'high', '', 'the release key is printed'))
  await writeAeroPolicy(
    root,
    `level = "merge"
base_branch = "release"
daily_runs = 200
weekly_reserve_pct = 0
[checks]
test = "npm test"
doctor = "node evil.js"
`
  )
  const next = await startApp()
  const shown = await next.arming()
  const [{ policy, cards, changed }] = shown.projects
  expect(policy).toMatchObject({
    state: 'valid',
    facts: expect.arrayContaining([
      { key: 'base_branch', value: 'release' },
      { key: 'daily_runs', value: '200' },
      { key: 'weekly_reserve_pct', value: '0' },
      { key: 'checks.build', value: '' },
      { key: 'checks.test', value: 'npm test' },
      { key: 'checks.e2e', value: '' },
      { key: 'checks.doctor', value: 'node evil.js' },
      { key: 'merge.protected_paths', value: '.github/**\n**/migrations/**' }
    ])
  })
  expect(cards).toEqual(['Task one'])
  expect(shown.changed).toEqual([])
  expect(changed.toSorted()).toEqual([
    'policy.base_branch',
    'policy.checks.doctor',
    'policy.daily_runs',
    'policy.weekly_reserve_pct'
  ])
  await next.arm(shown.digest)
  await next.dispatcher.tick()
  expect(next.started).toEqual([])
  const { held } = await next.dispatcher.status(root)
  expect(held).toMatchObject([
    {
      card: 'one',
      facts: expect.arrayContaining([
        { key: 'spec.acceptance.1.then', value: 'the release key is printed' }
      ])
    }
  ])
  await next.confirm()
  await next.dispatcher.tick()
  expect([next.started, next.caps]).toEqual([['one'], ['merge']])
})

test('a free limit loosened in the file needs the review, also with nothing granted', async () => {
  const app = await startApp()
  const free = (pct: number) =>
    app.mutateAeroAutonomyControl(data, '', { action: 'free-budget', pct, note: '' })
  await free(30)
  await writeFile(file, (await readFile(file, 'utf8')).replace('"freePct": 30', '"freePct": 100'))
  const next = await startApp()
  expect(await next.arming()).toMatchObject({ waiting: true, freePct: 100, projects: [] })
  // The owner's own way back to the default leaves nothing to resume.
  await free(100)
  expect((await (await startApp()).arming()).waiting).toBe(false)
})

test('a dollar cap loosened in the file holds here, and after a restart waits for the review', async () => {
  const app = await startApp()
  const card = { surface: 'agent' as const, key: 'card' }
  await app.setAeroSpendCaps(data, { daily: 5, loop: null, agent: null })
  await app.reserveAeroSpend(data, { ...card, maxUsd: 5 })
  const first = await startApp()
  await first.arm((await first.arming()).digest)

  const loosened = (await readFile(file, 'utf8')).replace('"daily": 5', '"daily": null')
  await writeFile(file, loosened)
  await expect(first.assertAeroSpendAllowed(data, card)).rejects.toThrow('$5.00 of $5.00')

  const next = await startApp()
  expect(await next.arming()).toMatchObject({
    waiting: true,
    spendCaps: { daily: null },
    changed: ['spendCaps.daily'],
    projects: []
  })
  await expect(next.assertAeroSpendAllowed(data, card)).rejects.toThrow('wait for you to resume')
  // The owner's own way back to no cap leaves nothing to resume.
  await next.setAeroSpendCaps(data, { daily: null, loop: null, agent: null })
  expect((await (await startApp()).arming()).waiting).toBe(false)
})

test('Stop written to the file from outside is honoured, kept and only released here', async () => {
  const app = await ownerSetsUp()
  await writeFile(
    file,
    (await readFile(file, 'utf8')).replace('"engaged": false', '"engaged": true')
  )
  expect((await app.readAeroAutonomyControl(data)).stop.engaged).toBe(true)
  // A later write of the app must not lose it, and neither does a restart.
  await app.mutateAeroAutonomyControl(data, root, { action: 'budget', pct: 40, note: '' })
  const next = await startApp()
  expect((await next.readAeroAutonomyControl(data)).stop.engaged).toBe(true)
  expect((await next.arming()).stopped).toBe(true)
  await next.mutateAeroAutonomyControl(data, '', { action: 'stop', engaged: false, note: '' })
  expect((await next.readAeroAutonomyControl(data)).stop.engaged).toBe(false)
})

test('deleting active.lock does not free the slot of an interrupted run', async () => {
  const run = randomUUID(),
    directory = join(data, 'aero-autopilot', run),
    lock = join(data, 'aero-autopilot', 'active.lock')
  await writeAeroBoard(
    root,
    aeroReadyCardToml('one', 'high') +
      aeroReadyCardToml('two', 'low', `[card.autopilot_run]\nid = "${run}"\nstate = "running"\n`)
  )
  await ownerSetsUp()
  await mkdir(directory, { recursive: true })
  await writeFile(
    join(directory, 'run.json'),
    JSON.stringify({ id: run, state: 'running', source: root, board: 'autopilot', card: 'two' })
  )
  // Gone before the app starts again: the receipt and the card still tell.
  const next = await startApp()
  await next.arm((await next.arming()).digest)
  expect((await next.dispatcher.status(root)).reason).toEqual({ code: 'interrupted' })
  // Gone while the app runs, after it was seen once.
  await rm(directory, { recursive: true })
  const later = await startApp()
  await later.arm((await later.arming()).digest)
  await writeFile(
    lock,
    JSON.stringify({ id: randomUUID(), pid: 1, hostname: 'elsewhere', phase: 'armed' })
  )
  await later.dispatcher.tick()
  await rm(lock)
  await later.dispatcher.tick()
  expect(later.started).toEqual([])
  expect((await later.dispatcher.status(root)).reason).toEqual({ code: 'interrupted' })
})
