import { randomUUID } from 'node:crypto'
import { expect, test } from 'vitest'
import {
  aeroCreditApprovalUntil,
  aeroCreditRequest,
  aeroDecisionReopen,
  buildAeroDecisionInbox
} from './aero-decision-rules'
import type { AeroAutonomyControl } from './aero-autonomy-control'
import type { AeroCreditSource, AeroDecisionEntry } from './aero-decisions'
import type { AeroKanbanPanelCard } from './aero-kanban-panel'

const now = new Date(2026, 11, 2, 12, 0).getTime()
const resetsAt = now + 3 * 60 * 60_000
const readingAt = (reset: number) => ({
  known: true as const,
  usedPct: 10,
  resetsAt: reset,
  weekStartsAt: now - 4 * 24 * 60 * 60_000,
  accountId: 'account',
  sessionExhausted: false
})
const credit: AeroCreditSource = {
  window: { kind: 'ask', ceiling: null, until: now },
  authorized: true,
  reading: readingAt(resetsAt)
}
const run = (state: string) => ({
  id: randomUUID(),
  state,
  note: '',
  reason: '',
  pr: 'https://github.com/o/r/pull/1',
  startedAt: '',
  maxMinutes: 30,
  maxBudgetUsd: 5,
  runningHere: false
})
const card = (id: string, extra: Partial<AeroKanbanPanelCard>): AeroKanbanPanelCard => ({
  id,
  title: id,
  desc: '',
  column: 'review',
  priority: 'p2',
  subtasks: [],
  ...extra
})
const outcome = { summary: '', pr: '', fullyProven: true, verifiedSha: 'a'.repeat(40) }
const panel = {
  root: '/repo',
  skipped: [],
  boards: [
    {
      stem: 'work',
      name: 'Work',
      columns: [],
      cards: [
        card('delivered', { autopilotRun: run('review'), fingerprint: 'f', outcome }),
        card('evaluated', {
          autopilotRun: run('review'),
          fingerprint: 'f',
          outcome: { ...outcome, evaluation: { action: 'merge' } }
        }),
        card('asking', {
          clarifications: [
            { id: 'q1', question: 'Which?', answer: '', options: ['a'] },
            { id: 'q2', question: 'Done?', answer: 'yes', options: [] }
          ]
        })
      ]
    }
  ]
}
const request = aeroCreditRequest(resetsAt, now)
const entry = (extra: Partial<AeroDecisionEntry>): AeroDecisionEntry => ({
  id: randomUUID(),
  kind: 'credit',
  repo: '',
  ref: `credit/${request.day}`,
  ...request,
  choice: 'deny',
  comment: '',
  at: new Date(now).toISOString(),
  ...extra
})
const control = (extra: Partial<AeroAutonomyControl> = {}): AeroAutonomyControl => ({
  version: 1,
  grants: {},
  stop: { engaged: false, at: '', reason: '' },
  budget: { weeklyPct: 50, temporary: null },
  history: [],
  ...extra
})

test('pending items come from live state, credit requests settle in the log, report-only never counts', () => {
  const inbox = (log: AeroDecisionEntry[], reportOnly = false, source = credit) =>
    buildAeroDecisionInbox({
      repo: 'repo',
      panel,
      credit: source,
      control: control(reportOnly ? { reportOnly: { repo: true } } : {}),
      log,
      now
    })
  const open = inbox([])
  expect(open.pending.map((item) => item.key)).toEqual([
    `delivery:work/delivered/${panel.boards[0].cards[0].autopilotRun?.id}`,
    'question:work/asking#q1',
    `credit:${request.day}`
  ])
  expect(open.badge).toBe(3)
  const denied = entry({})
  expect(inbox([denied]).pending.map((item) => item.kind)).toEqual(['delivery', 'question'])
  expect(inbox([{ ...denied, reopenedAt: new Date(now).toISOString() }]).badge).toBe(3)
  // Credit is account-wide: another project's view lists the same decision.
  expect(inbox([denied]).decided.map((item) => item.entry.id)).toEqual([denied.id])
  expect(inbox([entry({ kind: 'question', repo: 'other', choice: 'a' })]).decided).toEqual([])
  const reportOnly = inbox([denied], true)
  expect(reportOnly.reportOnly).toBe(true)
  expect(reportOnly.pending).toHaveLength(2)
  expect(reportOnly.badge).toBe(0)
})

