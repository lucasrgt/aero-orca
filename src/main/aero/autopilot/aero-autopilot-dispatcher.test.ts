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
import {
  createAeroAutopilotDispatcher,
  type AeroDispatchServices
} from './aero-autopilot-dispatcher'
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
      throw new Error('offline')
    },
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

test('Stop pressed while the account is being read refuses the start', async () => {
  let refusal = ''
  start = async (_input, automatic) => {
    await control({ action: 'stop', engaged: true })
    await automatic.assertAllowed().catch((error: Error) => {
      refusal = error.message
    })
    throw new Error(refusal)
  }
  await dispatcher().tick()
  expect(refusal).toContain('no longer allowed')
})

const SHA = 'a'.repeat(40),
  BASE = 'b'.repeat(40),
  PR = 'https://github.com/fixture/project/pull/7'

async function deliver(automatic: boolean): Promise<string> {
  const run = randomUUID()
  await writeBoard(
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
  return run
}
const readPullRequest: AeroDispatchServices['readPullRequest'] = async () => ({
  url: PR,
  state: 'OPEN',
  isDraft: true,
  headRefOid: SHA,
  headRefName: 'autopilot/done',
  baseRefOid: BASE,
  baseRefName: 'main',
  mergeable: 'MERGEABLE',
  mergeStateStatus: 'DRAFT',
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
