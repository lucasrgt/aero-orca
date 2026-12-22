import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { decideAeroAutonomyStart } from '../../../shared/aero/aero-autonomy-control'
import { isAeroTomlTable } from '../../../shared/aero/aero-toml-document-writer'
import { parseAeroToml } from '../../../shared/aero/aero-toml-integers'
import { aeroKanbanCardTextHash } from '../../../shared/aero/aero-kanban-text-hash'
import type { AeroAutopilotEvaluationInput } from '../../../shared/aero/aero-autopilot-run'
import {
  aeroAutonomyRepoKey,
  mutateAeroAutonomyControl,
  noteAeroOwnerActivity,
  readAeroAutonomyControl,
  setAeroDispatchLimits
} from '../autonomy/aero-autonomy-store'
import { aeroAutopilotCardFingerprint } from './aero-autopilot-approval'
import type { AeroAutomaticRun } from './aero-autopilot-run-context'
import {
  createAeroAutopilotDispatcher,
  type AeroDispatchServices
} from './aero-autopilot-dispatcher'
import { claimAeroDispatchStart, settleAeroDispatchStart } from './aero-autopilot-dispatch-store'
import {
  AeroGitHubUnavailableError,
  AeroMergeNotReadyError
} from './aero-autopilot-evaluation-github'
import { createAeroKanbanStore } from '../../../cli/aero/aero-kanban-store'
import { readString, readTables } from '../../../shared/aero/aero-kanban-tables'

const LIMITS = { maxMinutes: 20, maxBudgetUsd: 2 }
let data: string, root: string, now: number, started: string[]
let start: AeroDispatchServices['start'], evaluate: AeroDispatchServices['evaluate']
const control = (change: Record<string, unknown>) =>
  mutateAeroAutonomyControl(data, root, { ...change, note: '' })

function reading() {
  return {
    known: true as const,
    usedPct: 10,
    resetsAt: now + 3 * 86_400_000,
    weekStartsAt: now - 4 * 86_400_000,
    accountId: 'account',
    sessionExhausted: false
  }
}

function dispatcher(overrides: Partial<AeroDispatchServices> = {}) {
  return createAeroAutopilotDispatcher({
    dataDirectory: data,
    now: () => now,
    closing: () => false,
    wanted: async () => true,
    roots: async () => [root],
    requestUsage: () => {},
    start: (input, automatic) => start(input, automatic),
    evaluate: (input, automatic) => evaluate(input, automatic),
    readPullRequest: async () => {
      throw new AeroGitHubUnavailableError('offline')
    },
    markReady: async () => {},
    readSnapshot: async (project) => {
      const state = await readAeroAutonomyControl(data),
        repoKey = aeroAutonomyRepoKey(project)
      return {
        control: state,
        reading: reading(),
        grant: state.grants[repoKey] ?? 'off',
        decision: decideAeroAutonomyStart({
          control: state,
          reading: reading(),
          repoKey,
          policyLevel: 'merge',
          cardCap: 'pr',
          now
        })
      }
    },
    ...overrides
  })
}

function cardToml(id: string, priority: string, run = ''): string {
  const text = `title = "Task ${id}"
desc = ""
[spec]
edited = true
[[spec.acceptance]]
given = "a"
when = "b"
then = "c"
`
  const card = parseAeroToml(text)
  if (!isAeroTomlTable(card)) {
    throw new Error('The fixture card is not a table')
  }
  return `
[[card]]
id = "${id}"
title = "Task ${id}"
desc = ""
column = "backlog"
priority = "${priority}"
[card.readiness]
verdict = "ready"
risk = "low"
text_hash = "${aeroKanbanCardTextHash(card)}"
[card.spec]
edited = true
[[card.spec.acceptance]]
given = "a"
when = "b"
then = "c"
${run}`
}

async function writeBoard(cards: string): Promise<void> {
  await writeFile(
    join(root, '.aerofortress', 'kanban', 'autopilot.toml'),
    `name = "autopilot"
[[column]]
id = "backlog"
title = "Backlog"
[[column]]
id = "review"
title = "Review"
${cards}`
  )
}

async function fingerprintOf(id: string): Promise<string> {
  const board = await createAeroKanbanStore(root).read('autopilot')
  const card = readTables(board!.tree, 'card').find((entry) => readString(entry, 'id') === id)
  return aeroAutopilotCardFingerprint(card!)
}

