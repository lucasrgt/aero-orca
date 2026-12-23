import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { decideAeroInboxItem } from './aero-decision-actions'
import { reopenAeroInboxDecision } from './aero-decision-credit'
import {
  aeroAutonomyRepoKey,
  mutateAeroAutonomyControl,
  noteAeroOwnerActivity,
  readAeroAutonomyControl
} from './aero-autonomy-store'
import { createAeroKanbanStore } from '../../../cli/aero/aero-kanban-store'
import { readTables } from '../../../shared/aero/aero-kanban-tables'
import { aeroAutopilotCardFingerprint } from '../autopilot/aero-autopilot-approval'
import { writeAeroBoard } from '../autopilot/aero-autopilot-board.test-fixture'
import { readAeroIntake } from '../intake/aero-intake-record'
import { rememberAeroDismissedSource } from '../intake/aero-intake-store'
import { appendAeroDecision, readAeroDecisionLog } from './aero-decision-log'
import type { AeroDecisionServices } from './aero-decision-inbox'
import { aeroCreditRequest } from '../../../shared/aero/aero-decision-rules'
import { decideAeroAutonomyStart } from '../../../shared/aero/aero-autonomy-control'

// Wednesday noon: outside the paced and free windows, so an authorized project asks for credit.
const now = new Date(2026, 11, 2, 12, 0).getTime()
const resetsAt = now + 3 * 60 * 60_000
let data: string, root: string, other: string
const reading = {
  known: true as const,
  usedPct: 10,
  resetsAt,
  weekStartsAt: now - 4 * 24 * 60 * 60_000,
  accountId: 'account',
  sessionExhausted: false
}

function services(
  evaluate: AeroDecisionServices['evaluate'] = async () => {}
): AeroDecisionServices {
  return {
    dataDirectory: data,
    authorize: async (path) => path,
    evaluate,
    stopRuns: () => {},
    readSnapshot: async (project) => {
      const control = await readAeroAutonomyControl(data)
      return {
        control,
        reading,
        grant: control.grants[aeroAutonomyRepoKey(project)] ?? 'off',
        decision: decideAeroAutonomyStart({
          control,
          reading,
          repoKey: aeroAutonomyRepoKey(project),
          policyLevel: 'pr',
          cardCap: 'pr',
          now: Date.now()
        })
      }
    }
  }
}
const approve = () => ({
  kind: 'credit',
  ...aeroCreditRequest(reading.resetsAt, now),
  choice: 'approve',
  until: now + 5 * 60 * 60_000,
  comment: ''
})
const approvedUntil = async () => (await readAeroAutonomyControl(data)).credit?.approvedUntil

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'], now })
  reading.resetsAt = resetsAt
  data = await mkdtemp(join(tmpdir(), 'aero-decision-actions-'))
  root = join(data, 'Project')
  other = join(data, 'Other')
  await mkdir(root)
  await mkdir(other)
  await mutateAeroAutonomyControl(data, root, { action: 'grant', level: 'pr', note: '' })
  await mutateAeroAutonomyControl(data, root, { action: 'budget', pct: 50, note: '' })
  await noteAeroOwnerActivity(data, 'account', now - 60_000, {
    resetsAt,
    weekStartsAt: reading.weekStartsAt
  })
})
afterEach(async () => {
  vi.useRealTimers()
  await rm(data, { recursive: true, force: true })
})

test('a credit approval is the work-block mutation bound to the account and reset, and reopening ends it', async () => {
  const entry = await decideAeroInboxItem(services(), root, approve())
  const control = await readAeroAutonomyControl(data)
  expect(entry).toMatchObject({ kind: 'credit', repo: '', choice: 'approve', until: resetsAt })
  expect(entry.block).toBe(control.credit?.approvedEntry)
  expect(control.credit).toMatchObject({
    approvedUntil: resetsAt,
    approvedAccount: 'account',
    approvedReset: resetsAt
  })
  await expect(decideAeroInboxItem(services(), root, approve())).rejects.toThrow(
    'no longer pending'
  )

  // Account-wide: reopened from another project, by a reading of the same window 30 s apart.
  reading.resetsAt = resetsAt + 30_000
  await reopenAeroInboxDecision(services(), other, entry.id)
  expect(await approvedUntil()).toBe(null)
  const denied = await decideAeroInboxItem(services(), root, {
    ...approve(),
    ...aeroCreditRequest(resetsAt, now),
    choice: 'deny'
  })
  expect(denied.until).toBe(undefined)
  expect(await approvedUntil()).toBe(null)
  expect(
    (await readAeroDecisionLog(data)).map((e) => [e.choice, e.reopenedAt !== undefined])
  ).toEqual([
    ['approve', true],
    ['deny', false]
  ])
})

test('two windows deciding one credit request at once serialize: the second sees the first and is refused', async () => {
  // Both start together, so the second's snapshot would predate the first's block if it were
  // read before the log lock.
  const results = await Promise.allSettled([
    decideAeroInboxItem(services(), root, approve()),
    decideAeroInboxItem(services(), root, approve())
  ])
  const [applied, refused] = results[0].status === 'fulfilled' ? results : [results[1], results[0]]
  expect(applied.status).toBe('fulfilled')
  expect(refused).toMatchObject({
    status: 'rejected',
    reason: expect.objectContaining({ message: expect.stringContaining('no longer pending') })
  })
  const log = await readAeroDecisionLog(data)
  expect(log).toHaveLength(1)
  expect((await readAeroAutonomyControl(data)).credit?.approvedEntry).toBe(log[0].block)
})

