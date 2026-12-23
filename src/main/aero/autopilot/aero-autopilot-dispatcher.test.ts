import { randomUUID } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { AeroAutopilotEvaluationInput } from '../../../shared/aero/aero-autopilot-run'
import {
  mutateAeroAutonomyControl,
  noteAeroOwnerActivity,
  readAeroAutonomyControl,
  setAeroDispatchLimits,
  setAeroProjectOrder
} from '../autonomy/aero-autonomy-store'
import { reserveAeroSpend, setAeroSpendCaps } from '../autonomy/aero-spend-ledger'
import {
  aeroReadyCardToml,
  aeroSnapshotOf,
  writeAeroBoard,
  writeAeroPolicy
} from './aero-autopilot-board.test-fixture'
import { confirmAeroHeldCards, readAeroReadyCards } from './aero-autopilot-card-hold'
import { aeroAutopilotApprovedCard, aeroAutopilotCardFingerprint } from './aero-autopilot-approval'
import { hashAeroAutopilotAttachments } from './aero-autopilot-attachments'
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
import { createAeroAutopilotRunStore } from './aero-autopilot-run-store'
import { createAeroKanbanStore } from '../../../cli/aero/aero-kanban-store'
import { readString, readTables } from '../../../shared/aero/aero-kanban-tables'

const LIMITS = { maxMinutes: 20, maxBudgetUsd: 2 }
let data: string, root: string, now: number, started: string[]
let start: AeroDispatchServices['start'], evaluate: AeroDispatchServices['evaluate']
const control = (change: Record<string, unknown>) =>
  mutateAeroAutonomyControl(data, root, { ...change, note: '' })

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
    readSnapshot: async (project) =>
      aeroSnapshotOf(await readAeroAutonomyControl(data), project, now),
    ...overrides
  })
}