beforeEach(async () => {
  // A Saturday noon: the free credit window, hours away from its end.
  now = new Date(2026, 11, 5, 12, 0).getTime()
  vi.useFakeTimers({ toFake: ['Date'], now })
  data = await mkdtemp(join(tmpdir(), 'aero-dispatcher-'))
  root = join(data, 'Project')
  started = []
  start = async (input) => {
    started.push(input.card)
    return { id: randomUUID() }
  }
  evaluate = async () => {}
  await mkdir(join(root, '.aerofortress', 'kanban'), { recursive: true })
  await writeFile(
    join(root, '.aerofortress', 'autopilot.toml'),
    'level = "merge"\n[checks]\ntest = "npm test"\n'
  )
  await writeBoard(cardToml('low', 'low') + cardToml('high', 'high'))
  await control({ action: 'grant', level: 'merge' })
  await control({ action: 'budget', pct: 50 })
  const { resetsAt, weekStartsAt } = reading()
  await noteAeroOwnerActivity(data, 'account', now - 1000, { resetsAt, weekStartsAt })
  await setAeroDispatchLimits(data, root, LIMITS)
})
afterEach(async () => {
  vi.useRealTimers()
  await rm(data, { recursive: true, force: true })
})

test('cards start one per tick by priority and the same text never starts twice, restarts included', async () => {
  await dispatcher().tick()
  expect(started).toEqual(['high'])
  await dispatcher().tick()
  await dispatcher().tick()
  expect(started).toEqual(['high', 'low'])
  expect((await dispatcher().status(root)).reason).toEqual({ code: 'cards', skipped: { ran: 2 } })
})

test('a crash inside a start leaves the card to the owner', async () => {
  // The process dies here: the start never settles and a new instance reads the same files.
  start = (input) => {
    started.push(input.card)
    return new Promise(() => {})
  }
  void dispatcher().tick()
  await expect.poll(() => started).toEqual(['high'])
  await dispatcher({
    start: async (input) => {
      started.push(input.card)
      return { id: randomUUID() }
    }
  }).tick()
  expect(started).toEqual(['high', 'low'])
})

test('a refused start spends nothing and is tried again only after its delay', async () => {
  await writeBoard(cardToml('only', 'high'))
  start = async (input) => {
    started.push(input.card)
    throw new Error('origin is unreachable')
  }
  await dispatcher().tick()
  await dispatcher().tick()
  expect(started).toEqual(['only'])
  expect((await dispatcher().status(root)).lastStart).toMatchObject({
    state: 'refused',
    reason: 'origin is unreachable'
  })
  now += 15 * 60_000
  vi.setSystemTime(now)
  await dispatcher().tick()
  expect(started).toEqual(['only', 'only'])
})

test('Stop, the switch and a damaged start record all keep cards from starting', async () => {
  await control({ action: 'stop', engaged: true })
  await dispatcher().tick()
  await control({ action: 'stop', engaged: false })
  await setAeroDispatchLimits(data, root, null)
  await dispatcher().tick()
  await setAeroDispatchLimits(data, root, LIMITS)
  await writeFile(join(data, 'aero-autonomy', 'dispatch.json'), '{')
  await dispatcher().tick()
  expect(started).toEqual([])
})

