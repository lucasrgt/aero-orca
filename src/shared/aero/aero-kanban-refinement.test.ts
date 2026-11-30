/* oxlint-disable unicorn/no-thenable -- SAFETY: `then` is the Given/When/Then field of the Kanban spec fixtures, not promise behavior. */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseAeroKanbanDocument } from './aero-kanban-document'
import {
  aeroKanbanVerdict,
  applyAeroKanbanTriage,
  saveAeroKanbanSpec,
  type AeroKanbanTriageAnswer
} from './aero-kanban-refinement'
import { readString, readTables } from './aero-kanban-tables'
import { aeroKanbanCardTextHash } from './aero-kanban-text-hash'
import { viewAeroKanbanBoard } from './aero-kanban-view'
import {
  isAeroTomlTable,
  renderAeroTomlDocument,
  type AeroTomlTable
} from './aero-toml-document-writer'

const STAMP = '2026-11-29T12:00:00.123+00:00'
const fixture = (name: string): string =>
  readFileSync(join(import.meta.dirname, '__fixtures__', name), 'utf8')

function tableOf(value: unknown): AeroTomlTable {
  if (!isAeroTomlTable(value)) {
    throw new Error('expected a TOML table')
  }
  return value
}

function answer(overrides: Partial<AeroKanbanTriageAnswer> = {}): AeroKanbanTriageAnswer {
  return {
    checks: Array.from({ length: 8 }, () => true),
    questions: [],
    story: 'As a user, I want the export, so that I can share it.',
    acceptance: [{ given: 'a board', when: 'I export it', then: 'a file is written' }],
    risk: 'low',
    estimateMin: 30,
    ...overrides
  }
}

function freshCard(): AeroTomlTable {
  return { id: 'export-1', title: 'Export the board', desc: 'Write it to a file.', touched: 'old' }
}

describe('the readiness verdict', () => {
  it('follows the rubric for every combination of the eight checks', () => {
    for (let mask = 0; mask < 256; mask += 1) {
      const checks = Array.from({ length: 8 }, (_, bit) => (mask & (1 << bit)) !== 0)
      const score = checks.filter(Boolean).length
      const expected = [1, 3, 5].some((index) => !checks[index])
        ? 'needs-clarification'
        : score >= 7
          ? 'ready'
          : score >= 5
            ? 'ready-with-plan-gate'
            : 'human'
      expect(aeroKanbanVerdict(checks)).toEqual({ verdict: expected, score })
    }
    expect(() => aeroKanbanVerdict([true])).toThrow(/exactly eight/)
  })
})