/** A board whose ready cards the owner accepted. */
async function writeBoard(cards: string): Promise<void> {
  await writeAeroBoard(root, cards)
  confirmAeroHeldCards(root, await readAeroReadyCards(root))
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
  await writeAeroPolicy(root, 'level = "merge"\n[checks]\ntest = "npm test"\n')
  await writeBoard(aeroReadyCardToml('low', 'low') + aeroReadyCardToml('high', 'high'))
  await control({ action: 'grant', level: 'merge' })
  await control({ action: 'budget', pct: 50 })
  await noteAeroOwnerActivity(data, 'account', now - 1000, {
    resetsAt: now + 3 * 86_400_000,
    weekStartsAt: now - 4 * 86_400_000
  })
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

test('the project order decides who is looked at first and lets no card skip a gate', async () => {
  const other = join(data, 'Other')
  await writeAeroPolicy(other, 'level = "merge"\n[checks]\ntest = "npm test"\n')
  await writeAeroBoard(other, aeroReadyCardToml('other', 'low'))
  await mutateAeroAutonomyControl(data, other, { action: 'grant', level: 'merge', note: '' })
  const roots = async () => [root, other]
  await setAeroProjectOrder(data, [join(data, 'Unregistered'), other, root])

  // Switched off, then on with a card nobody confirmed: the next project goes on.
  await dispatcher({ roots }).tick()
  expect(started).toEqual(['high'])
  await setAeroDispatchLimits(data, other, LIMITS)
  await dispatcher({ roots }).tick()
  expect(started).toEqual(['high', 'low'])

  await writeBoard(aeroReadyCardToml('next', 'urgent'))
  confirmAeroHeldCards(other, await readAeroReadyCards(other))
  await control({ action: 'stop', engaged: true })
  await dispatcher({ roots }).tick()
  expect(started).toEqual(['high', 'low'])
  await control({ action: 'stop', engaged: false })
  await dispatcher({ roots }).tick()
  await dispatcher({ roots }).tick()
  expect(started).toEqual(['high', 'low', 'other', 'next'])
})

test('a project whose starts are refused does not hold back the next one, and one run ends the tick', async () => {
  const [second, third] = [join(data, 'Second'), join(data, 'Third')]
  for (const project of [second, third]) {
    await writeAeroPolicy(project, 'level = "merge"\n[checks]\ntest = "npm test"\n')
    await writeAeroBoard(project, aeroReadyCardToml('own', 'low'))
    confirmAeroHeldCards(project, await readAeroReadyCards(project))
    await mutateAeroAutonomyControl(data, project, { action: 'grant', level: 'merge', note: '' })
    await setAeroDispatchLimits(data, project, LIMITS)
  }
  const tried: string[] = []
  start = async ({ path, card }) => {
    tried.push(`${path === root ? 'first' : path === second ? 'second' : 'third'}/${card}`)
    if (path === root) {
      throw new Error('origin is unreachable')
    }
    return { id: randomUUID() }
  }
  const roots = async () => [root, second, third]
  await dispatcher({ roots }).tick()
  // One card of the refused project, not all of them, and nothing after the run that began.
  expect(tried).toEqual(['first/high', 'second/own'])
})

test('a used up dollar budget starts nothing and costs no card its try', async () => {
  await setAeroSpendCaps(data, { daily: 5, loop: null, agent: null })
  await reserveAeroSpend(data, { surface: 'agent', key: 'by hand', maxUsd: 5 })
  await dispatcher().tick()
  expect(started).toEqual([])
  expect((await dispatcher().status(root)).reason).toEqual({
    code: 'refused',
    detail: expect.stringContaining('$5.00 of $5.00')
  })
  await setAeroSpendCaps(data, { daily: 6, loop: null, agent: null })
  await dispatcher().tick()
  expect(started).toEqual(['high'])
})

test('what an approved card can tell an agent is only what the owner saw', async () => {
  const file = join(root, '.aerofortress', 'notes.md')
  const attached = (
    extra = ''
  ) => `${aeroReadyCardToml('only', 'high').replace('priority =', `${extra}priority =`)}
[[card.attachments]]
name = "notes.md"
path = "notes.md"
kind = "file"
note = ""
`
  await writeAeroBoard(root, attached())
  await writeFile(file, 'seen')
  const shown = (await dispatcher().status(root)).held!
  const [{ facts }] = shown
  await writeFile(file, 'swapped')
  confirmAeroHeldCards(root, shown)
  await dispatcher().tick()
  expect(started).toEqual([])

  await writeFile(file, 'seen')
  await writeAeroBoard(root, attached('agent_note = "injected"\n'))
  let automatic: AeroAutomaticRun | undefined
  start = async (input, given) => {
    started.push(input.card)
    automatic = given
    return { id: randomUUID() }
  }
  await dispatcher().tick()
  expect(started).toEqual(['only'])
  const board = await createAeroKanbanStore(root).read('autopilot')
  const card = readTables(board!.tree, 'card')[0]
  expect(card).toHaveProperty('agent_note')
  Object.assign(card.spec ?? {}, { 'run evil.js': '', nested: { 'and this': [] } })
  const told = Object.entries(aeroAutopilotApprovedCard(card))
  expect(told).toEqual(
    facts.filter(({ key }) => !key.endsWith('.sha256')).map(({ key, value }) => [key, value])
  )
  expect(aeroAutopilotApprovedCard({ ...card, desc: 'a\u{E0049}\u200Bb' }).desc).toBe(
    'a[U+E0049][U+200B]b'
  )
  // The file is swapped between the start and the copy the agent reads.
  await writeFile(file, 'swapped')
  const copies = await hashAeroAutopilotAttachments(root, card)
  await expect(automatic!.assertSpend(20, copies)).rejects.toThrow('attachment changed')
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
  await writeBoard(aeroReadyCardToml('only', 'high'))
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

test('Stop and the switch keep cards from starting', async () => {
  await control({ action: 'stop', engaged: true })
  await dispatcher().tick()
  await control({ action: 'stop', engaged: false })
  await setAeroDispatchLimits(data, root, null)
  await dispatcher().tick()
  expect(started).toEqual([])
})

test('every gate is asked again on the reading taken right before the start and the spending', async () => {
  const refusals: string[] = []
  const usedPct = { value: 10 }
  const attempt = async (change: () => Promise<unknown>, phase: 'start' | 'spend') => {
    // Past the delay after the refusal of the attempt before.
    now += 15 * 60_000
    vi.setSystemTime(now)
    start = async (_input, automatic) => {
      const assert = () =>
        phase === 'start' ? automatic.assertStart() : automatic.assertSpend(LIMITS.maxMinutes, [])
      await assert()
      await change()
      await assert().catch((error: Error) => refusals.push(error.message))
      throw new Error('Not started')
    }
    const readSnapshot: AeroDispatchServices['readSnapshot'] = async (project) =>
      aeroSnapshotOf(await readAeroAutonomyControl(data), project, now, usedPct.value)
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
  const slot = await createAeroAutopilotRunStore(data, root),
    run = slot.id
  await writeBoard(
    others +
      aeroReadyCardToml(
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
  await slot.write({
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
  await slot.release()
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

  await deliver(true)
  await minute(() => dispatcher({ readPullRequest }).tick(), 6)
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
  await deliver(true, true, aeroReadyCardToml('next', 'high'))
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

test('a pull request somebody turned back into a draft is left alone', async () => {
  const pr = { ...(await readPullRequest('', '', '')), isDraft: true }
  let readied = 0,
    merges = 0
  evaluate = async () => {
    merges++
  }
  await deliver(true)
  const app = dispatcher({
    readPullRequest: async () => pr,
    markReady: async () => {
      readied++
      pr.isDraft = false
    }
  })
  await app.tick()
  expect(readied).toBe(1)
  // A person puts it on hold before its checks were waited for.
  pr.isDraft = true
  await minute(app.tick, 5)
  expect([readied, merges]).toEqual([1, 0])
  expect((await app.status(root)).lastMerge).toMatchObject({ state: 'stopped' })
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
  await writeBoard(aeroReadyCardToml('next', 'high'))
  await dispatcher().tick()
  expect(started).toEqual(['next'])
})