test('every gate is asked again on the reading taken right before the start and the spending', async () => {
  const refusals: string[] = []
  const usedPct = { value: 10 }
  const attempt = async (change: () => Promise<unknown>, phase: 'start' | 'spend') => {
    await rm(join(data, 'aero-autonomy', 'dispatch.json'), { force: true })
    start = async (_input, automatic) => {
      const assert = () =>
        phase === 'start' ? automatic.assertStart() : automatic.assertSpend(LIMITS.maxMinutes)
      await assert()
      await change()
      await assert().catch((error: Error) => refusals.push(error.message))
      throw new Error('Not started')
    }
    const readSnapshot: AeroDispatchServices['readSnapshot'] = async (project) => {
      const state = await readAeroAutonomyControl(data),
        repoKey = aeroAutonomyRepoKey(project),
        current = { ...reading(), usedPct: usedPct.value }
      return {
        control: state,
        reading: current,
        grant: state.grants[repoKey] ?? 'off',
        decision: decideAeroAutonomyStart({
          control: state,
          reading: current,
          repoKey,
          policyLevel: 'merge',
          cardCap: 'pr',
          now
        })
      }
    }
    await dispatcher({ readSnapshot }).tick()
  }
  await attempt(() => control({ action: 'stop', engaged: true }), 'start')
  await control({ action: 'stop', engaged: false })
  await attempt(() => control({ action: 'free-budget', pct: 11 }), 'start')
  await control({ action: 'free-budget', pct: 95 })
  // The weekly quota was spent by somebody else while the worktree was being prepared.
  await attempt(async () => (usedPct.value = 96), 'spend')
  usedPct.value = 10
  await attempt(async () => {
    await setAeroDispatchLimits(data, root, null)
  }, 'spend')
  expect(refusals.map((reason) => /\((\w+)/.exec(reason)?.[1])).toEqual([
    'stopped',
    'ceiling',
    'ceiling',
    'off'
  ])
})

test('switching automatic runs off stops the run already under way', async () => {
  let run: AeroAutomaticRun | undefined
  start = async (_input, automatic) => {
    run = automatic
    return { id: randomUUID() }
  }
  await dispatcher().tick()
  await run!.assertEnabled()
  await setAeroDispatchLimits(data, root, null)
  await expect(run!.assertEnabled()).rejects.toMatchObject({ state: 'stopped' })
})

const SHA = 'a'.repeat(40),
  BASE = 'b'.repeat(40),
  PR = 'https://github.com/fixture/project/pull/7'

async function deliver(automatic: boolean, claimed = automatic, others = ''): Promise<string> {
  const run = randomUUID()
  await writeBoard(
    others +
      cardToml(
        'done',
        'low',
        `[card.outcome]
status = "completed"
summary = "s"
pr = "${PR}"
fully_proven = true
verified_sha = "${SHA}"
[card.autopilot_run]
id = "${run}"
state = "review"
level_cap = "merge"
`
      )
  )
  await mkdir(join(data, 'aero-autopilot', run), { recursive: true })
  await writeFile(
    join(data, 'aero-autopilot', run, 'run.json'),
    JSON.stringify({
      id: run,
      state: 'review',
      automatic,
      level_cap: automatic ? 'merge' : 'pr',
      source: root,
      started_at: new Date(0).toISOString(),
      repository: 'fixture/project',
      pr: PR,
      branch: 'autopilot/done',
      base_sha: BASE,
      base_branch: 'main',
      approval: { fingerprint: await fingerprintOf('done') },
      verification: { verified_sha: SHA, fully_proven: true }
    })
  )
  if (claimed) {
    const key = { source: root, board: 'autopilot', card: 'done', title: 'Task done' }
    const fingerprint = await fingerprintOf('done')
    const claim = await claimAeroDispatchStart(
      data,
      { ...key, fingerprint, levelCap: 'merge' },
      now
    )
    await settleAeroDispatchStart(data, claim!, { run })
  }
  return run
}
const readPullRequest: AeroDispatchServices['readPullRequest'] = async () => ({
  url: PR,
  state: 'OPEN',
  isDraft: false,
  headRefOid: SHA,
  headRefName: 'autopilot/done',
  baseRefOid: BASE,
  baseRefName: 'main',
  mergeable: 'MERGEABLE',
  mergeStateStatus: 'CLEAN',
  mergeCommit: null,
  statusCheckRollup: [{ status: 'COMPLETED', conclusion: 'SUCCESS' }]
})

test('only an automatic delivery at merge level merges, without a CI waiver, and a refusal is bounded', async () => {
  const merges: AeroAutopilotEvaluationInput[] = []
  evaluate = async (input) => {
    merges.push(input)
    throw new Error('GitHub has not confirmed a clean, mergeable pull request')
  }
  // The card claims merge level, but its private receipt says the owner approved a draft only.
  await deliver(false)
  await dispatcher({ readPullRequest }).tick()
  expect(merges).toEqual([])
  // A run that rewrote its own receipt still has no start of that level in the guarded record.
  await deliver(true, false)
  await dispatcher({ readPullRequest }).tick()
  expect(merges).toEqual([])

  await rm(join(data, 'aero-autonomy', 'dispatch.json'), { force: true })
  await deliver(true)
  for (let tick = 0; tick < 5; tick++) {
    await dispatcher({ readPullRequest }).tick()
  }
  expect(merges).toHaveLength(3)
  expect(merges[0]).toMatchObject({ action: 'merge', waiveCi: false })
  expect((await dispatcher().status(root)).lastMerge).toMatchObject({ state: 'stopped' })
})

test('lowering the grant stops a waiting merge and an evaluation the owner began is left alone', async () => {
  let merges = 0
  evaluate = async () => {
    merges++
  }
  const run = await deliver(true)
  await writeFile(
    join(data, 'aero-autopilot', run, 'evaluation.json'),
    JSON.stringify({
      id: run,
      source: root,
      board: 'autopilot',
      card: 'done',
      intent: { action: 'discard', comment: '', waiveCi: false, pr: PR, sha: SHA },
      state: 'pending'
    })
  )
  await dispatcher({ readPullRequest }).tick()
  expect((await dispatcher().status(root)).lastMerge).toBeUndefined()
  await rm(join(data, 'aero-autopilot', run, 'evaluation.json'))
  await control({ action: 'grant', level: 'pr' })
  await dispatcher({ readPullRequest }).tick()
  await control({ action: 'grant', level: 'merge' })
  await dispatcher({ readPullRequest }).tick()
  expect(merges).toBe(0)
  expect((await dispatcher().status(root)).lastMerge).toMatchObject({ state: 'stopped' })
})

const minute = async (tick: () => Promise<unknown>, times = 1) => {
  for (let index = 0; index < times; index++) {
    now += 60_000
    vi.setSystemTime(now)
    await tick()
  }
}

test('a draft becomes ready once, its checks are waited for, and no card starts meanwhile', async () => {
  let pr = await readPullRequest('', '', '')
  pr = { ...pr, isDraft: true, statusCheckRollup: [{ status: 'COMPLETED', conclusion: 'SKIPPED' }] }
  const readied: string[] = []
  let merges = 0
  evaluate = async () => {
    merges++
  }
  await deliver(true, true, cardToml('next', 'high'))
  const app = dispatcher({
    readPullRequest: async () => pr,
    markReady: async (_root, _repository, number, base) => {
      readied.push(`${number} ${base}`)
      pr = { ...pr, isDraft: false, mergeable: 'UNKNOWN', mergeStateStatus: 'UNKNOWN' }
    }
  })
  await app.tick()
  await minute(app.tick, 5)
  expect(readied).toEqual(['7 main'])
  pr = { ...pr, statusCheckRollup: [{ status: 'COMPLETED', conclusion: 'SUCCESS' }] }
  await minute(app.tick, 5)
  expect([merges, started]).toEqual([0, []])
  expect(await app.status(root)).toMatchObject({
    reason: { code: 'merging' },
    lastMerge: { state: 'waiting' }
  })
  pr = { ...pr, mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN' }
  await minute(app.tick)
  expect([merges, started]).toEqual([1, ['next']])
})

test('an outage or an undecided GitHub is retried, also after a night asleep', async () => {
  let failure: Error | undefined = new AeroGitHubUnavailableError('timeout'),
    merges = 0
  evaluate = async () => {
    if (failure) {
      throw failure
    }
    merges++
  }
  await deliver(true)
  const offline = dispatcher()
  await offline.tick()
  now += 12 * 60 * 60_000
  vi.setSystemTime(now)
  await offline.tick()
  expect((await offline.status(root)).lastMerge).toMatchObject({ state: 'waiting' })
  const app = dispatcher({ readPullRequest })
  await minute(app.tick, 4)
  failure = new AeroMergeNotReadyError('undecided')
  await minute(app.tick, 4)
  expect((await app.status(root)).lastMerge).toMatchObject({ state: 'waiting' })
  failure = undefined
  await minute(app.tick)
  expect(merges).toBe(1)
})

test('a delivery the owner settled by hand stops holding back new cards', async () => {
  await deliver(true)
  await dispatcher().tick()
  expect((await dispatcher().status(root)).reason).toEqual({ code: 'merging' })
  await writeBoard(cardToml('next', 'high'))
  await dispatcher().tick()
  expect(started).toEqual(['next'])
})