test('reopening an approval leaves a block another approval started intact, even with the same end', async () => {
  const first = await decideAeroInboxItem(services(), root, approve())
  // The Autonomy controls approve a new block that happens to end at the same time.
  await mutateAeroAutonomyControl(
    data,
    root,
    { action: 'work-block', until: resetsAt, note: 'replaced' },
    reading
  )
  const replacing = (await readAeroAutonomyControl(data)).credit?.approvedEntry
  expect(replacing).not.toBe(first.block)
  await reopenAeroInboxDecision(services(), root, first.id)
  expect((await readAeroAutonomyControl(data)).credit).toMatchObject({
    approvedUntil: resetsAt,
    approvedEntry: replacing
  })
})

test('a project decision reopens only from its own project and never touches the controls', async () => {
  const block = await decideAeroInboxItem(services(), root, approve())
  const answer = await appendAeroDecision(data, {
    kind: 'question',
    repo: aeroAutonomyRepoKey(root),
    ref: 'work/card#q1',
    choice: 'yes',
    comment: ''
  })
  await expect(reopenAeroInboxDecision(services(), other, answer.id)).rejects.toThrow(
    'another project'
  )
  await expect(reopenAeroInboxDecision(services(), root, answer.id)).rejects.toThrow('on the card')
  expect(await approvedUntil()).toBe(block.until)
})

test('a dismissal is taken back only by the owner, as a suggestion that still needs its exact text accepted', async () => {
  await writeAeroBoard(
    root,
    `[[card]]
id = "csv"
title = "Export"
desc = "As CSV"
column = "backlog"
suggested = true
suggestion_source = "todo:one"
kept_by_others = "yes"
`
  )
  await rememberAeroDismissedSource(data, root, 'todo:two')
  const card = async () => {
    const board = await createAeroKanbanStore(root).read('autopilot')
    return readTables(board!.tree, 'card')[0]
  }
  const decide = async (action: string, seen: { fingerprint?: string; source?: string } = {}) =>
    decideAeroInboxItem(services(), root, {
      kind: 'suggestion',
      board: 'autopilot',
      card: 'csv',
      action,
      comment: '',
      ...seen
    })
  const dismissed = async () => (await readAeroIntake(data)).dismissed[aeroAutonomyRepoKey(root)]
  await expect(decide('restore')).rejects.toThrow('no longer open')
  await decide('dismiss')
  expect(await dismissed()).toEqual(['todo:two', 'todo:one'])

  const file = join(data, 'aero-autonomy', 'intake.json')
  await writeFile(
    file,
    JSON.stringify({ ...JSON.parse(await readFile(file, 'utf8')), dismissed: {} })
  )
  expect(await dismissed()).toEqual(['todo:two', 'todo:one'])

  // An agent points the dismissed card at a source the owner refused for something else.
  const board = join(root, '.aerofortress', 'kanban', 'autopilot.toml')
  const honest = await readFile(board, 'utf8')
  await writeFile(board, honest.replace('todo:one', 'todo:two'))
  await expect(decide('restore', { source: 'todo:one' })).rejects.toThrow('another source')
  await expect(decide('restore')).rejects.toThrow('another source')
  expect(await dismissed()).toEqual(['todo:two', 'todo:one'])
  await writeFile(board, honest)

  await decide('restore', { source: 'todo:one' })
  expect(await dismissed()).toEqual(['todo:two'])
  const restored = await card()
  expect(restored).toMatchObject({
    suggested: true,
    column: 'backlog',
    suggestion_source: 'todo:one',
    kept_by_others: 'yes'
  })
  expect(restored).not.toHaveProperty('outcome')
  await expect(decide('accept', { fingerprint: 'a'.repeat(64) })).rejects.toThrow('read it again')
  await decide('accept', { fingerprint: aeroAutopilotCardFingerprint(restored) })
  expect(await card()).not.toHaveProperty('suggested')
  expect((await readAeroDecisionLog(data)).map(({ choice }) => choice)).toEqual([
    'dismiss',
    'restore',
    'accept',
    'accept'
  ])
})

test('a delivery is logged as pending before its effect and settled or failed after it', async () => {
  const delivery = {
    kind: 'delivery',
    board: 'work',
    card: 'card',
    id: '00000000-0000-4000-8000-000000000001',
    fingerprint: 'a'.repeat(64),
    action: 'merge',
    comment: 'ship it',
    waiveCi: false
  }
  let seen: string | undefined
  const settled = await decideAeroInboxItem(
    services(async () => {
      seen = (await readAeroDecisionLog(data)).at(-1)?.status
    }),
    root,
    delivery
  )
  expect(seen).toBe('pending')
  expect(settled).toMatchObject({ choice: 'merge', comment: 'ship it' })
  expect(settled.status).toBe(undefined)
  await expect(
    decideAeroInboxItem(
      services(async () => {
        throw new Error('the PR head changed')
      }),
      root,
      delivery
    )
  ).rejects.toThrow('the PR head changed')
  expect((await readAeroDecisionLog(data)).at(-1)).toMatchObject({
    status: 'failed',
    error: 'the PR head changed'
  })
})