test('readings of one quota window up to a minute apart are the same credit request', () => {
  // The statusline and OAuth readers report the same reset up to 60 s apart.
  const later: AeroCreditSource = { ...credit, reading: readingAt(resetsAt + 30_000) }
  const denied = entry({})
  const inbox = buildAeroDecisionInbox({
    repo: 'repo',
    panel: { root: '/repo', skipped: [], boards: [] },
    credit: later,
    control: control(),
    log: [denied],
    now
  })
  expect(inbox.pending).toEqual([])
  expect(inbox.decided[0].reopen).toEqual({ allowed: true, endsBlock: false })
  const drifted: AeroCreditSource = { ...credit, reading: readingAt(resetsAt + 120_000) }
  expect(
    buildAeroDecisionInbox({
      repo: 'repo',
      panel: { root: '/repo', skipped: [], boards: [] },
      credit: drifted,
      control: control(),
      log: [denied],
      now
    }).pending.map((item) => item.kind)
  ).toEqual(['credit'])
})

test('only applied credit decisions reopen, and only while their request or own block is current', () => {
  const block = randomUUID()
  const current = { request, approvedEntry: block, approvedUntil: resetsAt, now }
  const approved = entry({ choice: 'approve', until: resetsAt, block })
  expect(aeroDecisionReopen(approved, current)).toEqual({ allowed: true, endsBlock: true })
  expect(aeroDecisionReopen(approved, { ...current, request: null })).toEqual({
    allowed: true,
    endsBlock: true
  })
  // Another approval with the same end time replaced the block: this one no longer ends it.
  expect(aeroDecisionReopen(approved, { ...current, approvedEntry: randomUUID() })).toEqual({
    allowed: true,
    endsBlock: false
  })
  const yesterday = entry(aeroCreditRequest(resetsAt, now - 24 * 60 * 60_000))
  expect(aeroDecisionReopen(yesterday, current)).toEqual({
    allowed: false,
    reason: 'request-passed'
  })
  expect(aeroDecisionReopen(entry({ reopenedAt: 'x' }), current)).toMatchObject({
    reason: 'reopened'
  })
  expect(aeroDecisionReopen(entry({ status: 'failed' }), current)).toMatchObject({
    reason: 'not-applied'
  })
  expect(aeroDecisionReopen(entry({ kind: 'delivery', choice: 'merge' }), current)).toMatchObject({
    reason: 'merged'
  })
  expect(aeroDecisionReopen(entry({ kind: 'delivery', choice: 'discard' }), current)).toMatchObject(
    { reason: 'delivery-closed' }
  )
  expect(aeroDecisionReopen(entry({ kind: 'question', choice: 'a' }), current)).toMatchObject({
    reason: 'answered'
  })
})

test('an approved work block must end in the future', () => {
  expect(() => aeroCreditApprovalUntil(now, resetsAt, now - 1)).toThrow('future')
  expect(() => aeroCreditApprovalUntil(now, now)).toThrow('future')
  expect(() => aeroCreditApprovalUntil(now, resetsAt, Number.NaN)).toThrow('future')
})

test('credit is asked for only below the budget, and an approval settles it only while its block runs', () => {
  const pendingKinds = (log: AeroDecisionEntry[], given: AeroAutonomyControl, source = credit) =>
    buildAeroDecisionInbox({
      repo: 'repo',
      panel: { root: '/repo', skipped: [], boards: [] },
      credit: source,
      control: given,
      log,
      now
    }).pending.map((item) => item.kind)
  const spent: AeroCreditSource = { ...credit, reading: { ...readingAt(resetsAt), usedPct: 60 } }
  expect(pendingKinds([], control(), spent)).toEqual([])
  const block = randomUUID()
  const approved = entry({ choice: 'approve', until: resetsAt, block })
  const running = (approvedEntry: string, approvedUntil: number) =>
    control({ credit: { freePct: 100, approvedUntil, approvedEntry, ownerActivity: {} } })
  expect(pendingKinds([approved], running(block, resetsAt))).toEqual([])
  expect(pendingKinds([approved], running(block, now - 1))).toEqual(['credit'])
  expect(pendingKinds([approved], running(randomUUID(), resetsAt))).toEqual(['credit'])
})
