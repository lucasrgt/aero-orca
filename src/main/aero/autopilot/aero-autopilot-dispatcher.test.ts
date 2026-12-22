import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { decideAeroAutonomyStart } from '../../../shared/aero/aero-autonomy-control'
import { isAeroTomlTable } from '../../../shared/aero/aero-toml-document-writer'
import { parseAeroToml } from '../../../shared/aero/aero-toml-integers'
import { aeroKanbanCardTextHash } from '../../../shared/aero/aero-kanban-text-hash'
import {
  aeroAutonomyRepoKey,
  mutateAeroAutonomyControl,
  noteAeroOwnerActivity,
  readAeroAutonomyControl,
  setAeroDispatchLimits
} from '../autonomy/aero-autonomy-store'
import {
  createAeroAutopilotDispatcher,
  type AeroDispatchServices
} from './aero-autopilot-dispatcher'

const LIMITS = { maxMinutes: 20, maxBudgetUsd: 2 }
let data: string, root: string, now: number, started: string[]
let start: AeroDispatchServices['start']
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

function cardToml(id: string, priority: string): string {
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
`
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