describe('a triage stored on a card', () => {
  it('writes the computed readiness, the proposal and the questions, bound to the judged text', () => {
    const card = freshCard()
    card.readiness_error = {
      error: 'timed out',
      at: 'x',
      text_hash: 'y',
      attempts: 1n,
      retry_after: ''
    }
    const judged = aeroKanbanCardTextHash(card)
    applyAeroKanbanTriage(
      card,
      answer({
        checks: [true, false, true, true, true, true, true, true],
        questions: ['  Which   format? ', 'Which format?', 'Where?', 'Who?', 'When?']
      }),
      judged,
      STAMP,
      () => 'qnew'
    )
    expect(card.readiness).toEqual({
      verdict: 'needs-clarification',
      score: 7n,
      checks: [true, false, true, true, true, true, true, true],
      // as in Aero: the first three questions are kept, then a repeat in other spacing is dropped
      missing_questions: ['Which   format?', 'Where?'],
      risk: 'low',
      estimate_min: 30n,
      triaged_at: STAMP,
      text_hash: judged
    })
    expect(card.spec).toEqual({
      story: 'As a user, I want the export, so that I can share it.',
      refined_at: STAMP,
      text_hash: judged,
      acceptance: [{ given: 'a board', when: 'I export it', then: 'a file is written' }]
    })
    expect(
      readTables(card, 'clarifications').map((entry) => readString(entry, 'question'))
    ).toEqual(['Which   format?', 'Where?'])
    expect(card.readiness_error).toBeUndefined()
    expect(card.touched).toBe('old')
    // the proposal is not card text, so storing it does not make the very same triage stale
    expect(aeroKanbanCardTextHash(card)).toBe(judged)
  })

  it('keeps answered questions and a re-asked open question, and never asks an answered one again', () => {
    const card = freshCard()
    card.clarifications = [
      { id: 'qold', question: 'Where?', answer: '', asked_at: 'then', answered_at: '', via: '' },
      {
        id: 'qdone',
        question: 'Which format?',
        answer: 'CSV',
        asked_at: 'a',
        answered_at: 'b',
        via: 'app'
      },
      { id: 'qgone', question: 'Obsolete?', answer: '', asked_at: 'a', answered_at: '', via: '' }
    ]
    applyAeroKanbanTriage(
      card,
      answer({
        checks: [true, false, true, true, true, true, true, true],
        questions: ['which  FORMAT?', 'where?', 'Who?']
      }),
      'hash',
      STAMP,
      () => 'qnew'
    )
    expect(readTables(card, 'clarifications')).toEqual([
      {
        id: 'qdone',
        question: 'Which format?',
        answer: 'CSV',
        asked_at: 'a',
        answered_at: 'b',
        via: 'app'
      },
      { id: 'qold', question: 'Where?', answer: '', asked_at: 'then', answered_at: '', via: '' },
      { id: 'qnew', question: 'Who?', answer: '', asked_at: STAMP, answered_at: '', via: '' }
    ])
    expect(tableOf(card.readiness).missing_questions).toEqual(['Where?', 'Who?'])
  })

  it('asks one question per failed blocker when the judge asked none', () => {
    const card = freshCard()
    applyAeroKanbanTriage(
      card,
      answer({ checks: [true, false, true, false, true, true, true, true], questions: [] }),
      'hash',
      STAMP
    )
    expect(tableOf(card.readiness).missing_questions).toEqual([
      'What is the verifiable acceptance check: a test, a command, or an observable behaviour (for a bug: repro steps and the expected result)?',
      'Does this depend on a secret, third-party access, a design decision or another team? Who provides it?'
    ])
    expect(readTables(card, 'clarifications')[0].id).toMatch(/^q[0-9a-f]{8}$/)
  })

  it('leaves a spec the user wrote alone and drops a stale plan approval', () => {
    const card = freshCard()
    const userSpec = { story: 'mine', refined_at: 'a', text_hash: '', edited: true, acceptance: [] }
    card.spec = userSpec
    card.readiness = {
      verdict: 'ready-with-plan-gate',
      gate_approved_hash: 'abc',
      future_field: 'kept'
    }
    applyAeroKanbanTriage(card, answer(), 'hash', STAMP)
    expect(card.spec).toBe(userSpec)
    expect(tableOf(card.readiness).gate_approved_hash).toBeUndefined()
    expect(tableOf(card.readiness).future_field).toBe('kept')
    expect(card.clarifications).toBeUndefined()
  })
})

describe('a spec the user writes', () => {
  it('counts as card text, keeps the proposal hash and leaves the rest of a real board as it was', () => {
    const raw = fixture('kanban-real-autopilot-trimmed.toml')
    const document = parseAeroKanbanDocument(raw, 'autopilot')
    const target = readTables(document.tree, 'card').find(
      (card) => isAeroTomlTable(card.spec) && isAeroTomlTable(card.readiness)
    )
    if (target === undefined) {
      throw new Error('no triaged card in the fixture')
    }
    const id = readString(target, 'id')
    const proposalHash = readString(tableOf(target.spec), 'text_hash')
    const touched = readString(target, 'touched')
    saveAeroKanbanSpec(
      document,
      id,
      {
        story: '  As a user, I can refine this card.  ',
        acceptance: [
          { given: 'A board exists', when: 'I save a spec', then: 'the edited spec persists' },
          { given: 'An incomplete criterion', when: 'I save', then: ' ' }
        ]
      },
      STAMP
    )
    expect(target.spec).toEqual({
      story: 'As a user, I can refine this card.',
      refined_at: STAMP,
      text_hash: proposalHash,
      edited: true,
      acceptance: [
        { given: 'A board exists', when: 'I save a spec', then: 'the edited spec persists' }
      ]
    })
    expect(readString(target, 'touched')).toBe(touched)
    expect(viewAeroKanbanBoard(document.tree, '')).toMatchObject({
      card: expect.arrayContaining([
        expect.objectContaining({ id, readiness: expect.objectContaining({ stale: true }) })
      ])
    })

    const rendered = renderAeroTomlDocument(document.tree)
    const reparsed = parseAeroKanbanDocument(rendered, 'autopilot')
    const others = (tree: AeroTomlTable) =>
      readTables(tree, 'card').filter((card) => readString(card, 'id') !== id)
    expect(others(reparsed.tree)).toEqual(others(parseAeroKanbanDocument(raw, 'autopilot').tree))

    saveAeroKanbanSpec(document, id, { story: '  ', acceptance: [] }, STAMP)
    expect(target.spec).toBeUndefined()
    expect(() =>
      saveAeroKanbanSpec(document, 'missing', { story: 'x', acceptance: [] }, STAMP)
    ).toThrow(/not found/)
  })
})
