import { expect, test } from 'vitest'
import { aeroAssumptionsFor } from './aero-kanban-assumptions'
import { deriveAeroPendingDecisions } from './aero-decision-rules'
import { doneAeroKanbanColumn, resolveAeroKanbanLanes } from './aero-kanban-lanes'
import type { AeroKanbanPanelCard } from './aero-kanban-panel'

const columns = [
  { id: 'backlog', title: 'Backlog' },
  { id: 'doing', title: 'Doing' },
  { id: 'review', title: 'Review' },
  { id: 'done', title: 'Done' }
]
const question = { id: 'q1', question: 'Which?', answer: '', options: ['a', 'b'] }
const card = (id: string, extra: Partial<AeroKanbanPanelCard>): AeroKanbanPanelCard => ({
  id,
  title: id,
  desc: '',
  column: 'backlog',
  priority: '',
  subtasks: [],
  ...extra
})
const delivered = {
  summary: '',
  pr: 'https://github.com/o/r/pull/1',
  fullyProven: false,
  verifiedSha: ''
}
const pendingKeys = (cards: AeroKanbanPanelCard[], boardColumns = columns) =>
  deriveAeroPendingDecisions({
    repo: 'repo',
    panel: {
      root: '/repo',
      skipped: [],
      boards: [{ stem: 'b', name: 'B', columns: boardColumns, cards }]
    },
    credit: null,
    control: null,
    log: [],
    now: 0
  }).map((item) => item.key)

test('questions wait only on open cards that are not suggestions, as autonomy.rs card_entries has it', () => {
  expect(
    pendingKeys([
      card('open', { clarifications: [question] }),
      card('finished', { column: 'done', clarifications: [question] }),
      card('idea', { suggested: true, clarifications: [question] })
    ])
  ).toEqual(['question:b/open#q1', 'suggestion:b/idea'])
})

test('a suggestion is listed until it is done; a delivery only while it waits in the review column', () => {
  expect(
    pendingKeys([
      card('idea', { suggested: true }),
      card('closed-idea', { suggested: true, column: 'done' }),
      card('waiting', { column: 'review', outcome: delivered }),
      card('wrong-column', { column: 'doing', outcome: delivered }),
      card('evaluated', {
        column: 'review',
        outcome: { ...delivered, evaluation: { action: 'discard' } }
      }),
      card('merging', {
        column: 'review',
        outcome: { ...delivered, merge: { state: 'pending', commit: '' } }
      }),
      card('no-pr', { column: 'review', outcome: { ...delivered, pr: '' } }),
      card('finished', { column: 'done', outcome: delivered })
    ])
  ).toEqual(['suggestion:b/idea', 'delivery:b/waiting/external'])
  // A board with no column AeroFortress would call review has nowhere a delivery waits.
  expect(
    pendingKeys([card('waiting', { column: 'doing', outcome: delivered })], columns.slice(0, 2))
  ).toEqual([])
})

test('columns resolve by id then by title, the way the runner resolves them', () => {
  expect(
    resolveAeroKanbanLanes([
      { id: 'a', title: 'New' },
      { id: 'b', title: 'In progress' },
      { id: 'c', title: 'To evaluate' }
    ])
  ).toEqual({
    doing: 'b',
    review: 'c',
    blocked: undefined
  })
  expect(resolveAeroKanbanLanes([{ id: 'only', title: 'Only' }])).toBeUndefined()
  expect(
    doneAeroKanbanColumn([
      { id: 'a', title: 'Todo' },
      { id: 'z', title: 'Shipped' }
    ])
  ).toBe('z')
})

test('translated assumptions show only in their language and while they line up', () => {
  const spec = {
    assumptions: ['Use the cache.', 'Skip the docs.'],
    assumptionsTr: { lang: 'pt', items: ['Use o cache.', 'Pule os docs.'] }
  }
  expect(aeroAssumptionsFor(spec, 'pt-BR')).toEqual(['Use o cache.', 'Pule os docs.'])
  expect(aeroAssumptionsFor(spec, 'en-US')).toEqual(spec.assumptions)
  expect(
    aeroAssumptionsFor({ ...spec, assumptionsTr: { lang: 'pt', items: ['Use o cache.'] } }, 'pt-BR')
  ).toEqual(spec.assumptions)
})
